// Espace réservé du site : éditeur avec aperçu en direct (comme un créateur de site).
// Le gérant modifie un brouillon (enregistré tout seul), puis « Publier » le met en ligne.
// Pages (sections à ajouter, déplacer, masquer), Style (modèles, couleurs, polices), Infos, Réservations, Boutique, Photos.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, toast, modale, confirmer } from '../js/outils.js';
import { TYPES, MODELES, POLICES, ALLERGENES, JOURS, contenuParDefaut, esc, imageSure } from './rendu.js';

const $ = s => document.querySelector(s);
const FONCTION = `${CONFIG.supabaseUrl}/functions/v1/boutique-paiement`;
const eur = n => Number(n || 0).toFixed(2).replace('.', ',') + ' €';
const clone = o => JSON.parse(JSON.stringify(o));
const nouvelId = () => 's' + Math.random().toString(36).slice(2, 8);

let pause = { pause: false, message: '' };
let moi = null, site = null, publieJson = '', resa = {}, boutique = {}, produits = [], carte = null, carteLien = null, photos = [];
let onglet = 'pages', vue = 'liste', choisie = null, filtreProduits = 'vin', paiement = null;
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
  site.theme ||= contenuParDefaut().theme; site.identite ||= {}; site.sections ||= [];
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
  cadre.contentWindow?.postMessage({ type: 'site', donnees: { site, carte, carte_lien: carteLien, resa, boutique: catalogueLocal() }, choisie, allerA }, location.origin);
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.source !== cadre.contentWindow) return;
  if (e.data?.type === 'pret') envoyerApercu();
  if (e.data?.type === 'choisir') {
    choisie = e.data.id; onglet = 'pages'; vue = e.data.id;
    document.body.classList.remove('voir'); $('#b-bascule').textContent = '👁️ Aperçu';
    rendrePanneau(); envoyerApercu();
  }
});
document.querySelectorAll('[data-ecran]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-ecran]').forEach(x => x.classList.toggle('actif', x === b));
  $('#cadre').className = 'cadre ' + b.dataset.ecran;
}));
$('#b-bascule').addEventListener('click', () => {
  const v = document.body.classList.toggle('voir');
  $('#b-bascule').textContent = v ? '✏️ Modifier' : '👁️ Aperçu';
  if (v) envoyerApercu();
});

