// Moteur d'affichage du site : dessine une page à partir de son contenu (thème + pages + sections).
// Utilisé par le site public (site.js) et par l'aperçu de l'espace réservé (admin.js, dans un cadre).
// Tout ce qui vient du contenu est échappé ; les liens et images sont filtrés (pas de javascript:).
import { POLICES } from './themes.js';
import { dessin } from './dessins.js';
export { POLICES, ACCORDS, PALETTES } from './themes.js';

export const THEME = { fond: '#f6f0e4', surface: '#ece3d1', texte: '#1f2a24', accent: '#b8893b', sombre: '#1f2a24', police_titres: 'Fraunces', police_texte: 'Jost', graisse: '400', casse: 'normale', taille: 'grande',
  boutons: 'carre', photos: 'droites', largeur: 'normale', rythme: 'normal', entete: 'transparent', animations: true, barre_mobile: true };
// Anciens modèles (sites créés avant la version 2) : leurs couleurs restent valables
const ANCIENS = {
  bistrot: ['#f5efe4', '#1f2a24', '#c8a45c', '#1f2a24', '#fffaf1', 'Georgia', 'Système (moderne)'], brasserie: ['#ffffff', '#151515', '#a3242b', '#151515', '#f6f3ee', 'Playfair Display', 'Montserrat'],
  guinguette: ['#fbfaf6', '#1d2b4a', '#e0644a', '#1d2b4a', '#ffffff', 'Caveat (manuscrite)', 'Système (moderne)'], terroir: ['#f3e9dc', '#3b2a20', '#b5562f', '#3b2a20', '#fbf5ec', 'Lora', 'Lora'],
  epure: ['#ffffff', '#111111', '#111111', '#111111', '#f4f4f4', 'Montserrat', 'Montserrat'], nuit: ['#14161a', '#ece6da', '#d4af6a', '#0b0c0e', '#1d2026', 'Cormorant Garamond', 'Système (moderne)'],
};
export function themeComplet(t = {}) {
  const a = ANCIENS[t.modele], base = a ? { ...THEME, fond: a[0], texte: a[1], accent: a[2], sombre: a[3], surface: a[4], police_titres: a[5], police_texte: a[6], graisse: '700', boutons: 'arrondi' } : THEME;
  return { ...base, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== '' && v != null)) };
}

// dispo : mises en page possibles de chaque section (la première est celle par défaut)
export const TYPES = {
  accueil: { nom: 'Grande ouverture', icone: '🏠', desc: 'Le haut du site : nom, phrase, boutons', dispo: { centre: 'Plein écran, centré', editorial: 'Plein écran, en bas à gauche', partage: 'Moitié photo, moitié texte', cadre: 'Photo encadrée', arche: 'Photo en arche', typo: 'Grand nom, sans photo' } },
  titre_page: { nom: 'Titre de page', icone: '🔖', desc: 'Le haut d\'une page secondaire', dispo: { simple: 'Simple', photo: 'Sur une photo' } },
  texte: { nom: 'Texte et photo', icone: '📝', desc: 'Votre histoire, la maison, le chef', dispo: { cote: 'Côte à côte', duo: 'Deux photos superposées', pleine: 'Photo jusqu\'au bord', colonnes: 'Titre à gauche, texte à droite', grand: 'Grand texte centré' } },
  plats: { nom: 'Plats signatures', icone: '🍲', desc: 'Vos plats phares en photo', dispo: { cartes: 'Cartes', alternes: 'En alternance', defile: 'À faire défiler' } },
  carte: { nom: 'La carte', icone: '🍽️', desc: 'Toujours à jour depuis l\'appli La Carte', dispo: { colonnes: 'En colonnes', onglets: 'Avec des onglets', papier: 'Comme une carte papier' } },
  galerie: { nom: 'Galerie photos', icone: '🖼️', desc: 'Salle, plats, terrasse', dispo: { mosaique: 'Mosaïque', grille: 'Grille', defile: 'À faire défiler' } },
  image: { nom: 'Grande photo', icone: '🌄', desc: 'Une photo sur toute la largeur, avec une phrase' },
  reservation: { nom: 'Réserver une table', icone: '📅', desc: 'La demande arrive dans la caisse', dispo: { centre: 'Centré', cote: 'Avec une photo' } },
  infos: { nom: 'Infos pratiques', icone: '📍', desc: 'Horaires, adresse et contact ensemble', dispo: { trois: 'Trois colonnes', photo: 'Avec une photo' } },
  horaires: { nom: 'Horaires', icone: '🕒', desc: 'Jours et heures d\'ouverture' },
  contact: { nom: 'Nous trouver', icone: '🧭', desc: 'Adresse, téléphone, itinéraire' },
  evenements: { nom: 'Événements', icone: '🎉', desc: 'Soirées, menus spéciaux, concerts', dispo: { cartes: 'Cartes', agenda: 'Agenda' } },
  equipe: { nom: 'L\'équipe', icone: '👩‍🍳', desc: 'Portraits et prénoms' },
  chiffres: { nom: 'En quelques mots', icone: '🔢', desc: 'Trois ou quatre repères : couverts, vins, année…' },
  avis: { nom: 'Avis de clients', icone: '💬', desc: 'De vrais avis, avec leur source' },
  privatiser: { nom: 'Groupes et privatisation', icone: '🥂', desc: 'Anniversaires, repas d\'entreprise', dispo: { cote: 'Avec une photo', simple: 'Sans photo' } },
  faq: { nom: 'Questions fréquentes', icone: '❓', desc: 'Parking, chiens, groupes, allergies…' },
  ruban: { nom: 'Ruban défilant', icone: '🎗️', desc: 'Des mots qui défilent entre deux sections' },
  citation: { nom: 'Citation', icone: '❝', desc: 'Le mot du chef, une devise' },
  bandeau: { nom: 'Bandeau d\'appel', icone: '📣', desc: 'Une phrase forte et un bouton' },
  fideles: { nom: 'Les Fidèles', icone: '⭐', desc: 'Carte de fidélité et abonnement café' },
  boutique: { nom: 'Boutique (vins, traiteur)', icone: '🛍️', desc: 'Payé en ligne, retiré sur place' },
};

