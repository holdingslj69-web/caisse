// Impression : imprimantes Epson réseau (ePOS-Print, sans pilote ni appli à installer),
// sinon impression classique (AirPrint) pour la note. Le tiroir-caisse est branché sur l'imprimante de la salle.
import { CONFIG } from './config.js';
import { esc, nb2, dateHeure, heure, MODES, MODES_LIB } from './outils.js';

// ------------------------------------------------------------------ Document neutre
// Chaque ligne : { t: 'texte', s, align, gras, grand } | { t: 'cols', g, d, gras, grand } | { t: 'sep' } | { t: 'vide' }
//   | { t: 'qr', data, svg } (QR code : dessiné par l'imprimante Epson, ou image SVG pour l'aperçu et AirPrint)
const texte = (s, o = {}) => ({ t: 'texte', s: String(s ?? ''), ...o });
const cols = (g, d, o = {}) => ({ t: 'cols', g: String(g ?? ''), d: String(d ?? ''), ...o });
const sep = () => ({ t: 'sep' });
const vide = () => ({ t: 'vide' });

function couper(s, largeur) {
  const res = [];
  for (const para of String(s).split('\n')) {
    let ligne = '';
    for (const mot of para.split(' ')) {
      if ((ligne + ' ' + mot).trim().length > largeur) { if (ligne) res.push(ligne); ligne = mot; } else ligne = (ligne + ' ' + mot).trim();
    }
    res.push(ligne);
  }
  return res;
}

function versLignes(doc, largeur) {
  // Transforme le document en lignes de texte de largeur fixe (pour l'imprimante thermique)
  const out = [];
  for (const l of doc) {
    const w = l.grand ? Math.floor(largeur / 2) : largeur;
    if (l.t === 'sep') out.push({ s: '-'.repeat(largeur) });
    else if (l.t === 'qr') out.push({ s: '', qr: l.data, svg: l.svg || '' });
    else if (l.t === 'vide') out.push({ s: '' });
    else if (l.t === 'texte') for (const s of couper(l.s, w)) out.push({ s, align: l.align, gras: l.gras, grand: l.grand });
    else if (l.t === 'cols') {
      const d = l.d; const g = couper(l.g, Math.max(8, w - d.length - 1));
      g.forEach((s, i) => out.push({ s: i === g.length - 1 ? s + ' '.repeat(Math.max(1, w - s.length - d.length)) + d : s, gras: l.gras, grand: l.grand }));
    }
  }
  return out;
}

// ------------------------------------------------------------------ Contenus
function entete(p) {
  const d = [texte(p.enseigne || 'Le Bistrot', { align: 'center', gras: true, grand: true })];
  if (p.raison_sociale) d.push(texte(p.raison_sociale + (p.forme_capital ? ' - ' + p.forme_capital : ''), { align: 'center' }));
  if (p.adresse) d.push(texte(p.adresse, { align: 'center' }));
  if (p.code_postal_ville) d.push(texte(p.code_postal_ville, { align: 'center' }));
  if (p.telephone) d.push(texte('Tél. ' + p.telephone, { align: 'center' }));
  const ids = [p.siret && 'SIRET ' + p.siret, p.naf && 'NAF ' + p.naf].filter(Boolean).join(' - ');
  if (ids) d.push(texte(ids, { align: 'center' }));
  if (p.rcs) d.push(texte(p.rcs, { align: 'center' }));
  if (p.tva_intra) d.push(texte('TVA intracom. ' + p.tva_intra, { align: 'center' }));
  return d;
}

// Option repas : la note reprend le ticket (numéro, total, TVA, règlements, empreinte) mais présente
// les consommations en « N x Repas complet » (note de frais), N = nombre de couverts choisi après le règlement.
// Base de FORMATION / TEST : chaque document porte « FORMATION - NON VALABLE » (BOFiP BOI-TVA-DECLA-30-10-30 § 150)
const simulation = p => (p?.environnement === 'test' ? [texte('*** FORMATION - NON VALABLE ***', { align: 'center', gras: true }), texte('Base de formation : sans valeur fiscale', { align: 'center' })] : []);

