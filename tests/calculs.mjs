// Contrôle des calculs des écrans (Brigade, caisse), comparés à des résultats faits à la main : node tests/calculs.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ok = (n, f) => { f(); console.log('OK  ' + n); };
const pres = (a, b, e = .005) => assert.ok(Math.abs(a - b) <= e, `${a} au lieu de ${b}`);

// Caisse : arrondi au centime, comparé à un calcul exact en nombres entiers
const src = fs.readFileSync(new URL('../js/outils.js', import.meta.url), 'utf8');
const arrondi = vm.runInNewContext(src.match(/export const arrondi = (.*);\n/)[1]);
ok('Caisse : 57 600 remises, aucune erreur d\'un centime', () => {
  for (let p = 5; p <= 6000; p += 5) for (const q of [1, 2, 3, 4, 5, 7]) for (const r of [0, 5, 10, 15, 20, 25, 30, 50])
    assert.equal(Math.round(arrondi(p / 100 * q * (1 - r / 100)) * 100), Number((BigInt(p * q * (100 - r)) + 50n) / 100n), `${p / 100} × ${q} − ${r} %`);
  assert.equal(arrondi(-1.005), -1.01);
});

// Brigade : on lit les vraies fonctions de la page
const html = fs.readFileSync(new URL('../brigade/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const bout = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j); };
const A = vm.createContext({});
vm.runInContext(`${bout(scripts[0], 'const num=', 'const eur=')}${bout(scripts[0], 'const base=', 'const pu=')}${bout(scripts[0], 'const cost=', 'const clone=')}${bout(scripts[0], '/* TVA d\'un plat', '\nconst EX=')};globalThis.X={stats,tvaF};`, A);
const ing = (...l) => l.map(([nom, qte, unite, prix]) => ({ nom, qte, unite, prix }));
ok('Brigade : coût d\'un plat, 10 % de TVA', () => {
  // 200 g à 18 €/kg = 3,60 ; 5 cl à 4 €/L = 0,20 ; 1 pièce à 0,30 : 4,10 €. Carte 16,50 TTC = 15 HT : 27,33 %
  const s = A.X.stats({ nom: 'Tartare', portions: 1, prixCarte: 16.5, objectif: 28, ingredients: ing(['Bœuf', 200, 'g', 18], ['Crème', 5, 'cl', 4], ['Œuf', 1, 'pièce', .3]) });
  pres(s.p, 4.1); pres(s.ratio, 27.333, .001); pres(s.pv, 4.1 / .32 * 1.1, .001);   // cuisine : 68 % de marge visée
});
ok('Brigade : marge visée 68 % en cuisine, 75 % au bar et au vin, ou celle de la fiche', () => {
  const pv = f => A.X.stats({ portions: 1, ingredients: ing(['A', 100, 'g', 32]), tva: 10, ...f });   // coût 3,20 €
  pres(pv({ cat: 'cuisine' }).pv, 11); pres(pv({ cat: 'cuisine', objectif: 28 }).obj, 32); pres(pv({ cat: 'vin', objectif: 25 }).obj, 25); pres(pv({ cat: 'bar' }).pv, 3.2 / .25 * 1.1); pres(pv({ cat: 'bar', margeVisee: 80 }).obj, 20); pres(pv({ cat: 'cuisine', objectif: 30 }).obj, 30);
  pres(pv({ cat: 'cuisine', prixCarte: 11 }).ratio, 32);   // au prix proposé, on est exactement à 68 %
});
ok('Brigade : un vin est calculé avec 20 % de TVA, un café avec 10 %', () => {
  const v = A.X.stats({ nom: 'Verre de rouge', portions: 1, prixCarte: 6, ingredients: ing(['Vin', 12, 'cl', 10]) });   // 1,20 € pour 5 € HT
  pres(v.ratio, 24, .001);
  for (const [nom, rubrique, t] of [['Pinte de bière', '', 20], ['Spritz', 'Boisson', 20], ['Spritz sans alcool', 'Boisson', 10], ['Thé blanc', 'Boisson', 10], ['Bœuf au vin rouge', 'Plat', 10], ['Café', 'Boisson', 10]]) assert.equal(A.X.tvaF({ nom, rubrique }), t, nom);
  assert.equal(A.X.tvaF({ nom: 'Terrine', tva: 5.5 }), 5.5);
});
ok('Brigade : prix d\'achat manquant, pas de faux ratio', () => {
  const s = A.X.stats({ nom: 'Plat', prixCarte: 15, portions: 1, ingredients: ing(['A', 100, 'g', 10], ['B', 100, 'g', null]) }); assert.equal(s.manque, 1); assert.equal(s.ratio, null);
});

const s2 = scripts[1], B = vm.createContext({});
vm.runInContext(`${bout(s2, 'const nB=', 'const slugB=')}${bout(s2, 'function score(', 'function guess(')}const iso=d=>d.toISOString().slice(0,10);
  let ventes={},vprods={},facsM=[],litsM=[],buys=[],fichesI=[],perso={jours:null};const prodIndex=()=>()=>null,toProd=()=>null;
  ${bout(s2, 'const RXB=', 'const BOIS=')}${bout(s2, 'function caMonth(', 'function stockSplit(')}${bout(s2, '/* avoirs reçus des fournisseurs', 'function prodsMonth(')}${bout(s2, 'function prodsMonth(', 'const PROMPT_MAP=')}
  ${bout(s2, 'const qBase=', '/* résumé pour le tableau')}${bout(s2, 'function couvDe(', 'function enregistrerResume(')}
  globalThis.X={mettre:o=>{ventes=o.ventes||{};vprods=o.vprods||{};facsM=o.facs||[];litsM=o.lits||[];buys=[];fichesI=o.fiches||[];perso={jours:o.pers||null}},caMonth,achats,ventesSplit,coutsFiches,pointSoir,couvDe};`, B);
const X = B.X, fiches = [{ nom: 'Burger', portions: 1, ingredients: ing(['Pain', 1, 'pièce', 1], ['Steak', 150, 'g', 20]) }, { nom: 'Salade', portions: 1, ingredients: ing(['Salade', 1, 'pièce', null]) }];   // Burger : 4 €
const jour = (d, a, b, c) => ({ ['j' + d]: { per: 'jour', d, ht55: a, ht10: b, ht20: c, couverts: 10 } });
ok('Point du soir : coût matière, personnel et prime cost', () => {
  X.mettre({ fiches, pers: { '2028-01-10': 300 }, ventes: jour('2028-01-10', 0, 800, 200), vprods: { a: { d: '2028-01-10', items: [] }, 'j2028-01-10': { d: '2028-01-10', items: [{ p: 'Burger', q: 40, ht: 640 }, { p: 'Formule midi · Burger', q: 10, ht: 160 }, { p: 'Salade', q: 20, ht: 200 }] } } });
  const x = X.pointSoir(['2028-01-10'], X.coutsFiches());
  assert.equal(x.ca, 1000); assert.equal(x.mat, 200); assert.equal(x.caFiche, 800); pres(x.cm, .25); assert.equal(x.matEst, 250); pres(x.prime, .55);   // (250 + 300) ÷ 1 000
  assert.equal(x.sans.length, 1); assert.equal(X.couvDe(x, '2028-01'), .8);
});
ok('Point du soir : détail par mois (caisse maison), ratio du mois appliqué au jour', () => {
  X.mettre({ fiches, ventes: { ...jour('2028-01-10', 0, 1000, 0), ...jour('2028-01-11', 0, 1000, 0) }, vprods: { 'm2028-01': { m: '2028-01', items: [{ p: 'Burger', q: 100, ht: 1600 }] } } });
  const x = X.pointSoir(['2028-01-11'], X.coutsFiches()); assert.equal(x.matEst, 250); assert.equal(X.couvDe(x, '2028-01'), .8);
});
ok('Marge du mois : avoirs déduits des achats', () => {
  X.mettre({ facs: [{ d: '2028-01-05', lignes: [{ p: 'Steak', t: 300 }, { p: 'Vin rouge', t: 200 }] }, { d: '2028-02-01', lignes: [{ p: 'x', t: 9 }] }], lits: [{ statut: 'avoir', maj: Date.parse('2028-01-20'), avoir: 50 }, { statut: 'relance', maj: Date.parse('2028-01-20'), avoir: 9 }] });
  const a = X.achats('2028-01'); assert.deepEqual([a.c, a.b, a.av, a.t, a.n], [300, 200, 50, 450, 1]);
});
ok('Marge du mois : cuisine et boissons séparées seulement avec le détail des ventes', () => {
  X.mettre({ ventes: jour('2028-01-10', 0, 800, 200) }); assert.equal(X.ventesSplit('2028-01', X.caMonth('2028-01')), null);
  X.mettre({ ventes: jour('2028-01-10', 0, 800, 200), vprods: { m: { m: '2028-01', items: [{ p: 'Burger', q: 1, ht: 700 }, { p: 'Café', q: 1, ht: 100 }, { p: 'Vin rouge', q: 1, ht: 200 }] } } });
  const s = X.ventesSplit('2028-01', X.caMonth('2028-01')); assert.deepEqual([s.c, s.b], [700, 300]);
});
console.log('=== CALCULS DES ÉCRANS PASSÉS ===');
