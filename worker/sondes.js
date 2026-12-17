// Worker Cloudflare « sondes » (gratuit) : relais pour les sondes Wi-Fi qui ne savent appeler qu'une simple adresse.
// La sonde (ou sa passerelle) appelle :  https://sondes.<compte>.workers.dev/?cle=<clé du frigo>&t=<température>
// (GET ou POST ; la température peut aussi s'appeler temp, tC ou temperature, dans l'adresse ou dans un JSON).
// Le Worker la transmet à la base (fonction publique hyg_sonde de supabase/hygiene_v2.sql). Aucun secret ici :
// la clé publique de Supabase est faite pour être publique ; seule la clé du frigo, gardée par la sonde, compte.
// Installation : Cloudflare › Workers › Créer › coller ce fichier › Deploy, puis mettre l'adresse dans js/config.js (sondesUrl).
const SUPABASE_URL = 'https://hgxpvmviywaudtrhosdl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_sA5e3dexYC4CpD461MWGPQ_NGA6YTee';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    let p = Object.fromEntries(url.searchParams);
    if (request.method === 'POST') {
      try { Object.assign(p, await request.json()); } catch { /* corps vide ou pas en JSON */ }
    }
    const cle = String(p.cle || p.key || '').trim();
    const brut = p.t ?? p.temp ?? p.tC ?? p.temperature ?? p.valeur;
    const valeur = parseFloat(String(brut ?? '').replace(',', '.'));
    if (!cle || !Number.isFinite(valeur)) return reponse({ ok: false, erreur: 'Il faut cle et t (température).' }, 400);
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/hyg_sonde`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
      body: JSON.stringify({ p_cle: cle, p_valeur: valeur }),
    });
    const j = await r.json().catch(() => ({}));
    return r.ok ? reponse(j) : reponse({ ok: false, erreur: j.message || 'Refusé' }, r.status);
  },
};
const reponse = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