export function docTicket(t, p, { repas = 0 } = {}) {
  const tc = p.ticket_client || {};
  const d = [...simulation(p), ...entete(p)];
  if (tc.message_haut) d.push(vide(), texte(tc.message_haut, { align: 'center' }));
  d.push(sep());
  if (t.type === 'avoir') d.push(texte(`AVOIR - ${t.lignes.some(l => l.ligne_origine != null) ? 'sur une partie du' : 'annule le'} ticket n°${t.origine}`, { align: 'center', gras: true }));
  else d.push(texte('NOTE', { align: 'center', gras: true }));
  if (t.duplicata) d.push(texte(`DUPLICATA n°${t.duplicata}`, { align: 'center', gras: true }));
  d.push(cols(`Ticket n°${t.numero}`, dateHeure(t.date)));
  const cv = repas || t.couverts;
  const avecTable = tc.afficher_table !== false;
  const info = [avecTable && t.table && (/^\d/.test(t.table) ? `Table ${t.table}` : t.table),   // vente sans table : le nom donné (« Marc, à emporter »)
    avecTable && cv ? `${cv} couvert${cv > 1 ? 's' : ''}` : '', tc.afficher_serveur !== false && t.serveur && `Serveur : ${t.serveur}`].filter(Boolean).join(' - ');
  if (info) d.push(texte(info));
  d.push(sep());
  if (repas) {
    d.push(cols(`${repas} x Repas complet`, nb2(t.total_ttc)));
    if (repas > 1) d.push(texte(`    soit ${nb2(Number(t.total_ttc) / repas)} € par couvert`));
  } else for (const l of t.lignes) {
    d.push(cols(`${l.quantite} x ${l.libelle}`, nb2(l.montant)));
    if (l.options) d.push(texte(`    ${l.options}`));
    if (Math.abs(l.quantite) > 1 || Number(l.remise)) d.push(texte(`    ${nb2(l.prix)} €/u${Number(l.remise) === 100 ? ' - offert' : Number(l.remise) ? ` - remise ${nb2(l.remise).replace(',00', '')} %` : ''}`));
  }
  d.push(sep(), cols('TOTAL TTC', nb2(t.total_ttc) + ' €', { gras: true, grand: true }), vide());
  d.push(cols('Taux', 'HT        TVA        TTC'));
  for (const v of t.tva) d.push(cols(`${nb2(v.taux).replace(',00', '')} %`, `${nb2(v.ht).padStart(8)} ${nb2(v.tva).padStart(10)} ${nb2(v.ttc).padStart(10)}`));
  d.push(cols('Total', `${nb2(t.total_ht).padStart(8)} ${nb2(t.total_tva).padStart(10)} ${nb2(t.total_ttc).padStart(10)}`));
  d.push(sep());
  for (const r of t.reglements) {
    d.push(cols(MODES_LIB[r.mode] || r.mode, nb2(r.montant)));
    if (Number(r.trop_percu)) d.push(texte(`  (titre de ${nb2(Number(r.montant) + Number(r.trop_percu))} € : pas de monnaie sur un titre)`));
  }
  if (Number(t.rendu)) d.push(cols('Rendu monnaie', nb2(t.rendu)));
  if (t.motif) d.push(texte('Motif : ' + t.motif));
  d.push(sep());
  if (p.pied_ticket) d.push(texte(p.pied_ticket, { align: 'center' }));
  if (t.bon?.url && t.type === 'vente') {
    // QR « points de ce repas » (réglages › Ticket client) : propre à ce ticket, utilisable une seule fois
    d.push(sep(), texte(tc.qr_texte || 'Scannez et gagnez les points de ce repas !', { align: 'center', gras: true }),
      { t: 'qr', data: t.bon.url, svg: t.bon.svg }, texte(`Valable jusqu'au ${new Date(t.bon.expire_le).toLocaleDateString('fr-FR')}`, { align: 'center' }), sep());
  }
  d.push(texte(`${CONFIG.logiciel} v${CONFIG.version} - caisse ${t.appareil || ''} - empreinte ${t.empreinte}`, { align: 'center' }));
  d.push(...simulation(p));
  return d;
}

export const nomSuite = n => (Number(n) ? `Suite ${n}` : 'Direct');

