// Supabase Edge Function « fideles-paiement » (projet « schedule », base commune, sans « Verify JWT ») — abonnement café avec Stripe.
// Modes (POST JSON) : abonner, resilier, reprendre, installer (gérant) ; sinon webhook Stripe (en-tête stripe-signature).
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-etab",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const premiere = (nom: string) => { try { return Object.values(JSON.parse(Deno.env.get(nom) || "{}"))[0] as string; } catch { return ""; } };
const CLE_SECRETE = premiere("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLE_PUBLIQUE = premiere("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_SB, CLE_SECRETE, { auth: { persistSession: false } });
const SITE = Deno.env.get("FIDELES_SITE") || "https://le-bistrot.pages.dev/caisse/fideles/";
// La clé STRIPE_SECRET_KEY est celle d'UN restaurant : seul un restaurant dont la ligne fid_stripe est « actif » (posé par l'éditeur) peut s'en servir.
// Avant de vendre l'abonnement à d'autres : Stripe Connect, un compte par restaurant.
async function etablissement(code: string | null) {
  if (!code) return null;
  const { data } = await admin.from("fid_reglages").select("owner_id, code, nom, programme, abonnement_actif, abonnement_prix, fid_stripe(actif, webhook_id, webhook_secret)").eq("code", code).maybeSingle();
  if (!data) return null;
  const st = Array.isArray(data.fid_stripe) ? data.fid_stripe[0] : data.fid_stripe;
  return { ...data, stripe: st as { actif: boolean; webhook_id: string | null; webhook_secret: string | null } | null };
}

const CLE_STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
const stripe = CLE_STRIPE ? new Stripe(CLE_STRIPE, { httpClient: Stripe.createFetchHttpClient() }) : null;

