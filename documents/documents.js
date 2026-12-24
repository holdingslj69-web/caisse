// Documents — la GED du Bistrot : factures fournisseurs (rangées automatiquement par Brigade) et tous les autres documents.
// Classement par fournisseur, date, type, numéro ; recherche par mot ; aperçu du fichier d'origine.
// Base : supabase/ged_v1.sql (factures gardées 10 ans, fichier jamais modifié). Ne dépend pas de la caisse.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, esc, toast, confirmer, modale } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';
import { gedMoi, gedClasser, gedUrl, formatDe } from '../js/ged.js';
import { vueAPayer, vueFournisseurs } from './fournisseurs.js';

const $ = s => document.querySelector(s);
const TYPES = { facture: '🧾 Facture', avoir: '↩︎ Avoir', bl: '📦 Bon de livraison', ndf: '🎫 Note de frais', devis: '📝 Devis', contrat: '📑 Contrat', releve: '📊 Relevé', administratif: '🏛️ Administratif', autre: '📄 Autre' };
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const eur = n => n == null ? '' : Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const dateFr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
const jourDe = x => x.date_doc || x.cree_le.slice(0, 10);
const lireNombre = v => { const x = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(x) ? Math.round(x * 100) / 100 : null; };

let moi = null, resume = null, docs = [], filtre = { texte: '', type: '', fournisseur: '', annee: '', aClasser: false }, vue = 'liste', aOuvrir = null;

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
  try { moi = await gedMoi(); }
  catch (e) {
    ecran('#ecran-login'); $('#btn-sortir').hidden = false;
    $('#login-erreur').textContent = /ged_moi/.test(e.message) ? 'Les Documents ne sont pas encore installés dans la base : exécuter supabase/ged_v1.sql.' : e.message;
    return;
  }
  ecran('#ecran-app');
  brancherMenuApplis('#logo-applis', 'documents');
  const p = new URLSearchParams(location.search);
  if (p.get('fournisseur')) filtre.fournisseur = p.get('fournisseur');
  if (['payer', 'fournisseurs'].includes(p.get('vue'))) vue = p.get('vue');
  await charger();
  if (p.get('doc')) { const d = docs.find(x => x.id === p.get('doc')); if (d) fiche(d); }
}
async function charger() {
  [resume, docs] = await Promise.all([rpc('ged_resume'), rpc('ged_chercher', { p_texte: filtre.texte, p_type: filtre.type, p_fournisseur: filtre.fournisseur, p_annee: filtre.annee ? Number(filtre.annee) : null, p_limite: 1000 })]);
  moi.a_classer = (await rpc('ged_moi')).a_classer;
  dessiner();
}

