// Tableau de bord commun : les chiffres choisis par le gérant, puis toutes les applis.
// Chaque chiffre vient de l'appli qui le calcule, toujours limité à l'établissement (règles de la base) :
//  - Schedule : tableau_equipe() (v24, gérant et responsables), cout_personnel_jours() (v23, gérant et administrateurs) ;
//  - Brigade : résumé du point du soir (brigade_docs, …/inventaire/resume/<mois>), écrit par l'onglet Marge ;
//  - Caisse maison (facultative) : caisse_chiffres_cles().
// Une source absente ou refusée n'empêche jamais le reste de s'afficher.
// Le choix des chiffres est gardé sur l'appareil (pratique, sans donnée sensible).
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, eur, esc, isoJour } from '../js/outils.js';
import { memo } from '../js/memo.js';
import { brancherMenuApplis, proposerPrenom } from '../js/applis.js';

const $ = s => document.querySelector(s);
const pc = x => (x == null || !isFinite(x) ? '—' : (x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %');
const nombre = n => Number(n || 0).toLocaleString('fr-FR');
const jourLong = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const LIEN = { brigade: '/caisse/brigade/#marge', schedule: '/schedule/', gestion: '/caisse/' };
const NOM = { brigade: 'Brigade', schedule: 'Schedule', gestion: 'Caisse' };
const SEUIL_PRIME = 0.65;   // repère courant : prime cost sous 60 à 65 %

// ------------------------------------------------------------------ Les chiffres proposés
const INDICATEURS = [
  { id: 'prime_jour', titre: 'Prime cost du dernier jour', aide: 'Matière + personnel, divisé par le CA', appli: 'brigade', admin: true },
  { id: 'prime_mois', titre: 'Prime cost du mois', aide: 'Depuis le 1er du mois', appli: 'brigade', admin: true },
  { id: 'ca_jour', titre: 'Chiffre d\'affaires', aide: 'Caisse du jour, ou dernier rapport importé', appli: 'gestion' },
  { id: 'matiere_mois', titre: 'Coût matière du mois', aide: 'Ventes × fiches techniques', appli: 'brigade' },
  { id: 'personnel_semaine', titre: 'Coût du personnel cette semaine', aide: 'Heures de Schedule, charges comprises', appli: 'schedule', admin: true },
  { id: 'equipe', titre: 'Équipe aujourd\'hui', aide: 'Présents et prévus au planning', appli: 'schedule' },
  { id: 'demandes', titre: 'Demandes à valider', aide: 'Congés, repos, soirées off', appli: 'schedule' },
  { id: 'planning_suivant', titre: 'Planning de la semaine prochaine', aide: 'Publié ou à publier', appli: 'schedule' },
  { id: 'fiches', titre: 'Plats vendus sans fiche technique', aide: 'À créer dans l\'Atelier de Brigade', appli: 'brigade' },
];
const PAR_DEFAUT = ['prime_jour', 'prime_mois', 'ca_jour', 'equipe', 'demandes', 'personnel_semaine', 'fiches'];

let moi = null, D = {};

// ------------------------------------------------------------------ Connexion (même compte que Schedule et la caisse)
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

$('#tb-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = $('#tb-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await demarrer(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});
$('#tb-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
brancherMenuApplis('#tb-logo', 'tableau');

function montrerLogin(message = '') {
  $('#tb-login').hidden = false; $('#tb-tableau').hidden = true; $('#tb-choisir').hidden = true;
  $('#tb-erreur').textContent = message;
}

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return montrerLogin();
  let etab, niveau;
  try { [etab, niveau] = await Promise.all([rpc('mon_etablissement'), rpc('mon_niveau')]); }
  catch (e) { return montrerLogin(traduire(e.message)); }
  $('#tb-sortir').hidden = false;
  if (!etab || !['proprietaire', 'admin', 'manager'].includes(niveau)) {
    montrerLogin('Le tableau de bord est réservé au gérant et aux responsables. Ton planning est dans Schedule.');
    $('#tb-form').hidden = true;
    return;
  }
  // Case « Tableau de bord » (Espace gérant › Accès équipe) : un responsable peut en être privé
  try { if (await rpc('acces_appli', { p_appli: 'tableau' }) === false) { montrerLogin('Le gérant t\'a retiré l\'accès au tableau de bord.'); $('#tb-form').hidden = true; return; } }
  catch { /* base sans la case (acces_v1.sql ancien) : comme avant */ }
  // Gérant et administrateurs : un seul endroit pour les chiffres, le Copilote
  if (niveau !== 'manager' && !new URLSearchParams(location.search).has('ici')) { location.replace('/schedule/copilote.html'); return; }
  moi = { uid: s.user.id, etab, niveau, admin: niveau === 'proprietaire' || niveau === 'admin' };
  $('#tb-login').hidden = true; $('#tb-tableau').hidden = false; $('#tb-choisir').hidden = false;
  const h = new Date().getHours();
  $('#tb-bonjour').textContent = h >= 18 ? 'Bonsoir' : 'Bonjour';
  rpc('prenom_moi').then(p => { if (p) $('#tb-bonjour').textContent += ' ' + p; else proposerPrenom(null, x => rpc('prenom_definir', { p_prenom: x })); }).catch(() => {});
  $('#tb-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  dessiner(true);
  await charger();
}

// ------------------------------------------------------------------ Données : chaque source à part, échec silencieux
function bornes() {
  const auj = new Date(), j = isoJour(auj);
  const lundi = new Date(auj); lundi.setDate(auj.getDate() - ((auj.getDay() + 6) % 7));
  const debutMois = new Date(auj.getFullYear(), auj.getMonth(), 1);
  return { j, mois: j.slice(0, 7), lundi: isoJour(lundi), debut: isoJour(lundi < debutMois ? lundi : debutMois) };
}
const essai = p => p.then(v => ({ ok: true, v }), e => ({ ok: false, e: String(e?.message || e || '') }));

async function charger() {
  const b = bornes();
  const [equipe, resume, personnel, caisse] = await Promise.all([
    essai(rpc('tableau_equipe')),
    essai(sb.from('brigade_docs').select('data').eq('owner_id', moi.etab).eq('col', `data/users/${moi.etab}/inventaire/resume`).eq('id', b.mois).maybeSingle()
      .then(({ data, error }) => { if (error) throw new Error(error.message); return data?.data || null; })),
    moi.admin ? essai(rpc('cout_personnel_jours', { p_debut: b.debut, p_fin: b.j })) : Promise.resolve({ ok: false, e: 'admin' }),
    essai(rpc('caisse_chiffres_cles')),
  ]);
  D = { b, equipe, resume, personnel, caisse };
  dessiner(false);
}
setInterval(() => { if (moi && document.visibilityState === 'visible') charger(); }, 5 * 60000);
document.addEventListener('visibilitychange', () => { if (moi && document.visibilityState === 'visible') charger(); });

// ------------------------------------------------------------------ Calcul de chaque chiffre
function persJour(d) {
  if (!D.personnel?.ok) return null;
  const x = (D.personnel.v?.jours || []).find(j => j.d === d);
  return x ? Number(x.cout) || 0 : null;
}
function raisonPerso() {
  const e = D.personnel?.e || '';
  if (e === 'admin' || /Réservé/.test(e)) return 'Réservé au gérant et aux administrateurs';
  if (/cout_personnel_jours/.test(e)) return 'Installer v23.sql de Schedule';
  return 'Coût du personnel indisponible';
}
function raisonResume() {
  if (!D.resume?.ok) return /permission|refus|denied/i.test(D.resume?.e || '') ? 'Pas d\'accès à Brigade' : 'Brigade indisponible';
  return 'Importe les ventes du soir dans Brigade';
}
const joursResume = () => (D.resume?.ok && D.resume.v?.jours ? Object.keys(D.resume.v.jours).sort() : []);

function calculer(id) {
  const R = D.resume?.ok ? D.resume.v : null, J = joursResume();
  switch (id) {
    case 'prime_jour': case 'prime_mois': {
      if (!J.length) return { vide: raisonResume() };
      const ds = id === 'prime_jour' ? [J[J.length - 1]] : J;
      let ca = 0, mat = 0, pers = 0, persOk = true, matOk = true;
      const T = id === 'prime_mois' && R.total ? R.total : null;   // total du mois calculé par Brigade : même chiffre que le point du soir
      ds.forEach(d => { const x = R.jours[d]; ca += Number(x.ca) || 0; if (x.mat == null) matOk = false; else mat += Number(x.mat) || 0; const p = persJour(d); if (p == null) persOk = false; else pers += p; });
      if (!D.personnel?.ok) return { vide: raisonPerso() };
      if (T) { ca = Number(T.ca) || 0; mat = Number(T.mat) || 0; matOk = T.mat != null; }
      if (!matOk) return { vide: 'Crée les fiches techniques de tes plats' };
      if (!persOk || !ca) return { vide: 'Il manque des heures ou des ventes pour ce calcul' };
      const prime = (mat + pers) / ca;
      return { val: pc(prime), sous: id === 'prime_jour' ? jourLong(ds[0]) : `${ds.length} jour${ds.length > 1 ? 's' : ''} importé${ds.length > 1 ? 's' : ''} · CA ${eur(ca)}`, etat: prime > SEUIL_PRIME ? 'ko' : 'ok' };
    }
    case 'ca_jour': {
      const c = D.caisse?.ok ? D.caisse.v : null;
      if (c && (Number(c.aujourdhui?.total_ttc) > 0 || Number(c.mois?.total_ttc) > 0))
        return { val: eur(c.aujourdhui.total_ht), sous: `HT aujourd'hui · ${eur(c.aujourdhui.total_ttc)} TTC · ${nombre(c.aujourdhui.couverts)} couverts` };
      if (J.length) { const d = J[J.length - 1]; return { val: eur(R.jours[d].ca), sous: `HT · ${jourLong(d)} (rapport importé)`, appli: 'brigade' }; }
      return { vide: 'Pas encore de vente ce mois-ci', appli: 'brigade' };
    }
    case 'matiere_mois': {
      if (!J.length) return { vide: raisonResume() };
      let ca = 0, mat = 0; if (R.total) { ca = Number(R.total.ca) || 0; mat = Number(R.total.mat) || 0; }
      else J.filter(d => R.jours[d].mat != null).forEach(d => { ca += Number(R.jours[d].ca) || 0; mat += Number(R.jours[d].mat) || 0; });   // un jour sans coût connu ne compte ni en ventes ni en coût
      if (!ca || !mat) return { vide: 'Crée les fiches techniques de tes plats' };
      return { val: pc(mat / ca), sous: `${eur(mat)} HT · fiches sur ${pc(R.couverture)} du CA${R.couverture < .5 ? ', estimation fragile' : ''}`, etat: R.couverture < .5 ? 'att' : '' };
    }
    case 'personnel_semaine': {
      if (!D.personnel?.ok) return { vide: raisonPerso() };
      const t = (D.personnel.v?.jours || []).filter(j => j.d >= D.b.lundi && j.d <= D.b.j).reduce((s, j) => s + (Number(j.cout) || 0), 0);
      return { val: eur(t), sous: 'Depuis lundi, charges comprises (estimation)' };
    }
    case 'equipe': {
      if (!D.equipe?.ok) return { vide: /tableau_equipe/.test(D.equipe?.e || '') ? 'Installer v24.sql de Schedule' : 'Schedule indisponible' };
      const e = D.equipe.v;
      if (!Number(e.prevus)) return { val: `${nombre(e.presents)} présent${e.presents > 1 ? 's' : ''}`, sous: 'Personne de prévu au planning aujourd\'hui' };
      const pa = Number(e.pas_arrives) || 0;
      return { val: `${nombre(e.presents)} / ${nombre(e.prevus)}`, sous: pa ? `${pa} pas encore arrivé${pa > 1 ? 's' : ''} alors que le service a commencé` : `présents sur prévus${e.partis ? ` · ${e.partis} déjà parti${e.partis > 1 ? 's' : ''}` : ''}`, etat: pa ? 'att' : '' };
    }
    case 'demandes': {
      if (!D.equipe?.ok) return { vide: 'Schedule indisponible' };
      const n = Number(D.equipe.v.demandes) || 0;
      return { val: nombre(n), sous: n ? 'À valider dans Schedule' : 'Rien à valider', etat: n ? 'att' : 'ok' };
    }
    case 'planning_suivant': {
      if (!D.equipe?.ok) return { vide: 'Schedule indisponible' };
      const e = D.equipe.v, pub = e.semaine_suivante_publiee;
      return { val: pub ? 'Publié' : 'À publier', sous: `Semaine du ${new Date(e.semaine_suivante + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`, etat: pub ? 'ok' : 'att' };
    }
    case 'fiches': {
      if (!R) return { vide: raisonResume() };
      const n = Number(R.sansFiche) || 0;
      return { val: nombre(n), sous: n ? (R.sansFicheNoms || []).join(', ') + (n > (R.sansFicheNoms || []).length ? '…' : '') : 'Tous les produits vendus ont leur fiche', etat: n ? 'att' : 'ok' };
    }
  }
  return { vide: '—' };
}

// ------------------------------------------------------------------ Affichage
function permis() { return INDICATEURS.filter(i => !i.admin || moi?.admin); }
function choix() {
  const ids = permis().map(i => i.id);
  let c = null;
  try { c = JSON.parse(localStorage.getItem('tableau-choix-' + moi.uid) || 'null'); } catch { c = null; }
  return (Array.isArray(c) ? c : PAR_DEFAUT).filter(id => ids.includes(id));
}
function garderChoix(c) { try { localStorage.setItem('tableau-choix-' + moi.uid, JSON.stringify(c)); } catch { /* stockage indisponible */ } }

function dessiner(chargement) {
  const el = $('#tb-indicateurs'), ids = choix();
  if (!ids.length) {
    el.innerHTML = '<div class="tb-carte tb-vide-tout"><p>Aucun chiffre choisi.</p><button class="tb-btn" type="button" id="tb-choisir-2">Choisir mes chiffres</button></div>';
    $('#tb-choisir-2').onclick = ouvrirChoix; return;
  }
  el.innerHTML = ids.map(id => {
    const def = INDICATEURS.find(i => i.id === id), r = chargement ? { val: '…', charge: true } : calculer(id);
    const appli = r.appli || def.appli;
    const cls = ['tb-ind', r.vide ? 'vide' : '', r.etat || '', r.charge ? 'charge' : ''].filter(Boolean).join(' ');
    return `<a class="${cls}" href="${LIEN[appli]}"><span class="tb-appli">${esc(NOM[appli])}</span>
      <span class="tb-etiq">${esc(def.titre)}${memo({ prime_jour: 'prime_cost', prime_mois: 'prime_cost', ca_jour: 'ca_ht', matiere_mois: 'food_cost', personnel_semaine: 'masse_salariale' }[id])}</span>
      <span class="tb-val">${esc(r.vide || r.val)}</span>
      ${r.sous ? `<span class="tb-sous">${esc(r.sous)}</span>` : ''}</a>`;
  }).join('');
}

// ------------------------------------------------------------------ Choisir ses chiffres
let brouillon = [];
function ouvrirChoix() {
  const actifs = choix();
  brouillon = [...actifs.map(id => ({ id, on: true })), ...permis().filter(i => !actifs.includes(i.id)).map(i => ({ id: i.id, on: false }))];
  dessinerChoix();
  $('#tb-choix').showModal();
}
function dessinerChoix() {
  const ul = $('#tb-choix-liste');
  ul.innerHTML = brouillon.map((x, k) => {
    const d = INDICATEURS.find(i => i.id === x.id);
    return `<li><label><input type="checkbox" data-k="${k}"${x.on ? ' checked' : ''}><span>${esc(d.titre)}<small>${esc(d.aide)} · ${esc(NOM[d.appli])}</small></span></label>
      <button type="button" class="tb-fleche" data-haut="${k}" aria-label="Monter ${esc(d.titre)}"${k === 0 ? ' disabled' : ''}>↑</button>
      <button type="button" class="tb-fleche" data-bas="${k}" aria-label="Descendre ${esc(d.titre)}"${k === brouillon.length - 1 ? ' disabled' : ''}>↓</button></li>`;
  }).join('');
  ul.querySelectorAll('[data-k]').forEach(c => { c.onchange = () => { brouillon[c.dataset.k].on = c.checked; }; });
  const bouger = (k, d) => { const [x] = brouillon.splice(k, 1); brouillon.splice(k + d, 0, x); dessinerChoix(); ul.querySelector(`[data-${d < 0 ? 'haut' : 'bas'}="${k + d}"]`)?.focus(); };
  ul.querySelectorAll('[data-haut]').forEach(b => { b.onclick = () => bouger(+b.dataset.haut, -1); });
  ul.querySelectorAll('[data-bas]').forEach(b => { b.onclick = () => bouger(+b.dataset.bas, 1); });
}
$('#tb-choisir').addEventListener('click', ouvrirChoix);
$('#tb-choix').addEventListener('close', () => {
  if ($('#tb-choix').returnValue !== 'ok') return;
  garderChoix(brouillon.filter(x => x.on).map(x => x.id));
  dessiner(false);
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
demarrer().catch(e => montrerLogin(traduire(e.message)));
