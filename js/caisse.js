// Écran de caisse (iPad maître et téléphones), sur le modèle de L'Addition :
// plan de salle, prise de commande par suites avec options, envoi et réclame, addition, division et transfert, encaissement.
// L'appareil est autorisé une fois par le gérant ; chaque serveur s'identifie avec son code (le même que la pointeuse).
import { CONFIG } from './config.js';
import { rpc, eur, nb2, arrondi, heure, esc, html, brut, toast, modale, demander, MODES, enregistrerSW } from './outils.js';
import { imprimer, ouvrirTiroir, docTicket, docBon, docAnnulation, docRapport, docAddition, nomSuite, versHtml } from './impression.js';

const app = document.getElementById('app');
const S = {
  jeton: localStorage.getItem('caisse-jeton'),
  op: localStorage.getItem('caisse-op'),
  moi: JSON.parse(localStorage.getItem('caisse-moi') || 'null'),
  init: null,          // carte, plan, équipe, paramètres
  commandes: [],       // commandes ouvertes
  cmd: null,           // commande affichée
  attente: [],         // articles tapés pas encore enregistrés
  categorie: null,
  suite: 0,            // suite en cours de saisie (0 = direct)
  place: 0,            // numéro de place en cours (0 = pour la table), si l'option est activée
  placesEnPlus: 0,
  ongletTel: 'carte',  // sur téléphone : carte ou note
  salle: localStorage.getItem('caisse-salle'),
  vue: 'chargement',
};
const estTel = () => window.matchMedia('(max-width: 760px)').matches;
const params = () => S.init?.parametres || {};
const imprimantes = () => params().imprimantes || {};
const SUITES = [0, 1, 2, 3, 4];
const avecPlaces = () => !!params().numeros_places;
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
  try {
    return await rpc(nom, { p_token: S.jeton, p_op: S.op, ...args });
  } catch (e) {
    if (e.code === 'session') { verrouiller(false); toast(e.message, 'err'); }
    if (e.code === 'appareil') oublierAppareil();
    throw e;
  }
}

function oublierAppareil() {
  ['caisse-jeton', 'caisse-op', 'caisse-moi'].forEach(k => localStorage.removeItem(k));
  S.jeton = S.op = S.moi = null; S.vue = 'appairage'; rendre();
}

// ------------------------------------------------------------------ Démarrage
async function demarrer() {
  enregistrerSW();
  if (!S.jeton) { S.vue = 'appairage'; return rendre(); }
  try { S.init = await rpc('caisse_init', { p_token: S.jeton }); }
  catch (e) { S.vue = 'erreur'; S.erreur = e.message; return rendre(); }
  if (!S.init) return oublierAppareil();
  S.init.salles ||= []; S.init.decors ||= []; S.init.options ||= [];
  choisirCategorie(S.init.categories[0]?.id || null);
  if (!ongletsSalles().some(o => o.id === S.salle)) S.salle = ongletsSalles()[0]?.id || null;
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
  if (S.vue === 'salle') ajusterPlan();
}

const vueChargement = () => '<div class="centre"><div class="spinner"></div></div>';
const vueErreur = () => html`<div class="centre carte-msg"><h2>Caisse indisponible</h2><p>${S.erreur}</p><button class="btn primary" data-a="recharger">Réessayer</button></div>`;

