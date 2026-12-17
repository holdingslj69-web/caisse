// Verbatim — comptes rendus de réunion du Bistrot (reprise de l'appli créée sur le téléphone).
// On transcrit un rendez-vous (dictée du navigateur) ou on colle une transcription, l'IA gratuite du Worker « brigade-ia »
// rédige le compte rendu, puis on pose des questions sur la réunion.
// Chaque compte rendu n'est visible que par la personne qui l'a créé (supabase/verbatim_v1.sql). Ne dépend pas de la caisse.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, esc, toast, confirmer, modale } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';

const $ = s => document.querySelector(s);
const MODELES = {
  fournisseur: { n: 'Rendez-vous fournisseur', f: 'Mets l\'accent sur les produits, prix, remises, conditions de paiement, délais de livraison, minimums de commande, engagements et échéances.' },
  conseil: { n: 'Comptable, banque, avocat', f: 'Mets l\'accent sur les conseils donnés, chiffres, obligations, échéances légales ou fiscales, documents à fournir et risques signalés.' },
  equipe: { n: 'Réunion d\'équipe', f: 'Mets l\'accent sur l\'organisation, les plannings, les consignes, les problèmes remontés et qui fait quoi.' },
  entretien: { n: 'Entretien d\'embauche', f: 'Mets l\'accent sur l\'expérience du candidat, ses disponibilités, ses prétentions annoncées et les points à vérifier. Reste factuel : aucun jugement sur la personne au-delà de ce qui a été dit sur le poste, et rien sur sa vie privée, sa santé, ses origines, sa religion, sa situation familiale ou ses opinions.' },
  libre: { n: 'Réunion', f: 'Fais un compte rendu équilibré.' },
};
const dateFr = ts => new Date(ts).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');

let moi = null, reunions = [], cur = null, recherche = '';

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
$('#btn-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
function ecran(id) { ['#ecran-login', '#ecran-chargement', '#ecran-app'].forEach(s => $(s).hidden = s !== id); }

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return ecran('#ecran-login');
  try { moi = await rpc('verbatim_moi'); }
  catch (e) {
    ecran('#ecran-login'); $('#btn-sortir').hidden = false;
    $('#login-erreur').textContent = /verbatim_moi/.test(e.message) ? 'Verbatim n\'est pas encore installé dans la base : exécuter supabase/verbatim_v1.sql.' : e.message;
    return;
  }
  ecran('#ecran-app');
  brancherMenuApplis('#logo-applis', 'verbatim');
  await charger();
  accueil();
}
async function charger() {
  const r = await sb.from('verbatim_reunions').select('*').order('cree_le', { ascending: false }).limit(500);
  if (r.error) { toast(traduire(r.error.message), 'err'); reunions = []; return; }
  reunions = r.data;
}
async function sauver(m, champs) {
  const r = await sb.from('verbatim_reunions').update(champs).eq('id', m.id);
  if (r.error) { toast('Enregistrement impossible : ' + traduire(r.error.message), 'err'); return false; }
  Object.assign(m, champs); return true;
}

