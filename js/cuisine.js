// Écran cuisine / bar (KDS) : les bons envoyés depuis la caisse arrivent tout seuls, poste par poste.
// L'appareil est autorisé une fois par le gérant (même code d'appairage que la caisse) ; pas de code serveur :
// l'écran reste allumé pendant tout le service.
// Avancement d'un bon : à faire → en préparation → prêt → servi. La caisse voit les bons prêts.
import { rpc, html, brut, toast, enregistrerSW } from './outils.js';
import { menuParLogo, piedDePage } from './applis.js';
menuParLogo('.kds-marque', 'cuisine');

const app = document.getElementById('app');
const K = {
  jeton: localStorage.getItem('caisse-jeton'),
  postes: [],                                                         // postes de l'établissement
  choix: JSON.parse(localStorage.getItem('cuisine-postes') || 'null'), // postes affichés sur cet écran (null = tous)
  bons: [],
  servis: [],
  onglet: 'encours',                                                  // encours | servis
  sombre: localStorage.getItem('cuisine-theme') !== 'clair',
  connu: new Set(),                                                   // bons déjà vus (pour sonner à l'arrivée)
  hors: false,                                                        // connexion perdue
  premier: true,
};

const TYPES = { envoi: '', reclame: 'RÉCLAME', annulation: 'ANNULATION', modification: 'MODIF.', transfert: 'TRANSFERT' };
const SUIVANT = { a_faire: ['en_cours', 'Commencer'], en_cours: ['pret', 'Prêt ✓'], pret: ['servi', 'Servi'] };
const nomSuite = s => (Number(s) || 0) === 0 ? 'Direct' : `Suite ${s}`;
const minutes = d => Math.max(0, Math.floor((Date.now() - new Date(d)) / 60000));
const hhmm = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// ------------------------------------------------------------------ Démarrage
async function demarrer() {
  enregistrerSW();
  document.body.classList.toggle('sombre', K.sombre);
  if (!K.jeton) return rendreAppairage();
  try { K.postes = await rpc('caisse_postes', { p_token: K.jeton }); memo('postes', K.postes); }
  catch (e) {
    if (e.code === 'appareil') return oublier();
    // Sans réseau : derniers postes et derniers bons connus sur cet écran
    if (!memo('postes')) return rendreErreur(e.message);
    K.postes = memo('postes'); K.bons = memo('bons') || []; K.bons.forEach(b => K.connu.add(b.id)); K.premier = false; K.hors = true;
  }
  if (K.choix) K.choix = K.choix.filter(c => K.postes.some(p => p.code === c));
  if (K.choix && !K.choix.length) K.choix = null;
  await charger();
  setInterval(charger, 4000);
  setInterval(rendre, 20000);   // les minuteurs avancent même sans nouveau bon
}

function oublier() {
  localStorage.removeItem('caisse-jeton'); K.jeton = null; rendreAppairage();
}

async function charger() {
  try {
    if (memo('file')?.length) await viderFile();
    const [bons, servis] = await Promise.all([
      rpc('caisse_cuisine_bons', { p_token: K.jeton, p_postes: K.choix, p_servis: false }),
      K.onglet === 'servis' ? rpc('caisse_cuisine_bons', { p_token: K.jeton, p_postes: K.choix, p_servis: true }) : Promise.resolve(K.servis),
    ]);
    const nouveaux = bons.filter(b => !K.connu.has(b.id));
    nouveaux.forEach(b => K.connu.add(b.id));
    if (!K.premier && nouveaux.length) sonner(nouveaux.some(b => b.type === 'annulation'));
    K.premier = false;
    K.bons = bons; K.servis = servis; K.hors = false; memo('bons', bons);
  } catch (e) {
    if (e.code === 'appareil') return oublier();
    K.hors = true;
  }
  rendre();
}

// Petit bip à l'arrivée d'un bon (les navigateurs ne jouent un son qu'après un premier toucher de l'écran)
let audio;
document.addEventListener('pointerdown', () => { audio ||= new (window.AudioContext || window.webkitAudioContext)(); }, { once: true });
function sonner(alerte) {
  if (navigator.vibrate) navigator.vibrate(alerte ? [120, 80, 120] : 80);
  if (!audio) return;
  const notes = alerte ? [660, 440] : [880, 1175];
  notes.forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; o.connect(g); g.connect(audio.destination);
    const t = audio.currentTime + i * 0.18;
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.start(t); o.stop(t + 0.17);
  });
}