// Dates à l'heure de Paris
const auj = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }); // AAAA-MM-JJ
const finDeMois = (iso: string) => { const [a, m] = iso.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
// Début des prélèvements mensuels : le 1er du mois suivant (vers 2 h à Paris).
// Stripe exige au moins 48 h d'écart : les 2 derniers jours du mois, on part du 1er du mois d'après
// (le client a alors quelques jours offerts, sans rien payer de plus).
function debutPrelevements(): { ts: number; finPremiere: string } {
  const [a, m] = auj().split("-").map(Number);
  let ts = Math.floor(Date.UTC(a, m, 1, 1, 0, 0) / 1000);
  let fin = new Date(Date.UTC(a, m, 0));
  if (ts - Date.now() / 1000 < 49 * 3600) { ts = Math.floor(Date.UTC(a, m + 1, 1, 1, 0, 0) / 1000); fin = new Date(Date.UTC(a, m + 1, 0)); }
  return { ts, finPremiere: fin.toISOString().slice(0, 10) };
}

async function utilisateur(req: Request) {
  const c = createClient(URL_SB, CLE_PUBLIQUE, {
    global: { headers: { Authorization: req.headers.get("Authorization") || "", "x-etab": req.headers.get("x-etab") || "" } },
    auth: { persistSession: false },
  });
  const { data } = await c.auth.getUser();
  return { client: c, user: data.user };
}

async function abonnementCourant(clientId: string) {
  const { data } = await admin.from("fid_abonnements").select("*").eq("client_id", clientId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data;
}

async function webhook(req: Request) {
  const etab = await etablissement(new URL(req.url).searchParams.get("etab"));
  const conf = etab?.stripe;
  if (!stripe || !etab || !conf?.actif || !conf?.webhook_secret) return json({ erreur: "Paiement non configuré" }, 503);
  const corps = await req.text();
  let ev: Stripe.Event;
  try {
    ev = await stripe.webhooks.constructEventAsync(corps, req.headers.get("stripe-signature")!, conf.webhook_secret,
      undefined, Stripe.createSubtleCryptoProvider());
  } catch (_e) {
    return json({ erreur: "Signature invalide" }, 400);
  }
  const o = ev.data.object as any;
  switch (ev.type) {
    case "checkout.session.completed": {
      if (o.mode !== "subscription" || !o.metadata?.client_id) break;
      const { error } = await admin.rpc("fid_demarrer_abonnement", {
        p_client: o.metadata.client_id, p_customer: o.customer, p_subscription: o.subscription,
        p_execution_immediate: o.metadata.execution_immediate === "oui",
      });
      if (error) return json({ erreur: error.message }, 500);
      if (o.metadata.fin_premiere && o.metadata.fin_premiere > finDeMois(auj()))
        await admin.from("fid_abonnements").update({ fin_periode: o.metadata.fin_premiere }).eq("stripe_subscription_id", o.subscription);
      break;
    }
    case "invoice.paid": {
      if (!o.subscription || o.billing_reason === "subscription_create") break;
      await admin.from("fid_abonnements").update({ statut: "actif", fin_periode: finDeMois(auj()) })
        .eq("stripe_subscription_id", o.subscription);
      break;
    }
    case "invoice.payment_failed": {
      if (o.subscription) await admin.from("fid_abonnements").update({ statut: "impaye" }).eq("stripe_subscription_id", o.subscription);
      break;
    }
    case "customer.subscription.updated": {
      await admin.from("fid_abonnements")
        .update({ resiliation_demandee_le: o.cancel_at_period_end ? new Date().toISOString() : null })
        .eq("stripe_subscription_id", o.id);
      break;
    }
    case "customer.subscription.deleted": {
      await admin.from("fid_abonnements").update({ statut: "resilie", resilie_le: new Date().toISOString() })
        .eq("stripe_subscription_id", o.id);
      break;
    }
  }
  return json({ recu: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.headers.get("stripe-signature")) return await webhook(req);
    if (!stripe) return json({ erreur: "Paiement pas encore configuré" }, 503);
    const body = await req.json().catch(() => ({}));
    const { client: u, user } = await utilisateur(req);
    if (!user) return json({ erreur: "Non connecté" }, 401);
    const etab = await etablissement(req.headers.get("x-etab"));
    if (!etab?.stripe?.actif) return json({ erreur: "Paiement pas encore configuré" }, 503);

    if (body.mode === "installer") {
      const { data: g } = await u.rpc("fid_is_gerant");
      if (!g) return json({ erreur: "Réservé au gérant" }, 403);
      const conf = etab.stripe;
      if (conf.webhook_id) { try { await stripe.webhookEndpoints.del(conf.webhook_id); } catch (_e) { /* déjà supprimé */ } }
      const wh = await stripe.webhookEndpoints.create({
        url: URL_SB + "/functions/v1/fideles-paiement?etab=" + etab.code,
        enabled_events: ["checkout.session.completed", "invoice.paid", "invoice.payment_failed",
          "customer.subscription.updated", "customer.subscription.deleted"],
        description: etab.programme,
      });
      await admin.from("fid_stripe").upsert({ owner_id: etab.owner_id, webhook_id: wh.id, webhook_secret: wh.secret,
        mode: CLE_STRIPE.startsWith("sk_live") ? "reel" : "test" });
      return json({ ok: true, mode: CLE_STRIPE.startsWith("sk_live") ? "reel" : "test" });
    }

    const { data: client } = await admin.from("fid_clients").select("id, prenom, email").eq("owner_id", etab.owner_id).eq("user_id", user.id).maybeSingle();
    if (!client) return json({ erreur: "Pas de carte" }, 400);
    const abo = await abonnementCourant(client.id);

    if (body.mode === "abonner") {
      if (!body.cgv) return json({ erreur: "CGV non acceptées" }, 400);
      if (abo && abo.statut !== "resilie" && abo.fin_periode >= auj()) return json({ erreur: "Déjà abonné" }, 400);
      const r = etab;
      if (!r.abonnement_actif) return json({ erreur: "Abonnement indisponible" }, 400);
      const centimes = Math.round(Number(r.abonnement_prix) * 100);
      const deb = debutPrelevements();
      const finMois = new Date(deb.finPremiere + "T00:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        locale: "fr",
        ...(abo?.stripe_customer_id ? { customer: abo.stripe_customer_id } : { customer_email: client.email }),
        line_items: [
          { quantity: 1, price_data: { currency: "eur", unit_amount: centimes, recurring: { interval: "month" },
            product_data: { name: "Abonnement café — " + etab.programme } } },
          { quantity: 1, price_data: { currency: "eur", unit_amount: centimes,
            product_data: { name: `Premier mois (jusqu'au ${finMois})` } } },
        ],
        // Le premier mois est payé tout de suite (ligne « Premier mois ») ; l'abonnement mensuel
        // n'est prélevé qu'à partir du 1er du mois suivant.
        subscription_data: {
          trial_end: deb.ts,
          metadata: { client_id: client.id },
        },
        metadata: { client_id: client.id, execution_immediate: body.execution_immediate ? "oui" : "non", fin_premiere: deb.finPremiere },
        success_url: SITE + "?r=" + etab.code + "&abo=ok",
        cancel_url: SITE + "?r=" + etab.code + "&abo=annule",
      });
      return json({ url: session.url });
    }

    if (body.mode === "resilier" || body.mode === "reprendre") {
      if (!abo?.stripe_subscription_id || abo.statut === "resilie") return json({ erreur: "Pas d'abonnement en cours" }, 400);
      const annuler = body.mode === "resilier";
      await stripe.subscriptions.update(abo.stripe_subscription_id, { cancel_at_period_end: annuler });
      await admin.from("fid_abonnements").update({ resiliation_demandee_le: annuler ? new Date().toISOString() : null }).eq("id", abo.id);
      return json({ ok: true, fin: abo.fin_periode });
    }
    return json({ erreur: "Mode inconnu" }, 400);
  } catch (e) {
    return json({ erreur: String((e as Error).message || e) }, 500);
  }
});