function vueAppairage() {
  return html`<div class="centre"><form class="carte-msg" id="f-appairage">
    <div class="logo">C</div><h2>Autoriser cet appareil</h2>
    <p class="muted">Sur l'ordinateur, dans l'espace gérant (Réglages › Appareils), crée un code d'appairage puis tape-le ici.</p>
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

// ------------------------------------------------------------------ Plan de salle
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

function etatCommande(c) {
  if (!c) return 'libre';
  if (c.addition_le) return 'addition';
  return 'occupee';
}

function suiteEnAttente(c) {
  const s = (c?.lignes || []).filter(l => l.envoye && !l.reclame && l.suite > 1).map(l => l.suite);
  return s.length ? Math.min(...s) : null;
}

function vueSalle() {
  const onglets = ongletsSalles();
  const salle = onglets.find(o => o.id === S.salle) || onglets[0];
  const tables = S.init.tables.filter(t => (salle?.id === 'autres' ? !S.init.salles.some(s => s.id === t.salle_id) : t.salle_id === salle?.id));
  const decors = S.init.decors.filter(d => d.salle_id === salle?.id);
  const parTable = Object.fromEntries(S.commandes.filter(c => c.table_id).map(c => [c.table_id, c]));
  const sansTable = S.commandes.filter(c => !c.table_id);
  const occupees = S.commandes.filter(c => c.table_id).length;
  return topbar() + html`<main class="salle">
    <div class="barre-salles">
      ${onglets.map(s => {
        const n = S.init.tables.filter(t => (s.id === 'autres' ? !S.init.salles.some(x => x.id === t.salle_id) : t.salle_id === s.id) && parTable[t.id]).length;
        return html`<button class="onglet ${s.id === salle?.id ? 'actif' : ''}" data-a="salle" data-s="${s.id}">${s.nom}${brut(n ? `<b class="compteur">${n}</b>` : '')}</button>`;
      })}
      <span class="espace"></span>
      <span class="legende"><i class="l-libre"></i>Libre <i class="l-occupee"></i>Occupée <i class="l-addition"></i>Addition</span>
    </div>
    <div class="salle-corps">
      <div class="zone-plan" id="zone-plan">
        ${salle ? html`<div class="plan-cadre"><div class="plan" style="width:${salle.largeur}px;height:${salle.hauteur}px">
          ${decors.map(d => html`<div class="decor decor-${d.type}" style="left:${d.x}px;top:${d.y}px;width:${d.largeur}px;height:${d.hauteur}px"><span>${d.libelle}</span></div>`)}
          ${tables.map(t => {
            const c = parTable[t.id]; const attente = suiteEnAttente(c);
            return html`<button class="t forme-${t.forme} etat-${etatCommande(c)}" data-a="table" data-id="${t.id}"
              style="left:${t.x}px;top:${t.y}px;width:${t.largeur}px;height:${t.hauteur}px">
              <b>${t.nom}</b>
              ${c ? html`<span class="m">${eur(c.total)}</span><small>${minutes(c.ouverte_le)}${c.couverts ? ' · ' + c.couverts + ' cvt' : ''}</small>
                <em class="serv">${(c.serveur || '?')[0]}</em>${attente ? html`<em class="att">S${attente}</em>` : ''}`
                : html`<small>${t.places} pl.</small>`}
            </button>`;
          })}
        </div></div>` : brut('<p class="carte-msg">Aucune salle : crée ton plan de salle depuis l\'ordinateur (espace gérant › Plan de salle). Tu peux déjà encaisser en vente comptoir.</p>')}
      </div>
      <aside class="cote-salle">
        <button class="btn primary grand" data-a="comptoir">＋ Vente comptoir</button>
        <h3 class="sous-titre">Sans table · ${sansTable.length}</h3>
        <div class="liste-comptoir">${sansTable.map(c => html`<button class="cmd-comptoir etat-${etatCommande(c)}" data-a="ouvrir-cmd" data-id="${c.id}">
          <strong>${c.libelle || 'Comptoir'}</strong><span>${eur(c.total)}</span><small>${minutes(c.ouverte_le)} · ${c.serveur}</small></button>`)}</div>
        <p class="astuce">Astuce : reste appuyé sur une table occupée puis fais-la glisser sur une autre pour la déplacer ou réunir les deux.</p>
        <div class="resume-salle"><span>${occupees} table${occupees > 1 ? 's' : ''} occupée${occupees > 1 ? 's' : ''}</span>
          <strong>${eur(S.commandes.reduce((s, c) => s + Number(c.total), 0))}</strong><small>en cours</small></div>
      </aside>
    </div>
  </main>`;
}

// Le plan est dessiné à sa taille réelle puis mis à l'échelle de l'écran
function ajusterPlan() {
  const zone = document.getElementById('zone-plan'); const cadre = zone?.querySelector('.plan-cadre'); const plan = zone?.querySelector('.plan');
  if (!plan) return;
  const W = plan.offsetWidth, H = plan.offsetHeight;
  const dispoL = zone.clientWidth - 16, dispoH = estTel() ? Infinity : zone.clientHeight - 16;
  const s = Math.min(dispoL / W, dispoH / H, 1.5);
  plan.style.transform = `scale(${s})`;
  cadre.style.width = `${W * s}px`; cadre.style.height = `${H * s}px`;
}

// ------------------------------------------------------------------ Prise de commande
function choisirCategorie(id) {
  S.categorie = id;
  const k = S.init.categories.find(c => c.id === id);
  S.suite = k?.suite ?? 0;
}

function totalAffiche() {
  return arrondi((S.cmd?.total || 0) + S.attente.reduce((s, a) => s + a.prix * a.quantite, 0));
}

function libOptions(opts) { return (opts || []).map(o => o.nom + (Number(o.prix) ? ` (+${nb2(o.prix)})` : '')).join(', '); }

function blocLignes(c) {
  const toutes = [...c.lignes.map(l => ({ ...l, type: 'ligne' })), ...S.attente.map((a, i) => ({ ...a, type: 'attente', i, libelle: a.nom, montant: a.prix * a.quantite }))];
  if (!toutes.length) return '<p class="muted vide">Touche un article pour l\'ajouter.</p>';
  const suites = [...new Set(toutes.map(l => Number(l.suite) || 0))].sort();
  return suites.map(s => {
    const lignes = toutes.filter(l => (Number(l.suite) || 0) === s);
    const enAttente = lignes.some(l => l.type === 'ligne' && l.envoye && !l.reclame);
    const reclamee = lignes.some(l => l.type === 'ligne' && l.reclame);
    const etat = enAttente ? 'en attente' : reclamee ? 'en préparation' : lignes.some(l => l.envoye) ? 'envoyée' : 'à envoyer';
    return html`<div class="bloc-suite">
      <div class="tete-suite"><span>${nomSuite(s)}</span><small>${etat}</small>
        ${enAttente ? html`<button class="btn petit reclamer" data-a="reclamer" data-s="${s}">Réclamer</button>` : ''}</div>
      ${lignes.map(l => l.type === 'ligne'
        ? html`<button class="ligne ${l.envoye ? 'envoyee' : ''}" data-a="ligne" data-id="${l.id}">
          <span class="q">${l.quantite}</span><span class="lib">${brut(avecPlaces() && l.place ? `<em class="pl">P${l.place}</em>` : '')}${l.libelle}${brut(l.options?.length ? `<small>${esc(libOptions(l.options))}</small>` : '')}${brut(l.note ? `<small>› ${esc(l.note)}</small>` : '')}${brut(Number(l.remise) === 100 ? '<small class="offert">Offert</small>' : Number(l.remise) ? `<small class="offert">Remise ${nb2(l.remise).replace(',00', '')} %</small>` : '')}</span>
          <span class="m">${nb2(l.montant)}</span>${brut(l.envoye ? `<i title="Envoyé">${l.reclame || s <= 1 ? '✓' : '⏸'}</i>` : '<i></i>')}</button>`
        : html`<button class="ligne attente" data-a="attente" data-i="${l.i}"><span class="q">${l.quantite}</span><span class="lib">${brut(avecPlaces() && l.place ? `<em class="pl">P${l.place}</em>` : '')}${l.libelle}${brut(l.options?.length ? `<small>${esc(libOptions(l.options))}</small>` : '')}${brut(l.note ? `<small>› ${esc(l.note)}</small>` : '')}</span><span class="m">${nb2(l.montant)}</span><i>…</i></button>`)}
    </div>`;
  }).join('');
}

function vueCommande() {
  const c = S.cmd;
  const arts = S.init.articles.filter(a => a.categorie === S.categorie || (!S.categorie && !a.categorie));
  const sansCat = S.init.articles.some(a => !a.categorie);
  const nonEnvoyes = c.lignes.some(l => !l.envoye && l.destination !== 'aucune') || S.attente.some(a => a.destination !== 'aucune');
  const titre = c.table ? `Table ${c.table}` : (c.libelle || 'Comptoir');
  const tel = estTel();
  return topbar(titre) + html`<main class="commande ${tel ? 'tel onglet-' + S.ongletTel : ''}">
    <section class="note">
      <div class="note-tete">
        <button class="btn" data-a="retour">‹ Plan</button>
        <button class="note-titre" data-a="infos-cmd"><strong>${titre}</strong><small>${c.couverts ? c.couverts + ' couvert' + (c.couverts > 1 ? 's' : '') : 'couverts ?'} · ${c.serveur} · ${minutes(c.ouverte_le)}</small></button>
        <button class="btn" data-a="plus" aria-label="Plus d'actions">⋯</button>
      </div>
      <div class="lignes">${brut(blocLignes(c))}</div>
      <div class="note-pied">
        ${Number(c.regle) ? html`<div class="deja"><span>Déjà réglé</span><span>${eur(c.regle)}</span></div>` : ''}
        <div class="total"><span>${Number(c.regle) ? 'Reste' : 'Total'}</span><strong>${eur(totalAffiche())}</strong></div>
        <div class="actions-note">
          <button class="btn grand" data-a="envoyer" ${brut(nonEnvoyes ? '' : 'disabled')}>Envoyer</button>
          <button class="btn grand ${c.addition_le ? 'addition-faite' : ''}" data-a="addition" ${brut(c.lignes.length ? '' : 'disabled')}>Addition</button>
          <button class="btn primary grand" data-a="encaisser" ${brut(totalAffiche() > 0 || c.lignes.length ? '' : 'disabled')}>Encaisser</button>
        </div>
      </div>
    </section>
    <section class="carte">
      <div class="suites"><span>Envoi :</span>${SUITES.map(s => html`<button class="suite ${s === S.suite ? 'actif' : ''}" data-a="suite" data-s="${s}">${nomSuite(s)}</button>`)}</div>
      ${avecPlaces() ? html`<div class="suites places"><span>Place :</span>${[0, ...Array.from({ length: nbPlaces(c) }, (_, i) => i + 1)].map(p => html`<button class="suite place ${p === S.place ? 'actif' : ''}" data-a="place" data-p="${p}">${nomPlace(p)}</button>`)}
        <button class="suite place" data-a="place-plus" title="Ajouter une place">＋</button></div>` : ''}
      <div class="cats">${S.init.categories.map(k => html`<button class="cat ${k.id === S.categorie ? 'actif' : ''}" style="--c:${k.couleur}" data-a="cat" data-id="${k.id}">${k.nom}</button>`)}
        ${sansCat ? html`<button class="cat ${!S.categorie ? 'actif' : ''}" data-a="cat" data-id="">Divers</button>` : ''}</div>
      <div class="grille-articles">${arts.map(a => html`<button class="article" style="--c:${a.couleur || S.init.categories.find(k => k.id === a.categorie)?.couleur || '#2f6f4f'}" data-a="art" data-id="${a.id}">
        <span>${a.nom}</span><small>${nb2(a.prix)} €${a.options?.length ? ' ⋯' : ''}</small></button>`)}
        ${brut(arts.length ? '' : '<p class="muted">Aucun article dans cette catégorie.</p>')}</div>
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

// ------------------------------------------------------------------ Ouverture d'une table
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
  const nom = await demander('Vente sans table : nom (facultatif)', { placeholder: 'ex. Marc, à emporter', ok: 'Ouvrir' });
  if (nom == null) return;
  try { afficherCommande(await appel('caisse_commande_ouvrir', { p_table: null, p_libelle: nom || 'Comptoir', p_couverts: 0 })); }
  catch (e) { toast(e.message, 'err'); }
}

