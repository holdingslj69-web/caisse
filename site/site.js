// Site public du Bistrot : lit la version publiée (site_public) et la dessine avec rendu.js.
// ?apercu=1 : mode aperçu de l'espace réservé (contenu reçu par message, clic sur une section = la modifier).
import { CONFIG } from '../js/config.js';
import { dessinerPage, dessinerPause, styleTheme, policesCss, jsonLd, esc } from './rendu.js';
import { brancherBoutique } from './boutique.js';

const params = new URLSearchParams(location.search);
const APERCU = params.has('apercu');
const LIEN = (params.get('s') || CONFIG.siteLien || 'lespetitspotins').toLowerCase();
const OPTIONS = {
  apercu: APERCU,
  fideliteSite: CONFIG.fideliteSite,
  legalUrl: CONFIG.legalUrl || new URL('../legal.html', import.meta.url).href,
  carteUrl: CONFIG.carteVoirUrl || new URL('../carte/voir.html?c=', import.meta.url).href,
  adminUrl: APERCU ? '' : 'admin.html',
};
const racine = document.getElementById('site');

export async function rpc(fn, corps) {
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${CONFIG.supabaseKey}` },
    body: JSON.stringify(corps || {}),
  }).catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.hint)) || 'Une erreur est survenue, réessayez.');
  return j;
}

let donnees = null;
function afficher(d) {
  donnees = d;
  const s = d.site || {}, t = s.theme || {}, id = s.identite || {};
  document.body.setAttribute('style', styleTheme(t));
  document.getElementById('polices').textContent = policesCss(t, new URL(CONFIG.sitePolices || '../carte/polices/', import.meta.url).href);
  if (d.pause) {
    racine.innerHTML = dessinerPause(d, OPTIONS);
    document.title = (id.nom ? id.nom + ' · ' : '') + 'Site en maintenance';
    return;
  }
  racine.innerHTML = dessinerPage(d, OPTIONS);
  if (!APERCU) {
    document.title = [id.nom, id.slogan].filter(Boolean).join(' · ') || document.title;
    if (id.description) document.querySelector('meta[name=description]').content = id.description;
    let ld = document.getElementById('ld'); if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'ld'; document.head.append(ld); }
    ld.textContent = jsonLd(d, location.origin + location.pathname);
  }
  brancher();
}

function brancher() {
  const entete = racine.querySelector('.entete');
  const burger = racine.querySelector('.burger'), menu = racine.querySelector('.menu');
  burger?.addEventListener('click', () => { const o = menu.classList.toggle('ouvert'); burger.setAttribute('aria-expanded', o); });
  menu?.addEventListener('click', e => { if (e.target.closest('a')) { menu.classList.remove('ouvert'); burger?.setAttribute('aria-expanded', 'false'); } });
  if (entete?.classList.contains('sur-photo')) {
    const maj = () => entete.classList.toggle('defile', scrollY > 60);
    addEventListener('scroll', maj, { passive: true }); maj();
  }
  racine.querySelectorAll('.form-resa').forEach(brancherResa);
  brancherBoutique(racine, donnees, { apercu: APERCU, lien: LIEN, rpc });
}

function brancherResa(f) {
  const msg = f.querySelector('.msg-resa');
  const r = donnees.resa || {};
  const auj = new Date(), max = new Date(); max.setDate(max.getDate() + (Number(r.jours_max) || 60));
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  f.jour.min = iso(auj); f.jour.max = iso(max);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    msg.className = 'msg-resa'; msg.textContent = '';
    if (f.hasAttribute('data-apercu')) { msg.textContent = 'Aperçu : le formulaire marchera sur le site publié.'; return; }
    const jour = f.jour.value;
    if (!jour) return erreur('Choisissez une date.');
    if ((r.jours_fermes || []).map(Number).includes(new Date(jour + 'T12:00:00').getDay())) return erreur('Nous sommes fermés ce jour-là : choisissez une autre date.');
    if (!f.accord.checked) return erreur('Merci de cocher la case d\'accord pour que nous puissions vous recontacter.');
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      await rpc('site_reserver', { p_lien: LIEN, p_jour: jour, p_heure: f.heure.value, p_nom: f.nom.value, p_telephone: f.telephone.value, p_email: f.email.value,
        p_couverts: Number(f.couverts.value), p_notes: f.notes.value, p_allergies: [...f.querySelectorAll('[name=allergie]:checked')].map(x => x.value),
        p_allergies_note: f.allergies_note.value, p_consentement: f.accord.checked, p_consentement_sante: f.accord_sante.checked, p_piege: f.site_web.value });
      f.reset();
      msg.className = 'msg-resa ok';
      msg.textContent = 'Merci ! Votre demande est bien envoyée. Nous vous recontactons rapidement pour la confirmer.';
    } catch (ex) { erreur(ex.message); }
    finally { btn.disabled = false; }
  });
  function erreur(t) { msg.className = 'msg-resa err'; msg.textContent = t; }
}

if (APERCU) {
  document.body.classList.add('apercu');
  addEventListener('message', e => {
    if (e.origin !== location.origin || e.data?.type !== 'site') return;
    const y = scrollY;
    afficher(e.data.donnees);
    if (e.data.choisie) racine.querySelector(`[data-section="${CSS.escape(e.data.choisie)}"]`)?.classList.add('choisie');
    if (e.data.allerA) racine.querySelector(`[data-section="${CSS.escape(e.data.allerA)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else scrollTo(0, y);
  });
  racine.addEventListener('click', e => {
    const s = e.target.closest('[data-section]');
    if (e.target.closest('a, button, input, select, label, summary')) { if (e.target.closest('a')) e.preventDefault(); }
    if (s) parent.postMessage({ type: 'choisir', id: s.dataset.section }, location.origin);
  }, true);
  parent.postMessage({ type: 'pret' }, location.origin);
} else {
  try {
    const d = await rpc('site_public', { p_lien: LIEN });
    if (!d) racine.innerHTML = `<div class="attente"><div><h1>Bientôt en ligne</h1><p>Notre site se prépare. À très vite !</p></div></div>`;
    else afficher(d);
  } catch (e) {
    racine.innerHTML = /site_public|function/i.test(e.message)
      ? `<div class="attente"><div><h1>Bientôt en ligne</h1><p>Notre site se prépare. À très vite !</p></div></div>`
      : `<div class="attente"><div><h1>Oups</h1><p>${esc(e.message)}</p></div></div>`;
  }
}
