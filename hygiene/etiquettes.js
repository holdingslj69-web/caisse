// Étiquettes de date limite : écran, dessin et impression.
// Une seule fonction dessine l'étiquette (dessiner) : aperçu, imprimante Epson en Wi-Fi, impression de l'appareil et PDF donnent le même résultat.
// Repères de durée : arrêté du 21/12/2009 (annexe I : températures ; annexe IV : 3 jours, règle de la restauration collective reprise comme repère)
// et guide de bonnes pratiques d'hygiène du restaurateur. La durée reste fixée par l'exploitant dans son plan de maîtrise sanitaire.
import { sb, traduire, esc, toast, modale } from '../js/outils.js';
import { envoyerEpson } from '../js/impression.js';

export const GENRES = {
  preparation: { nom: 'Préparation maison', bande: 'PRÉPARATION', fait: 'Fait le', jours: 3, choix: [0, 1, 2, 3], max: 3, garde: '0 à +3 °C', ex: 'Ex. : Sauce Nantua',
    aide: 'Trois jours au plus après la fabrication, sauf étude de durée de vie. Le jour même pour le cru (tartare, mayonnaise maison aux œufs crus).', trop: 'Plus de 3 jours : il faut une étude de durée de vie dans ton plan de maîtrise sanitaire.' },
  entame: { nom: 'Produit entamé', bande: 'ENTAMÉ', fait: 'Ouvert le', jours: 1, choix: [1, 2, 5, 15], max: 2, garde: '0 à +3 °C', ex: 'Ex. : Crème liquide 35 %',
    aide: 'Suis d\'abord la durée « après ouverture » de l\'emballage. Sinon : 1 jour (2 au plus) pour le fragile, 5 jours pour charcuterie sèche et fromages affinés, 15 jours pour moutarde, cornichons, beurre.', trop: 'Seulement pour les produits peu fragiles (charcuterie sèche, fromages affinés, condiments, beurre).' },
  decongele: { nom: 'Décongelé', bande: 'DÉCONGELÉ', fait: 'Sorti le', jours: 2, choix: [1, 2, 3], max: 3, garde: '0 à +4 °C', ex: 'Ex. : Dos de cabillaud', pied: 'NE PAS RECONGELER',
    aide: 'On compte depuis la sortie du congélateur, 3 jours au plus. Décongèle au frigo, jamais sur le plan de travail.', trop: 'Plus de 3 jours après la sortie : à justifier dans ton plan de maîtrise sanitaire.' },
  congele: { nom: 'Mis au congélateur', bande: 'CONGELÉ', fait: 'Congelé le', jours: 60, choix: [30, 60, 90], max: 90, garde: '-18 °C', ex: 'Ex. : Fond de veau',
    aide: 'Congèle un produit frais, le plus tôt possible, en petites portions. Jamais un produit déjà décongelé.', trop: 'Plus de 3 mois : au-delà des repères habituels.' },
};
const GARDES = ['0 à +2 °C', '0 à +3 °C', '0 à +4 °C', '-18 °C'];
const GARDE_AIDE = { '0 à +2 °C': 'poisson frais, viande hachée', '0 à +3 °C': 'préparations maison', '0 à +4 °C': 'viande, volaille, crème', '-18 °C': 'congelé' };
const ALLERGENES = ['Gluten', 'Crustacés', 'Œufs', 'Poisson', 'Arachides', 'Soja', 'Lait', 'Fruits à coque', 'Céleri', 'Moutarde', 'Sésame', 'Sulfites', 'Lupin', 'Mollusques'];
const PARIS = 'Europe/Paris', jour = d => new Date(d).toLocaleDateString('fr-FR', { timeZone: PARIS, weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '').toUpperCase();
const court = d => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { timeZone: PARIS, day: '2-digit', month: '2-digit', year: '2-digit' }), heure = d => new Date(d).toLocaleTimeString('fr-FR', { timeZone: PARIS, hour: '2-digit', minute: '2-digit' });
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const finDuJour = n => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(23, 59, 59, 0); return d; };
const duree = n => n === 0 ? 'Aujourd\'hui' : n >= 30 ? `${n / 30} mois` : `${n} jour${n > 1 ? 's' : ''}`;

