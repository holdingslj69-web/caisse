// Hygiène — le registre HACCP du Bistrot : températures, nettoyage, réception des produits (lots, DLC),
// étiquettes DLC des préparations, non-conformités, registre pour le contrôle sanitaire.
// Même compte et même base que la caisse, Brigade et Schedule (supabase/hygiene_v1.sql). Ne dépend pas de la caisse.
// Le registre ne se modifie pas : une erreur se corrige par une non-conformité ou un nouveau relevé (règle tenue par la base).
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, esc, toast, modale } from '../js/outils.js';
import { brancherMenuApplis, proposerPrenom } from '../js/applis.js';
import { vueEtiquettes, imprimerEtiquette, preparerDepuisLot, aSurveiller, ligneSurveiller, sortir, GENRES } from './etiquettes.js';
import { vueNuisibles, vueFormations, passageEnRetard, prochainPassage } from './suivis.js';
import { memo } from '../js/memo.js';
import { vuePms, CONTACTS } from './pms.js';
import { deposer, remplirPhotos } from './fichiers.js';
import { vueLivraison, ouvrirLivraison, rangerBons } from './livraison.js';
import { vuePhotos, voirLot, zonePhotos, photosPrises, oublierPhotos, FAMILLES } from './photos.js';

const $ = s => document.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const COLS_EQ = 'id,owner_id,nom,min_c,max_c,ordre,actif,cree_le,sonde_derniere_valeur,sonde_derniere_le';
const FREQ = { quotidienne: 'Chaque jour', hebdomadaire: 'Chaque semaine', mensuelle: 'Chaque mois' };
const num = n => (n == null || n === '') ? '—' : String(Number(n)).replace('.', ',');
const lireNombre = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : null; };
const jourParis = (d = new Date()) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date(d));   // AAAA-MM-JJ
const ajoutJours = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const dateFr = d => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateLongue = d => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const heure = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dateHeure = d => `${dateFr(d)} ${heure(d)}`;

let moi = null, vue = 'accueil';
let D = { equipements: [], taches: [], releves: [], nettoyages: [], lots: [], etiquettes: [], nc: [], mesures: [], sondes: [], refroid: [], remises: [], huiles: [], v3: false, v4: false, sorties: new Map(), v5: false, nuisibles: [], formations: [], pms: null, versions: [], equipe: [], v6: false, livraisons: [] };
let filtreNC = 'ouverte', rechercheLot = '', periodeRegistre = 30;

// ====================================================================== Connexion (même logique que Ma Com' et l'espace gérant)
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
$('#btn-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

function ecran(id) { ['#ecran-login', '#ecran-chargement', '#ecran-app'].forEach(s => $(s).hidden = s !== id); }

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return ecran('#ecran-login');
  try { moi = await rpc('hyg_moi'); }
  catch (e) {
    ecran('#ecran-login');
    $('#login-erreur').textContent = /hyg_moi/.test(e.message)
      ? 'Hygiène n\'est pas encore installée dans la base : exécuter supabase/acces_v1.sql puis supabase/hygiene_v1.sql dans Supabase.'
      : e.message || 'Hygiène : accès non autorisé pour ce compte.';
    $('#btn-sortir').hidden = false;
    return;
  }
  ecran('#ecran-app');
  if (CONFIG.suite) { $('#etab').textContent = ''; try { $('#etab').textContent = (await rpc('caisse_infos_legales'))?.enseigne || ''; } catch { /* nom facultatif */ } }   // chaque client a le sien (registre, PDF)
  brancherMenuApplis('#logo-applis', 'hygiene');
  await toutCharger();
  allerA(location.hash.slice(1) || 'accueil');
  if (moi.nom === 'Gérant') proposerPrenom(null, p => rpc('prenom_definir', { p_prenom: p }));
}

async function toutCharger() {
  const depuis = new Date(Date.now() - 95 * 864e5).toISOString();
  const depuisJour = ajoutJours(jourParis(), -95);
  const r = await Promise.all([
    sb.from('hyg_equipements').select(COLS_EQ).order('ordre').order('nom')
      .then(r => r.error ? sb.from('hyg_equipements').select('id,owner_id,nom,min_c,max_c,ordre,actif,cree_le').order('ordre').order('nom') : r),
    sb.from('hyg_taches').select('*').order('ordre').order('libelle'),
    sb.from('hyg_releves').select('*').gte('cree_le', depuis).order('cree_le', { ascending: false }).limit(5000),
    sb.from('hyg_nettoyages').select('*').gte('jour', depuisJour).order('cree_le', { ascending: false }).limit(5000),
    sb.from('hyg_lots').select('*').order('recu_le', { ascending: false }).limit(1000),
    sb.from('hyg_etiquettes').select('*').order('prepare_le', { ascending: false }).limit(500),
    sb.from('hyg_non_conformites').select('*').order('cree_le', { ascending: false }).limit(1000),
  ]);
  const err = r.find(x => x.error);
  if (err) toast('Chargement incomplet : ' + traduire(err.error.message), 'err');
  [D.equipements, D.taches, D.releves, D.nettoyages, D.lots, D.etiquettes, D.nc] = r.map(x => x.data || []);
  // Cuisson (hygiene_v3.sql) : facultatif
  const c3 = await Promise.all([
    sb.from('hyg_refroidissements').select('*').order('debut_le', { ascending: false }).limit(300),
    sb.from('hyg_remises').select('*').order('cree_le', { ascending: false }).limit(300),
    sb.from('hyg_huiles').select('*').order('cree_le', { ascending: false }).limit(300),
  ]);
  D.v3 = !c3[0].error;
  [D.refroid, D.remises, D.huiles] = c3.map(x => x.data || []);
  // Étiquettes de date limite (hygiene_v4.sql) : facultatif
  const c4 = await sb.from('hyg_sorties').select('etiquette_id,motif').order('sorti_le', { ascending: false }).limit(1000);
  D.v4 = !c4.error; D.sorties = new Map((c4.data || []).map(x => [x.etiquette_id, x.motif]));
  // Plan sanitaire, nuisibles, attestations (hygiene_v5.sql) : facultatif
  const c5 = await Promise.all([sb.from('hyg_nuisibles').select('*').order('fait_le', { ascending: false }).order('cree_le', { ascending: false }).limit(500), sb.from('hyg_formations').select('*').order('personne').limit(300),
    sb.from('hyg_pms').select('contenu,maj_le,maj_par').maybeSingle(), sb.from('hyg_pms_versions').select('*').order('numero', { ascending: false }).limit(30), moi.regler ? sb.from('employees').select('first_name,last_name').limit(200) : { data: [] }]);
  D.v5 = !c5[0].error; D.nuisibles = c5[0].data || []; D.formations = c5[1].data || []; D.pms = c5[2].data || null; D.versions = c5[3].data || []; D.equipe = [...new Set([moi.nom, ...(c5[4].data || []).map(x => `${x.first_name || ''} ${x.last_name || ''}`.trim())].filter(Boolean))];
  // Livraison unique (hygiene_v6.sql) : facultatif
  const c6 = await sb.from('hyg_livraisons').select('*').order('recu_le', { ascending: false }).limit(60);
  D.v6 = !c6.error; D.livraisons = c6.data || []; rangerBons(D);
  // Sondes connectées (hygiene_v2.sql) : facultatif, rien ne casse si ce n'est pas installé
  D.v2 = true; D.sondes = await rpc('hyg_sondes_actives').catch(() => { D.v2 = false; return []; }) || [];
  D.mesures = [];
  if (D.sondes.length) {
    const m = await sb.from('hyg_sonde_mesures').select('equipement_id,valeur,recu_le').gte('recu_le', new Date(Date.now() - 864e5).toISOString()).order('recu_le').limit(10000);
    D.mesures = m.data || [];
  }
}

// ====================================================================== Navigation
const VUES = { accueil: vueAFaire, dossier: vueDossier, livraison: el => D.v6 ? vueLivraison(el, { D, moi, recharger, allerA }) : vueReception(el), temperatures: vueTemperatures, nettoyage: vueNettoyage, reception: vueReception, cuisson: vueCuisson, intoxication: vueIntoxication,
  etiquettes: el => vueEtiquettes(el, { D, moi, recharger }), nc: vueNC, nuisibles: el => vueNuisibles(el, { D, moi, recharger }), formations: el => vueFormations(el, { D, moi, recharger }),
  pms: el => vuePms(el, { D, moi, recharger, rpc, etab: $('#etab').textContent }), photos: el => vuePhotos(el, { D, actions: actionsLot }), registre: vueRegistre, reglages: vueReglages };
// Écran ouvert depuis une rubrique : la rubrique reste allumée
const RUBRIQUE = { temperatures: 'accueil', nettoyage: 'accueil', nc: 'accueil', intoxication: 'accueil', reception: 'livraison', registre: 'dossier', pms: 'dossier', nuisibles: 'dossier', formations: 'dossier', reglages: 'dossier' };
function allerA(v) {
  if (!VUES[v]) v = 'accueil';
  vue = v;
  if (v === 'reception' && !D.v6) v = vue = 'livraison';
  if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
  $$('[data-vue]').forEach(b => b.classList.toggle('actif', b.dataset.vue === (RUBRIQUE[v] || v)));
  $('#vue').onclick = null; VUES[v]($('#vue'));
  window.scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-vue], [data-aller]');
  if (b) { e.preventDefault(); allerA(b.dataset.vue || b.dataset.aller); }
});
async function recharger() { await toutCharger(); allerA(vue); }

