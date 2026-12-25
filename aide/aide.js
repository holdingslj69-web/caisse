// Mode d'emploi du Bistrot : lecture du guide, recherche par mots, assistant (IA gratuite du Worker « brigade-ia »)
// et signalement d'un problème à l'administrateur (e-mail si possible, sinon notification).
// Même compte que les autres applis. Sans compte : le guide et la recherche marchent quand même.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, esc, toast } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';
import { envoyerEmail, erreursRecentes, appareil, ETAT_EMAIL } from '../js/signalement.js';
import { FICHES as TOUTES_FICHES, APPLIS_AIDE } from './guide.js';

// Une fiche rangée dans une appli inconnue ne doit jamais bloquer la recherche : on la range dans « Pour bien démarrer »
// Suite vendue : seulement les fiches des modules vendus, et sans celles qui parlent de la caisse maison
const VENDUES = ['debuter', 'brigade', 'carte', 'macom', 'hygiene', 'documents', 'schedule', 'copilote', 'primes'];
if (CONFIG.suite) for (const k of Object.keys(APPLIS_AIDE)) if (!VENDUES.includes(k)) delete APPLIS_AIDE[k];
const FICHES = (CONFIG.suite ? TOUTES_FICHES.filter(f => VENDUES.includes(f.appli) && !/bistrot|petits potins|supabase|espace gérant|\bla caisse\b|de caisse maison|tablette du/i.test(JSON.stringify(f))) : TOUTES_FICHES).map(f => APPLIS_AIDE[f.appli] ? f : { ...f, appli: 'debuter' });

brancherMenuApplis('#logo-applis', 'aide');
const $ = s => document.querySelector(s);
let moi = null, filtre = '';

// D'où vient la personne (pour aider l'assistant)
const DEPUIS = [[/\/caisse\/caisse\.html/, 'Caisse'], [/\/caisse\/cuisine\.html/, 'Écran cuisine'], [/\/caisse\/brigade/, 'Brigade'], [/\/caisse\/carte/, 'La Carte'],
  [/\/caisse\/macom/, 'Ma Com\''], [/\/schedule\/pointeuse/, 'Pointeuse'], [/\/schedule/, 'Schedule'], [/\/caisse\/($|index|gestion)/, 'Espace gérant'], [/fideles/, 'Les Fidèles du Bistrot']];
const depuis = (() => { try { const r = document.referrer; return r ? (DEPUIS.find(([re]) => re.test(r))?.[1] || '') : ''; } catch { return ''; } })();

// ---------------------------------------------------------------- Recherche par mots (sans internet ni compte)
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const VIDES = new Set('le la les un une des de du d l j je tu il elle on nous vous ils comment faire fait pour est ce cet cette que qui quoi a au aux et ou en dans sur mon ma mes ton ta tes son sa ses pas ne plus avec faut peut veux dois quand pourquoi ca cela y se me te moi par'.split(' '));
const motsDe = t => norm(t).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !VIDES.has(w));
const texteFiche = f => norm(`${f.etapes.join(' ')} ${f.astuce || ''}`);
function chercher(question, n = 6) {
  const mots = motsDe(question);
  if (!mots.length) return [];
  return FICHES.map(f => {
    const t = norm(f.titre), m = norm(f.mots), x = texteFiche(f), a = norm(APPLIS_AIDE[f.appli].nom);
    let score = 0;
    for (const w of mots) {
      const racine = w.length > 5 ? w.slice(0, 5) : w;
      if (t.includes(racine)) score += 3;
      if (m.includes(racine)) score += 2;
      if (a.includes(racine)) score += 1.5;
      if (x.includes(racine)) score += 1;
    }
    return { f, score };
  }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, n).map(x => x.f);
}

