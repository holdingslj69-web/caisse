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
    `   Recalcul des chaînages et des signatures au moment du téléchargement : ${v.ok ? 'aucune anomalie' : 'VOIR LE DÉTAIL'}`,
    `   (${v.tickets ?? '?'} ticket(s), ${v.evenements ?? '?'} événement(s) du journal, ${v.clotures ?? '?'} clôture(s), ${v.archives ?? '?'} archive(s) contrôlés).`,
    'archives/',
    '   Toutes les archives fiscales figées (mensuelles, annuelles, de période), depuis le début.',
    '   Pour chaque archive : archive-fiscale-nX-....json (archive complète : empreinte, chaînage, signature, notice)',
    '   et archive-fiscale-nX-contenu.json (le texte exact archivé).',
    'empreintes-sha256.txt',
    '   Empreinte SHA-256 de chaque fichier de ce dossier.',
    '',
    'FORMAT',
    '------',
    'JSON (format ouvert, UTF-8), lisible avec un éditeur de texte ou importable dans un tableur.',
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

// appel : fonction qui renvoie le dossier (JSON) depuis le serveur ; retourne { nom, archives }
export async function telechargerDossierControle(appel, { debut, fin, enseigne } = {}) {
  const d = await appel(debut || null, fin || null);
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
  const empreintes = [];
  for (const f of fichiers) empreintes.push(`${await sha256(f.contenu)}  ${f.nom}`);
  fichiers.unshift({ nom: 'LISEZ-MOI.txt', contenu: lisezMoi(d, enseigne) });
  fichiers.push({ nom: 'empreintes-sha256.txt', contenu: empreintes.join('\r\n') + '\r\n' });
  const nom = `controle-fiscal-caisse-${p.debut}-au-${p.fin}.zip`;
  const url = URL.createObjectURL(creerZip(fichiers));
  const lien = Object.assign(document.createElement('a'), { href: url, download: nom });
  document.body.appendChild(lien); lien.click(); lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { nom, archives: (d.archives || []).length, ok: !!d.verification?.ok };
}