// ------------------------------------------------------------------ Rendu
function rendreAppairage(message = '') {
  app.innerHTML = String(html`<div class="centre"><form class="carte-msg" id="f-appairage">
    <div class="logo">🍳</div><h2>Écran cuisine</h2>
    <p class="muted">Dans l'espace gérant, crée un code d'appairage (Réglages › Appareils) puis tape-le ici. Si cet appareil sert déjà de caisse, ouvre simplement cette page depuis la caisse.</p>
    <input name="code" placeholder="Code à 8 caractères" autocapitalize="characters" autocomplete="off" maxlength="12" required class="code-input">
    <button class="btn primary grand">Autoriser</button>
    <p class="erreur">${message}</p>
  </form><footer class="pied-bistrot">${brut(piedDePage('cuisine'))}</footer></div>`);
  app.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await rpc('caisse_appairer', { p_code: e.target.code.value });
      if (!r.ok) return rendreAppairage(r.message);
      localStorage.setItem('caisse-jeton', r.jeton); K.jeton = r.jeton; demarrer();
    } catch (err) { rendreAppairage(err.message); }
  };
}

function rendreErreur(message) {
  app.innerHTML = String(html`<div class="centre"><div class="carte-msg"><h2>Écran indisponible</h2><p>${message}</p>
    <button class="btn primary" data-a="recharger">Réessayer</button></div></div>`);
}

const poste = code => K.postes.find(p => p.code === code) || { code, nom: code, couleur: '#767a84' };

function rendre() {
  if (!K.jeton) return;
  const liste = K.onglet === 'servis' ? K.servis : K.bons;
  const compte = s => K.bons.filter(b => b.statut === s).length;
  app.innerHTML = String(html`<header class="kds-tete">
    <div class="kds-marque cliquable" role="button" tabindex="0" aria-label="Changer d'appli"><span class="logo sm">K</span><strong>Cuisine</strong></div>
    <div class="kds-postes">
      <button class="puce ${K.choix ? '' : 'actif'}" data-poste="">Tous</button>
      ${K.postes.map(p => html`<button class="puce ${K.choix?.includes(p.code) ? 'actif' : ''}" data-poste="${p.code}" style="--c:${p.couleur}">${p.nom}</button>`)}
    </div>
    <div class="kds-compteurs">
      <span class="kc a_faire">${compte('a_faire')} à faire</span><span class="kc en_cours">${compte('en_cours')} en cours</span><span class="kc pret">${compte('pret')} prêts</span>
    </div>
    <div class="kds-outils">
      <button class="puce ${K.onglet === 'servis' ? 'actif' : ''}" data-a="servis">↩ Servis</button>
      <button class="puce" data-a="theme" aria-label="Changer de thème">${K.sombre ? '☀️' : '🌙'}</button>
      <strong class="kds-heure">${hhmm(new Date())}</strong>
    </div>
  </header>
  ${K.hors ? brut('<div class="kds-hors">Connexion perdue : les bons déjà reçus restent affichés, « Servi » est gardé et les nouveaux bons arriveront dès le retour du réseau.</div>') : ''}
  <main class="kds-grille">
    ${liste.length ? liste.map(carteBon) : brut(`<p class="kds-vide">${K.onglet === 'servis' ? 'Aucun bon servi récemment.' : 'Aucun bon en attente. Bon service !'}</p>`)}
  </main>
  <footer class="pied-bistrot compact ${K.sombre ? 'sombre' : ''}">${brut(piedDePage('cuisine'))}</footer>`);
}

function carteBon(b) {
  const p = poste(b.poste);
  const min = minutes(b.cree_le);
  const retard = b.statut === 'servi' ? '' : min >= 20 ? 'tres-en-retard' : min >= 10 ? 'en-retard' : '';
  const titre = TYPES[b.type] + (b.type === 'reclame' ? ' ' + nomSuite(b.suite).toUpperCase() : '');
  const suites = [...new Set(b.lignes.map(l => Number(l.suite) || 0))].sort((a, z) => a - z);
  const [suiv, libSuiv] = b.type === 'annulation' && b.statut !== 'servi' ? ['servi', 'Vu'] : (SUIVANT[b.statut] || []);
  return html`<article class="bon ${b.statut} type-${b.type} ${retard}" data-bon="${b.id}">
    <header style="--c:${p.couleur}">
      <div><strong class="bon-table">${b.table && b.table !== 'Comptoir' ? 'T ' + b.table : 'Comptoir'}</strong>
        ${b.ancienne_table ? html`<small>(ex ${b.ancienne_table})</small>` : ''}
        ${b.couverts ? html`<small>${b.couverts} cvt</small>` : ''}</div>
      <div class="bon-temps"><b>${min} min</b><small>${hhmm(b.cree_le)}</small></div>
    </header>
    <div class="bon-sous"><span>${p.nom}</span><span>${b.serveur}</span></div>
    ${b.allergies ? html`<div class="bon-allergies">⚠️ ALLERGIES : ${b.allergies}</div>` : ''}
    ${titre ? html`<div class="bon-type">${titre}${b.info ? ' · ' + b.info : ''}</div>` : ''}
    <ol class="bon-lignes">
      ${suites.map(s => html`${suites.length > 1 || s > 0 ? html`<li class="bon-suite">${nomSuite(s)}${b.type === 'envoi' && b.lignes.some(l => (Number(l.suite) || 0) === s && !l.demarre) ? ' · en attente' : ''}</li>` : ''}
        ${b.lignes.map((l, i) => (Number(l.suite) || 0) !== s ? '' : html`<li class="bon-ligne ${l.fait ? 'fait' : ''} ${l.demarre ? '' : 'attente'}" data-ligne="${i}">
          <span class="q">${l.quantite}</span><div><b>${l.place ? 'P' + l.place + ' · ' : ''}${l.libelle}</b>
          ${l.options ? html`<small class="k-opt">+ ${l.options}</small>` : ''}${l.note ? html`<small class="k-note">› ${l.note}</small>` : ''}
          ${l.info ? html`<small class="k-info">${b.type === 'annulation' ? 'Motif : ' : ''}${l.info}</small>` : ''}</div></li>`)}`)}
    </ol>
    <footer>
      ${b.statut !== 'a_faire' && b.type !== 'annulation' ? html`<button class="btn" data-retour="${b.statut === 'servi' ? 'pret' : b.statut === 'pret' ? 'en_cours' : 'a_faire'}" aria-label="Revenir en arrière">↩</button>` : ''}
      ${suiv ? html`<button class="btn primary grand" data-statut="${suiv}">${libSuiv}</button>` : ''}
    </footer>
  </article>`;
}