// Bon de fabrication : regroupé par suite ; les suites suivantes partent « en attente » jusqu'à la réclame
export function docBon(dest, bon) {
  // en-tête : nom du poste de production (Cuisine, Bar, Cave…)
  const d = [texte(String(bon.poste || (dest === 'bar' ? 'Bar' : dest === 'cuisine' ? 'Cuisine' : dest)).toUpperCase(), { align: 'center', gras: true, grand: true })];
  if (bon.reclame) d.push(texte(`*** RÉCLAME ${nomSuite(bon.reclame).toUpperCase()} ***`, { align: 'center', gras: true, grand: true }));
  d.push(texte(`${bon.table ? 'Table ' + bon.table : 'Comptoir'}${bon.couverts ? ' - ' + bon.couverts + ' cvts' : ''}`, { gras: true, grand: true }),
    texte(`${heure(bon.heure)} - ${bon.serveur}`));
  if (bon.allergies) d.push(sep(), texte(`!!! ALLERGIES : ${String(bon.allergies).toUpperCase()} !!!`, { gras: true, grand: true }));
  const suites = [...new Set(bon.lignes.map(l => Number(l.suite) || 0))].sort();
  for (const s of suites) {
    const lignes = bon.lignes.filter(l => (Number(l.suite) || 0) === s);
    d.push(sep());
    if (suites.length > 1 || s > 0) d.push(texte(bon.reclame ? nomSuite(s).toUpperCase() : s > 1 ? `${nomSuite(s).toUpperCase()} - EN ATTENTE` : nomSuite(s).toUpperCase(), { gras: true }));
    for (const l of lignes) {
      d.push(texte(`${l.place ? 'P' + l.place + ' ' : ''}${l.quantite} x ${l.libelle}`, { gras: true, grand: true }));
      if (l.options) d.push(texte('   + ' + l.options, { gras: true }));
      if (l.note) d.push(texte('   > ' + l.note, { gras: true }));
    }
  }
  return d;
}

// Addition provisoire : ne vaut pas note (le ticket fiscal est édité à l'encaissement)
export function docAddition(c, p) {
  const d = [texte(p.enseigne || 'Le Bistrot', { align: 'center', gras: true, grand: true }), texte(c.partielle ? 'ADDITION SÉPARÉE (PROVISOIRE)' : 'ADDITION PROVISOIRE', { align: 'center', gras: true }),
    texte('Ne constitue pas une note - document non fiscal', { align: 'center' }),
    texte(`${c.table ? 'Table ' + c.table : c.libelle || 'Comptoir'}${c.couverts ? ' - ' + c.couverts + ' couverts' : ''} - ${dateHeure(new Date())}`),
    ...(c.client ? [texte(`Client : ${c.client}`, { gras: true })] : []), sep()];
  for (const l of c.lignes) {
    d.push(cols(`${l.place ? 'P' + l.place + ' ' : ''}${l.quantite} x ${l.libelle}`, nb2(l.montant)));
    const opts = (l.options || []).map(o => o.nom).join(', ');
    if (opts) d.push(texte('    ' + opts));
    if (Number(l.remise)) d.push(texte(Number(l.remise) === 100 ? '    offert' : `    remise ${nb2(l.remise).replace(',00', '')} %`));
  }
  d.push(sep());
  const places = [...new Set(c.lignes.map(l => Number(l.place) || 0))].filter(Boolean).sort((a, b) => a - b);
  if (places.length) {
    for (const p of places) d.push(cols(`Place ${p}`, nb2(c.lignes.filter(l => Number(l.place) === p).reduce((t, l) => t + Number(l.montant), 0))));
    const partage = c.lignes.filter(l => !Number(l.place)).reduce((t, l) => t + Number(l.montant), 0);
    if (partage) d.push(cols('Pour la table', nb2(partage)));
    d.push(sep());
  }
  if (Number(c.regle)) d.push(cols('Déjà réglé', nb2(c.regle)));
  d.push(cols(c.partielle ? 'TOTAL' : 'RESTE À PAYER', nb2(c.total) + ' €', { gras: true, grand: true }));
  if (c.telephone?.url) d.push(sep(), texte('Payez sur votre téléphone : scannez !', { align: 'center', gras: true }), { t: 'qr', data: c.telephone.url, svg: c.telephone.svg });
  return d;
}

export function docAnnulation(dest, a) {
  return [texte('*** ANNULATION ***', { align: 'center', gras: true, grand: true }),
    texte(`${a.table ? 'Table ' + a.table : 'Comptoir'} - ${heure(new Date())} - ${a.serveur}`), sep(),
    texte(`${a.place ? 'P' + a.place + ' ' : ''}${a.quantite} x ${a.libelle}`, { gras: true, grand: true }),
    ...((a.options || []).length ? [texte('   + ' + a.options.map(o => o.nom).join(', '), { gras: true })] : [])];
}

