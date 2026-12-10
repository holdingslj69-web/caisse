// Les Fidèles du Bistrot — fonction serveur « creer-fidele » (projet Supabase fideles-du-seze)
// Création express d'une carte de fidèle au comptoir ou à la caisse, en quelques secondes :
// prénom + e-mail (+ téléphone, date de naissance facultatifs). Le client confirme lui-même sur l'écran
// qu'il est majeur et qu'il accepte le règlement ; l'accord SMS promo est séparé et facultatif (RGPD).
// La carte est créée tout de suite (QR utilisable immédiatement) et le client reçoit un e-mail
// pour retrouver sa carte sur son téléphone.
// Appelants autorisés : la caisse (code de liaison « pont caisse ») ou un membre de l'équipe connecté.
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
const admin = createClient(URL_SB, CLE_SECRETE, { auth: { persistSession: false, autoRefreshToken: false } });
const SITE = "https://fideles-du-seze.pages.dev/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, message: "Méthode non autorisée." }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ ok: false, message: "Requête illisible." }, 400); }

  // 1. Qui crée la carte ? La caisse (code de liaison) ou un membre de l'équipe connecté
  let autorise = false;
  if (b.p_code) {
    const { data: ok } = await admin.rpc("pont_caisse_code_ok", { p_code: String(b.p_code) });
    autorise = ok === true;
  } else {
    const jeton = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data } = await admin.auth.getUser(jeton);
    if (data?.user) {
      const { data: ok } = await admin.rpc("fidele_est_staff", { p_user: data.user.id });
      autorise = ok === true;
    }
  }
  if (!autorise) return json({ ok: false, message: "Création réservée à l'équipe du Bistrot." }, 403);

  // 2. Contrôles (consentements donnés par le client lui-même à l'écran)
  const prenom = String(b.prenom || "").trim().slice(0, 40);
  const email = String(b.email || "").trim().toLowerCase().slice(0, 120);
  const tel = String(b.telephone || "").replace(/[^\d+]/g, "").slice(0, 20) || null;
  const naissance = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date_naissance || "")) ? String(b.date_naissance) : null;
  if (!prenom) return json({ ok: false, message: "Le prénom est obligatoire." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ ok: false, message: "Adresse e-mail invalide." }, 400);
  if (b.majeur !== true) return json({ ok: false, message: "Le programme est réservé aux personnes majeures." }, 400);
  if (b.cgu !== true) return json({ ok: false, message: "Le client doit accepter le règlement du programme." }, 400);
  const sms = b.consent_sms === true && !!tel;

  // 3. Déjà client ? On renvoie sa carte (pas de doublon)
  const { data: deja } = await admin.rpc("fidele_carte_par_email", { p_email: email });
  if (deja?.qr) return json({ ok: true, deja: true, prenom: deja.prenom, qr: deja.qr, message: `${deja.prenom} a déjà une carte : elle est ajoutée.` });

  // 4. Compte + carte
  const { data: u, error: eu } = await admin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { prenom } });
  if (eu || !u?.user) return json({ ok: false, message: "Impossible de créer le compte (" + (eu?.message || "erreur") + ")." }, 400);
  const { data: c, error: ec } = await admin.rpc("fidele_creer_carte", {
    p_id: u.user.id, p_email: email, p_prenom: prenom, p_nom: String(b.nom || "").trim().slice(0, 40) || null, p_tel: tel, p_naissance: naissance, p_sms: sms,
  });
  if (ec || !c?.qr) {
    await admin.auth.admin.deleteUser(u.user.id);
    return json({ ok: false, message: "Carte non créée (" + (ec?.message || "erreur") + ")." }, 400);
  }

  // 5. E-mail au client pour retrouver sa carte sur son téléphone (un échec n'empêche pas la carte)
  let emailEnvoye = true;
  const anon = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY") || CLE_SECRETE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: em } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: SITE } });
  if (em) emailEnvoye = false;

  return json({ ok: true, deja: false, prenom: c.prenom, qr: c.qr, email_envoye: emailEnvoye,
    message: `Carte de ${c.prenom} créée.` + (emailEnvoye ? " Un e-mail lui permet de la retrouver sur son téléphone." : "") });
});
