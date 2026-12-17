// Fonction serveur « ia-photo » (Supabase Edge Function, Deno).
// - Seul endroit où l'API Claude est appelée : la clé ANTHROPIC_API_KEY est un secret
//   du projet Supabase (supabase secrets set ANTHROPIC_API_KEY=...), jamais dans le navigateur ni dans git.
// - Vérifie que l'appelant est connecté ET membre de l'établissement demandé (RLS via son jeton).
// - L'IA propose, l'humain valide : la réponse est affichée en bleu dans l'appli tant qu'elle n'est pas validée.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELE = "claude-opus-5-5";
const CORS = {
  "Access-Control-Allow-Origin": Deno.env.get("SUITE_ORIGINE") ?? "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Petits constructeurs de schéma JSON (structured outputs : tout requis, pas de champ libre).
const obj = (props: Record<string, unknown>) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false });
const arr = (items: unknown) => ({ type: "array", items });
const S = { type: "string" }, N = { type: "number" }, Nn = { type: ["number", "null"] }, Sn = { type: ["string", "null"] };

const PHOTOS: Record<string, { consigne: string; schema: unknown }> = {
  facture: { consigne: "Facture fournisseur. Dates au format AAAA-MM-JJ, montants HT en euros.",
    schema: obj({ fournisseur: S, numero: Sn, date: Sn, total_ht: Nn, lignes: arr(obj({ libelle: S, quantite: N, unite: Sn, prix_unitaire_ht: Nn })) }) },
  bon_livraison: { consigne: "Bon de livraison : produits et quantités livrées.",
    schema: obj({ fournisseur: Sn, lignes: arr(obj({ libelle: S, quantite: N })) }) },
  etiquette_vin: { consigne: "Étiquette de vin. couleur parmi rouge, blanc, rose, effervescent, autre.",
    schema: obj({ domaine: S, appellation: Sn, millesime: Nn, couleur: Sn, region: Sn, prix_achat_ht: Nn }) },
  etiquette_produit: { consigne: "Étiquette produit alimentaire pour la traçabilité : numéro de lot et DLC/DDM (AAAA-MM-JJ).",
    schema: obj({ produit: S, numero_lot: Sn, dlc: Sn, fournisseur: Sn, temperature: Nn }) },
  ticket_z: { consigne: "Ticket Z de caisse (clôture journalière). jour au format AAAA-MM-JJ, montants TTC en euros.",
    schema: obj({ jour: Sn, total_ttc: Nn, couverts: Nn, tva: arr(obj({ taux: N, ttc: N })), reglements: obj({ cb: Nn, especes: Nn, titre_resto: Nn, autre: Nn }) }) },
  carte_papier: { consigne: "Carte ou menu de restaurant : rubriques, plats, prix TTC en euros.",
    schema: obj({ rubriques: arr(obj({ nom: S, elements: arr(obj({ nom: S, prix: Nn })) })) }) },
  contrat: { consigne: "Contrat de travail (France, HCR). Ne relève QUE : nom, poste, type de contrat, heures hebdo, taux horaire brut, date d'entrée (AAAA-MM-JJ), catégorie (emp, maitrise, cadre). N'extrais aucune donnée de santé, numéro de sécurité sociale ou coordonnée bancaire.",
    schema: obj({ nom: S, poste: Sn, type_contrat: Sn, contrat_heures: Nn, taux_horaire: Nn, entree_le: Sn, categorie: Sn }) },
};

const TEXTES: Record<string, string> = {
  reponse_avis: "Rédige une réponse publique à cet avis client, courte (3 à 5 phrases), polie, sans promesse commerciale ni donnée personnelle. Respecte le ton et la signature indiqués.",
  traduction: "Traduis ce nom de plat (et sa description s'il y en a une) en anglais, de façon naturelle pour une carte de restaurant. Réponds uniquement par la traduction.",
  publication: "Rédige une courte publication pour les réseaux sociaux du restaurant (2 à 3 phrases). Si elle parle d'alcool, respecte la loi Évin : information objective, pas d'incitation, pas d'association à la fête ou à la performance.",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ erreur: "méthode" }, 405);

  const jeton = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: jeton } } });
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return json({ erreur: "non connecté" }, 401);

  let corps: any;
  try { corps = await req.json(); } catch { return json({ erreur: "corps invalide" }, 400); }
  const etab = String(corps.etablissement_id ?? "");
  // Lecture soumise à la RLS : ne renvoie la ligne que si l'utilisateur est membre de cet établissement.
  const { data: e } = await sb.from("etablissements").select("id, nom, reglages").eq("id", etab).maybeSingle();
  if (!e) return json({ erreur: "établissement non autorisé" }, 403);

  const client = new Anthropic(); // lit ANTHROPIC_API_KEY (secret Supabase)
  const systeme = `Tu es l'assistant d'une suite de gestion pour restaurateurs, établissement « ${e.nom} ». ` +
    "Tu proposes, le restaurateur valide : si une information est illisible ou absente, mets null plutôt que de deviner.";

  try {
    if (corps.mode === "photo") {
      const p = PHOTOS[corps.type];
      if (!p) return json({ erreur: "type inconnu" }, 400);
      const media = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(corps.media_type) ? corps.media_type : "image/jpeg";
      if (typeof corps.image !== "string" || corps.image.length > 7_000_000) return json({ erreur: "image absente ou trop lourde" }, 400);
      const r = await client.beta.messages.create({
        model: MODELE, max_tokens: 8000, system: systeme,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: p.schema } },
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: media, data: corps.image } },
          { type: "text", text: p.consigne },
        ] }],
      } as any);
      if (r.stop_reason === "refusal") return json({ erreur: "lecture refusée" }, 422);
      const t = r.content.find((b: any) => b.type === "text") as any;
      return json(JSON.parse(t?.text ?? "{}"));
    }
    if (corps.mode === "texte") {
      const consigne = TEXTES[corps.type];
      if (!consigne) return json({ erreur: "type inconnu" }, 400);
      const reg = (e.reglages ?? {}) as Record<string, string>;
      const r = await client.beta.messages.create({
        model: MODELE, max_tokens: 2000, system: systeme,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: "low" },
        messages: [{ role: "user", content: `${consigne}\nTon : ${reg.ton ?? "chaleureux"}. Signature : ${reg.signature ?? "L'équipe"}.\nContexte :\n${JSON.stringify(corps.contexte ?? {}).slice(0, 8000)}` }],
      } as any);
      if (r.stop_reason === "refusal") return json({ erreur: "rédaction refusée" }, 422);
      const texte = r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim();
      return json({ texte });
    }
    return json({ erreur: "mode inconnu" }, 400);
  } catch (err) {
    if (err instanceof Anthropic.APIError) return json({ erreur: "assistant indisponible", statut: err.status }, 502);
    return json({ erreur: "erreur serveur" }, 500);
  }
});
