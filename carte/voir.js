// Page client de La Carte : ouverte par le QR code posé sur les tables (aucun compte, aucun cookie, aucun suivi).
// ?c=<lien>  : carte publiée de l'établissement
// ?apercu=1  : aperçu du gérant connecté (même avant publication)
// &papier=1  : version papier A4, ajustée sur une page, puis impression
import { CONFIG } from '../js/config.js';
import '../js/applis.js';   // pied de page : version et informations légales
import { htmlCarte, echap, cssTypo } from './commun.js';

// Réglages du texte : une feuille de style ajoutée à la page (et mise à jour en direct dans l'aperçu du gérant)
function appliquerTypo(typo) {
  let st = document.getElementById('typo');
  if (!st) { st = document.createElement('style'); st.id = 'typo'; document.head.appendChild(st); }
  st.textContent = cssTypo(typo || {});
}
const q = new URLSearchParams(location.search);
const papier = q.get('papier') === '1';
const zone = document.getElementById('carte');

async function lire() {
  if (q.get('apercu') === '1') {
    const { sb } = await import('../js/outils.js');
    const { data, error } = q.get('s') ? await sb.rpc('carte_apercu_speciale', { p_id: q.get('s') }) : await sb.rpc('carte_apercu');
    if (error) throw new Error(error.message);
    return data;
  }
  const lien = (q.get('c') || '').trim();
  if (!lien) return null;
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/carte_publique`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${CONFIG.supabaseKey}` },
    body: JSON.stringify({ p_lien: lien }),
  });
  if (!r.ok) throw new Error('indisponible');
  return r.json();
}

// Version papier : réduit le texte jusqu'à tenir sur une page A4 (sans descendre sous 70 %)
function ajusterPapier() {
  const hautMax = zone.getBoundingClientRect().width * 297 / 210;
  zone.style.minHeight = '0';   // mesurer le contenu réel, pas la hauteur minimale de la feuille
  for (let t = 1; t >= 0.7; t -= 0.025) {
    zone.style.setProperty('--taille', t.toFixed(3));
    if (zone.scrollHeight <= hautMax - 2) break;
  }
  zone.style.minHeight = '';
}

// Mise en page : style, couleurs « Ma carte », colonnes, pointillés (déconseillés, désactivés sauf choix contraire)
function appliquerMiseEnPage(mp) {
  const b = document.body;
  [...b.classList].filter(k => /^(style-|titres-)/.test(k) || ['une-colonne', 'avec-points'].includes(k)).forEach(k => b.classList.remove(k));
  ['--creme', '--carte', '--vert', '--gris', '--ligne', '--or'].forEach(v => b.style.removeProperty(v));
  mp = mp || {};
  const style = mp.style || 'bistrot';
  b.classList.add('style-' + String(style).replace(/[^a-z]/g, ''));
  if (Number(mp.colonnes) === 1) b.classList.add('une-colonne');
  if (mp.points) b.classList.add('avec-points');
  // Style « Ma carte » : couleurs vérifiées dans l'appli du gérant pour rester lisibles
  const perso = style === 'perso' && mp.couleurs;
  if (perso) {
    const hex = v => /^#[0-9a-f]{6}$/i.test(v || '') ? v : null, st = b.style;
    const fond = hex(perso.fond), texte = hex(perso.texte), accent = hex(perso.accent);
    if (fond) { st.setProperty('--creme', fond); st.setProperty('--carte', fond); }
    if (texte) { st.setProperty('--vert', texte); st.setProperty('--gris', `color-mix(in srgb, ${texte} 70%, ${fond || '#fff'})`); st.setProperty('--ligne', `color-mix(in srgb, ${texte} 18%, ${fond || '#fff'})`); }
    if (accent) st.setProperty('--or', accent);
    b.classList.add('titres-' + (['serif', 'manuscrit', 'sans'].includes(mp.titres) ? mp.titres : 'serif'));
  }
}

let carte = null;
async function afficher(c) {
  appliquerTypo(c && c.typo);
  appliquerMiseEnPage(c && c.mise_en_page);
  document.querySelector('.barre-papier')?.remove();
  if (c && c.indisponible) {
    document.title = `${c.titre} · La carte`;
    zone.innerHTML = `<div class="absente"><h1>${echap(c.titre)}</h1><p>${echap(c.message)}</p></div>`;
  } else if (!c) {
    zone.innerHTML = '<div class="absente"><h1>Carte indisponible</h1><p>Cette carte n\'est pas en ligne pour le moment. Demandez-la à notre équipe, avec plaisir !</p></div>';
  } else {
    document.title = `${c.titre} · La carte`;
    document.body.classList.toggle('papier', papier);
    zone.innerHTML = htmlCarte(c, { papier });
    if (papier) {
      zone.insertAdjacentHTML('beforebegin', `<div class="barre-papier no-print"><span>Version papier · format A4</span><button onclick="print()">🖨 Imprimer</button></div>`);
      await document.fonts?.ready;
      ajusterPapier();
    }
  }
}

// Aperçu du gérant (dans une fenêtre de l'appli) : réglages du texte et mise en page essayés en direct
if (window.parent !== window) window.addEventListener('message', e => {
  if (e.origin !== location.origin || !e.data || !carte) return;
  if (e.data.typo) carte.typo = e.data.typo;
  if (e.data.mise_en_page) carte.mise_en_page = e.data.mise_en_page;
  if (e.data.typo || e.data.mise_en_page) afficher(carte);
});

try {
  carte = await lire();
  await afficher(carte);
  if (window.parent !== window) window.parent.postMessage({ carte_prete: true }, location.origin);
  if (carte && !carte.indisponible && papier && q.get('imprimer') === '1') setTimeout(() => print(), 300);
} catch (e) {
  zone.innerHTML = `<div class="absente"><h1>Pas de connexion</h1><p>La carte n'a pas pu se charger. Demandez-la à notre équipe, avec plaisir !</p><p class="petit">${echap(e.message === 'indisponible' ? '' : e.message)}</p></div>`;
}
