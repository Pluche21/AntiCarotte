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
  for (const el of document.querySelectorAll('.msg')) el.textContent = ''; // pas de vieux message à l'ouverture d'un écran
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

// ============================================================================
// Étape 3 : données, sauvegarde, restauration, rappel de 7 jours
// (le stockage et le contrôle des données sont dans donnees.js)
// ============================================================================

let donnees = chargerDonnees();
let stockageProtege = null; // true / false / null = inconnu

// Date locale au format AAAA-MM-JJ, pour nommer le fichier de sauvegarde
function dateDuJour() {
  const d = new Date();
  const deux = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
}

// Affiche un message dans l'écran actuellement visible (Accueil ou Réglages)
function dire(texte) {
  for (const el of document.querySelectorAll('section:not([hidden]) .msg')) el.textContent = texte;
}

function pluriel(n, mot) { return n + ' ' + mot + (n > 1 ? 's' : ''); }
function habituels(n) { return n + (n > 1 ? ' produits habituels' : ' produit habituel'); }

function libelleSauvegarde(derniere) {
  if (!derniere) return 'Jamais';
  const j = joursDepuis(derniere, Date.now());
  return j === 0 ? 'Aujourd\'hui' : 'Il y a ' + pluriel(j, 'jour');
}

// Met à jour tout ce qui dépend des données : compteurs, bandeau de rappel, Réglages
function majAffichage() {
  const nbH = donnees.habituels.length, nbC = donnees.courses.length;
  const resume = habituels(nbH) + ' · ' + pluriel(nbC, 'course');
  document.getElementById('compteurs').textContent = (nbH === 0 && nbC === 0) ? 'Aucune donnée pour l\'instant. Les produits et les courses arrivent aux étapes 4 et 5.' : resume;
  document.getElementById('contenu').textContent = resume;

  const derniere = lireDerniereSauvegarde();
  document.getElementById('derniere').textContent = libelleSauvegarde(derniere);

  const rappel = document.getElementById('rappel');
  const besoin = rappelNecessaire(donnees, derniere, Date.now());
  rappel.hidden = !besoin;
  if (besoin) {
    document.getElementById('rappel-titre').textContent = derniere
      ? 'Dernière sauvegarde : il y a ' + pluriel(joursDepuis(derniere, Date.now()), 'jour') + '.'
      : 'Tes données n\'ont jamais été sauvegardées.';
  }

  const st = document.getElementById('st-stockage');
  st.textContent = stockageProtege === null ? 'Inconnu' : (stockageProtege ? 'Protégé' : 'Non protégé');
  st.classList.toggle('ok', stockageProtege === true);
}

// Demande à Safari de protéger nos données contre l'effacement automatique (pas garanti : d'où la sauvegarde)
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().then(ok => { stockageProtege = ok; majAffichage(); }, () => {});
}

// Plan B : téléchargement classique (le fichier arrive dans Fichiers > Téléchargements)
function telecharger(fichier) {
  const url = URL.createObjectURL(fichier);
  const a = document.createElement('a');
  a.href = url;
  a.download = fichier.name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  // Révocation différée : l'annuler tout de suite pourrait interrompre le téléchargement sur Safari
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  noterSauvegarde();
  majAffichage();
  dire('Fichier téléchargé : vérifie qu\'il est dans Fichiers > Téléchargements, puis déplace-le dans ton dossier iCloud.');
}

// ATTENTION : aucun « await » avant navigator.share. Safari n'autorise la feuille de partage
// que dans la foulée du tap ; un délai avant l'appel peut la faire refuser (NotAllowedError).
function sauvegarder() {
  const nom = 'anticarotte-' + dateDuJour() + '.json';
  const fichier = new File([JSON.stringify(donnees, null, 2)], nom, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
    navigator.share({ files: [fichier] }).then(
      () => {
        noterSauvegarde();
        majAffichage();
        dire('Feuille de partage fermée. Vérifie dans Fichiers > iCloud Drive > AntiCarotte que ' + nom + ' est bien là.');
      },
      e => {
        // AbortError = tu as fermé la feuille sans enregistrer : ce n'est pas une erreur
        if (e.name === 'AbortError') dire('Sauvegarde annulée.');
        else telecharger(fichier);
      }
    );
  } else {
    telecharger(fichier);
  }
}

