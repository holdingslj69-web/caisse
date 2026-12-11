// La Carte — ce qui est commun à l'appli du gérant et à la page client : allergènes, mise en forme de la carte.
export const ALLERGENES = {
  gluten: 'Gluten', crustaces: 'Crustacés', oeufs: 'Œufs', poissons: 'Poissons', arachides: 'Arachides', soja: 'Soja', lait: 'Lait',
  fruits_a_coque: 'Fruits à coque', celeri: 'Céleri', moutarde: 'Moutarde', sesame: 'Sésame', sulfites: 'Sulfites', lupin: 'Lupin', mollusques: 'Mollusques',
};
export const MENTION_FAIT_MAISON = 'Plat « fait maison » : élaboré sur place à partir de produits bruts.';
export const MENTION_ALLERGENES = 'Allergènes : les pictogrammes sous chaque plat indiquent les allergènes majeurs présents (voir la légende). Pour toute question, demandez-nous.';

export const CATEGORIES_VIN = {
  aop: 'AOC / AOP (appellation d\'origine)', igp: 'IGP (indication géographique protégée)', vdf: 'Vin de France (sans indication géographique)',
  ue: 'Vin de l\'Union européenne (assemblage de pays)', autre: 'Vin d\'un autre pays',
};
export const COULEURS_VIN = { rouge: 'Rouge', blanc: 'Blanc', rose: 'Rosé', effervescent: 'Effervescent', orange: 'Orange (macération)', doux: 'Doux / liquoreux' };