function afficherCommande(c) {
  S.cmd = c; S.attente = []; S.vue = 'commande'; S.ongletTel = 'carte'; S.place = 0; S.placesEnPlus = 0;
  if (!S.commandes.some(x => x.id === c.id)) S.commandes.push(c);
  rendre();
}

function majCommande(c) {
  S.cmd = c;
  const i = S.commandes.findIndex(x => x.id === c.id); if (i >= 0) S.commandes[i] = c; else S.commandes.push(c);
  rendre();
}

// ------------------------------------------------------------------ Articles, options et file d'attente
let minuteurAttente;
function ajouterArticle(id) {
  const a = S.init.articles.find(x => x.id === id);
  if (!a) return;
  const groupes = (a.options || []).map(g => S.init.options.find(o => o.id === g)).filter(Boolean);
  if (groupes.length) return choisirOptions(a, groupes);
  const deja = S.attente.find(x => x.article === id && !x.note && !x.options?.length && x.suite === S.suite && x.place === S.place);
  if (deja) deja.quantite++;
  else S.attente.push({ article: id, nom: a.nom, prix: Number(a.prix), destination: a.destination, quantite: 1, note: '', suite: S.suite, place: avecPlaces() ? S.place : 0, options: [] });
  if (navigator.vibrate) navigator.vibrate(10);
  rendre();
  clearTimeout(minuteurAttente);
  minuteurAttente = setTimeout(vider, 900);
}

