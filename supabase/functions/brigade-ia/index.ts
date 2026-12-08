// Fonction serveur Brigade : lecture des factures, bons de livraison, relevés et tickets en photo,
// et assistant (fiches techniques, commandes). Le navigateur envoie la consigne et les images ;
// la fonction vérifie que l'appelant est le gérant ou un responsable, puis interroge Claude.
// La clé Anthropic (secret ANTHROPIC_API_KEY) ne quitte jamais le serveur.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINES = ["https://holdingslj69-web.github.io", "http://localhost:8765", "http://localhost:8766"];
const MODELE = "claude-opus-5-5";
const TYPES_IMAGE = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const MAX_IMAGES = 6;
const MAX_OCTETS = 20 * 1024 * 1024; // corps de requête (images en base64 comprises)

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(o) ? o : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const anthropic = new Anthropic(); // lit ANTHROPIC_API_KEY

Deno.serve(async (req) => {
  const h = { ...cors(req), "Content-Type": "application/json" };
  const rep = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: h });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return rep(405, { erreur: "Méthode non autorisée." });
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return rep(503, { code: "not_configured", erreur: "Clé Anthropic absente : ajouter le secret ANTHROPIC_API_KEY dans Supabase." });

  // Qui appelle ? Seuls le gérant et les responsables de l'établissement
  const jeton = req.headers.get("authorization") ?? "";
  const cle = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, cle, {
    global: { headers: { Authorization: jeton } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: refus } = await sb.rpc("brigade_moi");
  if (refus) return rep(403, { code: "not_granted", erreur: "Réservé au gérant et aux responsables." });

  const brut = await req.text();
  if (brut.length > MAX_OCTETS) return rep(413, { code: "too_large", erreur: "Fichiers trop lourds." });
  let corps: { prompt?: string; images?: { type: string; data: string }[] };
  try { corps = JSON.parse(brut); } catch { return rep(400, { erreur: "Requête illisible." }); }
  const consigne = String(corps.prompt ?? "").slice(0, 60000);
  if (!consigne) return rep(400, { erreur: "Consigne vide." });
  const pieces = (Array.isArray(corps.images) ? corps.images : []).slice(0, MAX_IMAGES);

  const contenu: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const p of pieces) {
    if (p?.type === "application/pdf") {
      contenu.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: String(p.data) } });
    } else if (TYPES_IMAGE.includes(p?.type)) {
      contenu.push({ type: "image", source: { type: "base64", media_type: p.type as "image/jpeg", data: String(p.data) } });
    }
  }
  contenu.push({ type: "text", text: consigne });

  try {
    const r = await anthropic.beta.messages.create({
      model: MODELE,
      max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: "Tu travailles pour un restaurant français. Quand la consigne demande du JSON, réponds uniquement avec ce JSON, sans texte ni balises autour.",
      messages: [{ role: "user", content: contenu }],
    });
    if (r.stop_reason === "refusal") return rep(422, { code: "refused", erreur: "Lecture refusée pour ce document." });
    const texte = r.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    return rep(200, { texte, tronque: r.stop_reason === "max_tokens" });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return rep(429, { code: "rate_limited", erreur: "Trop de demandes : réessaie dans une minute." });
    if (e instanceof Anthropic.AuthenticationError) return rep(503, { code: "not_configured", erreur: "Clé Anthropic refusée : vérifier le secret ANTHROPIC_API_KEY." });
    if (e instanceof Anthropic.APIError) return rep(502, { erreur: "Le service de lecture ne répond pas (" + e.status + ")." });
    return rep(500, { erreur: "Lecture impossible pour le moment." });
  }
});
