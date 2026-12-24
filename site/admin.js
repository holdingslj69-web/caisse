// Espace réservé du site : éditeur avec aperçu en direct (comme un créateur de site).
// Le gérant modifie un brouillon (enregistré tout seul), puis « Publier » le met en ligne.
// Pages (sections à ajouter, déplacer, masquer), Style (modèles, couleurs, polices), Infos, Réservations, Boutique, Photos.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, toast, modale, confirmer } from '../js/outils.js';
import { TYPES, POLICES, PALETTES, ACCORDS, ALLERGENES, JOURS, themeComplet, policesCss, rapport, semaineOk, slug, pagesDe, esc, imageSure } from './rendu.js';
import { MODELES, construire, contenuParDefaut, SEMAINE } from './modeles.js';

const $ = s => document.querySelector(s);
const FONCTION = `${CONFIG.supabaseUrl}/functions/v1/boutique-paiement`;
const eur = n => Number(n || 0).toFixed(2).replace('.', ',') + ' €';
const clone = o => JSON.parse(JSON.stringify(o));
const nouvelId = () => 's' + Math.random().toString(36).slice(2, 8);

// Polices montrées dans le panneau (le navigateur ne télécharge que celles qui s'affichent)
{ const st = document.createElement('style'); st.textContent = ACCORDS.map(([, a, b]) => policesCss({ police_titres: a, police_texte: b }, new URL(CONFIG.sitePolices || '../carte/polices/', import.meta.url).href)).join(''); document.head.append(st); }

let pause = { pause: false, message: '' };
let moi = null, site = null, publieJson = '', resa = {}, boutique = {}, produits = [], carte = null, carteLien = null, photos = [];
let page = '', onglet = 'pages', vue = 'liste', choisie = null, filtreProduits = 'vin', paiement = null;
const hist = { passe: [], futur: [], cle: '', t: 0 };
let minuteur = null, enCours = false;

// ====================================================================== Connexion (même logique que les autres applis)
async function connexion(identifiant, motdepasse) {
  const id = identifiant.trim();
  if (id.includes('@')) {
    const { error } = await sb.auth.signInWithPassword({ email: id, password: motdepasse });
    if (error) throw new Error(traduire(error.message));
    return;
  }
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/compte-salarie`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
    body: JSON.stringify({ action: 'connexion', login: id.toLowerCase(), password: motdepasse }),
  }).catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Identifiant ou mot de passe incorrect.');
  const { error } = await sb.auth.setSession(j.session);
  if (error) throw new Error(traduire(error.message));
}
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = $('#login-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await demarrer(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});
const sortir = async () => { await sb.auth.signOut(); location.reload(); };
$('#btn-sortir').addEventListener('click', sortir);
$('#b-quitter').addEventListener('click', async () => { if (minuteur) await enregistrer(); sortir(); });
function ecran(id) { ['#ecran-login', '#ecran-chargement', '#ecran-app'].forEach(s => $(s).hidden = s !== id); }

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return ecran('#ecran-login');
  try { moi = await rpc('site_moi'); }
  catch (e) {
    ecran('#ecran-login'); $('#btn-sortir').hidden = false;
    $('#login-erreur').textContent = /site_moi/.test(e.message) ? 'Le site n\'est pas encore installé dans la base : exécuter supabase/site_v1.sql puis boutique_v1.sql.' : e.message;
    return;
  }
  const vide = !moi.brouillon || !Object.keys(moi.brouillon).length;
  site = vide ? (moi.publie?.sections?.length ? clone(moi.publie) : contenuParDefaut()) : moi.brouillon;
  site.theme ||= contenuParDefaut().theme; site.pages ||= []; site.fermetures ||= []; site.identite ||= {}; site.sections ||= [];
  publieJson = JSON.stringify(moi.publie || null);
  resa = moi.resa || {}; boutique = moi.boutique || {}; carteLien = moi.carte_lien;
  pause = { pause: !!moi.pause, message: moi.pause_message || '' }; majPause();
  $('#b-voir').href = 'index.html' + (moi.lien !== (CONFIG.siteLien || 'lespetitspotins') ? '?s=' + encodeURIComponent(moi.lien) : '');
  ecran('#ecran-app');
  // Menu commun des applis par la lettre (seulement sur le site des applis, pas sur l'adresse publique du site)
  if (location.pathname.includes('/caisse/')) import('../js/applis.js').then(m => m.brancherMenuApplis('#logo-site', 'site')).catch(() => {});
  await Promise.all([
    rpc('carte_apercu').then(c => { carte = c; }).catch(() => {}),
    chargerProduits(), chargerPhotos(),
  ]);
  if (vide) enregistrer();
  majEtat(); rendrePanneau(); envoyerApercu();
  if (vide || (!site.theme.modele_site && !site.theme.vu_v2)) choisirModele(true);   // propose un modèle complet ; rien ne change sans son choix
  fetch(FONCTION, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey }, body: '{"action":"etat"}' })
    .then(r => r.json()).then(j => { paiement = j; if (onglet === 'boutique') rendrePanneau(); }).catch(() => { paiement = { ok: false }; });
}

async function chargerProduits() {
  const r = await sb.from('boutique_produits').select('*').order('categorie').order('ordre').order('nom');
  produits = r.error ? [] : r.data;
}
async function chargerPhotos() {
  const r = await sb.storage.from('site').list(moi.owner, { limit: 300, sortBy: { column: 'created_at', order: 'desc' } });
  photos = r.error ? [] : (r.data || []).filter(f => f.name && !f.name.startsWith('.'))
    .map(f => ({ nom: f.name, url: sb.storage.from('site').getPublicUrl(`${moi.owner}/${f.name}`).data.publicUrl }));
}

// ====================================================================== Aperçu en direct
const cadre = $('#apercu');
function catalogueLocal() {
  const vin = !!(boutique.vin && boutique.licence_emporter), tra = !!boutique.traiteur;
  return { ...boutique, ouverte: vin || tra, vin, traiteur: tra,
    produits: produits.filter(p => p.en_ligne && (p.stock == null || p.stock > 0) && ((p.categorie === 'vin' && vin) || (p.categorie === 'traiteur' && tra))) };
}
function envoyerApercu(allerA) {
  cadre.contentWindow?.postMessage({ type: 'site', donnees: { site, carte, carte_lien: carteLien, resa, boutique: catalogueLocal() }, choisie, allerA, page }, location.origin);
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.source !== cadre.contentWindow) return;
  if (e.data?.type === 'pret') envoyerApercu();
  if (e.data?.type === 'choisir') {
    const meme = vue === e.data.id && onglet === 'pages'; choisie = e.data.id; onglet = 'pages'; vue = e.data.id;
    if (!e.data.texte) { document.body.classList.remove('voir'); $('#b-bascule').textContent = '👁️ Aperçu'; }
    if (!meme) rendrePanneau();
    if (!e.data.texte) envoyerApercu();   // pendant qu'on écrit sur la page, on ne la redessine pas
  }
  if (e.data?.type === 'champ') {   // texte écrit directement sur la page
    const s = site.sections.find(x => x.id === e.data.id), k = String(e.data.k || '').split('.'), v = String(e.data.v ?? '').slice(0, 5000);
    if (!s || k.some(x => !/^[a-z0-9_]+$/.test(x) || x.startsWith('__') || x === 'constructor')) return;
    const cible = k.length === 3 ? s[k[0]]?.[Number(k[1])] : s, c = k[k.length - 1]; if (!cible) return;
    modifier(() => { cible[c] = v; }, s.id + e.data.k, true);
    const el = panneau.querySelector(k.length === 3 ? `[data-liste="${k[0]}"][data-i="${Number(k[1])}"][data-c="${c}"]` : `[data-k="${c}"]`); if (el) el.value = v;
  }
  if (e.data?.type === 'fini') setTimeout(envoyerApercu, 0);
  if (e.data?.type === 'page') { page = e.data.id; vue = 'liste'; choisie = null; onglet = 'pages'; rendrePanneau(); envoyerApercu(); }
});
document.querySelectorAll('[data-ecran]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-ecran]').forEach(x => x.classList.toggle('actif', x === b));
  $('#cadre').className = 'cadre ' + b.dataset.ecran; cadrer();
}));
// Aperçu ordinateur : toujours dessiné comme sur un grand écran, puis réduit à la place disponible
function cadrer() {
  const z = $('#cadre'), l = z.clientWidth, k = z.classList.contains('ordi') && l > 500 && l < 1280 ? l / 1280 : 1;
  cadre.style.cssText = k < 1 ? `width:1280px;height:${Math.round(z.clientHeight / k)}px;max-width:none;transform:scale(${k})` : '';
}
new ResizeObserver(cadrer).observe($('#cadre'));
$('#b-bascule').addEventListener('click', () => {
  const v = document.body.classList.toggle('voir');
  $('#b-bascule').textContent = v ? '✏️ Modifier' : '👁️ Aperçu';
  if (v) envoyerApercu();
});

// ====================================================================== Modifications, annuler / rétablir, enregistrement automatique
function modifier(fn, cle = '', surPage = false) {
  const maintenant = Date.now();
  if (!cle || cle !== hist.cle || maintenant - hist.t > 2000) { hist.passe.push(JSON.stringify(site)); if (hist.passe.length > 80) hist.passe.shift(); hist.futur = []; }
  hist.cle = cle; hist.t = maintenant;
  fn(site);
  planifier(); if (!surPage) envoyerApercu(); majBoutonsHist();
}
function majBoutonsHist() { $('#b-annuler').disabled = !hist.passe.length; $('#b-retablir').disabled = !hist.futur.length; }
function annuler() { if (!hist.passe.length) return; hist.futur.push(JSON.stringify(site)); site = JSON.parse(hist.passe.pop()); hist.cle = ''; apresHist(); }
function retablir() { if (!hist.futur.length) return; hist.passe.push(JSON.stringify(site)); site = JSON.parse(hist.futur.pop()); hist.cle = ''; apresHist(); }
function apresHist() { if (vue !== 'liste' && vue !== 'ajout' && !site.sections.some(s => s.id === vue)) vue = 'liste'; if (page && !(site.pages || []).some(p => p.id === page)) page = ''; planifier(); rendrePanneau(); envoyerApercu(); majBoutonsHist(); }
$('#b-annuler').addEventListener('click', annuler);
$('#b-retablir').addEventListener('click', retablir);
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.matches('input, textarea')) return;
  e.preventDefault(); e.shiftKey ? retablir() : annuler();
});
function planifier() { clearTimeout(minuteur); $('#etat').textContent = 'Modifications en cours…'; minuteur = setTimeout(enregistrer, 1200); }
async function enregistrer() {
  clearTimeout(minuteur); minuteur = null;
  if (enCours) return planifier();
  enCours = true;
  try { await rpc('site_enregistrer', { p_brouillon: site }); majEtat(); }
  catch (e) { $('#etat').textContent = '⚠️ Non enregistré : ' + e.message; }
  finally { enCours = false; }
}
function majEtat() {
  const pub = publieJson !== 'null';
  $('#etat').textContent = !pub ? 'Brouillon enregistré · pas encore publié' : JSON.stringify(site) === publieJson ? 'En ligne ✓ · à jour' : 'Brouillon enregistré · modifications non publiées';
}
addEventListener('beforeunload', e => { if (minuteur) { e.preventDefault(); e.returnValue = ''; } });
$('#b-publier').addEventListener('click', async () => {
  if (!site.sections.some(s => s.visible !== false)) return toast('Ajoutez au moins une section visible avant de publier.', 'err');
  if (!(await controler())) return;
  try {
    await enregistrer();
    await rpc('site_publier');
    publieJson = JSON.stringify(site); majEtat();
    toast('Site publié ✓');
  } catch (e) { toast(e.message, 'err'); }
});

// ====================================================================== Pause du site (maintenance) : immédiate, sans « Publier »
const MSG_PAUSE = 'Notre site est en maintenance. Nous revenons très vite !';
function majPause() {
  if (moi && !('pause' in moi)) { $('#b-pause').hidden = true; return; }   // site_v2.sql pas encore installé
  $('#b-pause').classList.toggle('en-pause', pause.pause);
  $('#b-pause').textContent = pause.pause ? '⏸ En pause' : '⏸ Pause';
  $('#bandeau-pause').hidden = !pause.pause;
}
async function changerPause(etat, message) {
  try {
    pause = await rpc('site_pause', { p_pause: etat, p_message: message });
    majPause(); toast(etat ? 'Site en pause ⏸ : les visiteurs voient votre message' : 'Site remis en ligne ✓');
  } catch (e) { toast(e.message, 'err'); }
}
$('#b-pause').addEventListener('click', () => {
  if (pause.pause) return changerPause(false, pause.message);
  const tel = site?.identite?.telephone;
  const m = modale(`<h2>Mettre le site en pause</h2>
    <p class="muted">Les visiteurs ne verront plus que ce message (avec votre téléphone et votre adresse). Les réservations et la boutique sont fermées pendant la pause. Votre site et vos réglages ne bougent pas.</p>
    <form class="panneau-corps" style="padding:0"><label>Message affiché<textarea name="m" maxlength="500" style="min-height:90px">${esc(pause.message || MSG_PAUSE + (tel ? ' Pour réserver, appelez-nous au ' + tel + '.' : ''))}</textarea></label>
      <div class="choix-l">${['Notre site est en maintenance. Nous revenons très vite !', 'Le restaurant est fermé pour congés. Réouverture bientôt !', 'Fermeture exceptionnelle pour travaux. À très vite !'].map(t => `<button type="button" data-t="${esc(t)}">${esc(t.split('.')[0])}</button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">⏸ Mettre en pause</button></div></form>`);
  const f = m.querySelector('form');
  m.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) f.m.value = b.dataset.t + (tel ? ' Pour réserver, appelez-nous au ' + tel + '.' : ''); });
  f.onsubmit = async e => { e.preventDefault(); m.fermer(); await changerPause(true, f.m.value.trim() || MSG_PAUSE); };
});
$('#b-reprendre').addEventListener('click', () => changerPause(false, pause.message));

