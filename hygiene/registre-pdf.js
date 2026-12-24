// Dossier de contrôle sanitaire en PDF (étape 5) : registre d'hygiène d'une période au choix, prêt à remettre aux services vétérinaires (DDPP).
// Page de garde (établissement, période, synthèse, équipements et limites, empreinte SHA-256 des données),
// une section par registre, en-têtes de tableau répétés, numéros de page et empreinte courte en bas de chaque page.
// jsPDF et AutoTable (MIT, js/vendor) ne sont chargés qu'au moment de créer le dossier. Lecture seule : rien n'est écrit dans la base.

const VENDOR = new URL('../js/vendor/', import.meta.url).href;
function charger(src) {
  return new Promise((ok, ko) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return ok();
    const s = document.createElement('script'); s.src = VENDOR + src; s.dataset.src = src;
    s.onload = ok; s.onerror = () => ko(new Error('Outil PDF introuvable (connexion ?).'));
    document.head.appendChild(s);
  });
}
export async function outilsPdf() {
  if (!window.jspdf?.jsPDF) await charger('jspdf.umd.min.js');
  if (!window.autoTable) await charger('jspdf.autotable.min.js');
  return { jsPDF: window.jspdf.jsPDF, autoTable: window.autoTable };
}

// Polices standard du PDF (WinAnsi) : on remplace les quelques signes qu'elles n'ont pas
export const propre = v => String(v ?? '').replace(/[−–]/g, '-').replace(/[≤]/g, '<=').replace(/[≥]/g, '>=').replace(/[ \u202f]/g, ' ')
  .replace(/[^\x20-\x7e\xa0-\xff€—’‘“”…•œŒ]/g, '');
