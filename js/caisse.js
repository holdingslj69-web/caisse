// Écran de caisse (iPad maître et téléphones), sur le modèle de L'Addition :
// plan de salle, prise de commande par suites avec options, envoi et réclame, addition, division et transfert, encaissement.
// L'appareil est autorisé une fois par le gérant ; chaque serveur s'identifie avec son code (le même que la pointeuse).
import { CONFIG } from './config.js';
import { rpc, eur, nb2, arrondi, heure, esc, html, brut, toast, modale, demander, confirmer, MODES, MODES_LIB, enregistrerSW, fonctionAbsente, nouvelleCle, boissonAlcoolisee, questionTvaAlcool } from './outils.js';
import { ALLERGENES, denominationVin, detailsVin } from '../carte/commun.js';
import { ic } from './icones.js';
import { payerAuTerminal } from './paiement.js';
import { menuParLogo, piedDePage } from './applis.js';
import { telechargerDossierControle } from './dossier-controle.js';
import { envoyerLien } from './fidele-lien.js';
import { imprimer, ouvrirTiroir, docTicket, docBon, docAnnulation, docAnnulationSignee, docFermeture, docOuverture, VALEURS_ESPECES, docRapport, docAddition, nomSuite, versHtml } from './impression.js';

const app = document.getElementById('app');
const S = {
  jeton: localStorage.getItem('caisse-jeton'),
  op: localStorage.getItem('caisse-op'),
  moi: JSON.parse(localStorage.getItem('caisse-moi') || 'null'),
  init: null,          // carte, plan, équipe, paramètres
  commandes: [],       // commandes ouvertes
  suivi: {},           // état cuisine de chaque ligne et heure du dernier départ en préparation (caisse_suivi, caisse_v31.sql)
  cmd: null,           // commande affichée
  attente: [],         // articles tapés pas encore enregistrés
  categorie: null,
  suiteForcee: null,   // suite choisie avec « Sélectionner » (sinon : suite par défaut de la catégorie)
  modeSalle: localStorage.getItem('caisse-mode') || (matchMedia('(max-width: 760px)').matches ? 'liste' : 'plan'),   // plan = plan réaliste en grand (par défaut sur tablette) ; liste = tables en liste
  recherche: '',
  rechercheArticle: '',
  rechercheOuverte: false,
  place: 0,            // numéro de place en cours (0 = pour la table), si l'option est activée
  placesEnPlus: 0,
  ongletTel: 'carte',  // sur téléphone : carte ou note
  salle: localStorage.getItem('caisse-salle'),
  vue: 'chargement',
  reglesCmd: {},       // tickets déjà réglés par commande pendant la session (colonne de droite de l'encaissement)
  postes: [{ code: 'cuisine', nom: 'Cuisine' }, { code: 'bar', nom: 'Bar' }],  // postes de production (Cuisine, Bar, Cave…)
  prets: [],           // bons marqués « prêts » sur l'écran cuisine, à servir
  jour: null,          // écran « Aujourd'hui » : caisse ouverte ?, fond, connectés, chiffres (base v12)
  photos: {},          // photos des plats { id article: data URL } (script caisse_photos.sql)
  fiches: {},          // fiches descriptives { id article: fiche } (appli La Carte, script carte_v1.sql) — facultatif
  mob: 'commandes',    // téléphone : onglet de la barre basse (salle, commandes, caisse, plus)
  filtreTel: 'toutes', // téléphone : filtre des tables
  horsLigne: !navigator.onLine,
  version: 0,          // augmente à chaque enregistrement d'articles (évite d'écraser la note avec un état plus ancien)
  formules: [],        // menus et formules (caisse_v28.sql) — facultatif
  hh: null,            // happy hour en cours { nom, fin, articles: [{ id, prix }] }
  pb: null,            // réglages des pourboires
  resas: [],           // réservations du jour
  retraits: null,      // commandes de la boutique du site à préparer (null = boutique pas installée)
};
// Droits du profil connecté (Administrateur, Directeur, Manager, Serveur — réglables dans « Profils »)
const DROITS_RESPONSABLE = ['encaisser', 'transferer', 'remise', 'annuler_envoye', 'autoriser', 'avoir', 'tiroir', 'rapport_x', 'profils'];
const peut = d => (S.moi?.droits || (S.moi?.responsable ? DROITS_RESPONSABLE : ['encaisser', 'transferer', 'remise', 'tiroir'])).includes(d);
const NOMS_PROFILS = { administrateur: 'Administrateur', directeur: 'Directeur', manager: 'Manager', serveur: 'Serveur' };
async function chargerDroits() {
  try { const r = await appel('caisse_moi'); S.moi = { ...S.moi, profil: r.profil, droits: r.droits }; localStorage.setItem('caisse-moi', JSON.stringify(S.moi)); }
  catch { /* base pas encore à jour : droits déduits de « responsable » */ }
}
const estTel = () => window.matchMedia('(max-width: 760px)').matches;
const params = () => S.init?.parametres || {};
const imprimantes = () => params().imprimantes || {};
const SUITES = [0, 1, 2, 3, 4];
const avecPlaces = () => !!params().numeros_places || S.place > 0 || S.placesEnPlus > 0 || (S.cmd?.lignes || []).some(l => Number(l.place) > 0) || (S.attente || []).some(a => a.place > 0);
const nomPlace = n => (Number(n) ? `P${n}` : 'Table');
function nbPlaces(c = S.cmd) {
  const utilisees = Math.max(0, ...(c?.lignes || []).map(l => Number(l.place) || 0), ...S.attente.map(a => a.place || 0));
  return Math.max(1, Number(c?.couverts) || 0, utilisees) + S.placesEnPlus;
}
function choixPlaces(actuelle, attr = 'data-place') {
  return html`<div class="choix-remise">${[0, ...Array.from({ length: nbPlaces() }, (_, i) => i + 1)].map(p => html`<button class="puce ${p === actuelle ? 'actif' : ''}" ${brut(attr)}="${p}">${nomPlace(p)}</button>`)}</div>`;
}

// ------------------------------------------------------------------ Appels serveur avec gestion de session
async function appel(nom, args = {}) {
  if (nom !== 'caisse_commande_ouvrir' && Object.values(args).some(v => typeof v === 'string' && v.startsWith('hl-')))
    throw new Error('Note ouverte hors ligne : attends le retour du réseau pour cette action (les articles, eux, sont gardés).');
  try {
    return await rpc(nom, { p_token: S.jeton, p_op: S.op, ...args });
  } catch (e) {
    if (e.code === 'session') { verrouiller(false); toast(e.message, 'err'); }
    if (e.code === 'appareil') { signalerAccesRefuse(); oublierAppareil(); }
    throw e;
  }
}

// Appareil retiré qui essaie encore de se servir de la caisse : inscrit au journal (caisse_v27.sql)
function signalerAccesRefuse() { if (S.jeton) rpc('caisse_acces_refuse', { p_token: S.jeton }).catch(() => {}); }

function oublierAppareil() {
  ['caisse-jeton', 'caisse-op', 'caisse-moi'].forEach(k => localStorage.removeItem(k));
  S.jeton = S.op = S.moi = null; S.vue = 'appairage'; rendre();
}

// ------------------------------------------------------------------ Démarrage
async function demarrer() {
  enregistrerSW();
  if (!S.jeton) { S.vue = 'appairage'; return rendre(); }
  try {
    S.init = await rpc('caisse_init', { p_token: S.jeton });
    // Environnement de la base (production / test) : en test, tout est marqué « simulation »
    try { const env = await rpc('caisse_environnement_info'); if (S.init?.parametres) S.init.parametres.environnement = env.environnement; } catch {}
    // Réglages du ticket client (base pas encore en v23 : ticket habituel, sans QR)
    try { const tc = await rpc('caisse_ticket_client', { p_token: S.jeton }); if (tc && S.init?.parametres) S.init.parametres.ticket_client = tc; } catch {}
  }
  catch (e) {
    // Sans réseau : on repart de la dernière caisse connue sur cet appareil, pour continuer à prendre les commandes
    const init = erreurReseau(e) && memoire('init');
    if (!init) { S.vue = 'erreur'; S.erreur = e.message; return rendre(); }
    S.init = init; S.horsLigne = true; S.jour = memoire('jour');
    S.init.salles ||= []; S.init.decors ||= []; S.init.options ||= [];
    S.commandes = [...(memoire('etat')?.commandes || []), ...notesLocales()];
    if (!ongletsSalles().some(o => o.id === S.salle)) S.salle = ongletsSalles()[0]?.id || null;
    S.vue = S.op ? 'salle' : 'equipe'; return rendre();
  }
  if (!S.init) { signalerAccesRefuse(); return oublierAppareil(); }
  memoriser('init', S.init);
  // Version de l'application en service sur cet appareil : chaque nouvelle version est inscrite au journal (déploiements)
  rpc('caisse_version_appareil', { p_token: S.jeton, p_version: CONFIG.version }).catch(() => {});
  S.init.salles ||= []; S.init.decors ||= []; S.init.options ||= [];
  try { const p = await rpc('caisse_postes', { p_token: S.jeton }); if (p?.length) S.postes = p; } catch {}  // base pas encore en v11 : Cuisine et Bar
  chargerV28();
  chargerPhotos();
  chargerFiches();
  if (!ongletsSalles().some(o => o.id === S.salle)) S.salle = ongletsSalles()[0]?.id || null;
  if (S.op) { S.vue = 'salle'; await chargerDroits(); await rafraichir(); } else { S.vue = 'equipe'; rendre(); }
}

// Formules, happy hour, pourboires, réservations (caisse_v28.sql) : facultatif, rien ne casse si la base n'est pas à jour
async function chargerV28() {
  try { S.formules = await rpc('caisse_formules_liste', { p_token: S.jeton }) || []; } catch { S.formules = []; }
  try { S.pb = await rpc('caisse_pourboires_reglages', { p_token: S.jeton }); } catch { S.pb = null; }
  chargerHH();
}
async function chargerHH() {
  try { S.hh = await rpc('caisse_happy_hour_actuelle', { p_token: S.jeton }); } catch { S.hh = null; }
}
async function chargerRetraits() {
  if (!S.op) return;
  try { S.retraits = await appel('caisse_boutique_liste') || []; } catch { S.retraits = null; }
}
async function chargerResas() {
  if (!S.op) return;
  const j = new Date(); const iso = new Date(j.getTime() - j.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  try { S.resas = await appel('caisse_reservations_liste', { p_debut: iso, p_fin: iso }) || []; } catch { S.resas = []; }
  try { S.demandes = await appel('caisse_reservations_demandes') || []; } catch { S.demandes = []; }   // demandes du site (site_v1.sql), facultatif
}
const prixHH = a => { const h = S.hh?.articles?.find(x => x.id === a.id); return h && Number(h.prix) < Number(a.prix) ? Number(h.prix) : null; };
const prixVente = a => prixHH(a) ?? Number(a.prix);
const texteAllergies = c => [...(c?.allergies || []).map(a => ALLERGENES[a] || a), c?.allergies_note].filter(Boolean).join(', ');

// Stock restant par article (badges « reste 3 » / « Épuisé » sur la carte)
async function chargerStockArticles() {
  try { S.stockArt = await appel('caisse_stock_articles'); } catch { S.stockArt = null; }
}
// Photos des plats : chargées à part (script caisse_photos.sql) ; sans lui, les cartes montrent le logo de la catégorie
async function chargerPhotos() {
  try { S.photos = (await rpc('caisse_photos', { p_token: S.jeton })) || {}; if (S.vue === 'salle' || S.vue === 'commande') rendre(); } catch { S.photos = {}; }
}
// Fiches descriptives des produits (appui long sur une touche) : viennent de l'appli La Carte ; sans elle, la fiche montre l'essentiel
async function chargerFiches() {
  try { S.fiches = (await rpc('carte_fiches_caisse', { p_token: S.jeton })) || {}; } catch { S.fiches = {}; }
}
async function rechargerCarte() {
  try { const init = await rpc('caisse_init', { p_token: S.jeton }); if (init) { Object.assign(S.init, { categories: init.categories, articles: init.articles }); } } catch {}
  await chargerStockArticles();
  await chargerPhotos();
  await chargerFiches();
}

// État du jour (base v12) ; sans le script v12, rien ne s'affiche et la caisse marche comme avant
async function chargerJour() {
  try { S.jour = await appel('caisse_aujourdhui'); memoriser('jour', S.jour); }
  catch (e) { S.jour = erreurReseau(e) ? (S.jour || memoire('jour')) : null; }
}

async function rafraichir() {
  chargerStockArticles();
  chargerPrets();
  chargerHH();
  chargerResas();
  chargerRetraits();
  chargerEnLigne();
  await chargerJour();
  if (enAttenteHorsLigne()) await synchroniser();
  const v = S.version;
  try {
    const e = await appel('caisse_etat');
    memoriser('etat', e);
    S.horsLigne = false;
    const locales = notesLocales().filter(l => !e.commandes.some(c => l.table_id && c.table_id === l.table_id));
    e.commandes = [...e.commandes, ...locales];
    if (v !== S.version && S.cmd) {   // des articles ont été enregistrés pendant l'appel : on garde la note la plus récente
      const i = e.commandes.findIndex(c => c.id === S.cmd.id); if (i >= 0) e.commandes[i] = S.cmd;
    }
    S.commandes = e.commandes;
    if (S.cmd) S.cmd = S.commandes.find(c => c.id === S.cmd.id) || null;
    try { S.suivi = await appel('caisse_suivi') || {}; } catch { /* base pas encore en v31 */ }
    if (S.vue === 'commande' && !S.cmd) S.vue = 'salle';
  } catch (e) {
    if (erreurReseau(e)) { S.horsLigne = true; S.commandes = [...S.commandes.filter(c => !estLocale(c)), ...notesLocales()]; }
    else if (!e.code) toast(e.message, 'err');
  }
  rendre();
}

// ------------------------------------------------------------------ Rendu
let defile = null;   // glissement de salle en cours (doigt posé)
// Salle : on garde les zones qui défilent (liste des tables, colonne de gauche) et on ne change que leur contenu,
// pour que la liste ne remonte jamais pendant qu'on la fait défiler, même quand elle se met à jour toute seule.
function majSalle(tpl) {
  const ancien = app.querySelector('main.salle'), nouveau = tpl.content.querySelector('main.salle');
  if (!ancien || !nouveau || ancien.className !== nouveau.className) return false;
  const paires = [['.salle-cote'], ['.salle-zone']].map(([sel]) => [ancien.querySelector(sel), nouveau.querySelector(sel)]);
  if (paires.some(([a, b]) => !a || !b)) return false;
  const [[coteA, coteN], [zoneA, zoneN]] = paires;
  if (zoneA.className !== zoneN.className) zoneA.className = zoneN.className;
  if (coteA.innerHTML !== coteN.innerHTML) coteA.innerHTML = coteN.innerHTML;
  const enfA = [...zoneA.children], enfN = [...zoneN.children];
  if (enfA.length === enfN.length && enfA.every((x, i) => x.className === enfN[i].className)) {
    enfA.forEach((x, i) => { if (x.innerHTML !== enfN[i].innerHTML) x.innerHTML = enfN[i].innerHTML; });
  } else {
    const y = zoneA.querySelector('.liste-tables')?.scrollTop || 0;
    zoneA.replaceChildren(...enfN);
    const l = zoneA.querySelector('.liste-tables'); if (l) l.scrollTop = y;
  }
  [...app.children].forEach(x => { if (x !== ancien) x.remove(); });
  for (const x of [...tpl.content.children]) {
    if (x === nouveau) continue;
    if (nouveau.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING) ancien.before(x); else app.append(x);
  }
  return true;
}

function rendre() {
  if (defile && S.vue === 'salle') { defile.aRendre = true; return; }   // pas de mise à jour pendant qu'on fait glisser la salle
  const tel = estTel();
  const vues = { chargement: vueChargement, appairage: vueAppairage, erreur: vueErreur, equipe: vueEquipe,
    salle: vueSalle, commande: vueCommande };
  const defil = Object.fromEntries(['.produits', '.lignes2', '.grille-tables', '.liste-tables', '.salle-cote', '.zone-plan', '.mob', '.cats-mp'].map(sel => [sel, (sel === '.cats-mp' ? app.querySelector(sel)?.scrollLeft : app.querySelector(sel)?.scrollTop) || 0]));
  const focus = document.activeElement?.id;
  // La carte des produits n'est jamais retirée de l'écran (sinon elle remonte) : on remplace tout autour, et seuls les compteurs des tuiles changent
  const ancienMain = S.vue === 'commande' ? app.querySelector('main.commande2') : null;
  const ancienneCarte = ancienMain?.querySelector('#produits');
  const tpl = document.createElement('template');
  tpl.innerHTML = String((vues[S.vue] || vueChargement)());
  const nouveauMain = tpl.content.querySelector('main.commande2');
  const nouvelleCarte = nouveauMain?.querySelector('#produits');
  if (ancienneCarte && nouvelleCarte && ancienneCarte.dataset.cle === nouvelleCarte.dataset.cle && app.dataset.vue === 'commande') {
    nouvelleCarte.querySelectorAll('.tuile').forEach(t => {
      const o = ancienneCarte.querySelector(`.tuile[data-id="${t.dataset.id}"]`);
      if (o && (o.className !== t.className || o.innerHTML !== t.innerHTML)) { o.className = t.className; o.innerHTML = t.innerHTML; }
    });
    ancienMain.className = nouveauMain.className;
    [...ancienMain.children].forEach(x => { if (x !== ancienneCarte) x.remove(); });
    for (const x of [...nouveauMain.children]) {
      if (x === nouvelleCarte) continue;
      if (nouvelleCarte.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING) ancienneCarte.before(x); else ancienMain.append(x);
    }
    // En-tête et bandeaux (réseau, ouverture) autour de la zone principale
    [...app.children].forEach(x => { if (x !== ancienMain) x.remove(); });
    for (const x of [...tpl.content.children]) {
      if (x === nouveauMain) continue;
      if (nouveauMain.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING) ancienMain.before(x); else app.append(x);
    }
    delete defil['.produits'];
  } else if (S.vue === 'salle' && app.dataset.vue === 'salle' && majSalle(tpl)) {
    delete defil['.liste-tables']; delete defil['.salle-cote']; delete defil['.zone-plan'];
  } else {
    app.innerHTML = '';
    app.append(tpl.content);
  }
  app.dataset.vue = S.vue;
  if (defil['.mob'] && app.dataset.mob !== S.mob) delete defil['.mob'];
  for (const [sel, y] of Object.entries(defil)) { const el = app.querySelector(sel); if (!el) continue; if (sel === '.cats-mp') el.scrollLeft = y; else if (el.scrollTop !== y) el.scrollTop = y; }
  app.dataset.mob = S.mob; app.dataset.ecran = tel ? 'tel' : 'tablette';
  if (focus && (focus === 'recherche-table' || focus === 'recherche-article')) { const el = document.getElementById(focus); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  if (S.vue === 'salle' || S.vue === 'commande') { ajusterPlan(); filtrerTables(); }
  majBoutonEnvoi();
  garderAttente();
}
// La carte (#produits) n'est pas redessinée quand on ajoute un article (pour garder le défilement) : le bouton Envoyer/Réclamer, lui, l'est toujours
function majBoutonEnvoi() {
  const z = app.querySelector('#produits .envoi-zone'); if (!z || !S.cmd) return;
  const c = S.cmd;
  const nonEnvoyes = c.lignes.some(l => !l.envoye && l.destination !== 'aucune') || S.attente.some(a => a.destination !== 'aucune');
  const neuf = boutonEnvoi(c, nonEnvoyes, suiteAReclamer(c));
  if (z.outerHTML !== neuf) z.outerHTML = neuf;
}

// ------------------------------------------------------------------ Hors ligne
// Articles tapés mais pas encore enregistrés : gardés sur l'appareil, note par note (coupure de réseau, rechargement).
// Hors ligne on peut passer d'une table à l'autre et ouvrir une table libre (note « locale », créée au retour du réseau).
// L'encaissement, lui, attend toujours le réseau : rien de fiscal n'est fait sur l'appareil (tickets chaînés et scellés par le serveur).
// File : { [id de note]: { attente: [...], locale?: { table_id, libelle, couverts } } } dans 'caisse-attentes'.
const CLE_FILE = 'caisse-attentes';
function lireFile() {
  try {
    const f = JSON.parse(localStorage.getItem(CLE_FILE) || '{}') || {};
    const ancien = JSON.parse(localStorage.getItem('caisse-attente') || 'null');   // ancienne forme : une seule note
    if (ancien?.cmd && ancien.attente?.length && !f[ancien.cmd]) f[ancien.cmd] = { attente: ancien.attente };
    return f;
  } catch { return {}; }
}
function ecrireFile(f) {
  try {
    for (const k of Object.keys(f)) if (!f[k].attente?.length && !f[k].locale) delete f[k];
    localStorage.setItem(CLE_FILE, JSON.stringify(f)); localStorage.removeItem('caisse-attente');
  } catch {}
}
const estLocale = c => typeof c?.id === 'string' && c.id.startsWith('hl-');
function garderAttente() {
  if (!S.cmd) return;
  const f = lireFile();
  const tout = [...(S.enVol || []), ...S.attente];   // les articles en cours d'envoi restent gardés tant que la base n'a pas répondu
  if (tout.length || estLocale(S.cmd)) { f[S.cmd.id] = { ...(f[S.cmd.id] || {}), attente: tout, nom: titreCmd(S.cmd) }; delete f[S.cmd.id].refus; }
  else delete f[S.cmd.id];
  ecrireFile(f);
}
function reprendreAttente(c) {
  const x = lireFile()[c.id];
  if (x?.attente?.length) { S.attente = x.attente; if (!S.horsLigne) setTimeout(() => vider().catch(() => {}), 300); }
}
const enAttenteHorsLigne = () => Object.entries(lireFile()).filter(([id, x]) => !x.refus && (x.attente?.length || x.locale)).length;
const notesRefusees = () => Object.entries(lireFile()).filter(([, x]) => x.refus && x.attente?.length);
// Chaque article porte une clé unique : renvoyé après une coupure, la base le reconnaît et ne l'ajoute pas deux fois (caisse_v32.sql)
const pourEnvoi = lot => lot.map(a => ({ cle: (a.cle ||= nouvelleCle()), article: a.article, quantite: a.quantite, note: a.note, suite: a.suite, place: a.place || 0,
  options: (a.options || []).map(o => ({ groupe: o.groupe, nom: o.nom })) }));
const ouvrirNote = (table, libelle, couverts, cle) => appel('caisse_commande_ouvrir_cle', { p_table: table, p_libelle: libelle, p_couverts: couverts, p_cle: cle })
  .catch(e => { if (fonctionAbsente(e)) return appel('caisse_commande_ouvrir', { p_table: table, p_libelle: libelle, p_couverts: couverts }); throw e; });
const erreurReseau = e => !navigator.onLine || /connexion|fetch|network|réseau/i.test(e?.message || '');
// Notes ouvertes sur cet appareil hors ligne (pas encore connues du serveur)
function notesLocales() {
  return Object.entries(lireFile()).filter(([, x]) => x.locale).map(([id, x]) => noteLocale(id, x.locale));
}
function noteLocale(id, l) {
  const t = (S.init?.tables || []).find(x => x.id === l.table_id);
  return { id, table_id: l.table_id, table: t?.nom || null, libelle: l.libelle || '', couverts: l.couverts || 0, ouverte_le: l.ouverte_le, maj_le: l.ouverte_le,
    addition_le: null, regle: 0, client: null, allergies: null, serveur: S.moi?.prenom || '', serveur_id: null, lignes: [], total: 0, locale: true };
}
function ouvrirNoteLocale(table_id, libelle, couverts, cle = nouvelleCle()) {
  const id = 'hl-' + cle;
  const f = lireFile(); f[id] = { attente: [], locale: { table_id, libelle, couverts, ouverte_le: new Date().toISOString() } }; ecrireFile(f);
  toast('Hors ligne : note ouverte sur cet appareil, elle partira au retour du réseau.');
  return noteLocale(id, f[id].locale);
}
// Envoi de tout ce qui attend (au retour du réseau, à chaque actualisation, toutes les 20 s)
let synchroEnCours = null;
function synchroniser() {
  if (synchroEnCours || !S.op || !S.jeton) return synchroEnCours;
  synchroEnCours = (async () => {
    let envoyes = 0;
    for (const [id, x] of Object.entries(lireFile())) {
      if (x.refus) continue;                                 // déjà refusée : à revoir avec le bandeau, les autres notes passent
      if (S.cmd?.id === id && (S.attente.length || S.enVol)) continue;   // note à l'écran : vider() s'en charge
      try {
        let cid = id;
        if (x.locale) {   // création de la note (si la table a été ouverte ailleurs entre-temps, le serveur renvoie sa note)
          const c = await ouvrirNote(x.locale.table_id || null, x.locale.libelle || '', x.locale.couverts || 0, id.slice(3));
          cid = c.id;
          const f = lireFile(); const v = f[id]; delete f[id]; if (v) f[cid] = { attente: [...(f[cid]?.attente || []), ...(v.attente || [])], nom: v.nom }; ecrireFile(f);
          if (S.cmd?.id === id) { S.cmd = c; }
        }
        const lot = lireFile()[cid]?.attente || [];
        if (lot.length) {
          const lignes = pourEnvoi(lot);
          { const f = lireFile(); if (f[cid]) { f[cid].attente = lot; ecrireFile(f); } }   // clés gardées avant l'envoi
          const partis = [];
          let c = null;
          const retirer = () => { const f = lireFile(); if (f[cid]) f[cid].attente = (f[cid].attente || []).filter(a => !partis.includes(a.cle)); ecrireFile(f); };
          try { c = await appel('caisse_ajouter', { p_commande: cid, p_lignes: lignes }); partis.push(...lignes.map(l => l.cle)); retirer(); }
          catch (e) {
            if (erreurReseau(e) || e.code || /pas ouverte/i.test(e.message)) throw e;
            // Un article refusé ne retient pas les autres : on les passe un par un
            let motif = e.message;
            for (const l of lignes) {
              try { c = await appel('caisse_ajouter', { p_commande: cid, p_lignes: [l] }); partis.push(l.cle); retirer(); }
              catch (e2) { if (erreurReseau(e2) || e2.code) throw e2; motif = e2.message; }
            }
            const f = lireFile(); if (f[cid]?.attente?.length) { f[cid].refus = motif; ecrireFile(f); toast(`${f[cid].nom || 'Une note'} : ${f[cid].attente.length} article(s) à revoir (${motif})`, 'err'); }
          }
          if (c && S.cmd?.id === cid) { S.cmd = c; S.attente = []; }
          envoyes += partis.length;
        }
      } catch (e) {
        if (erreurReseau(e)) { S.horsLigne = true; break; }
        if (e.code || /pas ouverte/i.test(e.message)) break;   // session finie ou journée pas ouverte : on réessaiera, rien n'est perdu
        const f = lireFile(); if (f[id]) { f[id].refus = e.message; ecrireFile(f); }
        toast(`Note à revoir : ${e.message}`, 'err');
      }
    }
    if (envoyes) { S.horsLigne = false; S.version++; toast(`${envoyes} article(s) tapé(s) hors ligne envoyé(s) ✓`); }
  })().finally(() => { synchroEnCours = null; });
  return synchroEnCours;
}
// Articles que la base a refusés (note encaissée ailleurs, article retiré…) : la personne choisit, rien n'est jeté tout seul
const bandeauRefus = () => { const n = notesRefusees().length; return n ? html`<div class="bandeau-reseau">⚠️ <span>${n} note${n > 1 ? 's' : ''} avec des articles pas encore enregistrés.</span> <button class="btn" data-a="revoir-refus">Revoir</button></div>` : ''; };
function revoirRefus() {
  const m = modale('<div id="refus"></div>', { large: true });
  const zone = m.querySelector('#refus');
  const dessiner = () => {
    const l = notesRefusees();
    if (!l.length) { m.fermer(); return rafraichir(); }
    zone.innerHTML = html`<h2>Articles à revoir</h2><p class="muted">Ils ont été tapés sans connexion, puis refusés. Tant que tu ne choisis pas, ils ne sont sur aucune note.</p>
      ${l.map(([id, x]) => html`<div class="ferm-alerte"><b>${x.nom || 'Note'}</b><p>${x.refus}</p><ul>${x.attente.map(a => html`<li>${a.quantite} × ${a.nom} · ${eur(a.prix * a.quantite)}</li>`)}</ul>
        <div class="actions"><button class="btn danger" data-r="jeter" data-id="${id}">Supprimer</button><button class="btn" data-r="encore" data-id="${id}">Réessayer</button><button class="btn primary" data-r="nouvelle" data-id="${id}">Mettre sur une nouvelle note</button></div></div>`)}
      <div class="actions"><button class="btn" data-fermer>Plus tard</button></div>`;
  };
  dessiner();
  zone.addEventListener('click', async e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    const id = b.dataset.id, x = lireFile()[id]; if (!x) return dessiner();
    if (b.dataset.r === 'jeter') {
      if (!(await confirmer(`Supprimer ces ${x.attente.length} article(s) ? Ils ne seront pas facturés.`, { ok: 'Supprimer', danger: true }))) return;
      const f = lireFile(); delete f[id]; ecrireFile(f); return dessiner();
    }
    b.disabled = true;
    try {
      const f = lireFile();
      if (b.dataset.r === 'encore') { delete f[id].refus; ecrireFile(f); }
      else {
        const c = await ouvrirNote(null, `Suite ${x.nom || ''}`.trim().slice(0, 30), 0, nouvelleCle());
        // nouvelles clés : ces articles n'ont jamais été acceptés
        f[c.id] = { nom: `Suite ${x.nom || ''}`.trim(), attente: x.attente.map(a => ({ ...a, cle: nouvelleCle() })) }; delete f[id]; ecrireFile(f);
      }
      await synchroniser();
    } catch (err) { toast(err.message, 'err'); }
    dessiner();
  });
}
setInterval(() => { if (enAttenteHorsLigne() && navigator.onLine) synchroniser()?.then(() => rafraichir()); }, 20000);
// Dernière caisse connue, pour redémarrer sans réseau (prise de commande seulement)
function memoriser(cle, v) { try { localStorage.setItem('caisse-hl-' + cle, JSON.stringify(v)); } catch {} }
function memoire(cle) { try { return JSON.parse(localStorage.getItem('caisse-hl-' + cle) || 'null'); } catch { return null; } }

const vueChargement = () => '<div class="centre"><div class="spinner"></div></div>';
const vueErreur = () => html`<div class="centre carte-msg"><h2>Caisse indisponible</h2><p>${S.erreur}</p><button class="btn primary" data-a="recharger">Réessayer</button></div>`;

function vueAppairage() {
  return html`<div class="centre"><form class="carte-msg" id="f-appairage">
    <div class="logo">C</div><h2>Autoriser cet appareil</h2>
    <p class="muted">Dans l'espace gérant, onglet <b>📱 Appareils</b> › « Créer un code » (sur téléphone : bouton « Autoriser un autre appareil »), puis tape le code ici.</p>
    <input name="code" placeholder="Code à 8 caractères" autocapitalize="characters" autocomplete="off" maxlength="12" required class="code-input">
    <button class="btn primary grand">Autoriser</button>
    <p class="erreur" id="err-appairage"></p>
    <a class="btn ghost" href="./">Espace gérant</a>
  </form><footer class="pied-bistrot">${brut(piedDePage('caisse'))}</footer></div>`;
}

// ------------------------------------------------------------------ Design MARGE+ POS : en-tête commun
// Une seule identité : la tablette affiche 3 colonnes (salle · produits · ticket), le téléphone un écran à la fois
// avec une barre de navigation basse et les actions dans la zone du pouce.
const enseigne = () => params().enseigne || 'Le Bistrot';
const icone = (nom, classe) => brut(ic(nom, classe));
function horloge() {
  const d = new Date();
  return { h: d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), j: d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) };
}
function etatService() {
  if (!S.jour || S.jour.ouverture) return { cls: 'ok', txt: 'Service en cours' };
  return { cls: 'attente a-ouvrir', txt: S.jour.peut_ouvrir ? (S.jour.premiere_ouverture === false ? 'Ouvrir le service' : 'Ouvrir la journée') : 'Caisse fermée' };
}

function topbar() {
  return (params().environnement === 'test' ? '<div class="bandeau-test">MODE FORMATION · base séparée : FORMATION - NON VALABLE, rien n\'a de valeur fiscale</div>' : '') + topbarBase();
}
function topbarBase() {
  const t = horloge(), sv = etatService(), n = S.prets.length;
  const cloche = html`<button class="mp-icone ${n ? 'prets alerte' : ''}" data-a="prets" aria-label="Prêts à servir">${icone('cloche')}${n ? html`<b class="badge">${n}</b>` : ''}</button>`;
  if (estTel()) {
    return html`<header class="topbar mp-tete tel">
      <div class="brand cliquable" role="button" tabindex="0" aria-label="Changer d'appli"><span class="mp-logo">${icone('table')}</span><div><strong class="mp-enseigne">${enseigne()}</strong><small>${S.moi?.prenom ? 'Service : ' + S.moi.prenom : ''}</small></div></div>
      <span class="espace"></span>${S.jour && !S.jour.ouverture ? html`<button class="mp-pilule service ${sv.cls}" data-a="aujourdhui"><i class="pt"></i><span>${sv.txt}</span></button>` : ''}${cloche}
      <button class="mp-icone" data-a="menu" aria-label="Menu : tickets, rapport X, fermeture, changer de serveur">${icone('menu')}</button>
    </header>`;
  }
  return html`<header class="topbar mp-tete">
    <button class="mp-icone" data-a="menu" aria-label="Menu">${icone('menu')}</button>
    <div class="brand cliquable" role="button" tabindex="0" aria-label="Changer d'appli"><span class="mp-logo">${icone('table')}</span><div><strong class="mp-enseigne">${enseigne()}</strong><small>${S.init?.appareil || ''}</small></div></div>
    <div class="mp-heure">${icone('horloge')}<div><b data-horloge>${t.h}</b><small data-date>${t.j}</small></div></div>
    <span class="espace"></span>
    <button class="mp-pilule" data-a="verrouiller" title="Changer de serveur">${icone('personne')}<span>Service : <b>${S.moi?.prenom || ''}</b></span>${icone('cadenas', 'petit')}</button>
    ${S.jour ? html`<button class="mp-pilule service ${sv.cls}" data-a="aujourdhui"><i class="pt"></i><span>${sv.txt}</span></button>` : ''}
    ${cloche}
    <button class="mp-icone" data-a="menu" aria-label="Réglages">${icone('reglages')}</button>
  </header>`;
}

// Un seul mot partout pour l'ouverture : « Ouvrir la journée » (le matin) ou « Ouvrir le service » (après une fin de service)
const motOuverture = () => (S.jour?.premiere_ouverture === false ? 'Ouvrir le service' : 'Ouvrir la journée');
// Bandeaux d'état : caisse pas encore ouverte, pas de réseau
function bandeaux() {
  return html`${S.jour && !S.jour.ouverture ? html`<div class="bandeau-ouverture"><span>☀️ La journée n'est pas encore ouverte${S.jour.peut_ouvrir ? '' : ' : demande à un responsable'}.</span>
      ${S.jour.peut_ouvrir ? brut(`<button class="btn primary" data-a="ouvrir-caisse">${motOuverture()}</button>`) : ''}</div>` : ''}
    ${S.horsLigne ? html`<div class="bandeau-reseau">${icone('wifi')}<span>Pas de connexion : tu peux continuer à prendre les commandes (et ouvrir des tables), elles partiront dès le retour du réseau. L'encaissement attend le réseau.${enAttenteHorsLigne() ? ` · ${enAttenteHorsLigne()} note(s) en attente` : ''}</span></div>` : ''}
    ${bandeauRefus()}
    ${S.hh ? html`<div class="bandeau-hh">🍹 <span><b>${S.hh.nom}</b> jusqu'à ${S.hh.fin} : les prix réduits s'appliquent tout seuls.</span></div>` : ''}`;
}

// Outils (menu ☰ sur tablette, onglet « Plus » sur téléphone) ; chacun est réservé aux profils qui ont le droit
function outils() {
  return [
    S.jour && { a: S.jour.ouverture ? 'aujourdhui' : (S.jour.peut_ouvrir ? 'ouvrir-caisse' : 'aujourdhui'), i: 'soleil', nom: S.jour.ouverture ? 'Aujourd\'hui' : motOuverture(), sous: 'Fond de caisse, équipe connectée, chiffres du jour' },
    { a: 'prets', i: 'cloche', nom: 'Prêts à servir', sous: S.prets.length ? `${S.prets.length} bon${S.prets.length > 1 ? 's' : ''} prêt${S.prets.length > 1 ? 's' : ''}` : 'Rien à servir pour l\'instant' },
    { a: 'reservations', i: 'horloge', nom: 'Réservations', sous: [(S.demandes || []).length && `🌐 ${S.demandes.length} demande(s) du site à confirmer`, S.resas.filter(r => r.statut === 'prevue').length && `${S.resas.filter(r => r.statut === 'prevue').length} à venir aujourd'hui`].filter(Boolean).join(' · ') || 'Carnet, clients des Fidèles' },
    S.retraits && { a: 'retraits', i: 'ticket', nom: 'Retraits boutique', sous: S.retraits.filter(c => c.statut === 'payee' || c.statut === 'prete').length ? `${S.retraits.filter(c => c.statut === 'payee' || c.statut === 'prete').length} commande(s) payée(s) en ligne à remettre` : 'Commandes du site (vins, traiteur)' },
    { a: 'en-ligne', i: 'carte', nom: 'Payés par téléphone', sous: S.enLigne?.a_verifier ? `📱 ${S.enLigne.a_verifier} paiement(s) à vérifier` : S.enLigne?.en_attente ? `${S.enLigne.en_attente} reçu(s), enregistré(s) à l'ouverture de la caisse` : 'Rien à vérifier' },
    { a: 'comptes', i: 'equipe', nom: 'Comptes clients', sous: 'Notes « Parti sans payer » à régler' },
    { a: 'tickets', i: 'ticket', nom: 'Tickets du jour', sous: 'Duplicatas, avoirs' },
    peut('tiroir') && { a: 'tiroir', i: 'tiroir', nom: 'Ouvrir le tiroir', sous: 'Sans vente, motif gardé dans le journal' },
    peut('rapport_x') && { a: 'rapport-x', i: 'graphique', nom: 'Rapport X', sous: 'Lecture des ventes du jour' },
    peut('carte') && { a: 'editeur-carte', i: 'crayon', nom: 'Modifier la carte', sous: 'Produits, prix, photos, catégories' },
    (peut('carte') || peut('fermeture')) && { a: 'stock', i: 'stock', nom: 'Stock', sous: 'Entrées, pertes, inventaires' },
    peut('fermeture') && { a: 'fermeture', i: 'lune', nom: 'Fermeture de caisse', sous: 'Comptage, écarts, remise en banque' },
    peut('profils') && { a: 'profils', i: 'equipe', nom: 'Profils et droits', sous: 'Administrateur, manager, serveur' },
    peut('controle_fiscal') && { a: 'controle-fiscal', i: 'cadenas', nom: 'Contrôle fiscal', sous: 'Tout télécharger pour le contrôleur' },
    { a: 'lien', href: 'cuisine.html', i: 'toque', nom: 'Écran cuisine', sous: 'Bons à préparer en cuisine et au bar' },
    { a: 'lien', href: './', i: 'ecran', nom: 'Espace gérant', sous: 'Réglages, ventes, carte, plan de salle' },
    { a: 'verrouiller', i: 'cadenas', nom: 'Changer de serveur', sous: S.moi?.prenom ? `Connecté : ${S.moi.prenom}` : '' },
  ].filter(Boolean);
}
const ligneOutil = o => o.a === 'lien'
  ? html`<a class="outil" href="${o.href}">${icone(o.i)}<span><b>${o.nom}</b><small>${o.sous}</small></span></a>`
  : html`<button class="outil" data-a="${o.a}">${icone(o.i)}<span><b>${o.nom}</b><small>${o.sous}</small></span></button>`;

menuParLogo('.topbar .brand', 'caisse');

function menuOutils() {
  const m = modale(html`<div class="menu-outils"><h2>${enseigne()}</h2>${outils().map(ligneOutil)}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>
    <footer class="pied-bistrot compact">${brut(piedDePage('caisse'))}</footer>`, { large: false });
  m.closest('.modale-fond').classList.add('tiroir-gauche');
  m.addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (!b) return; m.fermer(); agir(b.dataset.a, b); });
}

function vueEquipe() {
  const equipe = S.init.equipe;
  return html`<div class="ecran-equipe">
    <div class="titre-equipe"><span class="mp-logo grand">${icone('table')}</span><h1 class="mp-enseigne">${enseigne()}</h1><p class="muted">Qui prend le service ?</p></div>
    <div class="grille-equipe">${equipe.map(e => html`<button class="tuile-perso" data-a="perso" data-id="${e.id}" style="--c:${e.couleur || '#244F38'}">
      <span class="pastille">${(e.prenom[0] || '?').toUpperCase()}</span><span>${e.prenom} ${e.initiale ? e.initiale + '.' : ''}</span>
      ${brut(e.code_defini ? '' : '<small>code à créer</small>')}</button>`)}</div>
    ${brut(equipe.length ? '' : `<p class="carte-msg">Aucun salarié actif. Ajoute ton équipe dans <a href="${CONFIG.scheduleUrl}">Schedule</a>.</p>`)}
    <footer class="pied-bistrot">${brut(piedDePage('caisse'))}</footer>
  </div>`;
}

// ------------------------------------------------------------------ Salle : données communes
function ongletsSalles() {
  const salles = S.init.salles.map(s => ({ id: s.id, nom: s.nom, largeur: s.largeur, hauteur: s.hauteur }));
  const orphelines = S.init.tables.filter(t => !salles.some(s => s.id === t.salle_id));
  if (orphelines.length) salles.push({ id: 'autres', nom: salles.length ? 'Autres' : 'Salle', largeur: 1200, hauteur: 800 });
  return salles;
}

function minutes(depuis) {
  const m = Math.max(0, Math.round((Date.now() - new Date(depuis)) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

// Libre (vert), occupée (rouge doux), addition demandée ou paiement commencé (orange)
function etatCommande(c) {
  if (!c) return 'libre';
  if (c.addition_le || Number(c.regle) > 0) return 'addition';
  return 'occupee';
}
const LIB_ETATS = { libre: 'Libre', occupee: 'Occupée', addition: 'À régler' };

function suiteEnAttente(c) {
  const s = (c?.lignes || []).filter(l => l.envoye && !l.reclame && Number(l.suite) >= 1).map(l => Number(l.suite));
  return s.length ? Math.min(...s) : null;
}
// Pastille d'une table : « Prêt » (vert) s'il y a quelque chose à servir, sinon « S1 · 18 min » (orange) si une suite attend d'être réclamée
function pastilleTable(c) {
  if (!c) return '';
  const lignes = S.suivi?.[c.id]?.lignes || {};
  if (Object.values(lignes).includes('pret')) return html`<em class="pt-etat pt-pret">Prêt</em>`;
  const s = suiteEnAttente(c);
  if (s == null) return '';
  const depuis = S.suivi?.[c.id]?.depuis;
  const min = depuis ? Math.max(0, Math.round((Date.now() - new Date(depuis)) / 60000)) : null;
  return html`<em class="pt-etat pt-attente ${min != null && min >= 20 ? 'longue' : ''}">S${s}${min != null ? ' · ' + min + ' min' : ''}</em>`;
}

const tableDansSalle = (t, salleId) => salleId === 'toutes' ? true : salleId === 'autres' ? !S.init.salles.some(s => s.id === t.salle_id) : t.salle_id === salleId;
const triNum = (a, b) => String(a.nom).localeCompare(String(b.nom), 'fr', { numeric: true });
const parTableActuel = () => Object.fromEntries(S.commandes.filter(c => c.table_id).map(c => [c.table_id, c]));
const iconeSalle = nom => (/terrasse|jardin|ext/i.test(nom) ? 'parasol' : 'table');
const nomTable = t => (/^\d+$/.test(String(t)) ? `T${t}` : String(t));

function salleCourante(onglets, avecToutes) {
  let id = S.salle;
  if (!(avecToutes && id === 'toutes') && !onglets.some(o => o.id === id)) id = onglets[0]?.id;
  if (!avecToutes && id === 'toutes') id = onglets[0]?.id;
  return id;
}

// ------------------------------------------------------------------ Tablette : 3 colonnes
// Sans table choisie et en mode « Plan », le plan prend la place des produits pour bien voir la salle.
// ------------------------------------------------------------------ Écrans « classiques » (plan en plein écran, note | carte | catégories à droite)
function vueSalle() {
  const onglets = ongletsSalles();
  const liste = S.modeSalle === 'liste';
  const salleId = salleCourante(onglets, false);   // une seule salle à la fois, en plan comme en liste
  const parTable = Object.fromEntries(S.commandes.filter(c => c.table_id).map(c => [c.table_id, c]));
  const sansTable = S.commandes.filter(c => !c.table_id);
  return topbar() + html`<main class="salle ${liste ? 'mode-liste' : 'mode-plan'}">
    <aside class="salle-cote">
      ${brut(barreSalle(onglets, salleId, parTable))}
      ${sansTable.length ? html`<div class="sans-table"><span>Sans table</span>${sansTable.map(c => html`<button class="puce-cmd etat-${etatCommande(c)}" data-a="ouvrir-cmd" data-id="${c.id}"><b>${c.libelle || 'Comptoir'}</b> ${eur(c.total)}</button>`)}</div>` : ''}
      <footer class="pied-bistrot compact pb-coin">${brut(piedDePage('caisse', { court: true }))}</footer>
    </aside>
    <div class="salle-zone ${serviceFerme() && !S.voirTablesFerme ? 'barree' : ''}">
      ${serviceFerme() && !S.voirTablesFerme ? brut(barriereService()) : ''}
      ${S.horsLigne ? html`<div class="bandeau-reseau">📡 <span>Pas de connexion : continue à prendre les commandes (tables comprises), elles partiront au retour du réseau. Encaissement au retour du réseau.${enAttenteHorsLigne() ? ` · ${enAttenteHorsLigne()} note(s) en attente` : ''}</span></div>` : ''}
      ${bandeauRefus()}
      ${brut(enteteSalle(onglets, salleId))}
      <div class="panneau-salle">${brut(liste ? listeTables(onglets, salleId, parTable) : planSalle(onglets.find(o => o.id === salleId), parTable))}</div>
    </div>
  </main>`;
}

function barriereService() {
  const J = S.jour, journee = J.premiere_ouverture !== false;
  const restantes = S.commandes.filter(c => Number(c.total) > 0).length;
  return html`<div class="barriere"><div class="barriere-carte">
    <i>${journee ? '☀️' : '☕'}</i>
    <h2>${journee ? 'La journée n\'est pas ouverte' : 'Le service n\'est pas ouvert'}</h2>
    ${J.peut_ouvrir
      ? html`<p>Compte le fond de caisse puis ouvre ${journee ? 'la journée' : 'le service'} : les tables seront prêtes.</p>
        <button class="btn primary grand" data-a="ouvrir-caisse">${journee ? '☀️ Ouvrir la journée' : '☕ Ouvrir le service'}</button>`
      : html`<p>Attends qu'un responsable (manager, directeur) ouvre ${journee ? 'la journée' : 'le service'}. Ensuite tu pourras prendre les commandes.</p>`}
    ${restantes ? html`<button class="lien" data-a="voir-tables-ferme">${restantes > 1 ? `Voir les ${restantes} tables encore à encaisser` : 'Voir la table encore à encaisser'}</button>` : ''}
  </div></div>`;
}

function barreSalle(onglets, salleId, parTable) {
  const liste = S.modeSalle === 'liste';
  return html`<div class="barre-salles">
    ${S.jour && !S.jour.ouverture && S.jour.peut_ouvrir ? brut(`<button class="sc-btn ouvrir" data-a="ouvrir-caisse"><i>☀️</i><span>${S.jour.premiere_ouverture === false ? 'Ouvrir le service' : 'Ouvrir la journée'}</span></button>`) : ''}
    <button class="sc-btn principal" data-a="comptoir"><i>＋</i><span>Sans table</span></button>
    <div class="bascule-mode"><button class="${liste ? '' : 'actif'}" data-a="mode-salle" data-m="plan" title="Plan">▦<span>Plan</span></button><button class="${liste ? 'actif' : ''}" data-a="mode-salle" data-m="liste" title="Liste">☰<span>Liste</span></button></div>
    <label class="recherche"><span>🔍</span><input id="recherche-table" inputmode="numeric" autocomplete="off" placeholder="N°" value="${S.recherche}"></label>
    <div class="onglets-salles">
      ${onglets.map(s => {
        const n = S.init.tables.filter(t => tableDansSalle(t, s.id) && parTable[t.id]).length;
        return html`<button class="onglet ${s.id === salleId ? 'actif' : ''}" data-a="salle" data-s="${s.id}">${s.nom}${brut(n ? `<b class="compteur">${n}</b>` : '')}</button>`;
      })}</div>
  </div>`;
}

// En-tête de la salle affichée : son nom, des points pour sa position (● ○ ○), et les salles voisines sur les bords
function enteteSalle(onglets, salleId) {
  const i = onglets.findIndex(o => o.id === salleId);
  if (i < 0) return '';
  const prec = onglets[i - 1], suiv = onglets[i + 1];
  return html`<div class="entete-salle">
    ${prec ? html`<button class="voisine prec" data-a="salle-voisine" data-d="-1" aria-label="Salle précédente : ${prec.nom}"><i>‹</i><span>${prec.nom}</span></button>` : brut('<span class="voisine vide"></span>')}
    <div class="salle-titre">${onglets.length > 1
      ? html`<button class="nom-salle" data-a="choisir-salle" aria-label="Choisir la salle">${onglets[i].nom}<i>▾</i></button>
        <div class="points" aria-label="Salle ${i + 1} sur ${onglets.length}">${onglets.map((o, k) => html`<button class="${k === i ? 'actif' : ''}" data-a="salle" data-s="${o.id}" aria-label="${o.nom}"><i></i></button>`)}</div>`
      : html`<span class="nom-salle">${onglets[i].nom}</span>`}</div>
    ${suiv ? html`<button class="voisine suiv" data-a="salle-voisine" data-d="1" aria-label="Salle suivante : ${suiv.nom}"><span>${suiv.nom}</span><i>›</i></button>` : brut('<span class="voisine vide"></span>')}
  </div>`;
}

function listeTables(onglets, salleId, parTable) {
  const salles = onglets.filter(o => o.id === salleId);
  return html`<div class="liste-tables" id="liste-tables">${salles.map(s => {
    const tables = S.init.tables.filter(t => tableDansSalle(t, s.id)).sort(triNum);
    const libres = tables.filter(t => !parTable[t.id]).length;
    return html`<section class="groupe-tables"><h3><span>${s.nom}</span><small>${libres} libre${libres > 1 ? 's' : ''}</small></h3>
      ${tables.map(t => {
        const c = parTable[t.id];
        return html`<button class="ligne-table etat-${etatCommande(c)}" data-a="table" data-id="${t.id}" data-nom="${String(t.nom).toLowerCase()}">
          <span class="lt-cv">${c ? c.couverts || '–' : t.places} 🍴</span><span class="lt-nom"><b>${t.nom}</b><small>${s.nom}</small></span>
          ${c ? html`<span class="lt-info">${brut(pastilleTable(c))}<b>${eur(c.total)}</b><small>${minutes(c.ouverte_le)} · ${c.serveur}${c.addition_le ? ' · addition' : ''}</small></span>`
            : resaDeTable(t) ? html`<span class="lt-info resa-lt"><b>${resaDeTable(t).heure}</b><small>Résa ${resaDeTable(t).nom} · ${resaDeTable(t).couverts} pers.</small></span>` : brut('<span class="lt-plus">＋</span>')}
        </button>`;
      })}</section>`;
  })}</div>`;
}

// Recherche : filtre la liste, ou met en avant les tables correspondantes sur le plan

function vueCommande() {
  const c = S.cmd;
  const n = comptes();
  const cats = [...(S.formules.length ? [{ id: '__formules', nom: 'Formules', couleur: '#c8a45c' }] : []), ...S.init.categories];
  if (S.init.articles.some(a => !a.categorie)) cats.push({ id: '', nom: 'Divers', couleur: '#8a8f98' });
  const nonEnvoyes = c.lignes.some(l => !l.envoye && l.destination !== 'aucune') || S.attente.some(a => a.destination !== 'aucune');
  const titre = c.table ? `Table ${c.table}` : (c.libelle || 'Comptoir');
  const tel = estTel();
  const aReclamer = suiteAReclamer(c);
  const q = (S.rechercheArticle || '').trim().toLowerCase();
  const parCat = k => S.init.articles.filter(a => (a.categorie || '') === k.id && (!q || a.nom.toLowerCase().includes(q)));
  // Toute la carte d'un seul tenant : une catégorie touchée fait défiler jusqu'à elle, on peut continuer vers la suivante
  const actif = cats.some(k => k.id === S.categorie && (k.id === '__formules' || parCat(k).length)) ? S.categorie : (cats.find(k => k.id === '__formules' || parCat(k).length) || cats[0])?.id ?? null;
  const visibles = cats;
  const formulesVisibles = !q && S.formules.length > 0;
  const nbCat = k => S.init.articles.filter(a => (a.categorie || '') === k.id).reduce((t, a) => t + (n[a.id] || 0), 0);
  return html`<main class="commande2 ${tel ? 'tel onglet-' + S.ongletTel : ''}">
    <aside class="rail">
      <button class="rail-x" data-a="retour" aria-label="Retour au plan">✕</button>
      <div class="rail-serveur"><small>Serveur</small><b>${c.serveur}</b></div>
      <button class="rail-table" data-a="infos-cmd"><b>${titre}</b><small>${heure(c.ouverte_le)} · ${minutes(c.ouverte_le)}</small>
        <span class="rail-chips"><i>${nb2(totalAffiche())}</i><i>👥 ${c.couverts || 0}</i></span></button>
      <button class="rail-btn ${c.client ? 'client-ok' : ''}" data-a="client">👤<span>${c.client || 'Client'}</span></button>
      <button class="rail-btn ${texteAllergies(c) ? 'allergies-ok' : ''}" data-a="allergenes">⚠️<span>Allergies</span></button>
      <button class="rail-btn" data-a="plus">⚙️<span>Actions</span></button>
      <button class="rail-btn ${c.addition_le ? 'addition-faite' : ''}" data-a="addition" ${brut(c.lignes.length ? '' : 'disabled')}>🧾<span>Addition</span></button>
      <button class="rail-btn primaire" data-a="encaisser" ${brut((totalAffiche() > 0 || c.lignes.length) && peut('encaisser') ? '' : 'disabled')}>💳<span>Encaisser</span></button>
    </aside>
    <section class="note2">
      <div class="note2-tete"><h2>${titreCmd(c)}</h2>${c.client ? html`<button class="puce client" data-a="client">⭐ Points fidélité</button>` : ''}</div>
      ${texteAllergies(c) ? html`<button class="bandeau-allergies" data-a="allergenes">⚠️ Allergies : ${texteAllergies(c)}</button>` : ''}
      ${brut(friseSuites(c))}
      <div class="lignes2">${brut(blocLignes(c))}</div>
      <div class="note2-pied">${Number(c.regle) ? html`<span class="muted">Déjà réglé ${eur(c.regle)}</span>` : ''}<span>${Number(c.regle) ? 'Reste' : 'Total'}</span><strong>${eur(totalAffiche())}</strong></div>
    </section>
    <section class="produits" id="produits" data-cle="${c.id}|${S.rechercheOuverte ? 1 : 0}|${q}|${Object.keys(S.photos || {}).length}">
      ${S.rechercheOuverte ? html`<label class="recherche-art"><span>🔍</span><input id="recherche-article" placeholder="Chercher un produit" value="${S.rechercheArticle || ''}" autocomplete="off"><button class="lien-suite" data-a="fermer-recherche">Fermer</button></label>` : ''}
      ${formulesVisibles ? html`<h4 class="sec" id="sec-__formules" style="--c:#c8a45c"><i></i>Formules</h4><div class="grille2">${S.formules.map(f => html`<button class="tuile formule ${f.dispo ? '' : 'epuise'}" style="--c:${f.couleur || '#c8a45c'}" data-a="formule" data-id="${f.id}">
          <span class="t-nom">${f.nom}</span><span class="t-prix">${nb2(f.prix)}</span><i class="t-stock ${f.dispo ? '' : 'zero'}">${f.dispo ? f.etapes.map(e => e.nom).join(' + ') : f.horaires ? 'servie ' + f.horaires : 'pas maintenant'}</i></button>`)}</div>` : ''}
      ${visibles.map(k => { const arts = parCat(k); return arts.length ? html`<h4 class="sec" id="sec-${k.id || 'divers'}" style="--c:${k.couleur}">${k.logo ? html`<span class="sec-logo">${logoCat(k)}</span>` : brut('<i></i>')}${k.nom}</h4>
        <div class="grille2">${arts.map(a => { const nb = n[a.id] || 0; const st = S.stockArt?.[a.id]; const reste = st?.reste;
          const epuise = st && st.reste <= 0;
          const photo = S.photos?.[a.id];
          return html`<button class="tuile ${nb ? 'choisie' : ''} ${epuise ? 'epuise' : ''} ${photo ? 'avec-photo' : ''}" style="--c:${a.couleur || k.couleur}" data-a="art" data-id="${a.id}">
          ${photo ? html`<img class="t-photo" src="${photo}" alt="" loading="lazy" decoding="async">` : ''}<span class="t-nom">${a.nom}</span><span class="t-prix">${a.options?.length ? '⋯ ' : ''}${prixHH(a) != null ? html`<s>${nb2(a.prix)}</s> <b class="hh">${nb2(prixHH(a))}</b>` : nb2(a.prix)}</span>${nb ? html`<b class="nb">${nb}</b>` : ''}
          ${st && (epuise || st.alerte || st.reste <= 5) ? html`<i class="t-stock ${epuise ? 'zero' : 'bas'}">${epuise ? 'Épuisé' : 'reste ' + reste}</i>` : ''}</button>`; })}</div>` : ''; })}
      ${brut(boutonEnvoi(c, nonEnvoyes, aReclamer))}
      ${brut(q && !cats.some(k => parCat(k).length) ? '<p class="muted vide">Aucun produit trouvé.</p>' : !q && !formulesVisibles && !visibles.some(k => parCat(k).length) ? '<p class="muted vide">Aucun produit sur la carte.</p>' : '')}
    </section>
    <nav class="rail-envoi" aria-label="Suite et place des prochains articles">
      <small class="re-titre">Envoi</small>
      <button class="re ${S.suiteForcee == null ? 'actif' : ''}" data-a="suite" data-s="auto"><b>Auto</b><span>selon la carte</span></button>
      ${SUITES.map(s => html`<button class="re s${s} ${S.suiteForcee === s ? 'actif' : ''}" data-a="suite" data-s="${s}"><b>${s === 0 ? 'Direct' : s}</b><span>${s === 0 ? 'tout de suite' : 'à suivre'}</span></button>`)}
      <small class="re-titre">Place</small>
      ${[0, ...Array.from({ length: nbPlaces(c) }, (_, i) => i + 1)].map(p => html`<button class="re place ${p === S.place ? 'actif' : ''}" data-a="place" data-p="${p}"><b>${p ? 'P' + p : '🍽'}</b><span>${p ? 'place ' + p : 'table'}</span></button>`)}
      <button class="re place plus" data-a="place-plus" title="Ajouter une place"><b>＋</b><span>place</span></button>
    </nav>
    <nav class="rail-cats">
      <button class="rc ${S.rechercheOuverte ? 'actif' : ''}" data-a="chercher-article"><i>🔍</i><span>Recherche</span></button>
      ${cats.map(k => { const nb = nbCat(k); return html`<button class="rc ${!q && actif === k.id ? 'actif' : ''}" style="--c:${k.couleur}" data-a="cat" data-id="${k.id}"><i class="${k.logo ? 'avec-logo' : ''}">${logoCat(k)}</i><span>${k.nom}</span>${nb ? html`<b class="nb">${nb}</b>` : ''}</button>`; })}
    </nav>
    ${tel ? html`<nav class="bascule-tel"><button class="${S.ongletTel === 'carte' ? 'actif' : ''}" data-a="onglet-tel" data-o="carte">Carte</button>
      <button class="${S.ongletTel === 'note' ? 'actif' : ''}" data-a="onglet-tel" data-o="note">Note · ${eur(totalAffiche())}</button></nav>` : ''}
  </main>`;
}

function vueService() {
  const c = S.vue === 'commande' ? S.cmd : null;
  const planLarge = !c && S.modeSalle === 'plan';
  return topbar() + html`${bandeaux()}<main class="service commande2 ${c ? 'avec-cmd' : 'sans-cmd'} ${planLarge ? 'plan-large' : ''}">
    ${brut(colonneSalle(c, planLarge))}
    ${planLarge ? '' : brut(teteProduits(c) + grilleProduits(c))}
    ${brut(c ? colonneTicket(c) : colonneAccueil())}
    ${brut(barreActions(c))}
  </main>`;
}

function colonneSalle(c, planLarge) {
  const onglets = ongletsSalles();
  const salleId = salleCourante(onglets, false);
  const parTable = parTableActuel();
  const sansTable = S.commandes.filter(x => !x.table_id);
  const tables = S.init.tables.filter(t => tableDansSalle(t, salleId)).sort(triNum);
  return html`<aside class="col-salle mp-carte">
    <div class="col-titre">${icone('table')}<h2>Plan de salle</h2><span class="espace"></span>
      ${c ? '' : html`<div class="bascule-mode"><button class="${planLarge ? '' : 'actif'}" data-a="mode-salle" data-m="liste">Tables</button><button class="${planLarge ? 'actif' : ''}" data-a="mode-salle" data-m="plan">Plan</button></div>`}
    </div>
    <div class="segment-salles">
      ${onglets.map(s => {
        const n = S.init.tables.filter(t => tableDansSalle(t, s.id) && parTable[t.id]).length;
        return html`<button class="onglet ${s.id === salleId ? 'actif' : ''}" data-a="salle" data-s="${s.id}">${icone(iconeSalle(s.nom))}<span>${s.nom}</span>${n ? html`<b class="compteur">${n}</b>` : ''}</button>`;
      })}</div>
    <div class="salle-outils"><label class="recherche">${icone('chercher')}<input id="recherche-table" inputmode="numeric" autocomplete="off" placeholder="N° de table" value="${S.recherche}"></label>
      <button class="mp-btn doux petit" data-a="comptoir">${icone('plus')}<span>Sans table</span></button></div>
    ${sansTable.length ? html`<div class="sans-table">${sansTable.map(x => html`<button class="puce-cmd etat-${etatCommande(x)} ${x.id === c?.id ? 'choisie' : ''}" data-a="ouvrir-cmd" data-id="${x.id}"><b>${x.libelle || 'Comptoir'}</b> ${eur(x.total)}</button>`)}</div>` : ''}
    ${brut(planLarge ? planSalle(onglets.find(o => o.id === salleId), parTable, c) : grilleTables(tables, parTable, c))}
    <div class="legende-mp"><span><i class="l-libre"></i>Libre</span><span><i class="l-occupee"></i>Occupée</span><span><i class="l-addition"></i>En attente de règlement</span></div>
  </aside>`;
}

// Tables en grille (colonne étroite) : grandes cases faciles à toucher, appui long pour déplacer ou réunir
function grilleTables(tables, parTable, c) {
  if (!tables.length) return '<p class="muted vide">Aucune table dans cette salle. Le plan se crée depuis l\'espace gérant (ordinateur).</p>';
  return html`<div class="grille-tables" id="liste-tables">${tables.map(t => {
    const x = parTable[t.id]; const attente = suiteEnAttente(x);
    return html`<button class="t tg etat-${etatCommande(x)} ${c?.table_id === t.id ? 'choisie' : ''}" data-a="table" data-id="${t.id}" data-nom="${String(t.nom).toLowerCase()}">
      <b>${nomTable(t.nom)}</b><small class="cv">${icone('personne')}${x ? x.couverts || '–' : t.places}</small>
      ${x ? html`<span class="m">${eur(x.total)}</span>` : resaDeTable(t) ? html`<em class="resa-t">${resaDeTable(t).heure} ${resaDeTable(t).nom}</em>` : ''}${brut(pastilleTable(x))}
    </button>`;
  })}</div>`;
}

// Plan réel (dessiné dans l'espace gérant), mis à l'échelle de la zone
// Chaises autour d'une table, réparties selon sa forme et son nombre de places
function chaises(t) {
  const n = Math.max(1, Math.min(16, Number(t.places) || 2));
  const W = Number(t.largeur) || 80, H = Number(t.hauteur) || 80, ch = Math.max(16, Math.min(26, Math.min(W, H) * .3)), ecart = 4;
  const pos = [];
  if (t.forme === 'rond') {
    const rx = W / 2 + ch / 2 + ecart, ry = H / 2 + ch / 2 + ecart;
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; pos.push([W / 2 + rx * Math.cos(a), H / 2 + ry * Math.sin(a), a * 180 / Math.PI + 90]); }
  } else {
    // en priorité sur les grands côtés, puis aux bouts
    const horizontal = W >= H;
    let bouts = n > 4 || (n % 2 === 1) ? Math.min(2, n % 2 === 1 ? 1 : 2) : 0;
    if (n <= 2) bouts = 0;
    const parCote = Math.ceil((n - bouts) / 2), autreCote = n - bouts - parCote;
    const long = horizontal ? W : H;
    const place = (k, total, cote) => {
      for (let i = 0; i < total; i++) {
        const p = long * (i + 1) / (total + 1);
        if (horizontal) pos.push(cote ? [p, H + ch / 2 + ecart, 180] : [p, -ch / 2 - ecart, 0]);
        else pos.push(cote ? [W + ch / 2 + ecart, p, 90] : [-ch / 2 - ecart, p, -90]);
      }
    };
    place(0, parCote, 0); place(0, autreCote, 1);
    for (let i = 0; i < bouts; i++) {
      if (horizontal) pos.push(i ? [W + ch / 2 + ecart, H / 2, 90] : [-ch / 2 - ecart, H / 2, -90]);
      else pos.push(i ? [W / 2, H + ch / 2 + ecart, 180] : [W / 2, -ch / 2 - ecart, 0]);
    }
  }
  return pos.map(([x, y, r]) => `<i class="chaise" style="left:${(x - ch / 2).toFixed(1)}px;top:${(y - ch / 2).toFixed(1)}px;width:${ch.toFixed(1)}px;height:${ch.toFixed(1)}px;transform:rotate(${r.toFixed(0)}deg)"></i>`).join('');
}

function planSalle(salle, parTable, c) {
  if (!salle) return '<p class="carte-msg">Aucune salle : crée ton plan de salle depuis l\'ordinateur (espace gérant › Plan de salle). Tu peux déjà encaisser sans table.</p>';
  const tables = S.init.tables.filter(t => tableDansSalle(t, salle.id));
  const decors = S.init.decors.filter(d => d.salle_id === salle.id);
  return html`<div class="zone-plan realiste" id="zone-plan"><div class="plan-cadre"><div class="plan" style="width:${salle.largeur}px;height:${salle.hauteur}px">
    ${decors.map(d => html`<div class="decor decor-${d.type}" style="left:${d.x}px;top:${d.y}px;width:${d.largeur}px;height:${d.hauteur}px"><span>${d.libelle}</span></div>`)}
    ${tables.map(t => html`<div class="chaises etat-${etatCommande(parTable[t.id])}" style="left:${t.x}px;top:${t.y}px;width:${t.largeur}px;height:${t.hauteur}px">${brut(chaises(t))}</div>`)}
    ${tables.map(t => {
      const x = parTable[t.id]; const attente = suiteEnAttente(x);
      return html`<button class="t forme-${t.forme} etat-${etatCommande(x)} ${c?.table_id === t.id ? 'choisie' : ''}" data-a="table" data-id="${t.id}" data-nom="${String(t.nom).toLowerCase()}"
        style="left:${t.x}px;top:${t.y}px;width:${t.largeur}px;height:${t.hauteur}px">
        <b>${nomTable(t.nom)}</b><small class="cv">👤 ${x ? x.couverts || '–' : t.places}</small>
        ${x ? html`<span class="m">${eur(x.total)}</span><small>${minutes(x.ouverte_le)}</small>${brut(pastilleTable(x))}` : resaDeTable(t) ? html`<em class="resa-t">${resaDeTable(t).heure} ${resaDeTable(t).nom}</em>` : ''}
      </button>`;
    })}
  </div></div></div>`;
}

// Recherche : masque les tables qui ne correspondent pas (grille) ou les estompe (plan)
function filtrerTables() {
  const q = S.recherche.trim().toLowerCase();
  app.querySelectorAll('[data-nom]').forEach(el => {
    const ok = !q || el.dataset.nom.startsWith(q);
    if (el.closest('.plan')) el.classList.toggle('estompee', !!q && !ok); else el.hidden = !ok;
  });
}

// Le plan est dessiné à sa taille réelle puis mis à l'échelle de l'écran
// Pour gagner de la place : on ne garde que la partie de la salle où il y a des tables (et le décor autour),
// et sur un écran en hauteur (téléphone) on tourne le plan d'un quart de tour s'il devient nettement plus grand.
// Les numéros des tables restent toujours à l'endroit.
const MARGE_PLAN = 36;   // chaises et ombres autour des tables
function ajusterPlan() {
  const zone = document.getElementById('zone-plan'); const cadre = zone?.querySelector('.plan-cadre'); const plan = zone?.querySelector('.plan');
  if (!plan) return;
  const W = plan.offsetWidth, H = plan.offsetHeight, bx0 = plan.clientLeft, by0 = plan.clientTop;
  const els = [...plan.querySelectorAll('.t, .decor')];
  let x1 = 0, y1 = 0, x2 = W, y2 = H;
  if (els.length) {
    x1 = Math.min(...els.map(e => e.offsetLeft)) + bx0 - MARGE_PLAN; y1 = Math.min(...els.map(e => e.offsetTop)) + by0 - MARGE_PLAN;
    x2 = Math.max(...els.map(e => e.offsetLeft + e.offsetWidth)) + bx0 + MARGE_PLAN; y2 = Math.max(...els.map(e => e.offsetTop + e.offsetHeight)) + by0 + MARGE_PLAN;
    if (x1 < bx0 + MARGE_PLAN) x1 = 0; if (y1 < by0 + MARGE_PLAN) y1 = 0;   // près du mur : on garde le mur
    if (x2 > W - bx0 - MARGE_PLAN) x2 = W; if (y2 > H - by0 - MARGE_PLAN) y2 = H;
  }
  const w = x2 - x1, h = y2 - y1;
  const dispoL = zone.clientWidth - 8, dispoH = zone.clientHeight - 8;
  const droit = Math.min(dispoL / w, dispoH / h), tourne = Math.min(dispoL / h, dispoH / w);
  const pivote = tourne > droit * 1.2;
  const s = Math.max(0.2, Math.min(pivote ? tourne : droit, 2.5));
  plan.classList.toggle('pivote', pivote);
  plan.style.transform = pivote
    ? `translate(0px, ${w * s}px) rotate(-90deg) scale(${s}) translate(${-x1}px, ${-y1}px)`
    : `scale(${s}) translate(${-x1}px, ${-y1}px)`;
  cadre.style.width = `${(pivote ? h : w) * s}px`; cadre.style.height = `${(pivote ? w : h) * s}px`;
}

// ------------------------------------------------------------------ Produits (tablette et téléphone)
const suiteDe = a => (S.suiteForcee != null ? S.suiteForcee : (S.init.categories.find(k => k.id === a.categorie)?.suite ?? 0));

function totalAffiche() {
  return arrondi((S.cmd?.total || 0) + S.attente.reduce((s, a) => s + a.prix * a.quantite, 0));
}

// Logo d'une catégorie : image (envoyée dans l'espace gérant), emoji, ou à défaut la première lettre
function logoCat(k) {
  const l = k.logo || '';
  if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(l)) return brut(`<img src="${esc(l)}" alt="">`);
  return l || (k.nom || '?').slice(0, 1);
}

// Prochaine suite envoyée mais pas encore réclamée (raccourci « Réclamer »)
// Gros bouton en bas à droite de la carte : « Envoyer » s'il reste des articles à envoyer, sinon « Réclamer » la suite suivante
function boutonEnvoi(c, nonEnvoyes, aReclamer) {
  const n = c.lignes.filter(l => !l.envoye && l.destination !== 'aucune').reduce((t, l) => t + Number(l.quantite || 1), 0)
    + S.attente.filter(a => a.destination !== 'aucune').reduce((t, a) => t + a.quantite, 0);
  const b = nonEnvoyes ? html`<button class="envoi-gros envoyer" data-a="envoyer"><i>🍳</i><span><b>Envoyer</b><small>${n} article${n > 1 ? 's' : ''} à envoyer</small></span></button>`
    : aReclamer != null ? (() => {
      const ls = c.lignes.filter(l => Number(l.suite) === aReclamer && l.envoye && !l.reclame);
      const nb = ls.reduce((t, l) => t + Number(l.quantite || 1), 0);
      const noms = [...new Set(ls.map(l => l.libelle))].join(', ');
      return html`<button class="envoi-gros reclamer" data-a="reclamer-suivante"><i>📣</i><span><b>Réclamer la suite ${aReclamer}</b><small>${nb} article${nb > 1 ? 's' : ''} · ${noms.length > 42 ? noms.slice(0, 40) + '…' : noms}</small></span></button>`; })()
    : html`<button class="envoi-gros fait" disabled><i>✓</i><span><b>Tout est parti</b><small>rien à envoyer</small></span></button>`;
  return html`<div class="envoi-zone">${b}</div>`;
}
function suiteAReclamer(c = S.cmd) {
  const s = (c?.lignes || []).filter(l => l.envoye && !l.reclame && Number(l.suite) >= 1).map(l => Number(l.suite));   // suite 1, puis 2, 3…
  return s.length ? Math.min(...s) : null;
}

function libOptions(opts) { return (opts || []).map(o => o.nom + (Number(o.prix) ? ` (+${nb2(o.prix)})` : '')).join(', '); }

// Nombre de chaque article déjà sur la note (affiché sur les cases)
function comptes() {
  const n = {};
  for (const l of S.cmd?.lignes || []) if (l.article) n[l.article] = (n[l.article] || 0) + l.quantite;
  for (const a of S.attente) n[a.article] = (n[a.article] || 0) + a.quantite;
  return n;
}

function categoriesCarte() {
  const cats = [...(S.formules.length ? [{ id: '__formules', nom: 'Formules', couleur: '#c8a45c' }] : []), ...S.init.categories];
  if (S.init.articles.some(a => !a.categorie)) cats.push({ id: '', nom: 'Divers', couleur: '#8FA58A' });
  return cats.filter(k => k.id === '__formules' || S.init.articles.some(a => (a.categorie || '') === k.id));
}
function categorieActive(cats) {
  return cats.some(k => k.id === S.categorie) ? S.categorie : cats[0]?.id ?? null;
}

function ongletsCategories(cats, actif, n) {
  return html`${cats.map(k => {
    const nb = S.init.articles.filter(a => (a.categorie || '') === k.id).reduce((t, a) => t + (n[a.id] || 0), 0);
    return html`<button class="cat-mp ${!S.rechercheArticle && actif === k.id ? 'actif' : ''}" style="--c:${k.couleur || '#8FA58A'}" data-a="cat" data-id="${k.id}">
      <i class="${/^data:image/.test(k.logo || '') ? 'img' : ''}">${logoCat(k)}</i><span>${k.nom}</span>${nb ? html`<b class="nb">${nb}</b>` : ''}</button>`;
  })}`;
}

function teteProduits(c) {
  const cats = categoriesCarte();
  return html`<div class="col-produits-tete">
    <div class="col-titre">${icone('fourchette')}<h2>Prise de commande</h2><span class="espace"></span>
      ${S.rechercheOuverte ? html`<label class="recherche-art">${icone('chercher')}<input id="recherche-article" placeholder="Chercher un produit" value="${S.rechercheArticle || ''}" autocomplete="off"><button class="mp-icone petit" data-a="fermer-recherche" aria-label="Fermer">${icone('fermer')}</button></label>`
        : html`<button class="mp-icone" data-a="chercher-article" aria-label="Chercher un produit">${icone('chercher')}</button>`}
    </div>
    <nav class="cats-mp">${ongletsCategories(cats, categorieActive(cats), comptes())}</nav>
  </div>`;
}

// Grille des produits : la catégorie choisie, ou tous les produits qui correspondent à la recherche
function grilleProduits(c) {
  const n = comptes();
  const cats = categoriesCarte();
  const actif = categorieActive(cats);
  const q = (S.rechercheArticle || '').trim().toLowerCase();
  const catDe = a => cats.find(k => k.id === (a.categorie || '')) || {};
  const tuile = a => {
      const k = catDe(a); const nb = n[a.id] || 0; const st = S.stockArt?.[a.id];
      const epuise = st && st.reste <= 0; const photo = S.photos[a.id];
      return html`<button class="tuile pcarte ${nb ? 'choisie' : ''} ${epuise ? 'epuise' : ''} ${photo ? 'avec-photo' : ''}" style="--c:${a.couleur || k.couleur || '#8FA58A'}" data-a="art" data-id="${a.id}">
        <span class="p-photo">${photo ? html`<img src="${photo}" alt="" loading="lazy" decoding="async">` : html`<i>${logoCat(k.id != null ? k : { nom: a.nom })}</i>`}</span>
        <span class="p-info"><span class="t-nom">${a.nom}</span><span class="t-prix">${a.options?.length ? html`<small>options</small>` : ''}${prixHH(a) != null ? html`<s>${eur(a.prix)}</s> <b class="hh">${eur(prixHH(a))}</b>` : eur(a.prix)}</span></span>
        ${nb ? html`<b class="nb">${nb}</b>` : ''}
        ${st ? html`<i class="t-stock ${epuise ? 'zero' : st.alerte || st.reste <= 5 ? 'bas' : 'ok'}">${epuise ? 'Épuisé' : st.alerte || st.reste <= 5 ? 'Reste ' + st.reste : 'Disponible'}</i>` : ''}
      </button>`;
  };
  // Recherche : les produits trouvés ; sinon toute la carte, catégorie par catégorie (une catégorie touchée fait défiler jusqu'à elle)
  const trouves = q ? S.init.articles.filter(a => a.nom.toLowerCase().includes(q)) : [];
  const sections = q ? '' : cats.map(k => {
    if (k.id === '__formules') return S.formules.length ? html`<h4 class="sec" id="sec-__formules" style="--c:#c8a45c"><i></i>Formules</h4>${brut(grilleFormules(c, true))}` : '';
    const arts = S.init.articles.filter(a => (a.categorie || '') === k.id);
    return arts.length ? html`<h4 class="sec" id="sec-${k.id || 'divers'}" style="--c:${k.couleur || '#8FA58A'}"><i></i>${k.nom}</h4><div class="grille-produits">${arts.map(tuile)}</div>` : '';
  }).join('');
  return html`<section class="produits" id="produits" data-cle="${c?.id || '-'}|${q}|${Object.keys(S.photos).length}">
    ${c ? '' : html`<div class="indice">${icone('table')}<span>Touchez une table pour commencer la commande, ouvrez une <button class="lien" data-a="comptoir">vente sans table</button>, ou scannez la <button class="lien" data-a="carte-client">carte d'un client</button>.</span></div>`}
    ${q ? html`<div class="grille-produits">${trouves.map(tuile)}</div>` : brut(sections)}
    ${brut(q && !trouves.length ? '<p class="muted vide">Aucun produit trouvé.</p>' : !q && !sections ? '<p class="muted vide">Aucun produit sur la carte.</p>' : '')}
  </section>`;
}

// ------------------------------------------------------------------ Formules (menus) : on choisit un plat par étape, la base répartit le prix
function grilleFormules(c, interieur = false) {
  const grille = html`<div class="grille-produits">${S.formules.map(f => html`<button class="tuile pcarte formule ${f.dispo ? '' : 'epuise'}" style="--c:${f.couleur || '#c8a45c'}" data-a="formule" data-id="${f.id}">
      <span class="p-photo"><i>${f.nom.slice(0, 1)}</i></span>
      <span class="p-info"><span class="t-nom">${f.nom}</span><span class="t-prix">${eur(f.prix)}</span></span>
      <i class="t-stock ${f.dispo ? 'ok' : 'zero'}">${f.dispo ? f.etapes.map(e => e.nom).join(' + ') : f.horaires ? 'Servie ' + f.horaires : 'Pas maintenant'}</i>
    </button>`)}</div>`;
  if (interieur) return grille;
  return html`<section class="produits" id="produits" data-cle="${c?.id || '-'}|formules">
    <div class="grille-produits">${S.formules.map(f => html`<button class="tuile pcarte formule ${f.dispo ? '' : 'epuise'}" style="--c:${f.couleur || '#c8a45c'}" data-a="formule" data-id="${f.id}">
      <span class="p-photo"><i>${f.nom.slice(0, 1)}</i></span>
      <span class="p-info"><span class="t-nom">${f.nom}</span><span class="t-prix">${eur(f.prix)}</span></span>
      <i class="t-stock ${f.dispo ? 'ok' : 'zero'}">${f.dispo ? f.etapes.map(e => e.nom).join(' + ') : f.horaires ? 'Servie ' + f.horaires : 'Pas maintenant'}</i>
    </button>`)}</div>
    ${brut(!S.formules.length ? '<p class="muted vide">Aucune formule : elles se créent dans l\'espace gérant (Carte › Formules).</p>' : '')}
  </section>`;
}
async function choisirFormule(id) {
  const f = S.formules.find(x => x.id === id);
  if (!f) return;
  if (!S.cmd || S.vue !== 'commande') return toast('Choisis d\'abord une table (ou « Sans table »).', 'err');
  if (!f.dispo) return toast(`La formule « ${f.nom} » n'est pas proposée à cette heure-ci.`, 'err');
  const choix = {}, cle = nouvelleCle();
  const nomArt = aid => S.init.articles.find(a => a.id === aid)?.nom || '?';
  const m = modale('', { large: true });
  const dessiner = () => {
    m.innerHTML = html`<h2>${f.nom} · ${eur(f.prix)}</h2>
      ${f.etapes.map(e => html`<h3 class="titre-section">${e.nom}${e.obligatoire ? '' : ' (facultatif)'}</h3>
        <div class="choix-formule">${e.articles.map(aid => html`<button class="puce ${choix[e.id] === aid ? 'actif' : ''}" data-e="${e.id}" data-art="${aid}">${nomArt(aid)}</button>`)}
          ${e.obligatoire ? '' : html`<button class="puce ${!choix[e.id] ? 'actif' : ''}" data-e="${e.id}" data-art="">Sans</button>`}</div>`)}
      <p class="muted small">Le prix de la formule est réparti sur les plats choisis ; chaque plat part en cuisine avec sa suite.</p>
      <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary" data-ok ${brut(f.etapes.every(e => !e.obligatoire || choix[e.id]) ? '' : 'disabled')}>Ajouter la formule</button></div>`;
  };
  dessiner();
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-e]');
    if (b) { if (b.dataset.art) choix[b.dataset.e] = b.dataset.art; else delete choix[b.dataset.e]; return dessiner(); }
    if (!e.target.closest('[data-ok]')) return;
    try {
      await vider();
      const c = await appel('caisse_ajouter_formule', { p_commande: S.cmd.id, p_formule: f.id,
        p_choix: Object.entries(choix).map(([etape, article], i) => ({ etape, article, place: S.place || 0, cle: i ? null : cle })) });
      m.fermer(); S.version++; majCommande(c); toast(`${f.nom} ajoutée`);
    } catch (err) { toast(err.message, 'err'); }
  });
}

// ------------------------------------------------------------------ Allergies de la table (en tête des bons cuisine et bar)
function allergenesTable() {
  const c = S.cmd; if (!c) return;
  const choisis = new Set(c.allergies || []);
  const m = modale(html`<h2>Allergies · ${titreCmd(c)}</h2>
    <p class="muted">Touche les allergies annoncées par les clients : elles s'affichent en rouge en tête de chaque bon, en cuisine et au bar.</p>
    <div class="grille-allergenes">${Object.entries(ALLERGENES).map(([k, v]) => html`<button class="puce ${choisis.has(k) ? 'actif danger' : ''}" data-k="${k}">${v}</button>`)}</div>
    <label>Précision (place, plat, intolérance…)<input name="note" maxlength="120" value="${c.allergies_note || ''}" placeholder="Ex. : P2, allergie sévère ; P3 sans lactose"></label>
    <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary" data-ok>Enregistrer</button></div>`);
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-k]');
    if (b) { choisis.has(b.dataset.k) ? choisis.delete(b.dataset.k) : choisis.add(b.dataset.k); b.classList.toggle('actif'); b.classList.toggle('danger'); return; }
    if (!e.target.closest('[data-ok]')) return;
    try {
      const r = await appel('caisse_commande_allergies', { p_commande: c.id, p_liste: [...choisis], p_note: m.querySelector('[name=note]').value });
      m.fermer(); majCommande(r); toast(choisis.size || r.allergies_note ? 'Allergies notées : elles sont sur les bons' : 'Allergies retirées');
    } catch (err) { toast(err.message, 'err'); }
  });
}

// ------------------------------------------------------------------ Réservations (carnet du jour, clients des Fidèles)
const isoJour = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const STATUTS_RESA = { demande: 'À confirmer', prevue: 'Prévue', arrivee: 'Installée', annulee: 'Annulée', absent: 'Absent', refusee: 'Refusée' };
async function ecranReservations(jour = isoJour(new Date())) {
  let liste = [];
  try { liste = await appel('caisse_reservations_liste', { p_debut: jour, p_fin: jour }) || []; }
  catch (e) { return toast(/caisse_reservations_liste/.test(e.message) ? 'Réservations : mise à jour de la base à faire (caisse_v28.sql).' : e.message, 'err'); }
  const d = new Date(jour + 'T12:00:00');
  const couverts = liste.filter(r => !['annulee', 'absent', 'refusee', 'demande'].includes(r.statut)).reduce((t, r) => t + r.couverts, 0);
  const m = modale(html`<div class="resa-tete"><button class="rond" data-j="-1" aria-label="Jour précédent">‹</button>
      <div><h2>Réservations</h2><small class="muted">${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} · ${couverts} couvert${couverts > 1 ? 's' : ''}</small></div>
      <button class="rond" data-j="1" aria-label="Jour suivant">›</button></div>
    ${(S.demandes || []).length ? html`<div class="demandes-site">🌐 <b>Demandes du site à confirmer :</b> ${S.demandes.map(x => html`<button class="puce mini" data-aller="${x.jour}">${new Date(x.jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${x.heure} · ${x.nom} (${x.couverts})</button>`)}</div>` : ''}
    <div class="liste-resa">${liste.length ? liste.map(r => html`<div class="resa ${r.statut}">
        <div class="h">${r.heure}</div>
        <div class="q">${r.statut === 'demande' ? html`<span class="puce mini danger">🌐 Site · à confirmer</span> ` : ''}<b>${r.nom}</b> · ${r.couverts} pers.${r.table ? ' · T' + r.table : ''}${r.fidele ? html` <span class="puce mini">⭐ ${r.client_prenom || 'Fidèle'}</span>` : ''}
          ${r.allergies?.length || r.allergies_note ? html`<small class="alerte-txt">⚠️ ${[...(r.allergies || []).map(a => ALLERGENES[a] || a), r.allergies_note].filter(Boolean).join(', ')}</small>` : ''}
          ${r.notes ? html`<small>${r.notes}</small>` : ''}${r.telephone ? html`<small>${r.telephone}${r.email ? ' · ' + r.email : ''}</small>` : ''}</div>
        <div class="b">${r.statut === 'demande' ? html`<button class="btn primary petit" data-confirmer="${r.id}">Confirmer</button><button class="btn petit" data-refuser="${r.id}">Refuser</button>`
          : r.statut === 'prevue' ? html`<button class="btn primary petit" data-installer="${r.id}">Installer</button><button class="btn petit" data-modifier="${r.id}">Modifier</button>`
          : html`<span class="etat-resa">${STATUTS_RESA[r.statut]}</span>`}</div></div>`) : brut('<p class="muted">Aucune réservation ce jour-là.</p>')}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-nouvelle>＋ Nouvelle réservation</button></div>`, { large: true });
  m.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.aller) { m.fermer(); return ecranReservations(b.dataset.aller); }
    if (b.dataset.j) { m.fermer(); const n = new Date(d); n.setDate(n.getDate() + Number(b.dataset.j)); return ecranReservations(isoJour(n)); }
    if (b.dataset.nouvelle != null) { m.fermer(); return formulaireResa({ jour }); }
    if (b.dataset.modifier) { m.fermer(); return formulaireResa(liste.find(r => r.id === b.dataset.modifier)); }
    if (b.dataset.installer) { m.fermer(); return installerResa(b.dataset.installer); }
    if (b.dataset.confirmer || b.dataset.refuser) {
      const r = liste.find(x => x.id === (b.dataset.confirmer || b.dataset.refuser));
      if (b.dataset.refuser && !(await confirmer(`Refuser la demande de ${r.nom} ? Pensez à le prévenir${r.telephone ? ' au ' + r.telephone : ''}.`, { ok: 'Refuser', danger: true }))) return;
      try {
        await appel('caisse_reservation_statut', { p_resa: r.id, p_statut: b.dataset.confirmer ? 'prevue' : 'refusee' });
        toast(b.dataset.confirmer ? `Confirmée ✓ · prévenez ${r.nom}${r.telephone ? ' (' + r.telephone + ')' : ''}` : 'Demande refusée');
        m.fermer(); chargerResas().then(rendre); ecranReservations(jour);
      } catch (err) { toast(err.message, 'err'); }
    }
  });
}
// ------------------------------------------------------------------ Retraits de la boutique du site (payés en ligne)
// « Remettre » enregistre la vente dans la caisse (ticket ordinaire, règlement « Autre » = payé en ligne) : chaîne fiscale inchangée.
async function ecranRetraits() {
  await chargerRetraits();
  if (S.retraits == null) return toast('Boutique du site : mise à jour de la base à faire (boutique_v1.sql).', 'err');
  const l = S.retraits;
  const auj = isoJour(new Date());
  const ET = { payee: 'Payée · à préparer', prete: 'Prête', remise: 'Remise' };
  const m = modale(html`<h2>Retraits boutique</h2><p class="muted small">Commandes payées en ligne sur le site, à remettre au client.</p>
    <div class="liste-resa">${l.length ? l.map(c => html`<div class="resa ${c.statut === 'remise' ? 'arrivee' : 'prevue'}">
        <div class="h">${c.retrait_jour === auj ? c.retrait_heure : brut(`${new Date(c.retrait_jour + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}<br>${c.retrait_heure}`)}</div>
        <div class="q"><b>n°${c.numero} · ${c.nom}</b> · ${eur(c.total)}${c.contient_vin ? html` <span class="puce mini danger">🍷 Vin : pièce d'identité</span>` : ''}
          <small>${c.lignes.map(x => `${x.quantite} × ${x.nom}`).join(' · ')}</small>
          ${c.note ? html`<small>« ${c.note} »</small>` : ''}${c.telephone ? html`<small>${c.telephone}</small>` : ''}
          ${c.a_verifier ? html`<small class="alerte-txt">⚠️ ${c.a_verifier}</small>` : ''}</div>
        <div class="b">${c.statut === 'payee' ? html`<button class="btn petit" data-prete="${c.id}">Prête</button>` : ''}
          ${c.statut === 'payee' || c.statut === 'prete' ? html`<button class="btn primary petit" data-remettre="${c.id}">Remettre</button>` : html`<span class="etat-resa">${ET[c.statut] || c.statut}${c.remise_par ? ' · ' + c.remise_par : ''}</span>`}</div></div>`)
      : brut('<p class="muted">Aucune commande à remettre.</p>')}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.prete) {
      try { await appel('caisse_boutique_prete', { p_id: b.dataset.prete }); m.fermer(); ecranRetraits(); } catch (err) { toast(err.message, 'err'); }
    }
    if (b.dataset.remettre) {
      const c = l.find(x => x.id === b.dataset.remettre);
      let age = false;
      if (c.contient_vin) {
        age = await new Promise(ok => {
          const q = modale(html`<p class="question">🍷 Cette commande contient de l'alcool.<br>Vérifie la <b>pièce d'identité</b> : le client doit avoir <b>18 ans ou plus</b>.</p>
            <p class="small muted">Vente interdite aux mineurs (art. L3342-1 du Code de la santé publique). S'il ne peut pas prouver son âge, ne remets pas le vin et préviens le gérant (remboursement).</p>
            <div class="actions"><button class="btn" data-non>Pas de pièce d'identité</button><button class="btn primary" data-oui>J'ai vérifié : 18 ans ou plus</button></div>`, { onClose: () => ok(false) });
          q.querySelector('[data-oui]').onclick = () => { q.closest('.modale-fond').remove(); ok(true); };
          q.querySelector('[data-non]').onclick = () => q.fermer();
        });
        if (!age) return;
      } else if (!(await confirmer(`Remettre la commande n°${c.numero} à ${c.nom} ? La vente (${eur(c.total)}, payée en ligne) est enregistrée dans la caisse.`, { ok: 'Remettre' }))) return;
      try {
        await appel('caisse_boutique_remettre', { p_id: c.id, p_age_verifie: age });
        toast(`Remise ✓ · vente enregistrée en caisse (payée en ligne)`);
        m.fermer(); rafraichir(); ecranRetraits();
      } catch (err) { toast(err.message, 'err'); }
    }
  });
}
function formulaireResa(r = {}) {
  const sel = new Set(r.allergies || []);
  let fidele = r.fidele ? { jeton: r.client_jeton, prenom: r.client_prenom } : null;
  const tables = [...S.init.tables].sort(triNum);
  const m = modale(html`<h2>${r.id ? 'Modifier la réservation' : 'Nouvelle réservation'}</h2>
    <form class="form-resa">
      <div class="deux"><label>Jour<input type="date" name="jour" required value="${r.jour || isoJour(new Date())}"></label><label>Heure<input type="time" name="heure" required value="${r.heure || '20:00'}"></label></div>
      <label>Nom<input name="nom" maxlength="60" required value="${r.nom || ''}" autocomplete="off"></label>
      <div class="deux"><label>Téléphone<input name="telephone" type="tel" maxlength="20" value="${r.telephone || ''}"></label><label>Personnes<input name="couverts" type="number" min="1" max="99" required value="${r.couverts || 2}"></label></div>
      <div class="fidele-resa"><button type="button" class="btn petit" data-chercher>⭐ Chercher dans Les Fidèles</button><span class="fid-choisi">${fidele ? 'Fidèle : ' + (fidele.prenom || '') : ''}</span></div>
      <div class="resultats-fideles"></div>
      <label>Table<select name="table_id"><option value="">À choisir à l'arrivée</option>${tables.map(t => html`<option value="${t.id}" ${brut(t.id === r.table_id ? 'selected' : '')}>Table ${t.nom} (${t.places} pl.)</option>`)}</select></label>
      <label>Notes (occasion, placement…)<input name="notes" maxlength="300" value="${r.notes || ''}" placeholder="Ex. : anniversaire, près de la fenêtre, chaise bébé"></label>
      <p class="titre-section">Allergies annoncées <small class="muted">(effacées 2 jours après le repas)</small></p>
      <div class="grille-allergenes">${Object.entries(ALLERGENES).map(([k, v]) => html`<button type="button" class="puce ${sel.has(k) ? 'actif danger' : ''}" data-k="${k}">${v}</button>`)}</div>
      <label>Précision allergies<input name="allergies_note" maxlength="120" value="${r.allergies_note || ''}"></label>
      <p class="small muted">Nom et téléphone servent seulement à gérer la réservation ; ils sont effacés au bout d'un an.</p>
      <div class="actions">${r.id ? html`<button type="button" class="btn danger" data-statut="annulee">Annuler la résa</button><button type="button" class="btn" data-statut="absent">Pas venus</button>` : ''}
        <span class="espace"></span><button type="button" class="btn" data-fermer>Fermer</button><button class="btn primary">Enregistrer</button></div>
    </form>`, { large: true });
  const f = m.querySelector('form');
  m.addEventListener('click', async e => {
    const k = e.target.closest('[data-k]');
    if (k) { sel.has(k.dataset.k) ? sel.delete(k.dataset.k) : sel.add(k.dataset.k); k.classList.toggle('actif'); k.classList.toggle('danger'); return; }
    if (e.target.closest('[data-chercher]')) {
      const q = (f.telephone.value.replace(/\D/g, '').length >= 6 ? f.telephone.value : f.nom.value).trim();
      const zone = m.querySelector('.resultats-fideles');
      if (q.length < 3) return toast('Tape au moins 3 lettres du nom, ou le téléphone.', 'err');
      zone.innerHTML = '<div class="spinner"></div>';
      try {
        const l = await appel('caisse_fidele_chercher', { p_texte: q });
        zone.innerHTML = html`${(l || []).length ? l.map(x => html`<button type="button" class="puce" data-fid="${x.jeton}" data-prenom="${x.prenom}" data-nom="${x.nom}">⭐ ${x.prenom} ${x.nom}${x.tel_fin ? ' · …' + x.tel_fin : ''}${x.statut ? ' · ' + x.statut : ''}</button>`) : brut('<p class="muted small">Aucun client des Fidèles trouvé.</p>')}`;
      } catch (err) { zone.innerHTML = ''; toast(err.message.replace(/^FIDELITE: /, ''), 'err'); }
      return;
    }
    const fid = e.target.closest('[data-fid]');
    if (fid) {
      fidele = { jeton: fid.dataset.fid, prenom: fid.dataset.prenom };
      if (!f.nom.value.trim()) f.nom.value = (fid.dataset.prenom + ' ' + fid.dataset.nom).trim();
      m.querySelector('.fid-choisi').textContent = 'Fidèle : ' + fidele.prenom;
      m.querySelector('.resultats-fideles').innerHTML = '';
      try {
        const fc = await appel('caisse_fidele_fiche', { p_jeton: fidele.jeton });
        m.querySelector('.resultats-fideles').innerHTML = html`<div class="fiche-resa"><b>${fc.prenom} · ${fc.statut || ''}</b><small>${fc.points ?? 0} points${fc.visites_resa ? ' · ' + fc.visites_resa + ' visite(s) réservée(s)' : ''}${fc.abonnement?.actif ? ' · abonné café' : ''}</small>
          ${(fc.notes_resa || []).map(n => html`<small>${new Date(n.jour + 'T12:00:00').toLocaleDateString('fr-FR')} : ${n.notes}</small>`)}</div>`;
      } catch { /* fiche indisponible : la réservation reste possible */ }
      return;
    }
    const st = e.target.closest('[data-statut]');
    if (st && r.id) {
      try { await appel('caisse_reservation_statut', { p_resa: r.id, p_statut: st.dataset.statut }); m.fermer(); chargerResas().then(rendre); ecranReservations(r.jour); }
      catch (err) { toast(err.message, 'err'); }
    }
  });
  f.onsubmit = async e => {
    e.preventDefault();
    try {
      await appel('caisse_reservation_enregistrer', { p_resa: { id: r.id || null, jour: f.jour.value, heure: f.heure.value, nom: f.nom.value.trim(), telephone: f.telephone.value.trim(),
        couverts: Number(f.couverts.value), table_id: f.table_id.value || null, notes: f.notes.value.trim(), allergies: [...sel], allergies_note: f.allergies_note.value.trim(),
        client_jeton: fidele?.jeton || null, client_prenom: fidele?.prenom || null } });
      m.fermer(); toast('Réservation enregistrée'); chargerResas().then(rendre); ecranReservations(f.jour.value);
    } catch (err) { toast(err.message, 'err'); }
  };
}
async function installerResa(id) {
  if (!exigerService()) return;
  const r = S.resas.find(x => x.id === id) || (await appel('caisse_reservations_liste', { p_debut: isoJour(new Date()), p_fin: isoJour(new Date()) }).catch(() => [])).find(x => x.id === id);
  let table = r?.table_id || null;
  if (r && !table && S.init.tables.length) {
    const libres = S.init.tables.filter(t => !S.commandes.some(c => c.table_id === t.id)).sort(triNum);
    table = await new Promise(resolve => {
      const m = modale(html`<h2>Installer ${r.nom} (${r.couverts} pers.)</h2><p class="muted">Quelle table ?</p>
        <div class="choix-formule">${libres.map(t => html`<button class="puce" data-t="${t.id}">T${t.nom} · ${t.places} pl.</button>`)}<button class="puce" data-t="">Sans table</button></div>
        <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(undefined) });
      m.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) { resolve(b.dataset.t || null); m.closest('.modale-fond').remove(); } });
    });
    if (table === undefined) return;
  }
  try {
    const c = await appel('caisse_reservation_installer', { p_resa: id, p_table: table });
    chargerResas(); afficherCommande(c);
    toast(`${r?.nom || 'Réservation'} installée${texteAllergies(c) ? ' · ⚠️ allergies notées' : ''}`);
  } catch (e) { toast(e.message, 'err'); }
}
const resaDeTable = t => S.resas.find(r => r.statut === 'prevue' && r.table_id === t.id);

// ------------------------------------------------------------------ Ticket (colonne droite sur tablette, écran dédié sur téléphone)
function lignesAffichees(c) {
  return [...c.lignes.map(l => ({ ...l, type: 'ligne' })), ...S.attente.map((a, i) => ({ ...a, type: 'attente', i, libelle: a.nom, montant: a.prix * a.quantite, tva: S.init.articles.find(x => x.id === a.article)?.tva }))];
}

function etatTicket(c) {
  if (S.attente.length || c.lignes.some(l => !l.envoye && l.destination !== 'aucune')) return { cls: 'orange', txt: 'À envoyer' };
  if (c.addition_le || Number(c.regle) > 0) return { cls: 'orange', txt: 'En attente de règlement' };
  const s = suiteAReclamer(c);
  if (s != null) return { cls: 'sauge', txt: `${nomSuite(s)} en attente` };
  if (c.lignes.some(l => l.envoye)) return { cls: 'sauge', txt: 'En préparation' };
  return { cls: 'clair', txt: 'Nouvelle commande' };
}

// ------------------------------------------------------------------ Suivi des suites en couleurs
// À envoyer (jaune) → À réclamer (orange) → En cuisine (bleu) → Prêt (vert) → Servi (gris barré)
const ETATS_LIGNE = { a_envoyer: 'À envoyer', attente: 'À réclamer', cuisine: 'En cuisine', pret: 'Prêt', servi: 'Servi', sans: '' };
const ORDRE_ETATS = ['a_envoyer', 'attente', 'cuisine', 'pret', 'servi', 'sans'];
function etatLigne(l, c = S.cmd) {
  if (l.type === 'attente' || (!l.envoye && l.type === 'ligne')) return l.destination === 'aucune' ? 'sans' : 'a_envoyer';
  const s = S.suivi?.[c?.id]?.lignes?.[l.id];
  if (s && s !== 'a_envoyer' && !(s === 'attente' && l.reclame)) return s;   // suivi un peu en retard sur la note : la note fait foi
  if (l.destination === 'aucune') return 'sans';
  return l.reclame || Number(l.suite) === 0 ? 'cuisine' : 'attente';
}
// État d'un groupe de lignes : le plus « en retard » l'emporte (à envoyer, puis à réclamer…)
const etatGroupe = (lignes, c) => ORDRE_ETATS.find(e => lignes.some(l => etatLigne(l, c) === e)) || 'sans';
async function chargerSuivi() {
  if (!S.op || S.horsLigne) return;
  try {
    const v = await appel('caisse_suivi') || {};
    const change = JSON.stringify(v) !== JSON.stringify(S.suivi);
    S.suivi = v;
    if (change && !document.querySelector('.modale-fond, .enc3-fond') && (S.vue === 'salle' || S.vue === 'commande')) rendre();
  } catch { /* base pas encore en v31 : couleurs déduites de la note */ }
}
setInterval(chargerSuivi, 8000);
function friseSuites(c) {
  const toutes = lignesAffichees(c).filter(l => etatLigne(l, c) !== 'sans');
  const suites = [...new Set(toutes.map(l => Number(l.suite) || 0))].sort((a, b) => a - b);
  if (!suites.length) return '';
  return html`<div class="frise-suites">${suites.map((s, i) => {
    const e = etatGroupe(toutes.filter(l => (Number(l.suite) || 0) === s), c);
    return html`${i ? brut('<i class="fs-fl">›</i>') : ''}<span class="fs fs-${e}" title="${ETATS_LIGNE[e]}">${s === 0 ? 'Direct' : 'S' + s}<small>${ETATS_LIGNE[e]}</small></span>`;
  })}</div>`;
}

function ligneTicket(l) {
  const ref = l.type === 'ligne' ? brut(`data-id="${esc(l.id)}"`) : brut(`data-i="${l.i}"`);
  const details = brut(`${avecPlaces() && l.place ? `<em class="pl">P${esc(l.place)}</em>` : ''}`);
  const infos = [l.options?.length ? esc(libOptions(l.options)) : '', l.note ? esc(l.note) : ''].filter(Boolean);
  const remise = Number(l.remise) === 100 ? `<small class="offert">${esc(l.note && /abonnement|cadeau/i.test(l.note) ? l.note : 'Offert')}</small>`
    : Number(l.remise) ? `<small class="offert">Remise ${esc(nb2(l.remise).replace(',00', ''))} %</small>` : '';
  const etat = etatLigne(l);
  const statut = `<i class="st"></i>`;
  return html`<div class="ligne2 el-${etat} ${l.type === 'attente' ? 'attente' : ''} ${l.envoye ? 'envoyee' : ''}" data-type="${l.type}" ${ref}>
    ${l.formule ? html`<div class="stepper-mp formule" title="Plat d'une formule : touche le plat pour l'annuler"><b>F</b></div>`
      : html`<div class="stepper-mp"><button data-a="qte-moins" data-type="${l.type}" ${ref} aria-label="Retirer un">${icone('moins')}</button><b>${l.quantite}</b><button data-a="qte-plus" data-type="${l.type}" ${ref} aria-label="Ajouter un">${icone('plus')}</button></div>`}
    <button class="lib" data-a="${l.type}" ${ref}><span>${details}${l.libelle}</span>${infos.map(x => brut(`<small>• ${x}</small>`))}${brut(remise)}${ETATS_LIGNE[etat] ? html`<em class="badge-etat be-${etat}">${ETATS_LIGNE[etat]}</em>` : ''}</button>
    <span class="m">${eur(l.montant)}</span>${brut(statut)}
  </div>`;
}

// Lignes groupées par suite (Direct, Suite 1, Suite 2…) ; un bandeau choisit la suite des prochains articles
function blocLignes(c) {
  const toutes = lignesAffichees(c);
  if (!toutes.length) return html`<div class="ticket-vide">${icone('ticket')}<p>Le ticket est vide.<br><small>Touchez un produit pour l'ajouter.</small></p></div>`;
  const suites = [...new Set(toutes.map(l => Number(l.suite) || 0))].sort((a, b) => a - b);
  const plusieurs = suites.length > 1 || suites[0] > 0;
  return suites.map(s => {
    const lignes = toutes.filter(l => (Number(l.suite) || 0) === s);
    const e = etatGroupe(lignes, c);
    const enAttente = lignes.some(l => l.type === 'ligne' && etatLigne(l, c) === 'attente');
    return html`<div class="carte-suite cs-${e}">
      ${plusieurs ? html`<div class="tete-suite2"><b>${nomSuite(s)}</b>${ETATS_LIGNE[e] ? html`<small class="ts-etat">${ETATS_LIGNE[e]}</small>` : ''}<span class="espace"></span>${enAttente ? html`<button class="lien-suite reclame" data-a="reclamer" data-s="${s}">📣 Réclamer</button>` : ''}</div>` : ''}
      ${lignes.map(ligneTicket)}
    </div>`;
  }).join('');
}

// Suite des prochains articles (Auto = suite par défaut de la catégorie)
function choisirSuiteModale() {
  const m = modale(html`<h2>Envoi des prochains articles</h2><p class="muted">Auto : chaque produit part avec la suite de sa catégorie (entrées en Suite 1, plats en Suite 2…).</p>
    <div class="menu-actions">${[null, ...SUITES].map(s => html`<button data-s="${s == null ? 'auto' : s}" class="${S.suiteForcee === s ? 'actif' : ''}">${s == null ? 'Auto' : nomSuite(s)}${S.suiteForcee === s ? brut(' ' + ic('coche')) : ''}</button>`)}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`);
  m.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; S.suiteForcee = b.dataset.s === 'auto' ? null : Number(b.dataset.s); m.fermer(); rendre(); });
}

function choixSuiteBarre() {
  return html`<div class="suites-barre"><span>Envoi</span><button class="suite ${S.suiteForcee == null ? 'actif' : ''}" data-a="suite" data-s="auto">Auto</button>
    ${SUITES.map(s => html`<button class="suite ${S.suiteForcee === s ? 'actif' : ''}" data-a="suite" data-s="${s}">${nomSuite(s)}</button>`)}</div>`;
}

function barrePlaces(c) {
  return avecPlaces() ? html`<div class="places-barre">${[0, ...Array.from({ length: nbPlaces(c) }, (_, i) => i + 1)].map(p => html`<button class="suite place ${p === S.place ? 'actif' : ''}" data-a="place" data-p="${p}">${nomPlace(p)}</button>`)}<button class="suite place" data-a="place-plus" title="Ajouter une place">＋</button></div>` : '';
}

// Totaux : HT et TVA par taux (le prix affiché est TTC)
function totaux(c) {
  const parTaux = {};
  for (const l of lignesAffichees(c)) {
    const t = Number(l.tva ?? 10); const ttc = Number(l.type === 'ligne' ? l.montant : l.montant);
    parTaux[t] = (parTaux[t] || 0) + ttc;
  }
  const lignesTva = Object.entries(parTaux).filter(([, v]) => v > 0).map(([t, ttc]) => ({ t: Number(t), tva: arrondi(ttc - ttc / (1 + Number(t) / 100)) }));
  const ttc = totalAffiche();
  const ht = arrondi(ttc - lignesTva.reduce((s, x) => s + x.tva, 0));
  return html`<div class="tk-totaux">
    <div><span>Sous-total HT</span><span>${eur(ht)}</span></div>
    <div><span>TVA ${lignesTva.map(x => String(x.t).replace('.', ',') + ' %').join(' · ')}</span><span>${eur(lignesTva.reduce((t, x) => t + x.tva, 0))}</span></div>
    ${Number(c.regle) ? html`<div><span>Déjà réglé</span><span>− ${eur(c.regle)}</span></div>` : ''}
    <div class="tk-total"><span>${Number(c.regle) ? 'Reste TTC' : 'Total TTC'}</span><b>${eur(totalAffiche())}</b></div>
  </div>`;
}

const aEnvoyer = c => c.lignes.some(l => !l.envoye && l.destination !== 'aucune') || S.attente.some(a => a.destination !== 'aucune');
// Nom du client (carte des Fidèles) toujours visible sur la note : « Table 12 · Marc D. » ou « Marc D. »
const titreCmd = c => (c.table ? `Table ${c.table}${c.client ? ' · ' + c.client : ''}` : (c.client || c.libelle || 'Comptoir'));
const sousTitreCmd = c => [c.table_id || c.couverts ? `${c.couverts || 0} couvert${c.couverts > 1 ? 's' : ''}` : '', c.serveur].filter(Boolean).join(' · ');

function colonneTicket(c) {
  const et = etatTicket(c);
  return html`<aside class="col-ticket mp-carte">
    <button class="tk-tete" data-a="infos-cmd">${icone('table')}<span><b>${titreCmd(c)}</b><small>${sousTitreCmd(c)} · ${minutes(c.ouverte_le)}</small></span><i class="etat ${et.cls}">${et.txt}</i></button>
    ${c.client ? html`<button class="puce client" data-a="client">${icone('etoile')} Points fidélité</button>` : ''}
    ${texteAllergies(c) ? html`<button class="bandeau-allergies" data-a="allergenes">⚠️ Allergies : ${texteAllergies(c)}</button>` : ''}
    ${brut(barrePlaces(c))}
    <div class="lignes2">${brut(blocLignes(c))}</div>
    <div class="tk-ajout-ligne"><button class="tk-ajouter" data-a="ajouter-article">${icone('plus')}<span>Ajouter un article</span></button>
      <button class="tk-envoi ${S.suiteForcee != null ? 'force' : ''}" data-a="choisir-suite" title="Suite des prochains articles"><small>Envoi</small><b>${S.suiteForcee == null ? 'Auto' : nomSuite(S.suiteForcee)}</b></button></div>
    <div class="tk-actions">
      <button class="mp-btn contour" data-a="envoyer" ${brut(aEnvoyer(c) ? '' : 'disabled')}>${icone('toque')}<span>Envoyer cuisine</span></button>
      <button class="mp-btn contour" data-a="diviser" ${brut(c.lignes.length ? '' : 'disabled')}>${icone('diviser')}<span>Diviser</span></button>
      <button class="mp-btn contour" data-a="remise" ${brut(c.lignes.length ? '' : 'disabled')}>${icone('remise')}<span>Remise</span></button>
      <button class="mp-btn contour" data-a="plus">${icone('autres')}<span>Autres</span></button>
    </div>
    ${brut(totaux(c))}
  </aside>`;
}

// Colonne droite quand aucune table n'est choisie : le point sur le service
function colonneAccueil() {
  const occ = S.commandes.filter(c => c.table_id).length;
  const cv = S.commandes.reduce((t, c) => t + (Number(c.couverts) || 0), 0);
  const aRegler = S.commandes.filter(c => etatCommande(c) === 'addition');
  const enCours = arrondi(S.commandes.reduce((t, c) => t + Number(c.total || 0), 0));
  const miennes = S.commandes.filter(c => c.serveur_id === S.moi?.id);
  return html`<aside class="col-ticket col-accueil mp-carte">
    <div class="tk-tete statique">${icone('maison')}<span><b>Bonjour ${S.moi?.prenom || ''}</b><small>${horloge().j} · ${etatService().txt}</small></span></div>
    <div class="stats-mp">
      <div><b>${occ}<small>/${S.init.tables.length}</small></b><span>Tables occupées</span></div>
      <div><b>${cv}</b><span>Couverts</span></div>
      <div class="${aRegler.length ? 'orange' : ''}"><b>${aRegler.length}</b><span>À régler</span></div>
      <div class="${S.prets.length ? 'vert' : ''}"><b>${S.prets.length}</b><span>Prêts à servir</span></div>
    </div>
    <div class="tk-sous"><span>En cours</span><b>${eur(enCours)}</b></div>
    <h3 class="titre-section">Mes tables</h3>
    <div class="mes-tables">${miennes.length ? miennes.map(c => html`<button class="cmd-ligne etat-${etatCommande(c)}" data-a="ouvrir-cmd" data-id="${c.id}"><b>${titreCmd(c)}</b><small>${c.couverts || 0} cvt · ${minutes(c.ouverte_le)}</small><span>${eur(c.total)}</span></button>`)
      : brut('<p class="muted petit-texte">Aucune table ouverte à ton nom.</p>')}</div>
    <button class="mp-btn doux large" data-a="comptoir">${icone('plus')}<span>Vente sans table</span></button><button class="mp-btn doux large" data-a="carte-client">📷<span>Carte client</span></button>
  </aside>`;
}

function barreActions(c) {
  const s = c ? suiteAReclamer(c) : null;
  const dis = x => brut(x ? '' : 'disabled');
  return html`<footer class="barre-actions">
    <button class="mp-btn clair retour" data-a="retour" ${dis(c)}>${icone('retour')}<span>Retour</span></button>
    <button class="mp-btn primaire" data-a="envoyer" ${dis(c && aEnvoyer(c))}>${icone('envoyer')}<span>Envoyer</span></button>
    <button class="mp-btn clair ${s != null ? 'a-reclamer' : ''}" data-a="reclamer-suivante" ${dis(s != null)}>${icone('toque')}<span>${s != null ? 'Réclamer ' + nomSuite(s) : 'Cuisine'}</span></button>
    <button class="mp-btn clair ${c?.addition_le ? 'addition-faite' : ''}" data-a="addition" ${dis(c?.lignes.length)}>${icone('imprimer')}<span>Imprimer</span></button>
    <button class="mp-btn primaire encaisser" data-a="encaisser" ${dis(c && (totalAffiche() > 0 || c.lignes.length) && peut('encaisser'))}>${icone('carte')}<span>Encaisser</span></button>
  </footer>`;
}

// ------------------------------------------------------------------ Téléphone : un écran à la fois, navigation basse
const ONGLETS_TEL = [['salle', 'grille', 'Salle'], ['commandes', 'liste', 'Commandes'], ['caisse', 'caisse', 'Caisse'], ['plus', 'autres', 'Plus']];
function navBas() {
  const badge = { commandes: S.prets.length, caisse: S.commandes.filter(c => etatCommande(c) === 'addition').length };
  return html`<nav class="nav-bas">${ONGLETS_TEL.map(([k, i, l]) => html`<button class="${S.mob === k ? 'actif' : ''}" data-a="nav" data-o="${k}" aria-current="${S.mob === k ? 'page' : 'false'}">
    ${icone(i)}<span>${l}</span>${badge[k] ? html`<b class="badge">${badge[k]}</b>` : ''}</button>`)}</nav>`;
}

function vueMobile() {
  const corps = { commandes: mobAccueil, salle: mobSalle, caisse: mobCaisse, plus: mobPlus }[S.mob] || mobAccueil;
  return topbar() + html`${bandeaux()}<main class="mob mob-${S.mob}">${brut(corps())}</main>` + navBas();
}

// Écran 1 : accueil (commandes du serveur, prêts à servir)
function mobAccueil() {
  const occ = S.commandes.filter(c => c.table_id).length;
  const aRegler = S.commandes.filter(c => etatCommande(c) === 'addition').length;
  const miennes = S.commandes.filter(c => c.serveur_id === S.moi?.id);
  const autres = S.commandes.filter(c => c.serveur_id !== S.moi?.id);
  const carteCmd = c => html`<button class="cmd-ligne etat-${etatCommande(c)}" data-a="ouvrir-cmd" data-id="${c.id}"><b>${titreCmd(c)}</b><small>${c.couverts || 0} cvt · ${minutes(c.ouverte_le)}${c.serveur_id === S.moi?.id ? '' : ' · ' + c.serveur}</small><span>${eur(c.total)}</span></button>`;
  return html`<section class="mob-accueil">
    <div class="hero">
      <small>${horloge().j}</small><h1>Bonjour ${S.moi?.prenom || ''}</h1>
      <span class="mp-pilule service ${etatService().cls}"><i class="pt"></i><span>${etatService().txt}</span></span>
    </div>
    <div class="stats-mp">
      <div><b>${occ}<small>/${S.init.tables.length}</small></b><span>Tables occupées</span></div>
      <div class="${S.prets.length ? 'vert' : ''}"><b>${S.prets.length}</b><span>Prêts à servir</span></div>
      <div class="${aRegler ? 'orange' : ''}"><b>${aRegler}</b><span>En attente de règlement</span></div>
      <div><b>${S.commandes.length}</b><span>Commandes en cours</span></div>
    </div>
    ${S.prets.length ? html`<h3 class="titre-section">Prêts à servir</h3><div class="liste-prets">${S.prets.map(b => html`<div class="pret-bon"><div><b>${b.table === 'Comptoir' ? 'Comptoir' : 'Table ' + b.table}</b> <small class="muted">· ${nomPoste(b.poste)} · ${heure(b.pret_le)}</small>
        <p class="small">${b.lignes.map(l => `${l.quantite} × ${l.libelle}`).join(', ')}</p></div><button class="mp-btn primaire petit" data-a="servi" data-id="${b.id}">Servi ${icone('coche')}</button></div>`)}</div>` : ''}
    <h3 class="titre-section">Mes tables</h3>
    <div class="mes-tables">${miennes.length ? miennes.map(carteCmd) : brut('<p class="muted">Aucune table à ton nom. Ouvre une table depuis l\'onglet Salle.</p>')}</div>
    ${autres.length ? html`<h3 class="titre-section">Autres tables</h3><div class="mes-tables">${autres.map(carteCmd)}</div>` : ''}
    <div class="zone-pouce"><button class="mp-btn doux" data-a="comptoir">${icone('plus')}<span>Sans table</span></button><button class="mp-btn primaire" data-a="nav" data-o="salle">${icone('table')}<span>Ouvrir une table</span></button></div>
  </section>`;
}

// Écran 2 : tables en grille de deux colonnes, avec filtres
function mobSalle() {
  const onglets = ongletsSalles(); const parTable = parTableActuel();
  const f = S.filtreTel || 'toutes';
  const tables = S.init.tables.filter(t => (f === 'libres' ? !parTable[t.id] : f === 'occupees' ? !!parTable[t.id] : f === 'toutes' ? true : tableDansSalle(t, f))).sort(triNum);
  const filtres = [['toutes', 'Toutes'], ...onglets.map(s => [s.id, s.nom]), ['libres', 'Libres'], ['occupees', 'Occupées']];
  return html`<nav class="filtres-tel">${filtres.map(([k, l]) => html`<button class="onglet ${f === k ? 'actif' : ''}" data-a="filtre-tel" data-f="${k}">${l}</button>`)}</nav>
    <div class="grille-tel">${tables.map(t => {
      const c = parTable[t.id]; const e = etatCommande(c);
      return html`<button class="tm etat-${e}" data-a="table" data-id="${t.id}">
        <span class="tm-haut"><b>${nomTable(t.nom)}</b><i class="tm-etat" aria-label="${LIB_ETATS[e]}">${e === 'occupee' ? minutes(c.ouverte_le) : LIB_ETATS[e]}</i></span>
        <span class="tm-bas"><small>${icone('personne')}${c ? c.couverts || '–' : t.places}</small>${c ? html`<strong>${eur(c.total)}</strong>` : ''}</span>
      </button>`;
    })}</div>
    ${brut(tables.length ? '' : '<p class="muted vide">Aucune table.</p>')}
    <div class="zone-pouce seul"><button class="mp-btn doux large" data-a="comptoir">${icone('plus')}<span>Vente sans table</span></button><button class="mp-btn doux large" data-a="carte-client">📷<span>Carte client</span></button></div>`;
}

// Caisse : les tables à encaisser, puis les outils de caisse
function mobCaisse() {
  const liste = [...S.commandes].sort((a, b) => (etatCommande(b) === 'addition') - (etatCommande(a) === 'addition') || Number(b.total) - Number(a.total));
  return html`<h2 class="titre-ecran">Encaisser</h2>
    <div class="mes-tables">${liste.length ? liste.map(c => html`<div class="cmd-ligne etat-${etatCommande(c)} avec-bouton"><button class="cmd-ouvrir" data-a="ouvrir-cmd" data-id="${c.id}"><b>${titreCmd(c)}</b><small>${c.couverts || 0} cvt · ${c.serveur}${Number(c.regle) ? ' · réglé ' + eur(c.regle) : ''}</small></button>
        <span>${eur(c.total)}</span><button class="mp-btn primaire petit" data-a="encaisser-cmd" data-id="${c.id}" ${brut(peut('encaisser') && Number(c.total) > 0 ? '' : 'disabled')}>${icone('carte')}</button></div>`)
      : brut('<p class="muted">Aucune table à encaisser.</p>')}</div>
    <h3 class="titre-section">Caisse</h3>
    <div class="outils-liste">${outils().filter(o => ['tickets', 'tiroir', 'rapport-x', 'fermeture', 'ouvrir-caisse', 'aujourdhui'].includes(o.a)).map(ligneOutil)}</div>`;
}

function mobPlus() {
  return html`<h2 class="titre-ecran">Plus</h2><div class="outils-liste">${outils().map(ligneOutil)}</div>
    <footer class="pied-bistrot">${brut(piedDePage('caisse'))}</footer>`;
}

// Écrans 3 et 4 : prise de commande puis ticket
function vueCommandeTel() {
  const c = S.cmd;
  const n = S.attente.reduce((t, a) => t + a.quantite, 0) + c.lignes.reduce((t, l) => t + l.quantite, 0);
  const tete = (retour, droite) => html`<header class="tel-tete"><button class="mp-icone" data-a="${retour[0]}" ${brut(retour[1] ? `data-o="${retour[1]}"` : '')} aria-label="Retour">${icone('retour')}</button>
    <button class="tel-titre" data-a="infos-cmd"><b>${titreCmd(c)}</b><small>${sousTitreCmd(c)}</small></button>${brut(droite)}</header>`;
  if (S.ongletTel === 'note') {
    const envoi = aEnvoyer(c);
    return html`<main class="tel-ticket">
      ${brut(tete(['onglet-tel', 'carte'], `<button class="mp-icone ${c.client ? 'actif' : ''}" data-a="client" aria-label="Carte fidélité">${ic('etoile')}</button>`))}
      ${brut(barrePlaces(c))}
      ${brut(friseSuites(c))}
      <div class="lignes2">${brut(blocLignes(c))}</div>
      <div class="tk-ajout-ligne"><span class="muted small">Prochains articles</span><span class="espace"></span><button class="tk-envoi ${S.suiteForcee != null ? 'force' : ''}" data-a="choisir-suite"><small>Envoi</small><b>${S.suiteForcee == null ? 'Auto' : nomSuite(S.suiteForcee)}</b></button></div>
      ${brut(totaux(c))}
      <div class="barre-tel ticket">
        <div class="bt-ligne"><span>Total TTC</span><b>${eur(totalAffiche())}</b></div>
        <div class="bt-btns">
          <button class="mp-btn clair carre" data-a="plus" aria-label="Plus d'actions">${icone('autres')}</button>
          <button class="mp-btn doux" data-a="onglet-tel" data-o="carte">${icone('plus')}<span>Articles</span></button>
          ${envoi || !c.lignes.length ? html`<button class="mp-btn primaire" data-a="envoyer" ${brut(envoi ? '' : 'disabled')}>${icone('envoyer')}<span>Envoyer<span class="long"> cuisine</span></span></button>`
            : html`<button class="mp-btn primaire" data-a="encaisser" ${brut(peut('encaisser') ? '' : 'disabled')}>${icone('carte')}<span>Encaisser</span></button>`}
        </div>
      </div>
    </main>`;
  }
  const cats = categoriesCarte();
  return html`<main class="commande2 tel cmd-tel">
    ${brut(tete(['retour'], S.rechercheOuverte ? '' : `<button class="mp-icone" data-a="chercher-article" aria-label="Chercher">${ic('chercher')}</button>`))}
    <nav class="cats-mp tel">${S.rechercheOuverte ? html`<label class="recherche-art">${icone('chercher')}<input id="recherche-article" placeholder="Chercher un produit" value="${S.rechercheArticle || ''}" autocomplete="off"><button class="mp-icone petit" data-a="fermer-recherche" aria-label="Fermer">${icone('fermer')}</button></label>` : ''}
      ${ongletsCategories(cats, categorieActive(cats), comptes())}</nav>
    ${brut(grilleProduits(c))}
    <div class="barre-tel">
      <button class="bt-info" data-a="onglet-tel" data-o="note"><small>${n} article${n > 1 ? 's' : ''}</small><b>${eur(totalAffiche())}</b></button>
      <button class="mp-btn primaire" data-a="onglet-tel" data-o="note">${icone('ticket')}<span>Voir le ticket</span></button>
    </div>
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
      m.fermer(); S.vue = 'salle'; await chargerDroits(); await rafraichir();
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
  S.surMaj = null;
  document.querySelectorAll('.modale-fond, .enc3-fond').forEach(x => x.remove());
  rendre();
}

// ------------------------------------------------------------------ Ouverture d'une table
// La journée (ou le service) doit être ouverte avant de prendre une commande
const serviceFerme = () => !!S.jour && !S.jour.ouverture;
function exigerService() {
  if (!serviceFerme()) return true;
  if (S.jour.peut_ouvrir) ouvertureCaisse();
  else toast('La journée n\'est pas ouverte : attends qu\'un responsable l\'ouvre (☀️).', 'err');
  return false;
}

async function ouvrirTable(t) {
  const existante = S.commandes.find(c => c.table_id === t.id);
  if (existante) return afficherCommande(existante);
  if (!exigerService()) return;
  const resa = resaDeTable(t);
  if (resa && await confirmer(`Réservation ${resa.nom} à ${resa.heure} (${resa.couverts} pers.) sur cette table : les installer maintenant ?`, { ok: 'Installer la réservation' })) return installerResa(resa.id);
  const couverts = await choisirCouverts(t.places, `Table ${t.nom}`);
  if (couverts == null) return;
  const cle = nouvelleCle();
  try { afficherCommande(await ouvrirNote(t.id, '', couverts, cle)); }
  catch (e) {
    if (erreurReseau(e)) { S.horsLigne = true; return afficherCommande(ouvrirNoteLocale(t.id, '', couverts, cle)); }
    toast(e.message, 'err'); rafraichir();
  }
}

function choisirCouverts(defaut = 2, titre = 'Couverts', { sansCouverts = true } = {}) {
  return new Promise(resolve => {
    const m = modale(html`<h2>${titre}</h2><p class="muted">Combien de couverts ?</p>
      <div class="pave-couverts">${Array.from({ length: 12 }, (_, i) => html`<button class="${i + 1 === defaut ? 'suggere' : ''}" data-n="${i + 1}">${i + 1}</button>`)}</div>
      <div class="actions">${sansCouverts ? brut('<button class="btn" data-n="0">Sans couverts</button>') : ''}<button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) { resolve(Number(b.dataset.n)); m.closest('.modale-fond').remove(); } });
  });
}

async function venteComptoir() {
  if (!exigerService()) return;
  const nom = await demander('Vente sans table : nom (facultatif)', { placeholder: 'ex. Marc, à emporter', ok: 'Ouvrir' });
  if (nom == null) return;
  const cle = nouvelleCle();
  try { afficherCommande(await ouvrirNote(null, nom || 'Comptoir', 0, cle)); }
  catch (e) { if (erreurReseau(e)) { S.horsLigne = true; return afficherCommande(ouvrirNoteLocale(null, nom || 'Comptoir', 0, cle)); } toast(e.message, 'err'); }
}

function afficherCommande(c) {
  if (S.cmd && S.cmd.id !== c.id) garderAttente();
  S.cmd = c; S.attente = []; S.vue = 'commande'; S.ongletTel = c.lignes?.length ? 'note' : 'carte'; S.place = 0; S.placesEnPlus = 0; S.suiteForcee = null; S.rechercheArticle = ''; S.rechercheOuverte = false;
  if (!S.commandes.some(x => x.id === c.id)) S.commandes.push(c);
  reprendreAttente(c);
  rendre();
  if (paiementCommence(c)) toast('💳 Un paiement a été commencé sur cette note : touche « Encaisser » pour le terminer.', 'err');
}

function majCommande(c) {
  S.cmd = c;
  const i = S.commandes.findIndex(x => x.id === c.id); if (i >= 0) S.commandes[i] = c; else S.commandes.push(c);
  rendre();
  S.surMaj?.();   // écran d'encaissement ouvert : il se met à jour (client ajouté, café offert…)
}

// ------------------------------------------------------------------ Articles, options et file d'attente
let minuteurAttente;
function ajouterArticle(id) {
  const a = S.init.articles.find(x => x.id === id);
  if (!a) return;
  const st = S.stockArt?.[id];
  if (st && st.bloquer && st.reste - S.attente.filter(x => x.article === id).reduce((t, x) => t + x.quantite, 0) <= 0) return toast(`« ${a.nom} » est épuisé.`, 'err');
  const groupes = (a.options || []).map(g => S.init.options.find(o => o.id === g)).filter(Boolean);
  if (groupes.length) return choisirOptions(a, groupes);
  const suite = suiteDe(a);
  const deja = S.attente.find(x => x.article === id && !x.essaye && !x.note && !x.options?.length && x.suite === suite && x.place === S.place);
  if (deja) deja.quantite++;
  else S.attente.push({ article: id, nom: a.nom, prix: prixVente(a), destination: a.destination, quantite: 1, note: '', suite, place: S.place || 0, options: [] });
  if (navigator.vibrate) navigator.vibrate(10);
  garderAttente();   // gardé tout de suite sur l'appareil : une coupure de courant ne perd rien
  rendre();
  retourVisuel(id);
  clearTimeout(minuteurAttente);
  minuteurAttente = setTimeout(viderPlusTard, 900);
}

// Retour visuel immédiat après un ajout : la carte « rebondit », le total de la barre aussi
function retourVisuel(id) {
  const t = app.querySelector(`.tuile[data-id="${id}"]`);
  const b = app.querySelector('.barre-tel .bt-info, .col-ticket .tk-total');
  for (const el of [t, b]) { if (!el) continue; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  const l = app.querySelector('.col-ticket .ligne2.attente:last-of-type'); l?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function choisirOptions(a, groupes) {
  const sel = Object.fromEntries(groupes.map(g => [g.id, []]));
  let q = 1;
  const m = modale(html`<h2>${a.nom}</h2><p class="muted">${nb2(a.prix)} € · ${nomSuite(suiteDe(a))}${avecPlaces() ? ' · ' + nomPlace(S.place) : ''}</p>
    ${groupes.map(g => html`<div class="groupe-opt" data-g="${g.id}">
      <h3>${g.nom} <small>${g.min ? (g.max > 1 ? `obligatoire, jusqu'à ${g.max}` : 'obligatoire') : g.max > 1 ? `jusqu'à ${g.max}` : 'facultatif'}</small></h3>
      <div class="choix-opt">${g.choix.map(ch => html`<button class="puce" data-g="${g.id}" data-c="${ch.nom}">${ch.nom}${Number(ch.prix) ? ` +${nb2(ch.prix)} €` : ''}</button>`)}</div>
    </div>`)}
    <div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">1</strong><button class="rond" data-q="1">+</button></div>
    <label>Note pour la cuisine<input id="note" maxlength="60" placeholder="ex. sans oignons"></label>
    <p class="erreur" id="opt-err"></p>
    <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary grand" data-ok>Ajouter · <span id="px">${nb2(a.prix)}</span> €</button></div>`);
  const prixUnitaire = () => Number(a.prix) + groupes.reduce((s, g) => s + sel[g.id].reduce((t, n) => t + Number(g.choix.find(c => c.nom === n)?.prix || 0), 0), 0);
  const maj = () => {
    m.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('actif', sel[b.dataset.g].includes(b.dataset.c)));
    m.querySelector('#q').textContent = q; m.querySelector('#px').textContent = nb2(prixUnitaire() * q);
  };
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c != null) {
      const g = groupes.find(x => x.id === b.dataset.g); const liste = sel[g.id];
      if (liste.includes(b.dataset.c)) liste.splice(liste.indexOf(b.dataset.c), 1);
      else if (g.max === 1) sel[g.id] = [b.dataset.c];
      else if (liste.length < g.max) liste.push(b.dataset.c);
      maj();
    }
    if (b.dataset.q) { q = Math.max(1, q + Number(b.dataset.q)); maj(); }
    if (b.hasAttribute('data-ok')) {
      const manque = groupes.find(g => sel[g.id].length < g.min);
      if (manque) { m.querySelector('#opt-err').textContent = `Choisis : ${manque.nom.toLowerCase()}.`; return; }
      const options = groupes.flatMap(g => sel[g.id].map(n => ({ groupe: g.id, nom: n, prix: Number(g.choix.find(c => c.nom === n)?.prix || 0) })));
      S.attente.push({ article: a.id, nom: a.nom, prix: prixUnitaire(), destination: a.destination, quantite: q, note: m.querySelector('#note').value.trim(), suite: suiteDe(a), place: S.place || 0, options });
      garderAttente(); m.fermer(); rendre(); retourVisuel(a.id);
      clearTimeout(minuteurAttente); minuteurAttente = setTimeout(viderPlusTard, 600);
    }
  });
}

let enCours = Promise.resolve();
const viderPlusTard = () => vider().catch(() => {});   // échec déjà signalé (toast) ; les articles restent en attente
function vider() {
  clearTimeout(minuteurAttente);
  enCours = enCours.then(async () => {
    if (!S.attente.length || !S.cmd) return;
    if (estLocale(S.cmd)) {   // note ouverte hors ligne : elle part avec synchroniser()
      garderAttente();
      if (!navigator.onLine) return;
      const garde = S.attente; S.attente = [];
      await synchroniser();
      if (estLocale(S.cmd)) S.attente = lireFile()[S.cmd.id]?.attente || garde;   // toujours hors ligne
      if (S.vue === 'commande') rendre();
      return;
    }
    const lot = S.attente, lignes = pourEnvoi(lot), cmdId = S.cmd.id;
    S.enVol = lot; S.attente = []; garderAttente();
    try {
      const c = await appel('caisse_ajouter', { p_commande: cmdId, p_lignes: lignes });
      S.enVol = null; S.version++;
      if (S.cmd?.id !== cmdId) {   // la personne est passée à une autre note pendant l'envoi
        const f = lireFile(); if (f[cmdId]) { f[cmdId].attente = (f[cmdId].attente || []).filter(a => !lignes.some(l => l.cle === a.cle)); ecrireFile(f); }
        const k = S.commandes.findIndex(x => x.id === c.id); if (k >= 0) S.commandes[k] = c;
        return;
      }
      garderAttente();
      S.cmd = c; const i = S.commandes.findIndex(x => x.id === c.id); if (i >= 0) S.commandes[i] = c;
      if (S.stockArt) chargerStockArticles().then(() => { if (S.vue === 'commande') rendre(); });
    } catch (e) {
      S.enVol = null;
      const reseau = erreurReseau(e);
      for (const a of lot) a.essaye = reseau;   // réponse perdue : on ne sait pas s'ils sont enregistrés, la clé tranchera au prochain envoi
      if (S.cmd?.id === cmdId) { S.attente = [...lot, ...S.attente]; garderAttente(); }
      if (reseau) { S.horsLigne = true; toast('Pas de connexion : les articles sont gardés et repartiront tout seuls.', 'err'); }
      else toast(e.message, 'err');
      throw e;
    } finally { if (S.vue === 'commande') rendre(); }
  });
  return enCours.catch(() => { enCours = Promise.resolve(); throw new Error('non enregistré'); });
}

function choixSuites(actuelle) {
  return html`<div class="choix-remise">${SUITES.map(s => html`<button class="puce ${s === actuelle ? 'actif' : ''}" data-suite="${s}">${nomSuite(s)}</button>`)}</div>`;
}

function editerAttente(i) {
  const a = S.attente[i];
  clearTimeout(minuteurAttente);
  let q = a.quantite, suite = a.suite, place = a.place || 0;
  const m = modale(html`<h2>${a.nom}</h2>${a.options.length ? html`<p class="muted">${libOptions(a.options)}</p>` : ''}
    <div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${q}</strong><button class="rond" data-q="1">+</button></div>
    <h3>Envoi</h3>${choixSuites(suite)}${avecPlaces() ? html`<h3>Place</h3>${choixPlaces(place)}` : ''}
    <label>Note pour la cuisine / le bar<input id="note" maxlength="60" value="${a.note}" placeholder="ex. saignant, sans oignons"></label>
    <div class="actions"><button class="btn danger" data-suppr>Retirer</button><button class="btn primary" data-ok>OK</button></div>`);
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { q = Math.max(1, q + Number(b.dataset.q)); m.querySelector('#q').textContent = q; }
    if (b.dataset.suite != null) { suite = Number(b.dataset.suite); m.querySelectorAll('[data-suite]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.dataset.place != null) { place = Number(b.dataset.place); m.querySelectorAll('[data-place]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.hasAttribute('data-suppr')) { S.attente.splice(i, 1); garderAttente(); m.fermer(); rendre(); }
    if (b.hasAttribute('data-ok') && a.essaye && q > a.quantite) { S.attente.push({ ...a, cle: null, essaye: false, quantite: q - a.quantite }); q = a.quantite; }
    if (b.hasAttribute('data-ok')) { Object.assign(a, { quantite: q, suite, place, note: m.querySelector('#note').value.trim() }); m.fermer(); rendre(); minuteurAttente = setTimeout(viderPlusTard, 400); }
  });
}

function editerLigne(id) {
  const l = S.cmd.lignes.find(x => x.id === id); if (!l) return;
  let q = l.quantite, remise = Number(l.remise), suite = l.suite, place = Number(l.place) || 0;
  const m = modale(html`<h2>${l.libelle}</h2><p class="muted">${nb2(l.prix)} € l'unité${l.options?.length ? ' · ' + libOptions(l.options) : ''}${l.envoye ? ' · déjà envoyé' : ''}</p>
    ${l.envoye ? '' : html`<div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${q}</strong><button class="rond" data-q="1">+</button></div><h3>Envoi</h3>${choixSuites(suite)}`}
    ${avecPlaces() ? html`<h3>Place</h3>${choixPlaces(place)}` : ''}
    ${peut('remise') || remise ? '' : brut('<!--')}<h3>Prix</h3><div class="choix-remise">${[0, 10, 20, 50, 100].map(r => html`<button class="puce ${r === remise ? 'actif' : ''}" data-r="${r}">${r === 0 ? 'Prix normal' : r === 100 ? 'Offert' : '−' + r + ' %'}</button>`)}</div>${peut('remise') || remise ? '' : brut('-->')}
    <label>Note${l.envoye ? ' (déjà partie en cuisine)' : ''}<input id="note" maxlength="60" value="${l.note}"></label>
    ${/\(1\/\d+\)$/.test(l.libelle) ? '' : html`<h3>Partager cet article</h3><div class="choix-remise diviser-libre">${[2, 3, 4].map(n => html`<button class="puce" data-div="${n}">÷ ${n}</button>`)}
      <input type="number" id="nb-div" min="2" max="30" inputmode="numeric" placeholder="Nombre"><button class="puce" data-div-libre>Diviser</button></div>
      <p class="muted small">${l.quantite > 1 ? 'Une seule unité est divisée. ' : ''}Chaque part devient une ligne que chacun peut payer séparément.</p>`}
    <div class="actions"><button class="btn danger" data-annuler>${l.envoye ? 'Annuler (envoyé)' : 'Supprimer'}</button><button class="btn primary" data-ok>Valider</button></div>`);
  m.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.q) { q = Math.max(1, q + Number(b.dataset.q)); m.querySelector('#q').textContent = q; }
    if (b.dataset.suite != null) { suite = Number(b.dataset.suite); m.querySelectorAll('[data-suite]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.dataset.place != null) { place = Number(b.dataset.place); m.querySelectorAll('[data-place]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.dataset.r != null) { remise = Number(b.dataset.r); m.querySelectorAll('[data-r]').forEach(x => x.classList.toggle('actif', x === b)); }
    if (b.hasAttribute('data-ok')) {
      try {
        let c = await appel('caisse_ligne_modifier', { p_ligne: l.id, p_quantite: q, p_remise: remise, p_note: m.querySelector('#note').value.trim(), p_suite: suite });
        if (avecPlaces() && place !== (Number(l.place) || 0)) c = await appel('caisse_ligne_place', { p_ligne: l.id, p_place: place });
        majCommande(c); m.fermer();
      }
      catch (err) { toast(err.message, 'err'); }
    }
    if (b.hasAttribute('data-annuler')) { m.fermer(); annulerLigne(l); }
    if (b.dataset.div || b.hasAttribute('data-div-libre')) {
      const n = Number(b.dataset.div || m.querySelector('#nb-div').value);
      if (!(n >= 2 && n <= 30)) return toast('Indique un nombre de parts entre 2 et 30.', 'err');
      try { majCommande(await appel('caisse_ligne_diviser', { p_ligne: l.id, p_parts: n })); m.fermer(); toast(`${l.libelle} divisé en ${n}`); }
      catch (err) { toast(err.message, 'err'); }
    }
  });
}

// Annuler un article. Pas encore envoyé : supprimé tout de suite. Déjà envoyé : motif, puis accord d'un responsable
// (son code) si le profil du serveur ne le permet pas ; bon d'annulation en cuisine + ticket à signer en salle.
const MOTIFS = ['Erreur de saisie', 'Client parti', 'Plat refusé', 'Trop d\'attente', 'Casse / renversé'];
async function annulerLigne(l, { tout = false, quantite = null } = {}) {
  let qte = quantite ? Math.min(quantite, l.quantite) : l.quantite;
  if (l.quantite > 1 && !tout && !quantite) {
    qte = await new Promise(resolve => {
      let n = l.quantite;
      const m = modale(html`<h2>Retirer « ${l.libelle} »</h2><p class="muted">Combien ? (sur ${l.quantite})</p>
        <div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${n}</strong><button class="rond" data-q="1">+</button></div>
        <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn danger grand" data-ok>Retirer</button></div>`, { onClose: () => resolve(null) });
      m.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.q) { n = Math.max(1, Math.min(l.quantite, n + Number(b.dataset.q))); m.querySelector('#q').textContent = n; }
        if (b.hasAttribute('data-ok')) { resolve(n); m.closest('.modale-fond').remove(); }
      });
    });
    if (qte == null) return;
  }
  let motif = '';
  if (l.envoye) {
    motif = await choisirMotif(l, qte);
    if (!motif) return;
  }
  let autorisation = null;
  for (let essai = 0; essai < 2; essai++) {
    try {
      const r = await appel('caisse_annuler_article', { p_ligne: l.id, p_quantite: qte, p_motif: motif, p_autorisation: autorisation });
      majCommande(r.commande);
      if (navigator.vibrate) navigator.vibrate(15);
      if (r.annulation_envoyee) {
        const bon = { ...r.bon, table: r.bon.table || S.cmd?.table || S.cmd?.libelle, serveur: r.bon.annule_par };
        if (bon.destination !== 'aucune') {
          const res = await imprimer(bon.destination, docAnnulation(bon.destination, bon), imprimantes());
          if (!res.ok && !res.absente) toast(res.message, 'err');
        }
        const res2 = await imprimer('ticket', docAnnulationSignee(r.bon, params()), imprimantes());
        if (!res2.ok && !res2.absente) toast(res2.message, 'err'); else toast(`Annulé ✓ · ticket à faire signer${r.bon.autorise_par && r.bon.autorise_par !== r.bon.annule_par ? ' (autorisé par ' + r.bon.autorise_par + ')' : ''}`);
      } else toast(`${l.libelle} supprimé`);
      return;
    } catch (e) {
      if (/AUTORISATION|accord d'un responsable|Autorisation expirée/i.test(e.message) && essai === 0) {
        autorisation = await demanderAutorisation('annuler_envoye', `Annuler ${qte} × ${l.libelle} (${motif})`);
        if (!autorisation) return;
        continue;
      }
      return toast(e.message, 'err');
    }
  }
}

function choisirMotif(l, qte) {
  return new Promise(resolve => {
    const m = modale(html`<h2>Annuler ${qte} × ${l.libelle}</h2><p class="muted">Déjà envoyé en cuisine : pourquoi ?</p>
      <div class="motifs">${MOTIFS.map(x => html`<button class="motif" data-m="${x}">${x}</button>`)}</div>
      <label>Autre motif<input id="motif-libre" maxlength="60" placeholder="Écris le motif"></label>
      <div class="actions"><button class="btn" data-fermer>Retour</button><button class="btn danger" data-ok>Continuer</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const v = b.dataset.m || (b.hasAttribute('data-ok') ? m.querySelector('#motif-libre').value.trim() : null);
      if (b.hasAttribute('data-ok') && !v) return toast('Choisis ou écris un motif.', 'err');
      if (v) { resolve(v); m.closest('.modale-fond').remove(); }
    });
  });
}

// Un responsable tape son code sur l'appareil : on obtient un accord à usage unique (2 minutes)
async function demanderAutorisation(droit, quoi) {
  let liste;
  try { liste = await appel('caisse_responsables', { p_droit: droit }); } catch (e) { toast(e.message, 'err'); return null; }
  if (!liste.length) { toast('Aucun responsable ne peut autoriser : vois les droits dans « Profils ».', 'err'); return null; }
  const qui = liste.length === 1 ? liste[0] : await new Promise(resolve => {
    const m = modale(html`<h2>🔐 Accord d'un responsable</h2><p class="muted">${quoi}</p>
      <div class="equipe-grille">${liste.map(r => html`<button class="perso" data-id="${r.id}"><span class="avatar">${r.prenom[0]}</span><b>${r.prenom}</b><small>${NOMS_PROFILS[r.profil] || r.profil}</small></button>`)}</div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) { resolve(liste.find(x => x.id === b.dataset.id)); m.closest('.modale-fond').remove(); } });
  });
  if (!qui) return null;
  return new Promise(resolve => {
    let code = '';
    const m = modale(html`<div class="pin">
      <h2>🔐 ${qui.prenom}</h2><p class="muted">${quoi}<br>Ton code pour autoriser</p>
      <div class="points">${[0, 1, 2, 3].map(() => brut('<i></i>'))}</div>
      <p class="erreur" id="pin-err"></p>
      <div class="pave">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => html`<button data-n="${n}">${n}</button>`)}<button data-fermer>✕</button><button data-n="0">0</button><button data-eff>⌫</button></div>
    </div>`, { onClose: () => resolve(null) });
    const maj = () => m.querySelectorAll('.points i').forEach((p, i) => p.classList.toggle('plein', i < code.length));
    const valider = async () => {
      m.classList.add('occupe');
      try {
        const r = await appel('caisse_autoriser', { p_employee: qui.id, p_pin: code, p_droit: droit });
        if (!r.ok) { code = ''; maj(); m.querySelector('#pin-err').textContent = r.message; m.classList.add('secoue'); setTimeout(() => m.classList.remove('secoue'), 400); return; }
        resolve(r.autorisation); m.closest('.modale-fond').remove();
      } catch (e) { m.querySelector('#pin-err').textContent = e.message; code = ''; maj(); }
      finally { m.classList.remove('occupe'); }
    };
    m.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.n != null && code.length < 4) { code += b.dataset.n; maj(); if (code.length === 4) valider(); }
      if (b.hasAttribute('data-eff')) { code = code.slice(0, -1); maj(); }
    });
  });
}

// ------------------------------------------------------------------ Fermeture de caisse (fin de journée, façon L'Addition)
// 1. Avant de fermer (tables ouvertes)  2. Compter le tiroir (à l'aveugle)  3. Les autres paiements  4. Résultat et validation
// ------------------------------------------------------------------ Aujourd'hui : état de la caisse, équipe connectée, chiffres du jour
async function ecranAujourdhui() {
  await chargerJour();
  const J = S.jour; if (!J) return toast('Mets la base à jour (script caisse_v12.sql).', 'err');
  const t = J.totaux || {}, o = J.ouverture;
  const m = modale(html`<h2>☀️ Aujourd'hui · ${new Date(J.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
    ${o ? html`<p class="jour-etat ouvert">✓ Caisse ouverte à ${heure(o.cree_le)} par ${o.employe_nom} (ouverture n°${o.numero}) · fond ${eur(o.fond_compte)}
        ${Math.abs(Number(o.ecart)) >= 0.01 ? html` · <span class="erreur">écart ${Number(o.ecart) > 0 ? '+' : ''}${nb2(o.ecart)} €</span>` : ''}</p>`
      : html`<p class="jour-etat ferme">La journée n'est pas encore ouverte.${J.fond_attendu != null ? html` Fond attendu dans le tiroir : <b>${eur(J.fond_attendu)}</b>` : ''}</p>`}
    <div class="ferm-resume"><div><small>CA TTC encaissé</small><b>${eur(t.total_ttc)}</b></div><div><small>Tickets</small><b>${t.nb_tickets || 0}</b></div>
      <div><small>Couverts</small><b>${t.couverts || 0}</b></div><div><small>En cours</small><b>${eur(J.en_cours.montant)}</b><small>${J.en_cours.tables} table(s)</small></div></div>
    <h3>Connectés (${J.connectes.length})</h3>
    <ul class="jour-connectes">${J.connectes.map(c => html`<li><b>${c.prenom}</b>${c.moi ? ' (toi)' : ''} <span class="muted small">· ${c.appareil} · depuis ${heure(c.depuis)}</span></li>`)}</ul>
    <div class="actions">${!o && J.peut_ouvrir ? brut(`<button class="btn primary" data-ouvrir>${motOuverture()}</button>`) : ''}<button class="btn" data-fermer>Fermer</button></div>`);
  m.querySelector('[data-ouvrir]')?.addEventListener('click', () => { m.fermer(); ouvertureCaisse(); });
}

// Ouverture : comptage du fond de caisse (billet par billet ou total), écart avec le fond laissé la veille
async function ouvertureCaisse() {
  await chargerJour();
  const J = S.jour; if (!J) return toast('Mets la base à jour (script caisse_v12.sql).', 'err');
  if (J.ouverture) { toast('La caisse est déjà ouverte.'); return ecranAujourdhui(); }
  if (!J.peut_ouvrir) return toast('Ton profil ne permet pas d\'ouvrir la caisse.', 'err');
  const oubli = J.fermeture_oubliee;
  if (oubli && await confirmer(`La caisse n'a pas été fermée le ${new Date(oubli.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}. Le plus simple : fais cette fermeture maintenant (compte le tiroir), puis ouvre la journée.`, { ok: 'Faire la fermeture oubliée' })) return fermetureCaisse();
  const F = { billets: {}, modeTotal: false, totalDirect: '', commentaire: '', occupe: false };
  const num = v => Number(String(v ?? '').replace(',', '.').replace(/[^\d.]/g, '')) || 0;
  const compte = () => arrondi(F.modeTotal ? num(F.totalDirect) : VALEURS_ESPECES.reduce((t, v) => t + Number(v) * (F.billets[v] || 0), 0));
  const premiere = J.fond_attendu == null;   // jamais de fermeture : pas d'écart à calculer
  const attendu = Number(J.fond_attendu) || 0;
  const fond = document.createElement('div'); fond.className = 'enc3-fond ferm-fond'; document.body.appendChild(fond);
  const ecartHtml = () => { if (premiere) return '<span class="muted">première ouverture</span>'; const ec = arrondi(compte() - attendu); return Math.abs(ec) < 0.01 ? '<b class="ok">✓ pas d\'écart</b>' : `<b class="${ec > 0 ? 'plus' : 'moins'}">${ec > 0 ? '+' : ''}${nb2(ec)} €</b>`; };
  const dessiner = () => {
    const defil = fond.querySelector('.ferm-corps')?.scrollTop || 0;
    fond.innerHTML = html`<header class="enc3-tete"><button class="rond" data-f="fermer" aria-label="Fermer">✕</button>
        <div><h2>☀️ ${J.premiere_ouverture === false ? 'Ouverture du service' : 'Ouverture de la journée'}</h2><small class="muted">${S.moi?.prenom || ''} · ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div></header>
      <div class="ferm-corps ${F.occupe ? 'occupe' : ''}"><div class="ferm-carte">
        <p class="muted">Compte le fond de caisse dans le tiroir.${premiere ? '' : oubli ? html` Le dernier service n'a pas été fermé : le tiroir devrait contenir <b>${eur(attendu)}</b> (fond et espèces de ce service).` : html` Le tiroir devrait contenir <b>${eur(attendu)}</b>.`}</p>
        <div class="segment ferm-mode"><button class="${F.modeTotal ? '' : 'actif'}" data-f="mode-billets">Je compte billet par billet</button><button class="${F.modeTotal ? 'actif' : ''}" data-f="mode-total">Je tape le total</button></div>
        ${F.modeTotal ? html`<label class="ferm-total">Total du fond de caisse<input data-champ="totalDirect" inputmode="decimal" value="${F.totalDirect}" placeholder="0,00"></label>`
          : html`<div class="billets-grille">${VALEURS_ESPECES.map(v => html`<div class="billet ${Number(v) >= 5 ? 'papier' : 'piece'}">
              <span class="valeur">${nb2(v).replace(',00', '')} €</span>
              <div class="stepper"><button class="rond petit" data-moins="${v}">−</button><input data-billet="${v}" inputmode="numeric" value="${F.billets[v] || ''}" placeholder="0"><button class="rond petit" data-plus="${v}">+</button></div>
              <small>${F.billets[v] ? nb2(Number(v) * F.billets[v]) + ' €' : ''}</small></div>`)}</div>`}
        <div class="ferm-soustotal"><span>Fond compté</span><b id="ouv-compte">${eur(compte())}</b></div>
        <div class="ferm-soustotal"><span>Écart avec la dernière fermeture</span><span id="ouv-ecart">${brut(ecartHtml())}</span></div>
        <label>Note (facultatif)<input data-champ="commentaire" maxlength="200" placeholder="ex. 20 € ajoutés pour la monnaie" value="${F.commentaire}"></label>
      </div></div>
      <footer class="ferm-pied"><span class="espace"></span><button class="btn primary grand" data-f="valider">✓ ${J.premiere_ouverture === false ? 'Ouvrir le service' : 'Ouvrir la journée'}</button></footer>`;
    const c = fond.querySelector('.ferm-corps'); if (c) c.scrollTop = defil;
  };
  const majTotaux = () => {
    fond.querySelector('#ouv-compte').textContent = eur(compte());
    fond.querySelector('#ouv-ecart').innerHTML = ecartHtml();
  };
  fond.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.champ) F[t.dataset.champ] = t.value;
    if (t.dataset.billet) {
      F.billets[t.dataset.billet] = Math.max(0, parseInt(t.value, 10) || 0);
      t.closest('.billet').querySelector('small').textContent = F.billets[t.dataset.billet] ? nb2(Number(t.dataset.billet) * F.billets[t.dataset.billet]) + ' €' : '';
    }
    majTotaux();
  });
  fond.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || F.occupe) return;
    const f = b.dataset.f;
    if (b.dataset.plus) { F.billets[b.dataset.plus] = (F.billets[b.dataset.plus] || 0) + 1; return dessiner(); }
    if (b.dataset.moins) { F.billets[b.dataset.moins] = Math.max(0, (F.billets[b.dataset.moins] || 0) - 1); return dessiner(); }
    if (f === 'fermer') return fond.remove();
    if (f === 'mode-billets') { F.modeTotal = false; return dessiner(); }
    if (f === 'mode-total') { F.modeTotal = true; if (!F.totalDirect && compte()) F.totalDirect = nb2(compte()); return dessiner(); }
    if (f === 'valider') {
      if (!F.modeTotal && !compte() && !(await confirmer('Le tiroir est vide (0 €) ? La caisse sera ouverte sans fond.', { ok: 'Ouvrir sans fond' }))) return;
      F.occupe = true; dessiner();
      try {
        const o = await appel('caisse_ouverture_valider', { p_donnees: {
          billets: F.modeTotal ? {} : Object.fromEntries(Object.entries(F.billets).filter(([, n]) => n > 0)),
          fond_compte: F.modeTotal || !compte() ? num(F.totalDirect) : null, commentaire: F.commentaire } });
        fond.remove();
        const res = await imprimer('ticket', docOuverture(o, params()), imprimantes());
        if (!res.ok && !res.absente) toast(res.message, 'err');
        toast(`${o.type_ouverture === 'service' ? 'Service ouvert' : 'Journée ouverte'} ✓ (n°${o.numero}, fond ${eur(o.fond_compte)})`);
        S.voirTablesFerme = false;
        rafraichir();
      } catch (err) { F.occupe = false; toast(err.message, 'err'); dessiner(); }
    }
  });
  dessiner();
}

async function fermetureCaisse() {
  let prep;
  try { prep = await appel('caisse_fermeture_preparer'); } catch (e) { return toast(e.message, 'err'); }
  const tot = prep.totaux || {};
  const F = { etape: 1, fond: String(prep.fond_initial ?? 0), billets: {}, totalDirect: '', modeTotal: false, sorties: '', sortiesLib: '',
    compte: { cb: '', titre_resto: '', cheque: '', autre: '' }, fondLaisse: null, commentaire: '', occupe: false,
    finJournee: !prep.journee_deja_cloturee && !prep.tables_ouvertes.length, montantsJour: false };
  const num = v => Number(String(v ?? '').replace(',', '.').replace(/[^\d.]/g, '')) || 0;
  const especesComptees = () => F.modeTotal ? num(F.totalDirect) : VALEURS_ESPECES.reduce((t, v) => t + Number(v) * (F.billets[v] || 0), 0);
  const regl = m => Number(tot.reglements?.[m] || 0);
  const PB = prep.pourboires || { cb: 0, rendus_especes: 0 };   // pourboires par carte (caisse_v28.sql) : dans le terminal, sortis du tiroir
  const CR = prep.comptes_regles || {};   // comptes « Parti sans payer » réglés au comptoir aujourd'hui (caisse_v30.sql)
  const cr = m => Number(CR[m] || 0);
  // Attendu depuis la dernière ouverture (caisse_v32.sql) ; base pas encore à jour : ancien calcul sur la journée
  const AT = prep.attendu, avant = m => Number(prep.compte_avant?.[m] || 0);
  const theo = m => AT ? arrondi((m === 'especes' ? num(F.fond) - num(F.sorties) : 0) + Number(AT[m] || 0)) : m === 'especes' ? arrondi(num(F.fond) + regl('especes') - num(F.sorties) - Number(PB.rendus_especes || 0) + cr('especes')) : m === 'cb' ? arrondi(regl('cb') + Number(PB.cb || 0) + cr('cb')) : arrondi(regl(m) + cr(m));
  const compte = m => m === 'especes' ? arrondi(especesComptees()) : (F.compte[m] === '' ? theo(m) : arrondi(num(F.compte[m]) - (F.montantsJour ? avant(m) : 0)));
  const modesUtiles = ['cb', 'titre_resto', 'cheque', 'autre'].filter(m => theo(m) || regl(m) || F.compte[m] !== '' || m !== 'autre');
  const fond = document.createElement('div'); fond.className = 'enc3-fond ferm-fond'; document.body.appendChild(fond);
  const fermer = () => fond.remove();
  const etapes = ['Avant de fermer', 'Compter le tiroir', 'Les autres paiements', 'Résultat'];

  const dessiner = () => {
    const defil = fond.querySelector('.ferm-corps')?.scrollTop || 0;
    const e = F.etape;
    let corps = '';
    if (e === 1) corps = html`
      <div class="ferm-resume"><div><small>Chiffre d'affaires du jour</small><b>${eur(tot.total_ttc)}</b></div>
        <div><small>Tickets</small><b>${tot.nb_tickets || 0}</b></div><div><small>Couverts</small><b>${tot.couverts || 0}</b></div></div>
      ${prep.deja_aujourdhui ? html`<p class="bandeau-info">Déjà ${prep.deja_aujourdhui} fermeture(s) aujourd'hui. Le tiroir est comparé aux ventes depuis la dernière ouverture : <b>${eur(prep.service?.total_ttc || 0)}</b> (${prep.service?.nb_tickets || 0} ticket(s)).</p>` : ''}
      ${prep.en_retard ? html`<p class="bandeau-info">🌙 Fermeture oubliée : elle porte sur la journée du <b>${new Date(prep.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</b>, pas sur aujourd'hui.</p>` : ''}
      ${prep.tables_ouvertes.length ? html`<div class="ferm-alerte"><b>⚠️ ${prep.tables_ouvertes.length} table(s) encore ouverte(s)</b>
          <p><b>Impossible de fermer la caisse tant qu'une note est ouverte</b> (ni fin de service, ni fin de journée) : encaisse-les ou transfère-les d'abord.</p>
          <ul>${prep.tables_ouvertes.map(t => html`<li>${/^\d/.test(t.nom) ? 'Table ' + t.nom : t.nom} · ${t.serveur} · <b>${eur(t.total)}</b></li>`)}</ul></div>`
        : brut('<p class="ferm-ok">✓ Toutes les tables sont encaissées.</p>')}
      <p class="muted">La fermeture se fait en 3 étapes : tu comptes le tiroir, tu notes le total de la carte bleue, la caisse calcule les écarts et imprime le ticket de fermeture.</p>
      <button class="lien" data-f="historique">Revoir les dernières fermetures</button>`;
    if (e === 2) corps = html`
      <div class="ferm-ligne"><label>${prep.deja_aujourdhui ? 'Fond de caisse à l\'ouverture de ce service' : 'Fond de caisse du matin'}<input data-champ="fond" inputmode="decimal" value="${F.fond}"></label>
        <label>Sorties d'espèces (achats, avances…)<input data-champ="sorties" inputmode="decimal" placeholder="0" value="${F.sorties}"></label>
        <label>Pour quoi ?<input data-champ="sortiesLib" maxlength="60" placeholder="ex. pain, glaçons" value="${F.sortiesLib}"></label></div>
      ${Object.values(CR).some(Number) ? html`<p class="ferm-ok">📒 Comptes « Parti sans payer » réglés au comptoir aujourd'hui : ${Object.entries(CR).map(([m, v]) => `${MODES_LIB[m] || m} ${eur(v)}`).join(' · ')}. Déjà comptés dans les montants attendus.</p>` : ''}
      ${Number(prep.paiements_telephone?.nb) ? html`<p class="ferm-ok">📱 Payé par téléphone aujourd'hui : <b>${eur(prep.paiements_telephone.total)}</b> (${prep.paiements_telephone.nb} paiement(s)${prep.paiements_telephone.a_verifier ? `, dont ${prep.paiements_telephone.a_verifier} à vérifier` : ''}). Ni dans le tiroir, ni dans le terminal : l'argent arrive sur le compte bancaire par Stripe.</p>` : ''}
      ${Number(PB.cb) ? html`<p class="ferm-ok">💶 Pourboires par carte aujourd'hui : <b>${eur(PB.cb)}</b>${Number(PB.rendus_especes) ? html` (rendus en espèces : ${eur(PB.rendus_especes)}, déjà déduits du tiroir)` : ''}. Ils sont aussi dans le total du terminal de carte.</p>` : ''}
      <div class="segment ferm-mode"><button class="${F.modeTotal ? '' : 'actif'}" data-f="mode-billets">Je compte billet par billet</button><button class="${F.modeTotal ? 'actif' : ''}" data-f="mode-total">Je tape le total</button></div>
      ${F.modeTotal ? html`<label class="ferm-total">Total des espèces dans le tiroir<input data-champ="totalDirect" inputmode="decimal" value="${F.totalDirect}" placeholder="0,00"></label>`
        : html`<div class="billets-grille">${VALEURS_ESPECES.map(v => html`<div class="billet ${Number(v) >= 5 ? 'papier' : 'piece'}">
            <span class="valeur">${nb2(v).replace(',00', '')} €</span>
            <div class="stepper"><button class="rond petit" data-moins="${v}">−</button><input data-billet="${v}" inputmode="numeric" value="${F.billets[v] || ''}" placeholder="0"><button class="rond petit" data-plus="${v}">+</button></div>
            <small>${F.billets[v] ? nb2(Number(v) * F.billets[v]) + ' €' : ''}</small></div>`)}</div>`}
      <div class="ferm-soustotal"><span>Espèces comptées</span><b id="ferm-especes">${eur(especesComptees())}</b></div>`;
    if (e === 3) corps = html`
      <p class="muted">Tape les montants lus sur le ticket de fin de journée du terminal CB et ceux que tu as comptés. Laisse vide si c'est exactement le montant de la caisse.</p>
      ${prep.deja_aujourdhui && AT ? html`<div class="segment ferm-mode"><button class="${F.montantsJour ? '' : 'actif'}" data-f="montants-service">Montants de ce service</button><button class="${F.montantsJour ? 'actif' : ''}" data-f="montants-jour">Montants de toute la journée</button></div>
        <p class="muted small">Regarde le ticket du terminal : s'il additionne le midi et le soir, choisis « toute la journée ».</p>` : ''}
      <div class="ferm-modes">${modesUtiles.map(m => html`<label class="ferm-mode-ligne"><span>${ICONES_MODES[m]} ${MODES[m]}${m === 'cb' ? ' (total du TPE)' : ''}</span>
        <input data-compte="${m}" inputmode="decimal" placeholder="${nb2(theo(m) + (F.montantsJour ? avant(m) : 0))}" value="${F.compte[m]}"></label>`)}</div>`;
    if (e === 4) {
      const fl = F.fondLaisse == null ? Math.min(especesComptees(), num(F.fond)) : num(F.fondLaisse);
      corps = html`
      <table class="ferm-tableau"><thead><tr><th></th><th>Attendu</th><th>Compté</th><th>Écart</th></tr></thead><tbody>
        ${['especes', ...modesUtiles].map(m => { const ec = arrondi(compte(m) - theo(m)); return html`<tr><td>${ICONES_MODES[m]} ${MODES[m]}</td><td>${nb2(theo(m))}</td><td>${nb2(compte(m))}</td>
          <td class="${Math.abs(ec) < 0.01 ? 'ok' : ec > 0 ? 'plus' : 'moins'}">${Math.abs(ec) < 0.01 ? '✓' : (ec > 0 ? '+' : '') + nb2(ec)}</td></tr>`; })}
      </tbody></table>
      <div class="ferm-ligne"><label>Fond laissé dans le tiroir pour demain<input data-champ="fondLaisse" inputmode="decimal" value="${F.fondLaisse == null ? nb2(fl) : F.fondLaisse}"></label>
        <div class="ferm-banque"><small>À remettre en banque</small><b>${eur(Math.max(0, especesComptees() - fl))}</b></div></div>
      <label>Note (facultatif)<input data-champ="commentaire" maxlength="200" placeholder="ex. écart expliqué : erreur de rendu table 4" value="${F.commentaire}"></label>
      <h3>C'est…</h3>
      ${prep.journee_deja_cloturee ? brut('<p class="bandeau-info">La journée est déjà clôturée (Z fait) : cette fermeture est une fin de service, ses ventes iront dans la journée suivante.</p>')
        : html`<div class="choix-fin"><button class="choix-n ${F.finJournee ? 'actif' : ''}" data-f="fin-journee" ${prep.tables_ouvertes.length ? 'disabled' : ''}><b>🌙 Fin de journée</b><small>${prep.tables_ouvertes.length ? `impossible : ${prep.tables_ouvertes.length} table(s) à encaisser` : 'clôture Z imprimée, la journée est figée'}</small></button>
          <button class="choix-n ${F.finJournee ? '' : 'actif'}" data-f="fin-service"><b>☕ Fin de service</b><small>ex. après le midi : la journée continue</small></button></div>`}`;
    }
    fond.innerHTML = html`<header class="enc3-tete"><button class="rond" data-f="fermer" aria-label="Fermer">✕</button>
        <div><h2>🌙 Fermeture de caisse</h2><small class="muted">Journée du ${new Date(prep.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
        <span class="espace"></span>
        <ol class="ferm-etapes">${etapes.map((x, i) => html`<li class="${i + 1 === e ? 'actif' : i + 1 < e ? 'fait' : ''}"><i>${i + 1 < e ? '✓' : i + 1}</i>${x}</li>`)}</ol></header>
      <div class="ferm-corps ${F.occupe ? 'occupe' : ''}"><div class="ferm-carte">${brut(corps)}</div></div>
      <footer class="ferm-pied">${e > 1 ? brut('<button class="btn grand" data-f="prec">‹ Retour</button>') : ''}<span class="espace"></span>
        ${e === 1 && prep.tables_ouvertes.length ? brut('<button class="btn grand" data-f="fermer">Retour à la salle</button>')
          : e < 4 ? html`<button class="btn primary grand" data-f="suiv">Continuer ›</button>`
          : brut(`<button class="btn primary grand" data-f="valider">✓ ${F.finJournee ? 'Terminer la journée (clôture Z)' : 'Terminer le service'}</button>`)}</footer>`;
    const c = fond.querySelector('.ferm-corps'); if (c) c.scrollTop = defil;
  };

  fond.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.champ) F[t.dataset.champ] = t.value;
    if (t.dataset.compte) F.compte[t.dataset.compte] = t.value;
    if (t.dataset.billet) {
      F.billets[t.dataset.billet] = Math.max(0, parseInt(t.value, 10) || 0);
      t.closest('.billet').querySelector('small').textContent = F.billets[t.dataset.billet] ? nb2(Number(t.dataset.billet) * F.billets[t.dataset.billet]) + ' €' : '';
    }
    const st = fond.querySelector('#ferm-especes'); if (st) st.textContent = eur(especesComptees());
    if (F.etape === 4 && t.dataset.champ === 'fondLaisse') { const b = fond.querySelector('.ferm-banque b'); if (b) b.textContent = eur(Math.max(0, especesComptees() - num(F.fondLaisse))); }
  });
  fond.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || F.occupe) return;
    const f = b.dataset.f;
    if (b.dataset.plus) { F.billets[b.dataset.plus] = (F.billets[b.dataset.plus] || 0) + 1; return dessiner(); }
    if (b.dataset.moins) { F.billets[b.dataset.moins] = Math.max(0, (F.billets[b.dataset.moins] || 0) - 1); return dessiner(); }
    if (f === 'fermer') {
      if (F.etape > 1 && !(await confirmer('Abandonner la fermeture ? Rien n\'est enregistré.', { ok: 'Abandonner' }))) return;
      return fermer();
    }
    if (f === 'mode-billets') { F.modeTotal = false; return dessiner(); }
    if (f === 'mode-total') { F.modeTotal = true; if (!F.totalDirect && especesComptees()) F.totalDirect = nb2(especesComptees()); return dessiner(); }
    if (f === 'montants-service' || f === 'montants-jour') { F.montantsJour = f === 'montants-jour'; return dessiner(); }
    if (f === 'prec') { F.etape--; return dessiner(); }
    if (f === 'suiv') { if (F.etape === 1 && prep.tables_ouvertes.length) return toast('Encaisse d\'abord les notes encore ouvertes.', 'err'); F.etape++; return dessiner(); }
    if (f === 'historique') return historiqueFermetures();
    if (f === 'fin-journee') { if (prep.tables_ouvertes.length) return toast('Encaisse d\'abord les tables encore ouvertes.', 'err'); F.finJournee = true; return dessiner(); }
    if (f === 'fin-service') { F.finJournee = false; return dessiner(); }
    if (f === 'valider') {
      F.occupe = true; dessiner();
      try {
        const r = await appel('caisse_fermeture_valider', { p_donnees: {
          fond_initial: num(F.fond), sorties: num(F.sorties), sorties_libelle: F.sortiesLib,
          billets: F.modeTotal ? {} : Object.fromEntries(Object.entries(F.billets).filter(([, n]) => n > 0)),
          especes_total: F.modeTotal ? num(F.totalDirect) : null,
          montants: F.montantsJour ? 'journee' : 'service',
          compte: Object.fromEntries(Object.entries(F.compte).filter(([, v]) => v !== '').map(([k, v]) => [k, num(v)])),
          fond_laisse: F.fondLaisse == null ? Math.min(especesComptees(), num(F.fond)) : num(F.fondLaisse), commentaire: F.commentaire,
          fin_de_journee: F.finJournee } });
        fermer();
        const res = await imprimer('ticket', docFermeture(r, params()), imprimantes());
        if (!res.ok && !res.absente) toast(res.message, 'err');
        rafraichir();   // journée, tables et chiffres repartent de zéro à l'écran
        const m = modale(html`<h2>${r.fin_de_journee ? '🌙 Journée terminée' : '☕ Service terminé'}</h2><p>Fermeture n°${r.numero} enregistrée.</p>
          ${r.fin_de_journee ? html`<p class="fid-ok">Clôture Z n°${r.cloture.numero} de la journée du ${new Date(r.cloture.jour + 'T12:00').toLocaleDateString('fr-FR')} faite et imprimée.</p>` : ''}
          ${r.message ? html`<p class="bandeau-info">${r.message}</p>` : ''}
          <p class="rendu">À remettre en banque : <strong>${eur(r.remise_banque)}</strong></p>
          ${Math.abs(Number(r.ecarts.especes)) >= 0.01 ? html`<p class="erreur">Écart espèces : ${Number(r.ecarts.especes) > 0 ? '+' : ''}${nb2(r.ecarts.especes)} €</p>` : brut('<p class="fid-ok">Pas d\'écart sur les espèces ✓</p>')}
          <div class="actions"><button class="btn" data-reimp>Réimprimer</button><button class="btn primary" data-fermer>Terminer</button></div>`);
        m.querySelector('[data-reimp]').onclick = () => imprimer('ticket', docFermeture(r, params()), imprimantes());
      } catch (err) { F.occupe = false; toast(err.message, 'err'); dessiner(); }
    }
  });
  dessiner();
}

async function historiqueFermetures() {
  let liste;
  try { liste = await appel('caisse_fermetures_liste'); } catch (e) { return toast(e.message, 'err'); }
  const m = modale(html`<h2>Dernières fermetures</h2>
    <div class="liste-tickets">${liste.length ? liste.map((f, i) => html`<button class="ticket-ligne" data-i="${i}"><span>n°${f.numero}</span><span>${new Date(f.jour + 'T12:00').toLocaleDateString('fr-FR')}</span>
      <span>${f.employe_nom}</span><span>${Math.abs(Number(f.ecarts.especes)) >= 0.01 ? 'écart ' + nb2(f.ecarts.especes) : '✓'}</span><strong>${eur(f.totaux.total_ttc)}</strong></button>`) : brut('<p class="muted">Aucune fermeture pour l\'instant.</p>')}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const f = liste[Number(b.dataset.i)];
    const m2 = modale(html`<div class="apercu">${brut(versHtml(docFermeture(f, params())))}</div>
      <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-imp>Réimprimer</button></div>`, { large: true });
    m2.querySelector('[data-imp]').onclick = () => imprimer('ticket', docFermeture(f, params()), imprimantes());
  });
}

// ------------------------------------------------------------------ Carte modifiable sur la caisse
// Les produits sont rangés comme sur l'écran de vente : toucher pour modifier, appui long + glisser pour déplacer, ＋ pour ajouter.
const COULEURS = ['#e07b53', '#c0392b', '#d35d8c', '#7b5cc4', '#4f7fc0', '#2a9d8f', '#3e7c68', '#8a9a3a', '#c98a1c', '#8d6e63', '#5c6b7a', '#2b2d33'];
const FRACTIONS = [[1, 1, '1 entier'], [1, 2, '1/2'], [1, 4, '1/4'], [1, 6, '1/6 · verre de vin'], [1, 12, '1/12'], [1, 20, '1/20'], [1, 50, '1/50 · demi pression (fût 25 L)']];
const UNITES = ['bouteille', 'fût', 'pièce', 'portion', 'kg', 'L', 'boîte', 'pack'];
const fmtQ = q => { const n = Math.round(Number(q) * 100) / 100; return String(n).replace('.', ','); };
const nomFraction = (q, p) => (Number(p) === 1 ? (Number(q) === 1 ? '1 entier' : fmtQ(q)) : `${fmtQ(q)}/${p}`);

async function editeurCarte() {
  let C;
  try { C = await appel('caisse_carte'); } catch (e) { return toast(e.message, 'err'); }
  if (!C.peut_modifier) return toast('Ton profil ne permet pas de modifier la carte.', 'err');
  const E = { cat: C.categories.find(k => k.actif)?.id ?? C.categories[0]?.id ?? '', voirRetires: false };
  const fond = document.createElement('div'); fond.className = 'enc3-fond edc-fond'; document.body.appendChild(fond);
  const fermer = async () => { fond.remove(); await rechargerCarte(); rendre(); };
  const maj = r => { C = r; dessiner(); };

  const dessiner = () => {
    const cat = C.categories.find(k => k.id === E.cat);
    const arts = C.articles.filter(a => (a.categorie || '') === (E.cat || '') && (E.voirRetires || a.actif));
    const defil = fond.querySelector('.edc-grille')?.scrollTop || 0;
    fond.innerHTML = html`<header class="enc3-tete"><button class="rond" data-x="fermer" aria-label="Terminer">✕</button>
        <div><h2>✏️ Modifier la carte</h2><small class="muted">Touche un produit pour le changer · appui long puis glisse pour le déplacer</small></div>
        <span class="espace"></span>
        <label class="check"><input type="checkbox" data-x="retires" ${brut(E.voirRetires ? 'checked' : '')}> Voir les produits retirés</label>
        <button class="btn primary grand" data-x="fermer">Terminé</button></header>
      <div class="edc">
        <nav class="edc-cats">${C.categories.map(k => html`<button class="edc-cat ${k.id === E.cat ? 'actif' : ''} ${k.actif ? '' : 'retire'}" data-cat="${k.id}" style="--c:${k.couleur}">
            <i>${logoCat(k)}</i><span>${k.nom}</span><small>${C.articles.filter(a => a.categorie === k.id && a.actif).length}</small></button>`)}
          <button class="edc-cat ajout" data-x="nouvelle-cat"><i>＋</i><span>Catégorie</span></button></nav>
        <section class="edc-main">
          ${cat ? html`<div class="edc-tete"><span class="sec-logo" style="--c:${cat.couleur}">${logoCat(cat)}</span><h3>${cat.nom}</h3>
            <button class="btn" data-x="modifier-cat">Modifier la catégorie</button></div>` : ''}
          <div class="edc-grille grille2">${arts.map(a => html`<button class="tuile edc-tuile ${a.actif ? '' : 'retire'}" data-art="${a.id}" style="--c:${a.couleur || cat?.couleur || '#8a8f98'}">
              <span class="t-nom">${a.nom}</span><span class="t-prix">${nb2(a.prix)}</span>
              ${a.stock_id ? html`<i class="t-stock info">📦 ${nomFraction(a.stock_qte, a.stock_parts)}</i>` : ''}${a.actif ? '' : brut('<i class="t-stock zero">Retiré</i>')}</button>`)}
            <button class="tuile edc-ajout" data-x="nouveau">＋<span>Ajouter un produit</span></button></div>
        </section>
      </div>`;
    const g = fond.querySelector('.edc-grille'); if (g) g.scrollTop = defil;
  };

  // Glisser-déposer pour ranger les produits
  let dr = null, ignorer = false;
  fond.addEventListener('pointerdown', e => {
    const t = e.target.closest('.edc-tuile'); if (!t) return;
    dr = { t, x0: e.clientX, y0: e.clientY, actif: false };
    dr.min = setTimeout(() => {
      if (!dr) return;
      dr.actif = true; if (navigator.vibrate) navigator.vibrate(25);
      const r = t.getBoundingClientRect();
      dr.fantome = t.cloneNode(true); dr.fantome.classList.add('fantome-tuile');
      Object.assign(dr.fantome.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      document.body.appendChild(dr.fantome); dr.dx = e.clientX - r.left; dr.dy = e.clientY - r.top;
      t.classList.add('place-vide');
    }, 300);
  });
  fond.addEventListener('pointermove', e => {
    if (!dr) return;
    if (!dr.actif) { if (Math.hypot(e.clientX - dr.x0, e.clientY - dr.y0) > 10) { clearTimeout(dr.min); dr = null; } return; }
    e.preventDefault();
    Object.assign(dr.fantome.style, { left: e.clientX - dr.dx + 'px', top: e.clientY - dr.dy + 'px' });
    dr.fantome.style.visibility = 'hidden';
    const sous = document.elementFromPoint(e.clientX, e.clientY)?.closest('.edc-tuile, .edc-ajout');
    dr.fantome.style.visibility = '';
    if (sous && sous !== dr.t) {
      const r = sous.getBoundingClientRect();
      if (sous.classList.contains('edc-ajout') || e.clientX > r.left + r.width / 2) sous.classList.contains('edc-ajout') ? sous.before(dr.t) : sous.after(dr.t);
      else sous.before(dr.t);
    }
  });
  const finDr = async () => {
    if (!dr) return;
    clearTimeout(dr.min);
    const { actif, fantome, t } = dr; dr = null;
    if (!actif) return;
    fantome.remove(); t.classList.remove('place-vide');
    ignorer = true; setTimeout(() => { ignorer = false; }, 300);
    const ids = [...fond.querySelectorAll('.edc-tuile')].map(x => x.dataset.art);
    const autres = C.articles.filter(a => (a.categorie || '') === (E.cat || '') && !ids.includes(a.id)).map(a => a.id);
    try { maj(await appel('caisse_carte_ordre', { p_ids: [...ids, ...autres] })); } catch (err) { toast(err.message, 'err'); dessiner(); }
  };
  fond.addEventListener('pointerup', finDr);
  fond.addEventListener('pointercancel', finDr);
  fond.addEventListener('touchmove', e => { if (dr?.actif) e.preventDefault(); }, { passive: false });

  fond.addEventListener('change', e => { if (e.target.dataset.x === 'retires') { E.voirRetires = e.target.checked; dessiner(); } });
  fond.addEventListener('click', async e => {
    if (ignorer) return;
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.x === 'fermer') return fermer();
    if (b.dataset.cat != null) { E.cat = b.dataset.cat; return dessiner(); }
    if (b.dataset.x === 'nouveau') { const r = await ficheProduit(null, C, E.cat); if (r) maj(r); }
    if (b.dataset.art) { const r = await ficheProduit(C.articles.find(a => a.id === b.dataset.art), C, E.cat); if (r) maj(r); }
    if (b.dataset.x === 'nouvelle-cat' || b.dataset.x === 'modifier-cat') {
      const r = await ficheCategorie(b.dataset.x === 'modifier-cat' ? C.categories.find(k => k.id === E.cat) : null);
      if (r) { const avant = new Set(C.categories.map(k => k.id)); C = r; E.cat = r.categories.find(k => !avant.has(k.id))?.id ?? E.cat; dessiner(); }
    }
  });
  dessiner();
}

// Fiche d'un produit de la carte : nom, prix, TVA, envoi, couleur, catégorie, décompte du stock
function ficheProduit(a, C, catDefaut) {
  return new Promise(resolve => {
    const v = { nom: a?.nom || '', prix: a ? nb2(a.prix) : '', tva: Number(a?.tva ?? 10), destination: a?.destination || C.categories.find(k => k.id === catDefaut)?.destination || 'cuisine',
      couleur: a?.couleur || '', categorie: a?.categorie ?? catDefaut ?? '', stock_id: a?.stock_id || '', stock_qte: Number(a?.stock_qte || 1), stock_parts: Number(a?.stock_parts || 1), actif: a?.actif ?? true };
    let stock = C.stock;
    let photo = a ? S.photos[a.id] || '' : '', photoChangee = false;
    const m = modale('<div id="fp"></div>', { large: true, onClose: () => resolve(null) });
    const zone = m.querySelector('#fp');
    const dessiner = () => {
      const st = stock.find(s => s.id === v.stock_id);
      zone.innerHTML = html`<h2>${a ? 'Modifier le produit' : 'Nouveau produit'}</h2>
        <div class="fp-ligne"><label class="fp-nom">Nom<input id="fp-nom" maxlength="40" value="${v.nom}" placeholder="ex. Verre de Côtes du Rhône"></label>
          <label class="fp-prix">Prix TTC<input id="fp-prix" inputmode="decimal" value="${v.prix}" placeholder="0,00"></label></div>
        <h3>Photo</h3><div class="fp-photo">${photo ? html`<img src="${photo}" alt="">` : html`<span class="fp-sans">${icone('photo')}</span>`}
          <label class="btn">${icone('photo')} ${photo ? 'Changer' : 'Ajouter une photo'}<input type="file" accept="image/*" id="fp-fichier" hidden></label>
          ${photo ? brut('<button class="btn ghost" data-x="sans-photo">Retirer</button>') : ''}</div>
        <h3>TVA</h3><div class="segment">${[10, 20, 5.5, 2.1, 0].map(t => html`<button class="${v.tva === t ? 'actif' : ''}" data-tva="${t}">${String(t).replace('.', ',')} %</button>`)}</div>
        <p class="muted small">10 % : nourriture et boissons sans alcool sur place · 20 % : boissons alcoolisées · 5,5 % : à emporter (hors alcool)</p>
        <h3>Envoyé en</h3><div class="segment">${[...S.postes.map(p => [p.code, p.nom]), ['aucune', 'Nulle part']].map(([k, l]) => html`<button class="${v.destination === k ? 'actif' : ''}" data-dest="${k}">${l}</button>`)}</div>
        <h3>Catégorie</h3><div class="fp-cats">${C.categories.map(k => html`<button class="puce ${v.categorie === k.id ? 'actif' : ''}" data-cat="${k.id}">${k.nom}</button>`)}</div>
        <h3>Couleur du bouton</h3><div class="fp-couleurs"><button class="pastille ${v.couleur ? '' : 'actif'} auto" data-coul="">auto</button>${COULEURS.map(c => html`<button class="pastille ${v.couleur === c ? 'actif' : ''}" data-coul="${c}" style="background:${c}"></button>`)}</div>
        <h3>Stock</h3>
        <div class="fp-stock">
          <select id="fp-stock"><option value="">Pas de décompte de stock</option>${stock.map(s => html`<option value="${s.id}" ${brut(s.id === v.stock_id ? 'selected' : '')}>${s.nom} (${fmtQ(s.quantite)} ${s.unite})</option>`)}</select>
          <button class="btn" data-x="nouveau-stock">＋ Nouveau produit de stock</button>
        </div>
        ${st ? html`<p class="fp-dose">1 « ${v.nom || 'produit'} » vendu retire <b>${nomFraction(v.stock_qte, v.stock_parts)}</b> ${st.unite} de « ${st.nom} »</p>
          <div class="fp-cats">${FRACTIONS.map(([q, p, l]) => html`<button class="puce ${v.stock_qte === q && v.stock_parts === p ? 'actif' : ''}" data-frac="${q}/${p}">${l}</button>`)}</div>
          <div class="fp-ligne petite"><label>Quantité<input id="fp-q" inputmode="decimal" value="${fmtQ(v.stock_qte)}"></label><label>divisée par<input id="fp-p" inputmode="numeric" value="${v.stock_parts}"></label>
            <p class="muted small">ex. bouteille de 75 cl servie en verres de 12,5 cl : 1 divisé par 6</p></div>` : ''}
        <div class="actions">${a ? html`<button class="btn ${v.actif ? 'danger' : ''}" data-x="actif">${v.actif ? 'Retirer de la vente' : 'Remettre en vente'}</button>` : ''}
          <span class="espace"></span><button class="btn" data-fermer>Annuler</button><button class="btn primary grand" data-x="ok">Enregistrer</button></div>`;
    };
    const lire = () => {
      v.nom = zone.querySelector('#fp-nom')?.value ?? v.nom; v.prix = zone.querySelector('#fp-prix')?.value ?? v.prix;
      if (zone.querySelector('#fp-q')) { v.stock_qte = Number(zone.querySelector('#fp-q').value.replace(',', '.')) || 1; v.stock_parts = Math.max(1, parseInt(zone.querySelector('#fp-p').value, 10) || 1); }
    };
    zone.addEventListener('change', async e => {
      if (e.target.id === 'fp-stock') { lire(); v.stock_id = e.target.value; dessiner(); }
      if (e.target.id === 'fp-fichier' && e.target.files[0]) {
        lire();
        try { photo = await reduirePhoto(e.target.files[0]); photoChangee = true; dessiner(); } catch (err) { toast(err.message, 'err'); }
      }
    });
    zone.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      lire();
      if (b.dataset.tva) { v.tva = Number(b.dataset.tva); return dessiner(); }
      if (b.dataset.dest) { v.destination = b.dataset.dest; return dessiner(); }
      if (b.dataset.cat) { v.categorie = b.dataset.cat; return dessiner(); }
      if (b.dataset.coul != null) { v.couleur = b.dataset.coul; return dessiner(); }
      if (b.dataset.frac) { const [q, p] = b.dataset.frac.split('/').map(Number); v.stock_qte = q; v.stock_parts = p; return dessiner(); }
      if (b.dataset.x === 'nouveau-stock') { const r = await ficheStock(null); if (r) { stock = r.stock; v.stock_id = r.id; C.stock = r.stock; } return dessiner(); }
      if (b.dataset.x === 'actif') { v.actif = !v.actif; return dessiner(); }
      if (b.dataset.x === 'sans-photo') { photo = ''; photoChangee = true; return dessiner(); }
      if (b.dataset.x === 'ok') {
        const prix = Number(String(v.prix).replace(',', '.'));
        if (!v.nom.trim()) return toast('Donne un nom au produit.', 'err');
        if (!(prix >= 0) || String(v.prix).trim() === '') return toast('Indique le prix.', 'err');
        if (Number(v.tva) !== 20 && boissonAlcoolisee(v.nom, C.categories.find(k => k.id === v.categorie)?.nom) && !(await confirmer(questionTvaAlcool(v.nom.trim(), v.tva), { ok: 'Garder quand même', danger: true }))) return;
        try {
          const r = await appel('caisse_carte_article', { p_article: { id: a?.id || '', nom: v.nom.trim(), prix, tva: v.tva, destination: v.destination, couleur: v.couleur,
            categorie: v.categorie, stock_id: v.stock_id, stock_qte: v.stock_qte, stock_parts: v.stock_parts, actif: v.actif } });
          if (photoChangee) {
            const idArt = a?.id || r.articles.find(x => !C.articles.some(y => y.id === x.id))?.id;
            try { await appel('caisse_photo_article', { p_article: idArt, p_photo: photo }); if (photo) S.photos[idArt] = photo; else delete S.photos[idArt]; }
            catch (err) { toast(/caisse_photo_article|function/i.test(err.message) ? 'Photo non enregistrée : installe supabase/caisse_photos.sql.' : err.message, 'err'); }
          }
          resolve(r); m.closest('.modale-fond').remove(); toast(a ? 'Produit modifié ✓' : 'Produit ajouté ✓');
        } catch (err) { toast(err.message, 'err'); }
      }
    });
    dessiner();
    if (!a) setTimeout(() => zone.querySelector('#fp-nom')?.focus(), 60);
  });
}

// Photo d'un plat : recadrée en carré et réduite (≈ 30 Ko) pour que la carte se charge vite
function reduirePhoto(fichier, cote = 360) {
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => {
      const c = Math.min(img.width, img.height);
      const cv = Object.assign(document.createElement('canvas'), { width: cote, height: cote });
      cv.getContext('2d').drawImage(img, (img.width - c) / 2, (img.height - c) / 2, c, c, 0, 0, cote, cote);
      URL.revokeObjectURL(img.src);
      ok(cv.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => ko(new Error('Image illisible.'));
    img.src = URL.createObjectURL(fichier);
  });
}

function ficheCategorie(k) {
  return new Promise(resolve => {
    const v = { nom: k?.nom || '', couleur: k?.couleur || COULEURS[6], suite: Number(k?.suite || 0), logo: k?.logo || '', actif: k?.actif ?? true };
    const EMOJIS = ['☕', '🍵', '🥤', '🍺', '🍷', '🥂', '🍸', '🍹', '🥃', '💧', '🥐', '🥗', '🍳', '🥩', '🐟', '🍝', '🍔', '🧀', '🍰', '🍨', '⭐', '🌿'];
    const m = modale('<div id="fc"></div>', { onClose: () => resolve(null) });
    const zone = m.querySelector('#fc');
    const dessiner = () => {
      zone.innerHTML = html`<h2>${k ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
        <label>Nom<input id="fc-nom" maxlength="30" value="${v.nom}" placeholder="ex. Vins, Desserts"></label>
        <h3>Logo</h3><div class="fp-couleurs">${EMOJIS.map(x => html`<button class="pastille emoji ${v.logo === x ? 'actif' : ''}" data-logo="${x}">${x}</button>`)}<button class="pastille auto ${v.logo ? '' : 'actif'}" data-logo="">aucun</button></div>
        <h3>Couleur</h3><div class="fp-couleurs">${COULEURS.map(c => html`<button class="pastille ${v.couleur === c ? 'actif' : ''}" data-coul="${c}" style="background:${c}"></button>`)}</div>
        <h3>Envoi en cuisine par défaut</h3><div class="segment">${[0, 1, 2, 3].map(n => html`<button class="${v.suite === n ? 'actif' : ''}" data-suite="${n}">${n ? 'Suite ' + n : 'Direct'}</button>`)}</div>
        <div class="actions">${k ? html`<button class="btn ${v.actif ? 'danger' : ''}" data-x="actif">${v.actif ? 'Masquer la catégorie' : 'Réafficher'}</button>` : ''}<span class="espace"></span>
          <button class="btn" data-fermer>Annuler</button><button class="btn primary" data-x="ok">Enregistrer</button></div>`;
    };
    zone.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      v.nom = zone.querySelector('#fc-nom').value;
      if (b.dataset.logo != null) { v.logo = b.dataset.logo; return dessiner(); }
      if (b.dataset.coul) { v.couleur = b.dataset.coul; return dessiner(); }
      if (b.dataset.suite) { v.suite = Number(b.dataset.suite); return dessiner(); }
      if (b.dataset.x === 'actif') { v.actif = !v.actif; return dessiner(); }
      if (b.dataset.x === 'ok') {
        try { const r = await appel('caisse_carte_categorie', { p_cat: { id: k?.id || '', ...v, nom: v.nom.trim() } }); resolve(r); m.closest('.modale-fond').remove(); }
        catch (err) { toast(err.message, 'err'); }
      }
    });
    dessiner();
  });
}

// ------------------------------------------------------------------ Stock
function ficheStock(s) {
  return new Promise(resolve => {
    const v = { nom: s?.nom || '', unite: s?.unite || 'bouteille', mode: s?.mode || 'general', par_service: s ? fmtQ(s.par_service) : '', alerte: s ? fmtQ(s.alerte) : '',
      bloquer: s?.bloquer ?? false, ref_externe: s?.ref_externe || '', quantite: '' };
    const m = modale('<div id="fs"></div>', { onClose: () => resolve(null) });
    const zone = m.querySelector('#fs');
    const num = x => Number(String(x || '0').replace(',', '.')) || 0;
    const lire = () => zone.querySelectorAll('[data-v]').forEach(i => { v[i.dataset.v] = i.type === 'checkbox' ? i.checked : i.value; });
    const dessiner = () => {
      zone.innerHTML = html`<h2>${s ? 'Produit de stock' : 'Nouveau produit de stock'}</h2>
        <label>Nom<input data-v="nom" maxlength="40" value="${v.nom}" placeholder="ex. Côtes du Rhône 75 cl, Fût de blonde, Tarte du jour"></label>
        <h3>Compté en</h3><div class="fp-cats">${UNITES.map(u => html`<button class="puce ${v.unite === u ? 'actif' : ''}" data-unite="${u}">${u}</button>`)}</div>
        <h3>Type de stock</h3><div class="segment"><button class="${v.mode === 'general' ? 'actif' : ''}" data-mode="general">En continu</button><button class="${v.mode === 'service' ? 'actif' : ''}" data-mode="service">Par service</button></div>
        <p class="muted small">${v.mode === 'service' ? 'Repart à la quantité prévue à chaque « Nouveau service » (ex. 15 tartes du jour par service).' : 'Baisse à chaque vente, monte à chaque livraison (cave, bar, épicerie).'}</p>
        <div class="fp-ligne">
          ${v.mode === 'service' ? html`<label>Quantité par service<input data-v="par_service" inputmode="decimal" value="${v.par_service}"></label>` : ''}
          ${s ? '' : html`<label>Stock actuel<input data-v="quantite" inputmode="decimal" value="${v.quantite}" placeholder="0"></label>`}
          <label>Alerte quand il reste<input data-v="alerte" inputmode="decimal" value="${v.alerte}" placeholder="0"></label></div>
        <label class="check"><input type="checkbox" data-v="bloquer" ${brut(v.bloquer ? 'checked' : '')}> Bloquer la vente quand il n'en reste plus</label>
        <label>Nom sur les factures Brigade (facultatif)<input data-v="ref_externe" maxlength="60" value="${v.ref_externe}" placeholder="ex. CHATEAU X 75CL"></label>
        <p class="muted small">Quand une livraison est pointée dans Brigade, elle entre ici toute seule. Le lien se fait par ce nom, ou à défaut par le nom du produit. Les kg/g et L/cl/ml sont convertis.</p>
        <div class="actions">${s ? brut('<button class="btn danger" data-x="supprimer">Ne plus suivre</button>') : ''}<span class="espace"></span><button class="btn" data-fermer>Annuler</button><button class="btn primary" data-x="ok">Enregistrer</button></div>`;
    };
    zone.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      lire();
      if (b.dataset.unite) { v.unite = b.dataset.unite; return dessiner(); }
      if (b.dataset.mode) { v.mode = b.dataset.mode; return dessiner(); }
      if (b.dataset.x === 'ok' || b.dataset.x === 'supprimer') {
        if (!v.nom.trim()) return toast('Donne un nom.', 'err');
        try {
          const r = await appel('caisse_stock_produit', { p_stock: { id: s?.id || '', nom: v.nom.trim(), unite: v.unite, mode: v.mode, par_service: num(v.par_service), alerte: num(v.alerte),
            bloquer: v.bloquer, ref_externe: v.ref_externe, quantite: num(v.quantite), ...(b.dataset.x === 'supprimer' ? { actif: false } : {}) } });
          resolve(r); m.closest('.modale-fond').remove();
        } catch (err) { toast(err.message, 'err'); }
      }
    });
    dessiner();
  });
}

async function ecranStock() {
  let L;
  try { L = await appel('caisse_stock_liste'); } catch (e) { return toast(e.message, 'err'); }
  const fond = document.createElement('div'); fond.className = 'enc3-fond stk-fond'; document.body.appendChild(fond);
  let filtre = '';
  const etat = s => (Number(s.quantite) <= 0 ? 'zero' : Number(s.quantite) <= Number(s.alerte) ? 'bas' : 'ok');
  const dessiner = () => {
    const liste = L.filter(s => !filtre || s.nom.toLowerCase().includes(filtre));
    fond.innerHTML = html`<header class="enc3-tete"><button class="rond" data-x="fermer" aria-label="Fermer">✕</button>
        <div><h2>📦 Stock</h2><small class="muted">${L.filter(s => etat(s) !== 'ok').length} produit(s) à surveiller</small></div><span class="espace"></span>
        <label class="recherche"><span>🔍</span><input id="stk-q" placeholder="Chercher" value="${filtre}"></label>
        ${L.some(s => s.mode === 'service') ? brut('<button class="btn" data-x="service">🔄 Nouveau service</button>') : ''}
        ${peut('carte') ? brut('<button class="btn primary" data-x="nouveau">＋ Produit de stock</button>') : ''}</header>
      <div class="ferm-corps"><div class="stk-liste">${liste.length ? liste.map(s => html`<div class="stk-ligne ${etat(s)}">
          <div class="stk-nom"><b>${s.nom}</b><small>${s.mode === 'service' ? 'par service · ' + fmtQ(s.par_service) + ' prévus' : 'en continu'}${s.articles.length ? ' · ' + s.articles.join(', ') : ''}</small></div>
          <div class="stk-q"><b>${fmtQ(s.quantite)}</b><small>${s.unite}</small></div>
          <div class="stk-actions"><button class="btn" data-mvt="entree" data-id="${s.id}">＋ Entrée</button><button class="btn" data-mvt="perte" data-id="${s.id}">− Perte</button>
            <button class="btn" data-mvt="inventaire" data-id="${s.id}">✓ Compter</button><button class="icone" data-hist="${s.id}" title="Historique">🕘</button>
            ${peut('carte') ? html`<button class="icone" data-modif="${s.id}" title="Modifier">✏️</button>` : ''}</div></div>`)
        : brut('<p class="muted e3-vide">Aucun produit de stock. Crée-en un, puis relie-le aux produits de la carte (✏️ Carte › produit › Stock).</p>')}</div></div>`;
    const q = fond.querySelector('#stk-q'); if (q && document.activeElement !== q && filtre) { q.focus(); q.setSelectionRange(filtre.length, filtre.length); }
  };
  fond.addEventListener('input', e => { if (e.target.id === 'stk-q') { filtre = e.target.value.toLowerCase(); dessiner(); fond.querySelector('#stk-q').focus(); } });
  fond.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.x === 'fermer') { fond.remove(); await chargerStockArticles(); return rendre(); }
    if (b.dataset.x === 'nouveau') { const r = await ficheStock(null); if (r) { L = r.stock; dessiner(); } }
    if (b.dataset.modif) { const r = await ficheStock(L.find(s => s.id === b.dataset.modif)); if (r) { L = r.stock; dessiner(); } }
    if (b.dataset.x === 'service') {
      if (!(await confirmer('Nouveau service : les produits « par service » repartent à leur quantité prévue.', { ok: 'Lancer le service' }))) return;
      try { L = await appel('caisse_stock_nouveau_service'); toast('Nouveau service ✓'); dessiner(); } catch (err) { toast(err.message, 'err'); }
    }
    if (b.dataset.mvt) {
      const s = L.find(x => x.id === b.dataset.id);
      const titres = { entree: `Entrée de « ${s.nom} »`, perte: `Perte de « ${s.nom} »`, inventaire: `Combien de ${s.unite}(s) de « ${s.nom} » as-tu compté ?` };
      const r = await demanderQuantite(titres[b.dataset.mvt], s, b.dataset.mvt);
      if (!r) return;
      try { L = await appel('caisse_stock_mouvement', { p_stock: s.id, p_type: b.dataset.mvt, p_quantite: r.q, p_libelle: r.lib }); toast('Stock mis à jour ✓'); dessiner(); }
      catch (err) { toast(err.message, 'err'); }
    }
    if (b.dataset.hist) {
      const s = L.find(x => x.id === b.dataset.hist);
      try {
        const h = await appel('caisse_stock_historique', { p_stock: s.id });
        const NOMS = { vente: 'Vente', annulation: 'Annulation', entree: 'Entrée', inventaire: 'Inventaire', perte: 'Perte', service: 'Service', facture: 'Facture' };
        modale(html`<h2>🕘 ${s.nom}</h2><div class="liste-tickets">${h.length ? h.map(x => html`<div class="ticket-ligne"><span>${new Date(x.cree_le).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
          <span>${NOMS[x.type] || x.type}</span><span>${x.libelle}${x.employe_nom ? ' · ' + x.employe_nom : ''}</span><strong>${Number(x.delta) > 0 ? '+' : ''}${fmtQ(x.delta)}</strong><small>→ ${fmtQ(x.apres)}</small></div>`) : brut('<p class="muted">Aucun mouvement.</p>')}</div>
          <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
      } catch (err) { toast(err.message, 'err'); }
    }
  });
  dessiner();
}

function demanderQuantite(titre, s, type) {
  return new Promise(resolve => {
    let saisie = type === 'inventaire' ? '' : '1';
    const m = modale(html`<h2>${titre}</h2>
      <div class="montant-courant"><small>${s.unite}</small><b id="dq">${saisie || '0'}</b></div>
      <div class="pave">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map(k => html`<button data-k="${k}">${k}</button>`)}</div>
      ${type === 'inventaire' ? '' : html`<label>${type === 'entree' ? 'Fournisseur / bon de livraison' : 'Raison'}<input id="dq-lib" maxlength="60" placeholder="${type === 'entree' ? 'ex. Livraison Métro' : 'ex. casse, périmé'}"></label>`}
      <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary grand" data-ok>Valider</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) {
        const k = b.dataset.k;
        if (k === '⌫') saisie = saisie.slice(0, -1); else if (k === ',') { if (!saisie.includes(',')) saisie = (saisie || '0') + ','; } else if (saisie.length < 8) saisie = (saisie === '0' ? '' : saisie) + k;
        m.querySelector('#dq').textContent = saisie || '0';
      }
      if (b.hasAttribute('data-ok')) {
        const q = Number(saisie.replace(',', '.'));
        if (!(q >= 0) || (type !== 'inventaire' && !q)) return toast('Indique une quantité.', 'err');
        resolve({ q, lib: m.querySelector('#dq-lib')?.value.trim() || '' }); m.closest('.modale-fond').remove();
      }
    });
  });
}

// ------------------------------------------------------------------ Profils et droits (sur la caisse)
async function ecranProfils() {
  let d;
  try { d = await appel('caisse_profils'); } catch (e) { return toast(e.message, 'err'); }
  const profils = ['administrateur', 'directeur', 'manager', 'serveur'];
  const equipe = d.equipe.map(x => ({ ...x }));
  const droits = Object.fromEntries(profils.map(p => [p, [...(d.droits[p] || [])]]));
  const m = modale('<div id="profils"></div>', { large: true });
  const zone = m.querySelector('#profils');
  const dessiner = () => {
    zone.innerHTML = html`<h2>👥 Profils et droits</h2>
      <h3>Qui a quel profil ?</h3>
      <div class="pr-equipe">${equipe.map(e => html`<div class="pr-ligne"><span class="avatar">${e.prenom[0]}</span><b>${e.prenom} ${e.initiale ? e.initiale + '.' : ''}</b>
        <div class="segment">${profils.map(p => html`<button class="${e.profil === p ? 'actif' : ''}" data-emp="${e.id}" data-p="${p}">${NOMS_PROFILS[p]}</button>`)}</div></div>`)}</div>
      <h3>Ce que chaque profil peut faire</h3>
      <table class="pr-droits"><thead><tr><th></th>${profils.map(p => html`<th>${NOMS_PROFILS[p]}</th>`)}</tr></thead>
        <tbody>${d.catalogue.map(c => html`<tr><td>${c.nom}</td>${profils.map(p => html`<td><button class="coche ${droits[p].includes(c.cle) ? 'oui' : ''}" data-dp="${p}" data-cle="${c.cle}" ${brut(p === 'administrateur' ? 'disabled' : '')}>${droits[p].includes(c.cle) ? '✓' : ''}</button></td>`)}</tr>`)}</tbody></table>
      <p class="muted small">L'administrateur a toujours tous les droits. Sans le droit « Annuler un article déjà envoyé », il faut le code d'un responsable qui a le droit « Autoriser ».</p>
      <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary grand" data-ok>Enregistrer</button></div>`;
  };
  zone.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.emp) { equipe.find(x => x.id === b.dataset.emp).profil = b.dataset.p; dessiner(); }
    if (b.dataset.dp) { const l = droits[b.dataset.dp]; const i = l.indexOf(b.dataset.cle); if (i >= 0) l.splice(i, 1); else l.push(b.dataset.cle); dessiner(); }
    if (b.hasAttribute('data-ok')) {
      try {
        await appel('caisse_profils_enregistrer', { p_equipe: equipe.map(({ id, profil }) => ({ id, profil })), p_droits: { directeur: droits.directeur, manager: droits.manager, serveur: droits.serveur } });
        m.fermer(); toast('Profils enregistrés ✓'); await chargerDroits(); rendre();
      } catch (err) { toast(err.message, 'err'); }
    }
  });
  dessiner();
}

// ------------------------------------------------------------------ Actions de la note
function menuPlus() {
  const c = S.cmd;
  const tel = estTel(); const s = suiteAReclamer(c);
  const m = modale(html`<h2>${c.table ? 'Table ' + c.table : c.libelle || 'Comptoir'}</h2><div class="menu-actions">
    ${tel ? html`<button data-x="diviser" ${brut(c.lignes.length ? '' : 'disabled')}>${icone('diviser')} Diviser l'addition</button>
      <button data-x="remise" ${brut(c.lignes.length ? '' : 'disabled')}>${icone('remise')} Appliquer une remise</button>
      ${s != null ? html`<button data-x="reclamer">${icone('toque')} Réclamer ${nomSuite(s)}</button>` : ''}
      <button data-x="addition" ${brut(c.lignes.length ? '' : 'disabled')}>${icone('imprimer')} Imprimer l'addition</button>
      <button data-x="encaisser" ${brut(c.lignes.length && peut('encaisser') ? '' : 'disabled')}>${icone('carte')} Encaisser</button>` : ''}
    <button data-x="client">${icone('etoile')} ${c.client ? 'Client : ' + c.client : 'Carte fidélité / nouveau fidèle'}</button>
    ${c.client ? html`<button data-x="telephone" ${brut(c.lignes.length ? '' : 'disabled')}>📱 Le client paie sur son téléphone (QR)</button>` : ''}
    <button data-x="allergenes">⚠️ Allergènes de la table${texteAllergies(c) ? ' : ' + texteAllergies(c) : ''}</button>
    <button data-x="payer-articles" ${brut(c.lignes.length ? '' : 'disabled')}>💳 Payer une partie (par articles)</button>
    ${avecPlaces() ? html`<button data-x="payer-place" ${brut(c.lignes.some(l => l.place) ? '' : 'disabled')}>🪑 Payer par place</button>` : ''}
    <button data-x="addition-separee" ${brut(c.lignes.length ? '' : 'disabled')}>🧾 Imprimer une addition séparée</button>
    <button data-x="transferer" ${brut(c.lignes.length && peut('transferer') ? '' : 'disabled')}>↔️ Transférer vers une autre table</button>
    <button data-x="infos">🪑 Couverts, table, nom</button>
    <button data-x="abandonner" ${brut(c.lignes.length ? 'disabled' : '')}>🗑 Supprimer la commande vide</button>
  </div><div class="actions"><button class="btn" data-fermer>Fermer</button></div>`);
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    m.fermer();
    try { await vider(); } catch { return; }
    if (b.dataset.x === 'payer-articles') choisirArticles('Payer une partie', 'Encaisser la sélection').then(sel => sel && encaisser(sel));
    if (b.dataset.x === 'payer-place') choisirArticles('Payer par place', 'Encaisser la sélection', { parPlace: true }).then(sel => sel && encaisser(sel));
    if (b.dataset.x === 'transferer') transferer();
    if (b.dataset.x === 'addition-separee') choisirArticles('Addition séparée', 'Imprimer').then(sel => sel && additionSeparee(sel));
    if (b.dataset.x === 'infos') infosCommande();
    if (b.dataset.x === 'diviser') menuDiviser();
    if (b.dataset.x === 'remise') remiseTable();
    if (b.dataset.x === 'reclamer') reclamer(s);
    if (b.dataset.x === 'addition') addition();
    if (b.dataset.x === 'encaisser') encaisser();
    if (b.dataset.x === 'client') ouvrirClient();
    if (b.dataset.x === 'allergenes') allergenesTable();
    if (b.dataset.x === 'telephone') qrTelephone(c);
    if (b.dataset.x === 'abandonner') {
      if (!(await confirmer('Supprimer cette commande vide ?', { ok: 'Supprimer', danger: true }))) return;
      try { await appel('caisse_commande_abandonner', { p_commande: c.id }); S.cmd = null; S.vue = 'salle'; rafraichir(); } catch (err) { toast(err.message, 'err'); }
    }
  });
}

// Diviser l'addition : par personne (parts égales), par montant, par articles ou par place
function menuDiviser() {
  const c = S.cmd; if (!c) return;
  const m = modale(html`<h2>Diviser l'addition</h2><p class="muted">${titreCmd(c)} · ${eur(totalAffiche())}</p><div class="menu-actions">
    <button data-x="personne">${icone('couverts')} Par personne (parts égales)</button>
    <button data-x="montant">${icone('especes')} Par montant</button>
    <button data-x="articles">${icone('liste')} Par articles</button>
    ${avecPlaces() ? html`<button data-x="place" ${brut(c.lignes.some(l => l.place) ? '' : 'disabled')}>🪑 Par place</button>` : ''}
    <button data-x="separee">${icone('imprimer')} Imprimer une addition séparée</button>
  </div><div class="actions"><button class="btn" data-fermer>Fermer</button></div>`);
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    m.fermer();
    try { await vider(); } catch { return; }
    const x = b.dataset.x;
    if (x === 'personne') encaisser(null, { choix: 'part', parts: Math.max(2, Number(S.cmd.couverts) || 2) });
    if (x === 'montant') encaisser(null, { choix: 'libre' });
    if (x === 'articles') choisirArticles('Payer une partie', 'Encaisser la sélection').then(sel => sel && encaisser(sel));
    if (x === 'place') choisirArticles('Payer par place', 'Encaisser la sélection', { parPlace: true }).then(sel => sel && encaisser(sel));
    if (x === 'separee') choisirArticles('Addition séparée', 'Imprimer').then(sel => sel && additionSeparee(sel));
  });
}

// Remise ou offert sur plusieurs lignes d'un coup (droit « remise », tracé dans le journal par la base)
async function remiseTable() {
  try { await vider(); } catch { return; }
  const c = S.cmd; if (!c?.lignes.length) return toast('Rien sur la note.', 'err');
  if (!peut('remise')) return toast('Ton profil ne permet pas les remises ni les offerts.', 'err');
  let taux = 10; const sel = new Set(c.lignes.map(l => l.id));
  const m = modale('<div id="rm"></div>', { large: true });
  const zone = m.querySelector('#rm');
  const dessiner = () => {
    const base = c.lignes.filter(l => sel.has(l.id)).reduce((t, l) => t + Number(l.prix) * l.quantite, 0);
    zone.innerHTML = html`<h2>Appliquer une remise</h2>
      <div class="choix-remise">${[[10, '−10 %'], [15, '−15 %'], [20, '−20 %'], [50, '−50 %'], [100, 'Offert'], [0, 'Sans remise']].map(([r, l]) => html`<button class="puce ${taux === r ? 'actif' : ''}" data-r="${r}">${l}</button>`)}</div>
      <p class="muted small">Sur les articles cochés :</p>
      <div class="selection">${c.lignes.map(l => html`<button class="sel-ligne ${sel.has(l.id) ? 'choisie' : ''}" data-l="${l.id}"><span>${l.quantite} × ${l.libelle}${Number(l.remise) ? html` <small class="offert">(${Number(l.remise) === 100 ? 'offert' : '−' + nb2(l.remise).replace(',00', '') + ' %'})</small>` : ''}</span><b>${eur(Number(l.prix) * l.quantite)}</b></button>`)}</div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary grand" data-ok ${brut(sel.size ? '' : 'disabled')}>Appliquer · ${taux ? '− ' + eur(arrondi(base * taux / 100)) : 'prix normal'}</button></div>`;
  };
  zone.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.r != null) { taux = Number(b.dataset.r); return dessiner(); }
    if (b.dataset.l) { sel.has(b.dataset.l) ? sel.delete(b.dataset.l) : sel.add(b.dataset.l); return dessiner(); }
    if (b.hasAttribute('data-ok')) {
      m.classList.add('occupe');
      try {
        let r = null;
        for (const l of c.lignes.filter(x => sel.has(x.id) && Number(x.remise) !== taux)) {
          r = await appel('caisse_ligne_modifier', { p_ligne: l.id, p_quantite: l.quantite, p_remise: taux, p_note: l.note, p_suite: l.suite });
        }
        if (r) majCommande(r);
        m.fermer(); toast(taux ? (taux === 100 ? 'Offert ✓' : `Remise de ${taux} % appliquée ✓`) : 'Prix normal rétabli');
      } catch (err) { m.classList.remove('occupe'); toast(err.message, 'err'); }
    }
  });
  dessiner();
}

// Boutons − et + d'une ligne du ticket
async function changerQuantite(type, ref, delta) {
  if (type === 'attente') {
    const a = S.attente[Number(ref)]; if (!a) return;
    if (a.essaye && delta > 0) S.attente.push({ ...a, cle: null, essaye: false, quantite: delta });
    else a.quantite += delta;
    if (a.quantite <= 0) S.attente.splice(Number(ref), 1);
    garderAttente();
    clearTimeout(minuteurAttente); minuteurAttente = setTimeout(viderPlusTard, 900);
    if (navigator.vibrate) navigator.vibrate(8);
    return rendre();
  }
  const l = S.cmd?.lignes.find(x => x.id === ref); if (!l) return;
  try { await vider(); } catch { return; }
  if (delta > 0 && l.envoye) {
    // Déjà en cuisine : on ajoute un nouvel article identique, qui partira au prochain envoi
    const a = S.init.articles.find(x => x.id === l.article);
    S.attente.push({ article: l.article, nom: l.libelle, prix: Number(l.prix), destination: l.destination || a?.destination, quantite: 1, note: l.note || '', suite: Number(l.suite) || 0, place: Number(l.place) || 0, options: l.options || [] });
    rendre(); retourVisuel(l.article);
    clearTimeout(minuteurAttente); minuteurAttente = setTimeout(viderPlusTard, 900);
    return;
  }
  if (delta < 0 && (l.envoye || l.quantite <= 1)) return annulerLigne(l, { quantite: 1 });
  try { majCommande(await appel('caisse_ligne_modifier', { p_ligne: l.id, p_quantite: l.quantite + delta, p_remise: Number(l.remise), p_note: l.note, p_suite: l.suite })); }
  catch (e) { toast(e.message, 'err'); }
}

// Sélection d'articles (avec quantités) pour payer ou transférer une partie de la note
function choisirArticles(titre, bouton, { toutParDefaut = false, parPlace = false } = {}) {
  return new Promise(resolve => {
    const lignes = S.cmd.lignes;
    const q = Object.fromEntries(lignes.map(l => [l.id, toutParDefaut ? l.quantite : 0]));
    const places = [...new Set(lignes.map(l => Number(l.place) || 0))].filter(Boolean).sort((a, b) => a - b);
    const m = modale(html`<h2>${titre}</h2><p class="muted">${parPlace ? 'Choisis une place (les articles « Table » sont à répartir à la main).' : 'Touche les articles concernés.'}</p>
      ${avecPlaces() && places.length ? html`<div class="choix-remise">${places.map(p => html`<button class="puce" data-selplace="${p}">Place ${p}</button>`)}</div>` : ''}
      <div class="selection">${lignes.map(l => html`<div class="sel-ligne" data-id="${l.id}">
        <button class="sel-nom" data-tout="${l.id}"><span>${brut(avecPlaces() && l.place ? `<em class="pl">P${l.place}</em>` : '')}${l.libelle}${brut(l.options?.length ? `<small>${esc(libOptions(l.options))}</small>` : '')}</span><small>${nb2(l.prix * (1 - l.remise / 100))} €/u</small></button>
        <div class="sel-q">${l.quantite > 1 ? html`<button class="rond petit" data-m="${l.id}">−</button>` : ''}<strong data-qv="${l.id}">0</strong>/${l.quantite}${l.quantite > 1 ? html`<button class="rond petit" data-p="${l.id}">+</button>` : ''}</div>
      </div>`)}</div>
      <div class="actions"><button class="btn" data-tous>Tout</button><button class="btn" data-fermer>Annuler</button><button class="btn primary grand" data-ok>${bouton} · <span id="st">0,00</span> €</button></div>`, { large: true, onClose: () => resolve(null) });
    const maj = () => {
      let t = 0;
      for (const l of lignes) {
        const n = q[l.id]; t += l.prix * n * (1 - l.remise / 100);
        m.querySelector(`[data-qv="${l.id}"]`).textContent = n;
        m.querySelector(`.sel-ligne[data-id="${l.id}"]`).classList.toggle('choisie', n > 0);
      }
      m.querySelector('#st').textContent = nb2(arrondi(t));
    };
    m.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const l = id => lignes.find(x => x.id === id);
      if (b.dataset.tout) { q[b.dataset.tout] = q[b.dataset.tout] ? 0 : l(b.dataset.tout).quantite; maj(); }
      if (b.dataset.m) { q[b.dataset.m] = Math.max(0, q[b.dataset.m] - 1); maj(); }
      if (b.dataset.p) { q[b.dataset.p] = Math.min(l(b.dataset.p).quantite, q[b.dataset.p] + 1); maj(); }
      if (b.hasAttribute('data-tous')) { lignes.forEach(x => { q[x.id] = x.quantite; }); maj(); }
      if (b.dataset.selplace) {
        const p = Number(b.dataset.selplace);
        lignes.forEach(x => { q[x.id] = (Number(x.place) || 0) === p ? x.quantite : 0; });
        m.querySelectorAll('[data-selplace]').forEach(x => x.classList.toggle('actif', x === b)); maj();
      }
      if (b.hasAttribute('data-ok')) {
        const sel = lignes.filter(x => q[x.id] > 0).map(x => ({ id: x.id, quantite: q[x.id], montant: arrondi(x.prix * q[x.id] * (1 - x.remise / 100)) }));
        if (!sel.length) return toast('Choisis au moins un article.', 'err');
        resolve(sel); m.closest('.modale-fond').remove();
      }
    });
    maj();
  });
}

async function transferer() {
  const sel = await choisirArticles('Transférer', 'Choisir la destination', { toutParDefaut: true });
  if (!sel) return;
  const tout = sel.length === S.cmd.lignes.length && sel.every(s => s.quantite === S.cmd.lignes.find(l => l.id === s.id).quantite);
  const occupees = new Set(S.commandes.filter(c => c.table_id).map(c => c.table_id));
  const onglets = ongletsSalles();
  const m = modale(html`<h2>Vers quelle table ?</h2>
    ${onglets.map(s => {
      const tables = S.init.tables.filter(t => (s.id === 'autres' ? !S.init.salles.some(x => x.id === t.salle_id) : t.salle_id === s.id) && t.id !== S.cmd.table_id);
      return tables.length ? html`<h3>${s.nom}</h3><div class="grille-dest">${tables.map(t => html`<button class="dest ${occupees.has(t.id) ? 'occupee' : ''}" data-t="${t.id}">${t.nom}</button>`)}</div>` : '';
    })}
    <div class="actions"><button class="btn" data-comptoir>Vers une vente sans table</button><button class="btn" data-fermer>Annuler</button></div>`, { large: true });
  const aller = async (table, libelle) => {
    try {
      const r = await appel('caisse_transferer', { p_commande: S.cmd.id, p_lignes: tout ? null : sel.map(({ id, quantite }) => ({ id, quantite })), p_table: table, p_libelle: libelle });
      m.fermer(); toast(r.client_non_repris ? `Transfert fait. La table a déjà une carte de fidélité : celle de ${r.client_non_repris} n'est pas reprise.` : 'Transfert fait ✓', r.client_non_repris ? 'err' : '');
      if (r.source) majCommande(r.source); else { S.cmd = null; S.vue = 'salle'; }
      rafraichir();
    } catch (e) { toast(e.message, 'err'); }
  };
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-t]'); if (b) return aller(b.dataset.t, null);
    if (e.target.closest('[data-comptoir]')) { const nom = await demander('Nom de la vente sans table', { valeur: 'Comptoir' }); if (nom != null) aller(null, nom || 'Comptoir'); }
  });
}

async function infosCommande() {
  const c = S.cmd;
  const m = modale(html`<h2>Commande</h2>
    ${c.table_id ? '' : html`<label>Nom<input id="lib" maxlength="30" value="${c.libelle}" placeholder="ex. Marc, à emporter"></label>`}
    <label>Couverts<input id="cv" type="number" min="0" max="99" inputmode="numeric" value="${c.couverts}"></label>
    <p class="muted small">Pour changer de table, utilise « Transférer ».</p>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-ok>Enregistrer</button></div>`);
  m.querySelector('[data-ok]').onclick = async () => {
    try {
      majCommande(await appel('caisse_commande_maj', { p_commande: c.id, p_table: c.table_id, p_libelle: m.querySelector('#lib')?.value ?? c.libelle, p_couverts: Number(m.querySelector('#cv').value) || 0 }));
      m.fermer();
    } catch (e) { toast(e.message, 'err'); }
  };
}

// ------------------------------------------------------------------ Envoi, réclame, addition
const nomPoste = code => S.postes.find(p => p.code === code)?.nom || code;

async function imprimerBons(bons, base) {
  const erreurs = [];
  for (const [dest, lignes] of Object.entries(bons || {})) {
    const doc = docBon(dest, { allergies: texteAllergies(S.cmd), ...base, lignes, poste: nomPoste(dest) });
    const res = await imprimer(dest, doc, imprimantes());
    if (!res.ok && !res.absente) erreurs.push({ dest, doc, message: res.message });
  }
  if (erreurs.length) problemeImpression(erreurs);
  return !erreurs.length;
}

async function envoyer() {
  try { await vider(); } catch { return; }
  try {
    const r = await appel('caisse_envoyer', { p_commande: S.cmd.id });
    majCommande(r.commande);
    chargerSuivi();
    const ok = await imprimerBons(r.bons, r);
    if (!ok) return;
    toast(Object.keys(r.bons).length ? 'Envoyé ✓' : 'Rien de nouveau à envoyer');
    if (!estTel()) { S.cmd = null; S.vue = 'salle'; rafraichir(); }
  } catch (e) { toast(e.message, 'err'); }
}

async function reclamer(suite) {
  try {
    const r = await appel('caisse_reclamer', { p_commande: S.cmd.id, p_suite: suite });
    majCommande(r.commande);
    if (await imprimerBons(r.bons, { ...r, reclame: suite })) toast(`${nomSuite(suite)} réclamée ✓`);
    chargerSuivi();
  } catch (e) { toast(e.message, 'err'); }
}

async function addition() {
  try { await vider(); } catch { return; }
  try {
    const c = await appel('caisse_addition', { p_commande: S.cmd.id });
    majCommande(c);
    const tel = c.client ? await lienTelephone(c).catch(() => null) : null;
    const r = await imprimer('ticket', docAddition({ ...c, telephone: tel }, params()), imprimantes());
    if (!r.ok) toast(r.message, 'err'); else if (!r.navigateur) toast('Addition imprimée');
  } catch (e) { toast(e.message, 'err'); }
}

async function additionSeparee(sel) {
  try {
    const c = await appel('caisse_addition_partielle', { p_commande: S.cmd.id, p_lignes: sel.map(({ id, quantite }) => ({ id, quantite })) });
    majCommande(c);
    const lignes = sel.map(x => { const l = S.cmd.lignes.find(y => y.id === x.id); return { ...l, quantite: x.quantite, montant: x.montant }; });
    const doc = docAddition({ ...c, lignes, total: arrondi(sel.reduce((t, x) => t + x.montant, 0)), regle: 0, partielle: true }, params());
    const r = await imprimer('ticket', doc, imprimantes());
    if (!r.ok) toast(r.message, 'err'); else if (!r.navigateur) toast('Addition séparée imprimée');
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

// ------------------------------------------------------------------ Encaissement en 3 colonnes
// À gauche : la note de la table (ce qui reste à payer). Au milieu : la note partielle (les articles qu'on choisit de régler)
// et, dessous, les encaissements et la division. À droite : ce qui a déjà été réglé (tickets de la table).
const ICONES_MODES = { cb: '💳', especes: '💶', titre_resto: '🎫', cheque: '✍️', autre: '•••', compte: '📒', en_ligne: '📱' };
const prixU = l => Number(l.prix) * (1 - Number(l.remise || 0) / 100);
const montantSel = (l, q) => (q >= l.quantite ? Number(l.montant) : arrondi(prixU(l) * q));

// Paiement commencé et pas validé (coupure de courant après le terminal de carte) : gardé sur la note et sur l'appareil
const CLE_PAIEMENTS = 'caisse-paiements';
const lirePaiements = () => { try { return JSON.parse(localStorage.getItem(CLE_PAIEMENTS) || '{}') || {}; } catch { return {}; } };
const paiementCommence = c => { const p = lirePaiements()[c?.id] || c?.paiement; return p?.regs?.length ? p : null; };
function noterPaiement(id, p) {
  try {
    const l = lirePaiements();
    for (const k of Object.keys(l)) if (Date.now() - (l[k].t || 0) > 2 * 86400000) delete l[k];
    if (p) l[id] = { ...p, t: Date.now(), le: new Date().toISOString(), par: S.moi?.prenom || '' }; else delete l[id];
    localStorage.setItem(CLE_PAIEMENTS, JSON.stringify(l));
  } catch {}
  return appel('caisse_paiement_noter', { p_commande: id, p_paiement: p }).catch(() => {});
}

async function encaisser(preselection = null, depart = {}) {
  if (S.horsLigne || estLocale(S.cmd)) return toast('Pas de connexion : l\'encaissement attend le retour du réseau (la note est gardée).', 'err');
  try { await vider(); } catch { return; }
  if (!S.cmd?.lignes.length) return toast('Rien à encaisser.', 'err');
  const cmdId = S.cmd.id;
  const E = { sel: {}, regs: [], saisie: '', choix: depart.choix || 'reste', parts: depart.parts || 2, occupe: false, articles: false, pourboire: 0, cle: nouvelleCle(), repris: null };
  const commence = paiementCommence(S.cmd);
  if (commence) {
    for (const l of S.cmd.lignes) if (commence.sel?.[l.id]) E.sel[l.id] = Math.min(l.quantite, commence.sel[l.id]);
    E.regs = commence.regs; E.pourboire = Number(commence.pourboire) || 0; E.cle = commence.cle || E.cle; E.repris = commence;
  } else for (const x of preselection || []) E.sel[x.id] = x.quantite;
  const noter = () => noterPaiement(cmdId, E.regs.length ? { regs: E.regs, sel: E.sel, pourboire: E.pourboire, cle: E.cle } : null);
  const bandeauRepris = () => E.repris && E.regs.length ? html`<p class="bandeau-info repris">💳 <b>Paiement commencé à ${heure(E.repris.le)}${E.repris.par ? ' par ' + E.repris.par : ''}, en attente de validation.</b> Si le client a déjà payé, touche « Valider ». Sinon, retire le paiement.</p>` : '';
  const faits = (S.reglesCmd[cmdId] ||= []);
  const fond = document.createElement('div');
  fond.className = 'enc3-fond' + (estTel() ? ' enc-tel' : '');
  document.body.appendChild(fond);
  const fermer = () => { S.surMaj = null; fond.remove(); if (S.vue === 'commande') rendre(); };
  S.surMaj = () => {
    if (!fond.isConnected) return (S.surMaj = null);
    for (const id of Object.keys(E.sel)) if (!S.cmd?.lignes.some(l => l.id === id)) delete E.sel[id];
    if (!E.occupe) dessiner();
  };

  const c = () => S.cmd;
  const lignes = () => c()?.lignes || [];
  const pris = l => Math.min(l.quantite, E.sel[l.id] || 0);
  const selection = () => lignes().filter(l => pris(l) > 0).map(l => ({ id: l.id, quantite: pris(l), montant: montantSel(l, pris(l)) }));
  const totalSel = () => arrondi(selection().reduce((t, x) => t + x.montant, 0));
  const paye = () => arrondi(E.regs.reduce((t, r) => t + r.montant, 0));
  const reste = () => arrondi(totalSel() - paye());
  const part = () => Math.min(reste(), arrondi(Math.ceil((totalSel() / E.parts) * 100) / 100));
  const aPayer = () => (E.choix === 'libre' ? Number(E.saisie || 0) : E.choix === 'part' ? part() : Math.max(0, reste()));
  const resteTable = () => arrondi(Number(c()?.total || 0) - totalSel());
  const toutPris = () => lignes().every(l => pris(l) >= l.quantite);
  const detailLigne = l => brut(`${avecPlaces() && l.place ? `<em class="pl">P${l.place}</em>` : ''}${esc(l.libelle)}${l.options?.length ? `<small>${esc(libOptions(l.options))}</small>` : ''}${Number(l.remise) === 100 ? '<small class="offert">Offert</small>' : Number(l.remise) ? `<small class="offert">Remise ${nb2(l.remise).replace(',00', '')} %</small>` : ''}`);

  // Téléphone : un seul écran simple (total, déjà réglé, reste, grands boutons de paiement), actions en bas
  const dessinerTel = () => {
    const defil = fond.querySelector('.enc-corps')?.scrollTop || 0;
    const ts = totalSel(), r = reste();
    const total = Number(c().total) + Number(c().regle || 0);
    const gauche = lignes().filter(l => l.quantite - pris(l) > 0);
    const montant = ts ? aPayer() : (E.choix === 'part' ? Math.ceil(Number(c().total) / E.parts * 100) / 100 : E.choix === 'libre' ? Number(E.saisie || 0) : Number(c().total));
    const solde = ts > 0 && r <= 0;
    fond.innerHTML = html`<header class="tel-tete"><button class="mp-icone" data-x="fermer" aria-label="Retour">${icone('retour')}</button>
        <div class="tel-titre"><b>Encaisser · ${titreCmd(c())}</b><small>${sousTitreCmd(c())}</small></div>
        <button class="mp-icone ${c().client ? 'actif' : ''}" data-x="client" ${brut(E.regs.length ? 'disabled' : '')} aria-label="Carte fidélité">${icone('etoile')}</button></header>
      <div class="enc-corps ${E.occupe ? 'occupe' : ''}">
        <div class="enc-resume">
          <div><span>Total</span><b>${eur(total)}</b></div>
          <div><span>Déjà réglé</span><b>${eur(Number(c().regle || 0) + paye())}</b></div>
          <div class="reste"><span>Reste à payer</span><b>${eur(Math.max(0, Number(c().total) - paye()))}</b></div>
        </div>
        ${bandeauRepris()}
        ${E.regs.length ? html`<div class="enc-regs">${E.regs.map((x, i) => html`<div class="reg"><span>${ICONES_MODES[x.mode]} ${MODES_LIB[x.mode]}${x.trop ? ` (titre de ${nb2(x.montant + x.trop)} €)` : ''}</span><strong>${eur(x.montant)}</strong><button class="lien" data-suppr="${i}">retirer</button></div>`)}${E.pourboire ? html`<div class="reg pourboire"><span>💶 Pourboire (carte)</span><strong>${eur(E.pourboire)}</strong><button class="lien" data-x="sans-pourboire">retirer</button></div>` : ''}</div>` : ''}
        ${solde ? '' : html`
        <div class="segment large" role="tablist">
          <button class="${E.choix === 'reste' && !E.articles ? 'actif' : ''}" data-choix="reste">${ts && E.regs.length ? 'Le reste' : 'Tout'}</button>
          <button class="${E.choix === 'part' ? 'actif' : ''}" data-choix="part">Par personne</button>
          <button class="${E.choix === 'libre' ? 'actif' : ''}" data-choix="libre">Montant</button>
          <button class="${E.articles ? 'actif' : ''}" data-x="articles" ${brut(E.regs.length ? 'disabled' : '')}>Articles</button>
        </div>
        ${E.choix === 'part' ? html`<div class="enc-parts"><button class="rond" data-parts="-1">−</button><div><b>${E.parts}</b><small>personnes</small></div><button class="rond" data-parts="1">+</button></div>` : ''}
        ${E.choix === 'libre' ? html`<div class="pave">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map(k => html`<button data-k="${k}">${k}</button>`)}</div>
          <div class="billets">${[5, 10, 20, 50, 100].map(b => html`<button class="puce" data-billet="${b}">${b} €</button>`)}</div>` : ''}
        ${E.articles ? html`<div class="enc-articles"><p class="muted small">Touchez les articles payés maintenant${milieuTel().length ? '' : ' (aucun pour l\'instant)'} :</p>
          ${gauche.map(l => { const n = l.quantite - pris(l); return html`<button class="e3-lib" data-prendre="${l.id}"><span class="q">${n}x</span><span class="lib">${detailLigne(l)}</span><span class="m">${nb2(n >= l.quantite ? l.montant : arrondi(prixU(l) * n))}</span></button>`; })}
          ${milieuTel().length ? html`<p class="titre-section">Sur ce paiement</p>${milieuTel().map(l => html`<button class="e3-lib pris" data-rendre="${l.id}"><span class="q">${pris(l)}x</span><span class="lib">${detailLigne(l)}</span><span class="m">${nb2(montantSel(l, pris(l)))}</span></button>`)}` : ''}
        </div>` : ''}`}
        ${faits.length ? html`<p class="titre-section">Justificatifs</p>${faits.map((f, i) => html`<div class="e3-ticket"><div><b>Ticket n°${f.ticket.numero}</b><small>${f.ticket.reglements.map(x => MODES_LIB[x.mode] + ' ' + nb2(x.montant)).join(' + ')}</small></div><strong>${eur(f.ticket.total_ttc)}</strong>
            <div class="e3-imp"><button class="puce" data-imp="${i}">🧾 Note${f.imprime ? ' (duplicata)' : ''}</button><button class="puce" data-imp-repas="${i}">🍽 Repas complet</button></div></div>`)}` : ''}
      </div>
      <div class="barre-tel enc">
        ${solde ? html`<div class="bt-ligne"><span>${r < 0 ? 'À rendre' : 'Soldé'}</span><b class="${r < 0 ? 'rendu' : ''}">${r < 0 ? eur(-r) : eur(ts)}</b></div>
            <button class="mp-btn primaire large" data-x="valider">${icone('coche')}<span>Valider l'encaissement · ${eur(ts)}</span></button>`
          : html`<div class="bt-ligne"><span>${E.choix === 'part' ? `1 part sur ${E.parts}` : ts && E.regs.length ? 'Reste' : 'À encaisser'}</span><b>${eur(montant)}</b></div>
            <div class="modes-tel">
              <button class="mode-tel" data-mode="especes">${icone('especes')}<span>Espèces</span></button>
              <button class="mode-tel" data-mode="cb">${icone('carte')}<span>Carte bancaire</span></button>
              <button class="mode-tel" data-mode="titre_resto">${icone('titre')}<span>Titres restaurant</span></button>
              <button class="mode-tel" data-x="autre-mode">${icone('autres')}<span>Autre moyen</span></button>
              ${c().client ? html`<button class="mode-tel" data-x="compte"><span>📒</span><span>Parti sans payer</span></button>` : ''}
            </div>`}
      </div>`;
    const corps = fond.querySelector('.enc-corps'); if (corps) corps.scrollTop = defil;
  };
  const milieuTel = () => lignes().filter(l => pris(l) > 0);

  const dessiner = () => {
    if (!c()) return fermer();
    if (estTel()) return dessinerTel();
    const defil = [...fond.querySelectorAll('[data-defil]')].map(x => [x.dataset.defil, x.scrollTop]);
    const gauche = lignes().filter(l => l.quantite - pris(l) > 0);
    const milieu = lignes().filter(l => pris(l) > 0);
    const r = reste(), ts = totalSel();
    const places = avecPlaces() ? [...new Set(gauche.map(l => Number(l.place) || 0))].filter(Boolean).sort((a, b) => a - b) : [];
    const dejaSession = arrondi(faits.reduce((t, f) => t + Number(f.ticket.total_ttc), 0));
    const avant = arrondi(Number(c().regle || 0) - dejaSession);
    fond.innerHTML = html`<header class="enc3-tete">
        <button class="rond" data-x="fermer" aria-label="Retour à la note">✕</button>
        <div><h2>Encaissement · ${c().table ? 'Table ' + c().table : c().client ? 'Note de ' + c().client : c().libelle || 'Comptoir'}</h2>
          <small class="muted">${c().couverts ? c().couverts + ' couvert' + (c().couverts > 1 ? 's' : '') + ' · ' : ''}${c().serveur}</small></div>
        <span class="espace"></span>
        <button class="btn-fidele ${c().client ? 'ok' : ''}" data-x="client" ${brut(E.regs.length ? 'disabled' : '')} title="Points fidélité : gagnés au paiement, ce n'est pas un moyen de paiement">${c().client ? '⭐ Points fidélité · ' + c().client : '⭐ Carte fidélité / nouveau fidèle'}</button>
        <div class="enc3-total"><small>Reste sur la table</small><b>${eur(c().total)}</b></div>
      </header>
      <div class="enc3 ${E.occupe ? 'occupe' : ''}">
        <section class="e3-col e3-note">
          <div class="e3-titre"><h3>Note de la table</h3><span class="espace"></span>
            <button class="puce" data-x="tout" ${brut(gauche.length && !E.regs.length ? '' : 'disabled')}>Tout ›</button></div>
          ${places.length ? html`<div class="e3-places">${places.map(p => html`<button class="puce" data-place="${p}" ${brut(E.regs.length ? 'disabled' : '')}>P${p} ›</button>`)}</div>` : ''}
          <div class="e3-liste" data-defil="g">${gauche.length ? gauche.map(l => { const n = l.quantite - pris(l); return html`<div class="e3-ligne">
              <button class="e3-lib" data-prendre="${l.id}" ${brut(E.regs.length ? 'disabled' : '')}><span class="q">${n}x</span><span class="lib">${detailLigne(l)}</span><span class="m">${nb2(n >= l.quantite ? l.montant : arrondi(prixU(l) * n))}</span></button>
              ${E.regs.length ? '' : html`${n > 1 ? html`<button class="e3-mini" data-prendre-tout="${l.id}" title="Tout l'article">»</button>` : ''}${/\(1\/\d+\)$/.test(l.libelle) ? '' : html`<button class="e3-mini" data-diviser="${l.id}" title="Diviser l'article en parts">✂</button>`}`}
            </div>`; }) : brut('<p class="muted e3-vide">Tout est sur la note partielle.</p>')}</div>
          <div class="e3-pied"><span>Reste après cette note</span><b>${eur(resteTable())}</b></div>
        </section>

        <section class="e3-col e3-partielle">
          <div class="e3-titre"><h3>Note partielle</h3><span class="espace"></span>${milieu.length && !E.regs.length ? html`<button class="lien-suite" data-x="vider-sel">Tout retirer</button>` : ''}</div>
          <div class="e3-liste courte" data-defil="m">${milieu.length ? milieu.map(l => html`<button class="e3-lib" data-rendre="${l.id}" ${brut(E.regs.length ? 'disabled' : '')}>
              <span class="q">${pris(l)}x</span><span class="lib">${detailLigne(l)}</span><span class="m">${nb2(montantSel(l, pris(l)))}</span></button>`)
            : brut('<p class="muted e3-vide">Touche les articles à gauche pour les mettre sur cette note,<br>ou choisis directement un moyen de paiement pour régler toute la table.</p>')}</div>
          <div class="e3-pied fort"><span>Total de la note partielle</span><b>${eur(ts)}</b></div>
          <div class="e3-paiement">
            ${bandeauRepris()}
            ${E.regs.length ? html`<div class="enc-regs">${E.regs.map((x, i) => html`<div class="reg"><span>${ICONES_MODES[x.mode]} ${MODES_LIB[x.mode]}${x.trop ? ` (titre de ${nb2(x.montant + x.trop)} €)` : ''}</span><strong>${eur(x.montant)}</strong><button class="lien" data-suppr="${i}">retirer</button></div>`)}${E.pourboire ? html`<div class="reg pourboire"><span>💶 Pourboire (carte)</span><strong>${eur(E.pourboire)}</strong><button class="lien" data-x="sans-pourboire">retirer</button></div>` : ''}</div>` : ''}
            ${ts > 0 && r <= 0 ? html`<div class="solde-ok"><p>${r < 0 ? html`À rendre : <b class="rendu">${eur(-r)}</b>` : 'Note partielle soldée.'}</p>
                <button class="btn primary grand" data-x="valider">Valider l'encaissement · ${eur(ts)}</button></div>`
              : html`<div class="suggestions compactes">
                  <button class="sugg ${E.choix === 'reste' ? 'actif' : ''}" data-choix="reste"><span>${!ts ? 'Toute la table' : E.regs.length ? 'Le restant' : 'Toute la note partielle'}</span><b>${nb2(ts ? r : c().total)}</b></button>
                  <div class="sugg ${E.choix === 'part' ? 'actif' : ''}" data-choix="part"><span>Diviser en parts égales</span>
                    <span class="stepper"><button class="rond petit" data-parts="-1">−</button><b>1/${E.parts}</b><button class="rond petit" data-parts="1">+</button></span><b>${nb2(ts ? part() : arrondi(Math.ceil(Number(c().total) / E.parts * 100) / 100))}</b></div>
                  <button class="sugg ${E.choix === 'libre' ? 'actif' : ''}" data-choix="libre"><span>Montant libre</span><b>${E.saisie ? E.saisie.replace('.', ',') : '›'}</b></button>
                </div>
                ${E.choix === 'libre' ? html`<div class="pave">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map(k => html`<button data-k="${k}">${k}</button>`)}</div>
                  <div class="billets">${[5, 10, 20, 50, 100].map(b => html`<button class="puce" data-billet="${b}">${b} €</button>`)}</div>` : ''}
                <div class="montant-courant"><small>${ts ? (E.regs.length ? 'Reste ' + eur(r) + ' · on encaisse' : 'On encaisse') : 'Toute la table'}</small><b>${eur(ts ? aPayer() : (E.choix === 'part' ? Math.ceil(Number(c().total) / E.parts * 100) / 100 : E.choix === 'libre' ? Number(E.saisie || 0) : c().total))}</b></div>
                <div class="modes2">${Object.entries(MODES).map(([k, v]) => html`<button class="mode2" data-mode="${k}"><i>${ICONES_MODES[k]}</i><span>${v}</span></button>`)}</div>
                ${c().client ? html`<button class="mode2 parti" data-x="compte"><i>📒</i><span>Parti sans payer · mettre en compte</span></button>` : ''}`}
          </div>
        </section>

        <section class="e3-col e3-regle">
          <div class="e3-titre"><h3>Déjà réglé</h3><span class="espace"></span><b>${eur(c().regle || 0)}</b></div>
          <div class="e3-liste" data-defil="d">
            ${avant > 0.004 ? html`<div class="e3-ticket ancien"><div><b>Réglé avant</b><small>sur un autre écran ou plus tôt</small></div><strong>${eur(avant)}</strong></div>` : ''}
            ${faits.length ? faits.map((f, i) => html`<div class="e3-ticket">
                <div><b>Ticket n°${f.ticket.numero}</b><small>${heure(f.ticket.date || new Date())} · ${f.ticket.reglements.map(x => MODES_LIB[x.mode] + ' ' + nb2(x.montant)).join(' + ')}${Number(f.ticket.rendu) ? ' · rendu ' + nb2(f.ticket.rendu) : ''}</small>
                  <small>${f.ticket.lignes.map(l => l.quantite + 'x ' + l.libelle).join(', ')}</small></div>
                <strong>${eur(f.ticket.total_ttc)}</strong>
                <div class="e3-imp"><button class="puce" data-imp="${i}">🧾 Note${f.imprime ? ' (duplicata)' : ''}</button><button class="puce" data-imp-repas="${i}">🍽 Repas complet</button></div>
              </div>`) : (avant > 0.004 ? '' : brut('<p class="muted e3-vide">Aucun règlement pour l\'instant.</p>'))}
          </div>
        </section>
      </div>`;
    for (const [k, y] of defil) { const el = fond.querySelector(`[data-defil="${k}"]`); if (el) el.scrollTop = y; }
  };

  const ligne = id => lignes().find(l => l.id === id);
  const ajouter = async (mode, montant) => {
    const avant = { ...E.sel };
    if (!selection().length) { lignes().forEach(l => { E.sel[l.id] = l.quantite; }); } // aucun article choisi : toute la table
    if (E.choix === 'part' || E.choix === 'reste') montant = aPayer();
    montant = arrondi(montant);
    if (!(montant > 0)) { E.sel = avant; return toast('Indique un montant.', 'err'); }
    let pourboire = 0, trop = 0;
    if (mode !== 'especes' && montant > reste() + 0.001) {
      // Carte : ce qui dépasse la note est un pourboire (hors chiffre d'affaires), rendu en espèces au serveur
      if (mode === 'cb' && S.pb) {
        const pb = arrondi(montant - reste());
        const ok = await confirmer(`Le client paie ${eur(pb)} de plus par carte. C'est un pourboire pour ${c().serveur || 'l\'équipe'} ?${S.pb.rendre_especes !== false ? ` Les ${eur(pb)} lui sont rendus en espèces depuis le tiroir.` : ''}`, { ok: 'Oui, c\'est un pourboire' });
        if (!ok) { E.sel = avant; return; }
        pourboire = pb; montant = reste();
      } else if (mode === 'titre_resto') {
        trop = arrondi(montant - reste());
        if (!(reste() > 0) || !(await confirmer(`Titre papier de ${eur(montant)} pour ${eur(reste())} : on ne rend pas la monnaie sur un titre-restaurant. La vente reste à ${eur(reste())}, le titre est compté en entier à la fermeture. Le client est d'accord ?`, { ok: 'Oui, garder le titre' }))) { E.sel = avant; return; }
        montant = reste();
      } else { E.sel = avant; return toast('Seules les espèces peuvent dépasser le montant dû.', 'err'); }
    } else if (mode === 'cb' && S.pb?.proposer && !E.pourboire) {
      pourboire = await proposerPourboire(montant);
      if (pourboire == null) { E.sel = avant; return; }
    }
    // Terminal de paiement connecté (plus tard) : on attend son accord ; aujourd'hui, saisie manuelle sur le TPE
    E.occupe = true; dessiner();
    if (pourboire) toast(`À taper sur le terminal : ${eur(arrondi(montant + pourboire))} (dont ${eur(pourboire)} de pourboire)`);
    const t = mode === 'compte' ? { ok: true } : await payerAuTerminal({ montant: arrondi(montant + pourboire), mode, reference: cmdId });
    E.occupe = false;
    if (!t.ok) { toast(t.message, 'err'); return dessiner(); }
    E.regs.push(trop ? { mode, montant, trop } : { mode, montant }); E.pourboire = arrondi(E.pourboire + pourboire); E.saisie = ''; if (E.choix === 'libre') E.choix = 'reste';
    E.articles = false;
    if (navigator.vibrate) navigator.vibrate(12);
    noter();
    dessiner();
  };

  // Réponse perdue : on renvoie le même encaissement avec la même clé, la base rend le ticket déjà fait s'il existe
  const envoyer = async args => {
    for (let essai = 0; ; essai++) {
      try { return await appel('caisse_encaisser_cle', { ...args, p_pourboire: E.pourboire, p_cle: E.cle }); }
      catch (e) {
        if (fonctionAbsente(e)) return E.pourboire > 0 ? appel('caisse_encaisser_pourboire', { ...args, p_pourboire: E.pourboire }) : appel('caisse_encaisser_lignes', args);
        if (!erreurReseau(e)) throw e;
        if (essai >= 3) throw new Error('Pas de réponse du réseau. Le paiement est gardé : touche à nouveau « Valider » quand la connexion revient, il n\'y aura jamais deux tickets.');
        await new Promise(ok => setTimeout(ok, 1000 * (essai + 1)));
      }
    }
  };

  const valider = async () => {
    if (E.occupe) return;
    E.occupe = true;
    const especes = arrondi(E.regs.filter(r => r.mode === 'especes').reduce((t, r) => t + r.montant, 0) + Math.min(0, reste()));
    if (especes > 1000 && !(await confirmer(`${eur(especes)} en espèces : la loi interdit plus de 1 000 € en espèces, sauf pour un client qui habite à l'étranger (pièce d'identité à demander). Continuer ?`, { ok: 'Oui, client de l\'étranger', danger: true }))) { E.occupe = false; return dessiner(); }
    dessiner();
    const fusion = Object.values(E.regs.reduce((acc, r) => { (acc[r.mode] ||= { mode: r.mode, montant: 0 }).montant = arrondi(acc[r.mode].montant + r.montant + (r.trop || 0)); return acc; }, {}));
    const client = c().client, couverts = Number(c().couverts) || 0;
    try {
      const pLignes = toutPris() ? null : selection().map(({ id, quantite }) => ({ id, quantite }));
      const r = await envoyer({ p_commande: cmdId, p_reglements: fusion, p_lignes: pLignes });
      noterPaiement(cmdId, null); E.cle = nouvelleCle(); E.repris = null;
      // Points fidélité : demandés après coup, l'appli fidélité ne retient plus le paiement
      const points = r.fidelite?.a_faire ? appel('caisse_fidelite_ticket', { p_ticket: r.ticket.id }).catch(() => ({ ok: false, message: 'ils seront ajoutés tout seuls dès que la connexion revient' })) : null;
      if (Number(r.pourboire_especes) > 0) {
        ouvrirTiroir(imprimantes()).catch(() => {});
        await new Promise(ok => { const m = modale(html`<p class="question">💶 Pourboire : donne <b>${eur(r.pourboire_especes)}</b> en espèces à ${c().serveur || 'l\'équipe'}, pris dans le tiroir.</p>
          <div class="actions"><button class="btn primary" data-fermer>C'est fait</button></div>`, { onClose: ok }); });
      }
      E.pourboire = 0;
      const fait = { ticket: r.ticket, imprime: false };
      faits.push(fait);
      E.sel = {}; E.regs = []; E.saisie = ''; E.choix = 'reste'; E.occupe = false;
      if (r.ticket.reglements.some(x => x.mode === 'especes')) ouvrirTiroir(imprimantes()).then(x => { if (!x.ok && imprimantes().ticket) toast(x.message, 'err'); });
      if (r.reste > 0) { majCommande(r.commande); dessiner(); }
      else {
        S.commandes = S.commandes.filter(x => x.id !== cmdId); S.cmd = null; S.vue = 'salle';
        S.surMaj = null; fond.remove(); delete S.reglesCmd[cmdId]; rendre(); rafraichir();
      }
      proposerNote(fait, { fid: points ? null : r.fidelite, points, client, couverts, apres: () => { if (fond.isConnected) dessiner(); } });
    } catch (err) { E.occupe = false; toast(err.message, 'err'); dessiner(); }
  };

  fond.addEventListener('click', async e => {
    const b = e.target.closest('button, [data-choix]'); if (!b || b.disabled || E.occupe) return;
    const d = b.dataset;
    if (d.x === 'fermer') {
      if (E.regs.length && !(await confirmer('Des paiements saisis ne sont pas encore validés. Les abandonner ? Si la carte du client a déjà été débitée, il faut le rembourser sur le terminal.', { ok: 'Abandonner', danger: true }))) return;
      if (E.regs.length) { E.regs = []; noter(); }
      return fermer();
    }
    if (d.x === 'client') return ouvrirClient();
    if (d.x === 'articles') { E.articles = !E.articles; return dessiner(); }
    if (d.x === 'sans-pourboire') { E.pourboire = 0; noter(); return dessiner(); }
    if (d.x === 'autre-mode') {
      const mode = await new Promise(resolve => {
        const m = modale(html`<h2>Autre moyen de paiement</h2><div class="menu-actions">${Object.entries(MODES).filter(([k]) => !['especes', 'cb', 'titre_resto'].includes(k)).map(([k, v]) => html`<button data-mode="${k}">${ICONES_MODES[k]} ${v}</button>`)}</div>
          <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
        m.addEventListener('click', ev => { const x = ev.target.closest('[data-mode]'); if (x) { resolve(x.dataset.mode); m.closest('.modale-fond').remove(); } });
      });
      if (mode) return ajouter(mode, aPayer());
      return;
    }
    if (d.x === 'compte') {
      const montant = aPayer();
      if (!(montant > 0)) return toast('Rien à mettre en compte.', 'err');
      const ok = await confirmer(`${c().client} part sans payer : ${eur(montant)} mis en compte à son nom, avec la mention « Parti sans payer ». Il pourra régler au comptoir ou sur son téléphone.`, { ok: '📒 Mettre en compte' });
      if (ok) return ajouter('compte', montant);
      return;
    }
    if (d.x === 'tout') { lignes().forEach(l => { E.sel[l.id] = l.quantite; }); return dessiner(); }
    if (d.x === 'vider-sel') { E.sel = {}; return dessiner(); }
    if (d.x === 'valider') return valider();
    if (d.place) { lignes().filter(l => (Number(l.place) || 0) === Number(d.place)).forEach(l => { E.sel[l.id] = l.quantite; }); return dessiner(); }
    if (d.prendre) { const l = ligne(d.prendre); E.sel[l.id] = Math.min(l.quantite, pris(l) + 1); return dessiner(); }
    if (d.prendreTout) { const l = ligne(d.prendreTout); E.sel[l.id] = l.quantite; return dessiner(); }
    if (d.rendre) { const l = ligne(d.rendre); E.sel[l.id] = Math.max(0, pris(l) - 1); return dessiner(); }
    if (d.diviser) {
      const l = ligne(d.diviser);
      const n = await choisirParts(l);
      if (!n) return;
      try { majCommande(await appel('caisse_ligne_diviser', { p_ligne: l.id, p_parts: n })); delete E.sel[l.id]; toast(`${l.libelle} divisé en ${n} parts`); }
      catch (err) { toast(err.message, 'err'); }
      return dessiner();
    }
    if (d.parts) { E.parts = Math.max(2, Math.min(50, E.parts + Number(d.parts))); E.choix = 'part'; return dessiner(); }
    if (d.choix) { E.choix = d.choix; if (estTel()) E.articles = false; return dessiner(); }
    if (d.k) {
      const k = d.k;
      if (k === '⌫') E.saisie = E.saisie.slice(0, -1);
      else if (k === ',') { if (!E.saisie.includes('.')) E.saisie = (E.saisie || '0') + '.'; }
      else if (!/\.\d\d$/.test(E.saisie) && E.saisie.length < 7) E.saisie += k;
      return dessiner();
    }
    if (d.billet) return ajouter('especes', Number(d.billet));
    if (d.mode) return ajouter(d.mode, aPayer());
    if (d.suppr != null) { E.regs.splice(Number(d.suppr), 1); if (!E.regs.some(r => r.mode === 'cb')) E.pourboire = 0; noter(); return dessiner(); }
    if (d.imp != null) return imprimerNote(faits[Number(d.imp)], 0).then(dessiner);
    if (d.impRepas != null) {
      const f = faits[Number(d.impRepas)];
      const n = await choisirCouverts(Number(f.ticket.couverts) || Number(c()?.couverts) || 1, 'Repas complet : couverts', { sansCouverts: false });
      if (n) { await imprimerNote(f, n); dessiner(); }
    }
  });
  dessiner();
}

// Nombre de parts pour diviser un article (ex. une bouteille partagée)
// Proposition de pourboire au paiement par carte (Réglages › Pourboires de l'espace gérant)
function proposerPourboire(montant) {
  const taux = (S.pb?.taux || [5, 10, 15]).filter(x => Number(x) > 0);
  return new Promise(resolve => {
    const m = modale(html`<h2>Un pourboire ?</h2><p class="muted">Paiement par carte de ${eur(montant)}. Le pourboire est pour ${S.cmd?.serveur || 'l\'équipe'}, hors chiffre d'affaires.</p>
      <div class="choix-formule"><button class="puce" data-pb="0">Sans pourboire</button>${taux.map(t => html`<button class="puce" data-pb="${arrondi(montant * t / 100)}">${t} % · ${eur(arrondi(montant * t / 100))}</button>`)}<button class="puce" data-pb="libre">Autre montant</button></div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', async e => {
      const b = e.target.closest('[data-pb]'); if (!b) return;
      if (b.dataset.pb === 'libre') {
        m.closest('.modale-fond').remove();
        const v = await demander('Montant du pourboire (€)', { placeholder: 'ex. 3' });
        const n = arrondi(Number(String(v || '').replace(',', '.')));
        return resolve(v == null ? null : n > 0 && n <= 500 ? n : 0);
      }
      resolve(Number(b.dataset.pb)); m.closest('.modale-fond').remove();
    });
  });
}

function choisirParts(l) {
  return new Promise(resolve => {
    const m = modale(html`<h2>Diviser l'article</h2><p class="muted">${l.libelle} · ${eur(prixU(l))} l'unité</p>
      <div class="pave-couverts">${[2, 3, 4, 5, 6, 7, 8, 10].map(n => html`<button data-n="${n}">${n}</button>`)}</div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) { resolve(Number(b.dataset.n)); m.closest('.modale-fond').remove(); } });
  });
}

// Note client : la première impression est l'original, les suivantes sont des duplicatas (tracés dans le journal)
async function imprimerNote(fait, repas = 0) {
  try {
    const t = fait.imprime ? await appel('caisse_ticket', { p_ticket: fait.ticket.id, p_duplicata: true }) : fait.ticket;
    fait.imprime = true;
    await imprimerTicket(t, { repas });
  } catch (e) { toast(e.message, 'err'); }
}

// Après le règlement : note détaillée, note « repas complet » avec le nombre de couverts, ou pas de note
function proposerNote(fait, { fid = null, points = null, client = null, couverts = 0, apres } = {}) {
  const t = fait.ticket;
  const msgFid = fid ? (fid.ok ? `+${fid.points} point${fid.points > 1 ? 's' : ''} pour ${client || 'le client'} (solde ${fid.solde})` : `Points non crédités : ${fid.message}`) : '';
  const obligatoire = params().note_auto && Number(t.total_ttc) >= 25;
  let n = Number(t.couverts) || couverts || 1;
  let minuteur;
  const m = modale(html`<h2>Encaissé ✓</h2>
    ${Number(t.rendu) ? html`<p class="rendu">À rendre : <strong>${eur(t.rendu)}</strong></p>` : ''}
    <p class="muted">Ticket n°${t.numero} · ${eur(t.total_ttc)}</p>
    ${points ? html`<p class="muted" data-points>⭐ Points fidélité en cours…</p>` : ''}
    ${msgFid ? html`<p class="${fid.ok ? 'fid-ok' : 'erreur'}">${fid.ok ? '⭐ ' : ''}${msgFid}</p>` : ''}
    <h3 class="titre-note">Quelle note ?</h3>
    <div class="choix-note">
      <button class="choix-n" data-detail><b>🧾 Note détaillée</b><small>tous les articles</small></button>
      <div class="choix-n repas"><b>🍽 Repas complet</b><small>pour les notes de frais</small>
        <span class="stepper"><button class="rond petit" data-cv="-1">−</button><b id="nb-cv">${n}</b><button class="rond petit" data-cv="1">+</button></span>
        <small>couvert(s) · ${eur(t.total_ttc / n)} / couvert</small>
        <button class="btn primary" data-repas>Imprimer</button></div>
    </div>
    ${obligatoire ? html`<p class="muted small">Note obligatoire à partir de 25 € : la note détaillée part toute seule dans 20 s.</p>` : ''}
    <div class="actions">${obligatoire ? '' : brut('<button class="btn" data-fermer>Pas de note</button>')}</div>`, {
    onClose: () => { clearTimeout(minuteur); if (obligatoire && !choisi) { choisi = true; imprimerNote(fait, 0).then(() => apres?.()); } else apres?.(); } });
  points?.then(p => {
    const z = m.querySelector('[data-points]'); if (!z || !p) return z?.remove();
    z.className = p.ok ? 'fid-ok' : 'muted';
    z.textContent = p.ok ? `⭐ +${p.points} point${p.points > 1 ? 's' : ''} pour ${client || 'le client'}${p.solde != null ? ` (solde ${p.solde})` : ''}` : `Points fidélité : ${p.message}`;
  });
  let choisi = false;
  const majCv = () => { m.querySelector('#nb-cv').textContent = n; m.querySelector('.repas small:last-of-type').textContent = `couvert(s) · ${eur(t.total_ttc / n)} / couvert`; };
  const choisir = async repas => { choisi = true; clearTimeout(minuteur); m.classList.add('occupe'); await imprimerNote(fait, repas); m.fermer(); };
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    clearTimeout(minuteur);
    if (b.dataset.cv) { n = Math.max(1, Math.min(99, n + Number(b.dataset.cv))); return majCv(); }
    if (b.hasAttribute('data-detail')) choisir(0);
    if (b.hasAttribute('data-repas')) choisir(n);
  });
  if (obligatoire) minuteur = setTimeout(() => { if (m.isConnected && !choisi) choisir(0); }, 20000);
  else if (!Number(t.rendu)) minuteur = setTimeout(() => m.isConnected && m.fermer(), 15000);
}

// ------------------------------------------------------------------ Carte fidélité (Les Fidèles du Bistrot)
let jsQRCharge = null;
function chargerJsQR() {
  jsQRCharge ||= new Promise((ok, ko) => {
    const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
    s.onload = () => ok(window.jsQR); s.onerror = () => ko(new Error('Lecteur de QR indisponible'));
    document.head.appendChild(s);
  });
  return jsQRCharge;
}

function ouvrirClient() {
  if (S.cmd?.client) return ficheClient();
  scannerCarte();
}

// ouvrir = true : la carte ouvre (ou reprend) une note au nom du client (caisse_v29)
async function scannerCarte({ ouvrir = false } = {}) {
  let flux = null, fini = false;
  const m = modale(html`<h2>${ouvrir ? 'Note au nom du client' : 'Carte fidélité'}</h2><p class="muted">${ouvrir ? 'Scanne la carte du client : sa note s\'ouvre à son nom (ou se rouvre s\'il en a déjà une).' : 'Présente le QR code de la carte du client devant la caméra.'}</p>
    <div class="scan"><video playsinline muted></video><canvas hidden></canvas><div class="cadre-scan"></div></div>
    <form class="code-manuel"><input name="code" placeholder="…ou colle le code de la carte" autocomplete="off"><button class="btn">OK</button></form>
    <p class="erreur" id="scan-err"></p>
    <button class="nouveau-fidele" data-nouveau>⭐ Pas encore de carte ? <b>Nouveau fidèle</b><small>le client la crée sur son téléphone en 30 secondes</small></button>
    <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => { fini = true; flux?.getTracks().forEach(t => t.stop()); } });
  const valider = async code => {
    if (fini) return; fini = true; flux?.getTracks().forEach(t => t.stop());
    try {
      if (ouvrir) {
        const r = await appel('caisse_client_ouvrir', { p_qr: code });
        m.closest('.modale-fond')?.remove();
        if (r.reprise) { afficherCommande(r.commande); toast(`Note de ${r.commande.client || r.commande.libelle} reprise`); return; }
        return placerClient(r.commande);
      }
      const r = await appel('caisse_client_scanner', { p_commande: S.cmd.id, p_qr: code });
      m.closest('.modale-fond')?.remove(); majCommande(r.commande); ficheClient(r.fiche);
    } catch (e) { fini = false; m.querySelector('#scan-err').textContent = e.message; demarrerCamera(); }
  };
  m.querySelector('form').onsubmit = e => { e.preventDefault(); if (e.target.code.value.trim()) valider(e.target.code.value.trim()); };
  m.querySelector('[data-nouveau]').onclick = () => { m.fermer(); nouveauFidele(); };
  const video = m.querySelector('video'), canvas = m.querySelector('canvas');
  async function demarrerCamera() {
    try {
      flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = flux; await video.play();
      const detecteur = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      const jsQR = detecteur ? null : await chargerJsQR();
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const boucle = async () => {
        if (fini || !m.isConnected) return;
        if (video.readyState >= 2) {
          try {
            if (detecteur) { const codes = await detecteur.detect(video); if (codes[0]?.rawValue) return valider(codes[0].rawValue); }
            else {
              canvas.width = video.videoWidth; canvas.height = video.videoHeight; ctx.drawImage(video, 0, 0);
              const res = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
              if (res?.data) return valider(res.data);
            }
          } catch {}
        }
        requestAnimationFrame(boucle);
      };
      boucle();
    } catch (e) { m.querySelector('#scan-err').textContent = 'Caméra indisponible : colle ou tape le code de la carte.'; }
  }
  demarrerCamera();
}

// Après le scan d'une carte : installer le client à une table, ou garder sa note sans table (comptoir)
async function placerClient(c) {
  const nom = c.client || c.libelle;
  const occupees = new Set(S.commandes.filter(x => x.table_id && x.id !== c.id).map(x => x.table_id));
  const salles = ongletsSalles();
  const avecTables = (S.init.tables || []).length > 0;
  const m = modale(html`<h2>Note ouverte pour ${nom}</h2><p class="muted">Tu l'installes à une table, ou tu gardes sa note sans table (comptoir) ?</p>
    ${avecTables ? salles.map(sa => {
      const tables = S.init.tables.filter(t => sa.id === 'autres' ? !S.init.salles.some(x => x.id === t.salle_id) : t.salle_id === sa.id);
      return tables.length ? html`<h3>${sa.nom}</h3><div class="grille-dest">${tables.map(t => html`<button class="dest ${occupees.has(t.id) ? 'occupee' : ''}" data-t="${t.id}" ${brut(occupees.has(t.id) ? 'disabled title="Table déjà occupée"' : '')}>${t.nom}</button>`)}</div>` : '';
    }) : ''}
    <div class="actions"><button class="btn primary" data-sans>Sans table (comptoir)</button></div>`, { large: true, onClose: () => afficherCommande(c) });
  m.addEventListener('click', async e => {
    if (e.target.closest('[data-sans]')) { m.fermer(); return; }
    const b = e.target.closest('[data-t]'); if (!b || b.disabled) return;
    const t = S.init.tables.find(x => x.id === b.dataset.t);
    const couverts = await choisirCouverts(t?.places || 1, `${nom} · table ${t?.nom || ''}`);
    if (couverts == null) return;
    try {
      c = await appel('caisse_commande_maj', { p_commande: c.id, p_table: b.dataset.t, p_libelle: c.libelle, p_couverts: couverts });
      m.fermer(); toast(`${nom} installé(e) table ${t?.nom || ''}`);
    } catch (err) { toast(err.message, 'err'); }
  });
}

// ------------------------------------------------------------------ Paiement sur le téléphone du client et « Parti sans payer » (caisse_v30.sql)
// Adresse de la note du client (note.html#<lien>) : page publique, prénom et note seulement
async function lienTelephone(c) {
  const lien = await appel('caisse_note_lien', { p_commande: c.id });
  const url = new URL('note.html', location.href).href.split('#')[0] + '#' + lien;
  let svg = '';
  try { const qr = (await chargerQR())(0, 'M'); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch {}
  return { url, svg };
}

async function qrTelephone(c) {
  let t;
  try { t = await lienTelephone(c); } catch (e) { return toast(e.message, 'err'); }
  modale(html`<h2>📱 ${c.client} paie sur son téléphone</h2>
    <p class="muted">Il scanne ce QR avec l'appareil photo de son téléphone : il voit sa note en direct et paie par carte (Stripe).</p>
    <div class="qr-grand">${brut(t.svg || '')}</div>
    <p class="muted small">Dès que le paiement est reçu, la caisse l'enregistre toute seule (règlement « Payé par téléphone ») et la note se solde. Un responsable le vérifie ensuite dans « Payés par téléphone ».</p>
    <div class="actions"><button class="btn primary" data-fermer>OK</button></div>`);
}

// À chaque actualisation : la caisse enregistre les paiements reçus (seulement quand le service est ouvert)
let enLigneEnCours = false;
async function chargerEnLigne() {
  if (enLigneEnCours || !S.op) return;
  enLigneEnCours = true;
  try {
    const r = await appel('caisse_en_ligne_traiter');
    if (r.enregistres > 0) toast(`📱 ${r.enregistres} paiement${r.enregistres > 1 ? 's' : ''} par téléphone enregistré${r.enregistres > 1 ? 's' : ''} : note soldée, à vérifier`);
    S.enLigne = r;
  } catch {} finally { enLigneEnCours = false; }
}

async function ouvrirEnLigne() {
  let liste;
  try { liste = await appel('caisse_en_ligne_liste'); } catch (e) { return toast(e.message, 'err'); }
  const responsable = ['manager', 'admin', 'proprietaire'].includes(S.moi?.niveau) || S.moi?.responsable;
  const m = modale(html`<h2>📱 Payés par téléphone</h2>
    <p class="muted small">Chaque paiement reçu s'enregistre tout seul à la caisse (note soldée). Vérifie-le (Stripe, montant, client), puis touche « Vérifié ».</p>
    <div class="liste-en-ligne">${liste.length ? liste.map(p => html`<div class="ligne-en-ligne ${p.statut === 'erreur' ? 'erreur' : ''}">
      <div><b>${p.client || 'Client'} · ${eur(p.montant)}</b>
        <small>${p.type === 'compte' ? 'Règlement de compte (Parti sans payer)' : 'Note'}${p.ticket_numero ? ' · ticket n°' + p.ticket_numero : ''} · payé ${p.paye_le ? heure(p.paye_le) : ''}</small>
        <small>${p.statut === 'paye' ? '⏳ Reçu : sera enregistré à l\'ouverture de la caisse' : p.statut === 'erreur' ? '⚠️ ' + p.message : '✓ Payé, enregistré'}</small></div>
      ${p.statut !== 'paye' && responsable ? html`<button class="btn primary" data-verifier="${p.id}">Vérifié ✓</button>` : ''}</div>`)
      : brut('<p class="muted">Rien à vérifier.</p>')}</div>
    ${responsable ? '' : brut('<p class="muted small">Seul un responsable peut cocher « Vérifié ».</p>')}
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-verifier]'); if (!b) return;
    try { await appel('caisse_en_ligne_verifier', { p_id: b.dataset.verifier }); m.fermer(); toast('Paiement vérifié ✓'); chargerEnLigne(); ouvrirEnLigne(); }
    catch (err) { toast(err.message, 'err'); }
  });
}

// Comptes clients : notes « Parti sans payer » à régler au comptoir
async function ouvrirComptes(commande = null) {
  let liste;
  try { liste = await appel('caisse_comptes_liste', { p_commande: commande }); } catch (e) { return toast(e.message, 'err'); }
  const clients = Object.values(liste.reduce((acc, d) => { (acc[d.client_jeton] ||= { nom: d.client, dettes: [] }).dettes.push(d); return acc; }, {}));
  const jourFr = j => new Date(j + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const m = modale(html`<h2>📒 Comptes clients</h2>
    <p class="muted small">Notes laissées « Parti sans payer ». La vente est déjà dans la journée où le client est parti : le règlement solde son compte, sans nouvelle vente.</p>
    ${clients.length ? clients.map((cl, i) => html`<div class="compte-client"><h3>${cl.nom} · ${eur(cl.dettes.reduce((t, d) => t + Number(d.montant), 0))}</h3>
      ${cl.dettes.map(d => html`<p class="muted small"><span class="puce mini danger">Parti sans payer</span> ${jourFr(d.jour)} · ticket n°${d.ticket_numero} · ${eur(d.montant)}</p>`)}
      <button class="btn primary" data-regler="${i}">Il règle maintenant</button></div>`) : brut('<p class="muted">Aucun compte à régler.</p>')}
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-regler]'); if (!b) return;
    const cl = clients[Number(b.dataset.regler)];
    const total = cl.dettes.reduce((t, d) => t + Number(d.montant), 0);
    const mode = await new Promise(resolve => {
      const q = modale(html`<h2>${cl.nom} règle ${eur(total)}</h2><div class="menu-actions">${['especes', 'cb', 'cheque', 'titre_resto'].map(k => html`<button data-mode="${k}">${ICONES_MODES[k]} ${MODES[k]}</button>`)}</div>
        <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
      q.addEventListener('click', ev => { const x = ev.target.closest('[data-mode]'); if (x) { resolve(x.dataset.mode); q.closest('.modale-fond').remove(); } });
    });
    if (!mode) return;
    try {
      await appel('caisse_compte_regler', { p_dettes: cl.dettes.map(d => d.id), p_mode: mode });
      if (mode === 'especes') ouvrirTiroir(imprimantes()).catch(() => {});
      m.fermer(); toast(`Compte de ${cl.nom} réglé ✓`);
    } catch (err) { toast(err.message, 'err'); }
  });
}

// Nouveau fidèle : la caisse affiche un QR vers l'appli fidélité ; le client crée sa carte sur son téléphone
// (il accepte lui-même le règlement et choisit ses consentements SMS : conforme RGPD), puis on scanne sa carte.
let qrCharge = null;
function chargerQR() {
  qrCharge ||= new Promise((ok, ko) => {
    const s = document.createElement('script'); s.src = 'js/vendor/qrcode.js';
    s.onload = () => ok(window.qrcode); s.onerror = () => { qrCharge = null; ko(new Error('Générateur de QR indisponible')); };
    document.head.appendChild(s);
  });
  return qrCharge;
}
// Nouveau fidèle en 20 secondes : le serveur tape prénom + e-mail, le client coche lui-même ses accords sur l'écran
async function nouveauFidele() {
  const regle = CONFIG.fideliteSite.replace(/\/$/, '') + '/reglement.html';
  const m = modale(html`<form class="nf-form" autocomplete="off">
    <h2>⭐ Nouveau fidèle</h2>
    <p class="muted">Sa carte est créée tout de suite et ajoutée à la note. Il la retrouvera sur son téléphone grâce à l'e-mail.</p>
    <div class="nf-champs">
      <label>Prénom *<input name="prenom" required maxlength="40" autocapitalize="words" enterkeyhint="next"></label>
      <label>E-mail *<input name="email" type="email" required maxlength="120" inputmode="email" autocapitalize="off" enterkeyhint="next"></label>
      <label>Téléphone <small>(facultatif)</small><input name="telephone" type="tel" maxlength="20" inputmode="tel"></label>
      <label>Anniversaire <small>(facultatif, pour un verre offert)</small><input name="date_naissance" type="date"></label>
    </div>
    <fieldset class="nf-accords"><legend>À cocher par le client</legend>
      <label class="case"><input type="checkbox" name="majeur"> J'ai 18 ans ou plus</label>
      <label class="case"><input type="checkbox" name="cgu"> J'accepte le <a href="${regle}" target="_blank" rel="noopener">règlement du programme</a></label>
      <label class="case"><input type="checkbox" name="consent_sms"> J'accepte de recevoir les offres du Bistrot par SMS <small>(facultatif)</small></label>
    </fieldset>
    <p class="muted small">Ces informations servent uniquement au programme de fidélité du Bistrot. Le client peut les consulter ou supprimer son compte à tout moment depuis sa carte (<a href="${CONFIG.fideliteSite.replace(/\/$/, '')}/confidentialite.html" target="_blank" rel="noopener">confidentialité</a>).</p>
    <p class="nf-err" role="alert"></p>
    <div class="actions"><button type="button" class="btn" data-qr>Il préfère le faire sur son téléphone</button><button class="btn primary grand" data-creer>Créer la carte</button></div>
  </form>`, { large: true });
  const f = m.querySelector('form'), err = m.querySelector('.nf-err');
  setTimeout(() => f.prenom.focus(), 50);
  m.querySelector('[data-qr]').onclick = () => { m.fermer(); fideleParQR(); };
  f.onsubmit = async e => {
    e.preventDefault(); err.textContent = '';
    if (!f.majeur.checked) return (err.textContent = 'Le client doit confirmer qu\'il a 18 ans ou plus.');
    if (!f.cgu.checked) return (err.textContent = 'Le client doit accepter le règlement du programme.');
    const bouton = m.querySelector('[data-creer]'); bouton.disabled = true; bouton.textContent = 'Création…';
    try {
      const r = await appel('caisse_client_creer', { p_commande: S.cmd?.id || null, p_donnees: {
        prenom: f.prenom.value.trim(), email: f.email.value.trim(), telephone: f.telephone.value.trim(), date_naissance: f.date_naissance.value,
        majeur: f.majeur.checked, cgu: f.cgu.checked, consent_sms: f.consent_sms.checked } });
      m.fermer(); toast(r.message || 'Carte créée ✓');
      if (r.email) envoyerLien(r.email, r.etab).then(ok => toast(ok ? 'Le client reçoit un e-mail pour ouvrir sa carte.' : 'E-mail non parti : le client peut ouvrir sa carte depuis le site des Fidèles.', ok ? undefined : 'err'));
      if (r.commande) { majCommande(r.commande); ficheClient(r.fiche); }
    } catch (ex) { err.textContent = ex.message; bouton.disabled = false; bouton.textContent = 'Créer la carte'; }
  };
}

// Variante : le client crée sa carte lui-même en scannant un QR avec son téléphone
async function fideleParQR() {
  const url = CONFIG.fideliteSite;
  let svg = '';
  try { const qr = (await chargerQR())(0, 'M'); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); }
  catch (e) { toast(e.message, 'err'); }
  const m = modale(html`<div class="nf">
    <h2>⭐ Carte sur son téléphone</h2>
    <div class="nf-etapes">
      <div class="nf-qr">${brut(svg)}</div>
      <ol>
        <li>Le client scanne ce QR avec l'appareil photo de son téléphone.</li>
        <li>Il touche <b>« Créer ma carte »</b> et suit les étapes.</li>
        <li>Sa carte s'affiche : scanne-la, les points de cette note lui sont crédités.</li>
      </ol>
    </div>
    <div class="actions"><button class="btn" data-fermer>Plus tard</button><button class="btn primary grand" data-scanner>📷 Il a sa carte : scanner</button></div>
  </div>`, { large: true });
  m.querySelector('[data-scanner]').onclick = () => { m.fermer(); scannerCarte(); };
}

async function ficheClient(f = null) {
  if (!f) { try { f = await appel('caisse_client_fiche', { p_commande: S.cmd.id }); } catch (e) { return toast(e.message, 'err'); } }
  const ab = f.abonnement || {};
  const cafesNote = S.cmd.lignes.filter(l => Number(l.remise) < 100 && /expresso|espresso|allong|noisette/i.test(l.libelle) && !/double|cr[eè]me|cappuccino/i.test(l.libelle));
  const m = modale(html`<div class="fiche">
    <div class="fiche-tete"><span class="avatar">${(f.prenom || '?')[0]}</span><div><h2>${f.prenom} ${f.initiale ? f.initiale + '.' : ''}</h2><span class="statut">${f.statut}</span></div>
      <div class="pts"><b>${f.points}</b><small>points</small></div></div>
    ${f.prochain_statut ? html`<p class="muted">Encore ${f.manque} points pour devenir « ${f.prochain_statut} ».</p>` : ''}
    ${f.anniversaire ? html`<p class="bandeau-anniv">🎂 C'est son anniversaire ! ${f.anniversaire}</p>` : ''}
    <div class="fiche-dettes" hidden></div>
    <h3>Abonnement café</h3>
    ${!ab.actif ? brut('<p class="muted">Pas d\'abonnement actif.</p>') : ab.cafe_pris ? brut('<p class="muted">Café du jour déjà pris ✓</p>') : !ab.creneau ? html`<p class="muted">Abonnement actif, hors créneau (${ab.creneaux}).</p>`
      : html`<p>Abonnement actif : un café offert aujourd'hui (${ab.creneaux}).</p>
        ${cafesNote.length ? html`<div class="choix-remise">${cafesNote.map(l => html`<button class="puce" data-cafe="${l.id}">☕ Offrir : ${l.libelle}</button>`)}</div>`
          : brut('<p class="muted small">Ajoute d\'abord l\'expresso, l\'allongé ou le noisette sur la note.</p>')}`}
    <h3>Cadeaux fidélité</h3>
    <div class="cadeaux">${f.cadeaux.map(k => html`<button class="cadeau ${k.possible ? '' : 'impossible'}" data-cadeau="${k.id}" ${brut(k.possible ? '' : 'disabled')}>
      <span>🎁 ${k.libelle}</span><small>${k.cout} pts</small></button>`)}</div>
    <p class="muted small">Les points sont crédités automatiquement à l'encaissement (${f.points_par_euro} pt par euro). Ce ne sont pas des euros : ils servent seulement aux cadeaux ci-dessus, jamais à payer la note.</p>
    <div class="actions"><button class="btn danger" data-retirer>Retirer le client</button><button class="btn primary" data-fermer>OK</button></div>
  </div>`);
  appel('caisse_comptes_liste', { p_commande: S.cmd.id }).then(l => {
    const z = m.querySelector('.fiche-dettes'); if (!z || !l.length) return;
    z.hidden = false;
    z.innerHTML = html`<p class="bandeau-dette">📒 Parti sans payer : doit <b>${eur(l.reduce((t, d) => t + Number(d.montant), 0))}</b> (${l.length} note${l.length > 1 ? 's' : ''}) <button class="lien" data-comptes>voir / régler</button></p>`;
  }).catch(() => {});
  m.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.comptes !== undefined) { m.fermer(); return ouvrirComptes(S.cmd.id); }
    if (b.dataset.cafe) {
      try { majCommande(await appel('caisse_client_cafe', { p_commande: S.cmd.id, p_ligne: b.dataset.cafe })); m.fermer(); toast('☕ Café de l\'abonnement offert'); }
      catch (err) { toast(err.message, 'err'); }
    }
    if (b.dataset.cadeau) {
      const k = f.cadeaux.find(x => String(x.id) === b.dataset.cadeau);
      const cibles = S.cmd.lignes.filter(l => Number(l.remise) < 100);
      if (!cibles.length) return toast('Ajoute d\'abord l\'article offert sur la note.', 'err');
      m.fermer();
      const choix = await new Promise(resolve => {
        const m2 = modale(html`<h2>🎁 ${k.libelle}</h2><p class="muted">Quel article de la note est offert ? (${k.cout} points seront retirés)</p>
          <div class="menu-actions">${cibles.map(l => html`<button data-l="${l.id}">${l.libelle} · ${nb2(l.prix)} €</button>`)}</div>
          <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
        m2.addEventListener('click', ev => { const x = ev.target.closest('[data-l]'); if (x) { resolve(x.dataset.l); m2.closest('.modale-fond').remove(); } });
      });
      if (!choix) return;
      try { majCommande(await appel('caisse_client_cadeau', { p_commande: S.cmd.id, p_cadeau: k.id, p_ligne: choix })); toast(`🎁 ${k.libelle} offert`); }
      catch (err) { toast(err.message, 'err'); }
    }
    if (b.hasAttribute('data-retirer')) {
      try { majCommande(await appel('caisse_client_retirer', { p_commande: S.cmd.id })); m.fermer(); } catch (err) { toast(err.message, 'err'); }
    }
  });
}

// QR « points de ce repas » : seulement si le réglage est coché, la liaison fidélité active et le client sans carte.
// Jamais bloquant : au moindre souci (appli fidélité injoignable, base pas en v23…), la note sort sans QR.
async function bonFidelite(t) {
  const tc = params().ticket_client;
  if (!tc?.qr_actif || !tc.fidelite_liee || t.type !== 'vente' || !(Number(t.total_ttc) > 0)) return null;
  try {
    const b = await Promise.race([appel('caisse_bon_fidelite', { p_ticket: t.id }), new Promise(ok => setTimeout(() => ok(null), 8000))]);
    if (!b?.code) return null;
    const url = new URL('points.html', location.href).href.split('#')[0] + '#' + b.code;
    let svg = '';
    try { const qr = (await chargerQR())(0, 'M'); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch {}
    return { url, svg, expire_le: b.expire_le };
  } catch { return null; }
}

async function imprimerTicket(t, { repas = 0 } = {}) {
  const bon = await bonFidelite(t);
  if (bon) t = { ...t, bon };
  const r = await imprimer('ticket', docTicket(t, params(), { repas }), imprimantes());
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
      <span>${t.serveur}</span><strong>${eur(t.total)}</strong>${brut(t.avoir_fait ? '<small>annulé</small>' : Number(t.avoir_montant) ? `<small>−${nb2(t.avoir_montant)} remboursé</small>` : '')}</button>`) : brut('<p class="muted">Aucun ticket aujourd\'hui.</p>')}</div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) { m.fermer(); voirTicket(b.dataset.id); } });
}

async function voirTicket(id) {
  let t;
  try { t = await appel('caisse_ticket', { p_ticket: id, p_duplicata: false }); } catch (e) { return toast(e.message, 'err'); }
  const peutAnnuler = peut('avoir') && t.type === 'vente' && !t.avoir_fait;
  const m = modale(html`<div class="apercu">${brut(versHtml(docTicket(t, params())))}</div>
    <div class="actions">${peutAnnuler ? brut('<button class="btn danger" data-avoir>Annuler (avoir)</button>') : ''}
      <button class="btn" data-fermer>Fermer</button>${t.type === 'vente' ? brut('<button class="btn" data-dup-repas>Duplicata « repas complet »</button>') : ''}<button class="btn primary" data-dup>Imprimer un duplicata</button></div>`, { large: true });
  m.querySelector('[data-dup]').onclick = async () => {
    try { const d = await appel('caisse_ticket', { p_ticket: id, p_duplicata: true }); m.fermer(); imprimerTicket(d); }
    catch (e) { toast(e.message, 'err'); }
  };
  m.querySelector('[data-dup-repas]')?.addEventListener('click', async () => {
    m.fermer();
    const n = await choisirCouverts(Number(t.couverts) || 1, 'Note repas complet', { sansCouverts: false });
    if (!n) return;
    try { const d = await appel('caisse_ticket', { p_ticket: id, p_duplicata: true }); imprimerTicket(d, { repas: n }); }
    catch (e) { toast(e.message, 'err'); }
  });
  m.querySelector('[data-avoir]')?.addEventListener('click', async () => {
    const lignes = await choisirAvoir(t);
    if (lignes === undefined) return;
    const motif = await demander(lignes ? `Rembourser une partie du ticket n°${t.numero} : motif ?` : `Annuler le ticket n°${t.numero} (${eur(t.total_ttc - Number(t.avoir_montant || 0))}) : motif ?`, { obligatoire: true, ok: 'Continuer' });
    if (!motif) return;
    const mode = await choisirMode(t.reglements[0]?.mode || 'especes', t.reste_annulable ? t.reglements : null);
    if (!mode) return;
    try {
      const a = lignes ? await appel('caisse_avoir_lignes', { p_ticket: id, p_motif: motif, p_mode: mode, p_lignes: lignes }) : await appel('caisse_avoir', { p_ticket: id, p_motif: motif, p_mode: mode });
      m.fermer(); toast(`Avoir n°${a.numero} créé : ${a.reglements.map(r => (r.mode === 'compte' ? 'dette effacée ' : 'à rembourser ' + (MODES_LIB[r.mode] || r.mode).toLowerCase() + ' ') + eur(-r.montant)).join(', ')}`); imprimerTicket(a);
      if (a.reglements.some(r => r.mode === 'especes' && Number(r.montant))) ouvrirTiroir(imprimantes());
    } catch (e) { toast(e.message, 'err'); }
  });
}

// Tout le ticket ou seulement certains articles : null = tout, liste = une partie, undefined = abandon
function choisirAvoir(t) {
  const reste = t.reste_annulable;
  if (!reste || reste.reduce((s, l) => s + l.quantite, 0) <= 1) return Promise.resolve(null);
  return new Promise(resolve => {
    const q = {};
    const m = modale('<div id="av"></div>', { large: true, onClose: () => resolve(undefined) });
    const zone = m.querySelector('#av');
    const finir = v => { resolve(v); m.closest('.modale-fond').remove(); };
    const dessiner = () => {
      const n = Object.values(q).reduce((s, x) => s + x, 0);
      zone.innerHTML = html`<h2>Que faut-il annuler ?</h2>
        <button class="btn grand large" data-tout>Tout le ticket</button>
        <h3>Ou seulement certains articles</h3>
        <div class="liste-avoir">${reste.map(l => html`<div class="e3-ligne"><span class="lib">${l.quantite} × ${l.libelle} · ${eur(l.montant)}</span><span class="stepper"><button class="rond petit" data-n="${l.n}" data-d="-1">−</button><b>${q[l.n] || 0}</b><button class="rond petit" data-n="${l.n}" data-d="1">+</button></span></div>`)}</div>
        <div class="actions"><button class="btn" data-fermer>Retour</button><button class="btn primary" data-partie ${brut(n ? '' : 'disabled')}>Annuler ${n ? `${n} article${n > 1 ? 's' : ''}` : 'ces articles'}</button></div>`;
    };
    dessiner();
    zone.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-tout')) return finir(null);
      if (b.dataset.d) { const l = reste.find(x => x.n === Number(b.dataset.n)); q[l.n] = Math.max(0, Math.min(l.quantite, (q[l.n] || 0) + Number(b.dataset.d))); return dessiner(); }
      if (b.hasAttribute('data-partie')) finir(Object.entries(q).filter(([, x]) => x > 0).map(([n, quantite]) => ({ n: Number(n), quantite })));
    });
  });
}

function choisirMode(defaut, origine = null) {
  return new Promise(resolve => {
    const liste = MODES[defaut] ? Object.entries(MODES) : [[defaut, MODES_LIB[defaut] || defaut], ...Object.entries(MODES)];
    const m = modale(html`<h2>Remboursement</h2>${origine ? html`<button class="btn primary grand large" data-mode="origine">Comme le client a payé (${origine.map(r => MODES_LIB[r.mode] || r.mode).join(' + ')})</button><p class="muted small">À choisir en priorité. Autre moyen, seulement si ce n'est pas possible :</p>` : ''}<div class="modes">${liste.map(([k, v]) => html`<button class="mode ${k === defaut ? 'actif' : ''}" data-mode="${k}">${v}</button>`)}</div>
      <div class="actions"><button class="btn" data-fermer>Annuler</button></div>`, { onClose: () => resolve(null) });
    m.addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) { resolve(b.dataset.mode); m.closest('.modale-fond').remove(); } });
  });
}

// Contrôle fiscal : un seul fichier .zip avec toutes les données de la caisse (droit « Contrôle fiscal »)
function controleFiscal() {
  const auj = new Date(); auj.setMinutes(auj.getMinutes() - auj.getTimezoneOffset()); const jour = auj.toISOString().slice(0, 10);
  const m = modale(html`<h2>Contrôle fiscal</h2>
    <p>Télécharge un fichier <b>.zip</b> avec toutes les données de la caisse : ventes ligne par ligne, tickets Z, journal, archives et vérification d'intégrité. Donne-le au contrôleur (clé USB ou e-mail).</p>
    <p class="muted small">Laisse les dates vides pour tout prendre depuis la première vente.</p>
    <div class="row"><label>Du<input type="date" data-dc="debut" max="${jour}"></label><label>Au<input type="date" data-dc="fin" value="${jour}" max="${jour}"></label></div>
    <p class="muted small">Le téléchargement est noté dans le journal sécurisé, avec ton nom.</p>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-ok>⬇︎ Tout télécharger</button></div>`);
  const ok = m.querySelector('[data-ok]');
  ok.onclick = async () => {
    const debut = m.querySelector('[data-dc="debut"]').value || null, fin = m.querySelector('[data-dc="fin"]').value || null;
    if (debut && fin && fin < debut) return toast('La date de fin est avant la date de début.', 'err');
    ok.disabled = true; ok.textContent = 'Préparation…';
    try {
      const r = await telechargerDossierControle((d, f) => appel('caisse_dossier_controle_caisse', { p_debut: d, p_fin: f }), { debut, fin, enseigne: enseigne(),
        morceau: p => appel('caisse_dossier_partie_caisse', p), noter: (code, infos) => appel('caisse_dossier_noter_caisse', { p_code: code, p_infos: infos }),
        suivi: t => { ok.textContent = t; },
        sceller: (nom, empreinte, nb, d, f) => appel('caisse_export_sceller_caisse', { p_nom: nom, p_empreinte: empreinte, p_fichiers: nb, p_debut: d, p_fin: f }),
        sceau: id => appel('caisse_export_sceau_caisse', { p_export: id }) });
      toast(`Dossier téléchargé et scellé : ${r.nom} + son fichier de sceau${r.ok ? '' : ' — attention : la vérification signale une anomalie'}`, r.ok ? '' : 'err');
      m.fermer();
    } catch (e) { toast(e.message, 'err'); ok.disabled = false; ok.textContent = '⬇︎ Tout télécharger'; }
  };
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

// ------------------------------------------------------------------ Glisser un article de la note vers la gauche : supprimer
let balaye = null, ignorerClicLigne = false;
const SEUIL_BALAYAGE = 110;
app.addEventListener('pointerdown', e => {
  const ligne = e.target.closest('.ligne2'); if (!ligne || S.vue !== 'commande' || e.button > 0 || e.target.closest('.stepper-mp')) return;
  balaye = { ligne, x0: e.clientX, y0: e.clientY, dx: 0, actif: false };
});
app.addEventListener('pointermove', e => {
  if (!balaye) return;
  const dx = e.clientX - balaye.x0, dy = e.clientY - balaye.y0;
  if (!balaye.actif) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { balaye = null; return; }   // défilement vertical : on laisse faire
    if (dx < -12 && Math.abs(dx) > Math.abs(dy)) { balaye.actif = true; balaye.ligne.classList.add('balayage'); try { balaye.ligne.setPointerCapture(e.pointerId); } catch {} }
    else return;
  }
  balaye.dx = Math.min(0, dx);
  balaye.ligne.style.transform = `translateX(${balaye.dx}px)`;
  balaye.ligne.classList.toggle('pret', balaye.dx < -SEUIL_BALAYAGE);
});
const finBalayage = async () => {
  if (!balaye) return;
  const { ligne, dx, actif } = balaye; balaye = null;
  if (!actif) return;
  ignorerClicLigne = true; setTimeout(() => { ignorerClicLigne = false; }, 350);
  if (dx >= -SEUIL_BALAYAGE) { ligne.style.transform = ''; ligne.classList.remove('balayage', 'pret'); return; }
  ligne.style.transform = 'translateX(-110%)'; ligne.classList.add('part');
  if (ligne.dataset.type === 'attente') {
    S.attente.splice(Number(ligne.dataset.i), 1); setTimeout(rendre, 150); return;
  }
  const l = S.cmd?.lignes.find(x => x.id === ligne.dataset.id);
  if (!l) return rendre();
  try { await vider(); } catch {}
  await annulerLigne(l, { tout: !l.envoye });
  rendre();
};
app.addEventListener('pointerup', finBalayage);
app.addEventListener('pointercancel', () => { if (balaye) { balaye.ligne.style.transform = ''; balaye.ligne.classList.remove('balayage', 'pret'); balaye = null; } });

// ------------------------------------------------------------------ Appui long sur la touche d'un produit : sa fiche descriptive
// (clic droit à la souris). Le toucher simple ajoute toujours le produit, comme avant.
let appuiArt = null, ignorerClicArt = false, dernierPointeur = 'touch';
app.addEventListener('pointerdown', e => {
  dernierPointeur = e.pointerType; ignorerClicArt = false;
  const t = e.target.closest('.tuile[data-a="art"]'); if (!t || e.button > 0) return;
  appuiArt = { x0: e.clientX, y0: e.clientY, minuteur: setTimeout(() => {
    appuiArt = null; ignorerClicArt = true;
    if (navigator.vibrate) navigator.vibrate(25);
    ficheDescriptive(t.dataset.id);
  }, 500) };
});
app.addEventListener('pointermove', e => { if (appuiArt && Math.hypot(e.clientX - appuiArt.x0, e.clientY - appuiArt.y0) > 10) finAppuiArt(); });
app.addEventListener('pointerup', () => finAppuiArt());
app.addEventListener('pointercancel', () => finAppuiArt());
function finAppuiArt() { if (appuiArt) { clearTimeout(appuiArt.minuteur); appuiArt = null; } }
// Le doigt se lève sur la fiche qui vient de s'ouvrir : ce « clic » ne doit ni la fermer, ni ajouter le produit
document.addEventListener('click', e => { if (ignorerClicArt) { ignorerClicArt = false; e.stopPropagation(); e.preventDefault(); } }, true);
app.addEventListener('contextmenu', e => {
  const t = e.target.closest('.tuile[data-a="art"]'); if (!t) return;
  e.preventDefault();
  // Souris (clic droit) ou appui long reconnu par le navigateur (Android) : même fiche, une seule fois
  if (!document.querySelector('.fiche-produit')) { finAppuiArt(); ignorerClicArt = dernierPointeur !== 'mouse'; ficheDescriptive(t.dataset.id); }
});

function ficheDescriptive(id) {
  const a = S.init.articles.find(x => x.id === id); if (!a) return;
  const k = S.init.categories.find(c => c.id === a.categorie);
  const f = S.fiches?.[id];
  const formats = f?.formats?.filter(x => x.prix !== null || x.detail) || [];
  const den = f ? denominationVin(f.vin) : '', det = f ? detailsVin(f.vin) : [];
  // Allergènes : nourriture seulement ; vins : sulfites d'office ; autres boissons : seulement ce que le gérant a indiqué
  const genreF = f?.genre || 'cuisine';
  const allerg = genreF === 'vins' ? html`<p class="fp-ok">Contient des sulfites.</p>`
    : genreF !== 'cuisine' ? (f?.allergenes?.length ? html`<p class="fp-ok">Contient : ${f.allergenes.map(x => (ALLERGENES[x] || x).toLowerCase()).join(', ')}.</p>` : null)
    : f?.allergenes?.length ? html`<div class="fp-allerg">${f.allergenes.map(x => html`<span>${ALLERGENES[x] || x}</span>`)}</div>`
    : f?.allergenes_verifies ? html`<p class="fp-ok">Aucun des 14 allergènes majeurs.</p>`
    : html`<p class="fp-alerte">⚠ Allergènes non renseignés : vérifier en cuisine avant de répondre au client.</p>`;
  const st = S.stockArt?.[id];
  const peutAjouter = S.cmd && S.vue === 'commande' && !(st && st.bloquer && st.reste <= 0);
  const m = modale(html`
    <div class="fiche-produit">
      <p class="fp-rubrique">${f?.rubrique || k?.nom || ''}</p>
      <h3>${f?.nom || a.nom}</h3>
      ${f && f.nom !== a.nom ? html`<p class="fp-touche">Touche de caisse : ${a.nom}</p>` : ''}
      ${den || det.length ? html`<p class="fp-vin">${den ? html`<b>${den}</b>` : ''}${den && det.length ? ' · ' : ''}${det.join(' · ')}</p>` : ''}
      <div class="fp-prix">${formats.length > 1
        ? formats.map(x => html`<span class="${x.caisse_article_id === id ? 'ici' : ''}"><small>${x.detail}</small> ${x.prix === null ? '—' : eur(x.prix)}</span>`)
        : html`<span class="ici">${formats[0]?.detail ? html`<small>${formats[0].detail}</small> ` : ''}${eur(a.prix)}</span>`}</div>
      ${f?.description ? html`<p class="fp-desc">${f.description}</p>` : ''}
      ${f && allerg ? html`<h4>${genreF === 'cuisine' ? 'Allergènes' : 'Composition'}</h4>${allerg}` : ''}
      ${f?.origine ? html`<p><b>Origine :</b> ${f.origine}</p>` : ''}
      ${f?.fait_maison || f?.vegetarien ? html`<p class="fp-badges">${f.fait_maison ? html`<span>⌂ Fait maison</span>` : ''}${f.vegetarien ? html`<span>V Végétarien</span>` : ''}</p>` : ''}
      ${f?.note_equipe ? html`<div class="fp-equipe"><b>Pour l'équipe</b><p>${f.note_equipe}</p></div>` : ''}
      ${f && !f.visible ? html`<p class="fp-note">Ce produit n'apparaît pas sur la carte des clients.</p>` : ''}
      ${!f ? html`<p class="fp-note">Pas encore de fiche pour ce produit. Le gérant la complète dans l'appli « La Carte » (description, allergènes des plats, origine, appellation des vins…).</p>` : ''}
      ${st ? html`<p class="fp-note">Stock : ${st.reste <= 0 ? 'épuisé' : `reste ${st.reste}`}</p>` : ''}
    </div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button>${peutAjouter ? html`<button class="btn primary" data-ajouter>＋ Ajouter</button>` : ''}</div>`);
  m.querySelector('[data-ajouter]')?.addEventListener('click', () => { m.fermer(); ajouterArticle(id); });
}

// ------------------------------------------------------------------ Appui long + glisser : déplacer ou réunir des tables
let glisse = null, ignorerClic = false;
app.addEventListener('pointerdown', e => {
  const t = e.target.closest('.t'); if (!t || (S.vue !== 'salle' && S.vue !== 'commande')) return;
  const c = S.commandes.find(x => x.table_id === t.dataset.id); if (!c) return;
  glisse = { t, c, x0: e.clientX, y0: e.clientY, actif: false };
  glisse.minuteur = setTimeout(() => {
    if (!glisse) return;
    glisse.actif = true;
    if (navigator.vibrate) navigator.vibrate(30);
    const r = t.getBoundingClientRect();
    const fantome = t.cloneNode(true);
    fantome.className = t.className + ' fantome';
    Object.assign(fantome.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, fontSize: getComputedStyle(t).fontSize });
    document.body.appendChild(fantome);
    glisse.fantome = fantome; glisse.dx = glisse.x0 - r.left; glisse.dy = glisse.y0 - r.top;
    t.classList.add('source'); document.body.classList.add('glisse-en-cours');
  }, 450);
});
app.addEventListener('pointermove', e => {
  if (!glisse) return;
  if (!glisse.actif) { if (Math.hypot(e.clientX - glisse.x0, e.clientY - glisse.y0) > 10) finGlisse(); return; }
  Object.assign(glisse.fantome.style, { left: `${e.clientX - glisse.dx}px`, top: `${e.clientY - glisse.dy}px` });
  const cible = document.elementFromPoint(e.clientX, e.clientY)?.closest('.t');
  app.querySelectorAll('.t.cible').forEach(x => x !== cible && x.classList.remove('cible'));
  if (cible && cible !== glisse.t) cible.classList.add('cible');
});
document.addEventListener('touchmove', e => { if (glisse?.actif) e.preventDefault(); }, { passive: false });
app.addEventListener('contextmenu', e => { if (e.target.closest('.t')) e.preventDefault(); });
app.addEventListener('pointerup', e => {
  if (!glisse) return;
  if (!glisse.actif) return finGlisse();
  const cible = document.elementFromPoint(e.clientX, e.clientY)?.closest('.t');
  const { c, t } = glisse;
  finGlisse();
  ignorerClic = true; setTimeout(() => { ignorerClic = false; }, 400);
  if (cible && cible !== t) deplacerTable(c, S.init.tables.find(x => x.id === cible.dataset.id));
});
app.addEventListener('pointercancel', () => finGlisse());
function finGlisse() {
  if (!glisse) return;
  clearTimeout(glisse.minuteur);
  glisse.fantome?.remove(); glisse.t.classList.remove('source');
  app.querySelectorAll('.t.cible').forEach(x => x.classList.remove('cible'));
  document.body.classList.remove('glisse-en-cours');
  glisse = null;
}

async function deplacerTable(c, dest) {
  if (!dest) return;
  const occupee = S.commandes.find(x => x.table_id === dest.id);
  const ok = await new Promise(resolve => {
    const m = modale(html`<h2>${occupee ? 'Réunir les tables ?' : 'Déplacer la table ?'}</h2>
      <p>${occupee ? `Tous les articles de la table ${c.table} (${eur(c.total)}) passent sur la table ${dest.nom}, qui a déjà une commande.` : `La commande de la table ${c.table} (${eur(c.total)}) passe sur la table ${dest.nom}.`}</p>
      <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary" data-ok>${occupee ? 'Réunir' : 'Déplacer'}</button></div>`, { onClose: () => resolve(false) });
    m.querySelector('[data-ok]').onclick = () => { resolve(true); m.closest('.modale-fond').remove(); };
  });
  if (!ok) return;
  try { await appel('caisse_transferer', { p_commande: c.id, p_lignes: null, p_table: dest.id, p_libelle: null }); toast(`Table ${c.table} → table ${dest.nom} ✓`); rafraichir(); }
  catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Glisser le doigt à gauche / à droite : salle suivante / précédente
// Ne part que pour un geste nettement horizontal ; jamais pendant qu'on déplace une table (appui long) ni sur la caisse fermée.
let ignorerClicSalle = false;   // (defile est déclaré en haut du fichier : rendre() s'en sert)
const panneauSalle = () => app.querySelector('main.salle .panneau-salle');
const DUREE_DEFIL = 220;

// Change de salle avec une animation : l'ancienne sort d'un côté, la nouvelle entre de l'autre
function changerSalle(id, dejaSortie) {
  const onglets = ongletsSalles();
  const avant = onglets.findIndex(o => o.id === salleCourante(onglets, false)), apres = onglets.findIndex(o => o.id === id);
  if (apres < 0) return;
  S.salle = id; localStorage.setItem('caisse-salle', id);   // dernière salle consultée, gardée sur cet appareil
  const sens = Math.sign(apres - avant);
  const p = panneauSalle();
  const animer = p && sens && S.vue === 'salle' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!animer) return rendre();
  const L = p.offsetWidth;
  const entrer = () => {
    rendre();
    const n = panneauSalle(); if (!n) return;
    n.style.transition = 'none'; n.style.transform = `translateX(${sens * L * .35}px)`; n.style.opacity = '0';
    n.offsetWidth;   // force le navigateur à partir de cette position
    n.style.transition = `transform ${DUREE_DEFIL}ms ease-out, opacity ${DUREE_DEFIL}ms ease-out`; n.style.transform = ''; n.style.opacity = '';
    setTimeout(() => { n.style.transition = ''; }, DUREE_DEFIL + 30);
  };
  if (dejaSortie) return entrer();
  p.style.transition = `transform ${DUREE_DEFIL * .8}ms ease-in, opacity ${DUREE_DEFIL * .8}ms ease-in`;
  p.style.transform = `translateX(${-sens * L * .35}px)`; p.style.opacity = '0';
  setTimeout(entrer, DUREE_DEFIL * .8);
}

// Toucher le nom de la salle : liste de toutes les salles, pour y aller directement
function choisirSalle() {
  const onglets = ongletsSalles(), actuelle = salleCourante(onglets, false), parTable = parTableActuel();
  const m = modale(html`<h2>Salles</h2><div class="choix-salles">${onglets.map(o => {
    const n = S.init.tables.filter(t => tableDansSalle(t, o.id) && parTable[t.id]).length;
    return html`<button class="choix-salle ${o.id === actuelle ? 'actif' : ''}" data-s="${o.id}"><span>${o.nom}</span>${n ? html`<b class="compteur">${n}</b>` : ''}</button>`;
  })}</div><div class="actions"><button class="btn" data-fermer>Fermer</button></div>`);
  m.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; m.fermer(); changerSalle(b.dataset.s); });
}

app.addEventListener('pointerdown', e => {
  if (S.vue !== 'salle' || e.button > 0 || !e.isPrimary || glisse?.actif) return;
  const zone = e.target.closest('main.salle .salle-zone'); if (!zone || zone.classList.contains('barree')) return;
  if (e.target.closest('input, .entete-salle')) return;
  const p = panneauSalle(); if (!p) return;
  const onglets = ongletsSalles(); if (onglets.length < 2) return;
  const i = onglets.findIndex(o => o.id === salleCourante(onglets, false));
  defile = null;
  defile = { p, x0: e.clientX, y0: e.clientY, dx: 0, actif: false, t0: Date.now(), prec: onglets[i - 1], suiv: onglets[i + 1], id: e.pointerId };
});
app.addEventListener('pointermove', e => {
  const d = defile; if (!d || e.pointerId !== d.id) return;
  if (glisse?.actif) return annulerDefile();   // une table est en train d'être déplacée : pas de changement de salle
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.actif) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return annulerDefile();   // geste vertical : on laisse défiler la liste
    if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    d.actif = true; d.x0 = e.clientX;   // départ sans saut
    finGlisse();   // un appui long en attente sur une table n'a plus lieu d'être
    d.p.style.transition = 'none';
    return;
  }
  d.dx = e.clientX - d.x0;
  const auBord = (d.dx > 0 && !d.prec) || (d.dx < 0 && !d.suiv);
  const x = auBord ? d.dx * .25 : d.dx;   // résistance quand il n'y a plus de salle de ce côté
  d.p.style.transform = `translateX(${x}px)`;
  d.p.style.opacity = auBord ? '' : String(Math.max(.35, 1 - Math.abs(x) / (d.p.offsetWidth * 1.4)));
});
document.addEventListener('touchmove', e => { if (defile?.actif && e.cancelable) e.preventDefault(); }, { passive: false });
function annulerDefile() {
  const d = defile; defile = null; if (!d) return;
  if (d.actif) {
    d.p.style.transition = `transform ${DUREE_DEFIL}ms ease-out, opacity ${DUREE_DEFIL}ms ease-out`; d.p.style.transform = ''; d.p.style.opacity = '';
    setTimeout(() => { d.p.style.transition = ''; }, DUREE_DEFIL + 30);
  }
  if (d.aRendre) rendre();
}
function finDefile(e) {
  const d = defile; if (!d || e.pointerId !== d.id) return;
  if (!d.actif) { defile = null; if (d.aRendre) rendre(); return; }
  ignorerClicSalle = true; setTimeout(() => { ignorerClicSalle = false; }, 350);
  const L = d.p.offsetWidth, vitesse = Math.abs(d.dx) / Math.max(1, Date.now() - d.t0);
  const cible = d.dx < 0 ? d.suiv : d.prec;
  if (!cible || (Math.abs(d.dx) < L * .22 && vitesse < .45)) return annulerDefile();
  defile = null;
  const sens = d.dx < 0 ? 1 : -1;
  d.p.style.transition = `transform ${DUREE_DEFIL * .7}ms ease-in, opacity ${DUREE_DEFIL * .7}ms ease-in`;
  d.p.style.transform = `translateX(${-sens * L}px)`; d.p.style.opacity = '0';
  setTimeout(() => changerSalle(cible.id, true), DUREE_DEFIL * .7);
}
app.addEventListener('pointerup', finDefile);
app.addEventListener('pointercancel', e => { if (defile && e.pointerId === defile.id) { if (defile.actif) annulerDefile(); else { const r = defile.aRendre; defile = null; if (r) rendre(); } } });

// ------------------------------------------------------------------ Événements
// Carte complète (toutes les catégories l'une sous l'autre) : toucher une catégorie à droite amène directement à sa rubrique,
// et la catégorie éclairée à droite suit la carte quand on la fait défiler au doigt.
let sautCat = 0;
function allerCategorie(id) {
  const p = app.querySelector('#produits'); if (!p) return;
  const sec = document.getElementById('sec-' + (id || 'divers'));
  const grille = sec?.nextElementSibling;
  if (!sec || !grille) return p.scrollTo(0, 0);   // carte filtrée par catégorie (téléphone, 3 colonnes) : on remonte en haut
  sautCat = Date.now();
  // la rubrique est « collante » : on se cale sur sa grille (jamais collante) moins la hauteur du titre
  const cible = p.scrollTop + grille.getBoundingClientRect().top - p.getBoundingClientRect().top - sec.offsetHeight;
  // dernières catégories : on ajoute de la place sous la carte pour que la rubrique arrive quand même tout en haut
  const manque = cible - (p.scrollHeight - p.clientHeight);
  if (manque > 0) p.style.paddingBottom = (parseFloat(getComputedStyle(p).paddingBottom) + manque) + 'px';
  p.scrollTop = cible;
}
app.addEventListener('scroll', e => {
  const p = e.target;
  if (p.id !== 'produits' || Date.now() - sautCat < 400 || S.rechercheOuverte) return;
  const secs = p.querySelectorAll('h4.sec'); if (!secs.length) return;
  const haut = p.getBoundingClientRect().top;
  let id = null;
  for (const sec of secs) { if (sec.nextElementSibling.getBoundingClientRect().top - sec.offsetHeight - haut <= 4) id = sec.id.slice(4); else break; }
  if (id == null) id = secs[0].id.slice(4);
  if (id === 'divers') id = '';
  if (id === S.categorie) return;
  S.categorie = id;
  app.querySelectorAll('.rail-cats .rc[data-a="cat"], .cats-mp [data-a="cat"]').forEach(x => x.classList.toggle('actif', x.dataset.id === id));
  app.querySelector(`.rail-cats .rc[data-id="${id}"], .cats-mp [data-a="cat"][data-id="${id}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}, true);

app.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  if ((ignorerClic || ignorerClicSalle) && ['table', 'ouvrir-cmd'].includes(b.dataset.a)) return;
  if (ignorerClicArt && b.dataset.a === 'art') { ignorerClicArt = false; return; }
  if (ignorerClicLigne && ['ligne', 'attente', 'qte-moins', 'qte-plus'].includes(b.dataset.a)) return;
  agir(b.dataset.a, b);
});

// Toutes les actions des écrans (boutons data-a), aussi appelées depuis le menu des outils
async function agir(a, b) {
  const id = b.dataset.id;
  if (a === 'recharger') location.reload();
  if (a === 'menu') menuOutils();
  if (a === 'controle-fiscal') controleFiscal();
  if (a === 'nav') { S.mob = b.dataset.o; localStorage.setItem('caisse-mob', S.mob); if (S.vue === 'commande') { try { await vider(); } catch { return; } S.cmd = null; S.vue = 'salle'; } rendre(); app.querySelector('.mob')?.scrollTo(0, 0); }
  if (a === 'filtre-tel') { S.filtreTel = b.dataset.f; rendre(); }
  if (a === 'servi') { try { S.prets = await appel('caisse_bon_servi', { p_bon: id }); toast('Servi ✓'); rendre(); chargerPrets(); } catch (err) { toast(err.message, 'err'); } }
  if (a === 'encaisser-cmd') { const c = S.commandes.find(x => x.id === id); if (c) { afficherCommande(c); encaisser(); } }
  if (a === 'qte-plus' || a === 'qte-moins') changerQuantite(b.dataset.type, b.dataset.type === 'attente' ? b.dataset.i : id, a === 'qte-plus' ? 1 : -1);
  if (a === 'diviser') menuDiviser();
  if (a === 'choisir-suite') choisirSuiteModale();
  if (a === 'remise') remiseTable();
  if (a === 'ajouter-article') { if (estTel()) { S.ongletTel = 'carte'; rendre(); } else { S.rechercheOuverte = true; rendre(); setTimeout(() => document.getElementById('recherche-article')?.focus(), 30); } }
  if (a === 'perso') { const emp = S.init.equipe.find(x => x.id === id); if (emp.code_defini) pavePin(emp); else toast(`${emp.prenom} doit d'abord créer son code dans Schedule (onglet Compte).`, 'err'); }
  if (a === 'verrouiller') { try { await vider(); } catch {} verrouiller(); }
  if (a === 'salle') changerSalle(b.dataset.s);
  if (a === 'choisir-salle') choisirSalle();
  if (a === 'salle-voisine') { const o = ongletsSalles(), i = o.findIndex(x => x.id === salleCourante(o, false)); if (o[i + Number(b.dataset.d)]) changerSalle(o[i + Number(b.dataset.d)].id); }
  if (a === 'table') {
    if (S.cmd && S.vue === 'commande') { if (S.cmd.table_id === id) return; try { await vider(); } catch { return; } }
    ouvrirTable(S.init.tables.find(t => t.id === id));
  }
  if (a === 'comptoir') venteComptoir();
  if (a === 'en-ligne') ouvrirEnLigne();
  if (a === 'comptes') ouvrirComptes();
  if (a === 'carte-client') { if (exigerService()) scannerCarte({ ouvrir: true }); }
  if (a === 'voir-tables-ferme') { S.voirTablesFerme = true; rendre(); }
  if (a === 'ouvrir-cmd') { if (S.cmd && S.vue === 'commande' && S.cmd.id !== id) { try { await vider(); } catch { return; } } afficherCommande(S.commandes.find(c => c.id === id)); }
  if (a === 'cat') { S.categorie = id; S.rechercheArticle = ''; S.rechercheOuverte = false; if (S.ongletTel === 'note') S.ongletTel = 'carte'; rendre(); allerCategorie(id); app.querySelector(`.rail-cats .rc[data-id="${id}"], .cats-mp .cat-mp[data-id="${id}"]`)?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }); }
  if (a === 'suite') { const s = b.dataset.s === 'auto' ? null : Number(b.dataset.s); S.suiteForcee = s; rendre(); }
  if (a === 'mode-salle') { S.modeSalle = b.dataset.m; localStorage.setItem('caisse-mode', S.modeSalle); rendre(); }
  if (a === 'chercher-article') { S.rechercheOuverte = !S.rechercheOuverte; if (!S.rechercheOuverte) S.rechercheArticle = ''; rendre(); setTimeout(() => document.getElementById('recherche-article')?.focus(), 30); }
  if (a === 'fermer-recherche') { S.rechercheOuverte = false; S.rechercheArticle = ''; rendre(); }
  if (a === 'client') ouvrirClient();
  if (a === 'place') { S.place = Number(b.dataset.p); rendre(); }
  if (a === 'place-plus') { S.placesEnPlus++; S.place = nbPlaces(); rendre(); }
  if (a === 'art') { if (!S.cmd || S.vue !== 'commande') { toast('Choisis d\'abord une table (ou « Sans table »).', 'err'); app.querySelector('.col-salle')?.classList.add('secoue'); setTimeout(() => app.querySelector('.col-salle')?.classList.remove('secoue'), 400); return; } ajouterArticle(id); }
  if (a === 'attente') editerAttente(Number(b.dataset.i));
  if (a === 'ligne') editerLigne(id);
  if (a === 'retour') {
    try { await vider(); } catch { if (!S.horsLigne) return; }   // hors ligne : les articles restent dans la file de cette note
    garderAttente(); S.cmd = null; S.attente = []; S.vue = 'salle';
    if (S.horsLigne) rendre(); else rafraichir();
  }
  if (a === 'infos-cmd') infosCommande();
  if (a === 'plus') menuPlus();
  if (a === 'envoyer') envoyer();
  if (a === 'reclamer') reclamer(Number(b.dataset.s));
  if (a === 'reclamer-suivante') { const s = suiteAReclamer(); if (s != null) reclamer(s); }
  if (a === 'addition') addition();
  if (a === 'encaisser') encaisser();
  if (a === 'onglet-tel') { S.ongletTel = b.dataset.o; rendre(); }
  if (a === 'tickets') tickets();
  if (a === 'tiroir') tiroir();
  if (a === 'rapport-x') rapportX();
  if (a === 'profils') ecranProfils();
  if (a === 'fermeture') fermetureCaisse();
  if (a === 'aujourdhui') ecranAujourdhui();
  if (a === 'ouvrir-caisse') ouvertureCaisse();
  if (a === 'revoir-refus') revoirRefus();
  if (a === 'editeur-carte') editeurCarte();
  if (a === 'stock') ecranStock();
  if (a === 'prets') ecranPrets();
  if (a === 'formule') choisirFormule(id);
  if (a === 'allergenes') allergenesTable();
  if (a === 'reservations') ecranReservations();
  if (a === 'retraits') ecranRetraits();
  if (a === 'resa-installer') installerResa(id);
}

app.addEventListener('input', e => {
  if (e.target.id === 'recherche-table') { S.recherche = e.target.value; filtrerTables(); }
  if (e.target.id === 'recherche-article') { S.rechercheArticle = e.target.value; rendre(); }
});
app.addEventListener('keydown', e => {
  if (e.target.id !== 'recherche-table' || e.key !== 'Enter') return;
  const q = S.recherche.trim().toLowerCase();
  const t = S.init.tables.find(x => String(x.nom).toLowerCase() === q) || S.init.tables.filter(x => String(x.nom).toLowerCase().startsWith(q)).sort(triNum)[0];
  if (t) { S.recherche = ''; ouvrirTable(t); } else toast('Aucune table ' + e.target.value, 'err');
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

// ------------------------------------------------------------------ Bons prêts (écran cuisine) : à servir
async function chargerPrets() {
  if (!S.op) return;
  let prets;
  try { prets = await appel('caisse_prets'); } catch { return; }   // base pas encore en v11 : rien à afficher
  const nouveaux = prets.filter(b => !S.prets.some(x => x.id === b.id));
  const avant = S.prets.length; S.prets = prets;
  if (nouveaux.length) {
    toast(`🔔 Prêt : ${nouveaux.map(b => (b.table === 'Comptoir' ? 'Comptoir' : 'T ' + b.table) + ' (' + nomPoste(b.poste) + ')').join(', ')}`);
    if (navigator.vibrate) navigator.vibrate([60, 60, 60]);
  }
  if (avant !== prets.length || nouveaux.length) {
    if (estTel() && S.vue === 'salle') rendre(); else rendreBarre();
    document.querySelector('.modale-prets')?.dispatchEvent(new Event('maj'));
  }
}

function ecranPrets() {
  const m = modale('<div class="modale-prets"></div>', { large: true });
  const zone = m.querySelector('.modale-prets');
  const dessiner = () => {
    zone.innerHTML = html`<h2>Prêts à servir</h2>
      ${S.prets.length ? '' : brut('<p class="muted">Rien à servir pour l\'instant.</p>')}
      <div class="prets-liste">${S.prets.map(b => html`<div class="pret-bon">
        <div><strong>${b.table === 'Comptoir' ? 'Comptoir' : 'Table ' + b.table}</strong> <span class="muted small">· ${nomPoste(b.poste)} · prêt à ${heure(b.pret_le)}${b.serveur ? ' · ' + b.serveur : ''}</span>
          <p class="small">${b.lignes.map(l => `${l.quantite} × ${l.libelle}`).join(', ')}</p></div>
        <button class="btn primary" data-servi="${b.id}">Servi ✓</button></div>`)}</div>
      <div class="actions"><a class="btn ghost" href="cuisine.html">🍳 Ouvrir l'écran cuisine</a><button class="btn" data-fermer>Fermer</button></div>`;
  };
  dessiner();
  zone.addEventListener('maj', dessiner);
  zone.addEventListener('click', async e => {
    const b = e.target.closest('[data-servi]'); if (!b) return;
    try { S.prets = await appel('caisse_bon_servi', { p_bon: b.dataset.servi }); dessiner(); chargerPrets(); rendreBarre(); }
    catch (err) { toast(err.message, 'err'); }
  });
}
function rendreBarre() {
  const barre = app.querySelector('.topbar'); if (!barre) return;
  const tpl = document.createElement('template'); tpl.innerHTML = String(topbar()); barre.replaceWith(tpl.content);
}
setInterval(chargerPrets, 10000);

// Actualisation régulière (commandes prises sur les autres appareils, minuteurs des tables)
setInterval(() => {
  if (!S.op || document.querySelector('.modale-fond, .enc3-fond')) return;
  if (S.vue === 'salle' || (S.vue === 'commande' && !S.attente.length && !estTel())) rafraichir();
}, 15000);
// Horloge de l'en-tête
setInterval(() => { const t = horloge(); app.querySelectorAll('[data-horloge]').forEach(x => { x.textContent = t.h; }); }, 20000);
// Réseau : bandeau quand la connexion tombe, envoi des articles gardés quand elle revient
window.addEventListener('offline', () => { S.horsLigne = true; if (S.op) rendre(); });
window.addEventListener('online', () => { S.horsLigne = false; if (!S.op) return; if (S.attente.length) vider().catch(() => {}); rafraichir(); });
window.addEventListener('pagehide', () => { if (S.attente.length || S.enVol) garderAttente(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.op && S.vue !== 'commande') rafraichir(); });
let minuteurResize;
window.addEventListener('resize', () => { clearTimeout(minuteurResize); minuteurResize = setTimeout(() => {
  if ((S.vue === 'salle' || S.vue === 'commande') && app.dataset.ecran !== (estTel() ? 'tel' : 'tablette')) rendre(); else ajusterPlan();
}, 120); });

// Verrouillage automatique après 5 minutes sans activité (iPad partagé)
let derniereAction = Date.now();
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { derniereAction = Date.now(); }, { passive: true }));
// Pas de verrouillage automatique hors ligne : le code du serveur se vérifie sur le serveur, on ne pourrait plus se reconnecter
setInterval(() => { if (S.op && !S.horsLigne && !estTel() && Date.now() - derniereAction > 5 * 60000 && !S.attente.length) verrouiller(); }, 30000);

demarrer();
