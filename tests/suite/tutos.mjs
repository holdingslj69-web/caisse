// Mini-tutos : chaque bouton montré existe vraiment dans son module, et les clés du formulaire d'Hygiène sont celles du plan sanitaire. node tests/suite/tutos.mjs (après vente/construire.py --essai)
import { readFileSync, readdirSync } from 'node:fs';
const R = new URL('../../dist-vente/', import.meta.url), { TUTOS } = await import(new URL('suite/tuto.js', R));
const DOSSIERS = { schedule: 'schedule/js', equipe: 'schedule/js', hygiene: 'caisse/hygiene', brigade: 'caisse/achats', documents: 'caisse/documents', carte: 'caisse/carte', macom: 'caisse/macom' };
const propre = t => t.replace(/<[^>]+>/g, ' ').replace(/\\'/g, "'").replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const EXEMPLES = new Set(['✓', '+ 11 %', 'Marge 69 %', 'Ouvrir']); let mal = 0, n = 0;
for (const [id, t] of Object.entries(TUTOS)) {
  const src = propre(readdirSync(new URL(DOSSIERS[id] + '/', R)).filter(f => /\.(js|html)$/.test(f)).map(f => readFileSync(new URL(`${DOSSIERS[id]}/${f}`, R), 'utf8')).join('\n'));
  if (t.ecrans.length > 4) { mal++; console.error(`ÉCHEC : ${id}, plus de quatre écrans`); }
  for (const [, , m] of t.ecrans) for (const x of m.matchAll(/class="t-b[^"]*">([^<]+)<|<span class="on">([^<]+)</g)) { const v = x[1] || x[2]; n++; if (!EXEMPLES.has(v) && !src.includes(propre(v))) { mal++; console.error(`ÉCHEC : ${id}, bouton absent du module « ${v} »`); } }
}
const cles = (f, re) => [...readFileSync(new URL(f, R), 'utf8').match(re)[1].matchAll(/(?:^\s*|[\[{,]\s*)'?([a-z]+)'?(?::|, ')/g)].map(x => x[1]).join();
const a = cles('caisse/hygiene/pms.js', /const FAIT = \{(.*?)\};/), b = [...readFileSync(new URL('suite/demarrage.js', R), 'utf8').match(/const FAIT = (\[.*?\]);/)[1].matchAll(/\['([a-z]+)'/g)].map(x => x[1]).join();
if (a.replace(/\s/g, '') !== b) { mal++; console.error(`ÉCHEC : activités d'Hygiène différentes\n${a}\n${b}`); }
if (mal) process.exit(1); console.log(`OK  Mini-tutos : ${Object.keys(TUTOS).length} modules, ${n} boutons vérifiés`);