const deux = n => String(n).padStart(2, '0');
const PARIS = { timeZone: 'Europe/Paris' };
const jourFr = d => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { ...PARIS, day: '2-digit', month: '2-digit', year: 'numeric' });
const dh = d => d ? `${jourFr(d)} ${new Date(d).toLocaleTimeString('fr-FR', { ...PARIS, hour: '2-digit', minute: '2-digit' })}` : '—';
const num = n => (n == null || n === '') ? '—' : String(Number(n)).replace('.', ',');
const oui = b => b == null ? '—' : b ? 'oui' : 'NON';
// Début et fin de période en heure de Paris (bornes incluses)
function bornes(du, au) {
  const z = d => { const s = new Date(d + 'T12:00:00Z').toLocaleString('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'shortOffset' }); const m = /GMT([+-]\d+)/.exec(s); return m ? Number(m[1]) : 1; };
  return { debut: new Date(`${du}T00:00:00${z(du) >= 0 ? '+' : '-'}${deux(Math.abs(z(du)))}:00`).toISOString(),
           fin: new Date(new Date(`${au}T00:00:00${z(au) >= 0 ? '+' : '-'}${deux(Math.abs(z(au)))}:00`).getTime() + 864e5).toISOString() };
}
async function sha256(texte) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Lecture des registres de la période (tout, sans la limite des 95 jours de l'écran)
async function lire(sb, du, au) {
  const { debut, fin } = bornes(du, au);
  const tout = async (q) => { const { data, error } = await q; if (error) throw new Error(error.message); return data || []; };
  const facultatif = async (q) => { const { data, error } = await q; return error ? null : (data || []); };
  const [equipements, releves, nettoyages, lots, etiquettes, nc] = await Promise.all([
    tout(sb.from('hyg_equipements').select('id,nom,min_c,max_c,actif').order('ordre').order('nom')),
    tout(sb.from('hyg_releves').select('*').gte('cree_le', debut).lt('cree_le', fin).order('cree_le').limit(20000)),
    tout(sb.from('hyg_nettoyages').select('*').gte('jour', du).lte('jour', au).order('cree_le').limit(20000)),
    tout(sb.from('hyg_lots').select('*').gte('recu_le', debut).lt('recu_le', fin).order('recu_le').limit(10000)),
    tout(sb.from('hyg_etiquettes').select('*').gte('prepare_le', debut).lt('prepare_le', fin).order('prepare_le').limit(10000)),
    tout(sb.from('hyg_non_conformites').select('*').gte('cree_le', debut).lt('cree_le', fin).order('cree_le').limit(5000)),
  ]);
  const [refroid, remises, huiles] = await Promise.all([
    facultatif(sb.from('hyg_refroidissements').select('*').gte('debut_le', debut).lt('debut_le', fin).order('debut_le').limit(5000)),
    facultatif(sb.from('hyg_remises').select('*').gte('cree_le', debut).lt('cree_le', fin).order('cree_le').limit(5000)),
    facultatif(sb.from('hyg_huiles').select('*').gte('cree_le', debut).lt('cree_le', fin).order('cree_le').limit(5000)),
  ]);
  const [nuisibles, formations] = await Promise.all([facultatif(sb.from('hyg_nuisibles').select('*').gte('fait_le', du).lte('fait_le', au).order('fait_le').limit(2000)), facultatif(sb.from('hyg_formations').select('*').order('personne').limit(300))]);
  return { equipements, releves, nettoyages, lots, etiquettes, nc, refroid, remises, huiles, nuisibles, formations };
}

// Empreinte des données exportées : mêmes enregistrements (triés par identifiant, clés triées) = même empreinte
function canonique(v) {
  if (Array.isArray(v)) return '[' + v.map(canonique).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonique(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

export async function creerDossierControle({ sb, du, au, etab, infos = {}, auteur = '' }) {
  const [{ jsPDF, autoTable }, D] = await Promise.all([outilsPdf(), lire(sb, du, au)]);
  const registres = { releves: D.releves, nettoyages: D.nettoyages, lots: D.lots, etiquettes: D.etiquettes, non_conformites: D.nc,
    refroidissements: D.refroid || [], remises: D.remises || [], huiles: D.huiles || [], ...(D.nuisibles?.length ? { nuisibles: D.nuisibles } : {}) };
  const parId = a => [...a].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  const empreinte = await sha256(canonique(Object.fromEntries(Object.entries(registres).map(([k, v]) => [k, parId(v)]))));

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const L = 210, M = 14, VERT = [31, 42, 36], OR = [200, 164, 92], ROUGE = [179, 38, 30];
  doc.setProperties({ title: propre(`Registre d'hygiène ${etab} ${jourFr(du)} - ${jourFr(au)}`), subject: 'Dossier de contrôle sanitaire (HACCP)', creator: 'Le Bistrot · Hygiène' });

  // ---------------------------------------------------------------- Page de garde
  doc.setFillColor(...VERT); doc.rect(0, 0, L, 52, 'F');
  doc.setTextColor(...OR); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text('DOSSIER DE CONTRÔLE SANITAIRE', M, 18);
  doc.setTextColor(245, 239, 228); doc.setFont('times', 'normal'); doc.setFontSize(24); doc.text(propre("Registre d'hygiène (HACCP)"), M, 31);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(12); doc.text(propre(`Du ${jourFr(du)} au ${jourFr(au)}`), M, 42);
  doc.setTextColor(...VERT);
  let y = 66;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(propre(infos.nom || etab), M, y); y += 6;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  for (const l of [infos.adresse, [infos.siret && `SIRET ${infos.siret}`, infos.telephone].filter(Boolean).join(' · ')].filter(Boolean)) { doc.text(propre(l), M, y); y += 5; }
  doc.setTextColor(90, 102, 96);
  doc.text(propre(`Édité le ${dh(new Date().toISOString())}${auteur ? ' par ' + auteur : ''} depuis l'appli Hygiène du Bistrot.`), M, y + 2); y += 12;

  const rc = D.releves.filter(r => r.conforme).length;
  const ncOuv = D.nc.filter(n => n.statut !== 'traitee').length;
  const synthese = [
    ['Relevés de température', String(D.releves.length), D.releves.length ? `${Math.round(rc * 100 / D.releves.length)} % conformes · ${D.releves.length - rc} hors limites` : '—'],
    ['Nettoyages enregistrés', String(D.nettoyages.length), ''],
    ['Réceptions et lots', String(D.lots.length), `${D.lots.filter(l => l.conforme === false).length} non conformes`],
    ['Étiquettes de date limite', String(D.etiquettes.length), ''],
    ...(D.refroid ? [['Refroidissements rapides', String(D.refroid.length), `${D.refroid.filter(r => r.conforme === false).length} non conformes`],
      ['Remises en température', String(D.remises.length), `${D.remises.filter(r => r.conforme === false).length} non conformes`],
      ['Huiles de friture', String(D.huiles.length), `${D.huiles.filter(h => h.conforme === false).length} non conformes`]] : []),
    ['Non-conformités', String(D.nc.length), `${D.nc.length - ncOuv} traitées · ${ncOuv} en cours`],
  ];
  doc.setTextColor(...VERT); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Synthèse de la période', M, y); y += 2;
  autoTable(doc, { startY: y + 2, head: [['Registre', 'Nombre', 'Observations']], body: synthese.map(r => r.map(propre)), theme: 'grid',
    headStyles: { fillColor: VERT, textColor: [245, 239, 228] }, styles: { fontSize: 10, cellPadding: 2.2 }, columnStyles: { 1: { halign: 'right', cellWidth: 24 } }, margin: { left: M, right: M } });
  y = doc.lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Équipements de froid et limites', M, y);
  autoTable(doc, { startY: y + 3, head: [['Équipement', 'Limites', 'En service']],
    body: D.equipements.map(e => [propre(e.nom), propre(`${num(e.min_c)} à ${num(e.max_c)} °C`), e.actif ? 'oui' : 'retiré']), theme: 'grid',
    headStyles: { fillColor: VERT, textColor: [245, 239, 228] }, styles: { fontSize: 9.5, cellPadding: 2 }, margin: { left: M, right: M } });
  y = doc.lastAutoTable.finalY + 8;
  if (y > 230) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Intégrité des enregistrements', M, y); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 70, 66);
  const texte = [
    "Les enregistrements du registre ne peuvent être ni modifiés ni supprimés (règle tenue par la base de données) : une erreur se corrige par une non-conformité ou un nouvel enregistrement.",
    `Empreinte SHA-256 des données de ce dossier : ${empreinte}`,
    "Réexporter la même période donne la même empreinte, tant qu'aucune non-conformité de la période n'a été traitée entre-temps.",
    "Ce registre fait partie du plan de maîtrise sanitaire (PMS) de l'établissement, document distinct disponible dans l'appli.",
  ];
  for (const t of texte) { const l = doc.splitTextToSize(propre(t), L - 2 * M); doc.text(l, M, y); y += l.length * 4.2 + 1.5; }

  // ---------------------------------------------------------------- Sections
  const section = (titre, head, body, opts = {}) => {
    doc.addPage();
    doc.setTextColor(...VERT); doc.setFont('times', 'normal'); doc.setFontSize(17); doc.text(propre(titre), M, 20);
    doc.setDrawColor(...OR); doc.setLineWidth(0.6); doc.line(M, 23, L - M, 23);
    autoTable(doc, { startY: 28, head: [head.map(propre)], body: body.length ? body.map(r => r.map(propre)) : [[{ content: 'Aucun enregistrement sur la période.', colSpan: head.length }]],
      theme: 'striped', headStyles: { fillColor: VERT, textColor: [245, 239, 228], fontSize: 8.5 }, styles: { fontSize: 8.2, cellPadding: 1.6, overflow: 'linebreak' },
      alternateRowStyles: { fillColor: [247, 243, 235] }, margin: { left: M, right: M, top: 18, bottom: 16 },
      didParseCell: c => { if (c.section === 'body' && c.cell.raw === 'NON') { c.cell.styles.textColor = ROUGE; c.cell.styles.fontStyle = 'bold'; } }, ...opts });
  };
  section(`Températures (${D.releves.length})`, ['Date', 'Équipement', 'Relevé', 'Limites', 'Conforme', 'Action', 'Par'],
    D.releves.map(r => [dh(r.cree_le), r.equipement_nom, num(r.valeur) + ' °C', `${num(r.min_c)} / ${num(r.max_c)} °C`, oui(r.conforme), r.action || '', (r.par_nom || '') + (r.source && r.source !== 'manuel' ? ` (${r.source})` : '')]));
  section(`Nettoyage (${D.nettoyages.length})`, ['Date', 'Tâche', 'Par'], D.nettoyages.map(n => [dh(n.cree_le), n.tache_libelle, n.par_nom || '']));
  section(`Réceptions et lots (${D.lots.length})`, ['Reçu le', 'Produit', 'Fournisseur', 'Lot', 'DLC', 'T°', 'Conforme', 'Photos', 'Par'],
    D.lots.map(l => [dh(l.recu_le), l.produit, l.fournisseur || '', l.numero_lot || '', l.dlc ? jourFr(l.dlc) : '—', l.temperature != null ? num(l.temperature) + ' °C' : '—', oui(l.conforme), l.photos?.length ? String(l.photos.length) : '—', l.par_nom || '']));
  section(`Étiquettes de date limite (${D.etiquettes.length})`, ['Le', 'Type', 'Produit', 'Jusqu\'au', 'Par'],
    D.etiquettes.map(e => [dh(e.prepare_le), { entame: 'Entamé', decongele: 'Décongelé', congele: 'Congelé' }[e.genre] || 'Préparation', e.produit, jourFr(e.dlc), e.par_nom || '']));
  if (D.refroid) {
    section(`Refroidissement rapide (${D.refroid.length})`, ['Début', 'Plat', 'Départ', 'Fin', 'Arrivée', 'Durée', 'Conforme', 'Action', 'Par'],
      D.refroid.map(r => [dh(r.debut_le), r.produit, num(r.temp_debut) + ' °C', r.fin_le ? dh(r.fin_le) : 'en cours', r.temp_fin != null ? num(r.temp_fin) + ' °C' : '—',
        r.fin_le ? Math.round((new Date(r.fin_le) - new Date(r.debut_le)) / 60000) + ' min' : '—', oui(r.conforme), r.action || '', r.fin_par_nom || r.par_nom || '']));
    section(`Remise en température (${D.remises.length})`, ['Date', 'Plat', 'Température', 'Durée', 'Conforme', 'Action', 'Par'],
      D.remises.map(r => [dh(r.cree_le), r.produit, num(r.temp_atteinte) + ' °C', (r.duree_min ?? '—') + ' min', oui(r.conforme), r.action || '', r.par_nom || '']));
    section(`Huiles de friture (${D.huiles.length})`, ['Date', 'Friteuse', 'Opération', 'Composés polaires', 'Conforme', 'Action', 'Par'],
      D.huiles.map(h => [dh(h.cree_le), h.friteuse, h.type === 'changement' ? 'huile changée' : 'contrôle', h.polaires_pct != null ? num(h.polaires_pct) + ' %' : '—', oui(h.conforme), h.action || '', h.par_nom || '']));
  }
  if (D.nuisibles) section(`Nuisibles (${D.nuisibles.length})`, ['Date', 'Quoi', 'Prestataire', 'Constat', 'Action', 'Rapport', 'Par'], D.nuisibles.map(x => [jourFr(x.fait_le), { passage: 'Passage', controle: 'Contrôle', traces: 'Traces vues' }[x.type], x.prestataire, [x.especes, x.constat].filter(Boolean).join(' · '), x.action, x.fichier ? 'joint' : '—', x.par_nom || '']));
  if (D.formations?.length) section(`Formation à l'hygiène (${D.formations.length})`, ['Personne', 'Titre', 'Organisme', 'Date', 'Justificatif'], D.formations.map(x => [x.personne, { formation: 'Formation 14 h', diplome: 'Diplôme', experience: 'Expérience', interne: 'Formation sur place' }[x.type] + (x.intitule ? ' : ' + x.intitule : ''), x.organisme, x.obtenu_le ? jourFr(x.obtenu_le) : '—', x.fichier ? 'classé' : '—']));
  section(`Non-conformités et actions correctives (${D.nc.length})`, ['Date', 'Constat', 'Action corrective', 'État', 'Par'],
    D.nc.map(n => [dh(n.cree_le), n.constat, n.action_corrective || '', n.statut === 'traitee' ? `traitée le ${jourFr(n.traitee_le)}` : 'NON traitée', n.par_nom || '']),
    { didParseCell: c => { if (c.section === 'body' && /^NON/.test(c.cell.raw)) { c.cell.styles.textColor = ROUGE; c.cell.styles.fontStyle = 'bold'; } } });

  // ---------------------------------------------------------------- Pieds de page
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(110, 120, 115);
    doc.text(propre(`${infos.nom || etab} · Registre d'hygiène du ${jourFr(du)} au ${jourFr(au)} · empreinte ${empreinte.slice(0, 16)}…`), M, 290);
    doc.text(`Page ${i} / ${n}`, L - M, 290, { align: 'right' });
  }
  const nom = `Registre-hygiene_${du}_${au}.pdf`;
  return { blob: doc.output('blob'), nom, empreinte, pages: n };
}