// ====================================================================== Panneau
document.querySelectorAll('[data-onglet]').forEach(b => b.addEventListener('click', () => { onglet = b.dataset.onglet; if (onglet === 'pages') vue = 'liste'; rendrePanneau(); }));
function rendrePanneau() {
  document.querySelectorAll('[data-onglet]').forEach(b => b.classList.toggle('actif', b.dataset.onglet === onglet));
  const p = $('#panneau');
  p.innerHTML = ({ pages: pPages, style: pStyle, infos: pInfos, resa: pResa, boutique: pBoutique, photos: pPhotos })[onglet]();
  p.scrollTop = 0;
}
const sel = (nom, valeur, options) => `<select name="${nom}">${Object.entries(options).map(([k, v]) => `<option value="${esc(k)}" ${String(valeur) === String(k) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const choixBoutons = (nom, valeur, options) => `<div class="choix-l" data-choix="${nom}">${Object.entries(options).map(([k, v]) => `<button type="button" data-v="${esc(k)}" class="${String(valeur) === k ? 'actif' : ''}">${esc(v)}</button>`).join('')}</div>`;
const champImage = (nom, url, libelle = 'Photo') => `<label>${esc(libelle)}</label><div class="champ-img"><div class="vignette" style="${imageSure(url) ? `background-image:url('${esc(imageSure(url))}')` : ''}">${imageSure(url) ? '' : 'aucune'}</div>
  <div class="bts"><button type="button" class="btn petit" data-image="${nom}">${imageSure(url) ? 'Changer' : 'Choisir'}</button>${imageSure(url) ? `<button type="button" class="btn petit ghost" data-sans-image="${nom}">Retirer</button>` : ''}</div></div>`;

// ------------------------------------------------------------------ Pages : sections
const nomSec = x => String(x.titre || x.texte || TYPES[x.type]?.nom || x.type).replace(/\*/g, '').split('\n')[0];
function pPages() {
  if (vue === 'ajout') return pAjout();
  const s = site.sections.find(x => x.id === vue);
  if (s) return pSection(s);
  const pages = pagesDe(site), pc = pages.find(p => p.id === page) || pages[0], liste = site.sections.filter(x => (x.page || '') === pc.id);
  return `<button class="btn grand-m" data-modeles>🎨 Choisir un autre modèle de site</button>
    <div class="pages-l">${pages.map(p => `<button data-page="${esc(p.id)}" class="${p.id === pc.id ? 'actif' : ''}">${esc(p.nom)}</button>`).join('')}<button data-nouvelle-page title="Ajouter une page">＋ Page</button></div>
    ${pc.id ? `<div class="item-e"><label>Nom de la page<input data-page-nom value="${esc(pc.nom)}" maxlength="40"></label><label class="case"><input type="checkbox" data-page-menu ${pc.menu !== false ? 'checked' : ''}> Dans le menu du haut</label><button class="btn petit danger" data-suppr-page>Supprimer la page</button></div>` : ''}
    <p class="aide">Touchez un texte dans l'aperçu pour l'écrire <b>directement sur la page</b>. Ici : l'ordre, les photos et les réglages.</p>
    <div class="sections">${liste.map((x, k) => `<div class="sec-l ${x.visible === false ? 'cachee' : ''} ${x.id === choisie ? 'choisie' : ''}" draggable="true" data-sec="${esc(x.id)}">
        <span class="poignee" aria-hidden="true">⋮⋮</span><span class="ic">${TYPES[x.type]?.icone || '▫️'}</span>
        <span class="nm"><b>${esc(nomSec(x))}</b><small>${esc(TYPES[x.type]?.nom || '')}${x.menu ? ' · dans le menu' : ''}</small></span>
        <button class="mini" data-bouge="-1" data-de="${esc(x.id)}" title="Monter" ${k === 0 ? 'disabled' : ''}>↑</button><button class="mini" data-bouge="1" data-de="${esc(x.id)}" title="Descendre" ${k === liste.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="mini" data-voir="${esc(x.id)}" title="${x.visible === false ? 'Afficher' : 'Masquer'}">${x.visible === false ? '🙈' : '👁️'}</button></div>`).join('') || '<p class="aide">Page vide : ajoutez une première section.</p>'}</div>
    <button class="btn primary ajout" data-ajouter>＋ Ajouter une section</button>`;
}
// Petits schémas des mises en page
const B = (x, y, w, hh, c = 'b') => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${hh}" rx="1.5"/>`, L = (x, y, w, n = 3) => Array.from({ length: n }, (_, i) => B(x, y + i * 5, i === n - 1 ? w * .6 : w, 2, 'l')).join('');
const SCH = {
  'accueil.centre': B(0, 0, 80, 50, 'p') + B(22, 17, 36, 6, 'w') + B(30, 28, 20, 5, 'a'), 'accueil.editorial': B(0, 0, 80, 50, 'p') + B(6, 24, 40, 7, 'w') + B(6, 36, 16, 5, 'a'), 'accueil.partage': B(40, 0, 40, 50, 'p') + B(5, 14, 28, 6) + B(5, 23, 20, 6) + B(5, 34, 14, 5, 'a'), 'accueil.cadre': B(20, 4, 40, 6) + B(5, 17, 70, 30, 'p'),
  'accueil.arche': `<path class="p" d="M42 46V22a9 9 0 0 1 18 0v24zM63 42V27a6 6 0 0 1 13 0v15z"/>` + B(5, 14, 30, 6) + B(5, 23, 22, 6) + B(5, 34, 14, 5, 'a'), 'accueil.typo': B(0, 0, 80, 50, 'a') + B(6, 9, 54, 11, 'w') + B(6, 23, 40, 11, 'w'), 'titre_page.simple': B(22, 16, 36, 7) + L(26, 28, 28, 2), 'titre_page.photo': B(0, 0, 80, 50, 'p') + B(22, 24, 36, 7, 'w'),
  'texte.cote': B(6, 12, 26, 5) + L(6, 21, 28, 4) + B(44, 5, 30, 40, 'p'), 'texte.duo': B(6, 12, 24, 5) + L(6, 21, 26, 4) + B(40, 5, 24, 32, 'p') + B(55, 24, 20, 20, 'q'), 'texte.pleine': B(6, 14, 24, 5) + L(6, 23, 28, 3) + B(40, 0, 40, 50, 'p'), 'texte.colonnes': B(6, 10, 26, 7) + L(42, 10, 32, 6), 'texte.grand': B(12, 14, 56, 5) + B(18, 22, 44, 5) + B(26, 30, 28, 5),
  'plats.cartes': [6, 30, 54].map(x => B(x, 8, 20, 24, 'p') + B(x, 35, 14, 3)).join(''), 'plats.alternes': B(6, 5, 32, 18, 'p') + L(44, 9, 28, 2) + B(42, 27, 32, 18, 'p') + L(8, 31, 28, 2), 'plats.defile': [6, 34, 62].map(x => B(x, 8, 25, 26, 'p') + B(x, 37, 14, 3)).join(''),
  'carte.colonnes': L(6, 8, 30, 7) + L(44, 8, 30, 7), 'carte.onglets': [12, 32, 52].map((x, i) => B(x, 6, 16, 4, i ? 'l' : 'a')).join('') + L(16, 17, 48, 5), 'carte.papier': '<rect x="18" y="3" width="44" height="44" class="s"/>' + L(24, 10, 32, 6),
  'galerie.mosaique': B(4, 4, 36, 42, 'p') + B(43, 4, 16, 20, 'q') + B(62, 4, 14, 20, 'p') + B(43, 27, 33, 19, 'p'), 'galerie.grille': [4, 29, 54].map(x => B(x, 4, 22, 19, 'p') + B(x, 26, 22, 19, 'q')).join(''), 'galerie.defile': B(4, 8, 20, 32, 'p') + B(27, 8, 30, 32, 'q') + B(60, 8, 20, 32, 'p'),
  'reservation.centre': B(26, 6, 28, 5) + [18, 41].map(x => B(x, 16, 20, 6, 's2') + B(x, 25, 20, 6, 's2')).join('') + B(18, 36, 43, 6, 'a'), 'reservation.cote': B(0, 0, 38, 50, 'p') + B(44, 8, 20, 5) + B(44, 18, 30, 6, 's2') + B(44, 27, 30, 6, 's2') + B(44, 38, 30, 6, 'a'), 'infos.trois': [6, 32, 58].map(x => B(x, 12, 12, 3, 'a') + L(x, 20, 17, 3)).join(''), 'infos.photo': B(6, 10, 14, 3, 'a') + L(6, 18, 26, 5) + B(42, 0, 38, 50, 'p'),
  'evenements.cartes': [6, 42].map(x => B(x, 6, 32, 22, 'p') + B(x, 32, 14, 3, 'a') + B(x, 38, 24, 3)).join(''), 'evenements.agenda': [8, 22, 36].map(y => B(6, y, 16, 4, 'a') + B(30, y, 36, 4) + B(6, y + 9, 68, .8, 'l')).join(''), 'privatiser.cote': B(6, 5, 30, 40, 'p') + B(44, 12, 24, 5) + L(44, 21, 28, 4), 'privatiser.simple': B(24, 10, 32, 5) + L(20, 20, 40, 3) + B(30, 38, 20, 5, 'a'),
};
const schema = k => `<svg class="sch" viewBox="0 0 80 50" aria-hidden="true">${SCH[k] || B(12, 12, 40, 6) + L(12, 24, 54, 3)}</svg>`;
function pAjout() {
  return `<button class="retour" data-retour>← Retour</button><h3>Ajouter une section</h3><p class="aide">Vous pourrez changer sa mise en page ensuite.</p>
    <div class="types">${Object.entries(TYPES).map(([k, t]) => `<button class="type-c" data-type="${k}">${schema(`${k}.${Object.keys(t.dispo || {})[0]}`)}<b>${t.icone} ${esc(t.nom)}</b><small>${esc(t.desc)}</small></button>`).join('')}</div>`;
}
const FONDS = { clair: 'Clair', surface: 'Doux', sombre: 'Sombre', accent: 'Couleur' };
// Champs de chaque section : [genre, clé, libellé, exemple]
const T = (k, l, ph) => ['t', k, l, ph], Z = (k, l, a) => ['z', k, l, a], IMG = ['img', 'image', 'Photo'], BTN = ['btn', 'bouton', 'Bouton'], SUR = T('surtitre', 'Petite ligne au-dessus du titre', 'Ex. : La maison'), TI = T('titre', 'Titre');
const ITEMS = {
  plats: ['un plat', { titre: 'Nom du plat', texte: 'Description', prix: 'Prix (facultatif)', image: 1 }], evenements: ['un événement', { date: 'Date', titre: 'Titre', texte: 'Texte', image: 1 }], equipe: ['une personne', { titre: 'Prénom', role: 'Rôle', texte: 'Un mot', image: 1 }],
  chiffres: ['un repère', { titre: 'Chiffre ou mot', texte: 'Explication' }], avis: ['un avis', { texte: 'Texte exact de l\'avis', auteur: 'Prénom', source: 'Source (obligatoire) : Google, TripAdvisor…', date: 'Date' }], faq: ['une question', { titre: 'Question', texte: 'Réponse' }],
};
const CHAMPS = {
  accueil: [SUR, TI, T('sous_titre', 'Phrase sous le titre'), ['img', 'image', 'Photo principale'], ['imgs', 'images', 'Autres photos (diaporama)'], ['voile'], BTN, ['btn', 'bouton2', 'Second bouton'], ['bande']],
  titre_page: [SUR, TI, Z('texte', 'Phrase'), IMG], texte: [SUR, TI, Z('texte', 'Texte'), IMG, ['img', 'image2', 'Seconde photo'], ['cote'], BTN], plats: [SUR, TI, Z('intro', 'Introduction'), ['items'], BTN],
  carte: [SUR, TI, Z('intro', 'Introduction'), ['mode']], galerie: [SUR, TI, ['imgs', 'images', 'Photos'], ['colonnes']], image: [SUR, TI, Z('texte', 'Texte'), IMG, ['voile'], BTN],
  reservation: [SUR, TI, Z('texte', 'Texte'), IMG, ['info', 'Créneaux, jours de fermeture, taille des groupes : onglet <b>📅 Réserv.</b> Les demandes arrivent dans la caisse (Réservations), à confirmer.']],
  infos: [SUR, TI, Z('texte', 'Accès (métro, parking…)'), IMG, ['info', 'Horaires, adresse et téléphone : onglet <b>🏷️ Infos</b>.']], horaires: [SUR, TI, Z('note', 'Remarque'), ['lignes']], contact: [SUR, TI, Z('texte', 'Accès (métro, parking…)'), ['info', 'Adresse, téléphone et e-mail : onglet <b>🏷️ Infos</b>.']],
  evenements: [SUR, TI, ['items']], equipe: [SUR, TI, ['items'], ['info', 'Demandez l\'accord de chaque personne avant de publier sa photo ou son prénom (droit à l\'image).']], chiffres: [SUR, TI, ['items']],
  avis: [SUR, TI, ['info', '⚖️ Uniquement de <b>vrais avis</b>, recopiés mot pour mot, avec leur source. Les faux avis sont interdits par la loi. Un avis sans source n\'est pas affiché.'], ['items'], ['btn', 'bouton', 'Lien vers tous les avis']],
  privatiser: [SUR, TI, Z('texte', 'Texte'), Z('points', 'Points forts', 'Un par ligne.'), IMG, ['cote']], faq: [SUR, TI, ['items']], ruban: [T('texte', 'Mots séparés par un point ·', 'Fait maison · Midi et soir')], citation: [Z('texte', 'Citation'), T('auteur', 'Signature')],
  bandeau: [T('texte', 'Phrase'), BTN], fideles: [SUR, TI, Z('texte', 'Texte'), T('bouton_texte', 'Texte du bouton', 'Créer ma carte')], boutique: [SUR, TI, Z('texte', 'Texte'), ['info', 'Produits et retraits : onglet <b>🛍️ Boutique</b>.']],
};
// Champs inutiles pour la mise en page choisie : cachés
function champUtile(c, s, dispo) {
  const [g, k] = c, ty = s.type;
  if (k === 'image2') return dispo === 'duo';
  if (k === 'image') return !({ reservation: ['centre'], infos: ['trois'], titre_page: ['simple'], privatiser: ['simple'], accueil: ['typo'], texte: ['grand'] }[ty] || []).includes(dispo);
  if (ty === 'accueil' && g === 'imgs') return ['centre', 'editorial', 'arche'].includes(dispo);
  if (ty === 'accueil' && g === 'voile') return ['centre', 'editorial'].includes(dispo);
  if (g === 'bande') return ['centre', 'editorial', 'typo'].includes(dispo);
  if (g === 'cote') return !['grand', 'colonnes', 'simple'].includes(dispo);
  return true;
}
function pSection(s) {
  const t = TYPES[s.type] || { nom: s.type, icone: '' }, dispo = t.dispo ? (t.dispo[s.dispo] ? s.dispo : Object.keys(t.dispo)[0]) : '';
  const ancres = `<datalist id="ancres">${(site.pages || []).map(p => `<option value="#${esc(p.id)}">Page « ${esc(p.nom)} »</option>`).join('')}${site.sections.filter(x => x.id !== s.id).map(x => `<option value="#${['reservation', 'carte', 'infos'].includes(x.type) ? x.type : esc(x.id)}">${esc(nomSec(x))}</option>`).join('')}${CONFIG.fideliteSite ? `<option value="${esc(CONFIG.fideliteSite)}">Les Fidèles</option>` : ''}</datalist>`;
  const G = {
    t: ([, k, l, ph = '']) => `<label>${l}<input data-k="${k}" value="${esc(s[k] ?? '')}" placeholder="${esc(ph)}"></label>`,
    z: ([, k, l, a = '']) => `<label>${l}<textarea data-k="${k}">${esc(s[k] ?? '')}</textarea></label>${a ? `<p class="aide">${a}</p>` : ''}`,
    img: ([, k, l]) => champImage(k, s[k], l), info: ([, x]) => `<div class="encart">${x}</div>`,
    btn: ([, k, l]) => `<div class="deux-ch"><label>${l}<input data-k="${k}_texte" value="${esc(s[k + '_texte'] ?? '')}" placeholder="vide = pas de bouton"></label><label>Mène à<input data-k="${k}_lien" value="${esc(s[k + '_lien'] ?? '')}" list="ancres" placeholder="#reservation"></label></div>`,
    voile: () => `<label>Assombrir la photo (pour bien lire le texte)<input type="range" min="0" max="85" step="5" data-k="voile" value="${Number(s.voile ?? 40)}"></label>`,
    bande: () => `<label class="case"><input type="checkbox" data-k="bande" ${s.bande !== false ? 'checked' : ''}> Montrer « ouvert ou fermé », l'adresse et le téléphone en bas</label>`,
    cote: () => `<label>Place de la photo</label>${choixBoutons('image_cote', s.image_cote || (s.type === 'privatiser' ? 'gauche' : 'droite'), { gauche: 'À gauche', droite: 'À droite' })}`,
    colonnes: () => dispo === 'grille' ? `<label>Colonnes</label>${choixBoutons('colonnes', String(s.colonnes || 3), { 2: '2', 3: '3', 4: '4' })}` : '',
    mode: () => `<label>Affichage</label>${choixBoutons('mode', s.mode || 'complete', { complete: 'Carte complète', extrait: 'Un extrait' })}${carte?.rubriques?.length ? `<label>Rubriques montrées</label><div class="puces-a">${carte.rubriques.map(r => `<label><input type="checkbox" data-rubrique="${esc(r.nom)}" ${!s.rubriques?.length || s.rubriques.includes(r.nom) ? 'checked' : ''}> ${esc(r.nom)}</label>`).join('')}</div>` : ''}
      <div class="encart">${carte ? '✓ La carte vient de l\'appli <b>La Carte</b> : elle se met à jour toute seule.' + (carteLien ? '' : ' <br>⚠️ Elle n\'est pas encore en ligne dans La Carte : les visiteurs ne la verront qu\'après.') : 'La carte viendra de l\'appli <b>La Carte</b> dès qu\'elle y sera créée.'}</div>`,
    imgs: ([, k, l]) => `<label>${l}</label><div class="liste-e">${(s[k] || []).map((im, i) => `<div class="item-e"><div class="rangee"><div class="vignette" style="background-image:url('${esc(imageSure(im.url))}')"></div>
        <input data-liste="${k}" data-i="${i}" data-c="legende" value="${esc(im.legende || '')}" placeholder="Légende (facultatif)"><button class="mini" data-liste-monter="${k}" data-i="${i}" title="Monter">↑</button><button class="mini" data-liste-suppr="${k}" data-i="${i}" title="Retirer">🗑️</button></div></div>`).join('')}</div><button type="button" class="btn petit" data-ajout-photos="${k}">＋ Ajouter des photos</button>`,
    lignes: () => semaineOk(site.semaine) ? '<div class="encart">Les horaires viennent de l\'onglet <b>🏷️ Infos</b>.</div>' : `<label>Lignes</label><div class="liste-e">${(s.lignes || []).map((x, i) => `<div class="item-e"><div class="rangee"><input data-liste="lignes" data-i="${i}" data-c="jour" value="${esc(x.jour || '')}" placeholder="Mardi – Samedi"><input data-liste="lignes" data-i="${i}" data-c="heures" value="${esc(x.heures || '')}" placeholder="12h – 14h30"><button class="mini" data-liste-suppr="lignes" data-i="${i}">🗑️</button></div></div>`).join('')}</div><button type="button" class="btn petit" data-liste-ajout="lignes">＋ Ajouter une ligne</button>`,
    items: () => { const [un, C] = ITEMS[s.type]; return `<div class="liste-e">${(s.items || []).map((it, i) => `<div class="item-e">${Object.entries(C).filter(([c]) => c !== 'image').map(([c, l]) => `<label>${l}${c === 'texte' ? `<textarea data-liste="items" data-i="${i}" data-c="texte">${esc(it.texte || '')}</textarea>` : `<input data-liste="items" data-i="${i}" data-c="${c}" value="${esc(it[c] || '')}">`}</label>`).join('')}
        <div class="rangee">${C.image ? `<div class="vignette" style="${imageSure(it.image) ? `background-image:url('${esc(imageSure(it.image))}')` : ''}"></div><button type="button" class="btn petit" data-image-item="items" data-i="${i}">Photo</button>` : ''}<span style="flex:1"></span><button class="mini" data-liste-monter="items" data-i="${i}" title="Monter">↑</button><button class="mini" data-liste-suppr="items" data-i="${i}" title="Supprimer">🗑️</button></div></div>`).join('')}</div>
        <button type="button" class="btn petit" data-liste-ajout="items">＋ Ajouter ${un}</button>`; },
  };
  return `<button class="retour" data-retour>← Toutes les sections</button>
    <div class="editeur-t"><span style="font-size:1.4rem">${t.icone}</span><h3>${esc(t.nom)}</h3><button class="mini btn petit" data-dupliquer="${esc(s.id)}" title="Dupliquer">⧉</button><button class="mini btn petit danger" data-supprimer="${esc(s.id)}" title="Supprimer">🗑️</button></div>
    <div data-edite="${esc(s.id)}">${ancres}
      ${t.dispo ? `<label>Mise en page</label><div class="dispos" data-choix="dispo">${Object.entries(t.dispo).map(([k, n]) => `<button type="button" data-v="${k}" class="${k === dispo ? 'actif' : ''}">${schema(`${s.type}.${k}`)}<span>${esc(n)}</span></button>`).join('')}</div>` : ''}
      ${['ruban', 'carte', 'boutique', 'avis'].includes(s.type) ? '' : '<button type="button" class="btn ia" data-ecrire>✨ Écrire les textes à ma place</button>'}
      ${(CHAMPS[s.type] || []).filter(c => champUtile(c, s, dispo)).map(c => G[c[0]](c)).join('')}<p class="aide">*mot* = en italique et en couleur dans un titre · **mot** = en gras.</p>
      <h3>Apparence</h3>${s.type !== 'accueil' && s.type !== 'image' ? `<label>Fond de la section</label>${choixBoutons('fond', s.fond || 'clair', FONDS)}` : ''}
      ${s.type !== 'accueil' ? `<label class="case"><input type="checkbox" data-k="menu" ${s.menu ? 'checked' : ''}> Afficher dans le menu du haut</label>${s.menu ? `<label>Nom dans le menu<input data-k="menu_nom" value="${esc(s.menu_nom || '')}" placeholder="${esc(nomSec(s))}"></label>` : ''}` : ''}
      ${(site.pages || []).length ? `<label>Page<select data-k="page">${pagesDe(site).map(p => `<option value="${esc(p.id)}" ${(s.page || '') === p.id ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}</select></label>` : ''}
      <label class="case"><input type="checkbox" data-k="visible" ${s.visible !== false ? 'checked' : ''}> Section visible</label></div>`;
}

// ------------------------------------------------------------------ Modèles de site complets
function choisirModele(accueil = false) {
  const m = modale(`<h2>${accueil ? 'Choisissez l\'allure de votre site' : 'Changer de modèle'}</h2><p class="muted">Un site complet, déjà mis en page. Vos textes, photos, horaires et coordonnées sont repris. Rien n'est en ligne tant que vous n'avez pas touché « Publier », et ↶ annule.</p>
    <div class="galerie-m">${Object.entries(MODELES).map(([k, x]) => `<button data-m="${k}" class="${site.theme.modele_site === k ? 'actif' : ''}"><img src="apercus/${k}.webp" alt="" loading="lazy" width="480" height="600"><b>${esc(x.nom)}</b><small>${esc(x.desc)}</small></button>`).join('')}</div>
    <div class="actions"><button class="btn" data-fermer>${accueil ? 'Garder mon site actuel' : 'Fermer'}</button></div>`, { large: true, onClose: () => { if (accueil && !site.theme.modele_site && !site.theme.vu_v2) { site.theme.vu_v2 = true; planifier(); } } });
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    const n = construire(b.dataset.m, clone(site));
    modifier(x => { for (const k of Object.keys(x)) delete x[k]; Object.assign(x, n); });
    page = ''; vue = 'liste'; choisie = null; onglet = 'pages'; m.fermer(); rendrePanneau(); envoyerApercu(); toast('Modèle « ' + MODELES[b.dataset.m].nom + ' » appliqué');
  });
}

// ------------------------------------------------------------------ Textes écrits par l'assistant (Worker gratuit de Brigade)
function ecrire(s) {
  const cles = (CHAMPS[s.type] || []).filter(c => ['t', 'z'].includes(c[0])).map(c => c[1]), avecItems = ['plats', 'chiffres', 'faq'].includes(s.type), id = site.identite;
  const m = modale(`<h2>✨ Écrire à ma place</h2><form class="panneau-corps" style="padding:0"><label>Dites-moi en quelques mots ce qu'il faut raconter<textarea name="q" maxlength="800" required placeholder="Ex. : on a ouvert à deux, cuisine lyonnaise légère, produits du marché, terrasse de 20 places…"></textarea></label>
    <label>Ton<select name="ton"><option>chaleureux et simple</option><option>élégant et sobre</option><option>joyeux et malicieux</option><option>direct et moderne</option></select></label><p class="aide">L'assistant met en forme ce que vous lui dites. Relisez toujours : il peut se tromper.</p><p class="erreur" role="alert"></p>
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Écrire</button></div></form>`);
  const f = m.querySelector('form'), b = f.querySelector('.primary'), err = f.querySelector('.erreur');
  f.onsubmit = async e => {
    e.preventDefault(); b.disabled = true; b.textContent = 'J\'écris…'; err.textContent = '';
    const p = `Tu écris les textes du site internet d'un restaurant : ${id.nom}, ${id.adresse}. Section : « ${TYPES[s.type].nom} ». Ton : ${f.ton.value}. Vouvoiement.
Ce que dit le restaurateur (seule source d'informations) : « ${f.q.value} »
Règles : français impeccable, phrases courtes et concrètes, aucun cliché (« voyage culinaire », « éveiller les papilles », « écrin »), aucun superlatif, aucun fait inventé (ni date, ni prix, ni producteur, ni distinction, ni avis). Alcool : rester factuel, ne jamais inciter à boire (loi Évin).
titre : 2 à 7 mots, avec si tu veux un seul mot entre *astérisques*. surtitre : 1 à 3 mots. texte : 2 paragraphes de 2 phrases au plus, séparés par une ligne vide.
Réponds uniquement avec un objet JSON contenant ces clés : ${cles.join(', ')}${avecItems ? ', items (liste de 3 ou 4 objets avec les clés titre et texte)' : ''}.`;
    try {
      const j = (await sb.auth.getSession()).data.session;
      const r = await fetch(CONFIG.iaUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${j?.access_token}` }, body: JSON.stringify({ prompt: p, images: [] }) }).catch(() => { throw new Error('L\'assistant ne répond pas ici. Ouvrez « Mon site » depuis l\'accueil des applis.'); });
      const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.erreur || 'L\'assistant ne répond pas pour le moment.');
      const t = String(x.texte || ''), o = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      modifier(() => { for (const k of cles) if (typeof o[k] === 'string' && o[k].trim()) s[k] = o[k].trim().slice(0, 2000);
        if (avecItems && Array.isArray(o.items)) s.items = o.items.slice(0, 6).filter(y => y && y.titre).map((y, i) => ({ ...(s.items?.[i] || {}), titre: String(y.titre).slice(0, 120), texte: String(y.texte || '').slice(0, 600) })); });
      m.fermer(); rendrePanneau(); toast('Textes écrits ✓ Relisez-les, ↶ pour revenir en arrière');
    } catch (ex) { err.textContent = ex instanceof SyntaxError ? 'Réponse illisible, réessayez.' : ex.message; b.disabled = false; b.textContent = 'Réessayer'; }
  };
}

