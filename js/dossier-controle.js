// Dossier pour un contrôle fiscal : un seul fichier .zip avec tout ce que le contrôleur peut demander sur la caisse.
// Utilisé par l'espace gérant (onglet « Contrôle fiscal ») et par la caisse (menu, droit « Contrôle fiscal »).
import { creerZip } from './zip.js';

const fr = d => (d ? new Date(d + 'T12:00').toLocaleDateString('fr-FR') : '');
async function sha256(texte) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function lisezMoi(d, enseigne) {
  const e = d.export?.etablissement || {};
  const v = d.verification || {};
  return [
    'DOSSIER DES DONNÉES DE CAISSE POUR L\'ADMINISTRATION FISCALE',
    '============================================================',
    '',
    `Établissement : ${e.raison_sociale || e.enseigne || enseigne || ''}${e.adresse ? ' - ' + e.adresse : ''}${e.code_postal_ville ? ' ' + e.code_postal_ville : ''}`,
    e.siret ? `SIRET : ${e.siret}` : '',
    e.tva_intra ? `N° de TVA : ${e.tva_intra}` : '',
    `Logiciel de caisse : ${d.logiciel || 'Caisse du Bistrot'}`,
    `Période exportée : du ${fr(d.periode?.debut)} au ${fr(d.periode?.fin)}`,
    `Dossier généré le : ${d.genere_le} (heure UTC du serveur)${d.genere_par ? ', par ' + d.genere_par : ''}${d.appareil ? ' (' + d.appareil + ')' : ''}`,
    '',
    'CONTENU',
    '-------',
    '1-export-complet.json',
    '   Toutes les données de la période : tickets et avoirs ligne par ligne (prix, quantités, TVA, règlements),',
    '   journal des événements techniques (annulations, remises, avoirs, ouvertures du tiroir, changements de prix...),',
    '   clôtures journalières, mensuelles et annuelles (totaux, grand total, total perpétuel), ouvertures et fermetures',
    '   de caisse, catalogue des articles, identité de l\'établissement. Une notice décrit chaque champ.',
    '2-verification-integrite.json',
    `   Recalcul des chaînages et des signatures au moment du téléchargement : ${v.resultat || (v.ok ? 'aucune anomalie' : 'VOIR LE DÉTAIL')}`,
    `   (${v.tickets ?? '?'} ticket(s), ${v.evenements ?? '?'} événement(s) du journal, ${v.clotures ?? '?'} clôture(s), ${v.archives ?? '?'} archive(s) contrôlés).`,
    'archives/',
    '   Toutes les archives fiscales figées (mensuelles, annuelles, de période), depuis le début.',
    '   Pour chaque archive : archive-fiscale-nX-....json (archive complète : empreinte, chaînage, signature, notice)',
    '   et archive-fiscale-nX-contenu.json (le texte exact archivé).',
    'csv/',
    '   Les mêmes données en tableaux CSV (tickets, lignes, paiements, TVA, clôtures, journal technique, archives, sceaux).',
    'README_STRUCTURE.txt',
    '   Description de chaque fichier et de chaque colonne, calcul des empreintes et vérification des signatures (openssl).',
    'cles/',
    '   Clé publique du service de signature ECDSA (pour vérifier les sceaux).',
    'empreintes-sha256.txt',
    '   Empreinte SHA-256 de chaque fichier de ce dossier.',
    'Fichier à côté du .zip : <nom>.zip.sceau.json',
    '   Sceau du dossier : empreinte SHA-256 du .zip, chaînage, signatures HMAC et ECDSA, mode de vérification.',
    '',
    'FORMAT',
    '------',
    'JSON et CSV (formats ouverts, UTF-8), lisibles avec un éditeur de texte ou un tableur.',
    'Montants en euros. Horodatages en UTC (ISO 8601).',
    '',
    'VÉRIFIER UNE ARCHIVE',
    '--------------------',
    'L\'empreinte SHA-256 du fichier « archive-fiscale-nX-contenu.json » doit être égale au champ « empreinte_sha256 »',
    'de l\'archive complète. Exemple : sha256sum archive-fiscale-n1-contenu.json (Linux / Mac : shasum -a 256 ;',
    'Windows : certutil -hashfile archive-fiscale-n1-contenu.json SHA256).',
    '',
    'Chaque téléchargement de ce dossier est inscrit dans le journal sécurisé de la caisse.',
  ].filter(l => l !== '').join('\r\n').replace(/\r\n(CONTENU|FORMAT|VÉRIFIER)/g, '\r\n\r\n$1') + '\r\n';
}