// ====================================================================== Calculs du jour
const aujourdhui = () => jourParis();
const equipementsActifs = () => D.equipements.filter(e => e.actif);
const tachesActives = () => D.taches.filter(t => t.actif);
const relevesDuJour = () => D.releves.filter(r => jourParis(r.cree_le) === aujourdhui());
function debutPeriode(freq) {
  const j = aujourdhui();
  if (freq === 'hebdomadaire') { const d = new Date(j + 'T12:00:00'); const n = (d.getDay() + 6) % 7; return ajoutJours(j, -n); }
  if (freq === 'mensuelle') return j.slice(0, 8) + '01';
  return j;
}
const faitePour = t => D.nettoyages.find(n => n.tache_id === t.id && n.jour >= debutPeriode(t.frequence));
const dlcProches = () => D.lots.filter(l => l.dlc && l.dlc <= ajoutJours(aujourdhui(), 2) && l.dlc >= ajoutJours(aujourdhui(), -1));

// ====================================================================== Aujourd'hui
// L'écran de l'équipe : seulement ce qui reste à faire aujourd'hui, à cocher sur place
const ligneFaire = (aller, titre, detail, bouton, urgent = false, plus = '') => `<div class="af-ligne ${urgent ? 'urgent' : ''}"><div><b>${titre}</b>${detail ? `<small>${detail}</small>` : ''}</div><button class="btn ${urgent ? 'danger' : 'primary'}" data-aller="${aller}" ${plus}>${bouton}</button></div>`;
function vueAFaire(el) {
  const rj = relevesDuJour(), frigos = equipementsActifs().filter(e => !rj.some(r => r.equipement_id === e.id)), muettes = equipementsActifs().filter(sondeMuette);
  const net = tachesActives().filter(t => !faitePour(t)), duJour = net.filter(t => t.frequence === 'quotidienne'), autres = net.filter(t => t.frequence !== 'quotidienne');
  const ouvertes = D.nc.filter(n => n.statut === 'ouverte'), jeter = aSurveiller(D), dlc = dlcProches(), attente = D.livraisons.filter(l => l.statut === 'a_verifier');
  const lignes = [
    ...enCours().map(r => ligneFaire('cuisson', `Refroidissement : ${esc(r.produit)}`, `à finir avant ${heure(new Date(new Date(r.debut_le).getTime() + 2 * 3600e3))}`, 'Noter la fin', Date.now() - new Date(r.debut_le) > 1.5 * 3600e3)),
    ...ouvertes.slice(0, 5).map(n => ligneFaire('nc', esc(n.constat), 'Dis ce que tu as fait', 'Traiter', true)),
    ouvertes.length > 5 ? ligneFaire('nc', `Et ${ouvertes.length - 5} autres écarts`, '', 'Voir') : '',
    ...attente.map(l => ligneFaire('livraison', 'Livraison à vérifier', `${l.photos.length} photo${l.photos.length > 1 ? 's' : ''} · reçue à ${heure(l.recu_le)} par ${esc(l.par_nom || '—')}`, 'Vérifier', false, `data-liv="${l.id}"`)),
    frigos.length ? ligneFaire('temperatures', 'Températures', esc(frigos.map(e => e.nom).join(', ')), 'Relever') : '',
    muettes.length ? ligneFaire('temperatures', 'Sonde muette', `${esc(muettes.map(e => e.nom).join(', '))} : vérifie la pile ou le Wi-Fi`, 'Relever à la main') : '',
    moi.regler && passageEnRetard(D) ? ligneFaire('nuisibles', 'Passage nuisibles', `prévu le ${dateFr(prochainPassage(D))}, pas encore noté`, 'Noter') : ''].filter(Boolean);
  const coche = t => `<label class="check net"><input type="checkbox" data-t="${t.id}"><span><b>${esc(t.libelle)}</b><small>${esc(t.zone)}${t.frequence === 'quotidienne' ? '' : t.frequence === 'hebdomadaire' ? ' · cette semaine' : ' · ce mois-ci'}</small></span></label>`;
  const rien = !lignes.length && !net.length && !jeter.length && !dlc.length;
  el.innerHTML = `<h2>${rien ? 'Tout est fait' : 'À faire'}</h2><p class="muted">Bonjour ${esc(moi.nom.split(' ')[0])} · ${esc(dateLongue(aujourdhui()))}${rien ? ' · rien à faire pour l\'instant.' : ''}</p>
    ${lignes.length ? `<div class="af-liste">${lignes.join('')}</div>` : ''}
    ${jeter.length ? `<h3>À utiliser ou à jeter</h3><div class="liste">${jeter.slice(0, 12).map(ligneSurveiller).join('')}</div>` : ''}
    ${dlc.length ? `<h3>Dates limites proches${memo('dlc')}</h3><div class="af-liste">${dlc.slice(0, 8).map(l => `<div class="af-ligne ${l.dlc < aujourdhui() ? 'urgent' : ''}"><div><b>${esc(l.produit)}</b><small>${l.dlc < aujourdhui() ? 'dépassée : à jeter' : l.dlc === aujourdhui() ? 'aujourd\'hui' : 'le ' + dateFr(l.dlc)}${l.numero_lot ? ' · lot ' + esc(l.numero_lot) : ''}</small></div></div>`).join('')}</div>` : ''}
    ${duJour.length ? `<h3>Nettoyage du jour</h3><div class="carte liste-net">${duJour.map(coche).join('')}</div>` : ''}
    ${autres.length ? `<details class="carte"><summary>Nettoyage de la semaine et du mois : ${autres.length} à faire</summary><div class="liste-net">${autres.map(coche).join('')}</div></details>` : ''}
    <h3>Il se passe quelque chose ?</h3>
    <div class="af-boutons"><button class="tuile principale" data-aller="livraison"><i>▤</i><b>Une livraison</b></button><button class="tuile" data-aller="etiquettes"><i>✎</i><b>Une étiquette</b></button>
      ${D.v3 ? '<button class="tuile" data-aller="cuisson"><i>❄</i><b>Une cuisson</b></button>' : ''}<button class="tuile" data-signaler><i>!</i><b>Un problème</b></button></div>
    <p class="af-liens"><button class="lien" data-aller="dossier">Contrôle sanitaire : les documents</button> <button class="lien ko" data-aller="intoxication">Des clients malades ?</button></p>`;
  $$('[data-sorti]', el).forEach(b => b.onclick = () => { b.disabled = true; sortir(b.dataset.id, b.dataset.sorti, recharger); });
  $$('[data-liv]', el).forEach(b => b.addEventListener('click', () => ouvrirLivraison(b.dataset.liv)));
  $('[data-signaler]', el).onclick = nouvelleNC; brancherCoches(el);
}
// Tout ce qui ne concerne pas le service : le dossier à montrer en cas de contrôle, et les réglages du responsable
function vueDossier(el) {
  const t = (v, i, n, s) => `<button class="tuile" data-aller="${v}"><i>${i}</i><b>${n}</b><span>${s}</span></button>`;
  el.innerHTML = `<h2>Contrôle sanitaire</h2><p class="muted">Ce qu'on montre à l'inspecteur${moi.regler ? ', et tes réglages' : ''}.</p><div class="tuiles">
    ${t('registre', '▦', 'Registre', 'Tout ce qui a été noté, en PDF')}${t('pms', '☰', 'Plan sanitaire', 'Le document à montrer')}${t('photos', '◫', 'Photos', 'Retrouver un produit reçu')}
    ${t('nuisibles', '⊘', 'Nuisibles', 'Passages, rapports, traces')}${moi.regler ? t('formations', '✪', 'Attestations', 'Formations hygiène de l\'équipe') + t('reglages', '⚙︎', 'Réglages', 'Frigos, sondes, plan de nettoyage') : ''}</div>`;
}