// ====================================================================== Accueil : liste des réunions
$('#btn-retour').addEventListener('click', () => { arreterDictee(); accueil(); });
function accueil() {
  cur = null; $('#btn-retour').hidden = true; scrollTo(0, 0);
  const q = recherche.trim().toLowerCase();
  const liste = reunions.filter(m => !q || [m.titre, m.participants, m.compte_rendu?.resume, m.transcription].join(' ').toLowerCase().includes(q));
  $('#vue').innerHTML = `<button class="btn primary grand-btn" id="b-nouvelle">● Nouvelle réunion</button>
    <p class="note">Vos comptes rendus sont privés : personne d'autre ne les voit, même dans l'équipe.</p>
    ${reunions.length > 3 ? `<input class="recherche" id="q" type="search" placeholder="Rechercher une réunion, un fournisseur, un mot…" value="${esc(recherche)}" aria-label="Rechercher">` : ''}
    ${reunions.length ? `<ul class="liste">${liste.map(m => `<li><button data-id="${m.id}"><small>${esc(dateFr(m.cree_le))} · ${esc(MODELES[m.modele]?.n || 'Réunion')}</small>
        <b>${esc(m.titre || 'Sans titre')}</b><small>${esc((m.compte_rendu?.resume || 'Compte rendu à rédiger').slice(0, 130))}</small></button></li>`).join('') || '<li class="note">Aucune réunion ne correspond.</li>'}</ul>`
    : `<div class="vide"><h2>Comment ça marche</h2><ol>
        <li>Prévenez les personnes présentes que vous prenez des notes.</li>
        <li>Lancez la dictée en direct, ou collez la transcription de l'app Dictaphone de votre téléphone.</li>
        <li>Verbatim rédige le compte rendu : résumé, décisions, actions, chiffres.</li>
        <li>Posez ensuite vos questions sur la réunion.</li></ol></div>`}`;
  $('#b-nouvelle').onclick = nouvelle;
  $('#q')?.addEventListener('input', e => { recherche = e.target.value; const p = e.target.selectionStart; accueil(); const i = $('#q'); i.focus(); i.setSelectionRange(p, p); });
  $('#vue').querySelector('.liste')?.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) ouvrir(reunions.find(x => x.id === b.dataset.id)); });
}

