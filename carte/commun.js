// La Carte — ce qui est commun à l'appli du gérant et à la page client : allergènes, mise en forme de la carte.
export const ALLERGENES = {
  gluten: 'Gluten', crustaces: 'Crustacés', oeufs: 'Œufs', poissons: 'Poissons', arachides: 'Arachides', soja: 'Soja', lait: 'Lait',
  fruits_a_coque: 'Fruits à coque', celeri: 'Céleri', moutarde: 'Moutarde', sesame: 'Sésame', sulfites: 'Sulfites', lupin: 'Lupin', mollusques: 'Mollusques',
};
export const MENTION_FAIT_MAISON = 'Plat « fait maison » : élaboré sur place à partir de produits bruts.';
export const MENTION_ALLERGENES = 'Allergènes : la liste des 14 allergènes majeurs présents dans chaque plat est indiquée sous le plat. Pour toute question, demandez-nous.';

export const CATEGORIES_VIN = {
  aop: 'AOC / AOP (appellation d\'origine)', igp: 'IGP (indication géographique protégée)', vdf: 'Vin de France (sans indication géographique)',
  ue: 'Vin de l\'Union européenne (assemblage de pays)', autre: 'Vin d\'un autre pays',
};
export const COULEURS_VIN = { rouge: 'Rouge', blanc: 'Blanc', rose: 'Rosé', effervescent: 'Effervescent', orange: 'Orange (macération)', doux: 'Doux / liquoreux' };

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
  const ligneAllerg = p => p.allergenes?.length
    ? `<p class="allerg">Allergènes : ${p.allergenes.map(a => echap(ALLERGENES[a] || a)).join(', ')}</p>`
    : (p.allergenes_verifies ? '' : '<p class="allerg">Allergènes : nous consulter</p>');
  const unPrix = f => `${f.detail ? `<small>${echap(f.detail)}</small> ` : ''}${echap(prixTexte(f.prix))}`;
  const plat = p => {
    const cont = contenances(p);
    const den = denominationVin(p.vin), det = detailsVin(p.vin);
    return `
    <li class="plat">
      <div class="ligne-plat">
        <span class="nom">${echap(p.nom)}${p.fait_maison ? ' <span class="badge fm" title="Fait maison">⌂</span>' : ''}${p.vegetarien ? ' <span class="badge veg" title="Végétarien">V</span>' : ''}</span>
        <span class="points" aria-hidden="true"></span>
        ${cont.length === 1 ? `<span class="prix">${unPrix(cont[0])}</span>` : ''}
      </div>
      ${den || det.length ? `<p class="vin">${den ? `<b>${echap(den)}</b>` : ''}${den && det.length ? ' · ' : ''}${det.map(echap).join(' · ')}</p>` : ''}
      ${cont.length > 1 ? `<p class="formats">${cont.map(f => `<span>${unPrix(f)}</span>`).join('')}</p>` : ''}
      ${p.description ? `<p class="desc">${echap(p.description)}</p>` : ''}
      ${p.origine ? `<p class="origine">${/:/.test(p.origine) ? '' : 'Origine : '}${echap(p.origine)}</p>` : ''}
      ${ligneAllerg(p)}
    </li>`;
  };
  const rubriques = c.rubriques.map((r, i) => `
    <section class="rubrique" id="r${i}">
      <h2>${echap(r.nom)}</h2>
      <ul>${r.plats.map(plat).join('')}</ul>
    </section>`).join('');
  const legendes = [
    fm ? `<p><span class="badge fm">⌂</span> ${MENTION_FAIT_MAISON}</p>` : '',
    c.rubriques.some(r => r.plats.some(p => p.vegetarien)) ? '<p><span class="badge veg">V</span> Plat végétarien.</p>' : '',
    c.mention_viandes ? `<p>${echap(c.mention_viandes)}</p>` : '',
    `<p>${MENTION_ALLERGENES}</p>`,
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
    ${c.formule && (c.formule.texte || c.formule.prix) ? `<div class="formule">${c.formule.texte ? `<span>${echap(c.formule.texte)}</span>` : ''}${c.formule.prix ? `<b>${echap(prixTexte(c.formule.prix))}</b>` : ''}</div>` : ''}
    ${!papier && c.rubriques.length > 1 ? `<nav class="sommaire" aria-label="Rubriques">${c.rubriques.map((r, i) => `<a href="#r${i}">${echap(r.nom)}</a>`).join('')}</nav>` : ''}
    <div class="rubriques">${rubriques || '<p class="vide">La carte arrive bientôt.</p>'}</div>
    <footer class="mentions">${legendes}${c.adresse ? `<p class="adresse">${echap(c.speciale && c.nom_restaurant ? c.nom_restaurant : c.titre)} · ${echap(c.adresse)}</p>` : ''}</footer>`;
}
