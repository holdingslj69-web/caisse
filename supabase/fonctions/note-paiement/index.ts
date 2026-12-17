// Le Bistrot — fonction serveur « note-paiement » (projet Supabase schedule)
// Le client paie sa note (ou ce qu'il doit, « Parti sans payer ») sur son téléphone, par Stripe Checkout.
//   • POST { action: "payer", lien, quoi: "note" | "compte", retour } → crée la page de paiement Stripe et renvoie son adresse
//   • POST { action: "etat" }                                       → le paiement est-il branché ? (sans rien révéler)
//   • POST venant de Stripe (en-tête Stripe-Signature)               → paiement reçu (checkout.session.completed) ou page expirée
// La vente n'est PAS enregistrée ici : la caisse l'enregistre elle-même (caisse_en_ligne_traiter) dès que le service est ouvert.
// À déployer SANS vérification du jeton (« Verify JWT » décoché) : les clients n'ont pas de compte et Stripe non plus.
// Secrets à créer par le gérant dans Supabase (Edge Functions › Secrets) — jamais dans le code :
//   STRIPE_SECRET_KEY            la même clé secrète Stripe que la boutique
//   NOTE_STRIPE_WEBHOOK_SECRET   secret de signature du webhook Stripe propre à cette fonction (whsec_…)
// Le montant payé est toujours celui calculé par la base (jamais celui envoyé par le téléphone).
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SERVICE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(Deno.env.get("SUPABASE_URL")!, CLE_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
const WEBHOOK = Deno.env.get("NOTE_STRIPE_WEBHOOK_SECRET") || "";

async function stripe(chemin: string, champs: Record<string, string>) {
  const r = await fetch("https://api.stripe.com/v1/" + chemin, {
    method: "POST",
    headers: { Authorization: "Bearer " + STRIPE, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(champs),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Stripe a refusé la demande.");
  return j;
}

// Vérification de la signature Stripe (HMAC SHA-256, tolérance 5 minutes)
async function signatureValide(corps: string, entete: string) {
  const parts = Object.fromEntries(entete.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  const signatures = entete.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !signatures.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(WEBHOOK), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(`${t}.${corps}`));
  const attendu = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return signatures.some((s) => s.length === attendu.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ attendu.charCodeAt(i)), 0) === 0);
}

function retourSur(u: unknown) {
  try { const x = new URL(String(u)); return x.protocol === "https:" || x.hostname === "localhost" ? x : null; } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, message: "Méthode non autorisée." }, 405);

  // ---------------------------------------------------------------- Avis de Stripe
  const sig = req.headers.get("stripe-signature");
  if (sig) {
    const corps = await req.text();
    if (!WEBHOOK || !(await signatureValide(corps, sig))) return json({ ok: false }, 400);
    const ev = JSON.parse(corps);
    const s = ev.data?.object || {};
    const id = s.metadata?.paiement_note;
    if (!id) return json({ ok: true });   // un autre paiement (la boutique a sa propre fonction)
    if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
      if (s.payment_status !== "paid") return json({ ok: true });
      const { error } = await admin.rpc("note_paiement_recu", { p_id: id, p_session: s.id, p_montant: (s.amount_total || 0) / 100 });
      if (error) return json({ ok: false, message: error.message }, 500);   // Stripe réessaiera
    } else if (ev.type === "checkout.session.expired") {
      await admin.rpc("note_paiement_abandon", { p_id: id });
    }
    return json({ ok: true });
  }

  // ---------------------------------------------------------------- Téléphone du client
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, message: "Requête illisible." }, 400); }
  if (b.action === "etat") return json({ ok: true, stripe: !!STRIPE, test: STRIPE.startsWith("sk_test_"), webhook: !!WEBHOOK });
  if (b.action !== "payer") return json({ ok: false, message: "Action inconnue." }, 400);
  const lien = String(b.lien || ""), quoi = String(b.quoi || "");
  if (!/^[0-9a-f]{36}$/.test(lien) || !["note", "compte"].includes(quoi)) return json({ ok: false, message: "Lien inconnu." }, 400);
  if (!STRIPE) return json({ ok: false, message: "Le paiement par téléphone n'est pas encore branché : réglez au comptoir, merci." }, 503);
  const retour = retourSur(b.retour);
  if (!retour) return json({ ok: false, message: "Adresse de retour invalide." }, 400);

  const { data: p, error } = await admin.rpc("note_paiement_preparer", { p_lien: lien, p_quoi: quoi });
  if (error || !p) return json({ ok: false, message: error?.message || "Paiement impossible." }, 400);
  const champs: Record<string, string> = {
    mode: "payment",
    locale: "fr",
    client_reference_id: p.id,
    "metadata[paiement_note]": p.id,
    "payment_intent_data[metadata][paiement_note]": p.id,
    "payment_intent_data[description]": String(p.libelle).slice(0, 200),
    expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
    success_url: `${retour.origin}${retour.pathname}?paye=1#${lien}`,
    cancel_url: `${retour.origin}${retour.pathname}#${lien}`,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][unit_amount]": String(Math.round(Number(p.montant) * 100)),
    "line_items[0][price_data][product_data][name]": String(p.libelle).slice(0, 120),
  };
  try {
    const s = await stripe("checkout/sessions", champs);
    await admin.rpc("note_paiement_session", { p_id: p.id, p_session: s.id });
    return json({ ok: true, url: s.url });
  } catch (e) {
    await admin.rpc("note_paiement_abandon", { p_id: p.id });
    return json({ ok: false, message: (e as Error).message }, 502);
  }
});