// ====================================================================== Dessin (largeur et hauteur en mm, pt = points par mm)
export function dessiner(e, { l = 62, h = 40 } = {}, pt = 8) {
  const c = document.createElement('canvas'); c.width = Math.round(l * pt); c.height = Math.round(h * pt); const x = c.getContext('2d'), k = Math.min(l / 62, h / 40) * pt, W = c.width, H = c.height, m = 2.2 * k, G = GENRES[e.genre] || GENRES.preparation, rappel = e.genre === 'rappel';
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.fillStyle = '#000'; x.textBaseline = 'alphabetic';
  const police = (t, g = 700) => { x.font = `${g} ${t * k}px Arial, Helvetica, sans-serif`; }, ecrire = (t, X, Y, T, { g = 700, al = 'left', maxi = W - 2 * m } = {}) => { let u = T; police(u, g); while (x.measureText(t).width > maxi && u > 1.6) { u *= .95; police(u, g); } x.textAlign = al; x.fillText(t, X, Y); };
  const bh = 6 * k; x.fillRect(0, 0, W, bh); x.fillStyle = '#fff'; ecrire(rappel ? 'RAPPEL' : G.bande, m, bh * .74, 4.1, { maxi: W * .56 }); if (!rappel && e.conservation) ecrire(e.conservation, W - m, bh * .74, 3.8, { al: 'right', maxi: W * .4 }); x.fillStyle = '#000';
  // Nom du produit : une ou deux lignes, le plus gros possible
  const bas = H - 2 * k, lignes = T => { police(T); const o = []; let a = ''; for (const w of String(e.produit).split(/\s+/)) { const b = a ? a + ' ' + w : w; if (a && x.measureText(b).width > W - 2 * m) { o.push(a); a = w; } else a = b; } o.push(a); return o; };
  let T = 6.2, L = lignes(T); while ((L.length > 2 || L.some(t => x.measureText(t).width > W - 2 * m) || (L.length === 2 && T > 4.6)) && T > 2.6) { T -= .2; L = lignes(T); } L = L.slice(0, 2);
  let y = bh + (L.length === 2 ? T * 1.02 : T * 1.15) * k; L.forEach((t, i) => ecrire(t, m, y + i * T * 1.05 * k, T));
  if (rappel) { x.strokeStyle = '#000'; x.lineWidth = .6 * k; x.strokeRect(m, H * .52, W - 2 * m, H * .3); ecrire('NE PAS UTILISER', W / 2, H * .52 + H * .3 * .5 + 2.2 * k, 6.4, { al: 'center', maxi: W - 4 * m }); if (e.lot) ecrire('Lot ' + e.lot, m, bas, 3, { g: 400 }); return c; }
  const infos = []; const l1 = [e.lot && 'Lot ' + e.lot, e.dlc_origine && 'Emballage : ' + court(e.dlc_origine)].filter(Boolean).join(' · '); if (l1) infos.push(l1); if (e.allergenes) infos.push('Allergènes : ' + e.allergenes); const pied = [G.pied, e.par].filter(Boolean).join(' · ');
  const yf = bas - (infos.length + (pied ? 1 : 0) - 1) * 3 * k, tr = yf - (infos.length || pied ? 3.4 : 0) * k; [...infos, pied].filter(Boolean).forEach((t, i) => ecrire(t, m, yf + i * 3 * k, 2.55, { g: t === pied && G.pied ? 700 : 400 }));
  // Date limite : ce qu'on lit en premier, à bout de bras
  const gros = 8.6, yd = tr - .6 * k; ecrire(jour(e.dlc), W - m, yd, gros, { al: 'right', maxi: W * .58 }); ecrire('À CONSOMMER', m, yd - 3.5 * k, 2.9, { maxi: W * .34 }); ecrire('JUSQU\'AU', m, yd - .2 * k, 2.9, { maxi: W * .34 });
  x.fillRect(m, yd - gros * .93 * k, W - 2 * m, .35 * k); ecrire(`${G.fait} ${court(e.prepare_le)} à ${heure(e.prepare_le)}`, m, yd - gros * .93 * k - 1.1 * k, 2.9, { g: 400 });
  return c;
}