// ------------------------------------------------------------------ Contrôle avant publication
function points() {
  const id = site.identite || {}, S = site.sections.filter(x => x.visible !== false), t = themeComplet(site.theme), txt = JSON.stringify(S), r = [];
  const ph = S.flatMap(x => [x.image, x.image2, ...(x.images || []).map(i => i.url), ...(x.items || []).map(i => i.image)]).filter(imageSure).length;
  if (!id.telephone) r.push(['infos', 'Ajoutez votre téléphone : c\'est le premier réflexe des clients.']);
  if (!semaineOk(site.semaine)) r.push(['infos', 'Remplissez les horaires de la semaine : le site dira « ouvert » ou « fermé » tout seul.']);
  if (site.theme.modele_site && JSON.stringify(site.semaine) === JSON.stringify(SEMAINE)) r.push(['infos', 'Les horaires sont ceux de l\'exemple : vérifiez-les.']);
  if (ph < 4) r.push(['photos', `${ph ? `Seulement ${ph} photo${ph > 1 ? 's' : ''}` : 'Aucune photo'} : 6 à 10 belles photos changent tout. Préparez-les dans Ma Com'.`]);
  if (/Racontez votre histoire en quelques phrases|Décrivez ici|Une phrase sur la cuisson|Écrivez ici votre devise|Décrivez la lumière|Indiquez ici|décrivez-le ici|décrivez la soirée ici|Date à préciser|"Prénom"/.test(txt)) r.push(['pages', 'Il reste des textes d\'exemple à remplacer.']);
  if (!id.description || id.description.length < 60) r.push(['infos', 'Écrivez la petite description pour Google (60 à 150 caractères).']);
  if (!carteLien && S.some(x => x.type === 'carte')) r.push(['pages', 'Votre carte n\'est pas en ligne dans l\'appli La Carte : la section restera vide pour les visiteurs.']);
  if (rapport(t.texte, t.fond) < 4.5) r.push(['style', 'Le texte ressort mal sur le fond : choisissez une couleur de texte plus contrastée.']);
  if (S.some(x => x.type === 'avis' && (x.items || []).some(i => i.texte && !i.source))) r.push(['pages', 'Un avis n\'a pas de source : il ne sera pas affiché.']);
  return r;
}
function controler() {
  return new Promise(ok => {
    const l = points(); let rep = false;
    const m = modale(`<h2>${l.length ? 'Avant de publier' : 'Tout est prêt ✓'}</h2>${l.length ? `<p class="muted">Ce sont des conseils, vous pouvez publier quand même. Tout le monde verra le site.</p><ul class="controle">${l.map(([o, x]) => `<li><span>${esc(x)}</span><button class="btn petit" data-va="${o}">Corriger</button></li>`).join('')}</ul>` : '<p>Votre site va être mis en ligne : tout le monde le verra.</p>'}
      <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary" data-ok>Publier</button></div>`, { onClose: () => { if (!rep) ok(false); } });
    m.addEventListener('click', e => { const v = e.target.closest('[data-va]'); if (e.target.closest('[data-ok]')) { rep = true; m.fermer(); ok(true); } if (v) { onglet = v.dataset.va; vue = 'liste'; m.fermer(); rendrePanneau(); } });
  });
}

