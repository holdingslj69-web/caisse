// Site public du Bistrot : lit la version publiée (site_public) et la dessine avec rendu.js.
// ?apercu=1 : mode aperçu de l'espace réservé (contenu reçu par message, clic sur une section = la modifier).
import { CONFIG } from '../js/config.js';
import { dessinerPage, dessinerPause, styleTheme, policesCss, jsonLd, esc, pageDe, pagesDe, etatOuverture } from './rendu.js';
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

// Pages du site : ?p=la-carte (l'accueil n'a pas de ?p)
let page = params.get('p') || '';
const lienPage = p => { const q = new URLSearchParams(); if (params.get('s')) q.set('s', params.get('s')); if (p) q.set('p', p); const t = q.toString(); return location.pathname + (t ? '?' + t : ''); };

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
  page = pageDe(s, page);
  racine.innerHTML = dessinerPage(d, { ...OPTIONS, page, lienPage });
  if (!APERCU) {
    const pg = page && pagesDe(s).find(x => x.id === page);
    document.title = [pg?.nom, id.nom, pg ? '' : id.slogan].filter(Boolean).join(' · ') || document.title;
    if (id.description) document.querySelector('meta[name=description]').content = id.description;
    let ld = document.getElementById('ld'); if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'ld'; document.head.append(ld); }
    ld.textContent = jsonLd(d, location.origin + location.pathname);
  }
  brancher();
}