// Pictogrammes des 14 allergènes (dessins maison, libres de droits) : un rond de couleur avec un dessin blanc
export const PICTOS = {
  gluten: ['#b8862b', '<path d="M12 20V7"/><path d="M12 9c-2-1-3-3-3-5 2 0 3 2 3 4zM12 9c2-1 3-3 3-5-2 0-3 2-3 4zM12 13c-2-1-3-3-3-5 2 0 3 2 3 4zM12 13c2-1 3-3 3-5-2 0-3 2-3 4zM12 17c-2-1-3-3-3-5 2 0 3 2 3 4zM12 17c2-1 3-3 3-5-2 0-3 2-3 4z" fill="#fff"/>'],
  crustaces: ['#d0573b', '<path d="M7 14c0-4 3-7 7-7 2 0 3 1 3 2-3 0-6 2-6 5 0 2 2 3 4 3l-2 2c-3 0-6-2-6-5z" fill="#fff"/><path d="M14 7l2-3M16 8l3-2"/><path d="M8 18l-2 2M10 19l-1 2"/>'],
  oeufs: ['#e0a526', '<path d="M12 4c3 0 5.5 4.5 5.5 8.5S15 19 12 19s-5.5-2.5-5.5-6.5S9 4 12 4z" fill="#fff"/>'],
  poissons: ['#2f7fae', '<path d="M4 12c2.5-3.5 5.5-5 9-5 3 0 5 2 6 5-1 3-3 5-6 5-3.5 0-6.5-1.5-9-5z" fill="#fff"/><path d="M4 12l-2-3v6z" fill="#fff"/><circle cx="15.5" cy="11" r="1" fill="#2f7fae" stroke="none"/>'],
  arachides: ['#9c6b3c', '<path d="M12 4.5c2.2 0 3.6 1.7 3.6 3.6 0 1.4-.8 2.2-.8 3.9s.8 2.5.8 3.9c0 1.9-1.4 3.6-3.6 3.6s-3.6-1.7-3.6-3.6c0-1.4.8-2.2.8-3.9s-.8-2.5-.8-3.9c0-1.9 1.4-3.6 3.6-3.6z" fill="#fff"/>'],
  soja: ['#6a9a3a', '<path d="M5 15c1-6 6-10 13-10-1 7-5 12-11 13z" fill="#fff"/><circle cx="10" cy="14" r="1.4" fill="#6a9a3a" stroke="none"/><circle cx="12.6" cy="11.2" r="1.4" fill="#6a9a3a" stroke="none"/><circle cx="15.2" cy="8.4" r="1.4" fill="#6a9a3a" stroke="none"/>'],
  lait: ['#4f86c6', '<path d="M10 3h4v3l2 3v11H8V9l2-3z" fill="#fff"/><path d="M8 12h8" stroke="#4f86c6"/>'],
  fruits_a_coque: ['#8a5a2b', '<path d="M6 10c0-3 3-5 6-5s6 2 6 5z" fill="#fff"/><path d="M7.5 10.5h9c0 4.5-2 8.5-4.5 8.5s-4.5-4-4.5-8.5z" fill="#fff"/><path d="M12 5V3"/>'],
  celeri: ['#4a9a5a', '<path d="M9 21V10M12 21V8M15 21V10"/><path d="M9 10c-2-1-3-3-2-5 2 0 3 2 2 5zM12 8c-1-2-1-4 0-5 1 1 1 3 0 5zM15 10c2-1 3-3 2-5-2 0-3 2-2 5z" fill="#fff"/>'],
  moutarde: ['#c9a400', '<path d="M8 9h8v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" fill="#fff"/><path d="M9 6h6v3H9z" fill="#fff"/><path d="M11 3h2v3h-2z" fill="#fff"/>'],
  sesame: ['#b5893e', '<path d="M8 6c1.5 1 1.5 4 0 5-1.5-1-1.5-4 0-5zM16 6c1.5 1 1.5 4 0 5-1.5-1-1.5-4 0-5zM12 12c1.5 1 1.5 4 0 5-1.5-1-1.5-4 0-5z" fill="#fff"/>'],
  sulfites: ['#8e2c48', '<path d="M7 4h10c0 4-2 7-5 7s-5-3-5-7z" fill="#fff"/><path d="M12 11v7M8.5 20h7"/>'],
  lupin: ['#7d5ba6', '<circle cx="12" cy="5.5" r="1.6" fill="#fff"/><circle cx="10" cy="9" r="1.8" fill="#fff"/><circle cx="14" cy="9" r="1.8" fill="#fff"/><circle cx="10" cy="13" r="1.9" fill="#fff"/><circle cx="14" cy="13" r="1.9" fill="#fff"/><path d="M12 15v6"/>'],
  mollusques: ['#4c7d8f', '<path d="M12 19L4.5 10c1-3.5 4-5.5 7.5-5.5s6.5 2 7.5 5.5z" fill="#fff"/><path d="M12 19V5M12 19L8 6M12 19l4-13" stroke="#4c7d8f"/>'],
};
export function picto(a, nom = '') {
  const p = PICTOS[a]; if (!p) return '';
  return `<svg class="picto" viewBox="0 0 24 24" role="img" aria-label="${nom || a}"><title>${nom || a}</title><circle cx="12" cy="12" r="12" fill="${p[0]}"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" transform="translate(2.4 2.4) scale(.8)">${p[1]}</g></svg>`;
}