// ====================================================================== Nouvelle réunion : dictée ou texte collé
const Reco = window.SpeechRecognition || window.webkitSpeechRecognition;
let reco = null, recoOn = false, t0 = 0, minuteur = null, duree = 0;
function nouvelle() {
  duree = 0; $('#btn-retour').hidden = false; scrollTo(0, 0);
  $('#vue').innerHTML = `<h2 style="font-family:Georgia,serif;margin:0 0 14px">Nouvelle réunion</h2>
    <div class="champs"><label>Titre<input id="f-titre" maxlength="120" placeholder="RDV fournisseur boissons"></label>
      <label>Modèle de compte rendu<select id="f-modele">${Object.entries(MODELES).map(([k, v]) => `<option value="${k}">${esc(v.n)}</option>`).join('')}</select></label></div>
    <label>Participants<input id="f-qui" maxlength="300" placeholder="Moi, Karim (commercial)…"></label>
    <label class="accord"><input id="f-ok" type="checkbox"> J'ai prévenu les personnes présentes que je prends des notes et qu'un compte rendu sera rédigé.
      <small>Obligatoire : on ne transcrit jamais quelqu'un à son insu.</small></label>
    <div class="enreg">
      <div class="enreg-barre"><button class="btn micro" id="b-micro" type="button" disabled><span class="point"></span><span id="micro-txt">${Reco ? 'Dicter en direct' : 'Dictée indisponible ici'}</span></button>
        <span class="chrono" id="chrono">00:00</span><div class="onde" id="onde" aria-hidden="true">${'<i></i>'.repeat(18)}</div></div>
      <label for="tr">Transcription <span style="font-weight:400;color:var(--f-gris)">(modifiable, vous pouvez aussi coller un texte)</span></label>
      <textarea id="tr" maxlength="200000" placeholder="La transcription apparaît ici pendant que vous parlez…\n\nOu collez ici la transcription de l'app Dictaphone de votre téléphone."></textarea>
      <div class="direct" id="direct"></div>
      <p class="note">${Reco ? 'La dictée en direct passe par le service de reconnaissance vocale de votre navigateur (Apple ou Google). Pour que rien ne quitte le téléphone, enregistrez plutôt avec l\'app Dictaphone de l\'iPhone, qui transcrit sur l\'appareil, puis collez le texte ici.'
        : 'Ce navigateur ne propose pas la dictée : enregistrez avec l\'app Dictaphone de votre téléphone (elle transcrit sur l\'appareil), puis collez le texte ici.'}</p>
    </div>
    <button class="btn primary rediger" id="b-rediger" disabled>Rédiger le compte rendu</button>
    <div class="erreur" id="err-nouvelle"></div>`;
  const maj = () => { $('#b-rediger').disabled = !$('#f-ok').checked || $('#tr').value.trim().length < 40; $('#b-micro').disabled = !$('#f-ok').checked || !Reco; };
  $('#f-ok').onchange = maj; $('#tr').oninput = maj; maj();
  $('#b-micro').onclick = () => recoOn ? arreterDictee() : lancerDictee();
  $('#b-rediger').onclick = creer;
}
function onde(niveau) { document.querySelectorAll('#onde i').forEach(i => { i.style.height = (niveau ? 15 + Math.random() * 85 : 20) + '%'; }); }
function lancerDictee() {
  if (!Reco) return;
  reco = new Reco(); reco.lang = 'fr-FR'; reco.continuous = true; reco.interimResults = true;
  reco.onresult = e => {
    let provisoire = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) { const ta = $('#tr'); if (!ta) return; ta.value = (ta.value && !/\s$/.test(ta.value) ? ta.value + ' ' : ta.value) + t.trim(); ta.scrollTop = ta.scrollHeight; ta.dispatchEvent(new Event('input')); }
      else provisoire += t;
    }
    const d = $('#direct'); if (d) d.textContent = provisoire; onde(1);
  };
  reco.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { $('#err-nouvelle').textContent = 'Micro refusé : collez plutôt une transcription.'; arreterDictee(); } };
  reco.onend = () => { if (recoOn) { try { reco.start(); } catch { arreterDictee(); } } };   // la dictée s'arrête seule après un silence : on relance
  try { reco.start(); } catch { return; }
  recoOn = true; t0 = Date.now() - duree * 1000;
  minuteur = setInterval(() => { duree = Math.floor((Date.now() - t0) / 1000); const c = $('#chrono'); if (c) c.textContent = mmss(duree); }, 500);
  $('#b-micro').classList.add('on'); $('#micro-txt').textContent = 'Arrêter';
}
function arreterDictee() {
  if (!recoOn) return;
  recoOn = false; clearInterval(minuteur);
  try { reco?.stop(); } catch { /* déjà arrêtée */ }
  const b = $('#b-micro'); if (b) { b.classList.remove('on'); $('#micro-txt').textContent = 'Dicter en direct'; }
  const d = $('#direct'); if (d) d.textContent = ''; onde(0);
}
async function creer() {
  arreterDictee();
  const ligne = { owner_id: moi.owner, titre: $('#f-titre').value.trim(), modele: $('#f-modele').value, participants: $('#f-qui').value.trim(),
    personnes_prevenues: $('#f-ok').checked, transcription: $('#tr').value.trim(), duree_s: duree };
  $('#b-rediger').disabled = true;
  const r = await sb.from('verbatim_reunions').insert(ligne).select().single();
  if (r.error) { $('#err-nouvelle').textContent = traduire(r.error.message); $('#b-rediger').disabled = false; return; }
  reunions.unshift(r.data);
  ouvrir(r.data); rediger(r.data);
}