// ====================================================================== Impression
const CLE = 'hygiene-imprimante', DEFAUT = { mode: 'systeme', l: 62, h: 40, adresse: '', https: true };
export const imprimante = () => { try { return { ...DEFAUT, ...JSON.parse(localStorage.getItem(CLE) || '{}') }; } catch { return { ...DEFAUT }; } };
const estRegle = () => { try { return !!localStorage.getItem(CLE); } catch { return false; } };
const estApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Image noir et blanc, 1 point = 1 bit, comme l'attend l'imprimante Epson
export function versPoints(c) { const W = Math.ceil(c.width / 8) * 8, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, o = new Uint8Array(W / 8 * c.height); for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11 < 140) o[y * W / 8 + (x >> 3)] |= 128 >> (x & 7); } let s = ''; for (const b of o) s += String.fromCharCode(b); return { largeur: W, hauteur: c.height, base64: btoa(s) }; }
export function xmlEtiquette(c, n = 1) { const p = versPoints(c), une = `<image width="${p.largeur}" height="${p.hauteur}" color="color_1" mode="mono" align="center">${p.base64}</image><cut type="feed"/>`; return '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">' + une.repeat(n) + '</epos-print></s:Body></s:Envelope>'; }
async function versPdf(c, I, n) {
  if (!window.jspdf?.jsPDF) await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = new URL('../js/vendor/jspdf.umd.min.js', import.meta.url).href; s.onload = ok; s.onerror = () => ko(new Error('Connexion perdue : réessaie.')); document.head.append(s); });
  const o = I.l >= I.h ? 'landscape' : 'portrait', p = new window.jspdf.jsPDF({ unit: 'mm', format: [I.l, I.h], orientation: o, compress: true }); for (let i = 0; i < n; i++) { if (i) p.addPage([I.l, I.h], o); p.addImage(c, 'PNG', 0, 0, I.l, I.h, 'e', 'FAST'); }
  return new File([p.output('blob')], 'etiquette.pdf', { type: 'application/pdf' });
}
function parAppareil(c, I, n) {
  const z = document.querySelector('#print'), st = document.createElement('style'); st.textContent = `@page { size: ${I.l}mm ${I.h}mm; margin: 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } #print img { display: block; width: 100%; max-width: ${I.l}mm; break-after: page; } #print img:last-child { break-after: auto; } }`; document.head.append(st);
  const u = c.toDataURL('image/png'); z.innerHTML = `<img src="${u}" alt="">`.repeat(n); addEventListener('afterprint', () => { st.remove(); z.innerHTML = ''; }, { once: true });
  Promise.all([...z.querySelectorAll('img')].map(i => i.decode().catch(() => {}))).then(() => window.print());
}
export async function imprimerEtiquette(e, n = 1) {
  const I = imprimante();
  if (I.mode === 'epson') {
    try { await envoyerEpson(I.adresse, xmlEtiquette(dessiner(e, I, 8), n), I.https); toast(n > 1 ? `${n} étiquettes imprimées` : 'Étiquette imprimée'); return true; }
    catch (x) { const r = x.name === 'AbortError' || /fetch|network|load failed/i.test(x.message) ? 'elle ne répond pas (allumée ? même Wi-Fi ? certificat accepté ?)' : x.message; apercu(e, n, `L'imprimante n'a pas imprimé : ${r}. L'étiquette est bien enregistrée.`); return false; }
  }
  if (estApple()) return apercu(e, n), true;   // iPhone et iPad : le PDF garde la bonne taille, l'impression de page web non
  parAppareil(dessiner(e, I, 24), I, n); return true;
}
function apercu(e, n, erreur = '') {
  const I = imprimante(), c = dessiner(e, I, 24); c.className = 'et-vue'; const m = modale(`<h2>Étiquette prête</h2>${erreur ? `<p class="erreur">${esc(erreur)}</p>` : ''}<div class="et-cadre"></div><div class="actions"><button class="btn" data-fermer>Fermer</button>${erreur ? '<button class="btn" data-re>Réessayer</button>' : ''}<button class="btn primary" data-imp disabled>Imprimer</button></div>${estApple() ? '<p class="small muted">Dans la fenêtre qui s\'ouvre, touche « Imprimer » puis choisis ton imprimante à étiquettes.</p>' : ''}`);
  m.querySelector('.et-cadre').append(c); m.querySelector('[data-re]')?.addEventListener('click', () => { m.fermer(); imprimerEtiquette(e, n); }); const b = m.querySelector('[data-imp]');
  if (!estApple()) { b.disabled = false; b.onclick = () => { m.fermer(); parAppareil(c, I, n); }; return; }
  versPdf(c, I, n).then(f => { b.disabled = false; b.onclick = async () => { try { if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }); else window.open(URL.createObjectURL(f), '_blank'); m.fermer(); } catch (x) { if (x.name !== 'AbortError') toast('Impression impossible : réessaie.', 'err'); } }; }).catch(x => toast(x.message, 'err'));
}
export function reglerImprimante(fini = () => {}) {
  const I = imprimante(), tailles = [[62, 40, '62 × 40 mm (conseillé)'], [62, 29, '62 × 29 mm'], [58, 40, '58 × 40 mm'], [50, 30, '50 × 30 mm'], [80, 50, '80 × 50 mm'], [72, 40, '72 × 40 mm (rouleau de 80)']], libre = !tailles.some(t => t[0] === I.l && t[1] === I.h);
  const m = modale(`<form><h2>Imprimante à étiquettes</h2><p class="small muted">Ce réglage vaut pour cet appareil seulement.</p>
    <label class="check"><input type="radio" name="mode" value="systeme" ${I.mode !== 'epson' ? 'checked' : ''}> <span><b>N'importe quelle imprimante à étiquettes</b><small>Brother, Dymo, Zebra… installée sur l'ordinateur, ou AirPrint sur iPhone et iPad. Deux touches : Créer, puis Imprimer.</small></span></label>
    <label class="check"><input type="radio" name="mode" value="epson" ${I.mode === 'epson' ? 'checked' : ''}> <span><b>Epson en réseau (TM)</b><small>Une seule touche, sans fenêtre. Avec un rouleau autocollant sur le modèle à étiquettes TM-L100.</small></span></label>
    <div data-ep><label>Adresse de l'imprimante<input name="adresse" value="${esc(I.adresse)}" placeholder="Ex. : 192.168.1.60" inputmode="decimal" autocapitalize="none"></label><label class="check"><input type="checkbox" name="https" ${I.https ? 'checked' : ''}> Connexion sécurisée (laisser coché)</label><p class="small muted">La première fois, ouvre <a data-cert target="_blank" rel="noopener">la page de l'imprimante</a> et accepte le certificat.</p></div>
    <label>Taille de l'étiquette<select name="t">${tailles.map(([a, b, t]) => `<option value="${a}x${b}" ${a === I.l && b === I.h ? 'selected' : ''}>${t}</option>`).join('')}<option value="libre" ${libre ? 'selected' : ''}>Autre taille…</option></select></label>
    <div class="deux" data-lib><label>Largeur (mm)<input name="l" type="number" min="30" max="110" value="${I.l}"></label><label>Hauteur (mm)<input name="h" type="number" min="20" max="150" value="${I.h}"></label></div>
    <div class="actions"><button type="button" class="btn" data-essai>Imprimer un essai</button><button class="btn primary">Enregistrer</button></div></form>`);
  const f = m.querySelector('form'), maj = () => { const ep = f.mode.value === 'epson'; m.querySelector('[data-ep]').hidden = !ep; m.querySelector('[data-lib]').hidden = f.t.value !== 'libre'; m.querySelector('[data-cert]').href = `https://${f.adresse.value.trim() || '192.168.1.60'}/`; };
  const garder = () => { const [a, b] = f.t.value === 'libre' ? [Number(f.l.value), Number(f.h.value)] : f.t.value.split('x').map(Number), ad = f.adresse.value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); if (!(a >= 30 && a <= 110 && b >= 20 && b <= 150)) { toast('Taille impossible.', 'err'); return false; } if (f.mode.value === 'epson' && !/^[\w.-]+(:\d+)?$/.test(ad)) { toast('Indique l\'adresse de l\'imprimante.', 'err'); return false; } try { localStorage.setItem(CLE, JSON.stringify({ mode: f.mode.value, l: a, h: b, adresse: ad, https: f.https.checked })); } catch { toast('Cet appareil ne garde pas les réglages.', 'err'); return false; } return true; };
  f.addEventListener('input', maj); maj();
  m.querySelector('[data-essai]').onclick = () => { if (garder()) { m.fermer(); fini(); imprimerEtiquette({ genre: 'preparation', produit: 'Essai d\'impression', prepare_le: new Date(), dlc: finDuJour(3), conservation: '0 à +3 °C', lot: 'ESSAI' }); } };
  f.onsubmit = e => { e.preventDefault(); if (garder()) { m.fermer(); toast('Imprimante enregistrée'); fini(); } };
}

