// Fichiers joints d'Hygiène (rapports de passage, attestations) : stockage privé « hygiene ».
import { sb } from '../js/outils.js';
const MAXI = 10 * 1024 * 1024;
export const champFichier = (nom = 'fichier', texte = 'Joindre une photo ou un PDF') => `<label>${texte}<input name="${nom}" type="file" accept="image/*,application/pdf"></label>`;
async function alleger(f, cote = 2000, q = .85, seuil = 700000) {   // une photo de téléphone est réduite avant l'envoi
  if (!f.type.startsWith('image/') || f.size < seuil) return f;
  try { const i = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, cote / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); return b ? new File([b], 'photo.jpg', { type: 'image/jpeg' }) : f; } catch { return f; }
}
export async function deposer(etab, dossier, f) {
  if (!f) return null; const g = dossier === 'lots' ? await alleger(f, 1600, .7, 200000) : await alleger(f), ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/heic': 'heic' }[g.type];
  if (!ext) throw new Error('Choisis une photo ou un PDF.'); if (g.size > MAXI) throw new Error('Fichier trop lourd : 10 Mo au plus.');
  const chemin = `${etab}/${dossier}/${crypto.randomUUID()}.${ext}`, { error } = await sb.storage.from('hygiene').upload(chemin, g, { contentType: g.type }); if (error) throw new Error('Le fichier n\'est pas parti : vérifie la connexion et réessaie.'); return chemin;
}
export const retirer = chemin => chemin ? sb.storage.from('hygiene').remove([chemin]) : null;
export async function ouvrir(chemin) { const w = window.open('', '_blank'), { data, error } = await sb.storage.from('hygiene').createSignedUrl(chemin, 300); if (error || !data) { w?.close(); throw new Error('Fichier introuvable.'); } if (w) { w.opener = null; w.location = data.signedUrl; } else location.href = data.signedUrl; }

// Adresses temporaires (1 h) de plusieurs photos d'un coup, gardées en mémoire
const _adresses = new Map();
export async function adresses(chemins) {
  const maintenant = Date.now(), a = [...new Set(chemins)].filter(c => c && !(_adresses.get(c)?.fin > maintenant));
  for (let i = 0; i < a.length; i += 100) { const { data } = await sb.storage.from('hygiene').createSignedUrls(a.slice(i, i + 100), 3600); (data || []).forEach(x => { if (x.signedUrl) _adresses.set(x.path, { u: x.signedUrl, fin: maintenant + 3300e3 }); }); }
  return c => _adresses.get(c)?.u || '';
}
export async function remplirPhotos(el) { const im = [...el.querySelectorAll('img[data-chemin]')]; if (!im.length) return; const u = await adresses(im.map(i => i.dataset.chemin)); im.forEach(i => { const x = u(i.dataset.chemin); if (x) i.src = x; else i.closest('.ph-img')?.classList.add('absente'); }); }
