// Suite vendue, première ouverture : le formulaire de départ s'il reste quelque chose à remplir (gérant et administrateurs),
// sinon le mini-tuto du module, une seule fois par personne. Chargé par js/applis.js sur toutes les pages de la suite.
const CHEMINS = { schedule: '/schedule/', hygiene: '/caisse/hygiene/', brigade: '/caisse/achats/', documents: '/caisse/documents/', carte: '/caisse/carte/', macom: '/caisse/macom/' };
const PLUS_TARD = 'suite-demarrage-plus-tard';
const chemin = location.pathname.replace(/index\.html$/, '');
const ici = chemin === '/' ? 'accueil' : Object.keys(CHEMINS).find(k => CHEMINS[k] === chemin) || null;
export const moduleIci = ici === 'accueil' ? null : ici;

const lire = (s, k) => { try { return s.getItem(k); } catch { return null; } };
export function jeton() { try { const v = JSON.parse(lire(localStorage, 'schedule-session') || 'null'); return v?.access_token && (!v.expires_at || v.expires_at * 1000 > Date.now()) ? v.access_token : null; } catch { return null; } }
const pause = ms => new Promise(r => setTimeout(r, ms));

export async function ouverture(CONFIG) {
  if (!ici) return;
  let t; while (!(t = jeton())) await pause(1500);        // page de connexion : on attend que la personne soit entrée
  const appel = (f, corps = {}) => fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${f}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${jeton() || t}` }, body: JSON.stringify(corps) });
  let x = null;
  for (let i = 0; i < 60 && !x?.niveau; i++) {        // à l'inscription, le restaurant se crée juste après la connexion
    if (i) await pause(2000);
    try { const r = await appel('suite_accueil'); if (r.ok) x = await r.json(); else if (r.status === 404) return; } catch { return; }
  }
  if (!x?.niveau) return;
  if (x.a_faire.length) {
    if (!lire(sessionStorage, PLUS_TARD)) { location.assign(`/suite/demarrage.html?retour=${encodeURIComponent(chemin)}${moduleIci ? `&module=${moduleIci}` : ''}`); return; }
    if (ici === 'accueil') rappel(x.a_faire.length);
  }
  if (!moduleIci || !(x.ouverts || []).includes(moduleIci)) return;
  const id = moduleIci === 'schedule' && x.niveau === 'employe' ? 'equipe' : moduleIci;
  if (x.tutos.includes(id) || lire(localStorage, `suite-tuto-${id}`)) return;
  // Jamais par-dessus une fenêtre déjà ouverte
  const occupe = () => [...document.querySelectorAll('dialog[open], #onb, #bg-login, [role="dialog"], .modal, .spinner')].some(e => e.offsetParent !== null || e.getClientRects().length);
  await pause(900); for (let i = 0; i < 1200 && (occupe() || document.hidden); i++) await pause(500);
  const { montrerTuto } = await import('./tuto.js');
  montrerTuto(id, () => { try { localStorage.setItem(`suite-tuto-${id}`, '1'); } catch { /* stockage indisponible */ } appel('suite_tuto_vu', { p_module: id }).catch(() => {}); });
}
function rappel(n) {
  if (document.getElementById('rappel-demarrage')) return;
  const p = document.createElement('p'); p.id = 'rappel-demarrage';
  p.style.cssText = 'margin:0 0 14px;padding:12px 16px;background:#f3e8cf;border:1px solid #c8a45c;border-radius:12px;font-size:15px';
  p.innerHTML = `Il te reste ${n} étape${n > 1 ? 's' : ''} pour préparer tes modules. <a href="/suite/demarrage.html" style="color:inherit;font-weight:700">Continuer</a>`;
  document.querySelector('main')?.prepend(p);
}
export async function revoirTuto(niveau) { const { montrerTuto } = await import('./tuto.js'); montrerTuto(moduleIci === 'schedule' && niveau === 'employe' ? 'equipe' : moduleIci); }