// ---------------------------------------------------------------- Affichage du guide
const ficheHtml = (f, ouverte = false) => `<details class="fiche" id="f-${f.id}" ${ouverte ? 'open' : ''}>
  <summary><span class="pastille-appli">${esc(APPLIS_AIDE[f.appli].lettre)}</span><span>${esc(f.titre)}<small>${esc(APPLIS_AIDE[f.appli].nom)}</small></span></summary>
  <ol>${f.etapes.map(e => `<li>${esc(e)}</li>`).join('')}</ol>
  ${f.astuce ? `<p class="astuce">💡 ${esc(f.astuce)}</p>` : ''}
</details>`;
function rendreGuide() {
  $('#filtres').innerHTML = [['', 'Tout'], ...Object.entries(APPLIS_AIDE).map(([k, a]) => [k, a.nom])]
    .map(([k, t]) => `<button type="button" class="puce ${filtre === k ? 'actif' : ''}" data-filtre="${k}">${esc(t)}</button>`).join('');
  const liste = FICHES.filter(f => !filtre || f.appli === filtre);
  $('#guide').innerHTML = Object.keys(APPLIS_AIDE).filter(k => liste.some(f => f.appli === k)).map(k =>
    `<h3>${esc(APPLIS_AIDE[k].nom)}</h3>${liste.filter(f => f.appli === k).map(f => ficheHtml(f)).join('')}`).join('');
}
$('#filtres').addEventListener('click', e => { const b = e.target.closest('[data-filtre]'); if (b) { filtre = b.dataset.filtre; rendreGuide(); } });

function rendreResultats(q) {
  const z = $('#resultats'), r = chercher(q);
  z.hidden = !q.trim();
  z.innerHTML = q.trim() ? (r.length ? `<h2>Dans le mode d'emploi</h2>${r.map((f, i) => ficheHtml(f, i === 0)).join('')}`
    : `<p class="muted">Rien de proche dans le mode d'emploi.${moi?.ia ? ' Touche « Demander » : l\'assistant va t\'aider.' : ''}</p>`) : '';
}
let minuterie;
$('#question').addEventListener('input', e => { clearTimeout(minuterie); minuterie = setTimeout(() => rendreResultats(e.target.value), 250); });
$('#question').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#form-question').requestSubmit(); } });