// ====================================================================== IA (Worker gratuit « brigade-ia »)
async function demanderIA(consigne) {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) throw new Error('Session expirée, reconnectez-vous.');
  let r;
  try {
    r = await fetch(CONFIG.iaUrl || `${CONFIG.supabaseUrl}/functions/v1/brigade-ia`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ prompt: consigne, images: [] }),
    });
  } catch { throw new Error('Pas de connexion internet.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'L\'assistant ne répond pas pour le moment, réessayez.');
  return String(j.texte || '').trim();
}
function lireJson(t) {
  t = t.replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(t); } catch { /* texte autour */ }
  const i = t.indexOf('{'), k = t.lastIndexOf('}');
  if (i >= 0 && k > i) { try { return JSON.parse(t.slice(i, k + 1)); } catch { /* illisible */ } }
  throw new Error('Réponse de l\'assistant illisible, réessayez.');
}
const extrait = t => t.length > 48000 ? t.slice(0, 48000) + '\n[… transcription coupée, trop longue …]' : t;
function consigneCR(m) {
  return `Tu es l'assistant de compte rendu d'un restaurateur lyonnais (restaurant Les Petits Potins). Voici la transcription brute (dictée automatique, avec des erreurs possibles) d'un ${(MODELES[m.modele] || MODELES.libre).n.toLowerCase()}.
Titre : ${m.titre || '(aucun)'}
Participants : ${m.participants || '(non précisés)'}
Date : ${dateFr(m.cree_le)}
Consigne : ${(MODELES[m.modele] || MODELES.libre).f}
Rédige en français un compte rendu fidèle. N'invente rien : si une information n'est pas dans la transcription, ne la mets pas. Corrige les fautes évidentes de dictée.
Réponds UNIQUEMENT avec un JSON de cette forme :
{"titre":"titre court si aucun titre n'est fourni, sinon reprends-le","resume":"3 à 5 phrases","points":["points clés"],"decisions":["décisions prises"],"actions":[{"quoi":"...","qui":"... ou vide","quand":"... ou vide"}],"chiffres":[{"valeur":"ex. 12 € HT","contexte":"ex. prix du fût de 30 L"}],"questions":["points restés en suspens"],"suggestions":["3 questions courtes qu'on pourrait poser sur cette réunion"]}

TRANSCRIPTION :
"""
${extrait(m.transcription)}
"""`;
}
async function rediger(m) {
  const zone = $('#t-cr');
  if (zone) zone.innerHTML = '<div class="attente"><span class="spinner"></span>Rédaction du compte rendu…</div>';
  try {
    const cr = lireJson(await demanderIA(consigneCR(m)));
    const champs = { compte_rendu: cr, actions_faites: {} };
    if (!m.titre && cr.titre) champs.titre = String(cr.titre).slice(0, 120);
    await sauver(m, champs);
    if (cur?.id === m.id) dessinerReunion();
  } catch (e) {
    if (cur?.id !== m.id) return;
    $('#t-cr').innerHTML = `<p class="erreur">${esc(e.message)}</p><button class="btn primary" id="b-reessayer">Réessayer</button>`;
    $('#b-reessayer').onclick = () => rediger(m);
  }
}