// ------------------------------------------------------------------ Tableaux CSV (format ouvert, séparateur « ; », UTF-8 avec BOM)
const cellule = v => {
  if (v === null || v === undefined) return '';
  const t = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const csv = (colonnes, lignes) => '﻿' + [colonnes.join(';'), ...lignes.map(l => colonnes.map(c => cellule(l[c])).join(';'))].join('\r\n') + '\r\n';

function tableaux(d) {
  const ex = d.export || {};
  const sceau = {};
  for (const s of d.sceaux || []) sceau[`${s.chaine}|${s.numero}`] = s;
  const avecSceau = (ch, x) => {
    const s = sceau[`${ch}|${x.numero}`];
    return { ...x, sceau_ecdsa_der_base64: s?.signature_der_base64 || '', sceau_cle_id: s?.cle_id || '', sceau_le: s?.scelle_le || '' };
  };
  const tickets = (ex.tickets || []).map(t => avecSceau('ticket', t));
  const lignes = [], paiements = [], tvaT = [], clotTva = [];
  for (const t of ex.tickets || []) {
    (t.lignes || []).forEach((l, i) => lignes.push({ ticket_numero: t.numero, ticket_id: t.id, ligne: i + 1, libelle: l.libelle ?? l.nom ?? '', quantite: l.quantite,
      prix_unitaire_ttc: l.prix_unitaire_ttc, remise_pourcent: l.remise ?? 0, montant_ttc: l.montant_ttc, montant_ht: l.montant_ht, taux_tva: l.taux_tva, options: l.options ?? '' }));
    (t.reglements || []).forEach(r => paiements.push({ ticket_numero: t.numero, ticket_id: t.id, mode: r.mode, montant: r.montant, trop_percu: r.trop_percu ?? '' }));
    (t.detail_tva || []).forEach(v => tvaT.push({ ticket_numero: t.numero, ticket_id: t.id, taux: v.taux, ht: v.ht, tva: v.tva, ttc: v.ttc }));
  }
  const clotures = (ex.clotures || []).map(z => {
    const T = z.totaux || {};
    (T.tva || []).forEach(v => clotTva.push({ cloture_numero: z.numero, taux: v.taux, ht: v.ht, tva: v.tva, ttc: v.ttc }));
    return avecSceau('cloture', { ...z, nb_tickets: T.nb_tickets, nb_ventes: T.nb_ventes, nb_avoirs: T.nb_avoirs, total_ht: T.total_ht, total_tva: T.total_tva,
      total_ttc: T.total_ttc, grand_total_periode: T.grand_total_periode, total_perpetuel: T.total_perpetuel ?? z.cumul, reglements: T.reglements });
  });
  const journal = (ex.journal || []).map(j => avecSceau('journal', j));
  const archives = (d.archives || []).map(a => avecSceau('archive', { numero: a.numero, type: a.type, debut: a.debut, fin: a.fin, cree_le: a.cree_le,
    empreinte_sha256: a.empreinte_sha256, hash_precedent: a.hash_precedent, hash: a.hash, signature_hmac_sha256: a.signature_hmac_sha256 }));
  const exports = (d.exports || []).map(e => avecSceau('export', e));
  const f = [
    ['csv/tickets.csv', ['id', 'numero', 'type', 'format', 'jour', 'cree_le', 'appareil_nom', 'employe_nom', 'table_nom', 'couverts', 'total_ht', 'total_tva', 'total_ttc', 'rendu',
      'ticket_origine', 'motif', 'cumul', 'cumul_abs', 'hash_precedent', 'hash', 'signature', 'sceau_ecdsa_der_base64', 'sceau_cle_id', 'sceau_le'], tickets],
    ['csv/lignes_tickets.csv', ['ticket_numero', 'ticket_id', 'ligne', 'libelle', 'quantite', 'prix_unitaire_ttc', 'remise_pourcent', 'montant_ttc', 'montant_ht', 'taux_tva', 'options'], lignes],
    ['csv/paiements.csv', ['ticket_numero', 'ticket_id', 'mode', 'montant', 'trop_percu'], paiements],
    ['csv/tva_tickets.csv', ['ticket_numero', 'ticket_id', 'taux', 'ht', 'tva', 'ttc'], tvaT],
    ['csv/clotures.csv', ['id', 'numero', 'type', 'debut', 'fin', 'cree_le', 'nb_tickets', 'nb_ventes', 'nb_avoirs', 'total_ht', 'total_tva', 'total_ttc', 'grand_total_periode',
      'total_perpetuel', 'cumul', 'cumul_abs', 'reglements', 'totaux', 'hash_precedent', 'hash', 'signature', 'sceau_ecdsa_der_base64', 'sceau_cle_id', 'sceau_le'], clotures],
    ['csv/clotures_tva.csv', ['cloture_numero', 'taux', 'ht', 'tva', 'ttc'], clotTva],
    ['csv/journal_technique.csv', ['id', 'numero', 'cree_le', 'code', 'libelle', 'employe_nom', 'appareil_nom', 'donnees', 'hash_precedent', 'hash', 'signature', 'sceau_ecdsa_der_base64', 'sceau_cle_id', 'sceau_le'], journal],
    ['csv/ouvertures.csv', Object.keys((ex.ouvertures || [])[0] || { numero: '' }), ex.ouvertures || []],
    ['csv/fermetures.csv', Object.keys((ex.fermetures || [])[0] || { numero: '' }), ex.fermetures || []],
    ['csv/archives.csv', ['numero', 'type', 'debut', 'fin', 'cree_le', 'empreinte_sha256', 'hash_precedent', 'hash', 'signature_hmac_sha256', 'sceau_ecdsa_der_base64', 'sceau_cle_id', 'sceau_le'], archives],
    ['csv/exports.csv', ['numero', 'cree_le', 'nom', 'empreinte', 'fichiers', 'debut', 'fin', 'genere_par', 'appareil', 'archive_hash', 'hash_precedent', 'hash', 'signature_hmac_sha256',
      'sceau_ecdsa_der_base64', 'sceau_cle_id', 'sceau_le'], exports],
    ['csv/sceaux.csv', ['chaine', 'numero', 'hash', 'message_signe', 'signature_der_base64', 'cle_id', 'scelle_le'], d.sceaux || []],
  ];
  return f.map(([nom, col, l]) => ({ nom, contenu: csv(col, l), lignes: l.length }));
}

function readmeStructure(d) {
  const cles = (d.cles_publiques || []).map(k => `cles/cle-publique-${k.cle_id}.pem (${k.algorithme}, reçue le ${k.recue_le})`).join('\r\n   ') || '(service de signature pas encore appairé : pas de sceau ECDSA)';
  return `README_STRUCTURE.txt — structure des données et calcul des empreintes
=====================================================================

Logiciel : Caisse du Bistrot, version fiscale ${d.version_fiscale || '16'}. Données issues de la base de production de l'établissement.
Format ouvert : CSV (séparateur « ; », UTF-8 avec BOM, une ligne d'en-tête) et JSON. Montants en euros TTC sauf mention.
Horodatages : UTC, ISO 8601 à la microseconde, heure du serveur, jamais celle de l'appareil. Dans les CSV « +00:00 » = UTC ;
les textes canoniques ci-dessous écrivent la même heure sous la forme 2026-12-15T09:01:17.661147Z.

FICHIERS
--------
csv/tickets.csv            Un justificatif par ligne (vente ou avoir). numero : continu, sans trou, pour tout l'établissement.
                           format : 1 = ancien calcul d'empreinte, 2 = numéro de caisse inclus (voir plus bas).
                           jour : journée d'exploitation. appareil_nom : identifiant de la caisse (numéro de caisse).
                           total_ht / total_tva / total_ttc, rendu (monnaie rendue), ticket_origine et motif (avoir),
                           cumul : grand total perpétuel après ce ticket (jamais remis à zéro), cumul_abs : idem en valeur absolue.
                           hash_precedent, hash : chaînage SHA-256 ; signature : HMAC-SHA256 interne ; sceau_* : signature ECDSA externe.
csv/lignes_tickets.csv     Détail ligne par ligne : libellé, quantité, prix unitaire TTC, remise (%), montant TTC et HT, taux de TVA.
csv/paiements.csv          Moyens de paiement de chaque ticket (mode : especes, cb, titre_resto, cheque, autre, compte, en_ligne ; montant ;
                           trop_percu : part d'un titre-restaurant papier au-dessus de la note, non rendue, hors du total de la vente).
csv/tva_tickets.csv        Ventilation de chaque ticket par taux de TVA (HT, TVA, TTC).
csv/clotures.csv           Clôtures journalières (Z), mensuelles et annuelles : totaux de la période, grand_total_periode (depuis le début
                           de l'exercice), total_perpetuel ; totaux : détail complet (JSON) ; chaînage et signatures.
csv/clotures_tva.csv       Ventilation de chaque clôture par taux de TVA.
csv/journal_technique.csv  Journal des événements techniques chaîné : connexions, ouvertures et fermetures de caisse, annulations, avoirs,
                           remises, duplicatas, tiroir, changements de prix et de paramètres, versions de l'application, accès refusés,
                           codes refusés, clôtures, archives, exports, vérifications d'intégrité.
csv/ouvertures.csv, csv/fermetures.csv  Ouvertures (fond de caisse compté) et fermetures de caisse (comptage, écarts).
csv/archives.csv           Archives fiscales figées : empreinte_sha256 = SHA-256 du fichier archives/archive-fiscale-nX-contenu.json.
csv/exports.csv            Exports déjà scellés (dont les précédents dossiers pour clé USB).
csv/sceaux.csv             Toutes les signatures ECDSA (message signé, signature DER en base64, clé, heure de signature).
cles/                      ${cles}
1-export-complet.json      Les mêmes données en JSON, avec la notice de chaque champ.
2-verification-integrite.json  Recalcul de toutes les chaînes au moment de l'export (résultat : CHAÎNE INTÈGRE ou détail des ruptures).
archives/                  Archives complètes (empreinte, chaînage, signatures, notice) et texte exact archivé.
empreintes-sha256.txt      Empreinte SHA-256 de chaque fichier du dossier.

CALCUL DES EMPREINTES (hash = SHA-256 en hexadécimal du texte canonique, champs séparés par « | », dans cet ordre)
------------------------------------------------------------------------------------------------------------------
Ticket, format 2 : TICKET2|établissement|numero|type|cree_le|jour|appareil_nom|employe_nom|table_nom|couverts|lignes|total_ttc|total_ht|
                   total_tva|detail_tva|reglements|rendu|ticket_origine|motif|cumul|cumul_abs|hash_precedent
Ticket, format 1 : TICKET|établissement|numero|type|cree_le|jour|employe_nom|table_nom|couverts|lignes|total_ttc|total_ht|total_tva|
                   detail_tva|reglements|rendu|ticket_origine|motif|cumul|cumul_abs|hash_precedent
Journal          : JET|établissement|numero|cree_le|code|libelle|employe_nom|appareil_nom|donnees|hash_precedent
Clôture          : CLOTURE|établissement|numero|type|debut|fin|cree_le|totaux|cumul|cumul_abs|hash_precedent
Archive          : ARCHIVE|établissement|numero|type|debut|fin|cree_le|empreinte|hash_precedent
Export           : EXPORT|établissement|numero|cree_le|nom|empreinte|fichiers|debut|fin|genere_par|appareil|archive_hash|hash_precedent
(établissement = identifiant interne ; lignes, detail_tva, reglements, totaux, donnees = JSON tel qu'enregistré.)
hash_precedent = hash de l'enregistrement précédent de la même chaîne (vide pour le premier) : toute modification ou suppression
casse la chaîne à partir de l'enregistrement touché.

SIGNATURES
----------
1. signature (HMAC-SHA256 du hash, clé secrète de l'établissement) : vérifiée par la caisse (outil de vérification).
2. sceau ECDSA (P-256, SHA-256) : fait par un service de signature EXTÉRIEUR à la base, qui détient seul la clé privée et
   refuse de signer deux fois un même numéro. Texte signé : CAISSE-SCEAU|v1|<établissement>|<chaine>|<numero>|<hash>
   (colonne message_signe de csv/sceaux.csv). Vérification avec openssl :
     - copier message_signe (sans retour à la ligne) dans message.txt ;
     - décoder la signature : base64 -d > sig.der (Windows : certutil -decode) ;
     - openssl dgst -sha256 -verify cles/cle-publique-<cle_id>.pem -signature sig.der message.txt   →   « Verified OK »

SCEAU DU DOSSIER
----------------
Le fichier .zip entier est haché (SHA-256) puis scellé avant téléchargement : enregistrement chaîné à l'export précédent, lié
à la dernière archive (archive_hash), signé (HMAC et ECDSA) et inscrit au journal technique. Le sceau est le fichier
« <nom du zip>.sceau.json » à garder à côté du .zip. Vérification : sha256(.zip) = empreinte_sha256_du_fichier.

ENVIRONNEMENT
-------------
Les données de formation et de test sont dans une base séparée (mention « FORMATION - NON VALABLE » sur chaque document) ;
elles n'entrent jamais dans ces fichiers ni dans les totaux fiscaux.
`.replace(/\n/g, '\r\n');
}

const CHAINES = ['ticket', 'journal', 'cloture', 'archive', 'export'];
// Vérification d'intégrité page par page (caisse_v32.sql) : chaque page repart de l'empreinte précédente lue dans la base
export async function verifierParMorceaux(morceau, max = {}, suivi) {
  const nb = {}, ruptures = [];
  for (const ch of [...CHAINES, 'sceaux']) {
    nb[ch] = 0;
    for (let apres = 0; apres != null;) {
      const p = await morceau({ p_partie: 'verif:' + ch, p_debut: null, p_fin: null, p_apres: apres, p_max: max[ch] ?? null });
      nb[ch] += p.nb; ruptures.push(...p.ruptures); apres = p.suite;
      suivi?.(`Vérification… ${Object.values(nb).reduce((a, b) => a + b, 0)}`);
    }
  }
  const f = await morceau({ p_partie: 'verif:fin', p_debut: null, p_fin: null, p_apres: 0, p_max: null });
  ruptures.push(...f.ruptures);
  return { ok: !ruptures.length, resultat: ruptures.length ? 'CHAÎNE ROMPUE' : 'CHAÎNE INTÈGRE', tickets: nb.ticket, evenements: nb.journal, clotures: nb.cloture, archives: nb.archive, exports: nb.export,
    sceaux: nb.sceaux, non_scelles: f.non_scelles, erreurs: ruptures.map(r => r.message), ruptures, alertes: f.alertes, environnement: f.environnement, verifie_le: f.verifie_le };
}

// Dossier complet assemblé sur l'appareil : la base coupe toute demande trop longue, donc jamais plus d'une seconde par morceau
export async function dossierParMorceaux(morceau, debut, fin, { suivi, archives = true, sceaux = true } = {}) {
  const lire = (partie, apres = 0, max = null) => morceau({ p_partie: partie, p_debut: debut || null, p_fin: fin || null, p_apres: apres, p_max: max });
  const tout = async (partie, max, nom) => {
    const l = [];
    for (let apres = 0; apres != null;) { const p = await lire(partie, apres, max); l.push(...p.lignes); apres = p.suite; suivi?.(`${nom}… ${l.length}`); }
    return l;
  };
  suivi?.('Préparation…');
  const d = await lire('entete');
  const max = d.max || {}; delete d.max;
  d.export.tickets = await tout('tickets', max.ticket, 'Tickets');
  d.export.journal = await tout('journal', max.journal, 'Journal');
  if (sceaux) d.sceaux = await tout('sceaux', null, 'Signatures');
  if (archives) d.archives = await tout('archive', max.archive, 'Archives');
  d.verification = await verifierParMorceaux(morceau, max, suivi);
  d.export.verification = d.verification;
  return d;
}

// appel : ancienne fonction, qui renvoie le dossier entier d'un coup (base sans caisse_v32.sql) ; morceau : lecture par morceaux ; retourne { nom, archives, ok, sceau }
// sceller(nom, empreinte, nbFichiers, debut, fin) → { id, numero } ; sceau(id) → fichier de sceau (avec la signature ECDSA quand elle est prête)
export async function telechargerDossierControle(appel, { debut, fin, enseigne, sceller, sceau, morceau, noter, suivi } = {}) {
  let d;
  try { d = await dossierParMorceaux(morceau, debut, fin, { suivi }); }
  catch (e) { if (morceau && !/Could not find the function/i.test(e.message)) throw e; d = await appel(debut || null, fin || null); noter = null; }
  const p = d.periode || {};
  const fichiers = [];
  fichiers.push({ nom: '1-export-complet.json', contenu: JSON.stringify(d.export, null, 1) });
  fichiers.push({ nom: '2-verification-integrite.json', contenu: JSON.stringify(d.verification, null, 1) });
  for (const a of d.archives || []) {
    const { contenu, ...reste } = a;
    const texte = typeof contenu === 'string' ? contenu : JSON.stringify(contenu);
    fichiers.push({ nom: `archives/archive-fiscale-n${a.numero}-${a.debut}-au-${a.fin}.json`, contenu: JSON.stringify({ ...reste, contenu: texte }, null, 1) });
    fichiers.push({ nom: `archives/archive-fiscale-n${a.numero}-contenu.json`, contenu: texte });
  }
  for (const t of tableaux(d)) fichiers.push({ nom: t.nom, contenu: t.contenu });
  for (const k of d.cles_publiques || []) fichiers.push({ nom: `cles/cle-publique-${k.cle_id}.pem`, contenu: k.pem });
  fichiers.unshift({ nom: 'README_STRUCTURE.txt', contenu: readmeStructure(d) });
  const empreintes = [];
  for (const f of fichiers) empreintes.push(`${await sha256(f.contenu)}  ${f.nom}`);
  if (noter) await noter('dossier_controle', { debut: p.debut, fin: p.fin, tickets: d.export.tickets.length, ruptures: d.verification.ruptures, empreinte: await sha256(fichiers.find(f => f.nom === '1-export-complet.json').contenu) });
  suivi?.('Fichier .zip…');
  fichiers.unshift({ nom: 'LISEZ-MOI.txt', contenu: lisezMoi(d, enseigne) });
  fichiers.push({ nom: 'empreintes-sha256.txt', contenu: empreintes.join('\r\n') + '\r\n' });
  const nom = `controle-fiscal-caisse-${p.debut}-au-${p.fin}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.zip`;
  const zip = creerZip(fichiers);
  // Sceau : empreinte du .zip exact, scellée (chaînée, liée à la dernière archive, HMAC + ECDSA) AVANT le téléchargement
  let fichierSceau = null;
  if (sceller) {
    const empreinte = hex(await crypto.subtle.digest('SHA-256', await zip.arrayBuffer()));
    const s = await sceller(nom, empreinte, fichiers.length, p.debut || null, p.fin || null);
    for (let i = 0; i < 12 && sceau; i++) {           // la signature ECDSA arrive en quelques secondes
      fichierSceau = await sceau(s.id);
      if (fichierSceau?.sceau_ecdsa) break;
      await new Promise(r => setTimeout(r, 1500));
    }
  }
  enregistrer(zip, nom);
  if (fichierSceau) enregistrer(new Blob([JSON.stringify(fichierSceau, null, 1)], { type: 'application/json' }), `${nom}.sceau.json`);
  return { nom, archives: (d.archives || []).length, ok: !!d.verification?.ok, sceau: fichierSceau ? (fichierSceau.sceau_ecdsa ? 'ecdsa' : 'hmac') : null };
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
function enregistrer(blob, nom) {
  const url = URL.createObjectURL(blob);
  const lien = Object.assign(document.createElement('a'), { href: url, download: nom });
  document.body.appendChild(lien); lien.click(); lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
