// Supabase Edge Function « comptoir » — l'appareil maître s'ouvre en libre-service (scan + fiche client), sans code.
// Un compte technique « Comptoir » (rôle serveur) est lié à l'appareil maître ; s'il change d'appareil, l'ancien perd l'accès.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SECRETE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_SB, CLE_SECRETE, { auth: { persistSession: false, autoRefreshToken: false } });
const sha256 = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.mode !== "ouvrir") return json({ erreur: "Mode inconnu" }, 400);
    const jeton = typeof body.appareil === "string" ? body.appareil : "";
    const { data: p } = await admin.from("reglages_prives").select("*").eq("id", 1).maybeSingle();
    if (!p?.appareil_maitre_empreinte || jeton.length < 16 || p.appareil_maitre_empreinte !== await sha256(jeton))
      return json({ erreur: "appareil" }, 403);

    // Compte technique du comptoir, recréé si l'appareil maître a changé
    let userId: string | null = p.comptoir_user ?? null;
    if (userId && p.comptoir_empreinte !== p.appareil_maitre_empreinte) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      userId = null;
    }
    if (userId) {
      const { data: existe } = await admin.auth.admin.getUserById(userId);
      if (!existe?.user) userId = null;
    }
    if (!userId) {
      const { data: cree, error } = await admin.auth.admin.createUser({
        email: `comptoir-${crypto.randomUUID()}@equipe.fideles-du-seze.netlify.app`, // adresse technique, jamais utilisée
        email_confirm: true, password: crypto.randomUUID() + crypto.randomUUID(),
        user_metadata: { comptoir: true },
      });
      if (error) return json({ erreur: error.message }, 500);
      userId = cree.user!.id;
      const { error: e2 } = await admin.from("staff").upsert({ user_id: userId, prenom: "Comptoir", role: "serveur", compte_technique: true });
      if (e2) return json({ erreur: e2.message }, 500);
      await admin.from("reglages_prives").update({ comptoir_user: userId, comptoir_empreinte: p.appareil_maitre_empreinte }).eq("id", 1);
    }
    const { data: u } = await admin.auth.admin.getUserById(userId);
    const { data: lien, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user!.email! });
    if (error) return json({ erreur: error.message }, 500);
    return json({ token_hash: lien.properties.hashed_token });
  } catch (e) {
    return json({ erreur: String((e as Error).message || e) }, 500);
  }
});
