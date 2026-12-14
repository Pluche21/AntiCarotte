'use strict';

// Nom de la copie locale. Le préfixe « anticarotte- » évite de toucher aux autres sites du même compte GitHub Pages.
// Changer le numéro (v2 -> v3) n'est utile que pour forcer un nettoyage complet ; les mises à jour courantes
// se font toutes seules (voir « fetch » plus bas).
const PREFIXE = 'anticarotte-';
const CACHE = PREFIXE + 'v1.4.0';

// Fichiers copiés sur l'iPhone pour fonctionner sans réseau
const FICHIERS = ['./', 'index.html', 'style.css', 'donnees.js', 'ticket.js', 'habituels.js', 'course.js', 'comparaison.js', 'app.js', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'img/avatar.jpg', 'img/carottes.jpg', 'img/illustration.jpg'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      // cache: 'reload' = fichiers frais depuis le serveur, pas depuis un cache intermédiaire
      .then(cache => cache.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    // Supprime les copies des anciennes versions (uniquement celles de cette app)
    caches.keys()
      .then(noms => Promise.all(noms.filter(n => n.startsWith(PREFIXE) && n !== CACHE).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// Pour chaque fichier demandé : on répond tout de suite avec la copie locale (rapide, marche hors ligne),
// et en arrière-plan on vérifie s'il y a une version plus récente sur le serveur pour la prochaine ouverture.
// Résultat : une nouvelle version mise en ligne arrive toute seule, sans rien à renuméroter.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const copie = await cache.match(req, { ignoreSearch: true });
      const maj = fetch(req, { cache: 'no-cache' }).then(rep => {
        if (rep && rep.ok) cache.put(req, rep.clone());
        return rep;
      });
      if (copie) {
        event.waitUntil(maj.catch(() => {})); // hors ligne : pas grave ; waitUntil laisse la mise à jour se terminer
        return copie;
      }
      // Pas de copie : réseau, et pour une page demandée hors ligne, repli sur l'accueil
      return maj.catch(() => (req.mode === 'navigate' ? cache.match('./') : Response.error()));
    })
  );
});
