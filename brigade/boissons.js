// Fiches de boissons créées toutes seules : lignes de La Carte × prix d'achat de la mercuriale. Calculs seuls (testés par tests/boissons.mjs).
const simple = s => String(s || '').toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/(\d),(\d)/g, '$1.$2').replace(/[^a-z0-9.]+/g, ' ').trim();
const VIDES = new Set('verre verres bouteille pichet carafe pot demi pinte coupe magnum de du des la le les au aux et en cl ml vin vins biere pression rouge blanc rose aop aoc igp domaine chateau maison'.split(' '));
const mots = s => simple(s).split(' ').filter(w => w.length > 1 && !VIDES.has(w) && !/^[\d.]+(cl|ml|l)?$/.test(w));
const CAFES = /\b(cafes?|espresso|expresso|allonge|noisette|cappuccino|deca|ristretto|latte)\b/, LAITS = /\b(noisette|cappuccino|latte|creme)\b/, THES = /\b(thes?|infusion|tisane|rooibos)\b/;
const COCKTAILS = /\b(cocktails?|spritz|mojito|kir|martini|margarita|negroni|gin tonic|moscow|mule|punch|sangria|caipirinha|americano|daiquiri|mocktail)\b/;
const SANS = /\b(sans alcool|softs?|mocktail|jus|sirop|soda|coca|cola|limonade|eau|eaux|evian|vittel|badoit|perrier|orangina|schweppes|tonic|ice tea|the|thes|cafe|infusion|chocolat)\b/;
const ALCOOL = /\b(vins?|rouges?|blancs?|roses?|bieres?|pression|ipa|blonde|brune|ambree|lager|stout|cidre|champagne|cremant|prosecco|whisky|whiskey|rhum|vodka|gin|cognac|armagnac|calvados|pastis|ricard|porto|liqueur|digestifs?|spiritueux|spritz|mojito|kir|martini|cocktails?|negroni|sangria|punch|aperitifs?)\b/;
const DOSES = [[/\bmagnum\b/, 150], [/\bpinte\b/, 50], [/\bdemi\b/, 25], [/\bpot\b/, 46], [/\b(pichet|carafe)\b/, 50], [/\bbouteille\b/, 75], [/\b(verre|coupe)\b/, 12]];

export function doseCl(...textes) {
  for (const t of textes) { const m = simple(t).match(/(\d+(?:\.\d+)?) ?(cl|ml|l)\b/); if (m) return { cl: Number(m[1]) * { cl: 1, ml: .1, l: 100 }[m[2]], sur: true }; }
  for (const t of textes) for (const [r, cl] of DOSES) if (r.test(simple(t))) return { cl, sur: false };
  return null;
}
export const alcool = l => l.genre === 'vins' || Number(l.vin?.degre) > 1.2 || (!SANS.test(simple(l.nom)) && ALCOOL.test(simple(`${l.nom} ${l.rubrique} ${l.contenance || ''}`)));

// Prix d'achat connus : dernières factures (€/L, €/kg, €/pièce), puis articles de l'inventaire (bouteille → €/L grâce à la contenance)
export function sources(prix, produits) {
  const S = new Map();
  for (const x of prix) if (x.prix > 0) S.set(simple(x.p) + '|' + x.u, { nom: x.p, u: x.u, prix: x.prix, boisson: /boisson/i.test(x.c || ''), f: x.f, d: x.d });
  for (const p of produits) {
    if (!(p.prix > 0) || p.ex) continue;
    const boisson = p.cat === 'Cave' || p.cat === 'Boissons', d = doseCl(p.contenance, p.nom), nom = [p.nom, ...(p.cat === 'Cave' ? [p.domaine, p.appellation, p.millesime] : [])].filter((x, i, l) => x && !l.slice(0, i).some(y => simple(y).includes(simple(x)))).join(' ');
    let u = null, v = p.prix;
    if (p.unite === 'L') u = 'L'; else if (p.unite === 'kg') u = 'kg';
    else if (p.unite === 'bouteille') { u = 'L'; v = p.prix / ((d?.cl || 75) / 100); }
    else if (p.unite === 'pièce') { u = d?.sur ? 'L' : 'pièce'; if (d?.sur) v = p.prix / (d.cl / 100); }
    if (u && !S.has(simple(nom) + '|' + u)) S.set(simple(nom) + '|' + u, { nom, u, prix: Math.round(v * 1000) / 1000, boisson, couleur: p.couleur, cave: p.cat === 'Cave', fn: p.fournisseur });
  }
  return [...S.values()];
}
const commun = (a, b) => a.length ? a.filter(w => b.some(x => x === w || (x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x))))).length / a.length : 0;
// Le produit acheté qui correspond ; deux produits aussi proches l'un que l'autre : on ne choisit pas à ta place
export function trouver(l, S, unites) {
  const a = mots(l.nom), plus = mots([l.vin?.domaine, l.vin?.cuvee, l.vin?.appellation, l.vin?.millesime].filter(Boolean).join(' '));
  const L = S.filter(s => unites.includes(s.u)).map(s => { const b = mots(s.nom), n = commun(a, b); return { s, n, t: n + commun(plus, b) * .5 + commun(b, [...a, ...plus]) * .3 + (l.vin?.couleur && s.couleur && simple(l.vin.couleur).slice(0, 4) === simple(s.couleur).slice(0, 4) ? .2 : 0) + (unites[0] === s.u ? .02 : 0) }; })
    .filter(x => x.n >= .6).sort((x, y) => y.t - x.t);
  if (!L.length) return { s: null, doute: false };
  if (L[1] && L[0].t - L[1].t < .05 && L[1].s.u === L[0].s.u) return { s: null, doute: true };
  return { s: L[0].s, doute: false };
}