// ---------------------------------------------------------------- Réglages du texte (police, taille, couleur, italique, gras, majuscules)
export const POLICES = {
  '': ['Celle du style', ''],
  georgia: ['Classique (Georgia)', 'Georgia, "Times New Roman", serif'],
  playfair: ['Élégante (Playfair)', '"Playfair Display", Georgia, serif'],
  cormorant: ['Raffinée (Cormorant)', '"Cormorant Garamond", Georgia, serif'],
  lora: ['Douce et lisible (Lora)', 'Lora, Georgia, serif'],
  montserrat: ['Moderne (Montserrat)', 'Montserrat, -apple-system, "Segoe UI", sans-serif'],
  systeme: ['Simple (police du téléphone)', '-apple-system, "Segoe UI", Roboto, sans-serif'],
  caveat: ['Écrite à la main (Caveat)', 'Caveat, "Segoe Print", cursive'],
  machine: ['Machine à écrire (Special Elite)', '"Special Elite", "Courier New", monospace'],
};
// Les sortes de lignes réglables, et ce qu'elles touchent sur la carte
export const LIGNES_TYPO = {
  titre: ['Nom de la carte', '.entete-carte h1'],
  rubrique: ['Titres des rubriques', '.rubrique h2'],
  nom: ['Nom des plats et des vins', '.ligne-plat .nom'],
  prix: ['Prix', '.ligne-plat .prix, .formats, .formule b'],
  description: ['Descriptions', '.desc'],
  infos: ['Petites infos (vin, origine, allergènes)', '.vin, .origine, .allerg, .contient'],
};
const couleurOk = c => /^#[0-9a-f]{6}$/i.test(c || '');
// CSS à ajouter à la page client pour appliquer les réglages (la taille passe par des variables --k-…)
export function cssTypo(typo = {}) {
  let css = '';
  const vars = [];
  for (const [k, [, sel]] of Object.entries(LIGNES_TYPO)) {
    const t = typo[k]; if (!t || typeof t !== 'object') continue;
    const taille = Number(t.taille);
    if (taille && taille !== 1) vars.push(`--k-${k}: ${Math.min(2, Math.max(0.6, taille))}`);
    const r = [];
    if (POLICES[t.police]?.[1]) r.push(`font-family: ${POLICES[t.police][1]}`);
    if (couleurOk(t.couleur)) r.push(`color: ${t.couleur}`);
    if (t.italique === 'oui' || t.italique === 'non') r.push(`font-style: ${t.italique === 'oui' ? 'italic' : 'normal'}`);
    if (t.gras === 'oui' || t.gras === 'non') r.push(`font-weight: ${t.gras === 'oui' ? 700 : 400}`);
    if (t.majuscules === 'oui' || t.majuscules === 'non') r.push(`text-transform: ${t.majuscules === 'oui' ? 'uppercase' : 'none'}; letter-spacing: ${t.majuscules === 'oui' ? '.06em' : 'normal'}`);
    if (r.length) css += sel.split(',').map(x => `body.voir ${x.trim()}`).join(', ') + ` { ${r.map(x => x + ' !important').join('; ')}; }\n`;
  }
  return (vars.length ? `body.voir { ${vars.join('; ')}; }\n` : '') + css;
}

// Dénomination légale du vin, telle qu'elle doit figurer sur la carte
export function denominationVin(v = {}) {
  const a = (v.appellation || '').trim();
  switch (v.categorie) {
    case 'aop': return /^champagne$/i.test(a) ? 'Champagne' : (a ? `AOC ${a}` : '');
    case 'igp': return a ? `IGP ${a}` : '';
    case 'vdf': return 'Vin de France';
    case 'ue': return 'Vin de l\'Union européenne';
    case 'autre': return a;
    default: return '';
  }
}
// Mentions facultatives (exactes si indiquées) : domaine, cuvée, millésime, couleur, cépages, degré, région, bio
export function detailsVin(v = {}) {
  return [v.domaine, v.cuvee, v.millesime, COULEURS_VIN[v.couleur], v.cepages, v.degre ? `${String(v.degre).replace('.', ',')}\u00a0% vol.` : '', v.region,
    v.bio ? 'Agriculture biologique' : ''].map(x => String(x || '').trim()).filter(Boolean);
}
// Toutes les contenances d'un plat (la principale + les autres)
export const contenances = p => [{ detail: p.detail, prix: p.prix }, ...(p.formats || [])];

export const echap = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const prixTexte = p => (p === null || p === undefined || p === '') ? '' : fmt.format(Number(p)) + ' €';
// Prix sur la carte des clients (règle de présentation) : sans le signe « € » et sans « ,00 » (« 16 », « 6,50 »),
// seulement si la mention du bas dit déjà que les prix sont en euros (obligation légale : prix TTC en euros).
export const prixSansEuro = c => !c?.mise_en_page?.euro && /euro|€/i.test(c?.mention_prix || '');
export function prixCarte(p, sansEuro) {
  if (p === null || p === undefined || p === '') return '';
  if (!sansEuro) return prixTexte(p);
  const n = Number(p);
  return Number.isInteger(n) ? String(n) : fmt.format(n);
}