// ------------------------------------------------------------------ Style
function pStyle() {
  const t = themeComplet(site.theme), polices = Object.fromEntries(Object.keys(POLICES).map(k => [k, k])), memes = p => ['fond', 'surface', 'texte', 'accent', 'sombre'].every(k => p[k].toLowerCase() === String(t[k]).toLowerCase());
  return `<button class="btn grand-m" data-modeles>🎨 Choisir un autre modèle de site</button>
    <h3>Couleurs</h3><div class="palettes">${Object.entries(PALETTES).map(([n, p]) => `<button data-palette="${esc(n)}" class="${memes(p) ? 'actif' : ''}"><span>${['fond', 'surface', 'accent', 'sombre'].map(k => `<i style="background:${p[k]}"></i>`).join('')}</span><small>${esc(n)}</small></button>`).join('')}</div>
    <details class="fin-r"><summary>Choisir mes propres couleurs</summary><div class="couleurs" data-theme>${[['fond', 'Fond'], ['surface', 'Fond doux'], ['texte', 'Texte'], ['accent', 'Couleur forte'], ['sombre', 'Fond sombre']].map(([k, l]) => `<label><input type="color" data-t="${k}" value="${esc(t[k])}"> ${l}</label>`).join('')}</div></details>
    <h3>Écritures</h3><div class="accords">${ACCORDS.map(([n, a, b]) => `<button data-accord="${esc(a)}|${esc(b)}" class="${t.police_titres === a && t.police_texte === b ? 'actif' : ''}"><b style='font-family:${POLICES[a].css}'>${esc(n)}</b><small style='font-family:${POLICES[b].css}'>${esc(a)} et ${esc(b)}</small></button>`).join('')}</div>
    <details class="fin-r"><summary>Choisir police par police</summary><div data-theme><label>Titres${sel('police_titres', t.police_titres, polices)}</label><label>Texte${sel('police_texte', t.police_texte, polices)}</label></div></details>
    <label>Taille des titres</label>${choixBoutons('t:taille', t.taille, { sobre: 'Sobre', moyenne: 'Moyenne', grande: 'Grande', geante: 'Géante' })}<label>Épaisseur des titres</label>${choixBoutons('t:graisse', String(t.graisse), { 400: 'Fine', 700: 'Épaisse' })}<label>Titres</label>${choixBoutons('t:casse', t.casse, { normale: 'Normaux', majuscules: 'MAJUSCULES' })}
    <h3>Formes</h3><label>Boutons</label>${choixBoutons('t:boutons', t.boutons, { carre: 'Carrés', arrondi: 'Arrondis', pilule: 'Pilule' })}<label>Photos</label>${choixBoutons('t:photos', t.photos, { droites: 'Droites', douces: 'Coins doux', rondes: 'Très rondes' })}
    <label>Largeur du contenu</label>${choixBoutons('t:largeur', t.largeur, { etroite: 'Étroite', normale: 'Normale', large: 'Large' })}<label>Espace entre les sections</label>${choixBoutons('t:rythme', t.rythme, { serre: 'Serré', normal: 'Normal', aere: 'Aéré' })}
    <label>Menu du haut</label>${choixBoutons('t:entete', t.entete, { transparent: 'Léger', centre: 'Nom au centre', plein: 'Bande de couleur' })}
    <div data-theme><label class="case"><input type="checkbox" data-t="animations" ${t.animations !== false ? 'checked' : ''}> Apparition douce au défilement</label><label class="case"><input type="checkbox" data-t="barre_mobile" ${t.barre_mobile !== false ? 'checked' : ''}> Sur téléphone, barre « Appeler · Itinéraire · Réserver » toujours visible</label></div>`;
}