// l : ligne de la carte (carte_fiches_etat). Rend la fiche, avec ce qui reste à vérifier (aVoir : 'dose', 'recette', 'produit')
export function ficheBoisson(l, S, id, cles = {}) {
  const n = simple(`${l.article || ''} ${l.nom}`), aVoir = [], d = doseCl(l.contenance, l.article, l.nom), cl = [l.nom, l.contenance].filter(Boolean).join(' ');
  const ligne = (nom, qte, unite, s) => ({ nom: s?.nom || nom, qte, unite, prix: s?.prix ?? null });
  let ing = [];
  if (COCKTAILS.test(simple(`${n} ${/\bcocktails?\b/.test(simple(l.rubrique)) && !SANS.test(n) ? 'cocktail' : ''}`))) aVoir.push('recette');
  else if (l.genre !== 'vins' && CAFES.test(n)) {
    ing.push(ligne('Café en grains', /\bdouble\b/.test(n) ? 14 : 7, 'g', trouver({ nom: /\bdeca\b/.test(n) ? 'café décaféiné' : 'café' }, S, ['kg']).s));
    if (LAITS.test(n)) ing.push(ligne('Lait', /\bnoisette\b/.test(n) ? 2 : 12, 'cl', trouver({ nom: 'lait' }, S, ['L']).s));
    aVoir.push('dose');
  } else if (l.genre !== 'vins' && THES.test(n)) { ing.push(ligne(l.nom, 1, 'pièce', trouver(l, S, ['pièce']).s)); aVoir.push('dose'); }
  else {
    const dose = d || (l.genre === 'vins' ? { cl: 12, sur: false } : null), { s, doute } = trouver(l, S, dose ? ['L', 'pièce'] : ['pièce', 'L']);
    if (doute) aVoir.push('produit');
    if (s?.u === 'pièce' || (!dose && !s)) ing.push(ligne(l.nom, 1, 'pièce', s));
    else ing.push(ligne(l.nom, dose ? dose.cl : 25, 'cl', s));
    if (s?.u !== 'pièce' && !dose?.sur) aVoir.push('dose');
  }
  return { id, nom: String(l.article || (l.nb > 1 || l.contenance ? cl : l.nom)).slice(0, 80), accroche: l.description || '', portions: 1, objectif: 25, cat: l.genre === 'vins' ? 'vin' : 'bar', ...(aVoir.includes('recette') ? { cocktail: true } : {}), prixCarte: l.prix ?? null, tva: alcool(l) ? 20 : 10, mois: new Date().getMonth() + 1,
    rubrique: 'Boisson', ingredients: ing, etapes: [], allergenes: [...new Set([...(l.allergenes || []), ...(l.genre === 'vins' ? ['sulfites'] : [])].map(k => cles[k] || k))], auto: true, aVoir };
}
// Bar ou vin ? Ce qui est rangé dans la Cave, ou acheté au litre sans ressembler à une boisson de bar. Se corrige d'un geste dans l'appli.
const BAR = /\b(bieres?|pression|ipa|lager|stout|blonde|brune|ambree|cidre|whisky|whiskey|bourbon|rhum|vodka|gin|tequila|cognac|armagnac|calvados|pastis|ricard|porto|martini|campari|aperol|liqueur|creme de|chartreuse|genepi|get|jet|eaux?|evian|badoit|perrier|vittel|san pellegrino|jus|sirop|coca|cola|orangina|schweppes|limonade|soda|tonic|ice tea|the|thes|cafes?|infusion|chocolat|lait|red bull|kombucha|fut)\b/;
export const rayon = s => s.cave || s.couleur ? 'vin' : s.u !== 'L' || BAR.test(simple(s.nom)) ? 'bar' : 'vin';
// Première dose proposée au bar : bière 25 cl, alcool fort 4 cl, le reste 25 cl
export const doseBar = s => doseCl(s.nom)?.sur && s.u === 'L' && doseCl(s.nom).cl <= 50 ? doseCl(s.nom).cl : /\b(whisky|whiskey|bourbon|rhum|vodka|gin|tequila|cognac|armagnac|calvados|liqueur|chartreuse|genepi|porto|martini|campari|aperol)\b/.test(simple(s.nom)) ? 4 : /\b(pastis|ricard|sirop)\b/.test(simple(s.nom)) ? 2 : 25;
export const cle = s => simple(s);
