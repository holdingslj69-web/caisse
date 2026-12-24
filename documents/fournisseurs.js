// Documents › À payer et Fournisseurs. Calculs dans la base (supabase/ged_v2.sql) ; fiches partagées avec Brigade.
// Aucun paiement n'est fait ici et aucun RIB n'est gardé.
import { memo } from '../js/memo.js';
import { rpc, esc, toast, confirmer, modale } from '../js/outils.js';

const JOURS = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];
export const FAMILLES = { '': 'À choisir', viande: 'Viande fraîche', perissable: 'Produits frais (légumes, poisson, crèmerie, charcuterie…)', alcool: 'Alcools forts (plus de 18°)', autre: 'Autre (épicerie, vin, bière, matériel, services…)' };
const LEGAL = { viande: '20 jours après la livraison', perissable: '30 jours après la fin de la décade (dizaine de jours) de livraison', alcool: '30 jours après la fin du mois de livraison', autre: '60 jours après la facture, ou 45 jours fin de mois' };
const BASES = { facture: 'après la date de la facture', fin_mois: 'après la fin du mois', jours_fin_mois: 'puis fin du mois', decade: 'après la fin de la décade' };
const MODES = { '': 'À choisir', virement: 'Virement', prelevement: 'Prélèvement automatique', cheque: 'Chèque', carte: 'Carte', comptant: 'Payé tout de suite' };
const ORIGINE = { main: 'date fixée par toi', fournisseur: 'délai du fournisseur', facture: 'lue sur la facture', defaut: '30 jours par défaut', comptant: 'payé tout de suite' };
const eur = n => Number(n || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const dateFr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const jours = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
const montant = f => f.ttc != null ? `<b>${eur(f.ttc)}</b><small>TTC</small>` : f.ht != null ? `<b>${eur(f.ht)}</b><small>HT</small>` : '<small>montant à lire</small>';
const somme = l => l.reduce((t, f) => t + Number(f.ttc ?? f.ht ?? 0), 0);
const isoAuj = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const numJour = () => (new Date(isoAuj() + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
export const pasInstalle = e => /ged_(a_payer|fournisseurs|payer|echeance_fixer|fournisseur_enregistrer)/.test(e.message);
const aInstaller = '<div class="ged-vide"><h2>Il reste une étape</h2><p>Lancer le script <b>ged_v2.sql</b> dans Supabase (SQL Editor, puis Run). Cet écran s\'ouvrira ensuite.</p></div>';

// ====================================================================== À payer
export async function vueAPayer(el, { ouvrirDoc, fournisseur }) {
  let D;
  try { D = await rpc('ged_a_payer'); } catch (e) { el.innerHTML = pasInstalle(e) ? aInstaller : `<p class="erreur">${esc(e.message)}</p>`; return; }
  const F = D.factures.filter(f => f.type === 'facture'), dues = F.filter(f => !f.paye_le), suivies = dues.filter(f => jours(f.recue_le, f.echeance) >= -30), anciennes = dues.filter(f => !suivies.includes(f));
  const n = f => jours(D.jour, f.echeance), retard = suivies.filter(f => n(f) < 0), sem = suivies.filter(f => n(f) >= 0 && n(f) <= 7), tard = suivies.filter(f => n(f) > 7);
  const avoirs = D.factures.filter(f => f.type === 'avoir' && !f.paye_le), payees = F.filter(f => f.paye_le && f.origine !== 'comptant');
  const sansDelai = [...new Set(suivies.filter(f => f.origine === 'defaut').map(f => f.fournisseur))];
  const quand = f => { const k = n(f); return k < 0 ? `${-k} jour${k < -1 ? 's' : ''} de retard` : k === 0 ? 'aujourd\'hui' : k === 1 ? 'demain' : `dans ${k} jours`; };
  const ligne = f => `<div class="ged-ligne fac ${f.paye_le ? '' : n(f) < 0 ? 'retard' : n(f) <= f.avant ? 'bientot' : ''}">
    <button class="nm" data-four-nom="${esc(f.fournisseur_id)}" data-ref="${esc(f.ref)}"><b>${esc(f.fournisseur)}</b><small>${f.numero ? `n° ${esc(f.numero)} · ` : ''}facture du ${dateFr(f.date_doc)}</small>
      <small>${f.paye_le ? `${f.mode === 'prelevement' ? 'prélevée' : 'payée'} le ${dateFr(f.paye_le)}` : `<strong>${f.mode === 'prelevement' ? 'prélèvement' : 'à payer'} le ${dateFr(f.echeance)}</strong> (${quand(f)}) · ${ORIGINE[f.origine]}`}</small>
      ${!f.paye_le && f.echeance > f.legale ? `<small class="attention">Au-delà du maximum légal (${dateFr(f.legale)})</small>` : ''}${f.litige > 0 ? `<small class="attention">Litige en cours : ${eur(f.litige)}. Vérifie avant de payer.</small>` : ''}</button>
    <span class="dr">${montant(f)}</span>
    <span class="acts">${f.doc_id ? `<button class="btn petit" data-voir="${f.doc_id}">Voir</button>` : ''}${f.paye_le ? `<button class="btn petit" data-non="${esc(f.ref)}">Annuler</button>` : `<button class="btn petit" data-date="${esc(f.ref)}">Date</button><button class="btn primary petit" data-oui="${esc(f.ref)}">Payée ✓</button>`}</span></div>`;
  const bloc = (t, l, cls = '') => l.length ? `<h3 class="ged-mois">${t} <span class="ged-somme ${cls}">${eur(somme(l))}</span></h3><div class="ged-liste">${l.map(ligne).join('')}</div>` : '';
  el.innerHTML = `
    ${suivies.length ? `<div class="ged-kpis"><div class="${retard.length ? 'ko' : ''}"><small>En retard${memo('echeance')}</small><b>${eur(somme(retard))}</b></div><div><small>Dans les 7 jours</small><b>${eur(somme(sem))}</b></div><div><small>Total à payer</small><b>${eur(somme(suivies))}</b></div></div>` : '<div class="ged-vide"><h2>Rien à payer</h2><p>Scanne tes factures dans <b>Brigade</b> : elles arrivent ici avec leur date limite, et la cloche te prévient avant.</p></div>'}
    ${sansDelai.length ? `<button class="ged-alerte" id="b-delais">⏱️ Délai de paiement à régler : ${esc(sansDelai.slice(0, 3).join(', '))}${sansDelai.length > 3 ? '…' : ''}. En attendant, je compte 30 jours.</button>` : ''}
    ${avoirs.length ? `<details class="ged-plus"><summary>↩︎ ${avoirs.length} avoir${avoirs.length > 1 ? 's' : ''} à déduire : ${eur(somme(avoirs))}</summary><div class="ged-liste">${avoirs.map(f => `<div class="ged-ligne fac"><span class="nm"><b>${esc(f.fournisseur)}</b><small>${f.numero ? `n° ${esc(f.numero)} · ` : ''}${dateFr(f.date_doc)}</small></span><span class="dr">${montant(f)}</span><span class="acts">${f.doc_id ? `<button class="btn petit" data-voir="${f.doc_id}">Voir</button>` : ''}<button class="btn petit" data-oui="${esc(f.ref)}">Déduit ✓</button></span></div>`).join('')}</div></details>` : ''}
    ${bloc('En retard', retard, 'ko')}${bloc('Dans les 7 jours', sem)}${bloc('Plus tard', tard)}
    ${anciennes.length ? `<details class="ged-plus"><summary>${anciennes.length} ancienne${anciennes.length > 1 ? 's' : ''} facture${anciennes.length > 1 ? 's' : ''} importée${anciennes.length > 1 ? 's' : ''} après ${anciennes.length > 1 ? 'leur' : 'sa'} date limite, sans alerte</summary><p><button class="btn" id="b-anciennes">Tout marquer comme payé</button></p><div class="ged-liste">${anciennes.map(ligne).join('')}</div></details>` : ''}
    ${payees.length ? `<details class="ged-plus"><summary>${payees.length} payée${payees.length > 1 ? 's' : ''} ces 60 derniers jours</summary><div class="ged-liste">${payees.sort((a, b) => b.paye_le.localeCompare(a.paye_le)).map(ligne).join('')}</div></details>` : ''}
    <p class="ged-meta">Les totaux additionnent les montants TTC, ou HT quand le TTC n'a pas été lu. L'appli ne paie rien : elle te prévient et garde la trace. Alertes : cloche 🔔 de Schedule, pour toi et les administrateurs.</p>`;
  const refaire = () => vueAPayer(el, { ouvrirDoc, fournisseur });
  const faire = async (p, msg) => { try { await p(); if (msg) toast(msg); await refaire(); } catch (e) { toast(e.message, 'err'); } };
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.voir) return ouvrirDoc(d.voir);
    if (d.oui) return faire(() => rpc('ged_payer', { p_refs: [d.oui], p_le: isoAuj() }), 'C\'est noté ✓');
    if (d.non) return faire(() => rpc('ged_payer', { p_refs: [d.non], p_le: null }), 'Remise dans « à payer »');
    if (d.date) return changerDate(D.factures.find(f => f.ref === d.date), refaire);
    if (b.id === 'b-delais') return fournisseur({ delai: true });
    if (b.id === 'b-anciennes') { if (await confirmer(`Marquer ces ${anciennes.length} factures comme payées ?`, { ok: 'Oui, tout est payé' })) faire(() => rpc('ged_payer', { p_refs: anciennes.map(f => f.ref), p_le: isoAuj() }), 'C\'est noté ✓'); return; }
    if ('fourNom' in d) return fournisseur({ id: d.fourNom, nom: b.querySelector('b').textContent });
  };
}
function changerDate(f, apres) {
  const m = modale(`<form class="ged-form"><h2>Date de paiement</h2><p class="ged-meta">${esc(f.fournisseur)}${f.numero ? ` · n° ${esc(f.numero)}` : ''}</p>
    <label>À payer le<input type="date" name="d" value="${f.echeance}" required></label>
    <div class="actions">${f.origine === 'main' ? '<button type="button" class="btn" data-auto>Revenir au délai du fournisseur</button>' : ''}<button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  const fixer = async v => { try { await rpc('ged_echeance_fixer', { p_ref: f.ref, p_date: v }); m.fermer(); toast('Date enregistrée ✓'); apres(); } catch (e) { toast(e.message, 'err'); } };
  m.querySelector('form').onsubmit = e => { e.preventDefault(); fixer(e.target.d.value); };
  m.querySelector('[data-auto]')?.addEventListener('click', () => fixer(null));
}

// ====================================================================== Fournisseurs
let tri = 'nom', cherche = '';
export async function vueFournisseurs(el, { voirDocs, ouvrir }) {
  let L;
  try { L = await rpc('ged_fournisseurs'); } catch (e) { el.innerHTML = pasInstalle(e) ? aInstaller : `<p class="erreur">${esc(e.message)}</p>`; return; }
  const auj = numJour(), refaire = () => vueFournisseurs(el, { voirDocs });
  const TRIS = {
    nom: () => 0, payer: (a, b) => (a.prochaine || '9').localeCompare(b.prochaine || '9'), montant: (a, b) => (b.du || 0) - (a.du || 0),
    commande: (a, b) => prochain(a) - prochain(b), recent: (a, b) => (b.dernier || '').localeCompare(a.dernier || ''),
  };
  const prochain = f => Math.min(9, ...(f.fiche?.jours_commande || []).map(j => (j - auj + 7) % 7));
  const dessiner = () => {
    const q = cherche.toLowerCase(), V = L.filter(f => !q || `${f.nom} ${f.fiche?.ville || ''} ${f.fiche?.interlocuteur || ''}`.toLowerCase().includes(q)).sort(TRIS[tri]);
    el.querySelector('#l-f').innerHTML = V.map(f => {
      const x = f.fiche || {}, k = prochain(f);
      return `<button class="ged-four" data-i="${L.indexOf(f)}"><b>${esc(f.nom)}</b><small>${[x.ville, x.tel || x.contact, `${f.documents} document${f.documents > 1 ? 's' : ''}`].filter(Boolean).map(esc).join(' · ')}</small>
        <small>${k === 0 ? `<i class="ged-tag">Commande aujourd'hui${x.heure_commande ? ` avant ${esc(x.heure_commande)}` : ''}</i> ` : k < 9 ? `Prochaine commande : ${JOURS[(auj - 1 + k) % 7]} ` : ''}${f.prochaine ? `<i class="ged-tag ${f.prochaine < isoAuj() ? 'ko' : ''}">${eur(f.du)} à payer, le ${dateFr(f.prochaine)}</i>` : ''}${x.delai == null && x.paiement !== 'comptant' ? ' <i class="ged-tag vide">Délai à régler</i>' : ''}</small><span>›</span></button>`;
    }).join('') || '<p class="ged-total">Aucun fournisseur.</p>';
  };
  el.innerHTML = `<div class="ged-filtres"><input type="search" id="f-q" placeholder="Rechercher un fournisseur" aria-label="Rechercher un fournisseur" value="${esc(cherche)}">
      <select id="f-tri" aria-label="Trier">${Object.entries({ nom: 'Par nom', payer: 'Prochain paiement', montant: 'Montant à payer', commande: 'Jour de commande', recent: 'Dernier document' }).map(([k, v]) => `<option value="${k}" ${tri === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn" id="f-neuf">＋ Fournisseur</button></div><div class="ged-fours" id="l-f"></div>`;
  dessiner();
  el.querySelector('#f-q').oninput = e => { cherche = e.target.value; dessiner(); };
  el.querySelector('#f-tri').onchange = e => { tri = e.target.value; dessiner(); };
  el.onclick = e => { const b = e.target.closest('[data-i]'); if (b) return ficheFournisseur(L[b.dataset.i], { voirDocs, apres: refaire }); if (e.target.closest('#f-neuf')) ficheFournisseur({ id: '', nom: '', documents: 0 }, { voirDocs, apres: refaire }); };
  if (ouvrir?.delai) { tri = 'payer'; const f = L.filter(x => x.prochaine && x.fiche?.delai == null).sort(TRIS.payer)[0]; if (f) ficheFournisseur(f, { voirDocs, apres: refaire }); }
  else if (ouvrir) { const f = L.find(x => ouvrir.id ? x.id === ouvrir.id : x.nom.toLowerCase() === ouvrir.nom.toLowerCase()); if (f) ficheFournisseur(f, { voirDocs, apres: refaire }); }
}

function ficheFournisseur(f, { voirDocs, apres }) {
  const x = f.fiche || {}, v = k => esc(x[k] ?? ''), opt = (o, c) => Object.entries(o).map(([k, t]) => `<option value="${k}" ${k === (c ?? '') ? 'selected' : ''}>${t}</option>`).join('');
  const cases = (nom, l = []) => `<div class="ged-jours">${JOURS.map((j, i) => `<label><input type="checkbox" name="${nom}" value="${i + 1}" ${l.includes(i + 1) ? 'checked' : ''}><span>${j}</span></label>`).join('')}</div>`;
  const tel = x.tel || x.contact || '';
  const m = modale(`<form class="ged-form ged-ff"><div class="ged-haut"><h2>${esc(f.nom || 'Nouveau fournisseur')}</h2><div><button type="button" class="btn" data-fermer>Fermer</button><button class="btn primary">Enregistrer</button></div></div>
    ${f.nom ? `<p class="actions-g">${tel ? `<a class="btn petit" href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">📞 Appeler</a>` : ''}${x.email ? `<a class="btn petit" href="mailto:${v('email')}">✉️ Écrire</a>` : ''}${f.documents ? `<button type="button" class="btn petit" data-docs>📄 ${f.documents} document${f.documents > 1 ? 's' : ''}</button>` : ''}</p>` : ''}
    <h3>Paiement</h3>
    <div class="deux"><label>Type de produits<select name="famille">${opt(FAMILLES, x.famille)}</select></label><label>Mode de paiement<select name="paiement">${opt(MODES, x.paiement)}</select></label></div>
    <div class="deux"><label>Délai de paiement, en jours<input type="number" name="delai" min="0" max="120" inputmode="numeric" value="${v('delai')}" placeholder="30"></label><label>Compté<select name="delai_base">${opt(BASES, x.delai_base || 'facture')}</select></label></div>
    <p class="ged-meta" data-legal></p>
    <label>Me prévenir combien de jours avant ?<input type="number" name="avant" min="0" max="30" inputmode="numeric" value="${v('avant')}" placeholder="5"></label>
    <h3>Commandes</h3>
    <p class="ged-lbl">Jours de commande</p>${cases('jours_commande', x.jours_commande)}
    <p class="ged-lbl">Jours de livraison</p>${cases('jours_livraison', x.jours_livraison)}
    <div class="deux"><label>Commander avant<input type="time" name="heure_commande" value="${v('heure_commande')}"></label><label>Minimum de commande, € HT<input name="minimum" inputmode="decimal" value="${v('minimum')}"></label></div>
    <h3>Coordonnées</h3>
    <div class="deux"><label>Nom<input name="nom" maxlength="120" required value="${esc(f.nom)}"></label><label>Ton contact<input name="interlocuteur" maxlength="200" value="${v('interlocuteur')}"></label></div>
    <div class="deux"><label>Téléphone<input type="tel" name="tel" maxlength="200" value="${esc(tel)}"></label><label>E-mail<input type="email" name="email" maxlength="200" value="${v('email')}"></label></div>
    <div class="deux"><label>Adresse<input name="adresse" maxlength="200" value="${v('adresse')}"></label><label>Ville<input name="ville" maxlength="200" value="${v('ville')}"></label></div>
    <label>Ton numéro de client<input name="client" maxlength="200" value="${v('client')}"></label>
    <label>Notes<textarea name="notes" rows="2" maxlength="1000">${v('notes')}</textarea></label>
    <p class="ged-meta">Fiche partagée avec Brigade. N'y mets pas de RIB : garde-le dans ta banque, et vérifie par téléphone tout changement de RIB reçu par e-mail.</p></form>`, { large: true });
  const F = m.querySelector('form');
  const legal = () => { F.querySelector('[data-legal]').innerHTML = `${LEGAL[F.famille.value] ? `Maximum légal : ${LEGAL[F.famille.value]}. ` : 'Choisis le type de produits pour voir le maximum légal. '}Sans délai réglé, je prends la date lue sur la facture, sinon 30 jours.`; };
  F.famille.onchange = legal; legal();
  m.querySelector('[data-docs]')?.addEventListener('click', () => { m.fermer(); voirDocs(f.nom); });
  F.onsubmit = async e => {
    e.preventDefault();
    const p = Object.fromEntries(['nom', 'ville', 'interlocuteur', 'tel', 'email', 'adresse', 'client', 'heure_commande', 'notes', 'famille', 'paiement', 'delai_base', 'delai', 'avant'].map(k => [k, F[k].value.trim()]));
    p.minimum = F.minimum.value.replace(/\s/g, '').replace(',', '.');
    for (const k of ['jours_commande', 'jours_livraison']) p[k] = [...F.querySelectorAll(`[name=${k}]:checked`)].map(i => Number(i.value));
    try { await rpc('ged_fournisseur_enregistrer', { p_id: f.id, p }); m.fermer(); toast('Fiche enregistrée ✓'); apres(); } catch (err) { toast(err.message, 'err'); }
  };
}