// ------------------------------------------------------------------ Infos
function pInfos() {
  const id = site.identite || {}, sem = site.semaine || {};
  const txt = (k, lib, ph = '', type = 'text') => `<label>${lib}<input type="${type}" data-id="${k}" value="${esc(id[k] ?? '')}" placeholder="${esc(ph)}"></label>`;
  const adresse = new URL('index.html', location.href).href + (moi.lien !== (CONFIG.siteLien || 'lespetitspotins') ? '?s=' + moi.lien : '');
  const cr = (j, i) => { const p = sem[j]?.[i] || []; return [0, 1].map(b => `<input type="time" data-h="${j}" data-n="${i}" data-b="${b}" value="${esc(p[b] || '')}" aria-label="${JOURS[j]}, ${i ? 'second' : 'premier'} service, ${b ? 'fermeture' : 'ouverture'}">`).join(''); };
  return `<h3>Votre établissement</h3>` + txt('nom', 'Nom') + txt('slogan', 'Slogan') + champImage('id:logo', id.logo, 'Logo') + txt('adresse', 'Adresse') + txt('telephone', 'Téléphone', '04 …', 'tel') + txt('email', 'E-mail', '', 'email')
    + `<h3>Horaires de la semaine</h3><p class="aide">Vide = fermé. Le site affiche tout seul « Ouvert jusqu'à… » ou « Fermé · ouvre demain à… », et les transmet à Google.</p>
    <div class="sem">${[1, 2, 3, 4, 5, 6, 0].map(j => `<b>${JOURS[j]}</b><span>${cr(j, 0)}</span><span>${cr(j, 1)}</span>`).join('')}</div>
    ${semaineOk(sem) ? '<button class="btn petit" data-copie-jour>Recopier le mardi du mercredi au samedi</button>' : '<button class="btn petit" data-semaine-ex>Partir d\'un exemple (mardi au samedi, midi et soir)</button>'}
    <label style="margin-top:16px">Fermetures exceptionnelles</label><div class="liste-e">${(site.fermetures || []).map((x, i) => `<div class="item-e"><div class="deux-ch"><label>Du<input type="date" data-ferme="${i}" data-c="du" value="${esc(x.du || '')}"></label><label>Au<input type="date" data-ferme="${i}" data-c="au" value="${esc(x.au || '')}"></label></div><div class="rangee"><input data-ferme="${i}" data-c="texte" value="${esc(x.texte || '')}" placeholder="Congés, travaux…"><button class="mini" data-suppr-ferme="${i}">🗑️</button></div></div>`).join('')}</div><button class="btn petit" data-ajout-ferme>＋ Ajouter une fermeture</button>
    <h3>Message en haut du site</h3>` + txt('annonce', 'Bandeau d\'annonce (vide = rien)', 'Ex. : Ouvert le 31 au soir, réservez !') + txt('annonce_lien', 'Il mène à', '#reservation')
    + `<h3>Réseaux sociaux</h3>` + txt('instagram', 'Instagram', 'https://instagram.com/…') + txt('facebook', 'Facebook', 'https://facebook.com/…') + txt('tiktok', 'TikTok', 'https://tiktok.com/@…')
    + `<h3>Référencement Google</h3><label>Description (60 à 150 caractères)<textarea data-id="description" maxlength="300">${esc(id.description || '')}</textarea></label>` + txt('cuisine', 'Type de cuisine', 'Lyonnaise, bistronomique…')
    + `<label>Gamme de prix</label>${choixBoutons('i:gamme', id.gamme || '', { '': 'Ne pas dire', '€': '€', '€€': '€€', '€€€': '€€€' })}
    <h3>Adresse du site</h3><div class="encart">${esc(adresse)}</div>
    <div class="encart">🌐 <b>Nom de domaine</b> (ex. lespetitspotins.fr) : en option, environ 10 € par an. Demandez-le à Claude : il prépare tout, vous n'avez que le paiement à faire.</div>`;
}

// ------------------------------------------------------------------ Réservations
function pResa() {
  const r = resa || {};
  return `<h3>Réservations en ligne</h3>
    ${moi.demandes ? `<div class="encart alerte">📅 <b>${moi.demandes} demande${moi.demandes > 1 ? 's' : ''} à confirmer</b> : dans la caisse › Réservations.</div>` : ''}
    <form id="f-resa">
      <label class="case"><input type="checkbox" name="active" ${r.active !== false ? 'checked' : ''}> Accepter les demandes de réservation sur le site</label>
      <label>Créneaux proposés<input name="creneaux" value="${esc((r.creneaux || []).join(', '))}" placeholder="12:00, 12:30, 19:30, 20:00"></label>
      <p class="aide">Séparés par des virgules. Vide = le client choisit l'heure.</p>
      <label>Jours de fermeture</label><div class="jours">${[1, 2, 3, 4, 5, 6, 0].map(j => `<label><input type="checkbox" name="jf" value="${j}" ${(r.jours_fermes || []).map(Number).includes(j) ? 'checked' : ''}> ${JOURS[j].slice(0, 3)}.</label>`).join('')}</div>
      <label>Taille maximale d'un groupe<input type="number" name="max_couverts" min="1" max="40" value="${Number(r.max_couverts) || 8}"></label>
      <label>Délai minimum avant le repas (heures)<input type="number" name="delai_heures" min="0" max="72" value="${Number(r.delai_heures ?? 2)}"></label>
      <label>Réserver jusqu'à (jours à l'avance)<input type="number" name="jours_max" min="1" max="365" value="${Number(r.jours_max) || 60}"></label>
      <label>Message sous le formulaire<input name="message" maxlength="300" value="${esc(r.message || '')}" placeholder="Pour les groupes de plus de 8, appelez-nous."></label>
      <button class="btn primary">Enregistrer</button>
    </form>
    <p class="aide" style="margin-top:14px">Chaque demande arrive dans la caisse avec la mention « à confirmer ». Vous rappelez le client, puis vous la confirmez ou la refusez. Le formulaire demande l'accord du client ; les allergies ne sont gardées qu'avec son accord exprès, 2 jours.</p>`;
}

// ------------------------------------------------------------------ Boutique
const TVA_B = { 20: '20 % (vin, alcool)', 10: '10 % (plat à consommer tout de suite)', 5.5: '5,5 % (plat à emporter, consommation différée)' };
const COULEURS = { rouge: 'Rouge', blanc: 'Blanc', rose: 'Rosé', petillant: 'Pétillant', autre: 'Autre' };
const CGV_MODELE = `📌 MODÈLE À FAIRE VÉRIFIER PAR UN JURISTE AVANT USAGE.

1. Objet. Les présentes conditions s'appliquent aux commandes passées sur ce site, payées en ligne et retirées sur place à l'adresse de l'établissement.

2. Prix. Les prix sont indiqués en euros, toutes taxes comprises. Le prix applicable est celui affiché au moment de la commande.

3. Commande et paiement. La commande est ferme après le paiement en ligne, réalisé par carte bancaire via Stripe. Un e-mail de confirmation est envoyé.

4. Retrait. Le client retire sa commande au jour et à l'heure choisis. Sans retrait sous 7 jours, la commande est considérée comme abandonnée ; les produits frais ne sont pas conservés au-delà du jour prévu.

5. Alcool. La vente d'alcool est interdite aux mineurs (art. L3342-1 du Code de la santé publique). Une pièce d'identité est demandée au retrait ; à défaut, la commande de vin n'est pas remise et elle est remboursée. L'abus d'alcool est dangereux pour la santé, à consommer avec modération.

6. Droit de rétractation. Pour les vins, le client dispose de 14 jours à compter du retrait pour se rétracter (art. L221-18 du Code de la consommation) ; les bouteilles doivent être rendues intactes, non ouvertes. Le remboursement intervient sous 14 jours. Le droit de rétractation ne s'applique pas aux plats traiteur et produits frais (art. L221-28, 4°).

7. Allergènes. La liste des allergènes est indiquée sur chaque plat ; en cas de doute, contactez-nous avant de commander.

8. Réclamations et médiation. Contactez-nous par téléphone ou e-mail. En cas de litige, le client peut recourir gratuitement au médiateur de la consommation : [nom et adresse du médiateur à compléter].

9. Données personnelles. Les coordonnées servent uniquement à traiter la commande ; voir la politique de confidentialité.`;