// ====================================================================== Sondes connectées
const BT = typeof navigator !== 'undefined' && !!navigator.bluetooth;
const aSonde = e => D.sondes.includes(e.id);
const ilYa = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h` : `le ${dateFr(d)}`; };
const sondeMuette = e => aSonde(e) && !!e.sonde_derniere_le && (Date.now() - new Date(e.sonde_derniere_le) > 3600e3);
function courbe(e, pts) {
  if (pts.length < 2) return '';
  const W = 220, H = 34, vals = pts.map(p => Number(p.valeur));
  const lo = Math.min(...vals, Number(e.min_c)) - 1, hi = Math.max(...vals, Number(e.max_c)) + 1;
  const t0 = Date.now() - 864e5, x = d => ((new Date(d) - t0) / 864e5) * W, y = v => H - ((v - lo) / (hi - lo)) * H;
  return `<svg class="courbe" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Courbe des dernières 24 heures">
    <rect x="0" y="${y(Number(e.max_c))}" width="${W}" height="${Math.max(0, y(Number(e.min_c)) - y(Number(e.max_c)))}" class="zone"/>
    <polyline points="${pts.map(p => `${x(p.recu_le).toFixed(1)},${y(Number(p.valeur)).toFixed(1)}`).join(' ')}"/></svg>`;
}
function infoSonde(e) {
  if (!aSonde(e)) return '';
  if (!e.sonde_derniere_le) return `<span class="sonde muette">Sonde Wi-Fi branchée : aucune mesure reçue pour l'instant</span>`;
  const pts = D.mesures.filter(m => m.equipement_id === e.id), v = pts.map(m => Number(m.valeur));
  const ok = Number(e.sonde_derniere_valeur) >= Number(e.min_c) && Number(e.sonde_derniere_valeur) <= Number(e.max_c);
  return `<span class="sonde ${sondeMuette(e) ? 'muette' : ok ? '' : 'ko'}">Sonde : <b>${num(e.sonde_derniere_valeur)} °C</b> ${ilYa(e.sonde_derniere_le)}${sondeMuette(e) ? ' · muette, vérifier la pile ou le Wi-Fi' : ''}${v.length ? ` · 24 h : de ${num(Math.min(...v))} à ${num(Math.max(...v))} °C` : ''}</span>${courbe(e, pts)}`;
}
// Sonde Bluetooth : profils standard « thermomètre » (Health Thermometer) ou « capteur d'environnement » (Environmental Sensing)
function float11073(dv, i) {
  const raw = dv.getUint32(i, true); let m = raw & 0xffffff; if (m & 0x800000) m -= 0x1000000;
  let ex = raw >>> 24; if (ex & 0x80) ex -= 0x100; return m * Math.pow(10, ex);
}
async function lireBluetooth() {
  const dev = await navigator.bluetooth.requestDevice({
    filters: [{ services: ['health_thermometer'] }, { services: ['environmental_sensing'] }],
    optionalServices: ['health_thermometer', 'environmental_sensing'],
  });
  const gatt = await dev.gatt.connect();
  try {
    try {
      const c = await (await gatt.getPrimaryService('environmental_sensing')).getCharacteristic('temperature');
      return Math.round(((await c.readValue()).getInt16(0, true) / 100) * 10) / 10;
    } catch { /* pas ce profil : on essaie le thermomètre */ }
    const s = await gatt.getPrimaryService('health_thermometer');
    let c; try { c = await s.getCharacteristic('intermediate_temperature'); } catch { c = await s.getCharacteristic('temperature_measurement'); }
    return await new Promise((ok, ko) => {
      const t = setTimeout(() => ko(new Error('La sonde n\'a rien envoyé : appuie sur son bouton de mesure, puis réessaie.')), 20000);
      c.addEventListener('characteristicvaluechanged', ev => {
        clearTimeout(t);
        const dv = ev.target.value; let v = float11073(dv, 1);
        if (dv.getUint8(0) & 1) v = (v - 32) * 5 / 9;   // la sonde mesure en °F
        ok(Math.round(v * 10) / 10);
      }, { once: true });
      c.startNotifications().catch(ko);
    });
  } finally { setTimeout(() => { try { dev.gatt.disconnect(); } catch { /* déjà déconnectée */ } }, 400); }
}

// ====================================================================== Températures
function vueTemperatures(el) {
  const wifi = e => moi.regler && D.v2 && !aSonde(e);
  const eq = equipementsActifs(), rj = relevesDuJour();
  el.innerHTML = `
    <h2>Températures</h2>
    <p class="muted">Note la température affichée ou mesurée. Hors des limites, l'appli ouvre une non-conformité : dis ce que tu as fait.</p>
    <form id="form-temp" class="carte">
      ${eq.length ? eq.map(e => {
        const r = rj.filter(x => x.equipement_id === e.id);
        const prendre = aSonde(e) && e.sonde_derniere_le && !sondeMuette(e);
        return `<div class="ligne-temp" data-id="${e.id}" data-min="${e.min_c}" data-max="${e.max_c}">
          <div><b>${esc(e.nom)}</b><small>entre ${num(e.min_c)} et ${num(e.max_c)} °C${r.length ? ` · aujourd'hui : ${r.map(x => `<span class="${x.conforme ? '' : 'ko'}">${num(x.valeur)} °C à ${heure(x.cree_le)}${x.source === 'sonde' ? ' (sonde)' : ''}</span>`).join(', ')}` : ' · pas encore relevé aujourd\'hui'}</small>${infoSonde(e)}</div>
          <input name="t-${e.id}" inputmode="decimal" placeholder="°C" aria-label="Température ${esc(e.nom)}" autocomplete="off">
          ${prendre || BT || wifi(e) ? `<div class="outils-temp">${prendre ? `<button type="button" class="btn petit" data-prendre="${e.id}">Prendre ${num(e.sonde_derniere_valeur)} °C de la sonde</button>` : ''}${BT ? `<button type="button" class="btn petit" data-bt="${e.id}">Lire une sonde Bluetooth</button>` : ''}${wifi(e) ? `<button type="button" class="btn petit" data-wifi="${e.id}">Brancher une sonde Wi-Fi</button>` : ''}</div>` : ''}
          <label class="action-temp" hidden>Hors limites : qu'as-tu fait ?<textarea name="a-${e.id}" rows="2" maxlength="500" placeholder="Ex. : porte mal fermée, refermée ; produits contrôlés ; nouveau relevé dans 1 h"></textarea></label>
        </div>`;
      }).join('') : '<p class="vide">Aucun équipement : ajoute-les dans les réglages (⚙︎).</p>'}
      ${eq.length ? `<p class="small muted">Relevé par <b>${esc(moi.nom)}</b> · l'heure est notée automatiquement.${BT ? '' : ' Sondes Bluetooth : avec Chrome sur Android ou sur ordinateur (sur iPhone et iPad, l\'appli gratuite Bluefy).'}</p><div class="actions"><button class="btn primary grand">Enregistrer les relevés</button></div>` : ''}
    </form>`;
  const f = $('#form-temp');
  const remplir = (l, v, source) => { const i = l.querySelector('input'); i.value = num(v); i.dispatchEvent(new Event('input')); l.dataset.source = source; };
  $$('.ligne-temp', f).forEach(l => {
    const i = l.querySelector('input');
    i.addEventListener('input', e => {
      if (e.isTrusted) l.dataset.source = 'manuel';   // modifié à la main
      const v = lireNombre(i.value), hors = v != null && (v < Number(l.dataset.min) || v > Number(l.dataset.max));
      l.classList.toggle('hors', hors); l.querySelector('.action-temp').hidden = !hors;
    });
    l.querySelector('[data-wifi]')?.addEventListener('click', () => editerEquipement(D.equipements.find(e => e.id === l.dataset.id)));
    l.querySelector('[data-prendre]')?.addEventListener('click', () => remplir(l, D.equipements.find(e => e.id === l.dataset.id).sonde_derniere_valeur, 'manuel'));
    l.querySelector('[data-bt]')?.addEventListener('click', async ev => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = 'Connexion…';
      try { remplir(l, await lireBluetooth(), 'bluetooth'); toast('Mesure lue par Bluetooth'); }
      catch (e) { if (e?.name !== 'NotFoundError') toast(e?.message || 'Lecture Bluetooth impossible.', 'err'); }
      finally { b.disabled = false; b.textContent = 'Lire une sonde Bluetooth'; }
    });
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const lignes = [];
    for (const l of $$('.ligne-temp', f)) {
      const brut = l.querySelector('input').value.trim(); if (!brut) continue;
      const v = lireNombre(brut);
      if (v == null || v < -40 || v > 100) return toast('Température illisible : ' + brut, 'err');
      const ligne = { equipement_id: l.dataset.id, valeur: v, action: (l.querySelector('textarea').value || '').trim() };
      if (D.v2) ligne.source = l.dataset.source === 'bluetooth' ? 'bluetooth' : 'manuel';
      lignes.push(ligne);
    }
    if (!lignes.length) return toast('Aucune température saisie.', 'err');
    f.querySelector('button.primary').disabled = true;
    const { error } = await sb.from('hyg_releves').insert(lignes);
    if (error) { f.querySelector('button.primary').disabled = false; return toast(traduire(error.message), 'err'); }
    const hors = lignes.filter(x => { const q = D.equipements.find(e => e.id === x.equipement_id); return x.valeur < q.min_c || x.valeur > q.max_c; }).length;
    toast(`${lignes.length} relevé${lignes.length > 1 ? 's' : ''} enregistré${lignes.length > 1 ? 's' : ''}${hors ? ` · ${hors} hors limites : non-conformité ouverte` : ''}`, hors ? 'err' : '');
    await recharger();
  };
}

// ====================================================================== Nettoyage
function vueNettoyage(el) {
  const T = tachesActives();
  el.innerHTML = `<h2>Nettoyage</h2><p class="muted">Coche ce qui vient d'être fait : ton nom et l'heure sont notés.</p>` +
    Object.entries(FREQ).map(([f, nom]) => {
      const liste = T.filter(t => t.frequence === f); if (!liste.length) return '';
      return `<h3>${nom}</h3><div class="carte liste-net">${liste.map(t => {
        const fait = faitePour(t);
        return `<label class="check net ${fait ? 'fait' : ''}"><input type="checkbox" data-t="${t.id}" ${fait ? 'checked disabled' : ''}>
          <span><b>${esc(t.libelle)}</b><small>${esc(t.zone)}${fait ? ` · fait ${fait.jour === aujourdhui() ? 'aujourd\'hui' : 'le ' + dateFr(fait.jour)} à ${heure(fait.cree_le)} par ${esc(fait.par_nom || '—')}` : ''}</small></span></label>`;
      }).join('')}</div>`;
    }).join('') + (T.length ? '' : '<p class="vide">Aucune tâche : ajoute ton plan de nettoyage dans les réglages (⚙︎).</p>');
  brancherCoches(el);
}
function brancherCoches(el) {
  $$('[data-t]', el).forEach(c => c.addEventListener('change', async () => {
    if (!c.checked) return;
    c.disabled = true;
    const { error } = await sb.from('hyg_nettoyages').insert({ tache_id: c.dataset.t });
    if (error && !/duplicate|unique/i.test(error.message)) { c.checked = false; c.disabled = false; return toast(traduire(error.message), 'err'); }
    toast('Noté'); await recharger();
  }));
}

