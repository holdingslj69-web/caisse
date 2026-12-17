// Le Bistrot — fonction serveur « boutique-paiement » (projet Supabase schedule)
// Boutique du site : paiement en ligne par Stripe Checkout, sans bibliothèque (appels HTTPS directs).
//   • POST { action: "payer", commande, jeton, retour }  → crée la page de paiement Stripe et renvoie son adresse
//   • POST { action: "abandon", commande, jeton }          → le client revient sans payer : le stock est rendu tout de suite
//   • POST { action: "etat" }                            → le paiement est-il branché ? (pour l'espace réservé, sans rien révéler)
//   • POST venant de Stripe (en-tête Stripe-Signature)      → paiement confirmé (checkout.session.completed) ou page expirée
// À déployer SANS vérification du jeton (« Verify JWT » décoché) : les clients n'ont pas de compte et Stripe non plus.
// Secrets à créer par le gérant dans Supabase (Edge Functions › Secrets) — jamais dans le code :
//   STRIPE_SECRET_KEY      clé secrète Stripe (sk_live_… ou sk_test_… pour essayer)
//   STRIPE_WEBHOOK_SECRET  secret de signature du webhook Stripe (whsec_…)
// Le montant payé est toujours celui calculé par la base (jamais celui envoyé par le navigateur).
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
const WEBHOOK = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";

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
    const id = s.metadata?.commande || s.client_reference_id;
    if (!id) return json({ ok: true });
    if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
      if (s.payment_status !== "paid") return json({ ok: true });
      const { error } = await admin.rpc("boutique_payee", { p_id: id, p_session: s.id, p_montant: (s.amount_total || 0) / 100 });
      if (error) return json({ ok: false, message: error.message }, 500);   // Stripe réessaiera
    } else if (ev.type === "checkout.session.expired") {
      await admin.rpc("boutique_abandon", { p_id: id });
    }
    return json({ ok: true });
  }

  // ---------------------------------------------------------------- Site : payer / abandonner
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, message: "Requête illisible." }, 400); }
  if (b.action === "etat") return json({ ok: true, stripe: !!STRIPE, test: STRIPE.startsWith("sk_test_"), webhook: !!WEBHOOK });
  const id = String(b.commande || ""), jeton = String(b.jeton || "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{32}$/.test(jeton)) return json({ ok: false, message: "Commande introuvable." }, 400);

  if (b.action === "abandon") {
    const { data } = await admin.rpc("boutique_suivi", { p_jeton: jeton });
    if (data?.statut === "attente_paiement") await admin.rpc("boutique_abandon", { p_id: id });
    return json({ ok: true });
  }
  if (b.action !== "payer") return json({ ok: false, message: "Action inconnue." }, 400);
  if (!STRIPE) return json({ ok: false, message: "Le paiement en ligne n'est pas encore branché. Merci de commander par téléphone." }, 503);
  const retour = retourSur(b.retour);
  if (!retour) return json({ ok: false, message: "Adresse de retour invalide." }, 400);

  const { data: c, error } = await admin.rpc("boutique_pour_paiement", { p_id: id, p_jeton: jeton });
  if (error || !c) return json({ ok: false, message: error?.message || "Commande introuvable." }, 400);
  const champs: Record<string, string> = {
    mode: "payment",
    locale: "fr",
    customer_email: c.email || "",
    client_reference_id: c.id,
    "metadata[commande]": c.id,
    "payment_intent_data[metadata][commande]": c.id,
    "payment_intent_data[description]": `${c.enseigne || "Boutique"} — commande n°${c.numero} (retrait sur place)`,
    expires_at: String(Math.floor(Math.max(new Date(c.expire_le).getTime(), Date.now() + 31 * 60000) / 1000)),
    success_url: `${retour.origin}${retour.pathname}?commande=${jeton}#suivi`,
    cancel_url: `${retour.origin}${retour.pathname}?abandon=${jeton}&id=${c.id}#boutique`,
  };
  (c.lignes as Array<{ nom: string; quantite: number; prix: number }>).forEach((l, i) => {
    champs[`line_items[${i}][quantity]`] = String(l.quantite);
    champs[`line_items[${i}][price_data][currency]`] = "eur";
    champs[`line_items[${i}][price_data][unit_amount]`] = String(Math.round(Number(l.prix) * 100));
    champs[`line_items[${i}][price_data][product_data][name]`] = String(l.nom).slice(0, 120);
  });
  try {
    const s = await stripe("checkout/sessions", champs);
    await admin.rpc("boutique_session", { p_id: c.id, p_session: s.id });
    return json({ ok: true, url: s.url });
  } catch (e) {
    return json({ ok: false, message: (e as Error).message }, 502);
  }
});