function choisirOptions(a, groupes) {
  const sel = Object.fromEntries(groupes.map(g => [g.id, []]));
  let q = 1;
  const m = modale(html`<h2>${a.nom}</h2><p class="muted">${nb2(a.prix)} € · ${nomSuite(S.suite)}${avecPlaces() ? ' · ' + nomPlace(S.place) : ''}</p>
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
      S.attente.push({ article: a.id, nom: a.nom, prix: prixUnitaire(), destination: a.destination, quantite: q, note: m.querySelector('#note').value.trim(), suite: S.suite, place: avecPlaces() ? S.place : 0, options });
      m.fermer(); rendre();
      clearTimeout(minuteurAttente); minuteurAttente = setTimeout(vider, 600);
    }
  });
}

let enCours = Promise.resolve();
function vider() {
  clearTimeout(minuteurAttente);
  enCours = enCours.then(async () => {
    if (!S.attente.length || !S.cmd) return;
    const lot = S.attente; S.attente = [];
    try {
      const c = await appel('caisse_ajouter', { p_commande: S.cmd.id, p_lignes: lot.map(a => ({ article: a.article, quantite: a.quantite, note: a.note, suite: a.suite, place: a.place || 0,
        options: a.options.map(o => ({ groupe: o.groupe, nom: o.nom })) })) });
      S.cmd = c; const i = S.commandes.findIndex(x => x.id === c.id); if (i >= 0) S.commandes[i] = c;
    } catch (e) {
      S.attente = [...lot, ...S.attente]; toast(e.message, 'err');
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
    if (b.hasAttribute('data-suppr')) { S.attente.splice(i, 1); m.fermer(); rendre(); }
    if (b.hasAttribute('data-ok')) { Object.assign(a, { quantite: q, suite, place, note: m.querySelector('#note').value.trim() }); m.fermer(); rendre(); minuteurAttente = setTimeout(vider, 400); }
  });
}

function editerLigne(id) {
  const l = S.cmd.lignes.find(x => x.id === id); if (!l) return;
  let q = l.quantite, remise = Number(l.remise), suite = l.suite, place = Number(l.place) || 0;
  const m = modale(html`<h2>${l.libelle}</h2><p class="muted">${nb2(l.prix)} € l'unité${l.options?.length ? ' · ' + libOptions(l.options) : ''}${l.envoye ? ' · déjà envoyé' : ''}</p>
    ${l.envoye ? '' : html`<div class="qte"><button class="rond" data-q="-1">−</button><strong id="q">${q}</strong><button class="rond" data-q="1">+</button></div><h3>Envoi</h3>${choixSuites(suite)}`}
    ${avecPlaces() ? html`<h3>Place</h3>${choixPlaces(place)}` : ''}
    <h3>Prix</h3><div class="choix-remise">${[0, 10, 20, 50, 100].map(r => html`<button class="puce ${r === remise ? 'actif' : ''}" data-r="${r}">${r === 0 ? 'Prix normal' : r === 100 ? 'Offert' : '−' + r + ' %'}</button>`)}</div>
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

// ------------------------------------------------------------------ Actions de la note
function menuPlus() {
  const c = S.cmd;
  const m = modale(html`<h2>${c.table ? 'Table ' + c.table : c.libelle || 'Comptoir'}</h2><div class="menu-actions">
    <button data-x="payer-articles" ${brut(c.lignes.length ? '' : 'disabled')}>💳 Payer une partie (par articles)</button>
    ${avecPlaces() ? html`<button data-x="payer-place" ${brut(c.lignes.some(l => l.place) ? '' : 'disabled')}>🪑 Payer par place</button>` : ''}
    <button data-x="addition-separee" ${brut(c.lignes.length ? '' : 'disabled')}>🧾 Imprimer une addition séparée</button>
    <button data-x="transferer" ${brut(c.lignes.length ? '' : 'disabled')}>↔️ Transférer vers une autre table</button>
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
    if (b.dataset.x === 'abandonner') {
      try { await appel('caisse_commande_abandonner', { p_commande: c.id }); S.cmd = null; S.vue = 'salle'; rafraichir(); } catch (err) { toast(err.message, 'err'); }
    }
  });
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
      m.fermer(); toast('Transfert fait ✓');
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
async function imprimerBons(bons, base) {
  const erreurs = [];
  for (const [dest, lignes] of Object.entries(bons || {})) {
    const doc = docBon(dest, { ...base, lignes });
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
  } catch (e) { toast(e.message, 'err'); }
}

async function addition() {
  try { await vider(); } catch { return; }
  try {
    const c = await appel('caisse_addition', { p_commande: S.cmd.id });
    majCommande(c);
    const r = await imprimer('ticket', docAddition(c, params()), imprimantes());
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

// ------------------------------------------------------------------ Encaissement (tout, une sélection, ou en parts égales)
async function encaisser(selection = null) {
  try { await vider(); } catch { return; }
  const c = S.cmd;
  if (!c.lignes.length) return toast('Rien à encaisser.', 'err');
  const total = arrondi(selection ? selection.reduce((s, x) => s + x.montant, 0) : Number(c.total));
  let regs = [], saisie = '', mode = 'cb', parts = 0;
  const m = modale('<div id="enc"></div>', { large: true });
  const zone = m.querySelector('#enc');
  const paye = () => arrondi(regs.reduce((s, r) => s + r.montant, 0));
  const reste = () => arrondi(total - paye());
  const montantPart = () => (parts ? Math.min(reste(), arrondi(Math.ceil((total / parts) * 100) / 100)) : 0);
  const dessiner = () => {
    const r = reste();
    const prochaine = parts ? Math.min(parts, regs.length + 1) : 0;
    zone.innerHTML = html`<div class="encaissement">
      <div class="enc-gauche">
        <h2>${c.table ? 'Table ' + c.table : c.libelle || 'Comptoir'}${selection ? ' · partie' : ''}</h2>
        <div class="enc-total"><span>${selection ? 'Sélection' : 'Total'}</span><strong>${eur(total)}</strong></div>
        <div class="diviser"><span>Diviser :</span>${[2, 3, 4].map(n => html`<button class="puce ${parts === n ? 'actif' : ''}" data-parts="${n}">÷${n}</button>`)}
          <input type="number" id="nb-parts" min="2" max="50" inputmode="numeric" placeholder="Nombre" value="${parts > 4 ? parts : ''}"><button class="puce ${parts > 4 ? 'actif' : ''}" data-parts-libre>OK</button></div>
        ${parts && r > 0 ? html`<p class="muted">Part ${prochaine}/${parts} · ${eur(montantPart())}</p>` : ''}
        <div class="enc-regs">${regs.map((x, i) => html`<div class="reg"><span>${MODES[x.mode]}</span><strong>${eur(x.montant)}</strong><button class="lien" data-suppr="${i}">retirer</button></div>`)}</div>
        <div class="enc-reste ${r <= 0 ? 'ok' : ''}"><span>${r < 0 ? 'À rendre' : 'Reste à payer'}</span><strong>${eur(Math.abs(r))}</strong></div>
      </div>
      <div class="enc-droite">
        <div class="modes">${Object.entries(MODES).map(([k, v]) => html`<button class="mode ${k === mode ? 'actif' : ''}" data-mode="${k}">${v}</button>`)}</div>
        <div class="saisie">${saisie ? saisie.replace('.', ',') + ' €' : brut(`<span class="muted">${r > 0 ? nb2(parts ? montantPart() : r) + ' €' : '—'}</span>`)}</div>
        <div class="pave">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map(k => html`<button data-k="${k}">${k}</button>`)}</div>
        ${mode === 'especes' && r > 0 ? html`<div class="billets">${[5, 10, 20, 50, 100].filter(b => b >= r - 0.001 || b >= 20).map(b => html`<button class="puce" data-billet="${b}">${b} €</button>`)}</div>` : ''}
        <div class="actions">
          <button class="btn" data-fermer>Annuler</button>
          ${r > 0 ? html`<button class="btn primary grand" data-ajout>${saisie ? 'Ajouter ' + saisie.replace('.', ',') + ' €' : 'Payer ' + nb2(parts ? montantPart() : r) + ' €'} · ${MODES[mode]}</button>`
            : html`<button class="btn primary grand" data-valider>Valider l'encaissement</button>`}
        </div>
      </div></div>`;
  };
  const ajouter = montant => {
    montant = arrondi(montant);
    if (!(montant > 0)) return;
    if (mode !== 'especes' && montant > reste()) return toast('Seules les espèces peuvent dépasser le montant dû.', 'err');
    regs.push({ mode, montant }); saisie = ''; dessiner();
  };
  zone.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) { mode = b.dataset.mode; dessiner(); }
    if (b.dataset.parts) { parts = parts === Number(b.dataset.parts) ? 0 : Number(b.dataset.parts); saisie = ''; dessiner(); }
    if (b.hasAttribute('data-parts-libre')) {
      const n = Number(zone.querySelector('#nb-parts').value);
      if (!(n >= 2 && n <= 50)) return toast('Indique un nombre de parts entre 2 et 50.', 'err');
      parts = n; saisie = ''; dessiner();
    }
    if (b.dataset.k) {
      const k = b.dataset.k;
      if (k === '⌫') saisie = saisie.slice(0, -1);
      else if (k === ',') { if (!saisie.includes('.')) saisie = (saisie || '0') + '.'; }
      else if (!/\.\d\d$/.test(saisie) && saisie.length < 7) saisie += k;
      dessiner();
    }
    if (b.dataset.billet) ajouter(Number(b.dataset.billet));
    if (b.dataset.suppr != null) { regs.splice(Number(b.dataset.suppr), 1); dessiner(); }
    if (b.hasAttribute('data-ajout')) ajouter(saisie ? Number(saisie) : parts ? montantPart() : reste());
    if (b.hasAttribute('data-valider')) {
      b.disabled = true;
      const fusion = Object.values(regs.reduce((acc, r) => { (acc[r.mode] ||= { mode: r.mode, montant: 0 }).montant = arrondi(acc[r.mode].montant + r.montant); return acc; }, {}));
      try {
        const r = await appel('caisse_encaisser_lignes', { p_commande: c.id, p_reglements: fusion, p_lignes: selection ? selection.map(({ id, quantite }) => ({ id, quantite })) : null });
        m.fermer();
        if (r.reste > 0) majCommande(r.commande);
        else { S.commandes = S.commandes.filter(x => x.id !== c.id); S.cmd = null; S.vue = 'salle'; rendre(); }
        apresEncaissement(r.ticket);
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

// ------------------------------------------------------------------ Appui long + glisser : déplacer ou réunir des tables
let glisse = null, ignorerClic = false;
app.addEventListener('pointerdown', e => {
  const t = e.target.closest('.t'); if (!t || S.vue !== 'salle') return;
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

// ------------------------------------------------------------------ Événements
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  if (ignorerClic && b.dataset.a === 'table') return;
  const a = b.dataset.a, id = b.dataset.id;
  if (a === 'recharger') location.reload();
  if (a === 'perso') { const emp = S.init.equipe.find(x => x.id === id); if (emp.code_defini) pavePin(emp); else toast(`${emp.prenom} doit d'abord créer son code dans Schedule (onglet Compte).`, 'err'); }
  if (a === 'verrouiller') { try { await vider(); } catch {} verrouiller(); }
  if (a === 'salle') { S.salle = b.dataset.s; localStorage.setItem('caisse-salle', S.salle); rendre(); }
  if (a === 'table') ouvrirTable(S.init.tables.find(t => t.id === id));
  if (a === 'comptoir') venteComptoir();
  if (a === 'ouvrir-cmd') afficherCommande(S.commandes.find(c => c.id === id));
  if (a === 'cat') { choisirCategorie(id || null); rendre(); }
  if (a === 'suite') { S.suite = Number(b.dataset.s); rendre(); }
  if (a === 'place') { S.place = Number(b.dataset.p); rendre(); }
  if (a === 'place-plus') { S.placesEnPlus++; S.place = nbPlaces(); rendre(); }
  if (a === 'art') ajouterArticle(id);
  if (a === 'attente') editerAttente(Number(b.dataset.i));
  if (a === 'ligne') editerLigne(id);
  if (a === 'retour') { try { await vider(); } catch { return; } S.cmd = null; S.vue = 'salle'; rafraichir(); }
  if (a === 'infos-cmd') infosCommande();
  if (a === 'plus') menuPlus();
  if (a === 'envoyer') envoyer();
  if (a === 'reclamer') reclamer(Number(b.dataset.s));
  if (a === 'addition') addition();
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

// Actualisation régulière (commandes prises sur les autres appareils, minuteurs des tables)
setInterval(() => { if (S.op && S.vue === 'salle' && !document.querySelector('.modale-fond')) rafraichir(); }, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.op && S.vue !== 'commande') rafraichir(); });
let minuteurResize;
window.addEventListener('resize', () => { clearTimeout(minuteurResize); minuteurResize = setTimeout(() => { if (S.vue === 'commande') rendre(); if (S.vue === 'salle') ajusterPlan(); }, 120); });

// Verrouillage automatique après 5 minutes sans activité (iPad partagé)
let derniereAction = Date.now();
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { derniereAction = Date.now(); }, { passive: true }));
setInterval(() => { if (S.op && !estTel() && Date.now() - derniereAction > 5 * 60000 && !S.attente.length) verrouiller(); }, 30000);

demarrer();