// ====================================================================== Réception des produits (traçabilité)
function vueReception(el) {
  el.innerHTML = `
    <h2>${D.v6 ? 'Un seul produit' : 'Réception des produits'}</h2>
    <form id="form-lot" class="carte">
      <h3>Produit reçu</h3>
      ${D.v5 ? '<div id="photos-lot"></div>' : ''}
      <div class="deux"><label>Produit<input name="produit" maxlength="120" required placeholder="Ex. : Saumon frais"></label>
        <label>Fournisseur<input name="fournisseur" maxlength="120" list="fournisseurs" placeholder="Ex. : Pomona"></label></div>
      <datalist id="fournisseurs">${[...new Set(D.lots.map(l => l.fournisseur).filter(Boolean))].map(f => `<option value="${esc(f)}">`).join('')}</datalist>
      <div class="trois"><label>N° de lot<input name="numero_lot" maxlength="60" autocapitalize="characters"></label>
        <label>DLC / DDM<input name="dlc" type="date"></label>
        ${D.v5 ? `<label>Type de produit<select name="famille"><option value="">Épicerie, boisson, autre</option>${Object.entries(FAMILLES).map(([k, v]) => `<option value="${k}">${v[0]} (${v[1]} max)</option>`).join('')}</select></label>` : ''}
        <label>Température à réception (°C)<input name="temperature" inputmode="decimal" placeholder="Produits frais"></label></div>
      <label class="check"><input type="checkbox" name="non_conforme"> Non conforme (emballage abîmé, température trop haute, DLC dépassée…)</label>
      <label>Remarque<textarea name="remarque" rows="2" maxlength="500" placeholder="Ex. : refusé, renvoyé au livreur"></textarea></label>
      <div class="actions"><button class="btn primary">Enregistrer la réception</button></div>
    </form>
    <div class="titre-ligne"><h3>Traçabilité</h3>${D.v5 ? '<button class="btn petit" data-aller="photos">Toutes les photos</button>' : ''}<input type="search" id="recherche-lot" placeholder="Chercher un produit, un lot, un fournisseur" value="${esc(rechercheLot)}"></div>
    <div class="liste" id="liste-lots"></div>`;
  const lister = () => { const q = rechercheLot.toLowerCase(), L = D.lots.filter(l => !q || `${l.produit} ${l.numero_lot} ${l.fournisseur}`.toLowerCase().includes(q)); $('#liste-lots').innerHTML = L.slice(0, 200).map(l => `
      <div class="element ${l.conforme ? '' : 'ko'}">${l.photos?.length ? `<button type="button" class="ph-mini ph-img" data-voirlot="${l.id}" aria-label="Voir la photo de ${esc(l.produit)}"><img data-chemin="${esc(l.photos[0])}" alt="" loading="lazy"></button>` : ''}<div class="ph-texte"><b>${esc(l.produit)}${l.numero_lot ? ' · lot ' + esc(l.numero_lot) : ''}</b>
        <small>reçu le ${dateHeure(l.recu_le)}${l.fournisseur ? ' · ' + esc(l.fournisseur) : ''} · DLC ${l.dlc ? dateFr(l.dlc) : '—'}${l.temperature != null ? ' · ' + num(l.temperature) + ' °C' : ''} · ${esc(l.par_nom || '')}${l.conforme ? '' : ' · NON CONFORME'}</small></div>
        <span class="et-deux"><button class="btn petit" data-etiq="${l.id}">Étiquette</button><button class="btn danger petit" data-rappel="${l.id}">Rappel de lot</button></span></div>`).join('') || '<p class="vide">Aucune réception enregistrée.</p>'; remplirPhotos($('#liste-lots')).catch(() => {}); };
  lister(); if (D.v5) zonePhotos($('#photos-lot'));
  const f = $('#form-lot');
  f.onsubmit = async e => {
    e.preventDefault();
    const t = f.temperature.value.trim(), temp = t ? lireNombre(t) : null;
    if (t && temp == null) return toast('Température illisible.', 'err');
    const ligne = { produit: f.produit.value.trim(), fournisseur: f.fournisseur.value.trim(), numero_lot: f.numero_lot.value.trim(),
      dlc: f.dlc.value || null, temperature: temp, conforme: !f.non_conforme.checked, remarque: f.remarque.value.trim(), ...(f.famille ? { famille: f.famille.value } : {}) };
    const ok = f.querySelector('button.primary'), ph = photosPrises();
    if (D.v5 && !ph.length) { const z = $('#photos-lot'); z.classList.add('manque'); z.scrollIntoView({ behavior: 'smooth', block: 'center' }); return toast('Prends d\'abord le produit et son étiquette en photo.', 'err'); }
    ok.disabled = true;
    if (D.v5) { try { ligne.photos = []; for (const [i, p] of ph.entries()) { ok.textContent = `Envoi de la photo ${i + 1} sur ${ph.length}…`; ligne.photos.push(await deposer(moi.etablissement, 'lots', p)); } } catch (x) { ok.disabled = false; ok.textContent = 'Enregistrer la réception'; return toast(x.message, 'err'); } }
    const { data: recu, error } = await sb.from('hyg_lots').insert(ligne).select('conforme,remarque').single();
    if (error) { ok.disabled = false; ok.textContent = 'Enregistrer la réception'; return toast(traduire(error.message), 'err'); }
    oublierPhotos();
    toast(recu.conforme ? 'Réception enregistrée' : `Non conforme${recu.remarque ? ' : ' + recu.remarque : ''}. Refuse le produit ou note ce que tu fais.`, recu.conforme ? '' : 'err');
    await recharger();
  };
  const r = $('#recherche-lot');
  r.oninput = () => { rechercheLot = r.value; clearTimeout(r._t); r._t = setTimeout(lister, 200); };
  $('#liste-lots').onclick = e => { const b = e.target.closest('button'), l = b && D.lots.find(x => x.id === (b.dataset.etiq || b.dataset.rappel || b.dataset.voirlot)); if (!l) return; if (b.dataset.etiq) actionsLot.etiquette(l); else if (b.dataset.rappel) rappel(l); else voirLot(l, actionsLot); };
}

const actionsLot = { rappel: l => rappel(l), etiquette: l => { if (!D.lots.some(x => x.id === l.id)) D.lots.push(l); preparerDepuisLot(l); allerA('etiquettes'); } };
function rappel(l) {
  const etiq = D.etiquettes.filter(e => e.lot_id === l.id);
  const m = modale(`<h2>Rappel du lot ${esc(l.numero_lot || '(sans n°)')}</h2>
    <p><b>${esc(l.produit)}</b>${l.fournisseur ? ' · ' + esc(l.fournisseur) : ''} · reçu le ${dateFr(l.recu_le)}</p>
    <p>Préparations étiquetées avec ce lot : ${etiq.length ? esc(etiq.map(e => e.produit + ' (' + dateFr(e.prepare_le) + ')').join(', ')) : 'aucune'}</p>
    <div class="alerte-douce"><b>À faire tout de suite</b><ol>
      <li>Retirer le produit et les préparations qui le contiennent, les isoler avec une étiquette « RAPPEL – NE PAS UTILISER ».</li>
      <li>Prévenir le fournisseur et garder les preuves (étiquettes, factures, bons de livraison).</li>
      <li>En cas de risque pour des clients : prévenir la DDPP (direction départementale de la protection des populations).</li></ol></div>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn" id="etiq-rappel">Étiquette « Ne pas utiliser »</button><button class="btn primary" id="ouvrir-nc">Ouvrir une non-conformité</button></div>`);
  m.querySelector('#etiq-rappel').onclick = () => imprimerEtiquette({ genre: 'rappel', produit: l.produit, lot: l.numero_lot });
  m.querySelector('#ouvrir-nc').onclick = async () => {
    const { error } = await sb.from('hyg_non_conformites').insert({ constat: `Rappel du lot ${l.numero_lot || '(sans n°)'} : ${l.produit}${l.fournisseur ? ' (' + l.fournisseur + ')' : ''}`, origine: 'rappel' });
    if (error) return toast(traduire(error.message), 'err');
    m.fermer(); toast('Non-conformité ouverte'); await recharger();
  };
}