// ====================================================================== Fiche d'une réunion
let onglet = 'cr';
function ouvrir(m) { cur = m; onglet = 'cr'; $('#btn-retour').hidden = false; scrollTo(0, 0); dessinerReunion(); if (!m.compte_rendu) rediger(m); }
const ul = a => a?.length ? '<ul>' + a.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : '';
function texteCR(m) {
  const c = m.compte_rendu || {}, L = [(m.titre || 'Réunion') + ' — ' + dateFr(m.cree_le)];
  if (m.participants) L.push('Participants : ' + m.participants);
  L.push('', 'Résumé', c.resume || '');
  const sec = (t, a) => { if (a?.length) { L.push('', t); a.forEach(x => L.push('- ' + x)); } };
  sec('Points clés', c.points); sec('Décisions', c.decisions);
  if (c.actions?.length) { L.push('', 'Actions'); c.actions.forEach(a => L.push('- ' + a.quoi + (a.qui ? ' (' + a.qui + ')' : '') + (a.quand ? ' — ' + a.quand : ''))); }
  if (c.chiffres?.length) { L.push('', 'Chiffres cités'); c.chiffres.forEach(f => L.push('- ' + f.valeur + ' : ' + f.contexte)); }
  sec('En suspens', c.questions);
  return L.join('\n');
}
function dessinerReunion() {
  const m = cur; if (!m) return;
  const c = m.compte_rendu;
  $('#vue').innerHTML = `<div class="entete-r"><small>${esc(dateFr(m.cree_le))} · ${esc(MODELES[m.modele]?.n || 'Réunion')}${m.duree_s ? ' · ' + Math.max(1, Math.round(m.duree_s / 60)) + ' min' : ''}</small>
      <h2>${esc(m.titre || 'Sans titre')}</h2>${m.participants ? `<small>Avec ${esc(m.participants)}</small>` : ''}</div>
    <div class="onglets-r" role="tablist">${[['cr', 'Compte rendu'], ['tx', 'Transcription'], ['qa', 'Questions']].map(([k, n]) => `<button role="tab" data-o="${k}" aria-selected="${onglet === k}">${n}</button>`).join('')}</div>
    <div id="t-cr" ${onglet === 'cr' ? '' : 'hidden'}>${c ? `<p class="resume">${esc(c.resume || '')}</p>
      ${c.points?.length ? `<div class="vb-bloc"><h3>Points clés</h3>${ul(c.points)}</div>` : ''}
      ${c.decisions?.length ? `<div class="vb-bloc"><h3>Décisions</h3>${ul(c.decisions)}</div>` : ''}
      ${c.actions?.length ? `<div class="vb-bloc"><h3>Actions</h3><ul class="actions-l">${c.actions.map((a, i) => `<li class="${m.actions_faites?.[i] ? 'fait' : ''}"><input type="checkbox" data-a="${i}" ${m.actions_faites?.[i] ? 'checked' : ''} aria-label="Fait"><span>${esc(a.quoi)}<small>${esc([a.qui, a.quand].filter(Boolean).join(' · '))}</small></span></li>`).join('')}</ul></div>` : ''}
      ${c.chiffres?.length ? `<div class="vb-bloc"><h3>Chiffres cités</h3><div class="chiffres">${c.chiffres.map(f => `<div><b>${esc(f.valeur)}</b>${esc(f.contexte)}</div>`).join('')}</div></div>` : ''}
      ${c.questions?.length ? `<div class="vb-bloc"><h3>En suspens</h3>${ul(c.questions)}</div>` : ''}
      <div class="outils"><button class="btn primary" id="b-envoyer">✉️ Envoyer par e-mail</button><button class="btn" id="b-copier">Copier</button>${navigator.share ? '<button class="btn" id="b-partager">Partager</button>' : ''}<button class="btn" id="b-imprimer">Imprimer / PDF</button></div>
      <p class="note">Rédigé par une IA à partir de la transcription : relisez avant de vous y fier ou de l'envoyer.</p>`
      : '<div class="attente"><span class="spinner"></span>Rédaction du compte rendu…</div>'}</div>
    <div id="t-tx" ${onglet === 'tx' ? '' : 'hidden'}><div class="outils" style="margin:0 0 12px"><button class="btn" id="b-copier-tx">Copier la transcription</button></div><pre class="texte">${esc(m.transcription)}</pre></div>
    <div id="t-qa" ${onglet === 'qa' ? '' : 'hidden'}>
      <div class="idees">${(c?.suggestions?.length ? c.suggestions : ['Quels prix ont été annoncés ?', 'Qu\'est-ce que je dois faire après ce rendez-vous ?', 'Résume en 3 lignes pour mon associé']).map(s => `<button type="button">${esc(s)}</button>`).join('')}</div>
      <div class="fil" id="fil">${(m.questions || []).map(x => `<div class="msg ${x.r === 'u' ? 'moi' : 'ia'}">${esc(x.t)}</div>`).join('')}</div>
      <form class="demande" id="f-demande"><input id="i-demande" maxlength="500" placeholder="Quel prix a été annoncé pour…" aria-label="Votre question"><button class="btn primary">Demander</button></form></div>
    <div class="outils bas"><button class="btn" id="b-refaire">Rédiger à nouveau</button><button class="btn danger" id="b-suppr">Supprimer</button></div>`;
  const v = $('#vue');
  v.querySelector('.onglets-r').onclick = e => { const b = e.target.closest('[data-o]'); if (!b) return; onglet = b.dataset.o; dessinerReunion(); };
  v.querySelector('#t-cr').onchange = async e => {
    const i = e.target.dataset?.a; if (i == null) return;
    const f = { ...(m.actions_faites || {}), [i]: e.target.checked };
    if (await sauver(m, { actions_faites: f })) e.target.closest('li').classList.toggle('fait', e.target.checked);
  };
  const copier = async t => { try { await navigator.clipboard.writeText(t); toast('Copié'); } catch { toast('Copie impossible ici', 'err'); } };
  $('#b-copier')?.addEventListener('click', () => copier(texteCR(m)));
  $('#b-envoyer')?.addEventListener('click', () => envoyer(m));
  if ((m.envois || []).length) $('#b-envoyer')?.insertAdjacentHTML('afterend', `<span class="note" style="align-self:center">Déjà envoyé ${m.envois.length} fois, dernier envoi le ${esc(dateFr(m.envois[m.envois.length - 1].le))}</span>`);
  $('#b-partager')?.addEventListener('click', () => navigator.share({ title: m.titre || 'Compte rendu', text: texteCR(m) }).catch(() => {}));
  $('#b-imprimer')?.addEventListener('click', () => print());
  $('#b-copier-tx').onclick = () => copier(m.transcription);
  $('#b-refaire').onclick = () => { onglet = 'cr'; dessinerReunion(); rediger(m); };
  $('#b-suppr').onclick = async () => {
    if (!(await confirmer('Supprimer définitivement cette réunion (compte rendu et transcription) ?', { ok: 'Supprimer', danger: true }))) return;
    const r = await sb.from('verbatim_reunions').delete().eq('id', m.id);
    if (r.error) return toast(traduire(r.error.message), 'err');
    reunions = reunions.filter(x => x.id !== m.id); toast('Réunion supprimée'); accueil();
  };
  v.querySelector('.idees').onclick = e => { const b = e.target.closest('button'); if (b) demander(b.textContent); };
  $('#f-demande').onsubmit = e => { e.preventDefault(); demander($('#i-demande').value); };
}
// ====================================================================== Envoi du compte rendu par e-mail
// Le message part de la messagerie du gérant (lien mailto:) : gratuit, et c'est bien lui l'expéditeur.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
async function envoyer(m) {
  let dest = { salaries: [], fournisseurs: [] };
  try { dest = await rpc('verbatim_destinataires'); } catch { /* base pas à jour : adresse libre seulement */ }
  const entretien = m.modele === 'entretien';
  const choisis = new Set();
  const ligne = (type, x) => x.email
    ? `<label class="dest"><input type="checkbox" data-mail="${esc(x.email)}"> <span><b>${esc(x.nom)}</b><small>${esc(x.email)}${x.poste ? ' · ' + esc(x.poste) : ''}</small></span></label>`
    : `<div class="dest sans"><span><b>${esc(x.nom)}</b><small>Pas d'e-mail enregistré</small></span><button type="button" class="btn petit" data-ajout-mail="${esc(x.id)}" data-nom="${esc(x.nom)}">Ajouter</button></div>`;
  const md = modale(`<h2>Envoyer le compte rendu</h2>
    ${entretien ? '<p class="note-av">Compte rendu d\'entretien d\'embauche : il contient des informations personnelles sur le candidat. Envoyez-le seulement aux personnes qui participent au recrutement.</p>' : ''}
    <div class="dest-liste">
      <h3>Salariés</h3>${dest.salaries.map(x => ligne('s', x)).join('') || '<p class="note">Aucun salarié.</p>'}
      ${entretien ? '' : `<h3>Fournisseurs <small>(de Brigade, avec un e-mail)</small></h3>${dest.fournisseurs.map(x => ligne('f', x)).join('') || '<p class="note">Aucun fournisseur avec un e-mail dans Brigade.</p>'}`}
    </div>
    <label>Autres adresses <small style="font-weight:400">(séparées par des virgules)</small><input id="d-libre" type="text" inputmode="email" autocomplete="email" placeholder="comptable@cabinet.fr"></label>
    <label class="accord" style="padding-left:48px"><input type="checkbox" id="d-tx"> Joindre aussi la transcription complète<small>Par défaut, seul le compte rendu est envoyé.</small></label>
    <p class="note">Votre messagerie s'ouvre avec le message prêt : vous le relisez et vous l'envoyez vous-même.</p>
    <div class="actions"><button class="btn" data-fermer>Annuler</button><button class="btn primary" id="d-ok">Préparer l'e-mail</button></div>`, { large: true });
  md.addEventListener('change', e => { const c = e.target.closest('[data-mail]'); if (c) c.checked ? choisis.add(c.dataset.mail) : choisis.delete(c.dataset.mail); });
  md.addEventListener('click', async e => {
    const b = e.target.closest('[data-ajout-mail]'); if (!b) return;
    const mail = (prompt(`E-mail professionnel de ${b.dataset.nom} :`) || '').trim();
    if (!mail) return;
    if (!EMAIL.test(mail)) return toast('Adresse e-mail invalide.', 'err');
    try {
      await rpc('verbatim_email_salarie', { p_employe: b.dataset.ajoutMail, p_email: mail });
      b.closest('.dest').outerHTML = `<label class="dest"><input type="checkbox" data-mail="${esc(mail.toLowerCase())}" checked> <span><b>${esc(b.dataset.nom)}</b><small>${esc(mail.toLowerCase())}</small></span></label>`;
      choisis.add(mail.toLowerCase()); toast('E-mail enregistré (aussi dans Schedule)');
    } catch (ex) { toast(ex.message, 'err'); }
  });
  md.querySelector('#d-ok').onclick = async () => {
    const libres = md.querySelector('#d-libre').value.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    const mauvaises = libres.filter(x => !EMAIL.test(x));
    if (mauvaises.length) return toast('Adresse invalide : ' + mauvaises[0], 'err');
    const a = [...new Set([...choisis, ...libres.map(x => x.toLowerCase())])];
    if (!a.length) return toast('Choisissez au moins un destinataire.', 'err');
    let corps = texteCR(m) + (md.querySelector('#d-tx').checked ? '\n\n— Transcription —\n' + m.transcription : '') + '\n\n(Compte rendu rédigé avec l\'aide d\'une IA à partir des notes de la réunion.)';
    const sujet = 'Compte rendu : ' + (m.titre || 'réunion') + ' du ' + new Date(m.cree_le).toLocaleDateString('fr-FR');
    let coupe = false;
    if (encodeURIComponent(corps).length > 7000) {      // les messageries refusent les liens trop longs : on copie le texte complet
      try { await navigator.clipboard.writeText(corps); } catch { /* copie impossible */ }
      corps = texteCR(m).slice(0, 1500) + '\n\n[… le compte rendu complet est copié : collez-le ici]'; coupe = true;
    }
    location.href = `mailto:${a.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(sujet)}&body=${encodeURIComponent(corps)}`;
    md.fermer();
    await sauver(m, { envois: [...(m.envois || []), { le: new Date().toISOString(), a }] });
    toast(coupe ? 'Messagerie ouverte : le texte complet est copié, collez-le dans le message.' : 'Messagerie ouverte : relisez puis envoyez.');
    if (cur?.id === m.id) dessinerReunion();
  };
}

