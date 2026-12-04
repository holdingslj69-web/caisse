// Écran de caisse : iPad maître et téléphones de prise de commande.
// L'appareil est autorisé une fois par le gérant ; chaque serveur s'identifie avec son code (le même que la pointeuse).
import { CONFIG } from './config.js';
import { rpc, eur, nb2, arrondi, heure, dateHeure, esc, html, brut, toast, modale, confirmer, demander, MODES, enregistrerSW } from './outils.js';
import { imprimer, ouvrirTiroir, docTicket, docBon, docAnnulation, docRapport, versHtml } from './impression.js';

const app = document.getElementById('app');
const S = {
  jeton: localStorage.getItem('caisse-jeton'),
  op: localStorage.getItem('caisse-op'),
  moi: JSON.parse(localStorage.getItem('caisse-moi') || 'null'),
  init: null,          // carte, tables, équipe, paramètres
  commandes: [],       // commandes ouvertes
  cmd: null,           // commande affichée
  attente: [],         // articles tapés pas encore enregistrés
  categorie: null,
  ongletTel: 'carte',  // sur téléphone : carte ou note
  salle: null,
  vue: 'chargement',
};
const estTel = () => window.matchMedia('(max-width: 760px)').matches;
const params = () => S.init?.parametres || {};
const imprimantes = () => params().imprimantes || {};

// ------------------------------------------------------------------ Appels serveur avec gestion de session
async function appel(nom, args = {}) {
  try {
    return await rpc(nom, { p_token: S.jeton, p_op: S.op, ...args });
  } catch (e) {
    if (e.code === 'session') { verrouiller(false); toast(e.message, 'err'); }
    if (e.code === 'appareil') { oublierAppareil(); }
    throw e;
  }
}

function oublierAppareil() {
  localStorage.removeItem('caisse-jeton'); localStorage.removeItem('caisse-op'); localStorage.removeItem('caisse-moi');
  S.jeton = S.op = S.moi = null; S.vue = 'appairage'; rendre();
}

// ------------------------------------------------------------------ Démarrage
async function demarrer() {
  enregistrerSW();
  if (!S.jeton) { S.vue = 'appairage'; return rendre(); }
  try {
    S.init = await rpc('caisse_init', { p_token: S.jeton });
  } catch (e) {
    S.vue = 'erreur'; S.erreur = e.message; return rendre();
  }
  if (!S.init) return oublierAppareil();
  S.categorie = S.init.categories[0]?.id || null;
  S.salle = [...new Set(S.init.tables.map(t => t.salle))][0] || null;
  if (S.op) { S.vue = 'salle'; await rafraichir(); } else { S.vue = 'equipe'; rendre(); }
}

async function rafraichir() {
  try {
    const e = await appel('caisse_etat');
    S.commandes = e.commandes;
    if (S.cmd) S.cmd = S.commandes.find(c => c.id === S.cmd.id) || null;
    if (S.vue === 'commande' && !S.cmd) S.vue = 'salle';
  } catch (e) { if (!e.code) toast(e.message, 'err'); }
  rendre();
}

// ------------------------------------------------------------------ Rendu
function rendre() {
  const vues = { chargement: vueChargement, appairage: vueAppairage, erreur: vueErreur, equipe: vueEquipe, salle: vueSalle, commande: vueCommande };
  app.innerHTML = (vues[S.vue] || vueChargement)();
  app.dataset.vue = S.vue;
}

const vueChargement = () => '<div class="centre"><div class="spinner"></div></div>';
const vueErreur = () => html`<div class="centre carte-msg"><h2>Caisse indisponible</h2><p>${S.erreur}</p><button class="btn primary" data-a="recharger">Réessayer</button></div>`;

function vueAppairage() {
  return html`<div class="centre"><form class="carte-msg" id="f-appairage">
    <div class="logo">C</div><h2>Autoriser cet appareil</h2>
    <p class="muted">Dans l'espace gérant de la caisse (onglet Réglages › Appareils), crée un code d'appairage puis tape-le ici.</p>
    <input name="code" placeholder="Code à 8 caractères" autocapitalize="characters" autocomplete="off" maxlength="12" required class="code-input">
    <button class="btn primary grand">Autoriser</button>
    <p class="erreur" id="err-appairage"></p>
    <a class="btn ghost" href="./">Espace gérant</a>
  </form></div>`;
}

