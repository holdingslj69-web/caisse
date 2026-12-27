// Cache de l'interface pour un chargement rapide ; les données passent toujours par le réseau.
const CACHE = 'caisse-v98';
const FICHIERS = ['./', 'index.html', 'caisse.html', 'cuisine.html', 'css/cuisine.css', 'js/cuisine.js', 'manifest-cuisine.webmanifest', 'css/commun.css', 'css/caisse.css', 'css/gestion.css', 'css/theme.css', 'css/commande.css', 'css/marge.css', 'css/salle.css', 'js/icones.js', 'js/paiement.js', 'js/config.js', 'js/fidele-lien.js', 'js/outils.js',
  'js/impression.js', 'js/zip.js', 'js/dossier-controle.js', 'js/caisse.js', 'js/gestion.js', 'js/plan-editeur.js', 'js/vendor/supabase.js', 'js/vendor/qrcode.js', 'manifest.webmanifest', 'manifest-caisse.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/icon-cuisine.svg', 'css/bistrot.css', 'css/applis.css', 'js/applis.js', 'legal.html', 'js/legal.js', 'css/legal.css', 'js/signalement.js', 'aide/', 'aide/index.html', 'aide/aide.js', 'aide/aide.css', 'aide/guide.js',
  'brigade/', 'brigade/index.html', 'brigade/runtime.js', 'brigade/connexion.js', 'brigade/boissons.js', 'brigade/brigade.css', 'brigade/bistrot-brigade.css', 'brigade/manifest.webmanifest', 'brigade/icons/icon.svg', 'brigade/icons/apple-touch-icon.png', 'brigade/icons/icon-192.png',
  'macom/', 'macom/index.html', 'macom/macom.js', 'macom/studio.js', 'macom/photo.js', 'macom/macom.css', 'macom/manifest.webmanifest', 'macom/icons/icon.svg', 'macom/icons/apple-touch-icon.png', 'macom/icons/icon-192.png',
  'carte/', 'carte/index.html', 'carte/carte.js', 'carte/carte.css', 'carte/commun.js', 'carte/voir.html', 'carte/voir.js', 'carte/voir.css', 'carte/polices.css', 'carte/manifest.webmanifest', 'carte/icons/icon.svg', 'carte/icons/apple-touch-icon.png', 'carte/icons/icon-192.png',
  'hygiene/', 'hygiene/index.html', 'hygiene/hygiene.js', 'hygiene/etiquettes.js', 'hygiene/suivis.js', 'hygiene/pms.js', 'hygiene/fichiers.js', 'hygiene/photos.js', 'hygiene/livraison.js', 'js/memo.js', 'hygiene/hygiene.css', 'hygiene/manifest.webmanifest', 'hygiene/icons/icon.svg', 'hygiene/icons/apple-touch-icon.png', 'hygiene/icons/icon-192.png',
  'tableau/', 'tableau/index.html', 'tableau/tableau.js', 'tableau/tableau.css', 'kiosque.html', 'js/kiosque.js', 'css/kiosque.css', 'hygiene/registre-pdf.js', 'js/vendor/jspdf.umd.min.js', 'js/vendor/jspdf.autotable.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copie = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copie)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