// ---------------------------------------------------------------- Assistant
async function demanderIA(consigne) {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) throw new Error('Session expirée, reconnecte-toi.');
  let r;
  try {
    r = await fetch(CONFIG.iaUrl || `${CONFIG.supabaseUrl}/functions/v1/brigade-ia`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ prompt: consigne, images: [] }),
    });
  } catch { throw new Error('Pas de connexion internet.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'L\'assistant ne répond pas pour le moment.');
  const t = String(j.texte || '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(t); } catch {}
  const i = t.indexOf('{'), k = t.lastIndexOf('}');
  if (i >= 0 && k > i) { try { return JSON.parse(t.slice(i, k + 1)); } catch {} }
  throw new Error('Réponse de l\'assistant illisible, réessaie.');
}
const details = () => ({ version: CONFIG.version || '', appareil: appareil(), en_ligne: navigator.onLine, depuis, erreurs: erreursRecentes() });

function consigne(question) {
  const proches = chercher(question, 8);
  const fiches = (proches.length ? proches : FICHES.filter(f => f.appli === 'souci'))
    .map(f => `[${f.id}] ${APPLIS_AIDE[f.appli].nom} — ${f.titre} : ${f.etapes.join(' / ')}${f.astuce ? ' (astuce : ' + f.astuce + ')' : ''}`).join('\n');
  const d = details();
  return `Tu es l'assistant du mode d'emploi ${CONFIG.suite ? `de ${CONFIG.suite.nom}, une suite d'applis pour restaurants : Schedule et sa pointeuse, Hygiène, Brigade, Documents, La Carte, Ma Com'` : 'des applis du restaurant Les Petits Potins (« Le Bistrot », Lyon) : Caisse, Espace gérant, Écran cuisine, Brigade, La Carte, Ma Com\', Schedule et sa pointeuse, Les Fidèles du Bistrot'}.
La personne (niveau : ${moi?.niveau || 'inconnu'}) écrit : « ${question} »
${depuis ? `Elle vient de l'appli : ${depuis}.` : ''}
Fiches du mode d'emploi les plus proches (n'utilise que ces informations pour dire où toucher ; si elles ne suffisent pas, dis-le simplement) :
${fiches}
État de l'appareil : version ${d.version}, ${d.appareil}, ${d.en_ligne ? 'connecté à internet' : 'HORS CONNEXION'}.
Erreurs techniques récentes sur cet appareil : ${d.erreurs.length ? d.erreurs.map(e => `${e.quand} ${e.page} : ${e.message}`).join(' | ') : 'aucune'}.
Règles :
- Français très simple, tutoiement, 2 à 6 étapes courtes. Un enfant doit comprendre.
- N'invente jamais un bouton, un écran ou une fonction absents des fiches.
- Ne demande jamais de mot de passe, de code ou de clé.
- Ne dis jamais que la caisse est « conforme » ou « certifiée ».
- Si la personne décrit quelque chose qui ne marche pas (erreur, blocage, appli qui plante ou ne charge pas, impression, connexion ou paiement impossible, chiffre faux), "type" = "probleme" : donne d'abord ce qu'elle peut essayer tout de suite, puis remplis "probleme" avec une cause probable (aide-toi des erreurs techniques) et la solution que l'administrateur devra appliquer, étape par étape.
- Si c'est une question « comment faire », "type" = "aide".
Réponds uniquement avec un objet JSON : {"type": "aide" ou "probleme", "reponse": "une phrase", "etapes": ["..."], "fiches": ["id des fiches utiles"],
"probleme": {"resume": "10 mots au plus", "appli": "nom de l'appli", "cause": "cause probable", "solution": ["étapes pour l'administrateur"], "urgence": "basse", "normale" ou "haute"}}`;
}

$('#form-question').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('#question').value.trim();
  if (!q) return $('#question').focus();
  rendreResultats(q);
  const z = $('#reponse');
  if (!moi?.ia) {
    z.hidden = false;
    z.innerHTML = `<div class="carte reponse"><p>${moi ? 'L\'assistant est réservé aux personnes autorisées par le gérant (Espace gérant › Accès de l\'équipe).' : 'Connecte-toi pour poser ta question à l\'assistant.'}
      Voici ce que dit le mode d'emploi${chercher(q).length ? ' ci-dessous' : ''}. Si quelque chose ne marche pas, utilise « Un problème ? » en bas de la page.</p></div>`;
    return;
  }
  const b = $('#btn-demander'); b.disabled = true; b.textContent = '⏳ L\'assistant réfléchit…';
  z.hidden = false; z.innerHTML = '<div class="carte reponse"><div class="spinner" aria-label="Recherche"></div></div>';
  try {
    const x = await demanderIA(consigne(q));
    const etapes = (Array.isArray(x.etapes) ? x.etapes : []).slice(0, 8).map(t => String(t).slice(0, 400));
    const fiches = (Array.isArray(x.fiches) ? x.fiches : []).map(id => FICHES.find(f => f.id === id)).filter(Boolean).slice(0, 3);
    const probleme = x.type === 'probleme' && x.probleme ? x.probleme : null;
    z.innerHTML = `<div class="carte reponse ${probleme ? 'souci' : ''}">
      <h2>${probleme ? '🛠 Essaie ceci' : '✦ Voici comment faire'}</h2>
      ${x.reponse ? `<p>${esc(String(x.reponse).slice(0, 400))}</p>` : ''}
      ${etapes.length ? `<ol>${etapes.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
      ${fiches.length ? `<p class="small">Voir aussi : ${fiches.map(f => `<a href="#f-${f.id}" data-ouvrir="${f.id}">${esc(f.titre)}</a>`).join(' · ')}</p>` : ''}
      <div data-etat-signal></div>
      ${probleme ? '' : '<p class="small muted">Ça ne marche toujours pas ? <button type="button" class="lien" data-forcer>Prévenir l\'administrateur</button></p>'}
    </div>`;
    if (probleme) await signaler({ question: q, resume: probleme.resume, appli: probleme.appli || depuis, cause: probleme.cause,
      solution: (Array.isArray(probleme.solution) ? probleme.solution : [probleme.solution]).filter(Boolean).map((t, i) => `${i + 1}. ${t}`).join('\n'),
      urgence: probleme.urgence }, z.querySelector('[data-etat-signal]'));
    z.querySelector('[data-forcer]')?.addEventListener('click', ev => {
      ev.target.closest('p').remove();
      signaler({ question: q, resume: q.slice(0, 120), appli: depuis, cause: '', solution: `Déjà essayé (assistant) :\n${etapes.map((t, i) => `${i + 1}. ${t}`).join('\n')}` }, z.querySelector('[data-etat-signal]'));
    });
  } catch (ex) {
    z.innerHTML = `<div class="carte reponse"><p class="erreur">${esc(ex.message)}</p><p class="small">Le mode d'emploi ci-dessous peut t'aider en attendant.</p></div>`;
  } finally { b.disabled = false; b.textContent = '🔎 Demander'; }
});
document.addEventListener('click', e => {
  const a = e.target.closest('[data-ouvrir]'); if (!a) return;
  filtre = ''; rendreGuide();
  const d = document.getElementById('f-' + a.dataset.ouvrir); if (d) { d.open = true; }
});

// ---------------------------------------------------------------- Signaler (enregistrement + e-mail ; la notification part toujours de la base)
// Signalements faits sans réseau (au plus 20, gardés sur l'appareil jusqu'à leur envoi)
const CLE_FILE_SIG = 'aide-signalements-en-attente';
function fileSignalements() { try { return JSON.parse(localStorage.getItem(CLE_FILE_SIG) || '[]'); } catch { return []; } }
function garderFile(f) { try { if (f.length) localStorage.setItem(CLE_FILE_SIG, JSON.stringify(f.slice(-20))); else localStorage.removeItem(CLE_FILE_SIG); } catch {} }
async function envoyerFileSignalements() {
  const f = fileSignalements(); if (!f.length || !moi || !navigator.onLine) return;
  const { data: u } = await sb.auth.getUser().catch(() => ({ data: null }));
  if (!u?.user) return;
  while (f.length) {
    const { data, error } = await sb.from('aide_signalements').insert({ ...f[0], cree_par: u.user.id }).select().single();
    if (error) break;
    if (moi.envoi_email && moi.email_admin) { const etat = await envoyerEmail(moi.email_admin, data); await sb.from('aide_signalements').update({ email: etat }).eq('id', data.id); }
    f.shift(); garderFile(f);
  }
}
addEventListener('online', () => envoyerFileSignalements().catch(() => {}));

async function signaler(s, zone) {
  if (!moi) { zone.innerHTML = '<p class="small">Connecte-toi pour prévenir l\'administrateur.</p>'; return; }
  zone.innerHTML = '<p class="small muted">⏳ Je préviens l\'administrateur…</p>';
  const ligne = { appli: String(s.appli || '').slice(0, 40), question: String(s.question || '').slice(0, 2000), resume: String(s.resume || '').slice(0, 300),
    cause: String(s.cause || '').slice(0, 1000), solution: String(s.solution || '').slice(0, 3000),
    urgence: ['basse', 'normale', 'haute'].includes(s.urgence) ? s.urgence : 'normale', auteur: moi.nom || '', details: details() };
  let sig;
  try {
    const { data: u } = await sb.auth.getUser();
    const { data, error } = await sb.from('aide_signalements').insert({ ...ligne, cree_par: u.user.id }).select().single();
    if (error) throw new Error(/aide_signalements/.test(error.message) ? 'Mise à jour de la base à faire (supabase/aide_v1.sql).' : traduire(error.message));
    sig = data;
  } catch (ex) {
    if (!navigator.onLine || /fetch|network|connexion/i.test(ex.message)) {   // sans réseau : gardé sur l'appareil, envoyé au retour du réseau
      const f = fileSignalements(); f.push(ligne); garderFile(f);
      zone.innerHTML = '<p class="signal-ok">📡 Pas de connexion : le problème est gardé sur cet appareil et sera transmis tout seul au retour du réseau.</p>';
      return;
    }
    zone.innerHTML = `<p class="erreur">Le problème n'a pas pu être enregistré : ${esc(ex.message)}</p>`; return;
  }
  let etat = 'non';
  if (moi.envoi_email && moi.email_admin) {
    etat = await envoyerEmail(moi.email_admin, sig);
    await sb.from('aide_signalements').update({ email: etat }).eq('id', sig.id);
  }
  zone.innerHTML = `<p class="signal-ok">✓ Problème transmis à l'administrateur.<br><small>${esc(ETAT_EMAIL[etat])}. Il le retrouve dans Espace gérant › Problèmes.</small></p>`;
}

