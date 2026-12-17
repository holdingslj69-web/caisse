// Moteur d'affichage du site : dessine la page à partir de son contenu (thème + sections).
// Utilisé par le site public (site.js) et par l'aperçu de l'espace réservé (admin.js, dans un cadre).
// Tout ce qui vient du contenu est échappé ; les liens et images sont filtrés (pas de javascript:).

export const POLICES = {
  'Georgia': { css: 'Georgia, "Times New Roman", serif' },
  'Playfair Display': { css: '"Playfair Display", Georgia, serif', fichier: 'playfair-display' },
  'Cormorant Garamond': { css: '"Cormorant Garamond", Georgia, serif', fichier: 'cormorant-garamond' },
  'Lora': { css: 'Lora, Georgia, serif', fichier: 'lora' },
  'Montserrat': { css: 'Montserrat, system-ui, sans-serif', fichier: 'montserrat' },
  'Système (moderne)': { css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  'Caveat (manuscrite)': { css: 'Caveat, "Comic Sans MS", cursive', fichier: 'caveat', famille: 'Caveat' },
  'Special Elite (machine à écrire)': { css: '"Special Elite", "Courier New", monospace', fichier: 'special-elite', famille: 'Special Elite', seul400: true },
};

export const MODELES = {
  bistrot: { nom: 'Bistrot', fond: '#f5efe4', texte: '#1f2a24', accent: '#c8a45c', sombre: '#1f2a24', surface: '#fffaf1', police_titres: 'Georgia', police_texte: 'Système (moderne)', boutons: 'arrondi' },
  brasserie: { nom: 'Brasserie', fond: '#ffffff', texte: '#151515', accent: '#a3242b', sombre: '#151515', surface: '#f6f3ee', police_titres: 'Playfair Display', police_texte: 'Montserrat', boutons: 'carre' },
  guinguette: { nom: 'Guinguette', fond: '#fbfaf6', texte: '#1d2b4a', accent: '#e0644a', sombre: '#1d2b4a', surface: '#ffffff', police_titres: 'Caveat (manuscrite)', police_texte: 'Système (moderne)', boutons: 'pilule' },
  terroir: { nom: 'Terroir', fond: '#f3e9dc', texte: '#3b2a20', accent: '#b5562f', sombre: '#3b2a20', surface: '#fbf5ec', police_titres: 'Lora', police_texte: 'Lora', boutons: 'arrondi' },
  epure: { nom: 'Épuré', fond: '#ffffff', texte: '#111111', accent: '#111111', sombre: '#111111', surface: '#f4f4f4', police_titres: 'Montserrat', police_texte: 'Montserrat', boutons: 'carre' },
  nuit: { nom: 'Bar de nuit', fond: '#14161a', texte: '#ece6da', accent: '#d4af6a', sombre: '#0b0c0e', surface: '#1d2026', police_titres: 'Cormorant Garamond', police_texte: 'Système (moderne)', boutons: 'pilule' },
};

export const TYPES = {
  accueil: { nom: 'Grande image d\'accueil', icone: '🏠', desc: 'Le haut de page : nom, phrase, bouton' },
  texte: { nom: 'Texte et photo', icone: '📝', desc: 'Votre histoire, la maison, le chef' },
  carte: { nom: 'La carte', icone: '🍽️', desc: 'Toujours à jour depuis l\'appli La Carte' },
  galerie: { nom: 'Galerie photos', icone: '🖼️', desc: 'Salle, plats, terrasse' },
  horaires: { nom: 'Horaires', icone: '🕒', desc: 'Jours et heures d\'ouverture' },
  reservation: { nom: 'Réserver une table', icone: '📅', desc: 'La demande arrive dans la caisse' },
  evenements: { nom: 'Événements', icone: '🎉', desc: 'Soirées, menus spéciaux, concerts' },
  fideles: { nom: 'Les Fidèles', icone: '⭐', desc: 'Carte de fidélité et abonnement café' },
  citation: { nom: 'Citation', icone: '❝', desc: 'Le mot du chef, une devise' },
  bandeau: { nom: 'Bandeau d\'appel', icone: '📣', desc: 'Une phrase forte et un bouton' },
  contact: { nom: 'Nous trouver', icone: '📍', desc: 'Adresse, téléphone, itinéraire' },
  boutique: { nom: 'Boutique (vins, traiteur)', icone: '🛍️', desc: 'Payé en ligne, retiré sur place' },
};

export const ALLERGENES = { gluten: 'Gluten', crustaces: 'Crustacés', oeufs: 'Œufs', poissons: 'Poissons', arachides: 'Arachides', soja: 'Soja', lait: 'Lait',
  fruits_a_coque: 'Fruits à coque', celeri: 'Céleri', moutarde: 'Moutarde', sesame: 'Sésame', sulfites: 'Sulfites', lupin: 'Lupin', mollusques: 'Mollusques' };

export const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Texte saisi : paragraphes, retours à la ligne, **gras**
export const para = s => String(s ?? '').trim().split(/\n{2,}/).filter(Boolean)
  .map(p => `<p>${esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')}</p>`).join('');
export function lienSur(u) {
  u = String(u ?? '').trim();
  if (!u) return '';
  if (/^(https?:|mailto:|tel:)/i.test(u) || /^#[\w-]*$/.test(u) || /^\/(?!\/)/.test(u)) return u;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) return 'https://' + u;
  return '';
}
export const imageSure = u => /^https:\/\/[^\s"'()<>]+$/i.test(String(u ?? '').trim()) ? String(u).trim() : '';
const prix = n => n == null || n === '' ? '' : Number(n).toFixed(2).replace('.', ',') + ' €';
const couleur = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : null;

export function contenuParDefaut() {
  return {
    theme: { modele: 'bistrot', ...MODELES.bistrot, largeur: 'normale', entete: 'transparent', animations: true },
    identite: { nom: 'Les Petits Potins', slogan: 'Bistrot lyonnais', logo: '', adresse: '10 rue de Sèze, 69006 Lyon', telephone: '', email: '',
      instagram: '', facebook: '', tiktok: '', description: 'Les Petits Potins, bistrot de quartier à Lyon 6e : cuisine de saison, vins choisis, et l\'envie de vous revoir.' },
    sections: [
      { id: 's1', type: 'accueil', visible: true, menu: false, titre: 'Les Petits Potins', sous_titre: 'Bistrot de quartier · Lyon 6e', image: '', bouton_texte: 'Réserver une table', bouton_lien: '#reservation', hauteur: 'plein', voile: 45 },
      { id: 's2', type: 'texte', visible: true, menu: true, menu_nom: 'La maison', fond: 'clair', titre: 'Une table où l\'on se sent chez soi', texte: 'Ici, on cuisine les produits du marché, on sert les vins de vignerons que l\'on aime, et on prend le temps de discuter.\n\nRacontez ici votre histoire : qui vous êtes, ce que vous aimez servir, pourquoi on revient.', image: '', image_cote: 'droite' },
      { id: 's3', type: 'carte', visible: true, menu: true, menu_nom: 'La carte', fond: 'surface', titre: 'La carte', intro: 'Elle change avec les saisons et l\'humeur du chef.', mode: 'complete' },
      { id: 's4', type: 'galerie', visible: true, menu: false, fond: 'clair', titre: 'En images', images: [], colonnes: 3 },
      { id: 's5', type: 'reservation', visible: true, menu: true, menu_nom: 'Réserver', fond: 'sombre', titre: 'Réserver une table', texte: 'Envoyez votre demande : nous vous la confirmons rapidement par téléphone ou SMS.' },
      { id: 's6', type: 'horaires', visible: true, menu: false, fond: 'clair', titre: 'Horaires', lignes: [{ jour: 'Mardi – Samedi', heures: '12h – 14h30 · 19h – 23h' }, { jour: 'Dimanche – Lundi', heures: 'Fermé' }], note: '' },
      { id: 's7', type: 'fideles', visible: true, menu: false, fond: 'accent', titre: 'Les Fidèles du Bistrot', texte: 'Votre carte de fidélité sur votre téléphone : des points à chaque repas, des attentions pour les habitués, et l\'abonnement café.', bouton_texte: 'Créer ma carte' },
      { id: 's8', type: 'contact', visible: true, menu: true, menu_nom: 'Nous trouver', fond: 'surface', titre: 'Nous trouver', texte: '' },
    ],
  };
}

// ------------------------------------------------------------------ Thème
export function styleTheme(t = {}) {
  const m = MODELES[t.modele] || MODELES.bistrot;
  const v = k => couleur(t[k]) || m[k];
  const pt = POLICES[t.police_titres] || POLICES[m.police_titres], px = POLICES[t.police_texte] || POLICES[m.police_texte];
  const rayon = { carre: '2px', arrondi: '10px', pilule: '999px' }[t.boutons || m.boutons] || '10px';
  const largeur = { etroite: '880px', normale: '1100px', large: '1320px' }[t.largeur] || '1100px';
  return `--fond:${v('fond')};--texte:${v('texte')};--accent:${v('accent')};--sombre:${v('sombre')};--surface:${v('surface')};` +
    `--police-t:${pt.css};--police-x:${px.css};--rayon:${rayon};--largeur:${largeur};--sur-accent:${contraste(v('accent'))};--sur-sombre:${contraste(v('sombre'))}`;
}
function contraste(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#141414' : '#ffffff';
}
// Polices : fichiers libres livrés avec le site (aucun appel à Google Fonts : RGPD)
export function policesCss(t = {}, base = './polices/') {
  const noms = new Set([t.police_titres, t.police_texte]);
  return [...noms].map(n => POLICES[n]).filter(p => p?.fichier).map(p => {
    const fam = p.famille || p.css.split(',')[0].replace(/"/g, '');
    const graisses = p.seul400 ? [400] : [400, 700];
    return graisses.map(w => `@font-face{font-family:"${fam}";font-weight:${w};font-style:normal;font-display:swap;src:url(${base}${p.fichier}-latin-${w}-normal.woff2) format("woff2")}`).join('');
  }).join('');
}

// ------------------------------------------------------------------ Page
// d = { site, carte, carte_lien, resa } ; o = { apercu, fideliteSite, legalUrl, adminUrl }
export function dessinerPage(d, o = {}) {
  const s = d.site || {}, id = s.identite || {}, t = s.theme || {};
  const sections = (s.sections || []).filter(x => x.visible !== false && TYPES[x.type])
    .filter(x => o.apercu || x.type !== 'galerie' || (x.images || []).some(i => imageSure(i.url)));   // galerie sans photo : cachée aux visiteurs
  const menu = sections.filter(x => x.menu && x.type !== 'accueil');
  const aAccueil = sections[0]?.type === 'accueil';
  const logo = imageSure(id.logo);
  const entete = `<header class="entete ${aAccueil && t.entete !== 'plein' ? 'sur-photo' : 'plein'}">
    <div class="ligne"><a class="marque" href="#haut">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<span>${esc(id.nom || 'Mon restaurant')}</span></a>
    ${menu.length ? `<button class="burger" aria-label="Menu" aria-expanded="false"><span></span><span></span><span></span></button>
    <nav class="menu">${menu.map(x => `<a href="#${esc(x.id)}">${esc(x.menu_nom || x.titre || TYPES[x.type].nom)}</a>`).join('')}
      ${sections.some(x => x.type === 'reservation') && !menu.some(x => x.type === 'reservation') ? `<a class="btn petit" href="#${esc(sections.find(x => x.type === 'reservation').id)}">Réserver</a>` : ''}</nav>` : ''}</div></header>`;
  const corps = sections.map((x, i) => `<section id="${esc(x.id)}" data-section="${esc(x.id)}" class="sec sec-${x.type} fond-${esc(x.fond || 'clair')}${t.animations !== false ? ' anim' : ''}">${SECTIONS[x.type](x, d, o, i)}</section>`).join('')
    || `<section class="sec fond-clair"><div class="contenu vide"><h2>Votre site est vide</h2><p>Ajoutez une première section dans l'espace réservé.</p></div></section>`;
  const reseaux = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']].filter(([k]) => lienSur(id[k]));
  const pied = `<footer class="pied"><div class="contenu">
      <div><strong>${esc(id.nom || '')}</strong>${id.adresse ? `<br>${esc(id.adresse)}` : ''}${id.telephone ? `<br><a href="tel:${esc(id.telephone.replace(/[^\d+]/g, ''))}">${esc(id.telephone)}</a>` : ''}${id.email ? `<br><a href="mailto:${esc(id.email)}">${esc(id.email)}</a>` : ''}</div>
      ${reseaux.length ? `<div class="reseaux">${reseaux.map(([k, n]) => `<a href="${esc(lienSur(id[k]))}" target="_blank" rel="noopener">${n}</a>`).join('')}</div>` : ''}
      <div class="legal"><a href="${esc(o.legalUrl || '#')}" target="_blank" rel="noopener">Mentions légales</a> · <a href="${esc(o.legalUrl ? o.legalUrl + '#confidentialite' : '#')}" target="_blank" rel="noopener">Confidentialité</a> · Ce site n'utilise aucun cookie publicitaire ni traceur.
        ${o.adminUrl ? ` · <a class="reserve" href="${esc(o.adminUrl)}">Espace réservé</a>` : ''}</div>
    </div></footer>`;
  return `<a id="haut"></a>${entete}<main>${corps}</main>${pied}`;
}

const tete = (x, cls = '') => x.titre ? `<h2 class="${cls}">${esc(x.titre)}</h2>` : '';
const bouton = (texte, lien, cls = '') => texte && lienSur(lien) ? `<a class="btn ${cls}" href="${esc(lienSur(lien))}"${/^https?:/.test(lienSur(lien)) ? ' target="_blank" rel="noopener"' : ''}>${esc(texte)}</a>` : '';
const photoVide = (txt = 'Photo à ajouter') => `<div class="photo-vide"><span>${esc(txt)}</span></div>`;

const SECTIONS = {
  accueil(x) {
    const img = imageSure(x.image), voile = Math.min(85, Math.max(0, Number(x.voile ?? 45))) / 100;
    return `<div class="hero ${x.hauteur === 'moyen' ? 'moyen' : 'plein'} ${img ? '' : 'sans-image'}" style="${img ? `background-image:url('${esc(img)}');` : ''}--voile:${voile}">
      <div class="hero-txt"><h1>${esc(x.titre || '')}</h1>${x.sous_titre ? `<p class="sous">${esc(x.sous_titre)}</p>` : ''}${bouton(x.bouton_texte, x.bouton_lien, 'grand')}</div></div>`;
  },
  texte(x) {
    const img = imageSure(x.image), cote = img ? (x.image_cote === 'gauche' ? 'gauche' : 'droite') : 'aucune';
    return `<div class="contenu deux-col img-${cote}"><div class="txt">${tete(x)}${para(x.texte)}${bouton(x.bouton_texte, x.bouton_lien)}</div>
      ${img ? `<figure><img src="${esc(img)}" alt="${esc(x.titre || '')}" loading="lazy"></figure>` : ''}</div>`;
  },
  carte(x, d, o) {
    const c = d.carte;
    if (!c || !(c.rubriques || []).length) {
      return `<div class="contenu centre">${tete(x)}${para(x.intro)}${o.apercu ? '<p class="note-apercu">La carte apparaîtra ici dès qu\'elle sera publiée dans l\'appli La Carte.</p>' : '<p class="muted">La carte arrive bientôt.</p>'}</div>`;
    }
    const rub = x.mode === 'extrait' ? c.rubriques.slice(0, 3).map(r => ({ ...r, plats: r.plats.slice(0, 4) })) : c.rubriques;
    return `<div class="contenu">${tete(x, 'centre')}${x.intro ? `<div class="centre">${para(x.intro)}</div>` : ''}
      <div class="carte-grille">${rub.map(r => `<div class="rubrique"><h3>${esc(r.nom)}</h3>${r.plats.map(p => `<div class="plat${p.en_avant ? ' avant' : ''}">
          <div class="plat-l"><span class="plat-nom">${esc(p.nom)}${p.fait_maison ? ' <abbr title="Fait maison">🏠</abbr>' : ''}${p.vegetarien ? ' <abbr title="Végétarien">🌱</abbr>' : ''}</span>
          <span class="plat-prix">${(p.formats || []).length ? p.formats.map(f => `${esc(f.nom || '')} ${prix(f.prix)}`).join(' · ') : prix(p.prix)}</span></div>
          ${p.description ? `<p class="plat-desc">${esc(p.description)}</p>` : ''}
          ${r.genre !== 'vins' && r.genre !== 'boissons' && (p.allergenes || []).length ? `<p class="plat-all">Allergènes : ${p.allergenes.map(a => ALLERGENES[a] || a).join(', ')}</p>` : ''}
        </div>`).join('')}</div>`).join('')}</div>
      ${c.mention_prix ? `<p class="mention">${esc(c.mention_prix)}</p>` : ''}${c.mention_viandes ? `<p class="mention">${esc(c.mention_viandes)}</p>` : ''}
      ${d.carte_lien && o.carteUrl ? `<p class="centre"><a class="btn contour" href="${esc(o.carteUrl + encodeURIComponent(d.carte_lien))}" target="_blank" rel="noopener">${x.mode === 'extrait' ? 'Voir toute la carte' : 'Ouvrir la carte (allergènes, détails)'}</a></p>` : ''}</div>`;
  },
  galerie(x, d, o) {
    const imgs = (x.images || []).filter(i => imageSure(i.url));
    const col = Math.min(4, Math.max(2, Number(x.colonnes) || 3));
    return `<div class="contenu">${tete(x, 'centre')}<div class="galerie col-${col}">${imgs.length
      ? imgs.map(i => `<figure><img src="${esc(imageSure(i.url))}" alt="${esc(i.legende || '')}" loading="lazy">${i.legende ? `<figcaption>${esc(i.legende)}</figcaption>` : ''}</figure>`).join('')
      : (o.apercu ? Array.from({ length: col }, () => photoVide()).join('') : '')}</div></div>`;
  },
  horaires(x) {
    return `<div class="contenu etroit centre">${tete(x)}<div class="horaires">${(x.lignes || []).filter(l => l.jour || l.heures).map(l => `<div class="h-ligne"><span>${esc(l.jour)}</span><span class="points"></span><span>${esc(l.heures)}</span></div>`).join('')}</div>${para(x.note)}</div>`;
  },
  reservation(x, d, o) {
    const r = d.resa || {};
    if (!r.active) return `<div class="contenu etroit centre">${tete(x)}<p>${d.site?.identite?.telephone ? `Pour réserver, appelez-nous au <a href="tel:${esc(d.site.identite.telephone.replace(/[^\d+]/g, ''))}">${esc(d.site.identite.telephone)}</a>.` : 'Les réservations en ligne ouvrent bientôt.'}</p></div>`;
    const creneaux = (r.creneaux || []);
    return `<div class="contenu etroit">${tete(x, 'centre')}<div class="centre">${para(x.texte)}${r.message ? `<p class="muted">${esc(r.message)}</p>` : ''}</div>
      <form class="form-resa" ${o.apercu ? 'data-apercu' : ''} novalidate>
        <div class="grille2"><label>Date<input type="date" name="jour" required></label>
          <label>Heure${creneaux.length ? `<select name="heure" required>${creneaux.map(c => `<option>${esc(c)}</option>`).join('')}</select>` : '<input type="time" name="heure" required>'}</label></div>
        <div class="grille2"><label>Personnes<select name="couverts">${Array.from({ length: Number(r.max_couverts) || 8 }, (_, i) => `<option ${i === 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
          <label>Nom<input name="nom" required maxlength="60" autocomplete="name"></label></div>
        <div class="grille2"><label>Téléphone<input name="telephone" type="tel" required maxlength="20" autocomplete="tel"></label>
          <label><span>E-mail <small>(facultatif)</small></span><input name="email" type="email" maxlength="120" autocomplete="email"></label></div>
        <label><span>Un mot pour nous <small>(occasion, chaise bébé…)</small></span><input name="notes" maxlength="300"></label>
        <details class="allergies"><summary>Une allergie à nous signaler ?</summary>
          <div class="puces">${Object.entries(ALLERGENES).map(([k, v]) => `<label class="puce"><input type="checkbox" name="allergie" value="${k}"> ${v}</label>`).join('')}</div>
          <label>Précision<input name="allergies_note" maxlength="120"></label>
          <label class="case"><input type="checkbox" name="accord_sante"> J'accepte que ces informations de santé soient enregistrées pour préparer notre venue ; elles sont effacées 2 jours après le repas.</label></details>
        <label class="piege" aria-hidden="true">Site web<input name="site_web" tabindex="-1" autocomplete="off"></label>
        <label class="case"><input type="checkbox" name="accord" required> J'accepte que mon nom et mon téléphone servent uniquement à gérer cette réservation (effacés au bout d'un an).</label>
        <button class="btn grand" type="submit">Envoyer ma demande</button>
        <p class="msg-resa" role="status"></p>
      </form></div>`;
  },
  evenements(x) {
    const items = (x.items || []).filter(i => i.titre);
    return `<div class="contenu">${tete(x, 'centre')}<div class="evenements">${items.map(i => `<article class="evt">${imageSure(i.image) ? `<img src="${esc(imageSure(i.image))}" alt="" loading="lazy">` : ''}
      <div>${i.date ? `<p class="evt-date">${esc(i.date)}</p>` : ''}<h3>${esc(i.titre)}</h3>${para(i.texte)}</div></article>`).join('') || '<p class="centre muted">Prochains événements bientôt annoncés.</p>'}</div></div>`;
  },
  fideles(x, d, o) {
    return `<div class="contenu etroit centre">${tete(x)}${para(x.texte)}${o.fideliteSite ? bouton(x.bouton_texte || 'Créer ma carte', o.fideliteSite, 'grand inverse') : ''}</div>`;
  },
  citation(x) {
    return `<div class="contenu etroit centre"><blockquote><p>${esc(x.texte || '')}</p>${x.auteur ? `<cite>${esc(x.auteur)}</cite>` : ''}</blockquote></div>`;
  },
  bandeau(x) {
    return `<div class="contenu bandeau-l"><p class="bandeau-txt">${esc(x.texte || '')}</p>${bouton(x.bouton_texte, x.bouton_lien, 'grand inverse')}</div>`;
  },
  boutique(x) {
    return `<div class="contenu">${tete(x, 'centre')}${x.texte ? `<div class="centre">${para(x.texte)}</div>` : ''}<div class="boutique-zone" data-boutique><p class="centre muted">Chargement de la boutique…</p></div></div>`;
  },
  contact(x, d) {
    const id = d.site?.identite || {};
    const tel = (id.telephone || '').replace(/[^\d+]/g, '');
    const q = encodeURIComponent(id.adresse || '');
    return `<div class="contenu etroit centre">${tete(x)}${para(x.texte)}
      ${id.adresse ? `<p class="adresse">${esc(id.adresse)}</p>` : ''}
      <div class="boutons">${id.adresse ? `<a class="btn" href="https://www.openstreetmap.org/search?query=${q}" target="_blank" rel="noopener">Itinéraire</a>` : ''}
        ${tel ? `<a class="btn contour" href="tel:${esc(tel)}">Appeler</a>` : ''}${id.email ? `<a class="btn contour" href="mailto:${esc(id.email)}">Écrire</a>` : ''}</div></div>`;
  },
};

// Site en pause (maintenance) : seulement le message et de quoi joindre le restaurant
export function dessinerPause(d, o = {}) {
  const id = d.site?.identite || {}, logo = imageSure(id.logo), tel = (id.telephone || '').replace(/[^\d+]/g, '');
  return `<div class="pause"><div class="pause-boite">${logo ? `<img class="pause-logo" src="${esc(logo)}" alt="">` : ''}
    <h1>${esc(id.nom || '')}</h1><p class="pause-msg">${esc(d.message || 'Le site est en maintenance. Nous revenons très vite !')}</p>
    <div class="boutons">${tel ? `<a class="btn" href="tel:${esc(tel)}">Appeler ${esc(id.telephone)}</a>` : ''}${id.email ? `<a class="btn contour" href="mailto:${esc(id.email)}">Écrire</a>` : ''}</div>
    ${id.adresse ? `<p class="muted">${esc(id.adresse)}</p>` : ''}
    ${o.adminUrl ? `<p class="pause-pied"><a href="${esc(o.adminUrl)}">Espace réservé</a></p>` : ''}</div></div>`;
}

// Données structurées (référencement Google) : restaurant, adresse, téléphone
export function jsonLd(d, url) {
  const id = d.site?.identite || {};
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'Restaurant', name: id.nom || '', url, telephone: id.telephone || undefined,
    address: id.adresse || undefined, image: imageSure(id.logo) || undefined, description: id.description || undefined,
    servesCuisine: 'Française', acceptsReservations: !!d.resa?.active }).replace(/</g, '\\u003c');
}
