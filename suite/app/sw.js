// Service worker : la coquille de l'appli est disponible hors ligne ; les données passent toujours par le réseau d'abord.
const V = 'bistrot-suite-v2-2026-12-17';
const COQUILLE = ['./', 'index.html', 'config.js', 'css/suite.css', 'js/core.js', 'js/store.js', 'js/ia.js', 'js/m-accueil.js', 'js/m-caisse.js', 'js/m-planning.js', 'js/m-achats.js', 'js/m-cave-carte.js', 'js/m-hygiene-resa.js', 'js/m-clients.js', 'js/m-devis-compta.js', 'js/m-reglages.js', 'data/bistrot-copie.json', 'icone.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(COQUILLE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (/^\/(caisse|schedule|applis)\//.test(u.pathname)) return;   // les autres applis du site gardent leur propre fonctionnement   // Supabase, polices : jamais mis en cache ici
  e.respondWith(fetch(e.request).then(r => { const copie = r.clone(); caches.open(V).then(c => c.put(e.request, copie)); return r; }).catch(() => caches.match(e.request)));
});