// ====================================================================== Liste, filtres, classement par fournisseur
const onglets = () => `<div class="choix ged-onglets" role="tablist">${[['liste', 'Documents'], ['payer', 'À payer'], ['fournisseurs', 'Fournisseurs']].map(([k, t]) => `<button role="tab" aria-selected="${vue === k}" data-vue="${k}" class="${vue === k ? 'actif' : ''}">${t}</button>`).join('')}</div>`;
async function ouvrirDoc(id) {
  let d = docs.find(x => x.id === id);
  if (!d) d = (await sb.from('ged_documents').select('*').eq('id', id).maybeSingle()).data;
  d ? fiche(d) : toast('Document introuvable.', 'err');
}
function voirDocs(nom) { filtre = { texte: '', type: '', fournisseur: nom, annee: '', aClasser: false }; vue = 'liste'; charger(); }
function dessiner() {
  if (vue !== 'liste') {
    $('#vue').innerHTML = `${onglets()}<div id="sous-vue"><div class="spinner"></div></div>`;
    $('#vue').onclick = e => { const b = e.target.closest('[data-vue]'); if (b) { vue = b.dataset.vue; charger(); } };
    const o = aOuvrir; aOuvrir = null;
    return vue === 'payer' ? vueAPayer($('#sous-vue'), { ouvrirDoc, fournisseur: x => { aOuvrir = x; vue = 'fournisseurs'; dessiner(); } }) : vueFournisseurs($('#sous-vue'), { voirDocs, ouvrir: o });
  }
  const liste = filtre.aClasser ? docs.filter(d => !d.fournisseur && ['facture', 'avoir', 'bl'].includes(d.type)) : docs;
  const mo = Math.round((resume.octets || 0) / 1048576);
  $('#vue').innerHTML = `${onglets()}
    <div class="ged-recherche"><input id="q" type="search" placeholder="Rechercher : fournisseur, n° de facture, produit, mot…" value="${esc(filtre.texte)}" aria-label="Rechercher"></div>
    <div class="ged-filtres">
      <select id="f-type" aria-label="Type"><option value="">Tous les types</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${filtre.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select id="f-four" aria-label="Fournisseur"><option value="">Tous les fournisseurs</option>${(resume.fournisseurs || []).map(f => `<option ${filtre.fournisseur === f.nom ? 'selected' : ''}>${esc(f.nom)}</option>`).join('')}</select>
      <select id="f-annee" aria-label="Année"><option value="">Toutes les années</option>${(resume.annees || []).map(a => `<option ${String(filtre.annee) === String(a) ? 'selected' : ''}>${a}</option>`).join('')}</select>
    </div>
    ${moi.a_classer ? `<button class="ged-alerte ${filtre.aClasser ? 'actif' : ''}" id="b-a-classer">📥 ${moi.a_classer} document${moi.a_classer > 1 ? 's' : ''} à classer (fournisseur manquant)${filtre.aClasser ? ' · voir tout' : ''}</button>` : ''}
    <p class="ged-total">${resume.total} document${resume.total > 1 ? 's' : ''} · ${mo} Mo utilisés (1 Go gratuit)${liste.length !== resume.total ? ` · ${liste.length} affiché${liste.length > 1 ? 's' : ''}` : ''}</p>
    ${listeHtml(liste)}
    ${!resume.total ? `<div class="ged-vide"><h2>Rien encore</h2><p>Les factures importées dans <b>Brigade</b> arrivent ici toutes seules, rangées par fournisseur et par date.</p><p>Pour un autre document (contrat, devis, courrier, relevé…), touchez <b>＋ Ajouter</b>.</p></div>` : ''}`;
  let minuterie;
  $('#q').oninput = e => { clearTimeout(minuterie); minuterie = setTimeout(async () => { filtre.texte = e.target.value; const p = e.target.selectionStart; await charger(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); }, 300); };
  $('#f-type').onchange = e => { filtre.type = e.target.value; charger(); };
  $('#f-four').onchange = e => { filtre.fournisseur = e.target.value; charger(); };
  $('#f-annee').onchange = e => { filtre.annee = e.target.value; charger(); };
  $('#b-a-classer')?.addEventListener('click', () => { filtre.aClasser = !filtre.aClasser; dessiner(); });
  $('#vue').onclick = e => {   // une seule écoute : sinon une fiche s'ouvrait plusieurs fois
    const b = e.target.closest('[data-vue]'); if (b) { vue = b.dataset.vue; return dessiner(); }
    const l = e.target.closest('[data-doc]'); if (l) return fiche(docs.find(d => d.id === l.dataset.doc));
  };
}
function ligneDoc(d) {
  return `<button class="ged-ligne" data-doc="${d.id}"><span class="ic">${(TYPES[d.type] || '📄').split(' ')[0]}</span>
    <span class="nm"><b>${esc(d.fournisseur || d.titre || d.nom_fichier || 'À classer')}</b><small>${esc([TYPES[d.type]?.slice(3), d.numero && 'n° ' + d.numero, dateFr(jourDe(d))].filter(Boolean).join(' · '))}</small></span>
    <span class="dr">${d.montant_ht != null ? `<b>${eur(d.montant_ht)}</b><small>HT</small>` : d.montant_ttc != null ? `<b>${eur(d.montant_ttc)}</b><small>TTC</small>` : ''}
      <span class="badges">${d.format ? `<i>${esc(d.format)}</i>` : ''}${d.source === 'brigade' ? '<i class="b">Brigade</i>' : ''}</span></span></button>`;
}
function listeHtml(liste) {
  if (!liste.length) return resume.total ? '<p class="ged-total">Aucun document ne correspond.</p>' : '';
  let html = '', mois = '';
  for (const d of liste) {
    const j = jourDe(d), m = j.slice(0, 7);
    if (m !== mois) { mois = m; html += `<h3 class="ged-mois">${MOIS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}</h3>`; }
    html += ligneDoc(d);
  }
  return `<div class="ged-liste">${html}</div>`;
}
// ====================================================================== Fiche d'un document : aperçu + classement
async function fiche(d) {
  if (!d) return;
  const comptable = ['facture', 'avoir'].includes(d.type);
  const m = modale(`<div class="ged-fiche">
    <div class="ged-apercu" id="apercu"><div class="spinner"></div></div>
    <form id="f-doc" class="ged-form">
      <h2>${esc(d.fournisseur || d.nom_fichier || 'Document')}</h2>
      <label>Type<select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${d.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Fournisseur ou émetteur<input name="fournisseur" maxlength="120" value="${esc(d.fournisseur)}" list="l-fours"></label>
      <datalist id="l-fours">${(resume.fournisseurs || []).map(f => `<option value="${esc(f.nom)}">`).join('')}</datalist>
      <div class="deux"><label>Date<input type="date" name="date_doc" value="${esc(d.date_doc || '')}"></label><label>Numéro<input name="numero" maxlength="80" value="${esc(d.numero)}"></label></div>
      <div class="deux"><label>Montant HT<input name="montant_ht" inputmode="decimal" value="${d.montant_ht ?? ''}"></label><label>Montant TTC<input name="montant_ttc" inputmode="decimal" value="${d.montant_ttc ?? ''}"></label></div>
      <label>Titre <small>(facultatif)</small><input name="titre" maxlength="160" value="${esc(d.titre)}" placeholder="Contrat d'entretien hotte"></label>
      <label>Mots-clés <small>(pour le retrouver)</small><input name="mots" maxlength="4000" value="${esc(d.mots)}" placeholder="hotte, entretien, annuel"></label>
      <p class="ged-meta">${esc(d.nom_fichier)} · ${Math.max(1, Math.round(d.taille / 1024))} Ko · ${esc(d.format)} · rangé le ${new Date(d.cree_le).toLocaleDateString('fr-FR')} par ${esc(d.cree_par || '—')}${d.source === 'brigade' ? ' depuis Brigade' : ''}</p>
      ${comptable ? `<p class="ged-meta">🔒 Pièce comptable : gardée 10 ans, jusqu'au ${dateFr(new Date(new Date(jourDe(d) + 'T12:00:00').setFullYear(new Date(jourDe(d) + 'T12:00:00').getFullYear() + 10)).toISOString().slice(0, 10))}. Le fichier d'origine ne se modifie pas.</p>` : ''}
      <div class="actions">${comptable ? '' : '<button type="button" class="btn danger" id="b-suppr">Supprimer</button>'}<span class="espace"></span>
        <a class="btn" id="b-ouvrir" target="_blank" rel="noopener">Ouvrir</a>${d.brigade_facture_id ? '<a class="btn" href="../brigade/#factures">Voir dans Brigade</a>' : ''}<button class="btn primary">Enregistrer</button></div>
    </form></div>`, { large: true });
  try {
    const url = await gedUrl(d.chemin);
    m.querySelector('#b-ouvrir').href = url;
    const a = m.querySelector('#apercu');
    if (/^image\//.test(d.mime) || /^Photo$/.test(d.format)) a.innerHTML = `<img src="${esc(url)}" alt="Aperçu du document">`;
    else if (d.mime === 'application/pdf' || /\.pdf$/i.test(d.nom_fichier)) a.innerHTML = `<iframe src="${esc(url)}" title="Aperçu du document"></iframe>`;
    else if (/xml/.test(d.mime) || /\.xml$/i.test(d.nom_fichier)) { const t = await fetch(url).then(r => r.text()); a.innerHTML = `<pre>${esc(t.slice(0, 20000))}</pre>`; }
    else a.innerHTML = '<p class="ged-meta">Pas d\'aperçu : touchez « Ouvrir ».</p>';
  } catch (e) { m.querySelector('#apercu').innerHTML = `<p class="erreur">${esc(e.message)}</p>`; }
  m.querySelector('#f-doc').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const champs = { type: f.type.value, fournisseur: f.fournisseur.value.trim(), date_doc: f.date_doc.value || null, numero: f.numero.value.trim(),
      montant_ht: lireNombre(f.montant_ht.value), montant_ttc: lireNombre(f.montant_ttc.value), titre: f.titre.value.trim(), mots: f.mots.value.trim() };
    const r = await sb.from('ged_documents').update(champs).eq('id', d.id);
    if (r.error) return toast(traduire(r.error.message), 'err');
    m.fermer(); toast('Classement enregistré ✓'); charger();
  };
  m.querySelector('#b-suppr')?.addEventListener('click', async () => {
    if (!(await confirmer('Supprimer définitivement ce document et son fichier ?', { ok: 'Supprimer', danger: true }))) return;
    const s = await sb.storage.from('ged').remove([d.chemin]);
    if (s.error) return toast(traduire(s.error.message), 'err');
    const r = await sb.from('ged_documents').delete().eq('id', d.id);
    if (r.error) return toast(traduire(r.error.message), 'err');
    m.fermer(); toast('Document supprimé'); charger();
  });
}