// Mots qui annoncent une viande dont l'origine doit être affichée (bœuf, porc, volaille, agneau, mouton)
const VIANDE = /\b(b(œ|oe)uf|veau|porc|cochon|poulet|volailles?|dinde|canard|pintade|agneau|mouton|burgers?|andouillettes?|saucisses?|saucissons?|jambons?|steaks?|entrec[ôo]tes?|bavettes?|onglets?|tartares?|c[ôo]tes? de|r[ôo]tis?|lardons?|boudins?|confits?|magrets?|rillettes?|terrines?|carpaccio|tripes?|tablier de sapeur|quenelles?)\b/i;
export const sembleViande = t => VIANDE.test(t || '');

// Styles de mise en page (page client et papier)
export const STYLES = {
  bistrot: { nom: 'Bistrot', texte: 'Crème, vert bouteille et or, titres élégants : le style du Bistrot.', couleurs: ['#f5efe4', '#1f2a24', '#c8a45c'] },
  potin: { nom: 'Petit Potin', texte: 'Crème, vert et rouge, plus vivant : idéal pour une carte de saison.', couleurs: ['#f6eedf', '#24402f', '#a8322d'] },
  ardoise: { nom: 'Ardoise', texte: 'Fond sombre façon ardoise, écriture claire : chaleureux le soir.', couleurs: ['#2b2f2c', '#f1ede4', '#d9b77a'] },
  epure: { nom: 'Épuré', texte: 'Blanc, noir, très lisible : moderne et sobre.', couleurs: ['#ffffff', '#151515', '#8c8c8c'] },
};
const dateFr = d => d ? new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : '';
export function periodeTexte(s) {
  if (!s || (!s.du && !s.au)) return '';
  if (s.du && s.au) return s.du === s.au ? `Le ${dateFr(s.du)}` : `Du ${dateFr(s.du)} au ${dateFr(s.au)}`;
  return s.du ? `À partir du ${dateFr(s.du)}` : `Jusqu'au ${dateFr(s.au)}`;
}