// ====================================================================== Cuisson : refroidissement, remise en température, huiles
const enCours = () => D.refroid.filter(r => !r.fin_le);
function vueCuisson(el) {
  if (!D.v3) { el.innerHTML = '<h2>Cuisson</h2><p class="muted">À installer : exécuter supabase/hygiene_v3.sql dans Supabase.</p>'; return; }
  const derniersChangements = {};
  D.huiles.forEach(h => { if (h.type === 'changement' && !derniersChangements[h.friteuse]) derniersChangements[h.friteuse] = h.cree_le; });
  const friteuses = [...new Set(D.huiles.map(h => h.friteuse))];
  el.innerHTML = `
    <h2>Cuisson</h2>
    <div class="carte"><h3>Refroidissement rapide</h3>
      <p class="small muted">Un plat cuit à l'avance doit passer de 63 °C à 10 °C à cœur en moins de 2 heures (cellule de refroidissement). Note le début, puis la fin.</p>
      ${enCours().map(r => `<form class="ligne-refroid" data-id="${r.id}"><div><b>${esc(r.produit)}</b><small>commencé à ${heure(r.debut_le)} à ${num(r.temp_debut)} °C par ${esc(r.par_nom || '')} · à finir avant ${heure(new Date(new Date(r.debut_le).getTime() + 2 * 3600e3))}</small></div>
        <input name="t" inputmode="decimal" placeholder="°C à cœur" required><button class="btn primary petit">Terminer</button>
        <label class="action-temp" hidden>Trop chaud ou trop long : qu'as-tu fait ?<textarea name="a" rows="2" maxlength="500" placeholder="Ex. : produit jeté ; ou remis en cellule et consommé le jour même"></textarea></label></form>`).join('')}
      <form id="form-refroid" class="deux-un"><label>Plat<input name="produit" maxlength="120" required placeholder="Ex. : Bœuf bourguignon"></label>
        <label>Température à cœur au départ (°C)<input name="t" inputmode="decimal" required placeholder="Ex. : 75"></label>
        <button class="btn primary">Commencer</button></form></div>
    <div class="carte"><h3>Remise en température</h3>
      <p class="small muted">Un plat réchauffé doit atteindre 63 °C à cœur en moins d'1 heure.</p>
      <form id="form-remise"><div class="trois"><label>Plat<input name="produit" maxlength="120" required></label>
        <label>Température atteinte (°C)<input name="t" inputmode="decimal" required></label>
        <label>En combien de minutes<input name="d" type="number" min="0" max="600" required></label></div>
        <label class="action-temp" hidden>Pas assez chaud ou trop long : qu'as-tu fait ?<textarea name="a" rows="2" maxlength="500"></textarea></label>
        <div class="actions"><button class="btn primary">Enregistrer</button></div></form></div>
    <div class="carte"><h3>Huiles de friture</h3>
      <p class="small muted">Contrôle au testeur : au-delà de 25 % de composés polaires, l'huile doit être changée.
        ${friteuses.map(f => derniersChangements[f] ? ` ${esc(f)} : huile changée ${ilYa(derniersChangements[f])}.` : '').join('')}</p>
      <form id="form-huile"><div class="trois"><label>Friteuse<input name="f" maxlength="60" value="${esc(friteuses[0] || 'Friteuse')}" list="friteuses" required></label>
        <label>Composés polaires (%)<input name="p" inputmode="decimal" placeholder="Vide si changement"></label>
        <label>Quoi<select name="type"><option value="controle">Contrôle</option><option value="changement">Huile changée</option></select></label></div>
        <datalist id="friteuses">${friteuses.map(f => `<option value="${esc(f)}">`).join('')}</datalist>
        <label class="action-temp" hidden>Plus de 25 % : qu'as-tu fait ?<textarea name="a" rows="2" maxlength="500" placeholder="Ex. : huile changée"></textarea></label>
        <div class="actions"><button class="btn primary">Enregistrer</button></div></form></div>
    <h3>Derniers enregistrements</h3>
    <div class="liste">${[...D.refroid.filter(r => r.fin_le).map(r => ({ d: r.fin_le, ko: !r.conforme, t: `Refroidissement · ${r.produit}`, s: `${num(r.temp_debut)} → ${num(r.temp_fin)} °C en ${Math.round((new Date(r.fin_le) - new Date(r.debut_le)) / 60000)} min · ${r.fin_par_nom || r.par_nom || ''}` })),
      ...D.remises.map(r => ({ d: r.cree_le, ko: !r.conforme, t: `Remise en température · ${r.produit}`, s: `${num(r.temp_atteinte)} °C en ${r.duree_min} min · ${r.par_nom || ''}` })),
      ...D.huiles.map(h => ({ d: h.cree_le, ko: !h.conforme, t: `Huile · ${h.friteuse}`, s: `${h.type === 'changement' ? 'changée' : num(h.polaires_pct) + ' % de composés polaires'} · ${h.par_nom || ''}` }))]
      .sort((a, b) => new Date(b.d) - new Date(a.d)).slice(0, 40)
      .map(x => `<div class="element ${x.ko ? 'ko' : ''}"><div><b>${esc(x.t)}</b><small>${dateHeure(x.d)} · ${esc(x.s)}</small></div></div>`).join('') || '<p class="vide">Rien pour l\'instant.</p>'}</div>`;
  const montrerAction = (f, hors) => { f.querySelector('.action-temp').hidden = !hors; };
  $$('.ligne-refroid', el).forEach(f => {
    f.t.addEventListener('input', () => { const v = lireNombre(f.t.value); montrerAction(f, v != null && v > 10); });
    f.onsubmit = async e => {
      e.preventDefault();
      const v = lireNombre(f.t.value); if (v == null) return toast('Température illisible.', 'err');
      try {
        const r = await rpc('hyg_refroidissement_terminer', { p_id: f.dataset.id, p_temp: v, p_action: f.a.value.trim() });
        toast(r.conforme ? `Refroidissement conforme (${r.minutes} min)` : 'Refroidissement non conforme : non-conformité ouverte', r.conforme ? '' : 'err');
        await recharger();
      } catch (x) { toast(x.message, 'err'); }
    };
  });
  $('#form-refroid').onsubmit = async e => {
    e.preventDefault(); const f = e.target, v = lireNombre(f.t.value);
    if (v == null) return toast('Température illisible.', 'err');
    const { error } = await sb.from('hyg_refroidissements').insert({ produit: f.produit.value.trim(), temp_debut: v });
    if (error) return toast(traduire(error.message), 'err');
    toast('Refroidissement commencé : note la fin avant 2 heures'); await recharger();
  };
  const fr = $('#form-remise');
  const majRemise = () => { const t = lireNombre(fr.t.value), d = Number(fr.d.value); montrerAction(fr, (t != null && t < 63) || d > 60); };
  fr.t.addEventListener('input', majRemise); fr.d.addEventListener('input', majRemise);
  fr.onsubmit = async e => {
    e.preventDefault(); const t = lireNombre(fr.t.value);
    if (t == null) return toast('Température illisible.', 'err');
    const { error } = await sb.from('hyg_remises').insert({ produit: fr.produit.value.trim(), temp_atteinte: t, duree_min: Number(fr.d.value), action: fr.a.value.trim() });
    if (error) return toast(traduire(error.message), 'err');
    toast(t >= 63 && Number(fr.d.value) <= 60 ? 'Enregistré' : 'Non conforme : non-conformité ouverte', t >= 63 && Number(fr.d.value) <= 60 ? '' : 'err'); await recharger();
  };
  const fh = $('#form-huile');
  const majHuile = () => { const p = lireNombre(fh.p.value); montrerAction(fh, fh.type.value === 'controle' && p != null && p > 25); };
  fh.p.addEventListener('input', majHuile); fh.type.addEventListener('change', majHuile);
  fh.onsubmit = async e => {
    e.preventDefault(); const p = lireNombre(fh.p.value);
    if (fh.type.value === 'controle' && p == null) return toast('Indique le pourcentage lu sur le testeur.', 'err');
    const { error } = await sb.from('hyg_huiles').insert({ friteuse: fh.f.value.trim(), type: fh.type.value, polaires_pct: fh.type.value === 'controle' ? p : null, action: fh.a.value.trim() });
    if (error) return toast(traduire(error.message), 'err');
    toast(fh.type.value === 'controle' && p > 25 ? 'Huile trop dégradée : non-conformité ouverte' : 'Enregistré', fh.type.value === 'controle' && p > 25 ? 'err' : ''); await recharger();
  };
}

// ====================================================================== Suspicion d'intoxication alimentaire (TIAC)
function vueIntoxication(el) {
  el.innerHTML = `
    <h2>Des clients malades après un repas</h2>
    <p class="muted">Quand au moins deux personnes ont les mêmes symptômes (surtout digestifs) après avoir mangé la même chose, c'est une suspicion de toxi-infection alimentaire collective (TIAC). Sa déclaration est obligatoire.</p>
    <div class="carte urgence"><h3>Tout de suite</h3><ol>
      <li><b>Urgence médicale :</b> appeler le 15 (SAMU) ou le 112.</li>
      <li><b>Ne rien jeter :</b> garder les restes des plats servis, les produits entamés, leurs emballages et étiquettes, au froid, isolés et marqués « NE PAS UTILISER ».</li>
      <li><b>Déclarer :</b> prévenir l'Agence régionale de santé (ARS) ou la direction départementale de la protection des populations. ${[['DDPP', D.pms?.contenu?.ddpp || CONTACTS.ddpp, CONTACTS.ddpp_mail], ['Alerte ARS, 24 h/24 (ligne des professionnels de santé)', D.pms?.contenu?.ars || CONTACTS.ars]].map(([n, t, m]) => t ? `${n} : <a href="tel:${t.replace(/[^\d+]/g, '')}">${esc(t)}</a>${m ? `, <a href="mailto:${m}">${m}</a>` : ''}.` : `<b>${n} : numéro pas encore noté.</b> Il est sur le site de ta préfecture ou de l'ARS de ta région ; garde-le dans Contrôle › Plan sanitaire.`).join(' ')}</li>
      <li><b>Noter :</b> la date et l'heure du repas, le menu servi, le nombre de clients, ce que les clients ont mangé, les symptômes rapportés.</li>
      <li><b>Garder les preuves :</b> registre de températures, réceptions et lots, nettoyage (onglet Registre, à imprimer pour les enquêteurs).</li>
      <li><b>Prévenir</b> ton assurance et, si besoin, les fournisseurs des produits suspects.</li></ol>
      <p class="small muted">Numéros vérifiés le 24/12/2026, modifiables dans le plan sanitaire.</p></div>
    <form id="form-tiac" class="carte"><h3>Ouvrir le dossier</h3>
      <label>Ce qui s'est passé<textarea name="c" rows="4" maxlength="1000" required placeholder="Ex. : 3 clients du dîner du 12/03 (table 7) malades dans la nuit ; plat commun : tartare de saumon"></textarea></label>
      <label>Déjà fait<textarea name="a" rows="3" maxlength="1000" placeholder="Ex. : restes gardés en chambre froide, DDPP prévenue à 9 h"></textarea></label>
      <div class="actions"><button class="btn primary">Enregistrer comme non-conformité</button></div></form>`;
  $('#form-tiac').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const { error } = await sb.from('hyg_non_conformites').insert({ constat: 'Suspicion d\'intoxication : ' + f.c.value.trim(), action_corrective: f.a.value.trim(), statut: 'ouverte', origine: D.v3 ? 'intoxication' : 'manuel' });
    if (error) return toast(traduire(error.message), 'err');
    toast('Dossier ouvert dans les non-conformités'); await recharger(); allerA('nc');
  };
}

