// Supabase Edge Function « fideles-notifier » (projet « schedule », base commune, sans « Verify JWT ») — notifications sur téléphone (web push), gratuites.
// Modes : { mode: "cle" } → clé publique ; { mode: "auto" } → envoi automatique (appelé chaque heure) ;
//         { mode: "manuel", client_id, statut, texte } → bouton « Prévenir » du gérant.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-etab",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SECRETE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLE_PUBLIQUE = premiere("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_SB, CLE_SECRETE, { auth: { persistSession: false } });

async function cles() {
  const lu = await admin.from("fid_cles_push").select("*").eq("id", 1).maybeSingle();
  if (lu.error) throw new Error("lecture clés : " + lu.error.message);
  if (lu.data) return lu.data;
  const k = webpush.generateVAPIDKeys();
  const ec = await admin.from("fid_cles_push").upsert({ id: 1, publique: k.publicKey, privee: k.privateKey }, { onConflict: "id", ignoreDuplicates: true });
  if (ec.error) throw new Error("création clés : " + ec.error.message);
  const relu = await admin.from("fid_cles_push").select("*").eq("id", 1).single();
  if (relu.error) throw new Error("relecture clés : " + relu.error.message);
  return relu.data;
}

type Etab = { owner_id: string; code: string; nom: string; programme: string; email_contact: string };
async function envoyer(etab: Etab, clientId: string, texte: string, mode: "auto" | "manuel" | "annonce", titre = etab.programme) {
  const { data: subs } = await admin.from("fid_push_abonnements").select("*").eq("owner_id", etab.owner_id).eq("client_id", clientId);
  let ok = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ titre, corps: texte, url: "./?r=" + etab.code }),
        { TTL: 86400 },
      );
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("fid_push_abonnements").delete().eq("id", s.id); // téléphone désabonné
    }
  }
  await admin.from("fid_notifications_envoyees").insert({ owner_id: etab.owner_id, client_id: clientId, mode, texte, appareils: ok });
  return ok;
}

// Loi Évin : pas de promotion de boissons alcoolisées par notification
const ALCOOL = /\b(alcool\w*|vins?|bi[eè]res?|cocktails?|ap[ée]ro\w*|spritz\w*|champagnes?|ros[ée]s?|rhums?|whiske?y|gin|vodka|pastis|ti'?punch|mojitos?|pintes?|shots?|cidres?|liqueurs?|digestifs?)\b/i;

const message = (prenom: string, manque: number, vise: string, nom: string) =>
  `${prenom}, plus que ${manque} point${manque > 1 ? "s" : ""} avant le statut « ${vise} » ! À très vite — ${nom}.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const k = await cles();
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (req.method === "GET" || body.mode === "cle") return json({ publique: k.publique });

    const { data: etabs } = await admin.from("fid_reglages").select("owner_id, code, nom, programme, email_contact");
    const contact = (e?: Etab | null) => webpush.setVapidDetails("mailto:" + (e?.email_contact || "contact@lespetitspotins.fr"), k.publique, k.privee);

    if (body.mode === "auto") {
      const { data: liste, error } = await admin.rpc("fid_notifs_auto");
      if (error) return json({ erreur: error.message }, 500);
      let envoyes = 0;
      for (const c of liste || []) {
        const e = (etabs as Etab[]).find((x) => x.owner_id === c.owner_id);
        if (!e) continue;
        contact(e);
        const n = await envoyer(e, c.client_id, message(c.prenom, c.manque, c.statut_vise, e.nom), "auto");
        await admin.from("fid_proximite_statut").update({ notifie_le: new Date().toISOString() }).eq("client_id", c.client_id);
        if (n) envoyes++;
      }
      return json({ candidats: (liste || []).length, envoyes });
    }

    // réservé au gérant connecté
    const utilisateur = createClient(URL_SB, CLE_PUBLIQUE, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "", "x-etab": req.headers.get("x-etab") || "" } },
      auth: { persistSession: false },
    });
    const { data: g } = await utilisateur.rpc("fid_is_gerant");
    const etab = (etabs as Etab[] || []).find((x) => x.code === req.headers.get("x-etab"));
    if (!g || !etab) return json({ erreur: "Réservé au gérant" }, 403);
    contact(etab);

    if (body.mode === "annonce") {
      const GROUPES: Record<string, string> = {
        tous: "Tous les clients", abonnes: "Abonnés café", non_abonnes: "Non abonnés", statut: "Statut",
        anniv_mois: "Anniversaire ce mois-ci", nouveaux: "Nouveaux (30 jours)", inactifs: "Clients inactifs",
      };
      const groupe = String(body.groupe || "");
      if (!GROUPES[groupe]) return json({ erreur: "Groupe inconnu" }, 400);
      const titre = String(body.titre || etab.nom).trim().slice(0, 60) || etab.nom;
      const texte = String(body.texte || "").trim().slice(0, 300);
      if (!texte) return json({ erreur: "Message vide" }, 400);
      if (ALCOOL.test(titre + " " + texte)) return json({ erreur: "alcool" }, 400);
      const statut = groupe === "statut" ? String(body.statut || "") : null;
      const { data: dest, error } = await admin.rpc("fid_destinataires", { p_owner: etab.owner_id, p_groupe: groupe, p_statut: statut });
      if (error) return json({ erreur: error.message }, 500);
      let appareils = 0, clients = 0;
      let liste = (dest || []) as { client_id: string }[];
      const choix = Array.isArray(body.client_ids);
      if (choix) { const sel = new Set(body.client_ids.map(String)); liste = liste.filter((d) => sel.has(d.client_id)); }
      if (!liste.length) return json({ erreur: "Aucun destinataire" }, 400);
      for (let i = 0; i < liste.length; i += 10) {
        const res = await Promise.all(liste.slice(i, i + 10).map((d) => envoyer(etab, d.client_id, texte, "annonce", titre)));
        for (const n of res) { appareils += n; if (n) clients++; }
      }
      await admin.from("fid_annonces").insert({
        owner_id: etab.owner_id,
        titre, texte, groupe, groupe_libelle: GROUPES[groupe] + (statut ? " « " + statut + " »" : "") + (choix ? ` (sélection de ${liste.length})` : ""), clients, appareils,
      });
      return json({ clients, appareils });
    }

    if (body.mode === "manuel") {
      const texte = String(body.texte || "").trim().slice(0, 300);
      if (!body.client_id || !texte) return json({ erreur: "Paramètres manquants" }, 400);
      if (ALCOOL.test(texte)) return json({ erreur: "alcool" }, 400);
      const { data: cl } = await admin.from("fid_clients").select("id").eq("id", body.client_id).eq("owner_id", etab.owner_id).maybeSingle();
      if (!cl) return json({ erreur: "Client inconnu" }, 404); // jamais le client d'un autre restaurant
      const n = await envoyer(etab, cl.id, texte, "manuel");
      if (n && body.statut) {
        await admin.from("fid_proximite_statut").upsert(
          { owner_id: etab.owner_id, client_id: cl.id, statut_vise: body.statut, notifie_le: new Date().toISOString() },
          { onConflict: "client_id" },
        );
      }
      return json({ appareils: n });
    }
    return json({ erreur: "Mode inconnu" }, 400);
  } catch (e) {
    return json({ erreur: String(e) }, 500);
  }
});
