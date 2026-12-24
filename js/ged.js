// Documents (GED) : fonctions communes à l'appli Documents et à Brigade (dépôt d'un fichier, ouverture, recherche par facture).
// Le fichier est gardé tel quel dans le stockage privé « ged » avec son empreinte SHA-256 ; un même fichier n'est jamais rangé deux fois.
import { sb, rpc } from './outils.js';

let owner = null;
export async function gedMoi() { const m = await rpc('ged_moi'); owner = m.owner; return m; }
export async function empreinte(fichier) {
  const h = await crypto.subtle.digest('SHA-256', await fichier.arrayBuffer());
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const extension = f => (f.name || '').match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() || ({ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'text/xml': 'xml', 'application/xml': 'xml' }[f.type] || 'bin');
export function formatDe(f) {
  const e = extension(f);
  if (e === 'xml') return 'XML';
  if (e === 'pdf') return 'PDF';
  if (/^(jpe?g|png|webp|heic|gif)$/.test(e)) return 'Photo';
  return e.toUpperCase();
}

// Range un fichier ; meta : { type, fournisseur, fournisseur_id, date_doc, numero, montant_ht, montant_ttc, titre, mots, format, source, brigade_facture_id }
// Renvoie le document (existant si ce fichier était déjà rangé : on complète alors le lien vers Brigade).
export async function gedClasser(fichier, meta = {}) {
  if (!owner) await gedMoi();
  if (fichier.size > 20 * 1024 * 1024) throw new Error('Fichier trop lourd (20 Mo au plus).');
  const hash = await empreinte(fichier);
  const deja = await sb.from('ged_documents').select('*').eq('empreinte', hash).maybeSingle();
  if (deja.data) {
    if (meta.brigade_facture_id && !deja.data.brigade_facture_id) {
      const champs = { brigade_facture_id: meta.brigade_facture_id };
      for (const k of ['fournisseur', 'fournisseur_id', 'numero', 'date_doc', 'montant_ht', 'montant_ttc']) if (!deja.data[k] && meta[k] != null && meta[k] !== '') champs[k] = meta[k];
      await sb.from('ged_documents').update(champs).eq('id', deja.data.id);
      return { ...deja.data, ...champs, deja: true };
    }
    return { ...deja.data, deja: true };
  }
  const d = meta.date_doc && /^\d{4}-\d{2}-\d{2}$/.test(meta.date_doc) ? meta.date_doc : new Date().toISOString().slice(0, 10);
  const chemin = `${owner}/${d.slice(0, 4)}/${d.slice(5, 7)}/${crypto.randomUUID()}.${extension(fichier)}`;
  const up = await sb.storage.from('ged').upload(chemin, fichier, { contentType: fichier.type || 'application/octet-stream', upsert: false });
  if (up.error) throw new Error('Envoi du fichier impossible : ' + up.error.message);
  const ligne = {
    owner_id: owner, chemin, empreinte: hash, nom_fichier: (fichier.name || 'document').slice(0, 200), mime: (fichier.type || '').slice(0, 100), taille: fichier.size,
    type: meta.type || 'facture', titre: (meta.titre || '').slice(0, 160), fournisseur: (meta.fournisseur || '').slice(0, 120), fournisseur_id: (meta.fournisseur_id || '').slice(0, 200),
    date_doc: meta.date_doc || null, numero: (meta.numero || '').slice(0, 80), montant_ht: meta.montant_ht ?? null, montant_ttc: meta.montant_ttc ?? null,
    mots: (meta.mots || '').slice(0, 4000), format: (meta.format || formatDe(fichier)).slice(0, 30), source: meta.source || 'import', brigade_facture_id: meta.brigade_facture_id || null,
  };
  if (/^\d{4}-\d{2}-\d{2}$/.test(meta.echeance || '')) ligne.echeance = meta.echeance;
  let r = await sb.from('ged_documents').insert(ligne).select().single();
  if (r.error && 'echeance' in ligne && /echeance/.test(r.error.message)) { delete ligne.echeance; r = await sb.from('ged_documents').insert(ligne).select().single(); }   // ged_v2 pas encore lancé
  if (r.error) { await sb.storage.from('ged').remove([chemin]).catch(() => {}); throw new Error(r.error.message); }
  return r.data;
}
export async function gedUrl(chemin, minutes = 10) {
  const r = await sb.storage.from('ged').createSignedUrl(chemin, minutes * 60);
  if (r.error) throw new Error('Document introuvable : ' + r.error.message);
  return r.data.signedUrl;
}
export async function gedDeLaFacture(factureId) {
  const r = await sb.from('ged_documents').select('*').eq('brigade_facture_id', factureId).limit(1).maybeSingle();
  return r.data || null;
}
