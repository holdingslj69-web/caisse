// Fonction serveur Brigade : lecture des factures, bons de livraison, relevés et tickets en photo,
// et assistant (fiches techniques, commandes). Le navigateur envoie la consigne et les images ;
// la fonction vérifie que l'appelant est le gérant ou un responsable, puis interroge l'IA.
//
// IA utilisée :
//   • Gemini (Google), GRATUIT : secret GEMINI_API_KEY (clé créée sur aistudio.google.com, sans carte bancaire).
//     Pour un établissement en France (EEE), Google n'utilise ni les photos ni les réponses pour entraîner ses modèles.
//   • Sinon Claude (Anthropic), payant (quelques centimes par document) : secret ANTHROPIC_API_KEY.
// Les clés ne quittent jamais le serveur.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINES = ["https://holdingslj69-web.github.io", "https://le-bistrot.pages.dev", "http://localhost:8765", "http://localhost:8766"];
const MODELES_GEMINI = (Deno.env.get("GEMINI_MODELES") ?? "gemini-3.5-flash,gemini-2.5-flash").split(",").map((m) => m.trim()).filter(Boolean);
const MODELE_CLAUDE = "claude-opus-5-5";
const TYPES_IMAGE = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const MAX_IMAGES = 6;
const MAX_OCTETS = 20 * 1024 * 1024; // corps de requête (images en base64 comprises)
const SYSTEME = "Tu travailles pour un restaurant français. Quand la consigne demande du JSON, réponds uniquement avec ce JSON, sans texte ni balises autour.";

type Piece = { type: string; data: string };
class ErreurIA extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.includes(o) ? o : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// ------------------------------------------------------------------ Gemini (gratuit)
async function gemini(cle: string, consigne: string, pieces: Piece[]) {
  const parts: unknown[] = [];
  for (const p of pieces) {
    if (p?.type === "application/pdf" || TYPES_IMAGE.includes(p?.type)) parts.push({ inline_data: { mime_type: p.type, data: String(p.data) } });
  }
  parts.push({ text: consigne });
  const corps = JSON.stringify({
    system_instruction: { parts: [{ text: SYSTEME }] },
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 16000 },
  });
  let derniere: ErreurIA | null = null;
  for (const modele of MODELES_GEMINI) {         // si un modèle est indisponible ou saturé, on essaie le suivant
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modele}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": cle }, body: corps,
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      if (j.promptFeedback?.blockReason) throw new ErreurIA(422, "refused", "Lecture refusée pour ce document.");
      const c = j.candidates?.[0];
      const texte = (c?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      if (!texte && c?.finishReason === "SAFETY") throw new ErreurIA(422, "refused", "Lecture refusée pour ce document.");
      return { texte, tronque: c?.finishReason === "MAX_TOKENS" };
    }
    if (r.status === 400 && /api key/i.test(j.error?.message ?? "")) throw new ErreurIA(503, "not_configured", "Clé Gemini refusée : vérifier le secret GEMINI_API_KEY.");
    if (r.status === 401 || r.status === 403) throw new ErreurIA(503, "not_configured", "Clé Gemini refusée : vérifier le secret GEMINI_API_KEY.");
    derniere = r.status === 429
      ? new ErreurIA(429, "rate_limited", "Trop de lectures d'un coup (limite gratuite) : réessaie dans une minute.")
      : new ErreurIA(502, "error", "Le service de lecture ne répond pas (" + r.status + ").");
    if (![404, 429, 500, 503].includes(r.status)) break;
  }
  throw derniere ?? new ErreurIA(500, "error", "Lecture impossible pour le moment.");
}

// ------------------------------------------------------------------ Claude (payant, si pas de clé Gemini)
async function claude(consigne: string, pieces: Piece[]) {
  const { default: Anthropic } = await import("npm:@anthropic-ai/sdk");
  const anthropic = new Anthropic(); // lit ANTHROPIC_API_KEY
  const contenu: unknown[] = [];
  for (const p of pieces) {
    if (p?.type === "application/pdf") contenu.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: String(p.data) } });
    else if (TYPES_IMAGE.includes(p?.type)) contenu.push({ type: "image", source: { type: "base64", media_type: p.type, data: String(p.data) } });
  }
  contenu.push({ type: "text", text: consigne });
  try {
    // deno-lint-ignore no-explicit-any
    const r: any = await anthropic.beta.messages.create({
      model: MODELE_CLAUDE, max_tokens: 16000, output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      system: SYSTEME,
      // deno-lint-ignore no-explicit-any
      messages: [{ role: "user", content: contenu as any }],
    } as never);
    if (r.stop_reason === "refusal") throw new ErreurIA(422, "refused", "Lecture refusée pour ce document.");
    const texte = r.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
    return { texte, tronque: r.stop_reason === "max_tokens" };
  } catch (e) {
    if (e instanceof ErreurIA) throw e;
    if (e instanceof Anthropic.RateLimitError) throw new ErreurIA(429, "rate_limited", "Trop de demandes : réessaie dans une minute.");
    if (e instanceof Anthropic.AuthenticationError) throw new ErreurIA(503, "not_configured", "Clé Anthropic refusée : vérifier le secret ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.APIError) throw new ErreurIA(502, "error", "Le service de lecture ne répond pas (" + e.status + ").");
    throw new ErreurIA(500, "error", "Lecture impossible pour le moment.");
  }
}

Deno.serve(async (req) => {
  const h = { ...cors(req), "Content-Type": "application/json" };
  const rep = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: h });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return rep(405, { erreur: "Méthode non autorisée." });
  const cleGemini = Deno.env.get("GEMINI_API_KEY") ?? "";
  if (!cleGemini && !Deno.env.get("ANTHROPIC_API_KEY")) {
    return rep(503, { code: "not_configured", erreur: "Lecture des photos pas encore branchée : ajouter le secret GEMINI_API_KEY (gratuit) dans Supabase." });
  }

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
  let corps: { prompt?: string; images?: Piece[] };
  try { corps = JSON.parse(brut); } catch { return rep(400, { erreur: "Requête illisible." }); }
  const consigne = String(corps.prompt ?? "").slice(0, 60000);
  if (!consigne) return rep(400, { erreur: "Consigne vide." });
  const pieces = (Array.isArray(corps.images) ? corps.images : []).slice(0, MAX_IMAGES);

  try {
    const r = cleGemini ? await gemini(cleGemini, consigne, pieces) : await claude(consigne, pieces);
    return rep(200, r);
  } catch (e) {
    if (e instanceof ErreurIA) return rep(e.status, { code: e.code, erreur: e.message });
    return rep(500, { erreur: "Lecture impossible pour le moment." });
  }
});