function pBoutique() {
  const b = boutique || {};
  const liste = produits.filter(p => p.categorie === filtreProduits);
  const etatPaiement = !paiement ? '…' : !paiement.ok ? '⚠️ La fonction de paiement n\'est pas encore installée.' : !paiement.stripe ? '⚠️ Paiement pas encore branché : la clé Stripe reste à coller dans Supabase.'
    : !paiement.webhook ? '⚠️ Il manque le secret du webhook Stripe : les paiements ne seraient pas confirmés.' : paiement.test ? '🧪 Paiement branché en MODE TEST (aucun vrai paiement).' : '✓ Paiement en ligne branché (Stripe).';
  return `<h3>Boutique en ligne · retrait sur place</h3>
    <div class="encart ${paiement?.stripe && paiement?.webhook ? '' : 'alerte'}">${etatPaiement}</div>
    ${moi.a_preparer ? `<div class="encart alerte">📦 <b>${moi.a_preparer} commande${moi.a_preparer > 1 ? 's' : ''} payée${moi.a_preparer > 1 ? 's' : ''} à préparer</b> : dans la caisse › Retraits boutique.</div>` : ''}
    <form id="f-boutique">
      <label class="case"><input type="checkbox" name="licence_emporter" ${b.licence_emporter ? 'checked' : ''}> J'ai la <b>licence à emporter</b> (obligatoire pour vendre du vin à emporter)</label>
      <label class="case"><input type="checkbox" name="vin" ${b.vin ? 'checked' : ''}> 🍷 Vendre les <b>vins</b> en ligne</label>
      <label class="case"><input type="checkbox" name="traiteur" ${b.traiteur ? 'checked' : ''}> 🥘 Vendre le <b>traiteur</b> en ligne</label>
      <label>Heures de retrait proposées<input name="creneaux" value="${esc((b.creneaux || []).join(', '))}" placeholder="11:00, 12:00, 18:00"></label>
      <label>Jours sans retrait</label><div class="jours">${[1, 2, 3, 4, 5, 6, 0].map(j => `<label><input type="checkbox" name="jf" value="${j}" ${(b.jours_fermes || []).map(Number).includes(j) ? 'checked' : ''}> ${JOURS[j].slice(0, 3)}.</label>`).join('')}</div>
      <div class="couleurs"><label style="display:grid!important">Préparation vin (h)<input type="number" name="delai_vin_heures" min="0" max="168" value="${Number(b.delai_vin_heures ?? 2)}"></label>
        <label style="display:grid!important">Préparation traiteur (h)<input type="number" name="delai_traiteur_heures" min="0" max="336" value="${Number(b.delai_traiteur_heures ?? 24)}"></label></div>
      <label>Commander jusqu'à (jours à l'avance)<input type="number" name="jours_max" min="1" max="90" value="${Number(b.jours_max) || 14}"></label>
      <label>Message de la boutique<input name="message" maxlength="300" value="${esc(b.message || '')}" placeholder="Commandez avant jeudi pour le week-end !"></label>
      <label>Vendeur (raison sociale, adresse, SIRET, e-mail)<textarea name="vendeur" style="min-height:70px">${esc(b.vendeur || '')}</textarea></label>
      <label>Conditions générales de vente<textarea name="cgv">${esc(b.cgv || '')}</textarea></label>
      <button type="button" class="btn petit" data-cgv-modele>Remplir avec le modèle</button>
      <p class="note-av">📌 À vérifier : CGV, TVA des plats à emporter (5,5 % ou 10 %) et médiateur de la consommation, avec votre expert-comptable ou un juriste.</p>
      <button class="btn primary">Enregistrer les réglages</button>
    </form>
    <h3>Produits</h3>
    <div class="choix-l" data-filtre>${['vin', 'traiteur'].map(k => `<button type="button" data-f="${k}" class="${filtreProduits === k ? 'actif' : ''}">${k === 'vin' ? '🍷 Vins' : '🥘 Traiteur'} (${produits.filter(p => p.categorie === k).length})</button>`).join('')}</div>
    ${liste.map(p => `<div class="produit-l" data-produit="${p.id}">${imageSure(p.photo) ? `<img src="${esc(p.photo)}" alt="">` : `<span class="pi">${p.categorie === 'vin' ? '🍷' : '🥘'}</span>`}
      <span class="nm"><b>${esc(p.nom)}</b><small>${eur(p.prix)} · ${p.stock == null ? 'sans limite' : p.stock + ' en stock'}</small></span>
      <span class="pastille ${p.en_ligne && (p.stock == null || p.stock > 0) ? 'ok' : 'ko'}">${!p.en_ligne ? 'Pas en vente' : p.stock === 0 ? 'Épuisé' : 'En vente'}</span></div>`).join('') || '<p class="aide">Aucun produit pour l\'instant.</p>'}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px"><button class="btn primary petit" data-nouveau-produit>＋ Nouveau produit</button><button class="btn petit" data-importer>Importer depuis la caisse</button></div>
    <h3>Dernières commandes</h3><div id="cmds"><p class="aide">Chargement…</p></div>`;
}
async function chargerCommandes() {
  const z = $('#cmds'); if (!z) return;
  try {
    const l = await rpc('boutique_commandes_gerant');
    const ET = { payee: ['À préparer', 'ko'], prete: ['Prête', ''], remise: ['Remise', 'ok'], annulee: ['Annulée', ''] };
    z.innerHTML = (l || []).slice(0, 30).map(c => `<div class="cmd-l"><b>n°${c.numero} · ${esc(c.nom)}</b> <span class="pastille ${ET[c.statut]?.[1] || ''}">${ET[c.statut]?.[0] || c.statut}</span><br>
      Retrait ${new Date(c.retrait_jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} à ${esc(c.retrait_heure)} · ${eur(c.total)}<br>
      <small>${c.lignes.map(x => `${x.quantite} × ${esc(x.nom)}`).join(', ')}</small>${c.a_verifier ? `<br><small style="color:#9c2a1f">⚠️ ${esc(c.a_verifier)}</small>` : ''}</div>`).join('') || '<p class="aide">Aucune commande pour l\'instant.</p>';
  } catch { z.innerHTML = '<p class="aide">Commandes indisponibles (boutique_v1.sql à installer).</p>'; }
}
function editerProduit(p = { categorie: filtreProduits, tva: filtreProduits === 'vin' ? 20 : 5.5, en_ligne: false, stock: filtreProduits === 'vin' ? 0 : null, vin: {}, allergenes: [] }) {
  const v = p.vin || {}, al = new Set(p.allergenes || []);
  let photo = p.photo || '';
  const m = modale(`<h2>${p.id ? 'Fiche produit' : 'Nouveau produit'}</h2><form class="form-produit panneau-corps" style="padding:0">
    <label>Catégorie${sel('categorie', p.categorie, { vin: '🍷 Vin', traiteur: '🥘 Traiteur' })}</label>
    <label>Nom<input name="nom" required maxlength="80" value="${esc(p.nom || '')}"></label>
    <label>Description<textarea name="description" maxlength="600" style="min-height:70px">${esc(p.description || '')}</textarea></label>
    <label>Photo</label><div class="champ-img"><div class="vignette" id="vg" style="${imageSure(photo) ? `background-image:url('${esc(photo)}')` : ''}"></div><button type="button" class="btn petit" data-photo-produit>Choisir</button></div>
    <div class="couleurs"><label style="display:grid!important">Prix TTC (€)<input name="prix" inputmode="decimal" required value="${p.prix != null ? String(p.prix).replace('.', ',') : ''}"></label>
      <label style="display:grid!important">Quantité disponible<input name="stock" type="number" min="0" value="${p.stock ?? ''}" placeholder="vide = sans limite"></label></div>
    <label>TVA${sel('tva', String(Number(p.tva)), TVA_B)}</label>
    <label class="case"><input type="checkbox" name="en_ligne" ${p.en_ligne ? 'checked' : ''}> <b>En vente sur le site</b></label>
    <div data-vin ${p.categorie === 'vin' ? '' : 'hidden'}><div class="couleurs">
      <label style="display:grid!important">Couleur${sel('couleur', v.couleur || 'rouge', COULEURS)}</label><label style="display:grid!important">Millésime<input name="millesime" maxlength="10" value="${esc(v.millesime || '')}"></label></div>
      <label>Appellation<input name="appellation" maxlength="80" value="${esc(v.appellation || '')}" placeholder="Morgon AOP"></label>
      <label>Domaine<input name="domaine" maxlength="80" value="${esc(v.domaine || '')}"></label>
      <label>Contenance<input name="contenance" maxlength="20" value="${esc(v.contenance || '75 cl')}"></label>
      <p class="aide">« Contient des sulfites » et le message sanitaire sont ajoutés d'office sur le site.</p></div>
    <div data-tra ${p.categorie === 'traiteur' ? '' : 'hidden'}><label>Allergènes</label><div class="puces-a">${Object.entries(ALLERGENES).map(([k, n]) => `<label><input type="checkbox" name="al" value="${k}" ${al.has(k) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>
    <div class="actions">${p.id ? '<button type="button" class="btn danger" data-suppr-produit>Supprimer</button>' : ''}<span class="espace"></span><button type="button" class="btn" data-fermer>Fermer</button><button class="btn primary">Enregistrer</button></div>
  </form>`, { large: true });
  const f = m.querySelector('form');
  f.categorie.onchange = () => { m.querySelector('[data-vin]').hidden = f.categorie.value !== 'vin'; m.querySelector('[data-tra]').hidden = f.categorie.value !== 'traiteur'; if (f.categorie.value === 'vin') f.tva.value = '20'; };
  m.querySelector('[data-photo-produit]').onclick = async () => { const u = await choisirPhoto(); if (u) { photo = u; m.querySelector('#vg').style.backgroundImage = `url('${u}')`; } };
  m.querySelector('[data-suppr-produit]')?.addEventListener('click', async () => {
    if (!(await confirmer(`Supprimer « ${p.nom} » ? Les commandes passées restent intactes.`, { ok: 'Supprimer', danger: true }))) return;
    const r = await sb.from('boutique_produits').delete().eq('id', p.id);
    if (r.error) return toast(traduire(r.error.message), 'err');
    m.fermer(); await chargerProduits(); rendrePanneau(); envoyerApercu(); toast('Produit supprimé');
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const prix = parseFloat(f.prix.value.replace(',', '.'));
    if (!(prix > 0)) return toast('Indiquez un prix.', 'err');
    const ligne = { owner_id: moi.owner, categorie: f.categorie.value, nom: f.nom.value.trim(), description: f.description.value.trim(), photo: imageSure(photo) || '',
      prix: Math.round(prix * 100) / 100, tva: Number(f.tva.value), stock: f.stock.value === '' ? null : Math.max(0, parseInt(f.stock.value, 10)), en_ligne: f.en_ligne.checked,
      vin: f.categorie.value === 'vin' ? { couleur: f.couleur.value, millesime: f.millesime.value.trim(), appellation: f.appellation.value.trim(), domaine: f.domaine.value.trim(), contenance: f.contenance.value.trim() } : {},
      allergenes: f.categorie.value === 'traiteur' ? [...f.querySelectorAll('[name=al]:checked')].map(x => x.value) : [], maj_le: new Date().toISOString() };
    if (ligne.en_ligne && ligne.categorie === 'vin' && !(ligne.vin.appellation || ligne.description)) return toast('Pour un vin, indiquez au moins l\'appellation (information du client).', 'err');
    const r = p.id ? await sb.from('boutique_produits').update(ligne).eq('id', p.id) : await sb.from('boutique_produits').insert(ligne);
    if (r.error) return toast(traduire(r.error.message), 'err');
    m.fermer(); filtreProduits = ligne.categorie; await chargerProduits(); rendrePanneau(); envoyerApercu(); toast('Produit enregistré');
  };
}
async function importerCaisse() {
  const r = await sb.from('caisse_articles').select('id,nom,prix,tva,actif,categorie_id').eq('actif', true).order('nom');
  if (r.error || !r.data?.length) return toast('Aucun article de caisse trouvé.', 'err');
  const dejaLies = new Set(produits.map(p => p.caisse_article_id).filter(Boolean));
  const m = modale(`<h2>Importer depuis la caisse</h2><p class="muted">Les produits importés arrivent « pas en vente » : vérifiez le prix à emporter et la quantité, puis cochez « En vente sur le site ».</p>
    <form class="panneau-corps" style="padding:0"><label>Catégorie${sel('categorie', filtreProduits, { vin: '🍷 Vin', traiteur: '🥘 Traiteur' })}</label>
    <div style="max-height:45vh;overflow:auto">${r.data.filter(a => !dejaLies.has(a.id)).map(a => `<label class="case"><input type="checkbox" name="a" value="${a.id}"> ${esc(a.nom)} · ${eur(a.prix)}</label>`).join('')}</div>
    <div class="actions"><button type="button" class="btn" data-fermer>Fermer</button><button class="btn primary">Importer</button></div></form>`, { large: true });
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const cat = e.target.categorie.value, ids = new Set([...e.target.querySelectorAll('[name=a]:checked')].map(x => x.value));
    const lignes = r.data.filter(a => ids.has(a.id)).map(a => ({ owner_id: moi.owner, categorie: cat, nom: a.nom.slice(0, 80), prix: Number(a.prix) > 0 ? a.prix : 1,
      tva: cat === 'vin' ? 20 : ([5.5, 10, 20].includes(Number(a.tva)) ? Number(a.tva) : 10), stock: cat === 'vin' ? 0 : null, en_ligne: false, caisse_article_id: a.id }));
    if (!lignes.length) return m.fermer();
    const x = await sb.from('boutique_produits').insert(lignes);
    if (x.error) return toast(traduire(x.error.message), 'err');
    m.fermer(); filtreProduits = cat; await chargerProduits(); rendrePanneau(); toast(`${lignes.length} produit(s) importé(s)`);
  };
}

// ------------------------------------------------------------------ Photos
function pPhotos() {
  return `<h3>Vos photos</h3><label class="depot" id="depot">📷 Touchez ici ou déposez des photos<br><small class="muted">Elles sont réduites automatiquement (rapide à charger).</small>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden id="fichiers"></label>
    <p class="aide">Utilisez uniquement vos propres photos, ou des photos dont vous avez les droits. Pas de visage reconnaissable sans l'accord de la personne.</p>
    <div class="phototheque">${photos.map(p => `<figure><img src="${esc(p.url)}" alt="" loading="lazy"><button class="suppr" data-suppr-photo="${esc(p.nom)}" title="Supprimer">×</button></figure>`).join('') || '<p class="aide">Aucune photo pour l\'instant.</p>'}</div>`;
}
// Photos déjà préparées dans Ma Com' : copiées dans les photos du site
async function photosMacom() {
  const r = await sb.from('macom_medias').select('id,chemin,note,favori,personnes,personnes_accord').eq('type', 'image').order('cree_le', { ascending: false }).limit(120);
  if (r.error || !r.data?.length) return [];
  const u = await sb.storage.from('macom').createSignedUrls(r.data.map(x => x.chemin), 3600);
  return r.data.map((x, i) => ({ ...x, apercu: u.data?.[i]?.signedUrl })).filter(x => x.apercu && (!x.personnes || x.personnes_accord));
}
async function reduire(fichier) {
  const img = await createImageBitmap(fichier);
  const k = Math.min(1, 2200 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
}
async function deposer(fichiers) {
  const liste = [...fichiers].filter(f => /^image\/(jpeg|png|webp)$/.test(f.type)).slice(0, 20);
  if (!liste.length) return [];
  toast(`Envoi de ${liste.length} photo(s)…`);
  const urls = [];
  for (const f of liste) {
    try {
      const blob = await reduire(f);
      const chemin = `${moi.owner}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
      const r = await sb.storage.from('site').upload(chemin, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
      if (r.error) throw r.error;
      urls.push(sb.storage.from('site').getPublicUrl(chemin).data.publicUrl);
    } catch (e) { toast('Photo non envoyée : ' + traduire(e.message), 'err'); }
  }
  await chargerPhotos();
  return urls;
}
function choisirPhoto({ plusieurs = false } = {}) {
  return new Promise(resoudre => {
    const choix = new Set();
    const m = modale(`<h2>${plusieurs ? 'Choisir des photos' : 'Choisir une photo'}</h2>
      <label class="depot">📷 Envoyer de nouvelles photos<input type="file" accept="image/jpeg,image/png,image/webp" ${plusieurs ? 'multiple' : ''} hidden></label>
      <div class="choix-l" data-src><button type="button" class="actif" data-s="site">Photos du site</button><button type="button" data-s="macom">Photothèque de Ma Com'</button></div>
      <div class="phototheque" style="max-height:50vh;overflow:auto"></div>
      <div class="actions"><button class="btn" data-fermer>Fermer</button>${plusieurs ? '<button class="btn primary" data-ok>Ajouter</button>' : ''}</div>`, { large: true, onClose: () => resoudre(plusieurs ? [...choix] : null) });
    const grille = m.querySelector('.phototheque');
    const dessiner = () => {
      grille.innerHTML = photos.map(p => `<figure data-url="${esc(p.url)}" style="${choix.has(p.url) ? 'outline:3px solid var(--f-or)' : ''}"><img src="${esc(p.url)}" alt="" loading="lazy"></figure>`).join('') || '<p class="aide">Envoyez une première photo.</p>';
    };
    dessiner();
    m.querySelector('[data-src]').addEventListener('click', async e => {
      const b = e.target.closest('[data-s]'); if (!b) return; m.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('actif', x === b));
      if (b.dataset.s === 'site') return dessiner();
      grille.innerHTML = '<p class="aide">Chargement…</p>'; const l = await photosMacom().catch(() => []);
      grille.innerHTML = l.map(p => `<figure data-macom="${esc(p.apercu)}"><img src="${esc(p.apercu)}" alt="${esc(p.note || '')}" loading="lazy"></figure>`).join('') || '<p class="aide">La photothèque de Ma Com\' est vide.</p>';
    });
    grille.addEventListener('click', async e => {
      const mc = e.target.closest('[data-macom]');
      if (mc) {
        if (mc.dataset.pris) return; mc.dataset.pris = 1; mc.style.opacity = .4;
        const blob = await fetch(mc.dataset.macom).then(r => r.blob()).catch(() => null), urls = blob ? await deposer([new File([blob], 'macom.jpg', { type: blob.type || 'image/jpeg' })]) : [];
        mc.style.opacity = 1; if (!urls[0]) { delete mc.dataset.pris; return; }
        if (!plusieurs) { m.closest('.modale-fond').remove(); return resoudre(urls[0]); }
        choix.add(urls[0]); mc.style.outline = '3px solid var(--f-or)'; return;
      }
      const fig = e.target.closest('[data-url]'); if (!fig) return;
      if (!plusieurs) { const u = fig.dataset.url; m.closest('.modale-fond').remove(); return resoudre(u); }
      choix.has(fig.dataset.url) ? choix.delete(fig.dataset.url) : choix.add(fig.dataset.url); dessiner();
    });
    m.querySelector('input[type=file]').addEventListener('change', async e => {
      const urls = await deposer(e.target.files);
      if (!plusieurs && urls[0]) { m.closest('.modale-fond').remove(); return resoudre(urls[0]); }
      urls.forEach(u => choix.add(u)); dessiner();
    });
    m.querySelector('[data-ok]')?.addEventListener('click', () => { m.closest('.modale-fond').remove(); resoudre([...choix]); });
  });
}

