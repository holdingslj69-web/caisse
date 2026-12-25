// Brigade — lecture des photos (factures, bons de livraison, relevés, tickets Z) avec l'IA de Cloudflare.
// GRATUIT : Workers AI, 10 000 « neurons » par jour inclus dans le plan gratuit (des dizaines de factures par jour).
// Aucune clé à créer : le Worker utilise la liaison « AI » de son compte Cloudflare.
//
// Installation (tableau de bord Cloudflare) : Workers & Pages › Créer › Worker « brigade-ia » › coller ce fichier ›
// Paramètres › Liaisons › Ajouter › Workers AI, nom de variable « AI ».
//
// Version vendue : même fichier dans un AUTRE Worker, avec les variables SUPABASE_URL (projet des clients), SITES (adresses du site,
// séparées par des virgules) et SUITE = "1" (compte les lectures par restaurant, limite dans supabase/suite_v1.sql). Prévoir l'offre Workers payante.
//
// Sécurité : le Worker ne répond qu'à l'appli (origine github.io) et vérifie auprès de Supabase que l'appelant
// est le gérant ou un responsable (même contrôle que les autres fonctions). Rien n'est stocké.

const SUPABASE = "https://hgxpvmviywaudtrhosdl.supabase.co";
const SITES_BISTROT = ["https://holdingslj69-web.github.io", "https://le-bistrot.pages.dev", "http://localhost:8765", "http://localhost:8766"];
const MODELES = ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"];
const TYPES_IMAGE = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const MAX_IMAGES = 6;
const MAX_OCTETS = 20 * 1024 * 1024;
const SYSTEME = "Tu travailles pour un restaurant français. Tu lis avec soin les documents en photo (factures, bons de livraison, relevés, tickets). Quand la consigne demande du JSON, réponds uniquement avec ce JSON, sans texte ni balises autour.";

function cors(req, env) {
  const o = req.headers.get("origin") || "", ORIGINES = env.SITES ? env.SITES.split(",").map(x => x.trim()) : SITES_BISTROT;
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(o) ? o : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export default {
  async fetch(req, env) {
    const h = { ...cors(req, env), "Content-Type": "application/json" };
    const rep = (status, body) => new Response(JSON.stringify(body), { status, headers: h });
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req, env) });
    if (req.method !== "POST") return rep(405, { erreur: "Méthode non autorisée." });
    if (!env.AI) return rep(503, { code: "not_configured", erreur: "Liaison Workers AI absente : Paramètres › Liaisons › Workers AI (nom AI)." });

    // Qui appelle ? Seuls le gérant et les responsables (contrôle fait par Supabase)
    const jeton = req.headers.get("authorization") || "", cle = req.headers.get("apikey") || "";
    if (!jeton || !cle) return rep(403, { code: "not_granted", erreur: "Réservé au gérant et aux responsables." });
    const moi = await fetch(`${env.SUPABASE_URL || SUPABASE}/rest/v1/rpc/brigade_moi`, {
      method: "POST", headers: { apikey: cle, Authorization: jeton, "Content-Type": "application/json" }, body: "{}",
    }).catch(() => null);
    if (!moi || !moi.ok) return rep(403, { code: "not_granted", erreur: "Réservé au gérant et aux responsables." });

    const brut = await req.text();
    if (brut.length > MAX_OCTETS) return rep(413, { code: "too_large", erreur: "Fichiers trop lourds." });
    let corps;
    try { corps = JSON.parse(brut); } catch { return rep(400, { erreur: "Requête illisible." }); }
    const consigne = String(corps.prompt || "").slice(0, 60000);
    if (!consigne) return rep(400, { erreur: "Consigne vide." });
    const pieces = (Array.isArray(corps.images) ? corps.images : []).slice(0, MAX_IMAGES);
    if (pieces.some(p => p && p.type === "application/pdf")) {
      return rep(415, { code: "bad_image", erreur: "Les PDF ne sont pas lus : prends la facture en photo (ou une capture d'écran du PDF)." });
    }

    const contenu = [{ type: "text", text: consigne }];
    for (const p of pieces) {
      if (p && TYPES_IMAGE.includes(p.type)) contenu.push({ type: "image_url", image_url: { url: `data:${p.type};base64,${String(p.data)}` } });
    }
    const messages = [{ role: "system", content: SYSTEME }, { role: "user", content: contenu }];

    // Version vendue : une lecture de plus au compteur du restaurant (module payé et limite du mois vérifiés par la base)
    if (env.SUITE) {
      const c = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/suite_ia_compter`, { method: "POST", headers: { apikey: cle, Authorization: jeton, "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
      if (!c || !c.ok) {
        const m = c ? String((await c.json().catch(() => ({}))).message || "") : "";
        return /^(IA_LIMITE|ABONNEMENT): /.test(m) ? rep(429, { code: "rate_limited", erreur: m.replace(/^[A-Z_]+: /, "") }) : rep(503, { erreur: "Lecture impossible pour le moment, réessaie." });
      }
    }

    let derniere = "";
    for (const modele of MODELES) {             // si un modèle échoue, on essaie le suivant
      try {
        const r = await env.AI.run(modele, { messages, max_tokens: 8000, temperature: 0.1 });
        let texte = r && r.response;
        if (texte && typeof texte !== "string") texte = JSON.stringify(texte);   // certains modèles renvoient déjà le JSON décodé
        if (texte) return rep(200, { texte, modele });
        derniere = "réponse vide";
      } catch (e) {
        derniere = String(e && e.message || e);
        if (/neuron|daily|limit|quota|4006/i.test(derniere)) {
          return rep(429, { code: "rate_limited", erreur: "Limite gratuite du jour atteinte : réessaie demain (ou saisis la facture à la main)." });
        }
      }
    }
    return rep(502, { erreur: "Lecture impossible pour le moment (" + derniere.slice(0, 120) + ")." });
  },
};