function rendreSignaler() {
  const z = $('#zone-signaler');
  if (!moi) { z.innerHTML = '<p>Connecte-toi (en haut à droite) pour signaler un problème.</p>'; return; }
  z.innerHTML = `<form id="form-signal">
    <label>Dans quelle appli ?<select name="appli"><option value="">Je ne sais pas</option>${['Caisse', 'Espace gérant', 'Écran cuisine', 'Brigade', 'La Carte', 'Ma Com\'', 'Schedule', 'Pointeuse', 'Les Fidèles du Bistrot']
      .map(a => `<option ${a === depuis ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
    <label>Qu'est-ce qui ne marche pas ?<textarea name="texte" rows="3" maxlength="1500" required placeholder="Ex. : depuis ce matin, les bons ne s'impriment plus en cuisine"></textarea></label>
    <button class="btn primary">Prévenir l'administrateur</button>
    <div data-etat-signal></div></form>`;
  $('#form-signal').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, b = f.querySelector('button'), zone = f.querySelector('[data-etat-signal]');
    const texte = f.texte.value.trim(); if (!texte) return;
    b.disabled = true;
    let s = { question: texte, resume: texte.slice(0, 120), appli: f.appli.value };
    // L'assistant propose une cause et une solution quand la personne y a droit
    if (moi.ia) {
      zone.innerHTML = '<p class="small muted">⏳ L\'assistant cherche une solution…</p>';
      try {
        const x = await demanderIA(consigne(`Problème${f.appli.value ? ' dans ' + f.appli.value : ''} : ${texte}`));
        const p = x.probleme || {};
        s = { ...s, resume: p.resume || s.resume, cause: p.cause || '', urgence: p.urgence,
          solution: (Array.isArray(p.solution) ? p.solution : [p.solution]).filter(Boolean).map((t, i) => `${i + 1}. ${t}`).join('\n') };
      } catch { /* on prévient quand même, sans solution automatique */ }
    }
    await signaler(s, zone);
    f.texte.value = ''; b.disabled = false;
  });
}

// ---------------------------------------------------------------- Connexion (facultative)
function rendreQui() {
  const q = $('#qui');
  if (moi) {
    q.innerHTML = `<span class="small">${esc(moi.nom)}</span>${moi.problemes ? `<a class="btn petit" href="../#problemes">🛟 Problèmes${moi.ouverts ? ` <b class="badge">${moi.ouverts}</b>` : ''}</a>` : ''}`;
    $('#aide-ia').textContent = moi.ia ? 'L\'assistant répond à ta question à partir du mode d\'emploi. S\'il voit un problème, il prévient l\'administrateur avec une solution.' : '';
  } else {
    q.innerHTML = '<button class="btn petit" id="btn-connexion">Se connecter</button>';
    $('#btn-connexion').addEventListener('click', connexion);
    $('#aide-ia').textContent = 'Recherche dans le mode d\'emploi. Connecte-toi pour poser ta question à l\'assistant.';
  }
}
function connexion() {
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  fond.innerHTML = `<form class="modale" id="form-login"><h2>Se connecter</h2><p class="small muted">Même compte que la caisse et Schedule.</p>
    <label>E-mail du gérant ou identifiant<input name="identifiant" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label>Mot de passe<input type="password" name="password" autocomplete="current-password" required></label>
    <p class="erreur" data-err></p>
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Se connecter</button></div></form>`;
  document.body.appendChild(fond);
  const f = fond.querySelector('form');
  fond.querySelector('[data-fermer]').addEventListener('click', () => fond.remove());
  f.identifiant.focus();
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const err = f.querySelector('[data-err]'); err.textContent = '';
    try {
      const id = f.identifiant.value.trim();
      if (id.includes('@')) {
        const { error } = await sb.auth.signInWithPassword({ email: id, password: f.password.value });
        if (error) throw new Error(traduire(error.message));
      } else {
        const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/compte-salarie`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
          body: JSON.stringify({ action: 'connexion', login: id.toLowerCase(), password: f.password.value }),
        }).catch(() => { throw new Error('Pas de connexion internet.'); });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.erreur || 'Identifiant ou mot de passe incorrect.');
        const { error } = await sb.auth.setSession(j.session);
        if (error) throw new Error(traduire(error.message));
      }
      fond.remove(); await demarrer(); toast('Connecté');
    } catch (ex) { err.textContent = ex.message; }
  });
}

async function demarrer() {
  moi = null;
  try {
    const s = (await sb.auth.getSession()).data.session;
    if (s) { moi = await rpc('aide_moi'); try { sessionStorage.setItem('aide-moi', JSON.stringify(moi)); } catch {} }
  } catch (e) {   // sans réseau : on garde qui est connecté (pour pouvoir signaler, envoyé au retour du réseau)
    moi = null;
    if (!navigator.onLine || /fetch|network|connexion/i.test(e?.message || '')) { try { moi = JSON.parse(sessionStorage.getItem('aide-moi') || 'null'); } catch {} }
  }
  rendreQui(); rendreSignaler();
  envoyerFileSignalements().catch(() => {});
}

rendreGuide();
const q0 = new URLSearchParams(location.search).get('q');
if (q0) { $('#question').value = q0; rendreResultats(q0); }
demarrer();