// Ticket d'annulation à signer (article déjà envoyé) : serveur, qui a annulé, qui a autorisé, motif
export function docAnnulationSignee(a, p) {
  const d = [texte(p.enseigne || 'Le Bistrot', { align: 'center', gras: true }),
    texte('ANNULATION APRÈS ENVOI', { align: 'center', gras: true, grand: true }),
    texte('Document interne - à signer et à garder', { align: 'center' }), sep(),
    cols(a.table ? `Table ${a.table}` : 'Comptoir', dateHeure(a.heure || new Date())), sep(),
    cols(`${a.quantite} x ${a.libelle}`, nb2(a.montant) + ' €', { gras: true })];
  if ((a.options || []).length) d.push(texte('    ' + a.options.map(o => o.nom).join(', ')));
  if (a.envoye_le) d.push(texte(`Envoyé en cuisine à ${heure(a.envoye_le)}`));
  d.push(texte('Motif : ' + (a.motif || '-'), { gras: true }), sep(),
    cols('Serveur de la table', a.serveur || '-'), cols('Annulé par', a.annule_par || '-'), cols('Autorisé par', a.autorise_par || '-', { gras: true }), vide(),
    texte('Signature serveur :'), vide(), vide(), texte('_'.repeat(30)), vide(),
    texte(`Signature ${a.autorise_par || 'responsable'} :`), vide(), vide(), texte('_'.repeat(30)), vide(),
    texte('Annulation enregistrée dans le journal de la caisse.', { align: 'center' }));
  return d;
}

export function docRapport(titre, r, p) {
  const t = r.totaux;
  const d = [...entete(p), sep(), texte(titre, { align: 'center', gras: true }), texte(dateHeure(new Date()), { align: 'center' }), sep(),
    cols('Tickets', String(t.nb_tickets)), cols('dont avoirs', String(t.nb_avoirs)), cols('Couverts', String(t.couverts)),
    cols('Total TTC', nb2(t.total_ttc), { gras: true }), cols('Total HT', nb2(t.total_ht)), cols('Total TVA', nb2(t.total_tva)),
    cols('Avoirs TTC', nb2(t.avoirs_ttc)), sep(), texte('TVA', { gras: true })];
  for (const v of t.tva) d.push(cols(`${nb2(v.taux).replace(',00', '')} %`, `HT ${nb2(v.ht)}  TVA ${nb2(v.tva)}`));
  d.push(sep(), texte('Règlements', { gras: true }));
  for (const [m, v] of Object.entries(t.reglements || {})) d.push(cols(MODES_LIB[m] || m, nb2(v)));
  if (r.cumul != null) d.push(sep(), cols('Grand total perpétuel', nb2(r.cumul)));
  return d;
}