function topbar(titre = '') {
  const resp = S.moi?.responsable;
  return html`<header class="topbar">
    <div class="brand"><span class="logo sm">C</span><div><strong>${params().enseigne || 'Le Bistrot'}</strong><small>${titre || S.init?.appareil || ''}</small></div></div>
    <div class="outils">
      <button class="btn-top" data-a="tickets">🧾<span>Tickets</span></button>
      <button class="btn-top" data-a="tiroir">💶<span>Tiroir</span></button>
      ${brut(resp ? '<button class="btn-top" data-a="rapport-x">📊<span>Rapport X</span></button>' : '')}
      <button class="btn-top moi" data-a="verrouiller">🔒<span>${S.moi?.prenom || ''}</span></button>
    </div>
  </header>`;
}

function vueEquipe() {
  const equipe = S.init.equipe;
  return html`<div class="ecran-equipe">
    <div class="titre-equipe"><span class="logo">C</span><h1>${params().enseigne || 'Le Bistrot'}</h1><p class="muted">Qui prend la caisse ?</p></div>
    <div class="grille-equipe">${equipe.map(e => html`<button class="tuile-perso" data-a="perso" data-id="${e.id}" style="--c:${e.couleur || '#2f6f4f'}">
      <span class="pastille">${(e.prenom[0] || '?').toUpperCase()}</span><span>${e.prenom} ${e.initiale ? e.initiale + '.' : ''}</span>
      ${brut(e.code_defini ? '' : '<small>code à créer</small>')}</button>`)}</div>
    ${brut(equipe.length ? '' : `<p class="carte-msg">Aucun salarié actif. Ajoute ton équipe dans <a href="${CONFIG.scheduleUrl}">Schedule</a>.</p>`)}
  </div>`;
}

function vueSalle() {
  const tables = S.init.tables;
  const salles = [...new Set(tables.map(t => t.salle))];
  const parTable = Object.fromEntries(S.commandes.filter(c => c.table_id).map(c => [c.table_id, c]));
  const comptoir = S.commandes.filter(c => !c.table_id);
  const visibles = tables.filter(t => t.salle === S.salle || salles.length < 2);
  return topbar() + html`<main class="salle">
    <div class="barre-salles">
      ${salles.length > 1 ? salles.map(s => html`<button class="onglet ${s === S.salle ? 'actif' : ''}" data-a="salle" data-s="${s}">${s}</button>`) : ''}
      <span class="espace"></span>
      <button class="btn primary" data-a="comptoir">＋ Vente comptoir</button>
    </div>
    ${brut(tables.length ? '' : '<p class="carte-msg">Aucune table : crée-les dans l\'espace gérant (onglet Tables). Tu peux déjà encaisser en vente comptoir.</p>')}
    <div class="grille-tables">${visibles.map(t => {
      const c = parTable[t.id];
      return html`<button class="table ${c ? 'occupee' : ''}" data-a="table" data-id="${t.id}">
        <strong>${t.nom}</strong>
        ${brut(c ? html`<span class="montant">${eur(c.total)}</span><small>${c.couverts ? c.couverts + ' cvt · ' : ''}${heure(c.ouverte_le)} · ${c.serveur}</small>`
          : html`<small>${t.places} places</small>`)}
      </button>`;
    })}</div>
    ${comptoir.length ? html`<h3 class="sous-titre">Comptoir / à emporter</h3><div class="grille-tables">${comptoir.map(c => html`
      <button class="table occupee comptoir" data-a="ouvrir-cmd" data-id="${c.id}"><strong>${c.libelle || 'Comptoir'}</strong>
      <span class="montant">${eur(c.total)}</span><small>${heure(c.ouverte_le)} · ${c.serveur}</small></button>`)}</div>` : ''}
  </main>`;
}

function totalAffiche() {
  const enAttente = S.attente.reduce((s, a) => s + a.prix * a.quantite, 0);
  return arrondi((S.cmd?.total || 0) + enAttente);
}