// ====================================================================== Non-conformités
function vueNC(el) {
  const N = D.nc.filter(n => filtreNC === 'toutes' || n.statut === filtreNC);
  el.innerHTML = `
    <div class="titre-ligne"><h2>Écarts${memo('ecart')}</h2><button class="btn primary" id="nouvelle-nc">＋ Nouvelle</button></div>
    <p class="muted">Tout écart (température, produit abîmé, nuisible, panne…) et ce qu'on a fait pour le corriger.</p>
    <div class="puces">${[['ouverte', 'À traiter'], ['traitee', 'Traitées'], ['toutes', 'Toutes']].map(([k, l]) => `<button class="puce ${filtreNC === k ? 'actif' : ''}" data-filtre="${k}">${l}</button>`).join('')}</div>
    <div class="liste">${N.map(n => `<div class="element ${n.statut === 'ouverte' ? 'ko' : ''}"><div><b>${esc(n.constat)}</b>
      <small>${dateHeure(n.cree_le)} · ${esc(n.par_nom || '')}${n.action_corrective ? ' · action : ' + esc(n.action_corrective) : ''}${n.statut === 'traitee' && n.traitee_le ? ` · traitée le ${dateFr(n.traitee_le)} par ${esc(n.traitee_par_nom || '')}` : ''}</small></div>
      ${n.statut === 'ouverte' ? `<button class="btn primary petit" data-traiter="${n.id}">Traiter</button>` : '<span class="etat-ok">Traitée</span>'}</div>`).join('') || '<p class="vide">Rien ici.</p>'}</div>`;
  $$('[data-filtre]', el).forEach(b => b.onclick = () => { filtreNC = b.dataset.filtre; allerA('nc'); });
  $('#nouvelle-nc').onclick = nouvelleNC;
  brancherTraiter(el);
}
function nouvelleNC() {
    const m = modale(`<form><h2>Signaler un problème</h2>
      <label>Ce qui ne va pas<textarea name="constat" rows="3" maxlength="1000" required placeholder="Ex. : trace de souris sous l'évier"></textarea></label>
      <label>Ce qu'on a fait (si déjà fait)<textarea name="action" rows="3" maxlength="1000"></textarea></label>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
    const f = m.querySelector('form');
    f.onsubmit = async e => {
      e.preventDefault();
      const a = f.action.value.trim();
      const { error } = await sb.from('hyg_non_conformites').insert({ constat: f.constat.value.trim(), action_corrective: a, statut: a ? 'traitee' : 'ouverte' });
      if (error) return toast(traduire(error.message), 'err');
      m.fermer(); toast('Enregistré'); await recharger();
    };
}
function brancherTraiter(el) {
  $$('[data-traiter]', el).forEach(b => b.onclick = () => {
    const n = D.nc.find(x => x.id === b.dataset.traiter);
    const m = modale(`<form><h2>Traiter</h2><p>${esc(n.constat)}</p>
      <label>Action corrective<textarea name="action" rows="4" maxlength="1000" required placeholder="Ex. : joint de porte changé, produits contrôlés à cœur, relevé à 3 °C une heure après">${esc(n.action_corrective || '')}</textarea></label>
      <p class="small muted">Une fois traitée, la non-conformité reste au registre et ne se rouvre pas.</p>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Marquer comme traitée</button></div></form>`);
    const f = m.querySelector('form');
    f.onsubmit = async e => {
      e.preventDefault();
      const { error } = await sb.from('hyg_non_conformites').update({ action_corrective: f.action.value.trim(), statut: 'traitee' }).eq('id', n.id);
      if (error) return toast(traduire(error.message), 'err');
      m.fermer(); toast('Traitée'); await recharger();
    };
  });
}

// ====================================================================== Registre (contrôle sanitaire)
// Dossier de contrôle sanitaire en PDF (hygiene/registre-pdf.js) : période au choix, page de garde, sections, numéros de page, empreinte
function dossierPdf(depuis) {
  const m = modale(`<h2>📄 Dossier de contrôle sanitaire</h2>
    <p class="muted">Tout le registre d'une période, en PDF, prêt à remettre aux services vétérinaires (DDPP) ou à garder.</p>
    <form id="f-pdf"><div class="ligne2"><label>Du<input type="date" name="du" value="${depuis}" max="${aujourdhui()}" required></label>
      <label>Au<input type="date" name="au" value="${aujourdhui()}" max="${aujourdhui()}" required></label></div>
      <p class="erreur" id="err-pdf" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Créer le PDF</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, err = m.querySelector('#err-pdf'), bt = f.querySelector('.primary');
    if (f.du.value > f.au.value) { err.textContent = 'La date de début doit être avant la date de fin.'; return; }
    err.textContent = ''; bt.disabled = true; bt.textContent = '⏳ Création…';
    try {
      const { creerDossierControle } = await import('./registre-pdf.js');
      let infos = {};
      try {
        const i = await rpc('caisse_infos_legales');
        if (i) infos = { nom: i.enseigne || i.raison_sociale, adresse: i.adresse, siret: i.siret, telephone: i.telephone };
      } catch { /* base sans informations légales : nom affiché dans l'appli */ }
      const r = await creerDossierControle({ sb, du: f.du.value, au: f.au.value, etab: $('#etab').textContent, infos, auteur: moi?.nom || '' });
      const fichier = new File([r.blob], r.nom, { type: 'application/pdf' });
      const url = URL.createObjectURL(r.blob);
      m.innerHTML = `<h2>✓ Dossier prêt</h2><p>${r.pages} page${r.pages > 1 ? 's' : ''} · du ${dateFr(f.du.value)} au ${dateFr(f.au.value)}</p>
        <p class="small muted">Empreinte des données : <code style="word-break:break-all">${r.empreinte}</code></p>
        <div class="actions"><a class="btn" href="${url}" target="_blank" rel="noopener">Ouvrir</a><a class="btn" href="${url}" download="${esc(r.nom)}">Télécharger</a>
        ${navigator.canShare?.({ files: [fichier] }) ? '<button class="btn primary" data-partager>Partager / envoyer</button>' : ''}<button class="btn" data-fermer>Fermer</button></div>`;
      m.querySelector('[data-partager]')?.addEventListener('click', () => navigator.share({ files: [fichier], title: r.nom }).catch(() => {}));
    } catch (ex) { err.textContent = 'Le PDF n\'a pas pu être créé : ' + (ex.message || ex); bt.disabled = false; bt.textContent = 'Créer le PDF'; }
  };
}
function vueRegistre(el) {
  const depuis = ajoutJours(aujourdhui(), -periodeRegistre);
  const R = D.releves.filter(r => jourParis(r.cree_le) >= depuis);
  const N = D.nettoyages.filter(n => n.jour >= depuis);
  const L = D.lots.filter(l => jourParis(l.recu_le) >= depuis);
  const E = D.etiquettes.filter(e => jourParis(e.prepare_le) >= depuis);
  const C = D.nc.filter(n => jourParis(n.cree_le) >= depuis);
  const ligne = cells => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  el.innerHTML = `
    <div class="titre-ligne pas-imprime"><h2>Registre</h2><div class="actions"><button class="btn primary" id="dossier-pdf">📄 Dossier PDF</button><button class="btn" id="imprimer-registre">Imprimer</button></div></div>
    <p class="muted pas-imprime">Mode contrôle sanitaire : tout le registre en lecture seule, prêt à montrer ou à imprimer.</p>
    <div class="puces pas-imprime">${[[7, '7 jours'], [30, '30 jours'], [90, '90 jours']].map(([k, l]) => `<button class="puce ${periodeRegistre === k ? 'actif' : ''}" data-periode="${k}">${l}</button>`).join('')}</div>
    <div id="registre">
      <h2 class="titre-registre">${esc($('#etab').textContent)} · registre d'hygiène du ${dateFr(depuis)} au ${dateFr(aujourdhui())}</h2>
      <h3>Températures (${R.length})</h3>
      <div class="tableau"><table><thead><tr><th>Date</th><th>Équipement</th><th>Relevé</th><th>Limites</th><th>Conforme</th><th>Action</th><th>Par</th></tr></thead><tbody>
        ${R.map(r => ligne([dateHeure(r.cree_le), esc(r.equipement_nom), num(r.valeur) + ' °C', `${num(r.min_c)} / ${num(r.max_c)} °C`, r.conforme ? 'oui' : '<b class="ko">non</b>', esc(r.action), esc((r.par_nom || '') + (r.source === 'bluetooth' ? ' (Bluetooth)' : ''))])).join('') || '<tr><td colspan="7">—</td></tr>'}</tbody></table></div>
      <h3>Nettoyage (${N.length})</h3>
      <div class="tableau"><table><thead><tr><th>Date</th><th>Tâche</th><th>Par</th></tr></thead><tbody>
        ${N.map(n => ligne([dateHeure(n.cree_le), esc(n.tache_libelle), esc(n.par_nom || '')])).join('') || '<tr><td colspan="3">—</td></tr>'}</tbody></table></div>
      <h3>Réceptions et lots (${L.length})</h3>
      <div class="tableau"><table><thead><tr><th>Reçu le</th><th>Produit</th><th>Fournisseur</th><th>Lot</th><th>DLC</th><th>T°</th><th>Conforme</th><th>Par</th></tr></thead><tbody>
        ${L.map(l => ligne([dateHeure(l.recu_le), esc(l.produit), esc(l.fournisseur), esc(l.numero_lot), l.dlc ? dateFr(l.dlc) : '—', l.temperature != null ? num(l.temperature) + ' °C' : '—', l.conforme ? 'oui' : '<b class="ko">non</b>', esc(l.par_nom || '')])).join('') || '<tr><td colspan="8">—</td></tr>'}</tbody></table></div>
      <h3>Étiquettes de date limite (${E.length})</h3>
      <div class="tableau"><table><thead><tr><th>Le</th><th>Type</th><th>Produit</th><th>Jusqu'au</th><th>Lot</th><th>Devenu</th><th>Par</th></tr></thead><tbody>
        ${E.map(e => { const l = e.lot_id && D.lots.find(x => x.id === e.lot_id); return ligne([dateHeure(e.prepare_le), (GENRES[e.genre] || GENRES.preparation).nom, esc(e.produit), dateFr(e.dlc), l ? esc(l.produit + (l.numero_lot ? ' · ' + l.numero_lot : '')) : '—', { jete: 'jeté', utilise: 'utilisé' }[D.sorties.get(e.id)] || '—', esc(e.par_nom || '')]); }).join('') || '<tr><td colspan="7">—</td></tr>'}</tbody></table></div>
      ${D.v3 ? (() => {
        const RF = D.refroid.filter(r => jourParis(r.debut_le) >= depuis), RM = D.remises.filter(r => jourParis(r.cree_le) >= depuis), HU = D.huiles.filter(h => jourParis(h.cree_le) >= depuis);
        return `<h3>Refroidissement rapide (${RF.length})</h3>
      <div class="tableau"><table><thead><tr><th>Début</th><th>Plat</th><th>Départ</th><th>Fin</th><th>Arrivée</th><th>Durée</th><th>Conforme</th><th>Action</th><th>Par</th></tr></thead><tbody>
        ${RF.map(r => ligne([dateHeure(r.debut_le), esc(r.produit), num(r.temp_debut) + ' °C', r.fin_le ? heure(r.fin_le) : '<b class="ko">en cours</b>', r.temp_fin != null ? num(r.temp_fin) + ' °C' : '—', r.fin_le ? Math.round((new Date(r.fin_le) - new Date(r.debut_le)) / 60000) + ' min' : '—', r.conforme == null ? '—' : r.conforme ? 'oui' : '<b class="ko">non</b>', esc(r.action), esc(r.fin_par_nom || r.par_nom || '')])).join('') || '<tr><td colspan="9">—</td></tr>'}</tbody></table></div>
      <h3>Remise en température (${RM.length})</h3>
      <div class="tableau"><table><thead><tr><th>Date</th><th>Plat</th><th>Température</th><th>Durée</th><th>Conforme</th><th>Action</th><th>Par</th></tr></thead><tbody>
        ${RM.map(r => ligne([dateHeure(r.cree_le), esc(r.produit), num(r.temp_atteinte) + ' °C', r.duree_min + ' min', r.conforme ? 'oui' : '<b class="ko">non</b>', esc(r.action), esc(r.par_nom || '')])).join('') || '<tr><td colspan="7">—</td></tr>'}</tbody></table></div>
      <h3>Huiles de friture (${HU.length})</h3>
      <div class="tableau"><table><thead><tr><th>Date</th><th>Friteuse</th><th>Opération</th><th>Composés polaires</th><th>Conforme</th><th>Action</th><th>Par</th></tr></thead><tbody>
        ${HU.map(h => ligne([dateHeure(h.cree_le), esc(h.friteuse), h.type === 'changement' ? 'huile changée' : 'contrôle', h.polaires_pct != null ? num(h.polaires_pct) + ' %' : '—', h.conforme ? 'oui' : '<b class="ko">non</b>', esc(h.action), esc(h.par_nom || '')])).join('') || '<tr><td colspan="7">—</td></tr>'}</tbody></table></div>`;
      })() : ''}
      ${D.v5 ? (() => { const NU = D.nuisibles.filter(x => x.fait_le >= depuis); return `<h3>Nuisibles (${NU.length})</h3><div class="tableau"><table><thead><tr><th>Date</th><th>Quoi</th><th>Prestataire</th><th>Constat</th><th>Action</th><th>Par</th></tr></thead><tbody>${NU.map(x => ligne([dateFr(x.fait_le), { passage: 'passage', controle: 'contrôle', traces: '<b class="ko">traces</b>' }[x.type], esc(x.prestataire), esc([x.especes, x.constat].filter(Boolean).join(' · ')), esc(x.action), esc(x.par_nom || '')])).join('') || '<tr><td colspan="6">—</td></tr>'}</tbody></table></div>`; })() : ''}
      <h3>Non-conformités et actions correctives (${C.length})</h3>
      <div class="tableau"><table><thead><tr><th>Date</th><th>Constat</th><th>Action corrective</th><th>État</th><th>Par</th></tr></thead><tbody>
        ${C.map(n => ligne([dateHeure(n.cree_le), esc(n.constat), esc(n.action_corrective || ''), n.statut === 'traitee' ? `traitée le ${dateFr(n.traitee_le)}` : '<b class="ko">en cours</b>', esc(n.par_nom || '')])).join('') || '<tr><td colspan="5">—</td></tr>'}</tbody></table></div>
      <p class="small muted">Ce registre va avec ton <a href="#pms" data-aller="pms">plan de maîtrise sanitaire</a>, à faire relire par un professionnel de l'hygiène.</p>
    </div>`;
  $$('[data-periode]', el).forEach(b => b.onclick = () => { periodeRegistre = Number(b.dataset.periode); allerA('registre'); });
  $('#dossier-pdf').onclick = () => dossierPdf(depuis);
  $('#imprimer-registre').onclick = () => { $('#print').innerHTML = `<div class="registre-papier">${$('#registre').innerHTML}</div>`; setTimeout(() => window.print(), 50); };
}