// ====================================================================== Événements du panneau
const panneau = $('#panneau');
const sectionEditee = () => site.sections.find(x => x.id === panneau.querySelector('[data-edite]')?.dataset.edite);
panneau.addEventListener('input', e => {
  const el = e.target;
  const s = sectionEditee();
  if (el.dataset.k && s) {
    const k = el.dataset.k;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    modifier(() => { s[k] = v; }, s.id + k);
    if (k === 'menu') rendrePanneau();
    if (k === 'page') { page = v; envoyerApercu(s.id); }
    return;
  }
  if (el.dataset.liste && s) {
    modifier(() => { s[el.dataset.liste][Number(el.dataset.i)][el.dataset.c] = el.value; }, s.id + el.dataset.liste + el.dataset.i + el.dataset.c);
    return;
  }
  if (el.dataset.rubrique && s) { const l = [...panneau.querySelectorAll('[data-rubrique]')]; modifier(() => { s.rubriques = l.every(x => x.checked) ? [] : l.filter(x => x.checked).map(x => x.dataset.rubrique); }, s.id + 'rub'); return; }
  if (el.dataset.pageNom != null) { modifier(x => { x.pages.find(p => p.id === page).nom = el.value; }, 'pagenom'); const b = panneau.querySelector(`[data-page="${CSS.escape(page)}"]`); if (b) b.textContent = el.value; return; }
  if (el.dataset.pageMenu != null) { modifier(x => { x.pages.find(p => p.id === page).menu = el.checked; }); return; }
  if (el.dataset.h) { modifier(x => { x.semaine ||= {}; const j = x.semaine[el.dataset.h] ||= [], n = Number(el.dataset.n); while (j.length <= n) j.push(['', '']); j[n][Number(el.dataset.b)] = el.value; while (j.length && !j[j.length - 1][0] && !j[j.length - 1][1]) j.pop(); }, 'h' + el.dataset.h + el.dataset.n); return; }
  if (el.dataset.ferme) { modifier(x => { x.fermetures[Number(el.dataset.ferme)][el.dataset.c] = el.value; }, 'f' + el.dataset.ferme + el.dataset.c); return; }
  if (el.dataset.id) { modifier(x => { x.identite[el.dataset.id] = el.value; }, 'id' + el.dataset.id); return; }
  if (el.closest('[data-theme]') && (el.dataset.t || el.name)) {
    const k = el.dataset.t || el.name;
    modifier(x => { x.theme[k] = el.type === 'checkbox' ? el.checked : el.value; }, 'theme' + k);
  }
});
panneau.addEventListener('change', e => { if (e.target.matches('select') && e.target.closest('[data-theme]')) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
panneau.addEventListener('click', async e => {
  const b = e.target.closest('button, [data-sec], [data-produit]'); if (!b) return;
  const d = b.dataset, s = sectionEditee();
  if (d.retour != null) { vue = 'liste'; choisie = null; rendrePanneau(); return envoyerApercu(); }
  if (d.ajouter != null) { vue = 'ajout'; return rendrePanneau(); }
  if (d.modeles != null) return choisirModele();
  if (d.ecrire != null && s) return ecrire(s);
  if (d.page != null) { page = d.page; choisie = null; rendrePanneau(); return envoyerApercu(); }
  if (d.nouvellePage != null) {
    const m = modale(`<h2>Nouvelle page</h2><form><label>Nom de la page<input name="n" required maxlength="40" placeholder="Ex. : Le lieu, Groupes, Traiteur"></label><div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Créer</button></div></form>`), f = m.querySelector('form'); f.n.focus();
    f.onsubmit = ev => {
      ev.preventDefault(); const nom = f.n.value.trim(); if (!nom) return; let idp = slug(nom), k = 2;
      while ((site.pages || []).some(p => p.id === idp) || site.sections.some(x => x.id === idp) || TYPES[idp]) idp = slug(nom) + '-' + k++;
      modifier(x => { x.pages = [...(x.pages || []), { id: idp, nom, menu: true }]; x.sections.push({ id: nouvelId(), type: 'titre_page', page: idp, visible: true, fond: 'clair', dispo: 'simple', titre: nom, texte: '' }); });
      page = idp; m.fermer(); rendrePanneau(); envoyerApercu();
    };
    return;
  }
  if (d.supprPage != null) {
    if (!(await confirmer('Supprimer cette page et ses sections ? (↶ pour annuler)', { ok: 'Supprimer', danger: true }))) return;
    modifier(x => { x.pages = x.pages.filter(p => p.id !== page); x.sections = x.sections.filter(y => (y.page || '') !== page); }); page = ''; rendrePanneau(); return envoyerApercu();
  }
  if (d.bouge) { modifier(x => { const l = x.sections, i = l.findIndex(y => y.id === d.de), pg = l[i].page || '', v = Number(d.bouge); let j = i + v; while (l[j] && (l[j].page || '') !== pg) j += v; if (l[j]) [l[i], l[j]] = [l[j], l[i]]; }); return rendrePanneau(); }
  if (d.palette) { modifier(x => { x.theme = { ...themeComplet(x.theme), ...PALETTES[d.palette], modele: '', palette: d.palette }; }); return rendrePanneau(); }
  if (d.accord) { const [a, c] = d.accord.split('|'); modifier(x => { x.theme = { ...themeComplet(x.theme), modele: '', police_titres: a, police_texte: c }; }); return rendrePanneau(); }
  if (d.semaineEx != null) { modifier(x => { x.semaine = clone(SEMAINE); }); return rendrePanneau(); }
  if (d.copieJour != null) { modifier(x => { for (const j of [3, 4, 5, 6]) x.semaine[j] = clone(x.semaine[2] || []); }); return rendrePanneau(); }
  if (d.ajoutFerme != null) { modifier(x => { x.fermetures = [...(x.fermetures || []), { du: '', au: '', texte: '' }]; }); return rendrePanneau(); }
  if (d.supprFerme) { modifier(x => { x.fermetures.splice(Number(d.supprFerme), 1); }); return rendrePanneau(); }
  if (d.type) {
    const base = Object.values(MODELES).flatMap(m => m.sections(site.identite.nom)).find(x => x.type === d.type);
    const n = { ...(base ? clone(base) : { type: d.type, titre: TYPES[d.type].nom }), id: nouvelId(), visible: true, menu: false, page };
    if (d.type === 'contact') n.titre = 'Nous trouver';
    if (d.type === 'avis') Object.assign(n, { titre: 'Ils sont venus', items: [{ texte: '', auteur: '', source: '', date: '' }] });
    if (d.type === 'bandeau') Object.assign(n, { titre: '', texte: 'Envie d\'une table ce soir ?', bouton_texte: 'Réserver', bouton_lien: '#reservation', fond: 'accent' });
    if (d.type === 'boutique') Object.assign(n, { titre: 'La boutique', texte: 'Commandez en ligne, retirez au bistrot.', fond: 'surface', menu: true, menu_nom: 'Boutique' });
    modifier(x => { x.sections.push(n); });
    vue = n.id; choisie = n.id; rendrePanneau(); return envoyerApercu(n.id);
  }
  if (d.sec && !e.target.closest('button')) { vue = d.sec; choisie = d.sec; rendrePanneau(); return envoyerApercu(d.sec); }
  if (d.voir) { modifier(x => { const t = x.sections.find(y => y.id === d.voir); t.visible = t.visible === false; }); return rendrePanneau(); }
  if (d.dupliquer) {
    const i = site.sections.findIndex(x => x.id === d.dupliquer), n = { ...clone(site.sections[i]), id: nouvelId() };
    modifier(x => { x.sections.splice(i + 1, 0, n); }); vue = n.id; choisie = n.id; rendrePanneau(); return envoyerApercu(n.id);
  }
  if (d.supprimer) {
    if (!(await confirmer('Supprimer cette section ? (Vous pourrez annuler avec ↶.)', { ok: 'Supprimer', danger: true }))) return;
    modifier(x => { x.sections = x.sections.filter(y => y.id !== d.supprimer); }); vue = 'liste'; choisie = null; rendrePanneau(); return envoyerApercu();
  }
  const ch = b.closest('[data-choix]');
  if (ch && d.v != null) {
    const nom = ch.dataset.choix;
    if (nom.startsWith('t:')) modifier(x => { x.theme[nom.slice(2)] = d.v; });
    else if (nom.startsWith('i:')) modifier(x => { x.identite[nom.slice(2)] = d.v; });
    else if (s) modifier(() => { s[nom] = nom === 'colonnes' ? Number(d.v) : d.v; });
    ch.querySelectorAll('button').forEach(x => x.classList.toggle('actif', x === b)); if (nom === 'dispo') rendrePanneau(); return;
  }
  if (d.image) {
    const u = await choisirPhoto(); if (!u) return;
    if (d.image.startsWith('id:')) modifier(x => { x.identite[d.image.slice(3)] = u; }); else if (s) modifier(() => { s[d.image] = u; });
    return rendrePanneau();
  }
  if (d.sansImage) { if (d.sansImage.startsWith('id:')) modifier(x => { x.identite[d.sansImage.slice(3)] = ''; }); else if (s) modifier(() => { s[d.sansImage] = ''; }); return rendrePanneau(); }
  if (d.ajoutPhotos != null && s) {
    const urls = await choisirPhoto({ plusieurs: true }); if (!urls?.length) return;
    modifier(() => { s[d.ajoutPhotos || 'images'] = [...(s[d.ajoutPhotos || 'images'] || []), ...urls.map(url => ({ url, legende: '' }))]; }); return rendrePanneau();
  }
  if (d.imageItem && s) { const u = await choisirPhoto(); if (!u) return; modifier(() => { s[d.imageItem][Number(d.i)].image = u; }); return rendrePanneau(); }
  if (d.listeAjout && s) { modifier(() => { s[d.listeAjout] = [...(s[d.listeAjout] || []), d.listeAjout === 'lignes' ? { jour: '', heures: '' } : Object.fromEntries(Object.keys(ITEMS[s.type][1]).map(k => [k, '']))]; }); return rendrePanneau(); }
  if (d.listeSuppr && s) { modifier(() => { s[d.listeSuppr].splice(Number(d.i), 1); }); return rendrePanneau(); }
  if (d.listeMonter && s) { const i = Number(d.i); if (i > 0) { modifier(() => { const l = s[d.listeMonter]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; }); rendrePanneau(); } return; }
  if (d.f) { filtreProduits = d.f; rendrePanneau(); return chargerCommandes(); }
  if (d.produit) return editerProduit(produits.find(p => p.id === d.produit));
  if (d.nouveauProduit != null) return editerProduit();
  if (d.importer != null) return importerCaisse();
  if (d.cgvModele != null) { const t = panneau.querySelector('[name=cgv]'); if (!t.value.trim() || await confirmer('Remplacer le texte actuel par le modèle ?')) t.value = CGV_MODELE; return; }
  if (d.supprPhoto) {
    if (!(await confirmer('Supprimer cette photo ? Si elle est utilisée sur le site, elle disparaîtra.', { ok: 'Supprimer', danger: true }))) return;
    const r = await sb.storage.from('site').remove([`${moi.owner}/${d.supprPhoto}`]);
    if (r.error) return toast(traduire(r.error.message), 'err');
    await chargerPhotos(); rendrePanneau();
  }
});
// Glisser-déposer des sections
let glisse = null;
panneau.addEventListener('dragstart', e => { const l = e.target.closest('[data-sec]'); if (!l) return; glisse = l.dataset.sec; l.classList.add('glisse'); e.dataTransfer.effectAllowed = 'move'; });
panneau.addEventListener('dragover', e => { if (glisse && e.target.closest('[data-sec]')) e.preventDefault(); });
panneau.addEventListener('drop', e => {
  const cible = e.target.closest('[data-sec]'); if (!glisse || !cible || cible.dataset.sec === glisse) return;
  e.preventDefault();
  const de = glisse;
  modifier(x => { const i = x.sections.findIndex(y => y.id === de), el = x.sections.splice(i, 1)[0]; x.sections.splice(x.sections.findIndex(y => y.id === cible.dataset.sec), 0, el); });
  rendrePanneau();
});
panneau.addEventListener('dragend', () => { glisse = null; });
// Dépôt de photos (onglet Photos)
panneau.addEventListener('change', async e => { if (e.target.id === 'fichiers') { await deposer(e.target.files); rendrePanneau(); } });
panneau.addEventListener('dragover', e => { const z = e.target.closest('#depot'); if (z) { e.preventDefault(); z.classList.add('survol'); } });
panneau.addEventListener('drop', async e => { const z = e.target.closest('#depot'); if (z) { e.preventDefault(); await deposer(e.dataTransfer.files); rendrePanneau(); } });
// Formulaires : réservations et boutique
panneau.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const heures = v => v.split(/[,;\s]+/).map(x => x.trim().replace('h', ':').replace(/^(\d):/, '0$1:')).filter(Boolean).map(x => /^\d\d:$/.test(x) ? x + '00' : x);
  const jf = [...f.querySelectorAll('[name=jf]:checked')].map(x => Number(x.value));
  try {
    if (f.id === 'f-resa') {
      resa = await rpc('site_reglages_resa', { p_resa: { active: f.active.checked, creneaux: heures(f.creneaux.value), jours_fermes: jf, max_couverts: Number(f.max_couverts.value),
        delai_heures: Number(f.delai_heures.value), jours_max: Number(f.jours_max.value), message: f.message.value } });
      toast('Réservations enregistrées ✓'); rendrePanneau(); envoyerApercu();
    }
    if (f.id === 'f-boutique') {
      boutique = await rpc('boutique_reglages', { p_b: { vin: f.vin.checked, traiteur: f.traiteur.checked, licence_emporter: f.licence_emporter.checked, creneaux: heures(f.creneaux.value),
        jours_fermes: jf, delai_vin_heures: Number(f.delai_vin_heures.value), delai_traiteur_heures: Number(f.delai_traiteur_heures.value), jours_max: Number(f.jours_max.value),
        message: f.message.value, vendeur: f.vendeur.value, cgv: f.cgv.value } });
      const ouverte = (boutique.vin && boutique.licence_emporter) || boutique.traiteur;
      if (ouverte && !site.sections.some(x => x.type === 'boutique')) {
        const n = { id: nouvelId(), type: 'boutique', visible: true, menu: true, menu_nom: 'Boutique', fond: 'surface', titre: 'La boutique', texte: 'Commandez en ligne, retirez au bistrot.' };
        modifier(x => { const i = x.sections.findIndex(y => y.type === 'reservation'); x.sections.splice(i < 0 ? x.sections.length : i, 0, n); });
        toast('Boutique enregistrée ✓ · une section « La boutique » a été ajoutée à la page (pensez à publier)');
      } else toast('Boutique enregistrée ✓');
      if (ouverte && !(boutique.cgv || '').trim()) toast('Pensez à remplir les conditions de vente avant d\'ouvrir.', 'err');
      rendrePanneau(); envoyerApercu();
    }
  } catch (ex) { toast(ex.message, 'err'); }
});
new MutationObserver(() => { if (onglet === 'boutique' && $('#cmds')?.textContent.includes('Chargement')) chargerCommandes(); }).observe(panneau, { childList: true });

majBoutonsHist();
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') ecran('#ecran-login'); });
demarrer();