function vueCommande() {
  const c = S.cmd;
  const arts = S.init.articles.filter(a => a.categorie === S.categorie || (!S.categorie && !a.categorie));
  const sansCat = S.init.articles.some(a => !a.categorie);
  const nonEnvoyes = c.lignes.some(l => !l.envoye && l.destination !== 'aucune') || S.attente.some(a => a.destination !== 'aucune');
  const titre = c.table ? `Table ${c.table}` : (c.libelle || 'Comptoir');
  const tel = estTel();
  return topbar(titre) + html`<main class="commande ${tel ? 'tel onglet-' + S.ongletTel : ''}">
    <section class="carte">
      <div class="cats">${S.init.categories.map(k => html`<button class="cat ${k.id === S.categorie ? 'actif' : ''}" style="--c:${k.couleur}" data-a="cat" data-id="${k.id}">${k.nom}</button>`)}
        ${sansCat ? html`<button class="cat ${!S.categorie ? 'actif' : ''}" data-a="cat" data-id="">Divers</button>` : ''}</div>
      <div class="grille-articles">${arts.map(a => html`<button class="article" style="--c:${a.couleur || S.init.categories.find(k => k.id === a.categorie)?.couleur || '#2f6f4f'}" data-a="art" data-id="${a.id}">
        <span>${a.nom}</span><small>${nb2(a.prix)} €</small></button>`)}
        ${brut(arts.length ? '' : '<p class="muted">Aucun article dans cette catégorie.</p>')}</div>
    </section>
    <section class="note">
      <div class="note-tete">
        <button class="btn" data-a="retour">‹ Salle</button>
        <button class="note-titre" data-a="infos-cmd"><strong>${titre}</strong><small>${c.couverts ? c.couverts + ' couvert' + (c.couverts > 1 ? 's' : '') : 'couverts ?'} · ${c.serveur}</small></button>
      </div>
      <div class="lignes">${c.lignes.length || S.attente.length ? '' : brut('<p class="muted vide">Touche un article pour l\'ajouter.</p>')}
        ${c.lignes.map(l => html`<button class="ligne ${l.envoye ? 'envoyee' : ''}" data-a="ligne" data-id="${l.id}">
          <span class="q">${l.quantite}</span><span class="lib">${l.libelle}${brut(l.note ? `<small>› ${esc(l.note)}</small>` : '')}${brut(Number(l.remise) === 100 ? '<small class="offert">Offert</small>' : Number(l.remise) ? `<small class="offert">Remise ${nb2(l.remise).replace(',00', '')} %</small>` : '')}</span>
          <span class="m">${nb2(l.montant)}</span>${brut(l.envoye ? '<i title="Envoyé">✓</i>' : '<i></i>')}</button>`)}
        ${S.attente.map((a, i) => html`<button class="ligne attente" data-a="attente" data-i="${i}"><span class="q">${a.quantite}</span><span class="lib">${a.nom}</span><span class="m">${nb2(a.prix * a.quantite)}</span><i>…</i></button>`)}
      </div>
      <div class="note-pied">
        <div class="total"><span>Total</span><strong>${eur(totalAffiche())}</strong></div>
        <div class="actions-note">
          <button class="btn grand" data-a="envoyer" ${brut(nonEnvoyes ? '' : 'disabled')}>Envoyer</button>
          <button class="btn primary grand" data-a="encaisser" ${brut(totalAffiche() > 0 || c.lignes.length ? '' : 'disabled')}>Encaisser</button>
        </div>
      </div>
    </section>
    ${tel ? html`<nav class="bascule-tel"><button class="${S.ongletTel === 'carte' ? 'actif' : ''}" data-a="onglet-tel" data-o="carte">Carte</button>
      <button class="${S.ongletTel === 'note' ? 'actif' : ''}" data-a="onglet-tel" data-o="note">Note · ${eur(totalAffiche())}</button></nav>` : ''}
  </main>`;
}

// ------------------------------------------------------------------ Code PIN
function pavePin(employe) {
  let code = '';
  const m = modale(html`<div class="pin">
    <h2>${employe.prenom}</h2><p class="muted">Ton code (le même que la pointeuse)</p>
    <div class="points">${[0, 1, 2, 3].map(() => brut('<i></i>'))}</div>
    <p class="erreur" id="pin-err"></p>
    <div class="pave">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => html`<button data-n="${n}">${n}</button>`)}<button data-fermer>✕</button><button data-n="0">0</button><button data-eff>⌫</button></div>
  </div>`);
  const maj = () => m.querySelectorAll('.points i').forEach((p, i) => p.classList.toggle('plein', i < code.length));
  const valider = async () => {
    m.classList.add('occupe');
    try {
      const r = await rpc('caisse_identifier', { p_token: S.jeton, p_employee: employe.id, p_pin: code });
      if (!r.ok) { code = ''; maj(); m.querySelector('#pin-err').textContent = r.message; m.classList.add('secoue'); setTimeout(() => m.classList.remove('secoue'), 400); return; }
      S.op = r.op; S.moi = { id: employe.id, prenom: r.prenom, responsable: r.responsable };
      localStorage.setItem('caisse-op', S.op); localStorage.setItem('caisse-moi', JSON.stringify(S.moi));
      m.fermer(); S.vue = 'salle'; await rafraichir();
    } catch (e) { m.querySelector('#pin-err').textContent = e.message; code = ''; maj(); }
    finally { m.classList.remove('occupe'); }
  };
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.n != null && code.length < 4) { code += b.dataset.n; maj(); if (code.length === 4) valider(); }
    if (b.hasAttribute('data-eff')) { code = code.slice(0, -1); maj(); }
  });
}