async function demander(q) {
  q = q.trim(); const m = cur; if (!q || !m) return;
  const qa = [...(m.questions || []), { r: 'u', t: q }];
  m.questions = qa; dessinerReunion();
  const fil = $('#fil'), boite = document.createElement('div');
  boite.className = 'msg ia'; boite.textContent = '…'; fil.append(boite);
  const hist = qa.slice(-7, -1).map(x => (x.r === 'u' ? 'Question : ' : 'Réponse : ') + x.t).join('\n');
  try {
    const t = await demanderIA(`Tu réponds aux questions d'un restaurateur sur une de ses réunions, uniquement à partir de la transcription ci-dessous. Si la réponse n'y est pas, dis-le simplement. Réponds en français, court et concret, en texte simple sans markdown ni JSON.

Réunion : ${m.titre || '?'} (${dateFr(m.cree_le)}), participants : ${m.participants || '?'}

TRANSCRIPTION :
"""
${extrait(m.transcription)}
"""

${hist ? 'Échanges précédents :\n' + hist + '\n\n' : ''}Question : ${q}`);
    await sauver(m, { questions: [...qa, { r: 'a', t: t.slice(0, 4000) }] });
    if (cur?.id === m.id) dessinerReunion();
  } catch (e) {
    boite.textContent = e.message;
    m.questions = qa.slice(0, -1);
  }
}

sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') ecran('#ecran-login'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
demarrer();