// ------------------------------------------------------------------ Hors ligne
// Derniers bons gardés sur l'écran ; un « Servi » touché sans réseau est envoyé au retour du réseau.
function memo(cle, v) {
  try { if (v === undefined) return JSON.parse(localStorage.getItem('cuisine-hl-' + cle) || 'null'); localStorage.setItem('cuisine-hl-' + cle, JSON.stringify(v)); } catch { return null; }
}
async function viderFile() {
  const file = memo('file') || [];
  while (file.length) {
    try { await rpc('caisse_cuisine_statut', { p_token: K.jeton, p_bon: file[0].id, p_statut: file[0].statut }); }
    catch (e) { if (!navigator.onLine || /fetch|connexion|network/i.test(e.message)) break; }   // refus du serveur (bon déjà servi…) : on passe
    file.shift(); memo('file', file);
  }
}

// ------------------------------------------------------------------ Actions
async function changerStatut(id, statut) {
  if (K.hors && statut === 'servi') {
    memo('file', [...(memo('file') || []), { id, statut }]);
    K.bons = K.bons.filter(x => x.id !== id); memo('bons', K.bons); toast('Servi ✓ (envoyé au retour du réseau)'); return rendre();
  }
  try {
    const b = await rpc('caisse_cuisine_statut', { p_token: K.jeton, p_bon: id, p_statut: statut });
    if (statut === 'servi') { K.bons = K.bons.filter(x => x.id !== id); toast('Servi ✓'); }
    else if (K.onglet === 'servis') { K.servis = K.servis.filter(x => x.id !== id); K.bons.push(b); toast('Bon rappelé'); }
    else K.bons = K.bons.map(x => x.id === id ? b : x);
    rendre();
  } catch (e) { toast(e.message, 'err'); }
}

app.addEventListener('click', async e => {
  const t = e.target.closest('button, .bon-ligne'); if (!t) return;
  const bon = t.closest('[data-bon]')?.dataset.bon;
  if (t.dataset.statut) return changerStatut(bon, t.dataset.statut);
  if (t.dataset.retour) return changerStatut(bon, t.dataset.retour);
  if (t.classList.contains('bon-ligne') && bon && K.onglet === 'encours') {
    const b = K.bons.find(x => x.id === bon); const i = Number(t.dataset.ligne);
    try {
      const maj = await rpc('caisse_cuisine_ligne', { p_token: K.jeton, p_bon: bon, p_index: i, p_fait: !b.lignes[i].fait });
      K.bons = K.bons.map(x => x.id === bon ? maj : x); rendre();
    } catch (err) { toast(err.message, 'err'); }
    return;
  }
  if (t.dataset.poste !== undefined) {
    const code = t.dataset.poste;
    if (!code) K.choix = null;
    else {
      const s = new Set(K.choix || []); s.has(code) ? s.delete(code) : s.add(code);
      K.choix = s.size ? [...s] : null;
    }
    localStorage.setItem('cuisine-postes', JSON.stringify(K.choix));
    K.premier = true; return charger();
  }
  if (t.dataset.a === 'recharger') return location.reload();
  if (t.dataset.a === 'servis') { K.onglet = K.onglet === 'servis' ? 'encours' : 'servis'; return charger(); }
  if (t.dataset.a === 'theme') {
    K.sombre = !K.sombre; localStorage.setItem('cuisine-theme', K.sombre ? 'sombre' : 'clair');
    document.body.classList.toggle('sombre', K.sombre); rendre();
  }
});

// Écran toujours allumé quand le navigateur le permet
async function garderAllume() { try { await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { garderAllume(); if (K.jeton) charger(); } });
garderAllume();

demarrer();