function verrouiller(prevenir = true) {
  if (prevenir && S.op) rpc('caisse_deconnecter', { p_token: S.jeton, p_op: S.op }).catch(() => {});
  localStorage.removeItem('caisse-op'); localStorage.removeItem('caisse-moi');
  S.op = null; S.moi = null; S.cmd = null; S.attente = []; S.vue = 'equipe';
  document.querySelectorAll('.modale-fond').forEach(x => x.remove());
  rendre();
}

// ------------------------------------------------------------------ Commandes
async function ouvrirTable(t) {
  const existante = S.commandes.find(c => c.table_id === t.id);
  if (existante) return afficherCommande(existante);
  const couverts = await choisirCouverts(t.places, `Table ${t.nom}`);
  if (couverts == null) return;
  try { afficherCommande(await appel('caisse_commande_ouvrir', { p_table: t.id, p_libelle: '', p_couverts: couverts })); }
  catch (e) { toast(e.message, 'err'); rafraichir(); }
}

function choisirCouverts(defaut = 2, titre = 'Couverts') {
  return new Promise(resolve => {
    const m = modale(html`<h2>${titre}</h2><p class="muted">Combien de couverts ?</p>
      <div class="pave-couverts">${Array.from({ length: 12 }, (_, i) => html`<button class="${i + 1 === defaut ? 'suggere' : ''}" data-n="${i + 1}">${i + 1}</button>`)}</div>
      <div class="actions"><button class="btn" data-n="0">Sans couverts</button><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) { resolve(Number(b.dataset.n)); m.closest('.modale-fond').remove(); } });
  });
}

async function venteComptoir() {
  try { afficherCommande(await appel('caisse_commande_ouvrir', { p_table: null, p_libelle: 'Comptoir', p_couverts: 0 })); }
  catch (e) { toast(e.message, 'err'); }
}

function afficherCommande(c) {
  S.cmd = c; S.attente = []; S.vue = 'commande'; S.ongletTel = 'carte';
  if (!S.commandes.some(x => x.id === c.id)) S.commandes.push(c);
  rendre();
}

// Articles tapés : regroupés puis enregistrés d'un coup
let minuteurAttente;
function ajouterArticle(id) {
  const a = S.init.articles.find(x => x.id === id);
  if (!a) return;
  const deja = S.attente.find(x => x.article === id && !x.note);
  if (deja) deja.quantite++; else S.attente.push({ article: id, nom: a.nom, prix: Number(a.prix), destination: a.destination, quantite: 1, note: '' });
  if (navigator.vibrate) navigator.vibrate(10);
  rendre();
  clearTimeout(minuteurAttente);
  minuteurAttente = setTimeout(vider, 900);
}

let enCours = Promise.resolve();
function vider() {
  clearTimeout(minuteurAttente);
  enCours = enCours.then(async () => {
    if (!S.attente.length || !S.cmd) return;
    const lot = S.attente; S.attente = [];
    try {
      S.cmd = await appel('caisse_ajouter', { p_commande: S.cmd.id, p_lignes: lot.map(a => ({ article: a.article, quantite: a.quantite, note: a.note })) });
      const i = S.commandes.findIndex(c => c.id === S.cmd.id); if (i >= 0) S.commandes[i] = S.cmd;
    } catch (e) {
      S.attente = [...lot, ...S.attente]; toast(e.message, 'err');
      throw e;
    } finally { if (S.vue === 'commande') rendre(); }
  });
  return enCours.catch(() => { enCours = Promise.resolve(); throw new Error('non enregistré'); });
}

function majCommande(c) {
  S.cmd = c;
  const i = S.commandes.findIndex(x => x.id === c.id); if (i >= 0) S.commandes[i] = c;
  rendre();
}

function editerAttente(i) {
  const a = S.attente[i];
  const m = modale(html`<h2>${a.nom}</h2>
    <div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${a.quantite}</strong><button class="rond" data-q="1">+</button></div>
    <label>Note pour la cuisine / le bar<input id="note" maxlength="60" value="${a.note}" placeholder="ex. saignant, sans oignons"></label>
    <div class="actions"><button class="btn danger" data-suppr>Retirer</button><button class="btn primary" data-ok>OK</button></div>`);
  clearTimeout(minuteurAttente);
  let q = a.quantite;
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { q = Math.max(1, q + Number(b.dataset.q)); m.querySelector('#q').textContent = q; }
    if (b.hasAttribute('data-suppr')) { S.attente.splice(i, 1); m.fermer(); rendre(); }
    if (b.hasAttribute('data-ok')) { a.quantite = q; a.note = m.querySelector('#note').value.trim(); m.fermer(); rendre(); minuteurAttente = setTimeout(vider, 400); }
  });
}

function editerLigne(id) {
  const l = S.cmd.lignes.find(x => x.id === id); if (!l) return;
  let q = l.quantite, remise = Number(l.remise);
  const m = modale(html`<h2>${l.libelle}</h2><p class="muted">${nb2(l.prix)} € l'unité${l.envoye ? ' · déjà envoyé' : ''}</p>
    ${l.envoye ? '' : html`<div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${q}</strong><button class="rond" data-q="1">+</button></div>`}
    <div class="choix-remise">${[0, 10, 20, 50, 100].map(r => html`<button class="puce ${r === remise ? 'actif' : ''}" data-r="${r}">${r === 0 ? 'Prix normal' : r === 100 ? 'Offert' : '−' + r + ' %'}</button>`)}</div>
    <label>Note${l.envoye ? ' (déjà partie en cuisine)' : ''}<input id="note" maxlength="60" value="${l.note}"></label>
    <div class="actions"><button class="btn danger" data-annuler>${l.envoye ? 'Annuler (envoyé)' : 'Supprimer'}</button><button class="btn primary" data-ok>Valider</button></div>`);
  m.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { q = Math.max(1, q + Number(b.dataset.q)); m.querySelector('#q').textContent = q; }
    if (b.dataset.r != null) { remise = Number(b.dataset.r); m.querySelectorAll('[data-r]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.hasAttribute('data-ok')) {
      try { majCommande(await appel('caisse_ligne_maj', { p_ligne: l.id, p_quantite: q, p_remise: remise, p_note: m.querySelector('#note').value.trim() })); m.fermer(); }
      catch (err) { toast(err.message, 'err'); }
    }
    if (b.hasAttribute('data-annuler')) { m.fermer(); annulerLigne(l); }
  });
}

async function annulerLigne(l) {
  let qte = l.quantite;
  if (l.quantite > 1) {
    const r = await demander(`Combien de « ${l.libelle} » retirer ? (sur ${l.quantite})`, { valeur: String(l.quantite), ok: 'Continuer' });
    if (r == null) return;
    qte = Math.max(1, Math.min(l.quantite, parseInt(r, 10) || l.quantite));
  }
  let motif = '';
  if (l.envoye) {
    motif = await demander('Motif de l\'annulation (gardé dans le journal)', { placeholder: 'ex. erreur de saisie, client parti…', obligatoire: true, ok: 'Annuler l\'article' });
    if (motif == null) return;
  }
  try {
    const r = await appel('caisse_ligne_annuler', { p_ligne: l.id, p_quantite: qte, p_motif: motif });
    majCommande(r.commande);
    if (r.annulation_envoyee && r.bon.destination !== 'aucune') {
      const res = await imprimer(r.bon.destination, docAnnulation(r.bon.destination, { ...r.bon, table: S.cmd.table || S.cmd.libelle, serveur: S.moi.prenom }), imprimantes());
      if (!res.ok && !res.absente) toast(res.message, 'err');
    }
  } catch (e) { toast(e.message, 'err'); }
}

async function infosCommande() {
  const c = S.cmd;
  const libres = S.init.tables.filter(t => t.id === c.table_id || !S.commandes.some(x => x.table_id === t.id));
  const m = modale(html`<h2>Commande</h2>
    <label>Table<select id="table"><option value="">Comptoir / à emporter</option>${libres.map(t => html`<option value="${t.id}" ${brut(t.id === c.table_id ? 'selected' : '')}>${t.salle} · ${t.nom}</option>`)}</select></label>
    <label>Nom (comptoir)<input id="lib" maxlength="30" value="${c.libelle}" placeholder="ex. Marc, à emporter"></label>
    <label>Couverts<input id="cv" type="number" min="0" max="99" inputmode="numeric" value="${c.couverts}"></label>
    <div class="actions">${c.lignes.length ? '' : brut('<button class="btn danger" data-abandon>Supprimer la commande</button>')}<button class="btn" data-fermer>Fermer</button><button class="btn primary" data-ok>Enregistrer</button></div>`);
  m.querySelector('[data-ok]').onclick = async () => {
    try {
      majCommande(await appel('caisse_commande_maj', { p_commande: c.id, p_table: m.querySelector('#table').value || null,
        p_libelle: m.querySelector('#lib').value, p_couverts: Number(m.querySelector('#cv').value) || 0 }));
      m.fermer();
    } catch (e) { toast(e.message, 'err'); }
  };
  m.querySelector('[data-abandon]')?.addEventListener('click', async () => {
    try { await vider(); await appel('caisse_commande_abandonner', { p_commande: c.id }); m.fermer(); S.cmd = null; S.vue = 'salle'; rafraichir(); }
    catch (e) { toast(e.message, 'err'); }
  });
}

// ------------------------------------------------------------------ Envoi cuisine / bar
async function envoyer({ retourSalle = true } = {}) {
  try { await vider(); } catch { return; }
  try {
    const r = await appel('caisse_envoyer', { p_commande: S.cmd.id });
    majCommande(r.commande);
    const erreurs = [];
    for (const [dest, lignes] of Object.entries(r.bons)) {
      const res = await imprimer(dest, docBon(dest, { ...r, lignes }), imprimantes());
      if (!res.ok && !res.absente) erreurs.push({ dest, doc: docBon(dest, { ...r, lignes }), message: res.message });
    }
    if (erreurs.length) return problemeImpression(erreurs);
    toast(Object.keys(r.bons).length ? 'Envoyé ✓' : 'Rien de nouveau à envoyer');
    if (retourSalle && !estTel()) { S.cmd = null; S.vue = 'salle'; rafraichir(); }
  } catch (e) { toast(e.message, 'err'); }
}

function problemeImpression(erreurs) {
  const m = modale(html`<h2>Impression impossible</h2>${erreurs.map(x => html`<p class="erreur">${x.message}</p>`)}
    <p class="muted">La commande est bien enregistrée. Préviens la cuisine / le bar ou réessaie.</p>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-retry>Réessayer</button></div>`);
  m.querySelector('[data-retry]').onclick = async () => {
    const reste = [];
    for (const x of erreurs) { const r = await imprimer(x.dest, x.doc, imprimantes()); if (!r.ok) reste.push({ ...x, message: r.message }); }
    m.fermer(); if (reste.length) problemeImpression(reste); else toast('Imprimé ✓');
  };
}

// ------------------------------------------------------------------ Encaissement
async function encaisser() {
  try { await vider(); } catch { return; }
  const c = S.cmd;
  if (!c.lignes.length) return toast('Rien à encaisser.', 'err');
  const total = Number(c.total);
  let regs = [];
  let saisie = '';
  let mode = 'cb';
  const m = modale('<div id="enc"></div>', { large: true });
  const zone = m.querySelector('#enc');
  const paye = () => arrondi(regs.reduce((s, r) => s + r.montant, 0));
  const reste = () => arrondi(total - paye());
  const dessiner = () => {
    const r = reste();
    zone.innerHTML = html`<div class="encaissement">
      <div class="enc-gauche">
        <h2>${c.table ? 'Table ' + c.table : c.libelle || 'Comptoir'}</h2>
        <div class="enc-total"><span>Total</span><strong>${eur(total)}</strong></div>
        <div class="enc-regs">${regs.map((x, i) => html`<div class="reg"><span>${MODES[x.mode]}</span><strong>${eur(x.montant)}</strong><button class="lien" data-suppr="${i}">retirer</button></div>`)}</div>
        <div class="enc-reste ${r <= 0 ? 'ok' : ''}"><span>${r < 0 ? 'À rendre' : 'Reste à payer'}</span><strong>${eur(Math.abs(r))}</strong></div>
      </div>
      <div class="enc-droite">
        <div class="modes">${Object.entries(MODES).map(([k, v]) => html`<button class="mode ${k === mode ? 'actif' : ''}" data-mode="${k}">${v}</button>`)}</div>
        <div class="saisie">${saisie ? saisie.replace('.', ',') + ' €' : brut(`<span class="muted">${r > 0 ? nb2(r) + ' €' : '—'}</span>`)}</div>
        <div class="pave">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map(k => html`<button data-k="${k}">${k}</button>`)}</div>
        ${mode === 'especes' && r > 0 ? html`<div class="billets">${[5, 10, 20, 50, 100].filter(b => b >= r - 0.001 || b >= 20).map(b => html`<button class="puce" data-billet="${b}">${b} €</button>`)}</div>` : ''}
        <div class="actions">
          <button class="btn" data-fermer>Annuler</button>
          ${r > 0 ? html`<button class="btn primary grand" data-ajout>${saisie ? 'Ajouter ' + saisie.replace('.', ',') + ' €' : 'Payer ' + nb2(r) + ' €'} · ${MODES[mode]}</button>`
            : html`<button class="btn primary grand" data-valider>Valider l'encaissement</button>`}
        </div>
      </div></div>`;
  };
  const ajouter = montant => {
    montant = arrondi(montant);
    if (!(montant > 0)) return;
    if (mode !== 'especes' && montant > reste()) return toast('Seules les espèces peuvent dépasser le montant dû.', 'err');
    const ex = regs.find(x => x.mode === mode); if (ex) ex.montant = arrondi(ex.montant + montant); else regs.push({ mode, montant });
    saisie = ''; dessiner();
  };
  zone.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) { mode = b.dataset.mode; dessiner(); }
    if (b.dataset.k) {
      const k = b.dataset.k;
      if (k === '⌫') saisie = saisie.slice(0, -1);
      else if (k === ',') { if (!saisie.includes('.')) saisie = (saisie || '0') + '.'; }
      else if (!/\.\d\d$/.test(saisie) && saisie.length < 7) saisie += k;
      dessiner();
    }
    if (b.dataset.billet) ajouter(Number(b.dataset.billet));
    if (b.dataset.suppr != null) { regs.splice(Number(b.dataset.suppr), 1); dessiner(); }
    if (b.hasAttribute('data-ajout')) ajouter(saisie ? Number(saisie) : reste());
    if (b.hasAttribute('data-valider')) {
      b.disabled = true;
      try {
        const t = await appel('caisse_encaisser', { p_commande: c.id, p_reglements: regs });
        m.fermer();
        S.commandes = S.commandes.filter(x => x.id !== c.id); S.cmd = null; S.vue = 'salle'; rendre();
        apresEncaissement(t);
        rafraichir();
      } catch (err) { toast(err.message, 'err'); b.disabled = false; }
    }
  });
  dessiner();
}

async function apresEncaissement(t) {
  const especes = t.reglements.some(r => r.mode === 'especes');
  if (especes) ouvrirTiroir(imprimantes()).then(r => { if (!r.ok && imprimantes().ticket) toast(r.message, 'err'); });
  const auto = params().note_auto && Number(t.total_ttc) >= 25;
  if (auto) return imprimerTicket(t);
  const m = modale(html`<h2>Encaissé ✓</h2>
    ${Number(t.rendu) ? html`<p class="rendu">À rendre : <strong>${eur(t.rendu)}</strong></p>` : ''}
    <p class="muted">Ticket n°${t.numero} · ${eur(t.total_ttc)}</p>
    <div class="actions"><button class="btn" data-fermer>Pas de note</button><button class="btn primary" data-imp>Imprimer la note</button></div>`);
  m.querySelector('[data-imp]').onclick = () => { m.fermer(); imprimerTicket(t); };
  if (!Number(t.rendu)) setTimeout(() => m.isConnected && m.fermer(), 8000);
}

async function imprimerTicket(t) {
  const r = await imprimer('ticket', docTicket(t, params()), imprimantes());
  if (!r.ok) toast(r.message, 'err');
  else if (Number(t.rendu)) toast(`À rendre : ${eur(t.rendu)}`);
}

// ------------------------------------------------------------------ Tickets du jour, duplicata, avoir
async function tickets() {
  let liste;
  try { liste = await appel('caisse_tickets_jour'); } catch (e) { return toast(e.message, 'err'); }
  const m = modale(html`<h2>Tickets du jour</h2>
    <div class="liste-tickets">${liste.length ? liste.map(t => html`<button class="ticket-ligne ${t.type}" data-id="${t.id}">
      <span>n°${t.numero}</span><span>${heure(t.date)}</span><span>${t.type === 'avoir' ? 'Avoir' : t.table || 'Comptoir'}</span>
      <span>${t.serveur}</span><strong>${eur(t.total)}</strong>${brut(t.avoir_fait ? '<small>annulé</small>' : '')}</button>`) : brut('<p class="muted">Aucun ticket aujourd\'hui.</p>')}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) { m.fermer(); voirTicket(b.dataset.id); } });
}

