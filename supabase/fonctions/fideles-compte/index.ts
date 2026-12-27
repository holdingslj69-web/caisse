// Supabase Edge Function « fideles-compte » (projet « schedule », base commune, sans « Verify JWT »).
// Envoie au client le lien qui ouvre sa carte. Les inscriptions libres sont fermées sur ce projet (comptes de l'équipe) :
// c'est donc cette fonction, et elle seule, qui crée les comptes clients, marqués « fidele » (aucun droit dans les autres applis).
// Vie privée : la réponse est la même que l'adresse soit connue ou non.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-etab",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SECRETE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLE_PUBLIQUE = premiere("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY")!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_SB, CLE_SECRETE, options);
const SITE = Deno.env.get("FIDELES_SITE") || "https://le-bistrot.pages.dev/caisse/fideles/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false }, 405);
  const b = await req.json().catch(() => ({}));
  const email = String(b.email || "").trim().toLowerCase().slice(0, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.endsWith(".invalid")) return json({ ok: false, message: "Adresse e-mail invalide." }, 400);
  const { data: etab } = await admin.from("fid_reglages").select("code").eq("code", String(req.headers.get("x-etab") || "")).maybeSingle();
  if (!etab) return json({ ok: false, message: "Programme inconnu." }, 404);
  const jeton = /^[0-9a-f]{32}$/.test(String(b.inscription || "")) ? "&inscription=" + b.inscription : "";

  // Compte déjà existant (client, ou membre de l'équipe) : l'erreur est normale, on envoie simplement le lien
  await admin.auth.admin.createUser({ email, email_confirm: false, app_metadata: { fidele: true } });
  const { error } = await createClient(URL_SB, CLE_PUBLIQUE, options).auth.signInWithOtp({
    email, options: { shouldCreateUser: false, emailRedirectTo: SITE + "?r=" + etab.code + jeton },
  });
  return error ? json({ ok: false, message: "Trop de demandes : réessaie dans un moment." }, 429) : json({ ok: true });
});