// Ticket de fermeture de caisse (Z de fin de journée) : ventes, comptage du tiroir, écarts, remise en banque
export const VALEURS_ESPECES = ['500', '200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'];
export function docFermeture(f, p) {
  const t = f.totaux || {};
  const d = [...entete(p), sep(), texte(f.fin_de_journee ? `FIN DE JOURNÉE - CLÔTURE Z N°${f.cloture?.numero}` : 'FIN DE SERVICE', { align: 'center', gras: true }),
    texte(`FERMETURE DE CAISSE N°${f.numero}`, { align: 'center', gras: true, grand: true }),
    texte(`Journée du ${new Date(f.jour + 'T12:00').toLocaleDateString('fr-FR')}`, { align: 'center' }),
    texte(`${dateHeure(f.cree_le)} - ${f.employe_nom}${f.appareil_nom ? ' - ' + f.appareil_nom : ''}`, { align: 'center' }), sep(),
    texte('VENTES', { gras: true }),
    cols('Tickets', String(t.nb_tickets ?? 0)), cols('Couverts', String(t.couverts ?? 0)),
    cols('Total TTC', nb2(t.total_ttc), { gras: true }), cols('Total HT', nb2(t.total_ht)), cols('Total TVA', nb2(t.total_tva))];
  if (Number(t.avoirs_ttc)) d.push(cols('dont avoirs', nb2(t.avoirs_ttc)));
  if (Number(t.couverts)) d.push(cols('Ticket moyen / couvert', nb2(Number(t.total_ttc) / Number(t.couverts))));
  for (const v of t.tva || []) d.push(cols(`  TVA ${nb2(v.taux).replace(',00', '')} %`, `HT ${nb2(v.ht)}  TVA ${nb2(v.tva)}`));
  if (t.service) d.push(sep(), cols('Ventes de ce service', nb2(t.service.total_ttc), { gras: true }), cols(`  depuis ${heure(t.service.depuis || f.cree_le)}`, `${t.service.nb_tickets} ticket(s)`));
  d.push(sep(), texte(t.service ? 'CONTRÔLE DES PAIEMENTS DE CE SERVICE' : 'CONTRÔLE DES PAIEMENTS', { gras: true }), cols('', '  Attendu    Compté    Écart'));
  for (const m of ['especes', 'cb', 'titre_resto', 'cheque', 'autre']) {
    const a = Number(f.theorique?.[m] || 0), c = Number(f.compte?.[m] || 0), e = Number(f.ecarts?.[m] || 0);
    if (!a && !c) continue;
    d.push(cols(MODES_LIB[m] || m, `${nb2(a).padStart(8)} ${nb2(c).padStart(9)} ${(Math.abs(e) < 0.01 ? 'ok' : (e > 0 ? '+' : '') + nb2(e)).padStart(8)}`, { gras: Math.abs(e) >= 0.01 }));
  }
  d.push(sep(), texte('ESPÈCES', { gras: true }), cols('Fond de caisse à l\'ouverture', nb2(f.fond_initial)));
  if (Number(f.sorties)) d.push(cols(`Sorties${f.sorties_libelle ? ' (' + f.sorties_libelle + ')' : ''}`, '-' + nb2(f.sorties)));
  const billets = Object.entries(f.billets || {}).sort((a, b) => Number(b[0]) - Number(a[0]));
  for (const [v, n] of billets) d.push(cols(`  ${n} x ${nb2(v).replace(',00', '')} €`, nb2(Number(v) * n)));
  d.push(cols('Espèces comptées', nb2(f.compte?.especes), { gras: true }), cols('Fond laissé pour demain', nb2(f.fond_laisse)),
    cols('À REMETTRE EN BANQUE', nb2(f.remise_banque) + ' €', { gras: true, grand: true }));
  if (Number(f.tables_ouvertes)) d.push(sep(), texte(`Attention : ${f.tables_ouvertes} table(s) encore ouverte(s) à la fermeture.`, { gras: true }));
  if (f.commentaire) d.push(sep(), texte('Note : ' + f.commentaire));
  if (f.fin_de_journee && f.cloture) d.push(sep(), texte(`Clôture Z n°${f.cloture.numero} : journée figée`, { gras: true }),
    cols('Grand total de l\'exercice', nb2(f.cloture.totaux?.grand_total_periode ?? 0)), texte('Empreinte Z ' + String(f.cloture.hash || '').slice(0, 16)));
  if (f.cumul != null) d.push(sep(), cols('Total perpétuel', nb2(f.cumul)));
  d.push(sep(), texte('Signature :'), vide(), vide(), texte('_'.repeat(30)), vide(),
    texte('Fermeture enregistrée et non modifiable.', { align: 'center' }));
  return d;
}

// Ticket d'ouverture de caisse : fond compté, écart avec le fond laissé à la dernière fermeture
export function docOuverture(o, p) {
  const d = [...entete(p), sep(), texte(`OUVERTURE DE CAISSE N°${o.numero}`, { align: 'center', gras: true, grand: true }),
    texte(`${dateHeure(o.cree_le)} - ${o.employe_nom}${o.appareil_nom ? ' - ' + o.appareil_nom : ''}`, { align: 'center' }), sep()];
  const billets = Object.entries(o.billets || {}).sort((a, b) => Number(b[0]) - Number(a[0]));
  for (const [v, n] of billets) d.push(cols(`  ${n} x ${nb2(v).replace(',00', '')} €`, nb2(Number(v) * n)));
  const e = Number(o.ecart || 0);
  d.push(cols('Fond compté', nb2(o.fond_compte) + ' €', { gras: true, grand: true }), cols('Laissé à la dernière fermeture', nb2(o.fond_attendu)),
    cols('Écart', Math.abs(e) < 0.01 ? 'ok' : (e > 0 ? '+' : '') + nb2(e), { gras: Math.abs(e) >= 0.01 }));
  if (o.commentaire) d.push(sep(), texte('Note : ' + o.commentaire));
  d.push(sep(), texte('Signature :'), vide(), vide(), texte('_'.repeat(30)), vide(),
    texte('Ouverture enregistrée et non modifiable.', { align: 'center' }));
  return d;
}