// ====================================================================== Écran
// ctx : { D, moi, recharger }. preselection : lot venu de la Réception
const versDessin = (e, D) => { const l = e.lot_id && D.lots.find(x => x.id === e.lot_id); return { genre: 'preparation', conservation: '', ...e, lot: l?.numero_lot || '', par: String(e.par_nom || '').split(' ')[0] }; };
export const aSurveiller = D => D.v4 ? D.etiquettes.filter(e => e.genre !== 'congele' && !D.sorties.has(e.id) && new Date(e.dlc) < finDuJour(0).getTime() + 1000 && new Date(e.dlc) > Date.now() - 4 * 864e5) : [];
export async function sortir(id, motif, recharger) { const { error } = await sb.from('hyg_sorties').insert({ etiquette_id: id, motif }); if (error && !/duplicate|unique/i.test(error.message)) return toast(traduire(error.message), 'err'); toast(motif === 'jete' ? 'Noté : jeté' : 'Noté : utilisé'); await recharger(); }
export const ligneSurveiller = e => { const passe = new Date(e.dlc) < new Date(); return `<div class="element ${passe ? 'ko' : ''}"><div><b>${esc(e.produit)}</b><small>${passe ? 'date dépassée depuis le ' + court(e.dlc) + ' : ne pas servir' : 'à consommer aujourd\'hui'}</small></div><span class="et-deux">${passe ? '' : `<button class="btn petit" data-sorti="utilise" data-id="${e.id}">Utilisé</button>`}<button class="btn petit${passe ? ' danger' : ''}" data-sorti="jete" data-id="${e.id}">Jeté</button></span></div>`; };