// ====================================================================== Réglages (frigos et plan de nettoyage)
function vueReglages(el) {
  if (!moi.regler) {
    el.innerHTML = `<h2>Réglages</h2><p class="muted">Les frigos et le plan de nettoyage sont réglés par le gérant ou un responsable.</p>
      <p>Connecté : <b>${esc(moi.nom)}</b></p><button class="btn ghost" id="deconnexion">Me déconnecter</button>`;
    $('#deconnexion').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    return;
  }
  el.innerHTML = `
    <h2>Réglages</h2>
    <div class="carte"><div class="titre-ligne"><h3>Frigos, chambre froide, congélateurs</h3><button class="btn petit" id="ajout-eq">＋ Ajouter</button></div>
      <p class="small muted">Limites habituelles : selon ce que tu y ranges : préparations maison +3 °C au plus ; poisson frais et viande hachée +2 °C au plus ; viande, volaille, crème +4 °C au plus ; congelés −18 °C ou moins. Pour un frigo mélangé, prends la limite la plus basse. Un équipement retiré reste dans le registre.</p>
      <div class="liste">${D.equipements.map(e => `<div class="element ${e.actif ? '' : 'passe'}"><div><b>${esc(e.nom)}</b><small>entre ${num(e.min_c)} et ${num(e.max_c)} °C${aSonde(e) ? ' · sonde Wi-Fi' + (e.sonde_derniere_le ? ' (' + num(e.sonde_derniere_valeur) + ' °C ' + ilYa(e.sonde_derniere_le) + ')' : ' pas encore branchée : relevé à la main') : ''}${e.actif ? '' : ' · retiré'}</small></div>
        <button class="btn petit" data-eq="${e.id}">Modifier</button></div>`).join('')}</div></div>
    <div class="carte"><div class="titre-ligne"><h3>Plan de nettoyage</h3><button class="btn petit" id="ajout-tache">＋ Ajouter</button></div>
      <div class="liste">${D.taches.map(t => `<div class="element ${t.actif ? '' : 'passe'}"><div><b>${esc(t.libelle)}</b><small>${esc(t.zone)} · ${FREQ[t.frequence]}${t.actif ? '' : ' · retirée'}</small></div>
        <button class="btn petit" data-tache="${t.id}">Modifier</button></div>`).join('')}</div></div>
    <p class="small muted">Qui a accès à Hygiène : ${CONFIG.suite ? 'Réglages' : 'Espace gérant de la caisse'} › Accès de l'équipe (case « Hygiène »). Par défaut, toute l'équipe.</p>
    <p>Connecté : <b>${esc(moi.nom)}</b></p>
    <button class="btn ghost" id="deconnexion">Me déconnecter</button>`;
  $('#deconnexion').onclick = async () => { await sb.auth.signOut(); location.reload(); };
  $('#ajout-eq').onclick = () => editerEquipement(null);
  $$('[data-eq]', el).forEach(b => b.onclick = () => editerEquipement(D.equipements.find(e => e.id === b.dataset.eq)));
  $('#ajout-tache').onclick = () => editerTache(null);
  $$('[data-tache]', el).forEach(b => b.onclick = () => editerTache(D.taches.find(t => t.id === b.dataset.tache)));
}
function editerEquipement(e) {
  const m = modale(`<form><h2>${e ? 'Modifier' : 'Nouvel équipement'}</h2>
    <label>Nom<input name="nom" maxlength="80" required value="${esc(e?.nom || '')}" placeholder="Ex. : Frigo à desserts"></label>
    <p class="et-l">Qu'y ranges-tu ?</p><div class="puces">${[['Poisson, viande hachée', 0, 2], ['Préparations maison, mélange', 0, 3], ['Viande, crème', 0, 4], ['Boissons, légumes', 0, 8], ['Congélateur', -25, -18]].map(([n, a, b]) => `<button type="button" class="puce" data-lim="${a}|${b}">${n}</button>`).join('')}</div>
    <p class="small muted">Ce sont les limites d'alerte, pas la température mesurée.</p>
    <div class="deux"><label>Minimum (°C)<input name="min" inputmode="decimal" required value="${e ? num(e.min_c) : '0'}"></label>
      <label>Maximum (°C)<input name="max" inputmode="decimal" required value="${e ? num(e.max_c) : '4'}"></label></div>
    ${e ? `<label class="check"><input type="checkbox" name="actif" ${e.actif ? 'checked' : ''}> En service (décocher pour le retirer)</label>` : ''}
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>
    ${e && D.v2 ? `<div class="bloc-sonde"><h3>Sonde connectée</h3><div id="zone-sonde"></div></div>` : ''}`);
  const f = m.querySelector('form');
  m.querySelectorAll('[data-lim]').forEach(b => b.onclick = () => { [f.min.value, f.max.value] = b.dataset.lim.split('|'); m.querySelectorAll('[data-lim]').forEach(x => x.classList.toggle('actif', x === b)); });
  if (e && D.v2) afficherSonde(m.querySelector('#zone-sonde'), e);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const min = lireNombre(f.min.value), max = lireNombre(f.max.value);
    if (min == null || max == null || min >= max) return toast('Le minimum doit être plus petit que le maximum.', 'err');
    const v = { nom: f.nom.value.trim(), min_c: min, max_c: max };
    const { error } = e ? await sb.from('hyg_equipements').update({ ...v, actif: f.actif.checked }).eq('id', e.id)
      : await sb.from('hyg_equipements').insert({ ...v, ordre: D.equipements.length + 1 });
    if (error) return toast(traduire(error.message), 'err');
    m.fermer(); toast('Enregistré'); await recharger();
  };
}
function editerTache(t) {
  const m = modale(`<form><h2>${t ? 'Modifier' : 'Nouvelle tâche'}</h2>
    <label>Quoi<input name="libelle" maxlength="120" required value="${esc(t?.libelle || '')}" placeholder="Ex. : Machine à glaçons"></label>
    <div class="deux"><label>Où<input name="zone" maxlength="60" value="${esc(t?.zone || 'Cuisine')}" list="zones"></label>
      <label>Quand<select name="frequence">${Object.entries(FREQ).map(([k, l]) => `<option value="${k}" ${(t?.frequence || 'quotidienne') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <datalist id="zones"><option value="Cuisine"><option value="Bar"><option value="Salle"><option value="Plonge"><option value="Réserve"></datalist>
    ${t ? `<label class="check"><input type="checkbox" name="actif" ${t.actif ? 'checked' : ''}> Dans le plan (décocher pour la retirer)</label>` : ''}
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  const f = m.querySelector('form');
  f.onsubmit = async ev => {
    ev.preventDefault();
    const v = { libelle: f.libelle.value.trim(), zone: f.zone.value.trim() || 'Cuisine', frequence: f.frequence.value };
    const { error } = t ? await sb.from('hyg_taches').update({ ...v, actif: f.actif.checked }).eq('id', t.id)
      : await sb.from('hyg_taches').insert({ ...v, ordre: D.taches.length + 1 });
    if (error) return toast(traduire(error.message), 'err');
    m.fermer(); toast('Enregistré'); await recharger();
  };
}

// ====================================================================== Démarrage
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (moi && v && v !== vue) allerA(v); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
demarrer().catch(e => { ecran('#ecran-login'); $('#login-erreur').textContent = e.message; });

// ---------------------------------------------------------------------- Réglage d'une sonde Wi-Fi (responsables)
async function afficherSonde(zone, e) {
  let cle = null;
  try { cle = (await rpc('hyg_sonde_cle', { p_equipement: e.id, p_action: 'voir' }))?.cle; } catch (x) { zone.innerHTML = `<p class="erreur">${esc(x.message)}</p>`; return; }
  const bt = `<p class="small muted"><b>Sonde Bluetooth</b> : rien à régler ici. Au moment du relevé, touche « Lire une sonde Bluetooth » sous le frigo
    (Chrome sur Android ou ordinateur ; sur iPhone et iPad, l'appli gratuite Bluefy). Sondes compatibles : celles qui suivent le profil Bluetooth standard
    « thermomètre » ou « capteur d'environnement ».</p>`;
  if (!cle) {
    zone.innerHTML = `<p class="small muted"><b>Sonde Wi-Fi</b> : elle envoie la température toute seule, jour et nuit. Le registre reçoit un relevé le matin et le soir,
      et une non-conformité s'ouvre si le frigo reste trop chaud plus de 15 minutes.</p>
      <button type="button" class="btn" id="activer-sonde">Brancher une sonde Wi-Fi sur ce frigo</button>${bt}`;
    zone.querySelector('#activer-sonde').onclick = async () => {
      try { await rpc('hyg_sonde_cle', { p_equipement: e.id, p_action: 'nouvelle' }); await toutCharger(); afficherSonde(zone, e); }
      catch (x) { toast(x.message, 'err'); }
    };
    return;
  }
  const adresseRpc = `${CONFIG.supabaseUrl}/rest/v1/rpc/hyg_sonde`;
  const lienSimple = CONFIG.sondesUrl ? `${CONFIG.sondesUrl.replace(/\/$/, '')}/?cle=${cle}&t=` : null;
  const copie = (t, v) => `<div class="copie"><small>${t}</small><code>${esc(v)}</code><button type="button" class="btn petit" data-copier="${esc(v)}">Copier</button></div>`;
  zone.innerHTML = `<p class="small"><b>Sonde Wi-Fi branchée.</b> ${e.sonde_derniere_le ? `Dernière mesure : ${num(e.sonde_derniere_valeur)} °C ${ilYa(e.sonde_derniere_le)}.` : 'Aucune mesure reçue pour l\'instant.'}</p>
    <p class="small muted">À donner à la sonde (ou à sa passerelle) dans son appli, rubrique « webhook », « action » ou « adresse d'envoi ». Garde la clé pour toi : qui l'a peut envoyer des mesures pour ce frigo.</p>
    ${lienSimple ? copie('Adresse simple (la sonde ajoute la température à la fin)', lienSimple) : ''}
    ${copie('Clé de ce frigo', cle)}
    <details class="small"><summary>Réglage avancé (sonde qui sait envoyer un JSON)</summary>
      ${copie('Adresse (POST)', adresseRpc)}${copie('En-tête apikey', CONFIG.supabaseKey)}${copie('Corps JSON', `{"p_cle":"${cle}","p_valeur":4.2}`)}</details>
    <div class="actions"><button type="button" class="btn" id="nouvelle-cle">Changer la clé</button><button type="button" class="btn danger" id="retirer-sonde">Débrancher la sonde</button></div>${bt}`;
  zone.querySelectorAll('[data-copier]').forEach(b => b.onclick = () => navigator.clipboard?.writeText(b.dataset.copier).then(() => toast('Copié'), () => toast('Copie impossible : sélectionne le texte.', 'err')));
  zone.querySelector('#nouvelle-cle').onclick = async () => {
    if (!confirm('L\'ancienne clé ne marchera plus : il faudra donner la nouvelle à la sonde. Continuer ?')) return;
    try { await rpc('hyg_sonde_cle', { p_equipement: e.id, p_action: 'nouvelle' }); afficherSonde(zone, e); } catch (x) { toast(x.message, 'err'); }
  };
  zone.querySelector('#retirer-sonde').onclick = async () => {
    if (!confirm('Débrancher la sonde de ce frigo ? Les mesures déjà reçues restent au registre.')) return;
    try { await rpc('hyg_sonde_cle', { p_equipement: e.id, p_action: 'retirer' }); await toutCharger(); afficherSonde(zone, D.equipements.find(x => x.id === e.id) || e); } catch (x) { toast(x.message, 'err'); }
  };
}
