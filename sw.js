// Garde l'application dans le téléphone pour l'utiliser hors ligne.
//
// Mise à jour d'un seul bloc : le téléphone utilise toujours une version COMPLÈTE.
// - Quand sw.js change (nouveau numéro ci-dessous), le téléphone télécharge en arrière-plan
//   TOUS les fichiers de la nouvelle version. Si un seul échoue (signal faible),
//   rien ne change : l'ancienne version reste en usage et l'essai reprend à la prochaine ouverture.
// - Une fois tout arrivé, la nouvelle version remplace l'ancienne à la prochaine ouverture.
// - Les fichiers sont toujours servis à partir de la version installée : jamais de mélange.
//
// ⚠ À CHAQUE MISE EN LIGNE, AUGMENTER LE NUMÉRO (sinon les téléphones ne voient pas le changement)
//   ET METTRE LE MÊME DANS app.js (const VERSION), qui l'affiche en bas de l'accueil (« V 0.9 »).
//   Tout nouveau fichier doit aussi être ajouté à FICHIERS.
// Nom de cache distinct de la version stable (même adresse GitHub Pages possible).
const CACHE = 'vigie-v0.9';
const FICHIERS = [
  './', 'index.html', 'style.css', 'app.js', 'geo.js', 'manifest.webmanifest',
  'stockage.js', 'saisie.js', 'visite.js', 'fond.js', 'envoi.js', 'zip.js', 'listes.js',
  'icones/logo.png', 'icones/icone-192.png', 'icones/icone-512.png',
  'lib/leaflet.css', 'lib/leaflet.js', 'lib/proj4.js', 'lib/pdf-lib.min.js',
  'lib/pdf.min.mjs', 'lib/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // Nouvelle copie complète, en contournant le cache web (sinon GitHub peut redonner
    // un fichier vieux de 10 minutes). Tout ou rien : un échec annule l'installation.
    const cache = await caches.open(CACHE);
    try {
      await cache.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' })));
    } catch (err) {
      await caches.delete(CACHE);
      throw err;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // Seulement nos anciennes versions : la version stable partage le même espace de caches.
      .then((cles) => Promise.all(cles.filter((k) => k.startsWith('vigie-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Fonds de carte (fond.js) : tuiles gardées à part, d'une version à l'autre (nom hors « vigie- »).
// Une tuile déjà gardée (zone hors ligne ou déjà vue) est servie sans réseau; sinon, le réseau,
// et la tuile est gardée pour la prochaine fois.
const CACHE_TUILES = 'fonds-vigie';
const HOTES_TUILES = ['servicesmatriciels.mern.gouv.qc.ca', 'geoegl.msp.gouv.qc.ca'];

async function tuile(req) {
  const cache = await caches.open(CACHE_TUILES);
  const garde = await cache.match(req.url, { ignoreVary: true });
  if (garde) return garde;
  const r = await fetch(req);
  if (r.ok && r.type === 'cors') cache.put(req.url, r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (HOTES_TUILES.includes(url.hostname)) { e.respondWith(tuile(e.request)); return; }
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    // Fichier de l'application : toujours celui de la version installée.
    const garde = await caches.match(e.request, { cacheName: CACHE, ignoreSearch: true });
    if (garde) return garde;
    // Autre chose (ex. PDF d'essai sur le poste) : le réseau.
    return fetch(e.request);
  })());
});
