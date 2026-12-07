'use strict';

// --- Navigation par onglets -------------------------------------------------
const ECRANS = ['accueil', 'course', 'historique', 'reglages'];

function aller(nom) {
  if (!ECRANS.includes(nom)) return;
  for (const e of ECRANS) {
    document.getElementById('v-' + e).hidden = (e !== nom);
  }
  for (const b of document.querySelectorAll('.tabs button')) {
    const actif = b.dataset.go === nom;
    b.classList.toggle('on', actif);
    if (actif) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  // Place le focus sur le titre : un lecteur d'écran annonce le nouvel écran
  const titre = document.querySelector('#v-' + nom + ' h1');
  if (titre) { titre.tabIndex = -1; titre.focus({ preventScroll: true }); }
}

// Tous les éléments portant data-go="..." (onglets, boutons) changent d'écran
document.addEventListener('click', e => {
  const cible = e.target.closest('[data-go]');
  if (cible) aller(cible.dataset.go);
});

// --- Réglages : état du mode hors ligne, de la connexion, version -------------
function etat(id, texte, ok) {
  const el = document.getElementById(id);
  el.textContent = texte;
  el.classList.toggle('ok', ok);
}

function majReseau() {
  etat('st-reseau', navigator.onLine ? 'En ligne' : 'Hors ligne', navigator.onLine);
}
window.addEventListener('online', majReseau);
window.addEventListener('offline', majReseau);
majReseau();

// Affiche la version de la copie locale la plus récente (le numéro de cache de sw.js)
function afficherVersion() {
  if (!('caches' in window)) return;
  caches.keys().then(noms => {
    const versions = noms.filter(n => n.startsWith('anticarotte-v')).map(n => Number(n.replace('anticarotte-v', ''))).filter(Number.isFinite);
    document.getElementById('version').textContent = versions.length ? 'v' + Math.max(...versions) : 'non installée';
  }).catch(() => {});
}

if ('serviceWorker' in navigator) {
  // Le « service worker » (sw.js) garde une copie des fichiers de l'app sur l'iPhone.
  // Chemin relatif : l'app est servie depuis un sous-dossier (/AntiCarotte/).
  navigator.serviceWorker.register('sw.js').then(reg => {
    // Une app de l'écran d'accueil est souvent suspendue puis reprise sans rechargement :
    // on demande une vérification de mise à jour à chaque retour au premier plan.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update(); });
  }).catch(() => etat('st-hors-ligne', 'Indisponible', false));
  navigator.serviceWorker.ready.then(() => { etat('st-hors-ligne', 'Prêt', true); afficherVersion(); });
} else {
  etat('st-hors-ligne', 'Non pris en charge', false);
}
afficherVersion();