// --- Restauration : lecture, contrôle, puis confirmation avant de remplacer ---
let restaurationEnAttente = null;

function fermerConfirmation() {
  restaurationEnAttente = null;
  document.getElementById('confirm-restauration').hidden = true;
}

async function lireFichier(fichier) {
  fermerConfirmation();
  try {
    if (fichier.size > 20000000) throw new Error('fichier trop gros pour une sauvegarde');
    const recu = valider(JSON.parse(await fichier.text()));
    if (!recu) throw new Error('ce fichier n\'a pas le bon format ou contient des valeurs invalides');
    restaurationEnAttente = recu;
    document.getElementById('confirm-texte').textContent =
      'Ce fichier contient ' + habituels(recu.habituels.length) + ' et ' + pluriel(recu.courses.length, 'course') +
      '. Il va remplacer tes données actuelles (' + habituels(donnees.habituels.length) + ', ' + pluriel(donnees.courses.length, 'course') + ').';
    document.getElementById('confirm-restauration').hidden = false;
    dire('');
    document.getElementById('confirm-non').focus({ preventScroll: false }); // le choix prudent par défaut
  } catch (e) {
    dire('Restauration impossible : ' + e.message + '. Tes données actuelles sont inchangées.');
  }
}

document.getElementById('confirm-oui').addEventListener('click', () => {
  if (!restaurationEnAttente) return;
  const recu = restaurationEnAttente;
  // On n'adopte les données qu'une fois l'enregistrement réussi (ancien contenu gardé en secours)
  copieDeSecours();
  if (!enregistrerDonnees(recu)) {
    fermerConfirmation();
    dire('Restauration impossible : enregistrement refusé par Safari. Tes données actuelles sont inchangées.');
    return;
  }
  donnees = recu;
  noterSauvegarde(); // les données sont identiques à un fichier sauvegardé
  fermerConfirmation();
  majAffichage();
  dire('Données restaurées : ' + habituels(donnees.habituels.length) + ', ' + pluriel(donnees.courses.length, 'course') + '.');
});
document.getElementById('confirm-non').addEventListener('click', () => { fermerConfirmation(); dire('Restauration annulée.'); });

document.getElementById('sauvegarder').addEventListener('click', sauvegarder);
document.getElementById('rappel-bouton').addEventListener('click', sauvegarder);
document.getElementById('restaurer').addEventListener('click', () => document.getElementById('fichier').click());
// Pas d'attribut accept sur le sélecteur : iOS peut griser des .json ; le contenu est contrôlé après lecture
document.getElementById('fichier').addEventListener('change', e => {
  if (e.target.files[0]) lireFichier(e.target.files[0]);
  e.target.value = ''; // permet de rechoisir le même fichier
});

// Bouton « deux taps » : le 1er demande confirmation, le 2e (dans les 4 s) exécute
function deuxTaps(id, libelle, action) {
  const bouton = document.getElementById(id);
  let attente = null;
  bouton.addEventListener('click', () => {
    if (attente === null) {
      bouton.textContent = 'Toucher encore pour confirmer';
      attente = setTimeout(() => { attente = null; bouton.textContent = libelle; }, 4000);
      return;
    }
    clearTimeout(attente);
    attente = null;
    bouton.textContent = libelle;
    action();
  });
}

deuxTaps('exemple', 'Charger un exemple fictif', () => {
  const ex = exempleFictif();
  copieDeSecours();
  if (!enregistrerDonnees(ex)) { dire('Enregistrement impossible : données inchangées.'); return; }
  donnees = ex;
  fermerConfirmation();
  majAffichage();
  dire('Exemple fictif chargé : ' + pluriel(ex.habituels.length, 'produit') + ' et ' + pluriel(ex.courses.length, 'course') + '.');
});

deuxTaps('effacer', 'Effacer toutes les données', () => {
  if (!effacerDonnees()) { dire('Effacement impossible : données inchangées.'); return; }
  donnees = donneesVides();
  fermerConfirmation();
  majAffichage();
  dire('Toutes les données ont été effacées.');
});

// Au retour au premier plan (app de l'écran d'accueil reprise sans rechargement), on recalcule le rappel
document.addEventListener('visibilitychange', () => { if (!document.hidden) majAffichage(); });

majAffichage();
