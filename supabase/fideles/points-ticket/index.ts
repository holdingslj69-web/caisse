// Les Fidèles du Bistrot — fonction serveur « points-ticket » (projet Supabase fideles-du-seze)
// Le client scanne le QR imprimé sur sa note (page points.html de la caisse) :
//   • action « info »     : le QR est-il encore valable ? (montant du repas, date limite)
//   • action « reclamer » : crée sa carte (ou retrouve celle de son e-mail) et crédite les points de ce ticket, une seule fois.
// Publique (le client n'a pas de compte) : à déployer SANS vérification du jeton (« Verify JWT » décoché).
// Le bon à usage unique imprimé sur le ticket sert de preuve d'achat : sans lui, rien n'est créé ni crédité.
// Vie privée : la réponse est la même que l'e-mail ait déjà une carte ou non (on ne révèle pas qui est client),
// et la carte n'est jamais affichée sur la page : le client la retrouve par l'e-mail reçu.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SECRETE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLE_PUBLIQUE = premiere("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY") || CLE_SECRETE;
const admin = createClient(URL_SB, CLE_SECRETE, { auth: { persistSession: false, autoRefreshToken: false } });
const SITE = "https://fideles-du-seze.pages.dev/";

const MESSAGES: Record<string, string> = {
  inconnu: "Ce QR code n'est pas reconnu. Vérifiez que vous avez bien scanné le QR de votre note.",
  annule: "Ce ticket a été annulé : il ne donne pas de points.",
  utilise: "Les points de ce ticket ont déjà été crédités.",
  expire: "Ce QR code a expiré. Pensez à scanner votre carte à la caisse lors de votre prochaine visite !",
};

async function empreinte(code: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, message: "Méthode non autorisée." }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, message: "Requête illisible." }, 400); }

  // 1. Le bon du ticket (20 caractères tirés au hasard par la caisse)
  const code = String(b.bon || "").trim().toLowerCase();
  if (!/^[0-9a-f]{20}$/.test(code)) return json({ ok: false, etat: "inconnu", message: MESSAGES.inconnu }, 400);
  const hash = await empreinte(code);
  const { data: info, error: ei } = await admin.rpc("bon_ticket_info", { p_hash: hash });
  if (ei || !info) return json({ ok: false, message: "Service momentanément indisponible, réessayez dans un instant." }, 500);
  if (!info.programme_actif) return json({ ok: false, etat: "ferme", message: "Le programme de fidélité est en pause pour le moment." });
  if (info.etat !== "ok") return json({ ok: false, etat: info.etat, message: MESSAGES[info.etat] || MESSAGES.inconnu });
  if (b.action === "info") return json({ ok: true, etat: "ok", montant: info.montant, expire_le: info.expire_le, points_par_euro: info.points_par_euro });
  if (b.action !== "reclamer") return json({ ok: false, message: "Action inconnue." }, 400);

  // 2. Contrôles (le client remplit et coche lui-même, sur son téléphone)
  const prenom = String(b.prenom || "").trim().slice(0, 40);
  const email = String(b.email || "").trim().toLowerCase().slice(0, 120);
  const tel = String(b.telephone || "").replace(/[^\d+]/g, "").slice(0, 20) || null;
  const naissance = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date_naissance || "")) ? String(b.date_naissance) : null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ ok: false, message: "Adresse e-mail invalide." }, 400);
  const { data: deja } = await admin.rpc("fidele_carte_par_email", { p_email: email });
  let qr: string | null = deja?.qr || null;
  if (!qr) {
    if (!prenom) return json({ ok: false, message: "Le prénom est obligatoire." }, 400);
    if (b.majeur !== true) return json({ ok: false, message: "Le programme est réservé aux personnes majeures." }, 400);
    if (b.cgu !== true) return json({ ok: false, message: "Il faut accepter le règlement du programme." }, 400);
    const sms = b.consent_sms === true && !!tel;

    // 3. Nouvelle carte (même création que la caisse et le comptoir)
    const { data: u, error: eu } = await admin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { prenom } });
    if (eu || !u?.user) return json({ ok: false, message: "Impossible de créer votre carte pour le moment, réessayez." }, 400);
    const { data: c, error: ec } = await admin.rpc("fidele_creer_carte", {
      p_id: u.user.id, p_email: email, p_prenom: prenom, p_nom: null, p_tel: tel, p_naissance: naissance, p_sms: sms,
    });
    if (ec || !c?.qr) {
      await admin.auth.admin.deleteUser(u.user.id);
      return json({ ok: false, message: "Impossible de créer votre carte pour le moment, réessayez." }, 400);
    }
    qr = c.qr;
  }

  // 4. Points du ticket (une seule fois : le bon est verrouillé puis marqué utilisé)
  const { data: credit, error: ep } = await admin.rpc("bon_ticket_utiliser", { p_hash: hash, p_jeton: qr });
  if (ep || !credit?.ok) return json({ ok: false, message: (ep?.message || "Points non crédités.").replace(/^.*?:\s(?=[A-ZÀ-Ý])/, "") }, 400);

  // 5. E-mail pour ouvrir sa carte sur son téléphone (un échec n'annule rien)
  const anon = createClient(URL_SB, CLE_PUBLIQUE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: em } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: SITE } });

  // Même réponse pour une carte nouvelle ou existante (on ne révèle pas si l'e-mail était déjà client)
  return json({ ok: true, points: credit.points, email_envoye: !em,
    message: `${credit.points} point${credit.points > 1 ? "s" : ""} ajouté${credit.points > 1 ? "s" : ""} à la carte liée à ${email}.` });
});