async function voirTicket(id) {
  let t;
  try { t = await appel('caisse_ticket', { p_ticket: id, p_duplicata: false }); } catch (e) { return toast(e.message, 'err'); }
  const peutAnnuler = S.moi?.responsable && t.type === 'vente' && !t.avoir_fait;
  const m = modale(html`<div class="apercu">${brut(versHtml(docTicket(t, params())))}</div>
    <div class="actions">${peutAnnuler ? brut('<button class="btn danger" data-avoir>Annuler (avoir)</button>') : ''}
      <button class="btn" data-fermer>Fermer</button><button class="btn primary" data-dup>Imprimer un duplicata</button></div>`, { large: true });
  m.querySelector('[data-dup]').onclick = async () => {
    try { const d = await appel('caisse_ticket', { p_ticket: id, p_duplicata: true }); m.fermer(); imprimerTicket(d); }
    catch (e) { toast(e.message, 'err'); }
  };
  m.querySelector('[data-avoir]')?.addEventListener('click', async () => {
    const motif = await demander(`Annuler le ticket n°${t.numero} (${eur(t.total_ttc)}) : motif ?`, { obligatoire: true, ok: 'Continuer' });
    if (!motif) return;
    const mode = await choisirMode(t.reglements[0]?.mode || 'especes');
    if (!mode) return;
    try {
      const a = await appel('caisse_avoir', { p_ticket: id, p_motif: motif, p_mode: mode });
      m.fermer(); toast(`Avoir n°${a.numero} créé`); imprimerTicket(a);
      if (mode === 'especes') ouvrirTiroir(imprimantes());
    } catch (e) { toast(e.message, 'err'); }
  });
}