let fini = [];   // ce qu'il faut arrêter avant de redessiner
function brancher() {
  fini.forEach(f => f()); fini = [];
  const ecoute = (c, e, f, o) => { c.addEventListener(e, f, o); fini.push(() => c.removeEventListener(e, f, o)); };
  const entete = racine.querySelector('.entete'), burger = racine.querySelector('.burger'), menu = racine.querySelector('.menu');
  const ouvrir = o => { menu.classList.toggle('ouvert', o); burger.setAttribute('aria-expanded', o); document.body.classList.toggle('menu-ouvert', o); };
  document.body.classList.remove('menu-ouvert');
  burger?.addEventListener('click', () => ouvrir(!menu.classList.contains('ouvert')));
  menu?.addEventListener('click', e => { if (e.target.closest('a')) ouvrir(false); });
  ecoute(document, 'keydown', e => { if (e.key === 'Escape' && menu?.classList.contains('ouvert')) { ouvrir(false); burger.focus(); } });
  const calme = matchMedia('(prefers-reduced-motion: reduce)').matches, para = [...racine.querySelectorAll('[data-parallaxe]')];
  let attente = false;
  const defile = () => { attente = false; entete?.classList.toggle('defile', scrollY > 40);
    if (!calme) for (const im of para) { const r = im.parentElement.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) im.style.transform = `translateY(${((r.top + r.height / 2 - innerHeight / 2) / innerHeight * -9).toFixed(2)}%)`; } };
  ecoute(window, 'scroll', () => { if (!attente) { attente = true; requestAnimationFrame(defile); } }, { passive: true }); defile();
  // Apparition au défilement (tout est montré d'office dans l'aperçu)
  const rev = racine.querySelectorAll('.rev');
  if (APERCU || calme || !('IntersectionObserver' in window)) rev.forEach(x => x.classList.add('vu'));
  else { const ob = new IntersectionObserver(l => l.forEach(x => { if (x.isIntersecting) { x.target.classList.add('vu'); ob.unobserve(x.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: .05 }); rev.forEach(x => ob.observe(x)); fini.push(() => ob.disconnect()); }
  // Diaporama de l'ouverture
  racine.querySelectorAll('.diapos').forEach(z => { const l = [...z.children]; if (l.length < 2 || calme) return; let i = 0; const t = setInterval(() => { l[i].classList.remove('la'); i = (i + 1) % l.length; l[i].classList.add('la'); }, 5500); fini.push(() => clearInterval(t)); });
  // Onglets de la carte (souris, doigt, flèches du clavier)
  racine.querySelectorAll('.onglets').forEach(z => { const b = [...z.children]; const va = i => b.forEach((x, k) => { x.setAttribute('aria-selected', k === i); x.tabIndex = k === i ? 0 : -1; document.getElementById(x.getAttribute('aria-controls')).hidden = k !== i; });
    z.addEventListener('click', e => { const i = b.indexOf(e.target.closest('button')); if (i >= 0) va(i); });
    z.addEventListener('keydown', e => { const i = b.indexOf(document.activeElement), n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null; if (n == null || i < 0) return; const k = (n + b.length) % b.length; va(k); b[k].focus(); }); });
  // Photos en grand
  if (!APERCU) racine.querySelectorAll('.sec-galerie').forEach(z => { const l = [...z.querySelectorAll('[data-vue]')]; l.forEach((x, i) => x.addEventListener('click', () => loupe(l, i))); });
  const maj = setInterval(() => { const e = etatOuverture(donnees.site || {}); if (e) racine.querySelectorAll('[data-etat]').forEach(x => { x.textContent = e.texte; x.className = `etat-o ${e.ouvert ? 'oui' : 'non'}`; }); }, 60000); fini.push(() => clearInterval(maj));
  racine.querySelectorAll('.form-resa').forEach(brancherResa);
  brancherBoutique(racine, donnees, { apercu: APERCU, lien: LIEN, rpc });
}

function loupe(l, i) {
  const z = document.createElement('dialog'); z.className = 'loupe';
  z.innerHTML = `<img alt=""><p></p><button class="f" aria-label="Fermer">×</button>${l.length > 1 ? '<button class="g" aria-label="Photo précédente">‹</button><button class="d" aria-label="Photo suivante">›</button>' : ''}`;
  document.body.append(z); const va = n => { i = (n + l.length) % l.length; const im = z.querySelector('img'); im.src = l[i].dataset.vue; im.alt = l[i].dataset.legende; z.querySelector('p').textContent = l[i].dataset.legende; };
  va(i); z.showModal(); z.addEventListener('close', () => z.remove());
  z.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) { if (e.target === z) z.close(); return; } if (b.className === 'f') z.close(); else va(i + (b.className === 'd' ? 1 : -1)); });
  z.addEventListener('keydown', e => { if (e.key === 'ArrowRight') va(i + 1); if (e.key === 'ArrowLeft') va(i - 1); });
  let x0 = null; z.addEventListener('pointerdown', e => { x0 = e.clientX; }); z.addEventListener('pointerup', e => { if (x0 != null && Math.abs(e.clientX - x0) > 50) va(i + (e.clientX < x0 ? 1 : -1)); x0 = null; });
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
    const y = scrollY, autre = (e.data.page || '') !== page;
    page = e.data.page || '';
    afficher(e.data.donnees);
    const s = q => q && racine.querySelector(`[data-section="${CSS.escape(q)}"]`);
    s(e.data.choisie)?.classList.add('choisie');
    if (e.data.allerA) s(e.data.allerA)?.scrollIntoView({ block: 'start' }); else scrollTo({ top: autre ? 0 : y, behavior: 'instant' });
  });
  // Écrire directement sur la page : on touche un texte, on le modifie
  const texteDe = el => { const lire = n => [...n.childNodes].map(c => c.nodeType === 3 ? c.data : c.nodeName === 'BR' ? '\n' : c.nodeName === 'EM' || c.nodeName === 'I' ? `*${lire(c)}*` : c.nodeName === 'STRONG' || c.nodeName === 'B' ? `**${lire(c)}**` : c.nodeName === 'P' || c.nodeName === 'DIV' ? lire(c) + '\n\n' : lire(c)).join(''); return lire(el).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); };
  racine.addEventListener('click', e => {
    if (e.target.closest('a')) e.preventDefault();
    if (e.target.closest('.onglets, .burger, summary')) return;
    const s = e.target.closest('[data-section]'), t = e.target.closest('[data-e]');
    if (t) { if (t.contentEditable !== 'true') { t.contentEditable = 'true'; t.focus(); } parent.postMessage({ type: 'choisir', id: s.dataset.section, texte: true }, location.origin); return; }
    if (s) parent.postMessage({ type: 'choisir', id: s.dataset.section }, location.origin);
    const a = e.target.closest('a[href]'), p = a && new URL(a.href, location.href); if (p && a.closest('.menu, .marque, .pied') && p.origin === location.origin) parent.postMessage({ type: 'page', id: p.searchParams.get('p') || '' }, location.origin);
  });
  const envoyer = t => parent.postMessage({ type: 'champ', id: t.closest('[data-section]').dataset.section, k: t.dataset.e, v: texteDe(t) }, location.origin);
  racine.addEventListener('input', e => { const t = e.target.closest?.('[data-e]'); if (t) envoyer(t); });
  racine.addEventListener('keydown', e => { const t = e.target.closest?.('[data-e]'); if (!t) return; if (e.key === 'Escape' || (e.key === 'Enter' && !t.matches('.txt, .chapo'))) { e.preventDefault(); t.blur(); } });
  racine.addEventListener('paste', e => { if (!e.target.closest?.('[data-e]')) return; e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
  racine.addEventListener('focusout', e => { const t = e.target.closest?.('[data-e]'); if (t) { t.contentEditable = 'false'; parent.postMessage({ type: 'fini' }, location.origin); } });
  parent.postMessage({ type: 'pret' }, location.origin);
} else {
  try {
    const d = await rpc('site_public', { p_lien: LIEN });
    if (!d) racine.innerHTML = `<div class="attente"><div><h1>Bientôt en ligne</h1><p>Notre site se prépare. À très vite !</p></div></div>`;
    else {
      afficher(d);
      if (location.hash.length > 1) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
      // Changer de page sans recharger
      const aller = (u, pousser) => { page = u.searchParams.get('p') || ''; if (pousser) history.pushState(null, '', u); afficher(donnees); const c = u.hash.length > 1 && document.getElementById(u.hash.slice(1)); if (c) c.scrollIntoView(); else scrollTo({ top: 0, behavior: 'instant' }); };
      document.addEventListener('click', e => { const a = e.target.closest('a[href]'); if (!a || a.target || e.ctrlKey || e.metaKey || e.shiftKey) return; const u = new URL(a.href);
        if (u.origin !== location.origin || u.pathname !== location.pathname || donnees?.pause || (u.search === location.search && u.hash)) return; e.preventDefault(); aller(u, true); });
      addEventListener('popstate', () => { if ((new URL(location.href).searchParams.get('p') || '') !== page) aller(new URL(location.href), false); });
    }
  } catch (e) {
    racine.innerHTML = /site_public|function/i.test(e.message)
      ? `<div class="attente"><div><h1>Bientôt en ligne</h1><p>Notre site se prépare. À très vite !</p></div></div>`
      : `<div class="attente"><div><h1>Oups</h1><p>${esc(e.message)}</p></div></div>`;
  }
}