// ------------------------------------------------------------------ Imprimante Epson (ePOS-Print XML)
const xml = s => esc(s).replace(/\n/g, '&#10;');

function versEpos(doc, { largeur = 48, tiroir = false, couper = true } = {}) {
  let corps = '<text lang="en" smooth="true"/>';
  for (const l of versLignes(doc, largeur)) {
    if (l.qr) { corps += `<text align="center"/><symbol type="qrcode_model_2" level="level_m" width="${largeur >= 48 ? 6 : 4}" size="0">${xml(l.qr)}</symbol><feed line="1"/>`; continue; }
    corps += `<text align="${l.align || 'left'}" em="${l.gras ? 'true' : 'false'}" dw="${l.grand ? 'true' : 'false'}" dh="${l.grand ? 'true' : 'false'}"/>`;
    corps += `<text>${xml(l.s)}&#10;</text>`;
  }
  if (couper) corps += '<feed line="2"/><cut type="feed"/>';
  if (tiroir) corps += '<pulse drawer="drawer_1" time="pulse_100"/>';
  return '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>'
    + `<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">${corps}</epos-print></s:Body></s:Envelope>`;
}

export async function envoyerEpson(adresse, xmlDoc, https) {
  const proto = https === false ? 'http' : 'https';
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(`${proto}://${adresse}/cgi-bin/epos/service.cgi?devid=local_printer&timeout=10000`, {
      method: 'POST', body: xmlDoc, signal: ctrl.signal,
      headers: { 'Content-Type': 'text/xml; charset=utf-8', 'If-Modified-Since': 'Thu, 01 Jan 1970 00:00:00 GMT', SOAPAction: '""' },
    });
    const rep = await r.text();
    if (!/success="true"/.test(rep)) {
      const code = (rep.match(/code="([^"]*)"/) || [])[1] || '';
      throw new Error(code === 'EPTR_REC_EMPTY' ? 'plus de papier' : code === 'EPTR_COVER_OPEN' ? 'capot ouvert' : code || 'erreur inconnue');
    }
  } finally { clearTimeout(minuteur); }
}

// ------------------------------------------------------------------ Impression classique (AirPrint) : aperçu HTML
export function versHtml(doc) {
  return `<div class="ticket-papier">${versLignes(doc, 42).map(l => l.qr ? `<div class="tl qr">${l.svg}</div>` :
    `<div class="tl${l.gras ? ' g' : ''}${l.grand ? ' xl' : ''}" style="text-align:${l.align || 'left'}">${esc(l.s) || '&nbsp;'}</div>`).join('')}</div>`;
}

function imprimerNavigateur(doc) {
  const zone = document.getElementById('print');
  zone.innerHTML = versHtml(doc);
  setTimeout(() => window.print(), 50);
}

// ------------------------------------------------------------------ Point d'entrée
// cible : 'ticket' (salle), 'cuisine', 'bar'. Renvoie { ok, message }.
export async function imprimer(cible, doc, imprimantes = {}, { tiroir = false } = {}) {
  const adresse = (imprimantes[cible] || '').trim();
  if (!adresse) {
    if (cible === 'ticket') { imprimerNavigateur(doc); return { ok: true, navigateur: true }; }
    return { ok: false, absente: true, message: `Pas d'imprimante ${cible} configurée.` };
  }
  try {
    await envoyerEpson(adresse, versEpos(doc, { largeur: Number(imprimantes.largeur) || 48, tiroir }), imprimantes.https);
    return { ok: true };
  } catch (e) {
    const raison = e.name === 'AbortError' || /fetch|network|load failed/i.test(e.message)
      ? 'injoignable (allumée ? même Wi-Fi ? certificat accepté ?)' : e.message;
    return { ok: false, message: `Imprimante ${cible} : ${raison}` };
  }
}

export async function ouvrirTiroir(imprimantes = {}) {
  const adresse = (imprimantes.ticket || '').trim();
  if (!adresse) return { ok: false, message: 'Pas d\'imprimante salle configurée : le tiroir s\'ouvre via l\'imprimante.' };
  try { await envoyerEpson(adresse, versEpos([], { tiroir: true, couper: false }), imprimantes.https); return { ok: true }; }
  catch (e) { return { ok: false, message: 'Tiroir : imprimante injoignable.' }; }
}