// HTML de la carte (page client, aperçu, papier)
export function htmlCarte(c, { papier = false } = {}) {
  const fm = c.rubriques.some(r => r.plats.some(p => p.fait_maison));
  // Allergènes : pictogrammes pour la nourriture seulement.
  // Vins : « Contient des sulfites » d'office (obligatoire au-delà de 10 mg/l, soit presque tous les vins).
  // Autres boissons : rien, sauf ce que le gérant a choisi d'indiquer (ex. bière : gluten), écrit en toutes lettres.
  const ligneAllerg = (p, genre = 'cuisine') => {
    if (genre === 'vins') return '<p class="contient">Contient des sulfites</p>';
    if (genre !== 'cuisine') return p.allergenes?.length ? `<p class="contient">Contient : ${p.allergenes.map(a => echap((ALLERGENES[a] || a).toLowerCase())).join(', ')}</p>` : '';
    const liste = [...(p.allergenes || [])];
    if (liste.length) {
      const noms = liste.map(a => ALLERGENES[a] || a);
      return `<a class="allerg-icones" href="#legende-allergenes" aria-label="Allergènes : ${echap(noms.join(', '))} (voir la légende)">${liste.map(a => picto(a, echap(ALLERGENES[a] || a))).join('')}</a>`;
    }
    return p.allergenes_verifies ? '' : '<p class="allerg">Allergènes : nous consulter</p>';
  };
  const sansEuro = prixSansEuro(c);
  const unPrix = f => `${f.detail ? `<small>${echap(f.detail)}</small> ` : ''}${echap(prixCarte(f.prix, sansEuro))}`;
  const plat = (p, genre) => {
    const cont = contenances(p);
    const den = denominationVin(p.vin), det = detailsVin(p.vin);
    return `
    <li class="plat${p.en_avant ? ' en-avant' : ''}">
      <div class="ligne-plat">
        <span class="nom">${echap(p.nom)}${p.fait_maison ? ' <span class="badge fm" title="Fait maison">⌂</span>' : ''}${p.vegetarien ? ' <span class="badge veg" title="Végétarien">V</span>' : ''}</span>
        <span class="points" aria-hidden="true"></span>
        ${cont.length === 1 ? `<span class="prix">${unPrix(cont[0])}</span>` : ''}
      </div>
      ${den || det.length ? `<p class="vin">${den ? `<b>${echap(den)}</b>` : ''}${den && det.length ? ' · ' : ''}${det.map(echap).join(' · ')}</p>` : ''}
      ${cont.length > 1 ? `<p class="formats">${cont.map(f => `<span>${unPrix(f)}</span>`).join('')}</p>` : ''}
      ${p.description ? `<p class="desc">${echap(p.description)}</p>` : ''}
      ${p.origine ? `<p class="origine">${/:/.test(p.origine) ? '' : 'Origine : '}${echap(p.origine)}</p>` : ''}
      ${ligneAllerg(p, genre)}
    </li>`;
  };
  const rubriques = c.rubriques.map((r, i) => `
    <section class="rubrique" id="r${i}">
      <h2>${echap(r.nom)}</h2>
      <ul>${r.plats.map(p => plat(p, r.genre || 'cuisine')).join('')}</ul>
    </section>`).join('');
  // Légende des pictogrammes : seulement les allergènes présents sur cette carte
  const presents = Object.keys(ALLERGENES).filter(a => c.rubriques.some(r => (r.genre || 'cuisine') === 'cuisine' && r.plats.some(p => (p.allergenes || []).includes(a))));
  const legendeAllerg = presents.length ? `<section class="legende-allergenes" id="legende-allergenes"><h3>Allergènes</h3>
    <ul>${presents.map(a => `<li>${picto(a, echap(ALLERGENES[a]))}<span>${echap(ALLERGENES[a])}</span></li>`).join('')}</ul></section>` : '';
  const legendes = [
    fm ? `<p><span class="badge fm">⌂</span> ${MENTION_FAIT_MAISON}</p>` : '',
    c.rubriques.some(r => r.plats.some(p => p.vegetarien)) ? '<p><span class="badge veg">V</span> Plat végétarien.</p>' : '',
    c.mention_viandes ? `<p>${echap(c.mention_viandes)}</p>` : '',
    c.rubriques.some(r => (r.genre || 'cuisine') === 'cuisine') ? `<p>${MENTION_ALLERGENES}</p>` : '',
    c.mention_libre ? `<p>${echap(c.mention_libre)}</p>` : '',
    `<p class="prix-nets">${echap(c.mention_prix)}</p>`,
  ].join('');
  return `
    <header class="entete-carte">
      ${c.speciale && c.nom_restaurant ? `<p class="restaurant">${echap(c.nom_restaurant)}</p>` : ''}
      <h1>${echap(c.titre)}</h1>
      ${c.sous_titre ? `<p class="sous-titre">${echap(c.sous_titre)}</p>` : ''}
      ${c.speciale ? `<p class="periode">${echap(periodeTexte(c.speciale))}</p>` : ''}
    </header>
    ${c.formule && (c.formule.texte || c.formule.prix) ? `<div class="formule">${c.formule.texte ? `<span>${echap(c.formule.texte)}</span>` : ''}${c.formule.prix ? `<b>${echap(prixCarte(c.formule.prix, sansEuro))}</b>` : ''}</div>` : ''}
    ${!papier && (c.rubriques.length > 1 || legendeAllerg) ? `<nav class="sommaire" aria-label="Rubriques">${c.rubriques.map((r, i) => `<a href="#r${i}">${echap(r.nom)}</a>`).join('')}${legendeAllerg ? '<a class="lien-allergenes" href="#legende-allergenes">ⓘ Allergènes</a>' : ''}</nav>` : ''}
    <div class="rubriques">${rubriques || '<p class="vide">La carte arrive bientôt.</p>'}</div>
    <footer class="mentions">${legendeAllerg}${legendes}${c.adresse ? `<p class="adresse">${echap(c.speciale && c.nom_restaurant ? c.nom_restaurant : c.titre)} · ${echap(c.adresse)}</p>` : ''}</footer>`;
}
