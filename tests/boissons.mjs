// Fiches de boissons automatiques : node tests/boissons.mjs
import assert from 'node:assert/strict';
import * as B from '../brigade/boissons.js';
const ok = (n, f) => { f(); console.log('OK  ' + n); }, pres = (a, b) => assert.ok(Math.abs(a - b) < .001, `${a} au lieu de ${b}`);
const S = B.sources([{ p: 'Morgon Foillard', u: 'L', prix: 16, c: 'Boissons & vins' }, { p: 'Café grains arabica', u: 'kg', prix: 18, c: 'Épicerie' }, { p: 'Lait entier', u: 'L', prix: 1, c: 'Crèmerie & œufs' }, { p: 'Coca-Cola 33 cl', u: 'pièce', prix: .6, c: 'Boissons & vins' }],
  [{ nom: 'Saint-Véran', cat: 'Cave', unite: 'bouteille', contenance: '75 cl', prix: 9, couleur: 'Blanc', domaine: 'Corsin' }, { nom: 'Bière blonde', cat: 'Boissons', unite: 'L', prix: 2.4 }, { nom: 'Chablis', cat: 'Cave', unite: 'bouteille', prix: 12, domaine: 'A' }, { nom: 'Chablis', cat: 'Cave', unite: 'bouteille', prix: 14, domaine: 'Z' }, { nom: 'Pastis', cat: 'Boissons', unite: 'bouteille', contenance: '100 cl', prix: 20 }]);
const f = l => B.ficheBoisson({ genre: 'boissons', rubrique: 'Bar', contenance: '', nb: 1, prix: 5, ...l }, S, 'abc123'), cout = x => x.ingredients.reduce((t, i) => t + i.prix * ({ cl: .01, g: .001 }[i.unite] || 1) * i.qte, 0);
ok('Verre de vin : 12 cl à 16 €/L = 1,92 €, TVA 20 %', () => { const x = f({ nom: 'Morgon', genre: 'vins', contenance: '12 cl', nb: 2, vin: { domaine: 'Foillard' } }); pres(cout(x), 1.92); assert.equal(x.tva, 20); assert.equal(x.nom, 'Morgon 12 cl'); assert.deepEqual(x.aVoir, []); assert.ok(x.allergenes.includes('sulfites')); });
ok('Bouteille : le prix d\'achat entier', () => pres(cout(f({ nom: 'Saint-Véran', genre: 'vins', contenance: '75 cl' })), 9));
ok('Dose non écrite : proposée et signalée', () => { const x = f({ nom: 'Demi blonde', rubrique: 'Bières' }); pres(cout(x), .6); assert.deepEqual(x.aVoir, ['dose']); assert.equal(x.tva, 20); });
ok('Soda à la pièce : TVA 10 %', () => { const x = f({ nom: 'Coca-Cola', contenance: '33 cl' }); pres(cout(x), .6); assert.equal(x.tva, 10); });
ok('Café et noisette : grains et lait', () => { pres(cout(f({ nom: 'Espresso' })), .126); pres(cout(f({ nom: 'Noisette' })), .146); });
ok('Cocktail : recette à écrire, rien d\'inventé', () => { const x = f({ nom: 'Spritz' }); assert.deepEqual(x.ingredients, []); assert.deepEqual(x.aVoir, ['recette']); });
ok('Deux vins possibles : on ne choisit pas', () => { const x = f({ nom: 'Chablis', genre: 'vins', contenance: '12 cl' }); assert.equal(x.ingredients[0].prix, null); assert.deepEqual(x.aVoir, ['produit']); });
ok('Pas dans la mercuriale : prix manquant, jamais zéro', () => assert.equal(f({ nom: 'Limonade artisanale', contenance: '25 cl' }).ingredients[0].prix, null));
ok('Bar ou vin, et première dose', () => { const R = n => { const x = S.find(s => s.nom.startsWith(n)); return [B.rayon(x), B.doseBar(x)]; }; assert.deepEqual(R('Morgon')[0], 'vin'); assert.deepEqual(R('Saint-Véran')[0], 'vin'); assert.deepEqual(R('Bière'), ['bar', 25]); assert.deepEqual(R('Pastis'), ['bar', 2]); assert.equal(R('Coca')[0], 'bar'); });
console.log('=== FICHES DE BOISSONS PASSÉES ===');