// ====================================================================== Ajout de documents
// Facture électronique XML (UBL ou CII) : fournisseur, date, numéro et montants lus directement dans le fichier.
function lireXml(texte) {
  try {
    const x = new DOMParser().parseFromString(texte, 'application/xml');
    const t = (...noms) => { for (const n of noms) { const e = x.getElementsByTagNameNS('*', n)[0]; if (e?.textContent.trim()) return e.textContent.trim(); } return ''; };
    const racine = x.documentElement?.localName;
    if (racine === 'CrossIndustryInvoice') {
      const vendeur = x.getElementsByTagNameNS('*', 'SellerTradeParty')[0];
      const nom = vendeur ? [...vendeur.children].find(c => c.localName === 'Name')?.textContent.trim() : '';
      const ds = t('DateTimeString');
      return { type: t('TypeCode') === '381' ? 'avoir' : 'facture', fournisseur: nom || '', numero: [...(x.getElementsByTagNameNS('*', 'ExchangedDocument')[0]?.children || [])].find(c => c.localName === 'ID')?.textContent.trim() || '',
        date_doc: /^\d{8}$/.test(ds) ? `${ds.slice(0, 4)}-${ds.slice(4, 6)}-${ds.slice(6, 8)}` : null, montant_ht: lireNombre(t('TaxBasisTotalAmount')), montant_ttc: lireNombre(t('GrandTotalAmount')), format: 'CII' };
    }
    if (racine === 'Invoice' || racine === 'CreditNote') {
      const sup = x.getElementsByTagNameNS('*', 'AccountingSupplierParty')[0];
      const nom = sup ? (sup.getElementsByTagNameNS('*', 'RegistrationName')[0] || sup.getElementsByTagNameNS('*', 'Name')[0])?.textContent.trim() : '';
      return { type: racine === 'CreditNote' ? 'avoir' : 'facture', fournisseur: nom || '', numero: [...x.documentElement.children].find(c => c.localName === 'ID')?.textContent.trim() || '',
        date_doc: t('IssueDate').slice(0, 10) || null, echeance: /^\d{4}-\d{2}-\d{2}/.test(t('DueDate')) ? t('DueDate').slice(0, 10) : null, montant_ht: lireNombre(t('TaxExclusiveAmount')), montant_ttc: lireNombre(t('TaxInclusiveAmount', 'PayableAmount')), format: 'UBL' };
    }
  } catch { /* pas une facture électronique */ }
  return null;
}
$('#fichiers').addEventListener('change', async e => {
  const liste = [...e.target.files].slice(0, 30); e.target.value = '';
  if (!liste.length) return;
  const m = modale(`<h2>Ajouter ${liste.length} document${liste.length > 1 ? 's' : ''}</h2>
    <p class="ged-meta">Les factures d'achat de marchandises passent de préférence par <b>Brigade</b> : il lit les prix et les range ici tout seul.</p>
    <form class="ged-form" id="f-ajout">
      <label>Type<select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Fournisseur ou émetteur <small>(vide si différent pour chaque fichier)</small><input name="fournisseur" maxlength="120" list="l-fours2"></label>
      <datalist id="l-fours2">${(resume.fournisseurs || []).map(f => `<option value="${esc(f.nom)}">`).join('')}</datalist>
      <label>Mots-clés <small>(facultatif)</small><input name="mots" maxlength="400"></label>
      <p class="ged-meta">Les factures électroniques XML (UBL, CII) sont lues : fournisseur, date, numéro et montants remplis tout seuls.</p>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Ranger</button></div>
    </form>`);
  m.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    const f = ev.target, commun = { type: f.type.value, fournisseur: f.fournisseur.value.trim(), mots: f.mots.value.trim(), source: 'import' };
    m.fermer();
    let ok = 0, deja = 0, erreurs = 0;
    for (const fichier of liste) {
      try {
        const lu = /xml/.test(fichier.type) || /\.xml$/i.test(fichier.name) ? lireXml(await fichier.text()) : null;
        const meta = { ...commun, ...(lu || {}), format: lu?.format || formatDe(fichier) };
        if (commun.fournisseur && !lu?.fournisseur) meta.fournisseur = commun.fournisseur;
        const r = await gedClasser(fichier, meta);
        r.deja ? deja++ : ok++;
      } catch (ex) { erreurs++; toast(`${fichier.name} : ${ex.message}`, 'err'); }
    }
    toast([ok && `${ok} rangé${ok > 1 ? 's' : ''} ✓`, deja && `${deja} déjà présent${deja > 1 ? 's' : ''}`, erreurs && `${erreurs} en erreur`].filter(Boolean).join(' · '));
    charger();
  };
});

sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') ecran('#ecran-login'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
demarrer();