export const ALLERGENES = { gluten: 'Gluten', crustaces: 'Crustacés', oeufs: 'Œufs', poissons: 'Poissons', arachides: 'Arachides', soja: 'Soja', lait: 'Lait',
  fruits_a_coque: 'Fruits à coque', celeri: 'Céleri', moutarde: 'Moutarde', sesame: 'Sésame', sulfites: 'Sulfites', lupin: 'Lupin', mollusques: 'Mollusques' };
export const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const marques = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\n/g, '<br>');
// Texte saisi : paragraphes, retours à la ligne, **gras**, *italique*
export const para = s => String(s ?? '').trim().split(/\n{2,}/).filter(Boolean).map(p => `<p>${marques(p)}</p>`).join('');
export function lienSur(u) {
  u = String(u ?? '').trim();
  if (!u) return '';
  if (/^(https?:|mailto:|tel:)/i.test(u) || /^#[\w-]*$/.test(u) || /^\/(?!\/)/.test(u)) return u;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) return 'https://' + u;
  return '';
}
export const imageSure = u => /^(https:\/\/|blob:https?:\/\/)[^\s"'()<>]+$/i.test(String(u ?? '').trim()) ? String(u).trim() : '';
const prix = n => n == null || n === '' ? '' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
const couleur = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : null;
const chiffresTel = t => String(t || '').replace(/[^\d+]/g, '');
export const slug = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page';

// ------------------------------------------------------------------ Horaires de la semaine : { "1": [["12:00","14:30"],["19:00","23:00"]], … } (0 = dimanche)
export const h = x => { const [a, b] = String(x).split(':'); return `${Number(a)}h${b && b !== '00' ? b : ''}`; };
export const semaineOk = s => s && typeof s === 'object' && Object.values(s).some(l => Array.isArray(l) && l.length);
const plages = l => (l || []).filter(x => x && x[0] && x[1]);
export function lignesSemaine(sem) {
  const ordre = [1, 2, 3, 4, 5, 6, 0], cle = j => plages(sem[j]).map(x => `${h(x[0])} – ${h(x[1])}`).join('  ·  ') || 'Fermé', r = [];
  for (const j of ordre) { const c = cle(j), d = r[r.length - 1]; if (d && d.heures === c) d.a = j; else r.push({ de: j, a: j, heures: c }); }
  const M = t => t[0].toUpperCase() + t.slice(1);
  return r.map(x => ({ jour: x.de === x.a ? M(JOURS[x.de]) : `${M(JOURS[x.de])} – ${JOURS[x.a]}`, heures: x.heures, jours: ordre.slice(ordre.indexOf(x.de), ordre.indexOf(x.a) + 1) }));
}
const paris = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), j: new Date(`${p.year}-${p.month}-${p.day}T12:00Z`).getUTCDay() }; };
const mn = x => { const [a, b] = x.split(':').map(Number); return a * 60 + (b || 0); };
const fermeture = (f, iso) => (f || []).find(x => x.du && iso >= x.du && iso <= (x.au || x.du));
// Ouvert maintenant ? Heure de Paris, fermetures exceptionnelles et services qui passent minuit compris
export function etatOuverture(site, maintenant = new Date()) {
  const sem = site.semaine; if (!semaineOk(sem)) return null;
  const n = paris(maintenant), hier = (n.j + 6) % 7, veille = paris(new Date(maintenant.getTime() - 864e5)).iso, ici = !fermeture(site.fermetures, n.iso);
  if (!fermeture(site.fermetures, veille)) for (const [a, b] of plages(sem[hier])) if (mn(b) < mn(a) && n.min < mn(b)) return { ouvert: true, texte: `Ouvert jusqu'à ${h(b)}` };
  if (ici) for (const [a, b] of plages(sem[n.j])) if (n.min >= mn(a) && (n.min < mn(b) || mn(b) < mn(a))) return { ouvert: true, texte: `Ouvert jusqu'à ${h(b)}` };
  for (let k = 0; k < 15; k++) { const d = paris(new Date(maintenant.getTime() + k * 864e5)); if (fermeture(site.fermetures, d.iso)) continue;
    const p = plages(sem[d.j]).filter(x => k || mn(x[0]) > n.min).sort((x, y) => mn(x[0]) - mn(y[0]))[0];
    if (p) return { ouvert: false, texte: `Fermé · ouvre ${k === 0 ? '' : k === 1 ? 'demain ' : JOURS[d.j] + ' '}à ${h(p[0])}` }; }
  return { ouvert: false, texte: 'Fermé en ce moment' };
}
export function fermeturesAVenir(site, maintenant = new Date()) {
  const n = paris(maintenant).iso, dans = paris(new Date(maintenant.getTime() + 30 * 864e5)).iso, f = d => new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  return (site.fermetures || []).filter(x => x.du && (x.au || x.du) >= n && x.du <= dans).map(x => `Fermé ${!x.au || x.au === x.du ? `le ${f(x.du)}` : `du ${f(x.du)} au ${f(x.au)}`}${x.texte ? ` · ${x.texte}` : ''}`);
}