let brouillon = null, redessin = null;
export function preparerDepuisLot(l) { brouillon = { ...neuf('entame'), produit: l.produit, lot: l.id, origine: l.dlc || '' }; }
const neuf = (genre = 'preparation') => ({ genre, produit: '', jours: GENRES[genre].jours, garde: GENRES[genre].garde, lot: '', origine: '', allergenes: [], n: 1 });
export function vueEtiquettes(el, { D, moi, recharger }) {
  const B = brouillon ||= neuf(), I = imprimante(), lots = D.lots.filter(l => l.id === B.lot || Date.now() - new Date(l.recu_le) < 60 * 864e5).slice(0, 80);
  const vus = new Set(), modeles = D.etiquettes.filter(e => { const k = (e.genre || 'preparation') + e.produit.toLowerCase(); if (vus.has(k) || (e.genre || 'preparation') !== B.genre) return false; vus.add(k); return true; }).slice(0, 10), S = aSurveiller(D);
  el.innerHTML = `<div class="titre-ligne"><h2>Étiquettes</h2><button class="btn petit" data-regler>${estRegle() ? `Imprimante · ${I.l} × ${I.h} mm` : 'Régler l\'imprimante'}</button></div>
    ${S.length ? `<h3>À utiliser ou à jeter</h3><div class="liste">${S.map(ligneSurveiller).join('')}</div>` : ''}
    <form id="form-etiq" class="carte et-form"><div class="et-champs">
      <div class="puces" role="group" aria-label="Quel produit ?">${Object.entries(GENRES).map(([k, g]) => `<button type="button" class="puce ${B.genre === k ? 'actif' : ''}" data-genre="${k}" ${!D.v4 && k !== 'preparation' ? 'hidden' : ''}>${g.nom}</button>`).join('')}</div>
      ${modeles.length ? `<div class="puces et-refaire"><span class="small muted">Refaire :</span>${modeles.map(e => `<button type="button" class="puce" data-modele="${e.id}">${esc(e.produit)}</button>`).join('')}</div>` : ''}
      <label>Nom du produit<input name="produit" maxlength="120" required autocomplete="off" value="${esc(B.produit)}" placeholder="${GENRES[B.genre].ex}"></label>
      <p class="et-l">Se garde</p><div class="puces" data-durees></div><label data-autre hidden>Nombre de jours<input name="jours" type="number" min="0" max="365" inputmode="numeric"></label><p class="small muted" data-aide></p><p class="et-attention" data-trop hidden></p>
      ${D.v4 ? `<p class="et-l">Température</p><div class="puces">${GARDES.map(g => `<button type="button" class="puce ${B.garde === g ? 'actif' : ''}" data-garde="${g}">${g}<small>${GARDE_AIDE[g]}</small></button>`).join('')}</div>` : ''}
      <details ${B.lot || B.origine || B.allergenes.length || ['entame', 'decongele'].includes(B.genre) ? 'open' : ''}><summary>Lot, date de l'emballage, allergènes</summary>
        <div class="deux"><label>Produit reçu (lot)<select name="lot"><option value="">—</option>${lots.map(l => `<option value="${l.id}" ${B.lot === l.id ? 'selected' : ''}>${esc(l.produit)}${l.numero_lot ? ' · lot ' + esc(l.numero_lot) : ''}${l.dlc ? ' · ' + court(l.dlc) : ''}</option>`).join('')}</select></label>
        ${D.v4 ? `<label>Date sur l'emballage<input name="origine" type="date" value="${B.origine}"></label>` : ''}</div>
        ${D.v4 ? `<div class="puces et-al">${ALLERGENES.map(a => `<button type="button" class="puce ${B.allergenes.includes(a) ? 'actif' : ''}" data-al="${a}">${a}</button>`).join('')}</div>` : ''}</details>
      </div><div class="et-cote"><div class="et-cadre" aria-label="Aperçu de l'étiquette"></div><div class="et-nb"><span>Nombre</span><button type="button" class="btn" data-moins aria-label="Une de moins">−</button><output>${B.n}</output><button type="button" class="btn" data-plus aria-label="Une de plus">＋</button></div><button class="btn primary grand">Imprimer</button></div></form>
    <h3>Dernières étiquettes</h3><div class="liste">${D.etiquettes.slice(0, 40).map(e => { const s = D.sorties.get(e.id); return `<div class="element ${s || new Date(e.dlc) < new Date() ? 'passe' : ''}"><div><b>${esc(e.produit)}</b><small>${(GENRES[e.genre] || GENRES.preparation).nom} · ${court(e.prepare_le)} à ${heure(e.prepare_le)} · jusqu'au ${court(e.dlc)} · ${esc(e.par_nom || '')}${s ? ' · ' + (s === 'jete' ? 'jeté' : 'utilisé') : ''}</small></div><button class="btn petit" data-imprimer="${e.id}">Réimprimer</button></div>`; }).join('') || '<p class="vide">Aucune étiquette pour l\'instant.</p>'}</div>
    <p class="small muted">📌 Ces durées sont des repères. Celles de ton plan de maîtrise sanitaire font foi ; fais-les valider par un professionnel de l'hygiène.</p>`;
  const f = el.querySelector('#form-etiq'), q = s => el.querySelector(s);
  const bride = () => ['entame', 'decongele'].includes(B.genre) && B.origine;
  const limite = () => { let d = finDuJour(B.jours), coupe = false; if (bride()) { const o = new Date(B.origine + 'T23:59:59'); if (o < d) { d = o; coupe = true; } } return { d, coupe }; };
  const maj = () => {
    const G = GENRES[B.genre], { d, coupe } = limite(), autre = !G.choix.includes(B.jours), depasse = B.origine && new Date(B.origine + 'T23:59:59') < new Date();
    q('[data-durees]').innerHTML = [...G.choix.map(n => `<button type="button" class="puce ${B.jours === n ? 'actif' : ''}" data-j="${n}">${duree(n)}</button>`), `<button type="button" class="puce ${autre ? 'actif' : ''}" data-j="autre">Autre</button>`].join(''); q('[data-autre]').hidden = !autre; if (autre && document.activeElement !== f.jours) f.jours.value = B.jours;
    q('[data-aide]').textContent = G.aide; const t = depasse ? `La date de l'emballage est dépassée. ${bride() ? 'Ce produit ne peut plus être utilisé.' : 'Si c\'est une DLC (« à consommer jusqu\'au »), jette le produit.'}` : coupe ? `Date ramenée au ${court(d)} : on ne dépasse jamais celle de l'emballage.` : B.jours > G.max ? G.trop : ''; q('[data-trop]').hidden = !t; q('[data-trop]').textContent = t;
    const l = D.lots.find(x => x.id === B.lot), c = dessiner({ genre: B.genre, produit: B.produit || 'Nom du produit', prepare_le: new Date(), dlc: d, conservation: B.garde, lot: l?.numero_lot, dlc_origine: B.origine || null, allergenes: B.allergenes.join(', '), par: String(moi.nom).split(' ')[0] }, imprimante(), 12); c.className = 'et-vue'; q('.et-cadre').replaceChildren(c); q('.et-nb output').textContent = B.n;
    q('.btn.primary.grand').textContent = B.n > 1 ? `Imprimer ${B.n} étiquettes` : 'Imprimer l\'étiquette'; q('.btn.primary.grand').disabled = !!(depasse && bride());
  };
  redessin = () => vueEtiquettes(el, { D, moi, recharger }); maj();
  f.addEventListener('input', e => { if (e.target.name === 'produit') B.produit = e.target.value; if (e.target.name === 'jours') B.jours = Math.max(0, Math.min(365, Math.round(Number(e.target.value)) || 0)); if (e.target.name === 'origine') B.origine = e.target.value; if (e.target.name === 'lot') { B.lot = e.target.value; const l = D.lots.find(x => x.id === B.lot); if (f.origine) f.origine.value = B.origine = l?.dlc || ''; if (l && !B.produit) f.produit.value = B.produit = l.produit; } maj(); });
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if ('regler' in d) return reglerImprimante(redessin); if (d.sorti) { b.disabled = true; return sortir(d.id, d.sorti, recharger); }
    if (d.genre) { const p = B.produit; brouillon = { ...neuf(d.genre), produit: p, lot: B.lot, origine: B.origine, allergenes: B.allergenes }; return redessin(); }
    if (d.modele) { const x = D.etiquettes.find(y => y.id === d.modele), j = Math.max(0, Math.round((new Date(isoLocal(new Date(x.dlc)) + 'T12:00') - new Date(isoLocal(new Date(x.prepare_le)) + 'T12:00')) / 864e5)); brouillon = { ...neuf(x.genre || 'preparation'), produit: x.produit, jours: x.dlc_origine && ['entame', 'decongele'].includes(x.genre) ? GENRES[x.genre].jours : j, garde: x.conservation || GENRES[x.genre || 'preparation'].garde, allergenes: x.allergenes ? x.allergenes.split(', ') : [] }; return redessin(); }
    if (d.j) { if (d.j === 'autre') { B.jours = GENRES[B.genre].jours >= 30 ? 120 : 4; maj(); f.jours.focus(); f.jours.select(); } else B.jours = Number(d.j); return maj(); }
    if (d.garde) { B.garde = d.garde; el.querySelectorAll('[data-garde]').forEach(x => x.classList.toggle('actif', x === b)); return maj(); }
    if (d.al) { B.allergenes = B.allergenes.includes(d.al) ? B.allergenes.filter(a => a !== d.al) : ALLERGENES.filter(a => a === d.al || B.allergenes.includes(a)); b.classList.toggle('actif'); return maj(); }
    if ('moins' in d || 'plus' in d) { B.n = Math.max(1, Math.min(20, B.n + ('plus' in d ? 1 : -1))); return maj(); }
    if (d.imprimer) return imprimerEtiquette(versDessin(D.etiquettes.find(x => x.id === d.imprimer), D));
  };
  f.onsubmit = async e => {
    e.preventDefault(); const b = q('.btn.primary.grand'), { d } = limite(); b.disabled = true; const n = B.n;
    const ligne = { produit: B.produit.trim(), dlc: d.toISOString(), lot_id: B.lot || null, ...(D.v4 ? { genre: B.genre, conservation: B.garde, dlc_origine: B.origine || null, allergenes: B.allergenes.join(', '), exemplaires: n } : {}) };
    const { data, error } = await sb.from('hyg_etiquettes').insert(ligne).select().single(); if (error) { b.disabled = false; return toast(traduire(error.message), 'err'); }
    brouillon = neuf(B.genre); await recharger(); imprimerEtiquette(versDessin(data, D), n);
  };
}