function choisirMode(defaut) {
  return new Promise(resolve => {
    const m = modale(html`<h2>Remboursement</h2><div class="modes">${Object.entries(MODES).map(([k, v]) => html`<button class="mode ${k === defaut ? 'actif' : ''}" data-mode="${k}">${v}</button>`)}</div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) { resolve(b.dataset.mode); m.closest('.modale-fond').remove(); } });
  });
}

async function tiroir() {
  const motif = await demander('Ouvrir le tiroir sans vente : motif ? (gardé dans le journal)', { placeholder: 'ex. monnaie, fond de caisse', ok: 'Ouvrir' });
  if (motif == null) return;
  try { await appel('caisse_tiroir', { p_motif: motif }); const r = await ouvrirTiroir(imprimantes()); toast(r.ok ? 'Tiroir ouvert' : r.message, r.ok ? '' : 'err'); }
  catch (e) { toast(e.message, 'err'); }
}

async function rapportX() {
  try {
    const r = await appel('caisse_rapport_x');
    const doc = docRapport(`RAPPORT X (lecture) - journée du ${new Date(r.jour + 'T12:00').toLocaleDateString('fr-FR')}`, r, params());
    const m = modale(html`<div class="apercu">${brut(versHtml(doc))}</div><div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-imp>Imprimer</button></div>`, { large: true });
    m.querySelector('[data-imp]').onclick = async () => { const res = await imprimer('ticket', doc, imprimantes()); if (!res.ok) toast(res.message, 'err'); };
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Événements
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a, id = b.dataset.id;
  if (a === 'recharger') location.reload();
  if (a === 'perso') { const emp = S.init.equipe.find(x => x.id === id); if (emp.code_defini) pavePin(emp); else toast(`${emp.prenom} doit d'abord créer son code dans Schedule (onglet Compte).`, 'err'); }
  if (a === 'verrouiller') { try { await vider(); } catch {} verrouiller(); }
  if (a === 'salle') { S.salle = b.dataset.s; rendre(); }
  if (a === 'table') ouvrirTable(S.init.tables.find(t => t.id === id));
  if (a === 'comptoir') venteComptoir();
  if (a === 'ouvrir-cmd') afficherCommande(S.commandes.find(c => c.id === id));
  if (a === 'cat') { S.categorie = id || null; rendre(); }
  if (a === 'art') ajouterArticle(id);
  if (a === 'attente') editerAttente(Number(b.dataset.i));
  if (a === 'ligne') editerLigne(id);
  if (a === 'retour') { try { await vider(); } catch { return; } S.cmd = null; S.vue = 'salle'; rafraichir(); }
  if (a === 'infos-cmd') infosCommande();
  if (a === 'envoyer') envoyer();
  if (a === 'encaisser') encaisser();
  if (a === 'onglet-tel') { S.ongletTel = b.dataset.o; rendre(); }
  if (a === 'tickets') tickets();
  if (a === 'tiroir') tiroir();
  if (a === 'rapport-x') rapportX();
});

app.addEventListener('submit', async e => {
  if (e.target.id !== 'f-appairage') return;
  e.preventDefault();
  const err = document.getElementById('err-appairage');
  try {
    const r = await rpc('caisse_appairer', { p_code: e.target.code.value });
    if (!r.ok) { err.textContent = r.message; return; }
    localStorage.setItem('caisse-jeton', r.jeton); S.jeton = r.jeton; toast(`Appareil « ${r.nom} » autorisé ✓`);
    demarrer();
  } catch (ex) { err.textContent = ex.message; }
});

// Actualisation régulière (commandes prises sur les autres appareils)
setInterval(() => { if (S.op && S.vue === 'salle' && !document.querySelector('.modale-fond')) rafraichir(); }, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.op && S.vue !== 'commande') rafraichir(); });
window.addEventListener('resize', () => { if (S.vue === 'commande') rendre(); });

// Verrouillage automatique après 5 minutes sans activité (iPad partagé)
let derniereAction = Date.now();
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { derniereAction = Date.now(); }, { passive: true }));
setInterval(() => { if (S.op && !estTel() && Date.now() - derniereAction > 5 * 60000 && !S.attente.length) verrouiller(); }, 30000);

demarrer();
