// Mode d'emploi de la suite vendue : aucune fiche ne parle du Bistrot ni de la caisse maison. node tests/suite/aide.mjs (après vente/construire.py --essai)
import { readFileSync } from 'node:fs';
const { FICHES } = await import('../../dist-vente/caisse/aide/guide.js');
const src = readFileSync(new URL('../../dist-vente/caisse/aide/aide.js', import.meta.url), 'utf8');
const vendues = eval(src.match(/const VENDUES = (\[.*?\]);/)[1]), filtre = eval(src.match(/&& !(\/.*?\/i)\.test/)[1]);
const l = FICHES.filter(f => vendues.includes(f.appli) && !filtre.test(JSON.stringify(f)));
const mal = l.filter(f => /bistrot|petits potins|supabase|espace gérant|le-bistrot|fid[èe]les|écran cuisine|iPad de la caisse/i.test(JSON.stringify(f)));
if (mal.length) { console.error('ÉCHEC : ' + mal.map(f => f.id + ' ' + JSON.stringify(f).match(/.{30}(bistrot|petits potins|supabase|espace gérant|fid[èe]les|écran cuisine).{20}/i)?.[0]).join('\n')); process.exit(1); }
console.log(`OK  Mode d'emploi : ${l.length} fiches, rien du Bistrot · ` + vendues.map(v => `${v} ${l.filter(f => f.appli === v).length}`).join(', '));