// ------------------------------------------------------------------ Thème
export function styleTheme(t0 = {}) {
  const t = themeComplet(t0), v = k => couleur(t[k]) || THEME[k], pt = POLICES[t.police_titres] || POLICES.Fraunces, px = POLICES[t.police_texte] || POLICES.Jost;
  const b = { carre: '0px', arrondi: '10px', pilule: '999px' }[t.boutons] ?? '10px', ph = { droites: '0px', douces: '14px', rondes: '28px' }[t.photos] ?? '0px';
  const k = { sobre: .8, moyenne: 1, grande: 1.2, geante: 1.45 }[t.taille] || 1;
  return `--fond:${v('fond')};--texte:${v('texte')};--accent:${v('accent')};--sombre:${v('sombre')};--surface:${v('surface')};--police-t:${pt.css};--police-x:${px.css};` +
    `--rayon:${b};--rayon-p:${ph};--largeur:${{ etroite: '1000px', normale: '1200px', large: '1440px' }[t.largeur] || '1200px'};--air:${{ serre: .7, normal: 1, aere: 1.35 }[t.rythme] || 1};--k:${k};` +
    `--graisse:${pt.seul400 ? 400 : t.graisse === '700' ? 700 : 400};--casse:${t.casse === 'majuscules' ? 'uppercase' : 'none'};--lettres:${t.casse === 'majuscules' ? '.04em' : '-.015em'};` +
    `--sur-accent:${contraste(v('accent'))};--sur-sombre:${contraste(v('sombre'))};--accent-lu:${lisible(v('accent'), v('fond'))};--accent-sombre:${lisible(v('accent'), v('sombre'))}`;
}
const rvb = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
const lum = x => { const [r, g, b] = rvb(x).map(c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
export const rapport = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const contraste = x => rapport(x, '#ffffff') >= 4.5 || rapport(x, '#ffffff') > rapport(x, '#141414') ? '#ffffff' : '#141414';
// Couleur forte utilisée pour du texte : assombrie ou éclaircie jusqu'à rester lisible (4,5:1)
function lisible(c, fond) {
  const vers = lum(fond) > .4 ? 0 : 255; let r = rvb(c);
  const hex = l => '#' + l.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  for (let i = 0; i < 20 && rapport(hex(r), fond) < 4.5; i++) r = r.map(x => x + (vers - x) * .1);
  return hex(r);
}
export function policesCss(t0 = {}, base = './polices/') {
  const t = themeComplet(t0);
  return [...new Set([t.police_titres, t.police_texte])].map(n => POLICES[n]).filter(p => p?.fichier).map(p => {
    const fam = p.famille || p.css.split(',')[0].replace(/"/g, ''), f = (w, st) => `@font-face{font-family:"${fam}";font-weight:${w};font-style:${st};font-display:swap;src:url(${base}${p.fichier}-latin-${w}-${st}.woff2) format("woff2")}`;
    return f(400, 'normal') + (p.seul400 ? '' : f(700, 'normal')) + (p.it ? f(400, 'italic') : '');
  }).join('');
}

// ------------------------------------------------------------------ Page
export const pagesDe = s => [{ id: '', nom: 'Accueil', menu: false }, ...(s.pages || []).filter(p => p && p.id)];
export const pageDe = (s, id) => (s.pages || []).some(p => p.id === id) ? id : '';
// Outils d'une page : édition dans l'aperçu, liens entre pages, images
function outils(d, o) {
  const s = d.site || {};
  const url = p => o.lienPage ? o.lienPage(p) : '#';
  const lien = l => {
    const u = lienSur(l); if (!/^#[\w-]+$/.test(u) || u === '#haut') return u;
    const k = u.slice(1), pg = (s.pages || []).find(p => p.id === k);
    if (pg) return url(pg.id);
    const x = (s.sections || []).find(y => y.id === k) || (s.sections || []).find(y => y.type === k && y.visible !== false);
    if (!x) return '';
    const p = pageDe(s, x.page || ''); return p === (o.page || '') ? '#' + x.id : url(p) + '#' + x.id;
  };
  const e = k => o.apercu ? ` data-e="${k}"` : '';
  const btn = (texte, l, cls = '', k = '') => { const u = lien(l); return texte && u ? `<a class="btn ${cls}" href="${esc(u)}"${/^https?:/.test(u) ? ' target="_blank" rel="noopener"' : ''}><span${k ? e(k) : ''}>${esc(texte)}</span></a>` : ''; };
  const photo = (u, i, alt = '', cls = '') => { const im = imageSure(u); return `<figure class="ph ${cls}">${im ? `<img src="${esc(im)}" alt="${esc(alt)}" loading="lazy" decoding="async">` : `<div class="dessin">${dessin(i)}</div>`}</figure>`; };
  return { s, lien, url, e, btn, photo, o };
}

export function dessinerPage(d, o = {}) {
  const s = d.site || {}, id = s.identite || {}, t = themeComplet(s.theme), page = pageDe(s, o.page || ''); o = { ...o, page };
  const q = outils(d, o);
  const toutes = (s.sections || []).filter(x => x.visible !== false && TYPES[x.type]);
  const vides = x => !o.apercu && ((x.type === 'galerie' && !(x.images || []).some(i => imageSure(i.url))) || (x.type === 'avis' && !(x.items || []).some(i => i.texte && i.source)) || (x.type === 'equipe' && !(x.items || []).some(i => i.titre))
    || (x.type === 'image' && !imageSure(x.image) && !x.titre) || (x.type === 'evenements' && !(x.items || []).some(i => i.titre)));   // rien à montrer : cachée aux visiteurs
  const sections = toutes.filter(x => (x.page || '') === page && !vides(x));
  const pages = (s.pages || []).filter(p => p.menu !== false), ancres = toutes.filter(x => x.menu && x.type !== 'accueil' && !vides(x) && !(x.page && pages.some(p => p.id === x.page)));
  const resa = toutes.find(x => x.type === 'reservation'), tel = chiffresTel(id.telephone);
  const cta = resa ? `<a class="btn petit cta" href="${esc(q.lien('#' + resa.id))}"><span>Réserver</span></a>` : tel ? `<a class="btn petit cta" href="tel:${esc(tel)}"><span>Appeler</span></a>` : '';
  const liens = [...ancres.filter(x => x !== resa).map(x => ({ h: q.lien('#' + x.id), n: x.menu_nom || x.titre || TYPES[x.type].nom })), ...pages.map(p => ({ h: q.url(p.id), n: p.nom, a: p.id === page }))].map(x => ({ ...x, n: String(x.n).replace(/\*/g, '') }));
  const prem = sections[0], sombreDessous = prem && ((prem.type === 'accueil' && ['centre', 'editorial', undefined, ''].includes(prem.dispo)) || (prem.type === 'titre_page' && prem.dispo === 'photo'));
  const logo = imageSure(id.logo), mode = t.entete === 'plein' ? 'plein' : sombreDessous ? 'sur-photo' : 'clair';
  const marque = `<a class="marque" href="${page ? esc(q.url('')) : '#haut'}">${logo ? `<img src="${esc(logo)}" alt="${esc(id.nom || '')}">` : `<span>${esc(id.nom || 'Mon restaurant')}</span>`}</a>`;
  const annonce = id.annonce ? `<div class="annonce">${q.lien(id.annonce_lien) ? `<a href="${esc(q.lien(id.annonce_lien))}">${esc(id.annonce)}</a>` : esc(id.annonce)}</div>` : '';
  const reseaux = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']].filter(([k]) => lienSur(id[k])).map(([k, n]) => `<a href="${esc(lienSur(id[k]))}" target="_blank" rel="noopener">${n}</a>`).join('');
  const etat = etatOuverture(s), badge = etat ? `<span class="etat-o ${etat.ouvert ? 'oui' : 'non'}" data-etat>${esc(etat.texte)}</span>` : '';
  const entete = `<header class="entete ${mode} ${t.entete === 'centre' ? 'centre-logo' : ''}"><div class="ligne">${marque}
    <nav class="menu" id="menu" aria-label="Menu principal">${liens.map(x => `<a href="${esc(x.h)}"${x.a ? ' aria-current="page"' : ''}>${esc(x.n)}</a>`).join('')}<div class="menu-bas">${badge}${id.adresse ? `<p>${esc(id.adresse)}</p>` : ''}${reseaux ? `<p class="reseaux">${reseaux}</p>` : ''}</div></nav>
    ${cta}<button class="burger" aria-label="Menu" aria-expanded="false" aria-controls="menu"><span></span><span></span></button></div></header>`;
  const corps = sections.map((x, i) => { const dsp = TYPES[x.type].dispo ? (TYPES[x.type].dispo[x.dispo] ? x.dispo : Object.keys(TYPES[x.type].dispo)[0]) : '';
    return `<section id="${esc(x.id)}" data-section="${esc(x.id)}" class="sec sec-${x.type} d-${dsp || 'x'} fond-${esc(x.type === 'accueil' ? (x.fond || (dsp === 'typo' ? 'sombre' : 'clair')) : x.fond || 'clair')}${x.ornement ? ' orne-' + esc(x.ornement) : ''}">${SECTIONS[x.type]({ ...x, dispo: dsp }, d, q, i)}</section>`; }).join('')
    || '<section class="sec fond-clair"><div class="contenu centre"><h2>Page vide</h2><p>Ajoutez une première section dans l\'espace réservé.</p></div></section>';
  const alcool = /\bvins?\b|cave|cocktail|bière|apéritif|champagne|spiritueux/i.test(JSON.stringify(toutes.map(x => [x.titre, x.sous_titre, x.surtitre, x.texte, x.items])));
  const lg = s.semaine && semaineOk(s.semaine) ? lignesSemaine(s.semaine) : [];
  const pied = `<footer class="pied"><div class="contenu"><div class="pied-g"><div><p class="pied-nom">${esc(id.nom || '')}</p>${id.slogan ? `<p>${esc(id.slogan)}</p>` : ''}${reseaux ? `<p class="reseaux">${reseaux}</p>` : ''}</div>
      <div><h4>Nous trouver</h4>${id.adresse ? `<p>${esc(id.adresse)}</p>` : ''}${tel ? `<p><a href="tel:${esc(tel)}">${esc(id.telephone)}</a></p>` : ''}${id.email ? `<p><a href="mailto:${esc(id.email)}">${esc(id.email)}</a></p>` : ''}</div>
      ${lg.length ? `<div><h4>Horaires</h4>${lg.map(l => `<p class="pied-h"><span>${esc(l.jour)}</span><span>${esc(l.heures).replace(/\s+·\s+/g, '<br>')}</span></p>`).join('')}</div>` : ''}
      ${liens.length ? `<div><h4>Le site</h4>${liens.map(x => `<p><a href="${esc(x.h)}">${esc(x.n)}</a></p>`).join('')}</div>` : ''}</div>
      <div class="legal">${alcool ? '<p>L\'abus d\'alcool est dangereux pour la santé, à consommer avec modération.</p>' : ''}<a href="${esc(o.legalUrl || '#')}" target="_blank" rel="noopener">Mentions légales</a> · <a href="${esc(o.legalUrl ? o.legalUrl + '#confidentialite' : '#')}" target="_blank" rel="noopener">Confidentialité</a> · Aucun cookie publicitaire ni traceur${o.adminUrl ? ` · <a class="reserve" href="${esc(o.adminUrl)}">Espace réservé</a>` : ''}</div></div></footer>`;
  const barre = t.barre_mobile !== false && (resa || tel) ? `<nav class="barre-mobile" aria-label="Accès rapide">${tel ? `<a href="tel:${esc(tel)}">Appeler</a>` : ''}${id.adresse ? `<a href="${esc(itineraire(id))}" target="_blank" rel="noopener">Itinéraire</a>` : ''}${resa ? `<a class="fort" href="${esc(q.lien('#' + resa.id))}">Réserver</a>` : ''}</nav>` : '';
  return `<a id="haut"></a><a class="aller" href="#contenu">Aller au contenu</a>${annonce}${entete}<main id="contenu" class="${t.animations !== false ? 'anime' : ''}">${corps}</main>${pied}${barre}`;
}
const itineraire = id => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([id.nom, id.adresse].filter(Boolean).join(', '));

// Titre de section : surtitre, titre (*mot* = en italique, couleur forte)
const surt = (x, q) => x.surtitre || q.o.apercu && 'surtitre' in x ? `<p class="surtitre"${q.e('surtitre')}>${esc(x.surtitre)}</p>` : '';
const titre = (x, q, n = 'h2', cls = '') => x.titre ? `<${n} class="${cls}"${q.e('titre')}>${marques(x.titre)}</${n}>` : '';
const tete = (x, q, cls = '', intro = 'intro') => surt(x, q) || x.titre || x[intro] ? `<div class="tete ${cls} rev">${surt(x, q)}${titre(x, q)}${x[intro] ? `<div class="chapo"${q.e(intro)}>${para(x[intro])}</div>` : ''}</div>` : '';
const txt = (x, k, q, cls = '') => x[k] ? `<div class="txt ${cls}"${q.e(k)}>${para(x[k])}</div>` : '';
const items = x => (x.items || []).map((i, n) => ({ ...i, n }));

const SECTIONS = {
  accueil(x, d, q) {
    const id = d.site?.identite || {}, imgs = [x.image, ...(x.images || []).map(i => i.url)].map(imageSure).filter(Boolean).slice(0, 6), voile = Math.min(85, Math.max(0, Number(x.voile ?? 40))) / 100;
    const boutons = `<div class="boutons">${q.btn(x.bouton_texte, x.bouton_lien, 'grand', 'bouton_texte')}${q.btn(x.bouton2_texte, x.bouton2_lien, 'grand contour', 'bouton2_texte')}</div>`;
    const bloc = `<div class="hero-txt">${surt(x, q)}${titre(x, q, 'h1')}${x.sous_titre ? `<p class="sous"${q.e('sous_titre')}>${marques(x.sous_titre)}</p>` : ''}${boutons}</div>`;
    const etat = etatOuverture(d.site || {}), bande = x.bande !== false && ['centre', 'editorial', 'typo'].includes(x.dispo) && (etat || id.adresse) ? `<div class="hero-bande">${etat ? `<span class="etat-o ${etat.ouvert ? 'oui' : 'non'}" data-etat>${esc(etat.texte)}</span>` : ''}${id.adresse ? `<span>${esc(id.adresse)}</span>` : ''}${id.telephone ? `<a href="tel:${esc(chiffresTel(id.telephone))}">${esc(id.telephone)}</a>` : ''}</div>` : '';
    if (x.dispo === 'partage') return `<div class="hero-partage">${bloc}${q.photo(imgs[0], 0, '', 'zoom')}</div>`;
    if (x.dispo === 'cadre') return `<div class="hero-cadre">${bloc}${q.photo(imgs[0], 'lampe', '', 'zoom')}</div>`;
    if (x.dispo === 'arche') return `<div class="hero-arche contenu">${bloc}<div class="arches">${q.photo(imgs[0], 'assiette', '', 'arche')}${q.photo(imgs[1], 'herbes', '', 'arche petite')}</div></div>`;
    if (x.dispo === 'typo') return `<div class="hero-typo">${bloc}<div class="fond-dessin droite">${dessin('assiette')}</div>${bande}</div>`;
    return `<div class="hero ${x.hauteur === 'moyen' ? 'moyen' : ''} ${imgs.length ? '' : 'sans-image'}" style="--voile:${voile}">${imgs.length ? `<div class="diapos" data-n="${imgs.length}">${imgs.map((u, i) => `<img src="${esc(u)}" alt="" class="${i ? '' : 'la'}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}>`).join('')}</div>` : `<div class="fond-dessin ${x.dispo === 'editorial' ? 'droite' : 'bords'}">${x.dispo === 'editorial' ? dessin('assiette') : dessin('herbes') + dessin('pain')}</div>`}${bloc}${bande}</div>`;
  },
  titre_page(x, d, q) {
    const im = imageSure(x.image), ph = x.dispo === 'photo';
    return `<div class="tp ${ph ? 'tp-photo' : ''}">${ph ? (im ? `<img src="${esc(im)}" alt="">` : `<div class="fond-dessin">${dessin('assiette')}</div>`) : ''}<div class="contenu">${surt(x, q)}${titre(x, q, 'h1')}${x.texte ? `<div class="chapo"${q.e('texte')}>${para(x.texte)}</div>` : ''}</div></div>`;
  },
  texte(x, d, q, i) {
    const btn = q.btn(x.bouton_texte, x.bouton_lien, 'lien', 'bouton_texte'), c = `${surt(x, q)}${titre(x, q)}${txt(x, 'texte', q)}${btn}`, g = x.image_cote === 'gauche' ? 'inverse' : '';
    if (x.dispo === 'grand') return `<div class="contenu etroit centre rev">${surt(x, q)}${titre(x, q)}${txt(x, 'texte', q, 'geant')}${btn}</div>`;
    if (x.dispo === 'colonnes') return `<div class="contenu cols"><div class="rev">${surt(x, q)}${titre(x, q)}</div><div class="rev r2">${txt(x, 'texte', q)}${btn}</div></div>${imageSure(x.image) ? `<div class="contenu rev">${q.photo(x.image, i, '', 'large')}</div>` : ''}`;
    if (x.dispo === 'pleine') return `<div class="pleine ${g}"><div class="pleine-txt rev">${c}</div>${q.photo(x.image, i, x.titre, 'zoom')}</div>`;
    if (x.dispo === 'duo') return `<div class="contenu deux ${g}"><div class="rev">${c}</div><div class="duo rev r2">${q.photo(x.image, i, x.titre)}${q.photo(x.image2, i + 3)}</div></div>`;
    return `<div class="contenu deux ${g}"><div class="rev">${c}</div><div class="rev r2">${q.photo(x.image, i, x.titre, 'haute')}</div></div>`;
  },
  plats(x, d, q, i) {
    const l = items(x), un = p => `<article class="platc rev">${q.photo(p.image, ['assiette', 'herbes', 'pain', 'poisson'][p.n % 4], p.titre)}<div><h3${q.e(`items.${p.n}.titre`)}>${esc(p.titre)}</h3>${p.texte ? `<p${q.e(`items.${p.n}.texte`)}>${marques(p.texte)}</p>` : ''}${p.prix ? `<p class="px"${q.e(`items.${p.n}.prix`)}>${esc(p.prix)}</p>` : ''}</div></article>`;
    return `<div class="contenu">${tete(x, q, x.dispo === 'alternes' ? 'centre' : 'ecarte')}<div class="plats-${x.dispo}" ${x.dispo === 'defile' ? 'tabindex="0" aria-label="Plats, à faire défiler"' : ''}>${l.map(un).join('')}</div>${x.bouton_texte ? `<div class="centre fin">${q.btn(x.bouton_texte, x.bouton_lien, 'contour', 'bouton_texte')}</div>` : ''}</div>`;
  },
  carte(x, d, q) {
    const c = d.carte, o = q.o;
    if (!c || !(c.rubriques || []).length) return `<div class="contenu etroit">${tete(x, q, 'centre')}${o.apercu ? '<p class="note-apercu">Votre carte apparaîtra ici toute seule, dès qu\'elle sera en ligne dans l\'appli La Carte.</p>' : '<p class="centre muted">La carte arrive bientôt.</p>'}</div>`;
    const garde = x.rubriques?.length ? c.rubriques.filter(r => x.rubriques.includes(r.nom)) : c.rubriques, rub = x.mode === 'extrait' ? garde.slice(0, 4).map(r => ({ ...r, plats: r.plats.slice(0, 4) })) : garde;
    const plat = (p, r) => `<div class="plat${p.en_avant ? ' avant' : ''}"><div class="plat-l"><span class="plat-nom">${esc(p.nom)}</span><i></i><span class="plat-prix">${(p.formats || []).length ? [p.prix != null ? { nom: p.detail || '', prix: p.prix } : null, ...p.formats].filter(Boolean).map(f => `<small>${esc(f.nom || f.detail || '')}</small> ${prix(f.prix)}`).join(' <b>·</b> ') : prix(p.prix)}</span></div>
      ${p.description ? `<p class="plat-desc">${esc(p.description)}</p>` : ''}${p.fait_maison || p.vegetarien || (r.genre !== 'vins' && r.genre !== 'boissons' && (p.allergenes || []).length) ? `<p class="plat-all">${[p.fait_maison ? 'Fait maison' : '', p.vegetarien ? 'Végétarien' : '', r.genre !== 'vins' && r.genre !== 'boissons' && (p.allergenes || []).length ? 'Allergènes : ' + p.allergenes.map(a => (ALLERGENES[a] || a).toLowerCase()).join(', ') : ''].filter(Boolean).map(esc).join(' · ')}</p>` : ''}</div>`;
    const bloc = (r, k) => `<div class="rubrique" ${x.dispo === 'onglets' ? `role="tabpanel" id="${esc(x.id)}-r${k}" ${k ? 'hidden' : ''}` : ''}><h3>${esc(r.nom)}</h3>${r.plats.map(p => plat(p, r)).join('')}</div>`;
    return `<div class="contenu">${tete(x, q, 'centre')}${x.dispo === 'onglets' ? `<div class="onglets" role="tablist">${rub.map((r, k) => `<button role="tab" aria-selected="${!k}" aria-controls="${esc(x.id)}-r${k}">${esc(r.nom)}</button>`).join('')}</div>` : ''}
      <div class="carte-${x.dispo}">${rub.map(bloc).join('')}</div><div class="mentions">${c.mention_prix ? `<p>${esc(c.mention_prix)}</p>` : ''}${c.mention_viandes ? `<p>${esc(c.mention_viandes)}</p>` : ''}${c.mention_libre ? `<p>${esc(c.mention_libre)}</p>` : ''}</div>
      ${d.carte_lien && o.carteUrl ? `<p class="centre"><a class="btn contour" href="${esc(o.carteUrl + encodeURIComponent(d.carte_lien))}" target="_blank" rel="noopener"><span>${x.mode === 'extrait' ? 'Voir toute la carte' : 'Ouvrir la carte détaillée'}</span></a></p>` : ''}</div>`;
  },
  galerie(x, d, q) {
    const l = (x.images || []).filter(i => imageSure(i.url)), col = Math.min(4, Math.max(2, Number(x.colonnes) || 3));
    const fig = (i, n) => i.url ? `<button class="vue" data-vue="${esc(imageSure(i.url))}" data-legende="${esc(i.legende || '')}" aria-label="Agrandir la photo${i.legende ? ' : ' + esc(i.legende) : ''}"><img src="${esc(imageSure(i.url))}" alt="${esc(i.legende || '')}" loading="lazy" decoding="async">${i.legende ? `<span>${esc(i.legende)}</span>` : ''}</button>` : `<div class="vue"><div class="dessin">${dessin(n)}</div></div>`;
    return `<div class="contenu ${x.dispo === 'defile' ? 'bord' : ''}">${tete(x, q, 'ecarte')}<div class="g-${x.dispo} col-${col} rev" ${x.dispo === 'defile' ? 'tabindex="0" aria-label="Photos, à faire défiler"' : ''}>${(l.length ? l : Array.from({ length: x.dispo === 'mosaique' ? 5 : col }, () => ({}))).map(fig).join('')}</div></div>`;
  },
  image(x, d, q, i) {
    const im = imageSure(x.image);
    return `<div class="bandeau-photo" style="--voile:${Math.min(85, Number(x.voile ?? 35)) / 100}">${im ? `<img src="${esc(im)}" alt="" loading="lazy" data-parallaxe>` : `<div class="fond-dessin bords">${dessin('lampe')}${dessin('herbes')}</div>`}<div class="contenu etroit centre rev">${surt(x, q)}${titre(x, q)}${txt(x, 'texte', q)}${q.btn(x.bouton_texte, x.bouton_lien, '', 'bouton_texte')}</div></div>`;
  },
  reservation(x, d, q, i) {
    const r = d.resa || {}, o = q.o, tel = d.site?.identite?.telephone;
    const haut = `${surt(x, q)}${titre(x, q)}`;
    const corps = !r.active ? `<p>${tel ? `Pour réserver, appelez-nous au <a href="tel:${esc(chiffresTel(tel))}">${esc(tel)}</a>.` : 'Les réservations en ligne ouvrent bientôt.'}</p>` : `${txt(x, 'texte', q)}${r.message ? `<p class="muted">${esc(r.message)}</p>` : ''}
      <form class="form-resa" ${o.apercu ? 'data-apercu' : ''} novalidate>
        <div class="grille3"><label>Date<input type="date" name="jour" required></label>
          <label>Heure${(r.creneaux || []).length ? `<select name="heure" required>${r.creneaux.map(c => `<option>${esc(c)}</option>`).join('')}</select>` : '<input type="time" name="heure" required>'}</label>
          <label>Personnes<select name="couverts">${Array.from({ length: Number(r.max_couverts) || 8 }, (_, k) => `<option ${k === 1 ? 'selected' : ''}>${k + 1}</option>`).join('')}</select></label></div>
        <div class="grille2"><label>Nom<input name="nom" required maxlength="60" autocomplete="name"></label><label>Téléphone<input name="telephone" type="tel" required maxlength="20" autocomplete="tel"></label></div>
        <div class="grille2"><label><span>E-mail <small>(facultatif)</small></span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
          <label><span>Un mot pour nous <small>(facultatif)</small></span><input name="notes" maxlength="300" placeholder="Occasion, chaise bébé…"></label></div>
        <details class="allergies"><summary>Une allergie à nous signaler ?</summary>
          <div class="puces">${Object.entries(ALLERGENES).map(([k, v]) => `<label class="puce"><input type="checkbox" name="allergie" value="${k}"> ${v}</label>`).join('')}</div>
          <label>Précision<input name="allergies_note" maxlength="120"></label>
          <label class="case"><input type="checkbox" name="accord_sante"> J'accepte que ces informations de santé soient enregistrées pour préparer notre venue ; elles sont effacées 2 jours après le repas.</label></details>
        <label class="piege" aria-hidden="true">Site web<input name="site_web" tabindex="-1" autocomplete="off"></label>
        <label class="case"><input type="checkbox" name="accord" required> J'accepte que mon nom et mon téléphone servent uniquement à gérer cette réservation (effacés au bout d'un an).</label>
        <button class="btn grand" type="submit"><span>Envoyer ma demande</span></button><p class="msg-resa" role="status"></p></form>`;
    return x.dispo === 'cote' ? `<div class="pleine inverse"><div class="pleine-txt">${haut}${corps}</div>${q.photo(x.image, i + 1, '', 'zoom')}</div>` : `<div class="contenu etroit centre-t">${haut}${corps}</div>`;
  },
  infos(x, d, q, i) {
    const s = d.site || {}, id = s.identite || {}, tel = chiffresTel(id.telephone);
    const bloc = `<div class="infos-g"><div class="rev"><h3>Horaires</h3>${tableHoraires(s, x)}</div><div class="rev r2"><h3>Adresse</h3>${id.adresse ? `<p class="adresse">${esc(id.adresse).replace(/, /, '<br>')}</p>` : ''}${txt(x, 'texte', q)}${id.adresse ? `<a class="btn lien" href="${esc(itineraire(id))}" target="_blank" rel="noopener"><span>Itinéraire</span></a>` : ''}</div>
      <div class="rev r3"><h3>Contact</h3>${tel ? `<p class="adresse"><a href="tel:${esc(tel)}">${esc(id.telephone)}</a></p>` : ''}${id.email ? `<p><a href="mailto:${esc(id.email)}">${esc(id.email)}</a></p>` : ''}${!tel && !id.email ? '<p class="muted">Téléphone à venir.</p>' : ''}</div></div>`;
    return x.dispo === 'photo' ? `<div class="pleine"><div class="pleine-txt">${surt(x, q)}${titre(x, q)}${bloc}</div>${q.photo(x.image, i + 2, '', 'zoom')}</div>` : `<div class="contenu">${tete(x, q, 'centre', '_')}${bloc}</div>`;
  },
  horaires: (x, d, q) => `<div class="contenu etroit centre">${tete(x, q, 'centre', '_')}${tableHoraires(d.site || {}, x)}${txt(x, 'note', q)}</div>`,
  contact(x, d, q) {
    const id = d.site?.identite || {}, tel = chiffresTel(id.telephone);
    return `<div class="contenu etroit centre">${tete(x, q, 'centre', '_')}${id.adresse ? `<p class="adresse">${esc(id.adresse)}</p>` : ''}${txt(x, 'texte', q)}<div class="boutons">${id.adresse ? `<a class="btn" href="${esc(itineraire(id))}" target="_blank" rel="noopener"><span>Itinéraire</span></a>` : ''}${tel ? `<a class="btn contour" href="tel:${esc(tel)}"><span>Appeler</span></a>` : ''}${id.email ? `<a class="btn contour" href="mailto:${esc(id.email)}"><span>Écrire</span></a>` : ''}</div></div>`;
  },
  evenements(x, d, q, i) {
    const l = items(x).filter(p => p.titre || q.o.apercu);
    return `<div class="contenu">${tete(x, q, 'ecarte')}<div class="evt-${x.dispo}">${l.map(p => `<article class="evt rev">${x.dispo === 'cartes' ? q.photo(p.image, i + p.n + 5) : ''}<p class="evt-date"${q.e(`items.${p.n}.date`)}>${esc(p.date)}</p><div><h3${q.e(`items.${p.n}.titre`)}>${esc(p.titre)}</h3><div class="txt"${q.e(`items.${p.n}.texte`)}>${para(p.texte)}</div></div></article>`).join('') || '<p class="muted">Prochains rendez-vous bientôt annoncés.</p>'}</div></div>`;
  },
  equipe: (x, d, q, i) => `<div class="contenu">${tete(x, q, 'centre')}<div class="equipe">${items(x).map(p => `<article class="rev">${q.photo(p.image, i + p.n + 2, p.titre)}<h3${q.e(`items.${p.n}.titre`)}>${esc(p.titre)}</h3>${p.role ? `<p class="surtitre"${q.e(`items.${p.n}.role`)}>${esc(p.role)}</p>` : ''}${p.texte ? `<p${q.e(`items.${p.n}.texte`)}>${marques(p.texte)}</p>` : ''}</article>`).join('')}</div></div>`,
  chiffres: (x, d, q) => `<div class="contenu">${tete(x, q, 'centre')}<div class="chiffres">${items(x).map(p => `<div class="rev"><b${q.e(`items.${p.n}.titre`)}>${esc(p.titre)}</b><span${q.e(`items.${p.n}.texte`)}>${esc(p.texte)}</span></div>`).join('')}</div></div>`,
  avis: (x, d, q) => `<div class="contenu">${tete(x, q, 'centre')}<div class="avis">${items(x).filter(p => (p.texte && p.source) || q.o.apercu).map(p => `<figure class="rev"><blockquote${q.e(`items.${p.n}.texte`)}>${marques(p.texte || 'Collez ici un vrai avis reçu.')}</blockquote><figcaption>${esc([p.auteur, p.source, p.date].filter(Boolean).join(' · ') || 'Prénom · source · date')}</figcaption></figure>`).join('')}</div>${q.btn(x.bouton_texte, x.bouton_lien, 'lien', 'bouton_texte') ? `<div class="centre fin">${q.btn(x.bouton_texte, x.bouton_lien, 'lien')}</div>` : ''}<p class="centre muted petit-t">Extraits choisis par le restaurant, recopiés depuis la source indiquée.</p></div>`,
  privatiser(x, d, q, i) {
    const id = d.site?.identite || {}, l = String(x.points || '').split('\n').map(p => p.trim()).filter(Boolean), tel = chiffresTel(id.telephone);
    const c = `${surt(x, q)}${titre(x, q)}${txt(x, 'texte', q)}${l.length ? `<ul class="points">${l.map(p => `<li>${marques(p)}</li>`).join('')}</ul>` : ''}<div class="boutons">${id.email ? `<a class="btn" href="mailto:${esc(id.email)}?subject=${encodeURIComponent('Demande pour un groupe')}"><span>Demander un devis</span></a>` : ''}${tel ? `<a class="btn ${id.email ? 'contour' : ''}" href="tel:${esc(tel)}"><span>Appeler</span></a>` : ''}</div>`;
    return x.dispo === 'simple' ? `<div class="contenu etroit centre rev">${c}</div>` : `<div class="contenu deux ${x.image_cote === 'droite' ? '' : 'inverse'}"><div class="rev">${c}</div><div class="rev r2">${q.photo(x.image, i + 7, x.titre, 'haute')}</div></div>`;
  },
  faq: (x, d, q) => `<div class="contenu cols"><div class="rev">${surt(x, q)}${titre(x, q)}</div><div class="faq rev r2">${items(x).filter(p => p.titre).map(p => `<details><summary>${esc(p.titre)}</summary><div class="txt">${para(p.texte)}</div></details>`).join('')}</div></div>`,
  ruban(x) { const m = String(x.texte || '').split(/\s*[·\n]\s*/).filter(Boolean), l = m.map(w => `<span>${esc(w)}</span><i>✦</i>`).join(''); return `<div class="ruban" role="note" aria-label="${esc(m.join(', '))}"><div aria-hidden="true">${l.repeat(4)}</div></div>`; },
  citation: (x, d, q) => `<div class="contenu etroit centre rev"><blockquote class="grande"${q.e('texte')}>${para(x.texte)}</blockquote>${x.auteur ? `<cite${q.e('auteur')}>${esc(x.auteur)}</cite>` : ''}</div>`,
  bandeau: (x, d, q) => `<div class="contenu bandeau-l rev"><p class="bandeau-txt"${q.e('texte')}>${marques(x.texte)}</p>${q.btn(x.bouton_texte, x.bouton_lien, 'grand', 'bouton_texte')}</div>`,
  fideles: (x, d, q) => `<div class="contenu bandeau-l rev"><div>${surt(x, q)}${titre(x, q)}${txt(x, 'texte', q)}</div>${q.o.fideliteSite ? q.btn(x.bouton_texte || 'Créer ma carte', q.o.fideliteSite, 'grand', 'bouton_texte') : ''}</div>`,
  boutique: (x, d, q) => `<div class="contenu">${tete(x, q, 'centre', 'texte')}<div class="boutique-zone" data-boutique><p class="centre muted">Chargement de la boutique…</p></div></div>`,
};
function tableHoraires(s, x) {
  const sem = semaineOk(s.semaine), l = sem ? lignesSemaine(s.semaine) : (x.lignes || []).filter(y => y.jour || y.heures), e = etatOuverture(s), j = paris(new Date()).j;
  return `${e ? `<p><span class="etat-o ${e.ouvert ? 'oui' : 'non'}" data-etat>${esc(e.texte)}</span></p>` : ''}<div class="horaires">${l.map(y => `<div class="h-ligne ${y.jours?.includes(j) ? 'auj' : ''}"><span>${esc(y.jour)}</span><span>${esc(y.heures)}</span></div>`).join('') || '<p class="muted">Horaires à venir.</p>'}</div>${fermeturesAVenir(s).map(t => `<p class="ferme-ex">${esc(t)}</p>`).join('')}`;
}

// Site en pause (maintenance) : seulement le message et de quoi joindre le restaurant
export function dessinerPause(d, o = {}) {
  const id = d.site?.identite || {}, logo = imageSure(id.logo), tel = chiffresTel(id.telephone);
  return `<div class="pause"><div class="pause-boite">${logo ? `<img class="pause-logo" src="${esc(logo)}" alt="">` : ''}
    <h1>${esc(id.nom || '')}</h1><p class="pause-msg">${esc(d.message || 'Le site est en maintenance. Nous revenons très vite !')}</p>
    <div class="boutons">${tel ? `<a class="btn" href="tel:${esc(tel)}"><span>Appeler ${esc(id.telephone)}</span></a>` : ''}${id.email ? `<a class="btn contour" href="mailto:${esc(id.email)}"><span>Écrire</span></a>` : ''}</div>
    ${id.adresse ? `<p class="muted">${esc(id.adresse)}</p>` : ''}
    ${o.adminUrl ? `<p class="pause-pied"><a href="${esc(o.adminUrl)}">Espace réservé</a></p>` : ''}</div></div>`;
}

// Données structurées (référencement Google) : restaurant, adresse, téléphone, horaires, réseaux
export function jsonLd(d, url) {
  const s = d.site || {}, id = s.identite || {}, J = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const hero = (s.sections || []).map(x => imageSure(x.image)).find(Boolean);
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'Restaurant', name: id.nom || '', url, telephone: id.telephone || undefined, email: id.email || undefined, address: id.adresse || undefined, image: hero || imageSure(id.logo) || undefined, logo: imageSure(id.logo) || undefined,
    description: id.description || undefined, servesCuisine: id.cuisine || 'Française', priceRange: id.gamme || undefined, sameAs: ['instagram', 'facebook', 'tiktok'].map(k => lienSur(id[k])).filter(Boolean), acceptsReservations: !!d.resa?.active,
    openingHoursSpecification: semaineOk(s.semaine) ? Object.entries(s.semaine).flatMap(([j, l]) => plages(l).map(x => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: J[j], opens: x[0], closes: x[1] }))) : undefined }).replace(/</g, '\\u003c');
}
