// La Carte — ce qui est commun à l'appli du gérant et à la page client : allergènes, mise en forme de la carte.
export const ALLERGENES = {
  gluten: 'Gluten', crustaces: 'Crustacés', oeufs: 'Œufs', poissons: 'Poissons', arachides: 'Arachides', soja: 'Soja', lait: 'Lait',
  fruits_a_coque: 'Fruits à coque', celeri: 'Céleri', moutarde: 'Moutarde', sesame: 'Sésame', sulfites: 'Sulfites', lupin: 'Lupin', mollusques: 'Mollusques',
};
export const MENTION_FAIT_MAISON = 'Plat « fait maison » : élaboré sur place à partir de produits bruts.';
export const MENTION_ALLERGENES = 'Allergènes : la liste des 14 allergènes majeurs présents dans chaque plat est indiquée sous le plat. Pour toute question, demandez-nous.';

export const echap = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const prixTexte = p => (p === null || p === undefined || p === '') ? '' : fmt.format(Number(p)) + ' €';

// Mots qui annoncent une viande dont l'origine doit être affichée (bœuf, porc, volaille, agneau, mouton)
const VIANDE = /\b(b(œ|oe)uf|veau|porc|cochon|poulet|volailles?|dinde|canard|pintade|agneau|mouton|burgers?|andouillettes?|saucisses?|saucissons?|jambons?|steaks?|entrec[ôo]tes?|bavettes?|onglets?|tartares?|c[ôo]tes? de|r[ôo]tis?|lardons?|boudins?|confits?|magrets?|rillettes?|terrines?|carpaccio|tripes?|tablier de sapeur|quenelles?)\b/i;
export const sembleViande = t => VIANDE.test(t || '');

// HTML de la carte (page client, aperçu, papier)
export function htmlCarte(c, { papier = false } = {}) {
  const fm = c.rubriques.some(r => r.plats.some(p => p.fait_maison));
  const ligneAllerg = p => p.allergenes?.length
    ? `<p class="allerg">Allergènes : ${p.allergenes.map(a => echap(ALLERGENES[a] || a)).join(', ')}</p>`
    : (p.allergenes_verifies ? '' : '<p class="allerg">Allergènes : nous consulter</p>');
  const plat = p => `
    <li class="plat">
      <div class="ligne-plat">
        <span class="nom">${echap(p.nom)}${p.fait_maison ? ' <span class="badge fm" title="Fait maison">⌂</span>' : ''}${p.vegetarien ? ' <span class="badge veg" title="Végétarien">V</span>' : ''}</span>
        <span class="points" aria-hidden="true"></span>
        <span class="prix">${p.detail ? `<small>${echap(p.detail)}</small> ` : ''}${echap(prixTexte(p.prix))}</span>
      </div>
      ${p.description ? `<p class="desc">${echap(p.description)}</p>` : ''}
      ${p.origine ? `<p class="origine">${/:/.test(p.origine) ? '' : 'Origine : '}${echap(p.origine)}</p>` : ''}
      ${ligneAllerg(p)}
    </li>`;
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
      <h1>${echap(c.titre)}</h1>
      ${c.sous_titre ? `<p class="sous-titre">${echap(c.sous_titre)}</p>` : ''}
    </header>
    ${!papier && c.rubriques.length > 1 ? `<nav class="sommaire" aria-label="Rubriques">${c.rubriques.map((r, i) => `<a href="#r${i}">${echap(r.nom)}</a>`).join('')}</nav>` : ''}
    <div class="rubriques">${rubriques || '<p class="vide">La carte arrive bientôt.</p>'}</div>
    <footer class="mentions">${legendes}${c.adresse ? `<p class="adresse">${echap(c.titre)} · ${echap(c.adresse)}</p>` : ''}</footer>`;
}