// ====================================================================== Modifications, annuler / rétablir, enregistrement automatique
function modifier(fn, cle = '') {
  const maintenant = Date.now();
  if (!cle || cle !== hist.cle || maintenant - hist.t > 2000) { hist.passe.push(JSON.stringify(site)); if (hist.passe.length > 80) hist.passe.shift(); hist.futur = []; }
  hist.cle = cle; hist.t = maintenant;
  fn(site);
  planifier(); envoyerApercu(); majBoutonsHist();
}
function majBoutonsHist() { $('#b-annuler').disabled = !hist.passe.length; $('#b-retablir').disabled = !hist.futur.length; }
function annuler() { if (!hist.passe.length) return; hist.futur.push(JSON.stringify(site)); site = JSON.parse(hist.passe.pop()); hist.cle = ''; apresHist(); }
function retablir() { if (!hist.futur.length) return; hist.passe.push(JSON.stringify(site)); site = JSON.parse(hist.futur.pop()); hist.cle = ''; apresHist(); }
function apresHist() { if (vue !== 'liste' && vue !== 'ajout' && !site.sections.some(s => s.id === vue)) vue = 'liste'; planifier(); rendrePanneau(); envoyerApercu(); majBoutonsHist(); }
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
  if (!(await confirmer('Mettre cette version en ligne ? Tout le monde la verra.', { ok: 'Publier' }))) return;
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
function pPages() {
  if (vue === 'ajout') return pAjout();
  const s = site.sections.find(x => x.id === vue);
  if (s) return pSection(s);
  return `<h3>Les sections de votre page</h3><p class="aide">Cliquez pour modifier, glissez pour changer l'ordre. Astuce : cliquez directement sur un bloc dans l'aperçu.</p>
    <div class="sections">${site.sections.map((x, i) => `<div class="sec-l ${x.visible === false ? 'cachee' : ''} ${x.id === choisie ? 'choisie' : ''}" draggable="true" data-sec="${esc(x.id)}">
        <span class="poignee" aria-hidden="true">⋮⋮</span><span class="ic">${TYPES[x.type]?.icone || '▫️'}</span>
        <span class="nm"><b>${esc(x.titre || x.texte || TYPES[x.type]?.nom || x.type)}</b><small>${esc(TYPES[x.type]?.nom || '')}${x.menu ? ' · dans le menu' : ''}</small></span>
        <button class="mini" data-monter="${i}" title="Monter" ${i === 0 ? 'disabled' : ''}>↑</button><button class="mini" data-descendre="${i}" title="Descendre" ${i === site.sections.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="mini" data-voir="${esc(x.id)}" title="${x.visible === false ? 'Afficher' : 'Masquer'}">${x.visible === false ? '🙈' : '👁️'}</button></div>`).join('')}</div>
    <button class="btn primary ajout" data-ajouter>＋ Ajouter une section</button>`;
}
function pAjout() {
  return `<button class="retour" data-retour>← Retour</button><h3>Ajouter une section</h3>
    <div class="types">${Object.entries(TYPES).map(([k, t]) => `<button class="type-c" data-type="${k}"><span class="i">${t.icone}</span><b>${esc(t.nom)}</b><small>${esc(t.desc)}</small></button>`).join('')}</div>`;
}
const FONDS = { clair: 'Clair', surface: 'Doux', sombre: 'Sombre', accent: 'Couleur' };
function pSection(s) {
  const t = TYPES[s.type] || { nom: s.type, icone: '' };
  const txt = (k, lib, ph = '') => `<label>${lib}<input data-k="${k}" value="${esc(s[k] ?? '')}" placeholder="${esc(ph)}"></label>`;
  const zone = (k, lib, aide = '') => `<label>${lib}<textarea data-k="${k}">${esc(s[k] ?? '')}</textarea></label>${aide ? `<p class="aide">${aide}</p>` : ''}`;
  const lien = (k, lib) => `<label>${lib}<input data-k="${k}" value="${esc(s[k] ?? '')}" list="ancres" placeholder="#reservation ou https://…"></label>
    <datalist id="ancres">${site.sections.map(x => `<option value="#${esc(x.id)}">${esc(x.titre || TYPES[x.type]?.nom)}</option>`).join('')}${CONFIG.fideliteSite ? `<option value="${esc(CONFIG.fideliteSite)}">Les Fidèles</option>` : ''}</datalist>`;
  const champs = {
    accueil: () => txt('titre', 'Grand titre') + txt('sous_titre', 'Phrase sous le titre') + champImage('image', s.image, 'Photo de fond')
      + `<label>Assombrir la photo (lisibilité du texte)<input type="range" min="0" max="85" step="5" data-k="voile" value="${Number(s.voile ?? 45)}"></label>`
      + txt('bouton_texte', 'Texte du bouton', 'Réserver une table') + lien('bouton_lien', 'Le bouton mène à')
      + `<label>Hauteur</label>${choixBoutons('hauteur', s.hauteur || 'plein', { plein: 'Plein écran', moyen: 'Moyenne' })}`,
    texte: () => txt('titre', 'Titre') + zone('texte', 'Texte', 'Une ligne vide = nouveau paragraphe. **mot** = en gras.') + champImage('image', s.image)
      + `<label>Place de la photo</label>${choixBoutons('image_cote', s.image_cote || 'droite', { gauche: 'À gauche', droite: 'À droite' })}`
      + txt('bouton_texte', 'Bouton (facultatif)') + lien('bouton_lien', 'Le bouton mène à'),
    carte: () => txt('titre', 'Titre') + zone('intro', 'Phrase d\'introduction')
      + `<label>Affichage</label>${choixBoutons('mode', s.mode || 'complete', { complete: 'Carte complète', extrait: 'Un extrait' })}`
      + `<div class="encart">${carte ? '✓ La carte vient de l\'appli <b>La Carte</b> : elle se met à jour toute seule.' + (carteLien ? '' : ' <br>⚠️ Elle n\'est pas encore publiée dans La Carte : les visiteurs ne la verront qu\'après.') : 'La carte viendra de l\'appli <b>La Carte</b> dès qu\'elle y sera créée et publiée.'}</div>`,
    galerie: () => txt('titre', 'Titre') + `<label>Colonnes</label>${choixBoutons('colonnes', String(s.colonnes || 3), { 2: '2', 3: '3', 4: '4' })}`
      + `<label>Photos</label><div class="liste-e">${(s.images || []).map((im, i) => `<div class="item-e"><div class="rangee"><div class="champ-img" style="margin:0;flex:1"><div class="vignette" style="background-image:url('${esc(imageSure(im.url))}')"></div>
          <input data-liste="images" data-i="${i}" data-c="legende" value="${esc(im.legende || '')}" placeholder="Légende (facultatif)"></div>
          <button class="mini" data-liste-monter="images" data-i="${i}" title="Monter">↑</button><button class="mini" data-liste-suppr="images" data-i="${i}" title="Retirer">🗑️</button></div></div>`).join('')}</div>
        <button type="button" class="btn petit" data-ajout-photos>＋ Ajouter des photos</button>`,
    horaires: () => txt('titre', 'Titre') + `<label>Lignes</label><div class="liste-e">${(s.lignes || []).map((l, i) => `<div class="item-e"><div class="rangee">
        <input data-liste="lignes" data-i="${i}" data-c="jour" value="${esc(l.jour || '')}" placeholder="Mardi – Samedi"><input data-liste="lignes" data-i="${i}" data-c="heures" value="${esc(l.heures || '')}" placeholder="12h – 14h30">
        <button class="mini" data-liste-suppr="lignes" data-i="${i}">🗑️</button></div></div>`).join('')}</div>
        <button type="button" class="btn petit" data-liste-ajout="lignes">＋ Ajouter une ligne</button><br><br>` + zone('note', 'Remarque (facultatif)'),
    reservation: () => txt('titre', 'Titre') + zone('texte', 'Texte') + `<div class="encart">Créneaux, jours de fermeture, taille des groupes : onglet <b>📅 Réserv.</b> Les demandes arrivent dans la caisse (Réservations), à confirmer.</div>`,
    evenements: () => txt('titre', 'Titre') + `<div class="liste-e">${(s.items || []).map((it, i) => `<div class="item-e">
        <label>Date<input data-liste="items" data-i="${i}" data-c="date" value="${esc(it.date || '')}" placeholder="Vendredi 14 février"></label>
        <label>Titre<input data-liste="items" data-i="${i}" data-c="titre" value="${esc(it.titre || '')}"></label>
        <label>Texte<textarea data-liste="items" data-i="${i}" data-c="texte">${esc(it.texte || '')}</textarea></label>
        <div class="champ-img"><div class="vignette" style="${imageSure(it.image) ? `background-image:url('${esc(imageSure(it.image))}')` : ''}"></div><button type="button" class="btn petit" data-image-item="items" data-i="${i}">Photo</button>
          <span style="flex:1"></span><button class="mini" data-liste-suppr="items" data-i="${i}" title="Supprimer">🗑️</button></div></div>`).join('')}</div>
        <button type="button" class="btn petit" data-liste-ajout="items">＋ Ajouter un événement</button>`,
    fideles: () => txt('titre', 'Titre') + zone('texte', 'Texte') + txt('bouton_texte', 'Texte du bouton', 'Créer ma carte') + `<p class="aide">Le bouton ouvre le site des Fidèles.</p>`,
    citation: () => zone('texte', 'Citation') + txt('auteur', 'Signature', 'Le chef'),
    bandeau: () => txt('texte', 'Phrase') + txt('bouton_texte', 'Texte du bouton') + lien('bouton_lien', 'Le bouton mène à'),
    contact: () => txt('titre', 'Titre') + zone('texte', 'Texte (accès, métro, parking…)') + `<p class="aide">Adresse, téléphone et e-mail : onglet 🏷️ Infos.</p>`,
    boutique: () => txt('titre', 'Titre') + zone('texte', 'Texte') + `<div class="encart">Produits, cases « Vins » et « Traiteur », retraits : onglet <b>🛍️ Boutique</b>.</div>`,
  };
  return `<button class="retour" data-retour>← Toutes les sections</button>
    <div class="editeur-t"><span style="font-size:1.4rem">${t.icone}</span><h3>${esc(t.nom)}</h3>
      <button class="mini btn petit" data-dupliquer="${esc(s.id)}" title="Dupliquer">⧉</button><button class="mini btn petit danger" data-supprimer="${esc(s.id)}" title="Supprimer">🗑️</button></div>
    <div data-edite="${esc(s.id)}">${(champs[s.type] || (() => ''))()}
      ${s.type !== 'accueil' ? `<h3>Apparence</h3><label>Fond de la section</label>${choixBoutons('fond', s.fond || 'clair', FONDS)}` : ''}
      ${s.type !== 'accueil' ? `<label class="case"><input type="checkbox" data-k="menu" ${s.menu ? 'checked' : ''}> Afficher dans le menu du haut</label>
        ${s.menu ? `<label>Nom dans le menu<input data-k="menu_nom" value="${esc(s.menu_nom || '')}" placeholder="${esc(s.titre || t.nom)}"></label>` : ''}` : ''}
      <label class="case"><input type="checkbox" data-k="visible" ${s.visible !== false ? 'checked' : ''}> Section visible</label></div>`;
}

// ------------------------------------------------------------------ Style
function pStyle() {
  const t = site.theme || {};
  const m = MODELES[t.modele] || MODELES.bistrot;
  const c = k => t[k] || m[k];
  return `<h3>Modèle</h3><p class="aide">Un clic change couleurs et polices d'un coup ; vous pouvez ensuite tout ajuster.</p>
    <div class="modeles">${Object.entries(MODELES).map(([k, x]) => `<button class="modele ${t.modele === k ? 'actif' : ''}" data-modele="${k}">
      <div class="ap" style="background:${x.fond};color:${x.texte};font-family:${POLICES[x.police_titres].css}">Aa</div><div class="bande" style="background:${x.accent}"></div><small>${esc(x.nom)}</small></button>`).join('')}</div>
    <h3>Couleurs</h3><div class="couleurs" data-theme>
      ${[['fond', 'Fond'], ['texte', 'Texte'], ['accent', 'Couleur forte'], ['sombre', 'Fond sombre'], ['surface', 'Fond doux']].map(([k, l]) => `<label><input type="color" data-t="${k}" value="${esc(c(k))}"> ${l}</label>`).join('')}</div>
    <h3>Polices</h3><div data-theme>
      <label>Titres${sel('police_titres', c('police_titres'), Object.fromEntries(Object.keys(POLICES).map(k => [k, k])))}</label>
      <label>Texte${sel('police_texte', c('police_texte'), Object.fromEntries(Object.keys(POLICES).map(k => [k, k])))}</label></div>
    <h3>Forme</h3><label>Boutons</label>${choixBoutons('t:boutons', c('boutons'), { carre: 'Carrés', arrondi: 'Arrondis', pilule: 'Pilule' })}
    <label>Largeur du contenu</label>${choixBoutons('t:largeur', t.largeur || 'normale', { etroite: 'Étroite', normale: 'Normale', large: 'Large' })}
    <label>Menu du haut</label>${choixBoutons('t:entete', t.entete || 'transparent', { transparent: 'Sur la photo', plein: 'Bande de couleur' })}
    <div data-theme><label class="case"><input type="checkbox" data-t="animations" ${t.animations !== false ? 'checked' : ''}> Apparition douce des sections</label></div>`;
}

// ------------------------------------------------------------------ Infos
function pInfos() {
  const id = site.identite || {};
  const txt = (k, lib, ph = '', type = 'text') => `<label>${lib}<input type="${type}" data-id="${k}" value="${esc(id[k] ?? '')}" placeholder="${esc(ph)}"></label>`;
  const adresse = new URL('index.html', location.href).href + (moi.lien !== (CONFIG.siteLien || 'lespetitspotins') ? '?s=' + moi.lien : '');
  return `<h3>Votre établissement</h3>` + txt('nom', 'Nom') + txt('slogan', 'Slogan (onglet du navigateur)') + champImage('id:logo', id.logo, 'Logo')
    + txt('adresse', 'Adresse') + txt('telephone', 'Téléphone', '', 'tel') + txt('email', 'E-mail', '', 'email')
    + `<h3>Réseaux sociaux</h3>` + txt('instagram', 'Instagram', 'https://instagram.com/…') + txt('facebook', 'Facebook', 'https://facebook.com/…') + txt('tiktok', 'TikTok', 'https://tiktok.com/@…')
    + `<h3>Référencement Google</h3><label>Description (≈ 150 caractères)<textarea data-id="description" maxlength="300">${esc(id.description || '')}</textarea></label>
    <p class="aide">C'est le petit texte affiché sous le nom du site dans les résultats Google.</p>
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
async function reduire(fichier) {
  const img = await createImageBitmap(fichier);
  const k = Math.min(1, 1800 / Math.max(img.width, img.height));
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
      <div class="phototheque" style="max-height:50vh;overflow:auto"></div>
      <div class="actions"><button class="btn" data-fermer>Fermer</button>${plusieurs ? '<button class="btn primary" data-ok>Ajouter</button>' : ''}</div>`, { large: true, onClose: () => resoudre(plusieurs ? [...choix] : null) });
    const grille = m.querySelector('.phototheque');
    const dessiner = () => {
      grille.innerHTML = photos.map(p => `<figure data-url="${esc(p.url)}" style="${choix.has(p.url) ? 'outline:3px solid var(--f-or)' : ''}"><img src="${esc(p.url)}" alt="" loading="lazy"></figure>`).join('') || '<p class="aide">Envoyez une première photo.</p>';
    };
    dessiner();
    grille.addEventListener('click', e => {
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
    return;
  }
  if (el.dataset.liste && s) {
    modifier(() => { s[el.dataset.liste][Number(el.dataset.i)][el.dataset.c] = el.value; }, s.id + el.dataset.liste + el.dataset.i + el.dataset.c);
    return;
  }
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
  if (d.type) {
    const base = contenuParDefaut().sections.find(x => x.type === d.type);
    const n = { ...(base ? clone(base) : { type: d.type, titre: TYPES[d.type].nom }), id: nouvelId(), visible: true };
    if (d.type === 'evenements') Object.assign(n, { titre: 'Événements', fond: 'clair', items: [{ date: '', titre: 'Soirée vins nature', texte: 'Décrivez l\'événement.' }] });
    if (d.type === 'citation') Object.assign(n, { texte: 'Ici, on cuisine comme à la maison, mais en mieux.', auteur: 'Le chef', fond: 'accent' });
    if (d.type === 'bandeau') Object.assign(n, { texte: 'Envie d\'une table ce soir ?', bouton_texte: 'Réserver', bouton_lien: '#' + (site.sections.find(x => x.type === 'reservation')?.id || ''), fond: 'accent' });
    if (d.type === 'boutique') Object.assign(n, { titre: 'La boutique', texte: 'Commandez en ligne, retirez au bistrot.', fond: 'surface', menu: true, menu_nom: 'Boutique' });
    modifier(x => { x.sections.push(n); });
    vue = n.id; choisie = n.id; rendrePanneau(); return envoyerApercu(n.id);
  }
  if (d.sec && !e.target.closest('button')) { vue = d.sec; choisie = d.sec; rendrePanneau(); return envoyerApercu(d.sec); }
  if (d.monter || d.descendre) {
    const i = Number(d.monter ?? d.descendre), j = d.monter != null ? i - 1 : i + 1;
    modifier(x => { [x.sections[i], x.sections[j]] = [x.sections[j], x.sections[i]]; }); return rendrePanneau();
  }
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
    else if (s) modifier(() => { s[nom] = nom === 'colonnes' ? Number(d.v) : d.v; });
    ch.querySelectorAll('button').forEach(x => x.classList.toggle('actif', x === b)); return;
  }
  if (d.modele) {
    const m = MODELES[d.modele];
    modifier(x => { Object.assign(x.theme, { modele: d.modele, fond: m.fond, texte: m.texte, accent: m.accent, sombre: m.sombre, surface: m.surface, police_titres: m.police_titres, police_texte: m.police_texte, boutons: m.boutons }); });
    return rendrePanneau();
  }
  if (d.image) {
    const u = await choisirPhoto(); if (!u) return;
    if (d.image.startsWith('id:')) modifier(x => { x.identite[d.image.slice(3)] = u; }); else if (s) modifier(() => { s[d.image] = u; });
    return rendrePanneau();
  }
  if (d.sansImage) { if (d.sansImage.startsWith('id:')) modifier(x => { x.identite[d.sansImage.slice(3)] = ''; }); else if (s) modifier(() => { s[d.sansImage] = ''; }); return rendrePanneau(); }
  if (d.ajoutPhotos != null && s) {
    const urls = await choisirPhoto({ plusieurs: true }); if (!urls?.length) return;
    modifier(() => { s.images = [...(s.images || []), ...urls.map(url => ({ url, legende: '' }))]; }); return rendrePanneau();
  }
  if (d.imageItem && s) { const u = await choisirPhoto(); if (!u) return; modifier(() => { s[d.imageItem][Number(d.i)].image = u; }); return rendrePanneau(); }
  if (d.listeAjout && s) { modifier(() => { s[d.listeAjout] = [...(s[d.listeAjout] || []), d.listeAjout === 'lignes' ? { jour: '', heures: '' } : { date: '', titre: '', texte: '' }]; }); return rendrePanneau(); }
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
