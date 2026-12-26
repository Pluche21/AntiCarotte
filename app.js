'use strict';

// --- Navigation par onglets -------------------------------------------------
const ECRANS = ['accueil', 'course', 'historique', 'detail', 'coller', 'reglages', 'import', 'habituels', 'fiche', 'ligne'];

let ecranPrecedent = null;
const estChampTexte = c => !!c && /^(INPUT|TEXTAREA)$/.test(c.tagName) && !/^(checkbox|radio|file|button)$/.test(c.type);
function aller(nom) {
  if (!ECRANS.includes(nom)) return;
  // v1.4.1 : champ quitté AVANT de masquer l'écran, sinon l'iPhone ne signale pas la fermeture du clavier
  if (estChampTexte(document.activeElement)) document.activeElement.blur();
  const feuille = nom === 'ligne'; // « Modifier la ligne » est une feuille posée sur l'écran Course
  const retourDeFeuille = nom === 'course' && ecranPrecedent === 'ligne'; // on garde la place dans la liste
  for (const e of ECRANS) {
    document.getElementById('v-' + e).hidden = (e !== nom) && !(feuille && e === 'course');
  }
  document.body.classList.toggle('feuille-ouverte', feuille);
  ecranPrecedent = nom;
  for (const b of document.querySelectorAll('.tabs button')) {
    const actif = b.dataset.go === nom || (['import', 'habituels', 'fiche'].includes(nom) && b.dataset.go === 'reglages') || (nom === 'ligne' && b.dataset.go === 'course') || (['detail', 'coller'].includes(nom) && b.dataset.go === 'historique');
    b.classList.toggle('on', actif);
    if (actif) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (!feuille && !retourDeFeuille) window.scrollTo(0, 0);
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

// Affiche la version de la copie locale la plus récente (le nom du cache de sw.js : « anticarotte-v1.1.1 »).
// Les anciens caches numériques (« anticarotte-v12 ») sont affichés tels quels « v12 » s'ils sont seuls.
function afficherVersion() {
  if (!('caches' in window)) return;
  caches.keys().then(noms => {
    const versions = noms.filter(n => n.startsWith('anticarotte-v')).map(n => n.slice('anticarotte-v'.length)).filter(v => /^\d+(\.\d+)*$/.test(v));
    const cle = v => v.split('.').map(Number);
    const plusGrand = (a, b) => { const x = cle(a), y = cle(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
    versions.sort(plusGrand);
    document.getElementById('version').textContent = versions.length ? 'v' + versions[versions.length - 1] : 'non installée';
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
  const resume = habituels(nbH) + ', ' + pluriel(nbC, 'course');
  const enCours = donnees.course_en_cours;
  document.getElementById('compteurs').textContent = (nbH === 0 && nbC === 0 && !enCours) ? 'Aucune donnée pour l\'instant. Importe un ticket depuis Réglages pour remplir tes produits habituels.' : resume + (enCours ? ', course en cours (' + pluriel(nbArticles(enCours.panier), 'article') + ')' : '');
  document.getElementById('accueil-course').textContent = enCours ? 'Reprendre la course en cours' : '＋\u00a0Nouvelle course';
  document.getElementById('contenu').textContent = resume;

  const derniere = lireDerniereSauvegarde();
  document.getElementById('derniere').textContent = libelleSauvegarde(derniere);

  const rappel = document.getElementById('rappel');
  const besoin = rappelNecessaire(donnees, derniere, Date.now());
  rappel.hidden = !besoin;
  if (besoin) {
    document.getElementById('rappel-titre').textContent = derniere
      ? 'Dernière sauvegarde : il y a ' + pluriel(joursDepuis(derniere, Date.now()), 'jour')
      : 'Données jamais sauvegardées';
  }

  const st = document.getElementById('st-stockage');
  st.textContent = stockageProtege === null ? 'Inconnu' : (stockageProtege ? 'Protégé' : 'Non protégé');
  st.classList.toggle('ok', stockageProtege === true);
  st.classList.toggle('or', stockageProtege === false);
  rendreCourse(); // l'écran Course dépend des données (restauration, import, etc.)
  rendreHistorique();
  rendreAccueilChiffres();
  if (!document.getElementById('v-detail').hidden) rendreDetail();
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
    const ligne = (nom, valeur) => { const l = el('div', 'confirm-ligne'); l.append(el('span', '', nom), el('b', '', valeur)); return l; };
    document.getElementById('confirm-texte').replaceChildren(
      ligne('Actuellement', habituels(donnees.habituels.length) + ', ' + pluriel(donnees.courses.length, 'course')),
      ligne('Ce fichier', habituels(recu.habituels.length) + ', ' + pluriel(recu.courses.length, 'course')),
      el('p', 'sub', 'Rien n\'est encore remplacé. Tes données actuelles seront gardées en copie de secours.'));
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
  finCourse = null;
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

// Bouton « deux taps » : le 1er arme le bouton (orange + rappel de ce qui va se passer), le 2e (dans les 4 s) exécute.
// confirmation : texte affiché pendant l'attente, ou fonction qui le calcule au moment du tap (ex. nombre d'articles).
function armer(bouton, texte) { bouton.textContent = texte; bouton.classList.add('arme'); }
function desarmer(bouton, libelle) { bouton.textContent = libelle; bouton.classList.remove('arme'); }
function deuxTaps(id, libelle, action, confirmation) {
  const bouton = document.getElementById(id);
  let attente = null;
  // Le contenu de l'écran a changé (ex. quantité) : on désarme, le texte de confirmation serait périmé
  bouton.addEventListener('desarmer', () => { if (attente !== null) { clearTimeout(attente); attente = null; desarmer(bouton, libelle); } });
  bouton.addEventListener('click', () => {
    if (attente === null) {
      const t = typeof confirmation === 'function' ? confirmation() : confirmation;
      armer(bouton, t || 'Toucher encore pour confirmer');
      attente = setTimeout(() => { attente = null; desarmer(bouton, libelle); }, 4000);
      return;
    }
    clearTimeout(attente);
    attente = null;
    desarmer(bouton, libelle);
    action();
  });
}

deuxTaps('effacer', 'Effacer toutes les données', () => {
  if (!effacerDonnees()) { dire('Effacement impossible : données inchangées.'); return; }
  donnees = donneesVides();
  finCourse = null;
  fermerConfirmation();
  majAffichage();
  dire('Toutes les données ont été effacées.');
}, 'Confirmer : tout effacer (une copie de secours est gardée)');

// ============================================================================
// Étape 4 : import d'un ticket (l'analyse du texte est dans ticket.js)
// ============================================================================

let analyse = null;      // résultat de analyserTicket() pour le texte collé
let lignesImport = [];   // lignes de l'aperçu (avec leur case cochée ou non)
let confirmeEcart = false; // vrai après un premier tap quand le total ne tombe pas juste

const eur = c => (c / 100).toFixed(2).replace('.', ',') + '\u00a0€';

// Crée un élément avec du texte (textContent : jamais de HTML venant du ticket)
function el(tag, classe, texte) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texte !== undefined) e.textContent = texte;
  return e;
}

// Date saisie, ou null si elle est invalide ou dans le futur (recalculée à chaque appel : valable après minuit)
function dateImport() {
  const v = document.getElementById('imp-date').value;
  return dateValide(v) && v <= dateDuJour() ? v : null;
}

const LIBELLES_ETAT = {
  nouveau: 'Nouveau',
  identique: 'Déjà connu, prix identique',
  rafraichir: 'Déjà connu, prix identique (date du prix mise à jour)',
  change: 'Déjà connu, prix modifié',
  ancien: 'Ticket plus ancien que le prix connu : ignoré'
};

function rendreApercu() {
  const date = dateImport();
  const liste = document.getElementById('imp-liste');
  liste.replaceChildren();
  // Les cases sont recalculées si la date change (un ticket plus ancien ne doit pas écraser un prix plus récent)
  lignesImport = comparer(analyse.produits, donnees.habituels, date || '9999-12-31');
  if (lignesImport.length === 0) liste.append(el('div', 'vide', 'Aucun produit trouvé dans ce texte.'));
  lignesImport.forEach((l, i) => {
    const ligne = el('label', 'ligne-imp');
    const case_ = document.createElement('input');
    case_.type = 'checkbox';
    case_.checked = l.coche;
    case_.disabled = !l.cochable;
    case_.addEventListener('change', () => { l.coche = case_.checked; majBoutonAjout(); });
    const n = el('div', 'n');
    const connu = l.hId ? donnees.habituels.find(h => h.id === l.hId) : null;
    n.append(el('div', 't', connu ? connu.nom : nomLisible(l.libelle)));
    if (!connu || connu.nom !== l.libelle) n.append(el('div', 'sub', 'Sur le ticket : ' + l.libelle));
    let detail = LIBELLES_ETAT[l.etat === 'identique' && l.rafraichir ? 'rafraichir' : l.etat];
    if (l.etat === 'change' || l.etat === 'ancien') detail += ' (avant : ' + eur(l.ancienPrix) + ')';
    if (l.plusieursPrix) detail += ' · plusieurs prix sur ce ticket, le plus fréquent est retenu';
    n.append(el('div', 'sub', detail));
    ligne.append(case_, n, el('div', 'p', eur(l.prix) + (l.kg ? '/kg' : '')));
    liste.append(ligne);
  });
  majBoutonAjout();
}

function majBoutonAjout() {
  const n = lignesImport.filter(l => l.coche && l.cochable).length;
  const b = document.getElementById('imp-ajouter');
  b.disabled = n === 0 || dateImport() === null;
  const faux = analyse && analyse.ecart !== 0;
  b.textContent = n === 0 ? 'Rien à ajouter' : (confirmeEcart ? 'Toucher encore pour ajouter malgré l\'écart' : (faux ? 'Ajouter ' + n + ' ligne(s) malgré l\'écart' : 'Valider ' + n + (n > 1 ? ' lignes' : ' ligne')));
  b.style.opacity = b.disabled ? '.5' : '';
}

function analyserImport() {
  const date = dateImport();
  if (!date) { dire('Choisis une date de ticket valide (pas dans le futur).'); return; }
  const texte = document.getElementById('imp-texte').value;
  if (!texte.trim()) { dire('Colle d\'abord le texte du ticket.'); return; }
  analyse = analyserTicket(texte);
  confirmeEcart = false;
  dire('');

  const controle = document.getElementById('imp-controle');
  controle.replaceChildren();
  const r1 = el('div', 'row'), n1 = el('div', 'n');
  n1.append(el('div', 't', 'Contrôle du total'));
  if (analyse.total === null) {
    n1.append(el('div', 'sub', analyse.avertissements.join(' ') || 'Total introuvable.'));
    r1.append(n1, el('span', 'ko-txt', 'Impossible'));
  } else if (analyse.ecart === 0) {
    n1.append(el('div', 'sub', 'Articles et remises = ' + eur(analyse.total) + ' (MONTANT DU).'));
    r1.append(n1, el('span', 'ok-txt', 'OK'));
  } else {
    n1.append(el('div', 'sub', 'Articles et remises = ' + eur(analyse.somme) + ' mais MONTANT DU = ' + eur(analyse.total) + ' (écart ' + eur(analyse.ecart) + '). Une ligne a sans doute été mal lue : vérifie avant d\'ajouter.'));
    r1.append(n1, el('span', 'ko-txt', 'Écart'));
  }
  controle.append(r1);
  const r2 = el('div', 'row'), n2 = el('div', 'n');
  const nbDC = analyse.lignes.filter(l => l.dc).length, nbAnn = analyse.lignes.filter(l => l.annule && l.prix > 0).length;
  n2.append(el('div', 't', 'Lecture'));
  n2.append(el('div', 'sub', analyse.lignes.length + ' lignes, ' + analyse.remises.length + ' remises, ' + nbAnn + ' annulation(s), ' + nbDC + ' ligne(s) DC- exclue(s) des habituels.' + (analyse.total !== null && analyse.avertissements.length ? ' ' + analyse.avertissements.join(' ') : '')));
  r2.append(n2);
  controle.append(r2);

  const ign = document.getElementById('imp-ignorees');
  ign.hidden = analyse.ignorees.length === 0;
  document.getElementById('imp-ignorees-texte').textContent = analyse.ignorees.join('\n');
  document.getElementById('imp-ignorees-texte').style.whiteSpace = 'pre-line';

  document.getElementById('imp-resultat').hidden = false;
  rendreApercu();
  document.getElementById('imp-resultat').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ajouterImport() {
  const date = dateImport();
  if (!date) { dire('La date du ticket est invalide ou dans le futur.'); return; }
  if (!analyse) return;
  // Total qui ne tombe pas juste : un deuxième tap est nécessaire (une ligne a peut-être été mal lue)
  if (analyse.ecart !== 0 && !confirmeEcart) { confirmeEcart = true; majBoutonAjout(); return; }
  const modifiees = appliquer(donnees.habituels, lignesImport, date);
  // Le contrôle strict de donnees.js revérifie tout avant d'enregistrer
  const propre = valider({ ...donnees, habituels: modifiees });
  if (!propre) { dire('Ajout impossible : les données obtenues ne sont pas valides. Tes données actuelles sont inchangées.'); return; }
  const nbNouveaux = lignesImport.filter(l => l.coche && l.etat === 'nouveau').length;
  const nbPrix = lignesImport.filter(l => l.coche && l.etat === 'change').length;
  const nbDates = lignesImport.filter(l => l.coche && l.etat === 'identique').length;
  if (!copieDeSecours()) { dire('Ajout impossible : la copie de secours n\'a pas pu être faite. Tes données actuelles sont inchangées.'); return; }
  if (!enregistrerDonnees(propre)) { dire('Ajout impossible : enregistrement refusé par Safari. Tes données actuelles sont inchangées.'); return; }
  donnees = propre;
  majAffichage();
  document.getElementById('imp-resultat').hidden = true;
  document.getElementById('imp-texte').value = '';
  analyse = null;
  lignesImport = [];
  confirmeEcart = false;
  dire(nbNouveaux + ' produit(s) ajouté(s), ' + nbPrix + ' prix mis à jour, ' + nbDates + ' date(s) rafraîchie(s). Pense à sauvegarder dans Réglages.');
}

document.getElementById('imp-date').value = dateDuJour();
document.getElementById('imp-analyser').addEventListener('click', analyserImport);
document.getElementById('imp-ajouter').addEventListener('click', ajouterImport);
document.getElementById('imp-date').addEventListener('change', () => { confirmeEcart = false; if (analyse) rendreApercu(); });

// ============================================================================
// Étape 5 : produits habituels (la logique est dans habituels.js)
// ============================================================================

let ficheId = null; // identifiant du produit ouvert dans la fiche

function rendreHabituels() {
  const trouves = filtrer(donnees.habituels, document.getElementById('hab-recherche').value);
  const conteneur = document.getElementById('hab-liste');
  conteneur.replaceChildren();
  if (donnees.habituels.length === 0) { conteneur.append(el('div', 'vide', 'Aucun produit pour l\'instant. Importe un ticket depuis Réglages.')); return; }
  if (trouves.length === 0) { conteneur.append(el('div', 'vide', 'Aucun produit ne correspond.')); return; }
  conteneur.append(el('div', 'sub', habituels(trouves.length) + (trouves.length < donnees.habituels.length ? ' sur ' + donnees.habituels.length : '')));
  for (const g of grouperParRayon(trouves)) {
    conteneur.append(el('h2', '', g.rayon === '' ? 'Sans rayon' : g.rayon));
    const carte = el('div', 'card');
    for (const h of g.items) {
      const ligne = el('button', 'ligne-h');
      ligne.type = 'button';
      const n = el('div', 'n');
      n.append(el('div', 't', h.nom));
      if (h.unite === 'kg') n.append(el('div', 'sub', 'Au kilo'));
      ligne.append(pastilleRayon(h.rayon), n, el('div', 'p', eur(h.prix_rayon) + (h.unite === 'kg' ? '/kg' : '')), el('span', 'fl', '›'));
      ligne.addEventListener('click', () => ouvrirFiche(h.id));
      carte.append(ligne);
    }
    conteneur.append(carte);
  }
}

function ouvrirFiche(id) {
  const h = donnees.habituels.find(x => x.id === id);
  if (!h) return;
  desarmerSuppression();
  ficheId = id;
  document.getElementById('fiche-nom').value = h.nom;
  document.getElementById('fiche-rayon').value = h.rayon;
  document.getElementById('fiche-unite').value = h.unite;
  document.getElementById('fiche-prix').value = centimesEnTexte(h.prix_rayon);
  document.getElementById('fiche-prix-info').textContent = h.prix_date ? 'Prix daté du ' + h.prix_date + '. Si tu le modifies, il sera daté d\'aujourd\'hui.' : 'Prix jamais daté. Si tu le modifies, il sera daté d\'aujourd\'hui.';
  rendreLibellesFiche(h);
  document.getElementById('fiche-rayons').replaceChildren(...rayonsConnus(donnees.habituels).map(r => { const o = document.createElement('option'); o.value = r; return o; }));
  aller('fiche');
}

// Libellés de ticket appris pour ce produit, chacun avec un bouton « Retirer » (corrige un mauvais rapprochement)
function rendreLibellesFiche(h) {
  const zone = document.getElementById('fiche-libelles');
  zone.replaceChildren();
  if (!h.libelles_ticket.length) { zone.append(el('div', 'sub', 'Aucun (reconnu par son nom)')); return; }
  for (const lib of h.libelles_ticket) {
    const ligne = el('div', 'lib-ligne');
    const b = el('button', 'btn', 'Retirer');
    b.type = 'button';
    b.setAttribute('aria-label', 'Retirer le libellé ' + lib);
    b.addEventListener('click', () => retirerLibelle(h.id, lib));
    ligne.append(el('span', '', lib), b);
    zone.append(ligne);
  }
}

function retirerLibelle(id, libelle) {
  const copie = JSON.parse(JSON.stringify(donnees));
  const h = copie.habituels.find(x => x.id === id);
  if (!h) return;
  h.libelles_ticket = h.libelles_ticket.filter(l => l !== libelle);
  const propre = valider(copie);
  if (!propre) { dire('Impossible de retirer ce libellé : données invalides. Rien n\'a changé.'); return; }
  if (!copieDeSecours() || !enregistrerDonnees(propre)) { dire('Enregistrement refusé par Safari. Rien n\'a changé.'); return; }
  donnees = propre;
  majAffichage();
  rendreLibellesFiche(donnees.habituels.find(x => x.id === id));
  dire('Libellé « ' + libelle + ' » retiré. Pense à sauvegarder dans Réglages.');
}

function retourListe() { desarmerSuppression(); ficheId = null; rendreHabituels(); aller('habituels'); }

document.getElementById('hab-recherche').addEventListener('input', rendreHabituels);
document.addEventListener('click', e => { if (e.target.closest('[data-go="habituels"]')) rendreHabituels(); });
document.getElementById('fiche-annuler').addEventListener('click', retourListe);

document.getElementById('fiche-enregistrer').addEventListener('click', () => {
  if (ficheId === null) return;
  const res = modifierHabituel(donnees.habituels, ficheId, {
    nom: document.getElementById('fiche-nom').value,
    rayon: document.getElementById('fiche-rayon').value,
    unite: document.getElementById('fiche-unite').value,
    prix: document.getElementById('fiche-prix').value
  }, dateDuJour());
  if (!res.ok) { dire(res.erreur); return; }
  // Contrôle strict avant d'écrire, puis copie de secours (même principe qu'à l'import)
  const propre = valider({ ...donnees, habituels: res.habituels });
  if (!propre) { dire('Enregistrement impossible : données invalides. Rien n\'a changé.'); return; }
  if (!copieDeSecours() || !enregistrerDonnees(propre)) { dire('Enregistrement refusé par Safari. Rien n\'a changé.'); return; }
  const nom = propre.habituels.find(x => x.id === ficheId).nom;
  donnees = propre;
  majAffichage();
  retourListe();
  dire('« ' + nom + ' » enregistré. Pense à sauvegarder dans Réglages.');
});

// Suppression « deux taps » propre à la fiche : le 1er tap arme la suppression POUR CE PRODUIT (4 s).
// (deuxTaps() ne convient pas : un tap armé sur une fiche pourrait valoir pour la fiche suivante.)
let suppressionArmee = null, minuteurSuppression = null;
function desarmerSuppression() {
  clearTimeout(minuteurSuppression);
  suppressionArmee = null;
  desarmer(document.getElementById('fiche-supprimer'), 'Supprimer ce produit');
}
document.getElementById('fiche-supprimer').addEventListener('click', () => {
  if (ficheId === null) return;
  if (suppressionArmee !== ficheId) {
    desarmerSuppression();
    suppressionArmee = ficheId;
    armer(document.getElementById('fiche-supprimer'), 'Confirmer : supprimer « ' + document.getElementById('fiche-nom').value + ' »');
    minuteurSuppression = setTimeout(desarmerSuppression, 4000);
    return;
  }
  desarmerSuppression();
  const res = supprimerHabituel(donnees.habituels, donnees.courses, ficheId, donnees.course_en_cours);
  if (!res.ok) { dire(res.erreur); return; }
  const propre = valider({ ...donnees, habituels: res.habituels });
  if (!propre) { dire('Suppression impossible : données invalides. Rien n\'a changé.'); return; }
  if (!copieDeSecours() || !enregistrerDonnees(propre)) { dire('Suppression refusée par Safari. Rien n\'a changé.'); return; }
  donnees = propre;
  majAffichage();
  retourListe();
  dire('Produit supprimé. Pense à sauvegarder dans Réglages.');
});


// ============================================================================
// Étape 6 : saisie d'une course (la logique est dans course.js)
// ============================================================================

let ligneIndex = null;      // index de la ligne ouverte dans la feuille, ou null
let nouveauProduit = null;  // saisie d'un produit inconnu en attente de son prix, ou null
let ligneArmee = null;      // ligne dont la suppression a été armée (1er tap)
let minuteurLigne = null;

// « 2026-12-09 » -> « 9 décembre »
function dateLongue(s) {
  const [a, m, j] = s.split('-').map(Number);
  return new Date(a, m - 1, j).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}
const texteQte = q => String(q).replace('.', ',');

// Écrit les nouvelles données (contrôle strict avant). Pas de copie de secours ici : elle est réservée aux
// remplacements massifs (restauration, import) et serait écrasée à chaque article ajouté.
function enregistrerCourse(nouvelles) {
  cacherToast();
  const propre = valider(nouvelles);
  if (!propre) { dire('Enregistrement impossible : données invalides. Rien n\'a changé.'); return false; }
  if (!enregistrerDonnees(propre)) { dire('Enregistrement refusé par Safari. Rien n\'a changé.'); return false; }
  donnees = propre;
  majAffichage();
  return true;
}

function rendreCourse() {
  const c = donnees.course_en_cours;
  const panier = c ? c.panier : [];
  document.getElementById('crs-date').textContent = c ? 'Course du ' + dateLongue(c.date) : 'Nouvelle course';
  document.getElementById('crs-total').textContent = eur(totalCourse(panier));
  const aPeser = panier.filter(poidsInconnu).length;
  document.getElementById('crs-total-lib').textContent = 'Total attendu' + (aPeser ? ' + ' + aPeser + ' à peser' : '');
  rendreSuggestionsCourse();
  rendreEnvies();
  document.getElementById('crs-nb').textContent = texteQte(nbArticles(panier));
  document.getElementById('crs-terminer').hidden = panier.length === 0;
  document.getElementById('crs-terminer').dispatchEvent(new Event('desarmer'));
  document.getElementById('crs-abandonner').hidden = panier.length === 0;
  const zone = document.getElementById('crs-liste');
  zone.replaceChildren();
  if (panier.length > 0) finCourse = null;
  if (panier.length === 0 && finCourse) {
    const fin = el('div', 'fin-course');
    fin.append(el('h2', '', 'Course rangée ✓'), el('p', 'sub', pluriel(finCourse.nb, 'article') + ' · ' + eur(finCourse.total)));
    const comparer = el('button', 'big', 'Comparer au ticket');
    comparer.type = 'button';
    comparer.addEventListener('click', () => { courseOuverte = finCourse.index; finCourse = null; demarrerCollage(); });
    const plusTard = el('button', 'btn', 'Plus tard');
    plusTard.type = 'button';
    plusTard.addEventListener('click', () => { finCourse = null; rendreCourse(); });
    fin.append(comparer, plusTard);
    zone.append(fin);
    majSuggestions();
    return;
  }
  if (panier.length === 0) {
    zone.append(el('div', 'vide', donnees.habituels.length === 0
      ? 'Aucun produit habituel pour l\'instant. Tu peux quand même taper un produit avec son prix : il sera créé.'
      : 'Aucun article. Tape un produit en bas, par exemple « Pâtes 1,98 ».'));
    majSuggestions();
    return;
  }
  const carte = el('div', 'card');
  panier.forEach((l, i) => {
    const h = donnees.habituels.find(x => x.id === l.habituel_id);
    const nom = h ? h.nom : '?';
    const kg = uniteLigne(l, h) === 'kg';
    const ligne = el('div', 'ligne-c' + (i === ligneMiseEnValeur ? ' nouvelle' : ''));
    const interieur = el('div', 'ligne-in');
    const corps = el('button', 'corps');
    corps.type = 'button';
    corps.setAttribute('aria-label', 'Modifier ' + nom);
    corps.append(el('div', 't', nom));
    corps.append(el('div', 'sub', eur(l.prix_rayon) + (kg ? '/kg' : '') + (h && h.rayon ? ' · ' + h.rayon : '')));
    if (l.promo) corps.append(el('span', 'tag', etiquettePromo(l.promo) + ' · -' + eur(remiseLigne(l))));
    if (l.dlc_courte) corps.append(el('span', 'tag dlc', 'DLC courte'));
    corps.addEventListener('click', () => ouvrirLigne(i));
    const droite = el('div', 'droite');
    droite.append(el('div', 'mnt', poidsInconnu(l) ? 'à peser' : eur(totalLigne(l))));
    if (kg) {
      // Au kilo : pas de − / + (le poids se tape dans la feuille), on affiche le poids
      const p = el('button', 'poids', l.qte ? textePoids(l.qte) : 'Poids ?');
      p.type = 'button';
      p.setAttribute('aria-label', (l.qte ? 'Poids ' + textePoids(l.qte) : 'Poids non noté') + ', modifier ' + nom);
      p.addEventListener('click', () => ouvrirLigne(i));
      droite.append(p);
    }
    const pas = el('div', 'step');
    const moins = el('button', '', '−'), plus = el('button', '', '+');
    moins.type = plus.type = 'button';
    moins.setAttribute('aria-label', 'Diminuer la quantité de ' + nom);
    plus.setAttribute('aria-label', 'Augmenter la quantité de ' + nom);
    moins.addEventListener('click', () => bougerQte(i, -1));
    plus.addEventListener('click', () => bougerQte(i, 1));
    pas.append(moins, el('span', '', texteQte(l.qte)), plus);
    if (!kg) droite.append(pas);
    interieur.append(pastilleRayon(h && h.rayon), corps, droite);
    const sup = el('button', 'glisse-sup', 'Supprimer');
    sup.type = 'button';
    sup.tabIndex = -1; // au clavier / VoiceOver : on passe par la feuille « Modifier la ligne » (bouton Supprimer)
    sup.setAttribute('aria-hidden', 'true');
    sup.addEventListener('click', () => supprimerParGlissement(i, nom));
    ligne.append(sup, interieur);
    brancherGlisser(ligne, interieur);
    carte.append(ligne);
  });
  zone.append(carte);
  majSuggestions();
  if (ligneMiseEnValeur >= 0) {
    const nouvelle = zone.querySelector('.ligne-c.nouvelle');
    ligneMiseEnValeur = -1;
    if (nouvelle && !document.getElementById('v-course').hidden) nouvelle.scrollIntoView({ block: 'nearest' });
  }
}

// Glisser une ligne vers la gauche : un bouton rouge « Supprimer » apparaît (96 px). Un tap dessus supprime, avec « Annuler » dans le bandeau.
// Les gestes verticaux (défilement) ne sont pas touchés : touch-action: pan-y dans le CSS.
let ligneGlissee = null; // la ligne actuellement ouverte
function fermerGlissee() { if (ligneGlissee) { ligneGlissee.style.transform = ''; ligneGlissee.parentNode.classList.remove('ouverte'); ligneGlissee = null; } }
function brancherGlisser(ligne, interieur) {
  const LARGEUR = 96;
  let x0 = null, y0 = 0, base = 0, dx = 0, glisse = false;
  interieur.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; glisse = false;
    base = ligneGlissee === interieur ? -LARGEUR : 0;
  });
  interieur.addEventListener('pointermove', e => {
    if (x0 !== null && e.pointerType === 'mouse' && !e.buttons) x0 = null; // bouton relâché hors de la ligne
    if (x0 === null) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!glisse) {
      if (Math.abs(mx) < 10 || Math.abs(mx) < Math.abs(my)) return; // pas encore un geste horizontal
      glisse = true;
      if (ligneGlissee && ligneGlissee !== interieur) fermerGlissee();
      try { interieur.setPointerCapture(e.pointerId); } catch (err) { /* ignoré */ }
      interieur.classList.add('glisse');
      ligne.classList.add('glisse-en-cours');
    }
    dx = Math.max(-LARGEUR, Math.min(0, base + mx));
    interieur.style.transform = 'translateX(' + dx + 'px)';
  });
  const fin = () => {
    if (x0 === null) return;
    x0 = null;
    interieur.classList.remove('glisse');
    ligne.classList.remove('glisse-en-cours');
    if (!glisse) return;
    if (dx < -LARGEUR / 2) { interieur.style.transform = 'translateX(' + (-LARGEUR) + 'px)'; ligne.classList.add('ouverte'); ligneGlissee = interieur; }
    else { interieur.style.transform = ''; ligne.classList.remove('ouverte'); if (ligneGlissee === interieur) ligneGlissee = null; }
    setTimeout(() => { glisse = false; }, 0);
  };
  interieur.addEventListener('pointerup', fin);
  interieur.addEventListener('pointercancel', fin);
  // Un geste de glissement ne doit pas ouvrir la feuille ; un tap sur une ligne ouverte la referme
  interieur.addEventListener('click', e => {
    if (glisse || ligneGlissee === interieur) { e.stopPropagation(); e.preventDefault(); if (!glisse) fermerGlissee(); }
  }, true);
}
function supprimerParGlissement(i, nom) {
  const avant = donnees;
  const res = supprimerLigne(donnees, i);
  if (!res.ok) { dire(res.erreur); return; }
  if (!enregistrerCourse(res.donnees)) { fermerGlissee(); return; }
  ligneGlissee = null;
  const apres = donnees;
  montrerToast('« ' + nom + ' » supprimé', () => {
    if (donnees !== apres) { dire('Trop tard pour annuler : la course a changé depuis.'); return; }
    if (enregistrerCourse(avant)) dire('Suppression annulée.');
  });
}

function bougerQte(i, sens) {
  const res = changerQte(donnees, i, sens);
  if (!res.ok) { if (res.erreur) dire(res.erreur); return; }
  enregistrerCourse(res.donnees);
}

// --- Pastilles de saisie : quantité, promo « 2e à -X % », DLC courte, sans rien taper de spécial ---
// Elles complètent la saisie (« Pâtes » + ×2 + 2e −68 % = « Pâtes 2x… (68% sur le 2eme) »).
// Ce qui est écrit dans le texte reste prioritaire. Remises à zéro après chaque ajout.
// auto = vrai quand la quantité 2 vient de la promo « 2e » (elle redevient 1 si on décoche la promo)
let modifs = { qte: 1, auto: false, pct: 0, dlc: false, kg: false };
function viderModifs() { modifs = { qte: 1, auto: false, pct: 0, dlc: false, kg: false }; rendreModifs(); }
function rendreModifs() {
  const zone = document.getElementById('crs-modifs');
  zone.replaceChildren();
  zone.hidden = !nomPartiel(document.getElementById('crs-saisie').value);
  if (zone.hidden) return;
  const pastille = (texte, actif, aria, action) => {
    const b = el('button', 'modif' + (actif ? ' on' : ''), texte);
    b.type = 'button';
    b.setAttribute('aria-pressed', actif ? 'true' : 'false');
    b.setAttribute('aria-label', aria);
    b.addEventListener('mousedown', e => e.preventDefault()); // garde le clavier ouvert
    b.addEventListener('click', () => { action(); rendreModifs(); });
    zone.append(b);
  };
  // ×2 et ×3 : chaque pastille s'allume ou s'éteint (une seule à la fois). Avec une promo « 2e », la quantité ne descend pas sous 2.
  for (const q of [2, 3]) {
    pastille('×' + q, modifs.qte === q, 'Quantité ' + q, () => {
      if (modifs.qte === q) { modifs.qte = modifs.pct ? 2 : 1; modifs.auto = !!modifs.pct; }
      else { modifs.qte = q; modifs.auto = false; }
    });
  }
  for (const pct of [50, 68]) {
    pastille('2e −' + pct + ' %', modifs.pct === pct, 'Promo 2e article à moins ' + pct + ' pour cent', () => {
      modifs.pct = modifs.pct === pct ? 0 : pct;
      if (modifs.pct && modifs.qte < 2) { modifs.qte = 2; modifs.auto = true; }
      if (!modifs.pct && modifs.auto) { modifs.qte = 1; modifs.auto = false; }
    });
  }
  pastille('Au kg', modifs.kg, 'Produit au kilo (prix au kg, poids facultatif)', () => { modifs.kg = !modifs.kg; if (modifs.kg) { modifs.pct = 0; modifs.qte = 1; modifs.auto = false; } });
  pastille('DLC', modifs.dlc, 'DLC courte (prix du paquet, ne change pas le prix habituel)', () => { modifs.dlc = !modifs.dlc; });
}
// Applique les pastilles à la saisie lue (seulement ce que le texte ne précise pas déjà)
function avecModifs(lect) {
  const r = { ...lect };
  if (r.qte === null && modifs.qte > 1) r.qte = modifs.qte;
  if (!r.promo && modifs.pct) r.promo = { type: '2eme_remise', pct: modifs.pct };
  if (modifs.dlc) r.dlc = true;
  if (modifs.kg) { r.kg = true; r.qte = null; if (r.promo && r.promo.type === '2eme_remise') r.promo = null; }
  return r;
}

// --- Barre de saisie et suggestions ---
function majSuggestions() {
  rendreModifs();
  const zone = document.getElementById('crs-sug');
  zone.replaceChildren();
  const texte = document.getElementById('crs-saisie').value;
  const nom = nomPartiel(texte);
  if (!nom) return;
  const ajouterPastille = (libelle, action, classe) => {
    const b = el('button', 'pastille' + (classe ? ' ' + classe : ''), libelle);
    b.type = 'button';
    b.addEventListener('mousedown', e => e.preventDefault()); // garde le clavier ouvert
    b.addEventListener('click', action);
    zone.append(b);
  };
  for (const h of suggestions(donnees.habituels, texte, 8)) {
    ajouterPastille(h.nom + ' · ' + eur(h.prix_rayon) + (h.unite === 'kg' ? '/kg' : ''), () => soumettre(h, false));
  }
  if (!trouverExact(donnees.habituels, nom)) ajouterPastille('＋ Créer « ' + nom + ' »', () => soumettre(null, true), 'creer');
}

// --- Bandeau « ✓ ajouté · Annuler » (juste au-dessus de la barre de saisie, donc toujours visible) ---
let minuteurToast = null, ligneMiseEnValeur = -1, finCourse = null;
function cacherToast() { clearTimeout(minuteurToast); document.getElementById('crs-toast').hidden = true; }
// annuler : fonction appelée au toucher de « Annuler » (facultatif)
function montrerToast(texte, annuler) {
  document.getElementById('crs-toast-txt').textContent = texte;
  const b = document.getElementById('crs-toast-annuler');
  b.hidden = !annuler;
  b.onclick = annuler ? () => { cacherToast(); annuler(); } : null;
  document.getElementById('crs-toast').hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(cacherToast, 6000);
}
// Index de la ligne ajoutée ou modifiée entre deux états des données (-1 si aucune)
function indexLigneChangee(avant, apres) {
  const p = apres.course_en_cours ? apres.course_en_cours.panier : [];
  const q = avant.course_en_cours ? avant.course_en_cours.panier : [];
  for (let i = 0; i < p.length; i++) if (!q[i] || JSON.stringify(q[i]) !== JSON.stringify(p[i])) return i;
  return -1;
}
// Annule le dernier ajout : seulement si rien n'a changé depuis (sinon on écraserait une autre modification)
function annulerAjout(etatAvant, etatApres) {
  if (donnees !== etatApres) { dire('Trop tard pour annuler : la course a changé depuis.'); return; }
  if (enregistrerCourse(etatAvant)) dire('Ajout annulé.');
}
function annoncerAjout(nom, etatAvant) {
  const etatApres = donnees;
  const i = indexLigneChangee(etatAvant, etatApres);
  const l = i >= 0 ? etatApres.course_en_cours.panier[i] : null;
  montrerToast('✓ ' + nom + ' ajouté' + (l ? ' · ' + eur(l.prix_rayon) : ''), () => annulerAjout(etatAvant, etatApres));
}

function soumettre(h, creer) {
  const saisie = document.getElementById('crs-saisie');
  const etatAvant = donnees;
  let lu = lireSaisie(saisie.value);
  if (!lu.ok) { dire(lu.erreur); return; }
  // « Farine 1kg 1,20 » : si « Farine 1kg » est un produit connu, c'est son nom, pas un poids
  if (lu.kg && !h && !creer) {
    const brut = lireSaisie(saisie.value, { sansKg: true });
    if (brut.ok && trouverExact(donnees.habituels, brut.nom)) lu = brut;
  }
  const lect = avecModifs(lu);
  if (!h && !creer) {
    h = trouverExact(donnees.habituels, lect.nom);
    if (!h) {
      const sug = suggestions(donnees.habituels, saisie.value, 2);
      if (sug.length === 1) h = sug[0]; // Entrée avec une seule suggestion : on la prend
      else if (sug.length > 1) {
        dire('« ' + lect.nom + ' » n\'est pas dans tes habituels : touche une suggestion, ou « Créer ».');
        return;
      } else creer = true;
    }
  }
  // Au kilo sans poids tapé : la feuille s'ouvre sur le champ Poids (facultatif : « Ajouter » sans poids = pesée en caisse)
  // Produit à la pièce demandé au kilo : jamais de bascule silencieuse, la feuille montre « Au kg » et on confirme
  if (h && ((lect.kg || h.unite === 'kg') && lect.poids === null || lect.kg && h.unite !== 'kg')) { ouvrirLignePesee(h, lect); return; }
  if (!h && lect.kg) { ouvrirLigneNouveau(lect); return; }
  let res, nomAjoute, avant = null;
  if (h) {
    avant = h.prix_rayon;
    res = ajouterProduit(donnees, h.id, lect, dateDuJour());
    nomAjoute = h.nom;
  } else {
    if (lect.prix === null) { ouvrirLigneNouveau(lect); return; } // pas de prix : on le demande ; les pastilles restent allumées tant que le produit n'est pas enregistré
    res = creerEtAjouter(donnees, lect, dateDuJour());
    nomAjoute = lect.nom.charAt(0).toUpperCase() + lect.nom.slice(1);
  }
  if (!res.ok) { dire(res.erreur); return; }
  ligneMiseEnValeur = indexLigneChangee(etatAvant, res.donnees);
  if (!enregistrerCourse(res.donnees)) { ligneMiseEnValeur = -1; return; }
  saisie.value = '';
  modifs = { qte: 1, auto: false, pct: 0, dlc: false, kg: false };
  majSuggestions();
  annoncerAjout(nomAjoute, etatAvant);
  let msg = '« ' + nomAjoute + ' » ajouté.';
  if (h && lect.kg && h.unite !== 'kg') msg += ' Produit passé au kilo.';
  else if (h && lect.prix !== null && lect.prix !== avant && !lect.dlc) msg += ' Prix habituel mis à jour (' + eur(avant) + ' → ' + eur(lect.prix) + ').';
  if (!h) msg += ' Nouveau produit créé dans tes habituels.';
  if (lect.carte) msg += ' Avantage carte ignoré (crédit de fidélité, hors V1).';
  dire(msg);
}

document.getElementById('crs-form').addEventListener('submit', e => { e.preventDefault(); soumettre(null, false); });
document.getElementById('crs-saisie').addEventListener('input', () => { dire(''); majSuggestions(); });
document.addEventListener('click', e => { if (e.target.closest('[data-go="course"]')) rendreCourse(); });

// --- Feuille d'une ligne (modification) ou d'un nouveau produit sans prix ---
// v1.4 : mode de la feuille, « Par produit » (false) ou « Au kg » (true)
let modeKg = false;
function choisirMode(kg) {
  modeKg = kg;
  document.getElementById('lig-u-piece').setAttribute('aria-pressed', kg ? 'false' : 'true');
  document.getElementById('lig-u-kg').setAttribute('aria-pressed', kg ? 'true' : 'false');
  document.getElementById('lig-prix-label').textContent = kg ? 'Prix au kg (€)' : 'Prix en rayon (€)';
  document.getElementById('lig-qte-label').textContent = kg ? 'Poids (kg, facultatif : vide = pesée en caisse)' : 'Quantité';
  const q = document.getElementById('lig-qte');
  q.placeholder = kg ? '0,352' : '';
  document.getElementById('lig-qte-moins').hidden = kg;
  document.getElementById('lig-qte-plus').hidden = kg;
  const opt = document.querySelector('#lig-promo option[value="2eme_remise"]');
  opt.disabled = kg;
  if (kg && document.getElementById('lig-promo').value === '2eme_remise') { document.getElementById('lig-promo').value = 'none'; document.getElementById('lig-pct-bloc').hidden = true; }
  majCalculLigne();
}
function basculerMode(kg) {
  if (kg === modeKg) return;
  // Le poids et la quantité ne se convertissent pas : le champ est vidé (pièce : 1)
  document.getElementById('lig-qte').value = kg ? '' : '1';
  choisirMode(kg);
  const prix = document.getElementById('lig-prix');
  if (prix.value) dire(kg ? 'Vérifie le prix : il est maintenant au kg.' : 'Vérifie le prix : il est maintenant à la pièce.');
}
document.getElementById('lig-u-piece').addEventListener('click', () => basculerMode(false));
document.getElementById('lig-u-kg').addEventListener('click', () => basculerMode(true));

function remplirChampsLigne(prix, qte, promo, dlc, kg) {
  document.getElementById('lig-prix').value = prix;
  document.getElementById('lig-qte').value = kg ? (qte ? String(qte.toFixed(3)).replace('.', ',') : '') : texteQte(qte);
  document.getElementById('lig-promo').value = promo ? promo.type : 'none';
  document.getElementById('lig-pct').value = promo ? String(promo.pct) : '';
  document.getElementById('lig-dlc').checked = dlc;
  document.getElementById('lig-pct-bloc').hidden = !promo;
  choisirMode(!!kg);
}

function ouvrirLigne(i) {
  const l = donnees.course_en_cours && donnees.course_en_cours.panier[i];
  if (!l) return;
  const h = donnees.habituels.find(x => x.id === l.habituel_id);
  desarmerLigne();
  ligneIndex = i;
  nouveauProduit = null; produitPese = null;
  document.getElementById('lig-titre').textContent = 'Modifier la ligne';
  document.getElementById('lig-nom').textContent = h ? h.nom : '';
  remplirChampsLigne(centimesEnTexte(l.prix_rayon), l.qte, l.promo, l.dlc_courte, uniteLigne(l, h) === 'kg');
  document.getElementById('lig-info').textContent = h
    ? 'Prix habituel : ' + eur(h.prix_rayon) + (h.unite === 'kg' ? '/kg' : '') + (h.prix_date ? ' (daté du ' + h.prix_date + ')' : '') + '. Si tu changes le prix ici, il sera mis à jour dans tes habituels, sauf pour une DLC courte.'
    : '';
  document.getElementById('lig-enregistrer').textContent = 'Enregistrer';
  document.getElementById('lig-supprimer').hidden = false;
  aller('ligne');
}

function ouvrirLigneNouveau(lect) {
  desarmerLigne();
  ligneIndex = null; produitPese = null;
  nouveauProduit = lect;
  document.getElementById('lig-titre').textContent = 'Nouveau produit';
  document.getElementById('lig-nom').textContent = lect.nom.charAt(0).toUpperCase() + lect.nom.slice(1);
  remplirChampsLigne(lect.prix ? centimesEnTexte(lect.prix) : '', lect.kg ? lect.poids : (lect.qte === null ? 1 : lect.qte), lect.promo, lect.dlc, !!lect.kg);
  document.getElementById('lig-info').textContent = 'Ce produit n\'est pas dans tes habituels : indique son prix (à la pièce, ou au kg avec « Au kg »). Il sera ajouté à tes habituels (sans rayon : tu pourras le compléter dans Réglages).';
  document.getElementById('lig-enregistrer').textContent = 'Ajouter à la course';
  document.getElementById('lig-supprimer').hidden = true;
  aller('ligne');
  document.getElementById(lect.prix ? 'lig-qte' : 'lig-prix').focus();
}

// v1.4 : produit connu au kilo, sans poids tapé. Le poids est facultatif (pesée en caisse).
let produitPese = null; // { h, lect }
function ouvrirLignePesee(h, lect) {
  desarmerLigne();
  ligneIndex = null; nouveauProduit = null;
  produitPese = { h, lect };
  const prix = lect.prix !== null ? lect.prix : (h.unite === 'kg' ? h.prix_rayon : null);
  document.getElementById('lig-titre').textContent = 'Ajouter au kilo';
  document.getElementById('lig-nom').textContent = h.nom;
  remplirChampsLigne(prix ? centimesEnTexte(prix) : '', lect.poids || 0, lect.promo, lect.dlc, true);
  document.getElementById('lig-info').textContent = (h.unite !== 'kg' ? '« ' + h.nom + ' » est noté à la pièce : en ajoutant au kg, il passera au kilo (ou choisis « Par produit »). ' : '')
    + 'Tape le poids lu sur la balance du rayon, ou laisse vide si tu ne l\'as pas : la caisse pèsera et l\'app comparera au ticket.';
  document.getElementById('lig-enregistrer').textContent = 'Ajouter à la course';
  document.getElementById('lig-supprimer').hidden = true;
  aller('ligne');
  document.getElementById(prix ? 'lig-qte' : 'lig-prix').focus();
}

function fermerLigne() {
  desarmerLigne();
  ligneIndex = null;
  nouveauProduit = null; produitPese = null;
  aller('course');
}

// Tout le contenu d'un champ est sélectionné quand on le touche : taper « 2 » remplace le « 1 » au lieu de donner « 12 ».
// (iOS ignore parfois select() juste après le focus : on réessaie après un court délai.)
function toutSelectionner(champ) {
  const f = () => { try { champ.setSelectionRange(0, champ.value.length); } catch (e) { try { champ.select(); } catch (e2) { /* ignoré */ } } };
  champ.addEventListener('focus', () => { f(); setTimeout(f, 0); setTimeout(f, 80); });
}
for (const id of ['lig-prix', 'lig-qte', 'lig-pct', 'fiche-prix']) toutSelectionner(document.getElementById(id));

// Calcul en direct sous les champs prix et quantité : « 2 × 1,15 € = 2,30 € »
function majCalculLigne() {
  const prix = prixEnCentimes(document.getElementById('lig-prix').value);
  const qte = Number(String(document.getElementById('lig-qte').value).trim().replace(',', '.'));
  const z = document.getElementById('lig-calcul');
  if (modeKg) {
    const poids = lirePoids(document.getElementById('lig-qte').value);
    z.textContent = prix === null ? '' : poids === null ? 'Poids invalide (exemple : 0,352).'
      : poids === 0 ? 'Pesée en caisse : le montant viendra du ticket.'
      : textePoids(poids) + ' × ' + eur(prix) + '/kg = ' + eur(brutLigne({ prix_rayon: prix, qte: poids }));
    return;
  }
  z.textContent = (prix !== null && qte > 0 && qte <= 999) ? texteQte(qte) + ' × ' + eur(prix) + ' = ' + eur(Math.round(prix * qte)) : '';
}
for (const id of ['lig-prix', 'lig-qte']) document.getElementById(id).addEventListener('input', majCalculLigne);

document.getElementById('lig-promo').addEventListener('change', e => {
  const actif = e.target.value !== 'none';
  document.getElementById('lig-pct-bloc').hidden = !actif;
  const pct = document.getElementById('lig-pct');
  if (actif && !pct.value) pct.value = '50';
});
document.getElementById('lig-annuler').addEventListener('click', fermerLigne);

// Boutons − et + de la quantité : pas de 1 (pièce) ou de 0,1 (au kilo, reconnu au libellé « au kilo » de la fiche)
function pasQteFeuille(sens) {
  const champ = document.getElementById('lig-qte');
  const kilo = modeKg;
  const pas = kilo ? 0.1 : 1, mini = kilo ? 0.1 : 1;
  const actuel = Number(String(champ.value).trim().replace(',', '.'));
  const base = Number.isFinite(actuel) && actuel > 0 ? actuel : mini;
  const nouveau = Math.min(999, Math.max(mini, Math.round((base + sens * pas) * 10) / 10));
  champ.value = texteQte(nouveau);
  majCalculLigne();
}
document.getElementById('lig-qte-moins').addEventListener('click', () => pasQteFeuille(-1));
document.getElementById('lig-qte-plus').addEventListener('click', () => pasQteFeuille(1));

document.getElementById('lig-enregistrer').addEventListener('click', () => {
  const champs = {
    prix: document.getElementById('lig-prix').value,
    qte: document.getElementById('lig-qte').value,
    promo: document.getElementById('lig-promo').value,
    pct: document.getElementById('lig-pct').value,
    dlc: document.getElementById('lig-dlc').checked,
    kg: modeKg
  };
  let res;
  if (nouveauProduit) {
    const lu = lireChamps(champs);
    if (!lu.ok) { dire(lu.erreur); return; }
    res = creerEtAjouter(donnees, { ...nouveauProduit, prix: lu.prix, qte: lu.kg ? null : lu.qte, promo: lu.promo, dlc: lu.dlc, kg: lu.kg, poids: lu.poids }, dateDuJour());
  } else if (produitPese) {
    const lu = lireChamps(champs);
    if (!lu.ok) { dire(lu.erreur); return; }
    res = ajouterProduit(donnees, produitPese.h.id, { ...produitPese.lect, prix: lu.prix, qte: lu.kg ? null : lu.qte, promo: lu.promo, dlc: lu.dlc, kg: lu.kg, unite: lu.kg ? 'kg' : 'piece', poids: lu.poids }, dateDuJour());
  } else if (ligneIndex !== null) {
    res = modifierLigne(donnees, ligneIndex, champs, dateDuJour());
  } else return;
  if (!res.ok) { dire(res.erreur); return; }
  const etaitNouveau = nouveauProduit !== null || produitPese !== null;
  const habituelCree = nouveauProduit !== null;
  const uniteChangee = produitPese !== null && (produitPese.h.unite === 'kg') !== modeKg;
  const etatAvant = donnees, nomNouveau = etaitNouveau ? document.getElementById('lig-nom').textContent : '';
  const indexChange = indexLigneChangee(etatAvant, res.donnees);
  if (!enregistrerCourse(res.donnees)) return;
  if (etaitNouveau) { document.getElementById('crs-saisie').value = ''; viderModifs(); }
  fermerLigne();
  ligneMiseEnValeur = indexChange;
  rendreCourse(); // l'écran Course est maintenant visible : la ligne est surlignée et ramenée à l'écran
  if (etaitNouveau) annoncerAjout(nomNouveau, etatAvant);
  dire(etaitNouveau ? (habituelCree ? 'Produit ajouté à la course et à tes habituels.' : 'Produit ajouté à la course.' + (uniteChangee ? (modeKg ? ' Produit passé au kilo.' : ' Produit passé à la pièce.') : '')) : 'Ligne enregistrée.');
});

// Suppression d'une ligne « deux taps », armée POUR CETTE LIGNE seulement (comme pour la fiche d'un produit)
function desarmerLigne() {
  clearTimeout(minuteurLigne);
  ligneArmee = null;
  desarmer(document.getElementById('lig-supprimer'), 'Supprimer cette ligne');
}
document.getElementById('lig-supprimer').addEventListener('click', () => {
  if (ligneIndex === null) return;
  if (ligneArmee !== ligneIndex) {
    desarmerLigne();
    ligneArmee = ligneIndex;
    armer(document.getElementById('lig-supprimer'), 'Confirmer : supprimer ' + document.getElementById('lig-nom').textContent);
    minuteurLigne = setTimeout(desarmerLigne, 4000);
    return;
  }
  desarmerLigne();
  const res = supprimerLigne(donnees, ligneIndex);
  if (!res.ok) { dire(res.erreur); return; }
  if (!enregistrerCourse(res.donnees)) return;
  fermerLigne();
  dire('Ligne supprimée.');
});

// ============================================================================
// v1.4 : suggestions « tu l'achètes à chaque course » et liste d'envies (logique dans comparaison.js et course.js)
// ============================================================================

// Suggestions refusées (« Pas maintenant ») : oubliées au rechargement et à la course suivante (rien n'est masqué durablement)
let suggestionsFermees = null;  // date de la course pour laquelle la carte a été fermée
const suggestionsCochees = new Set();
function cleCourseSugg() { return donnees.course_en_cours ? donnees.course_en_cours.date : dateDuJour(); }

function rendreSuggestionsCourse() {
  const zone = document.getElementById('crs-sugg');
  zone.replaceChildren();
  const props = (suggestionsFermees === cleCourseSugg() || finCourse) ? [] : suggestionsHabituelles(donnees);
  zone.hidden = props.length === 0;
  if (!props.length) return;
  for (const id of [...suggestionsCochees]) if (!props.some(p => p.id === id)) suggestionsCochees.delete(id);
  const carte = el('div', 'card sugg');
  carte.append(el('h2', '', 'Tu les prends presque à chaque course'));
  carte.append(el('p', 'sub', 'Coche ceux à ajouter, puis confirme. Rien n\'est ajouté sans toi.'));
  for (const p of props) {
    const ligne = el('label', 'ligne-imp');
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = suggestionsCochees.has(p.id);
    c.addEventListener('change', () => { if (c.checked) suggestionsCochees.add(p.id); else suggestionsCochees.delete(p.id); majBoutonSugg(); });
    const n = el('div', 'n');
    n.append(el('div', 't', p.nom + (p.kg ? '' : (p.qte > 1 ? ' × ' + p.qte : ''))));
    n.append(el('div', 'sub', p.fois + ' courses sur ' + p.sur + (p.kg ? ' · au kg, poids à noter ou pesée en caisse' : '')));
    ligne.append(c, n, el('div', 'p', eur(p.prix) + (p.kg ? '/kg' : '')));
    carte.append(ligne);
  }
  const actions = el('div', 'actions');
  actions.append(bouton('Tout cocher', '', () => { for (const p of props) suggestionsCochees.add(p.id); rendreSuggestionsCourse(); const b = document.getElementById('sugg-ajouter'); if (b) b.focus(); }));
  const ok = bouton('Ajouter', 'pri', () => {
    const avant = donnees;
    const res = ajouterSuggestions(donnees, [...suggestionsCochees], dateDuJour());
    if (!res.ok) { dire(res.erreur); return; }
    if (!enregistrerCourse(res.donnees)) return;
    suggestionsCochees.clear();
    const apres = donnees;
    montrerToast('✓ ' + pluriel(res.nb, 'produit') + ' ajouté' + (res.nb > 1 ? 's' : ''), () => annulerAjout(avant, apres));
    dire(pluriel(res.nb, 'produit') + ' ajouté' + (res.nb > 1 ? 's' : '') + ' à la course.');
  });
  ok.id = 'sugg-ajouter';
  actions.append(ok, bouton('Pas maintenant', '', () => { suggestionsFermees = cleCourseSugg(); suggestionsCochees.clear(); rendreSuggestionsCourse(); }));
  carte.append(actions);
  zone.append(carte);
  majBoutonSugg();
}
function majBoutonSugg() {
  const b = document.getElementById('sugg-ajouter');
  if (b) { const n = suggestionsCochees.size; b.textContent = n ? 'Ajouter (' + n + ')' : 'Ajouter'; b.disabled = n === 0; }
}

function rendreEnvies() {
  const liste = document.getElementById('env-liste');
  liste.replaceChildren();
  const envies = donnees.envies || [];
  document.getElementById('env-titre').textContent = envies.length ? 'Mes envies (' + envies.length + ')' : 'Mes envies';
  document.getElementById('env-aide').textContent = envies.length ? 'Touche une envie pour l\'ajouter à la course' : 'Note ici ce qu\'il te faut, même sans prix';
  for (const e of envies) {
    const dedans = envieDansPanier(donnees, e);
    const puce = el('div', 'envie' + (dedans ? ' dedans' : ''));
    const h = envieHabituel(donnees.habituels, e);
    const prix = e.prix !== null ? e.prix : (h ? h.prix_rayon : null);
    const b = el('button', 'env-nom', (dedans ? '✓ ' : '') + e.nom + (prix ? ' · ' + eur(prix) + (h && h.unite === 'kg' && e.prix === null ? '/kg' : '') : ''));
    b.type = 'button';
    b.setAttribute('aria-label', dedans ? e.nom + ', déjà dans la course' : 'Ajouter ' + e.nom + ' à la course');
    b.addEventListener('click', () => toucherEnvie(e.id));
    const x = el('button', 'env-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Retirer ' + e.nom + ' des envies');
    x.addEventListener('click', () => {
      const avant = donnees;
      const res = retirerEnvie(donnees, e.id);
      if (!res.ok) { dire(res.erreur); return; }
      if (!enregistrerCourse(res.donnees)) return;
      const apres = donnees;
      montrerToast('« ' + e.nom + ' » retiré des envies', () => {
        if (donnees !== apres) { dire('Trop tard pour annuler : la course a changé depuis.'); return; }
        if (enregistrerCourse(avant)) dire('Envie remise.');
      });
    });
    puce.append(b, x);
    liste.append(puce);
  }
}

function toucherEnvie(id) {
  const e = (donnees.envies || []).find(x => x.id === id);
  if (!e) return;
  if (envieDansPanier(donnees, e)) { dire('« ' + e.nom + ' » est déjà dans la course. L\'envie partira quand le produit sera sur un ticket, ou avec ×.'); return; }
  const avant = donnees;
  const res = ajouterEnvieACourse(donnees, id, dateDuJour());
  if (!res.ok) {
    if (res.sansPrix) {
      // Produit inconnu sans prix : on le met dans la barre de saisie, il suffit de taper le prix
      const saisie = document.getElementById('crs-saisie');
      saisie.value = e.nom + ' ';
      majSuggestions();
      saisie.focus();
    }
    dire(res.erreur);
    return;
  }
  ligneMiseEnValeur = indexLigneChangee(avant, res.donnees);
  if (!enregistrerCourse(res.donnees)) { ligneMiseEnValeur = -1; return; }
  rendreCourse();
  annoncerAjout(e.nom, avant);
}

document.getElementById('env-form').addEventListener('submit', ev => {
  ev.preventDefault();
  const champ = document.getElementById('env-saisie');
  const res = ajouterEnvie(donnees, champ.value);
  if (!res.ok) { dire(res.erreur); return; }
  if (!enregistrerCourse(res.donnees)) return;
  champ.value = '';
  dire('« ' + res.envie.nom + ' » ajouté à tes envies.');
});

// Fin ou abandon de la course (boutons « deux taps »)
deuxTaps('crs-terminer', 'Terminer la course', () => {
  const c = donnees.course_en_cours;
  const res = terminerCourse(donnees);
  if (!res.ok) { dire(res.erreur); return; }
  const nb = nbArticles(c.panier), total = totalCourse(c.panier);
  finCourse = { index: res.donnees.courses.length - 1, nb, total };
  cacherToast();
  if (!enregistrerCourse(res.donnees)) finCourse = null;
  else dire('Course enregistrée : ' + pluriel(nb, 'article') + ', ' + eur(total) + '. Pense à sauvegarder dans Réglages.');
}, () => {
  const p = donnees.course_en_cours ? donnees.course_en_cours.panier : [];
  return 'Confirmer : terminer (' + pluriel(nbArticles(p), 'article') + ', ' + eur(totalCourse(p)) + ')';
});
deuxTaps('crs-abandonner', 'Abandonner cette course', () => {
  if (!enregistrerCourse(abandonnerCourse(donnees).donnees)) return;
  dire('Course abandonnée.');
}, () => {
  const p = donnees.course_en_cours ? donnees.course_en_cours.panier : [];
  return 'Confirmer : abandonner (' + pluriel(nbArticles(p), 'article') + ' perdus)';
});

// Au retour au premier plan (app de l'écran d'accueil reprise sans rechargement), on recalcule le rappel
document.addEventListener('visibilitychange', () => { if (!document.hidden) majAffichage(); });

// ============================================================================
// Étape 7 : historique, comparaison d'une course avec son ticket, réclamations
// (le calcul des écarts est dans comparaison.js)
// ============================================================================

let courseOuverte = null;     // index (dans donnees.courses) de la course affichée dans l'écran détail
let remboursementOuvert = null; // clé de l'écart dont on saisit le montant remboursé
let ticketCmp = null, choixCmp = new Map(), analyseCmp = null, confirmeCmp = false;

function dateComplete(s) {
  const [a, m, j] = s.split('-').map(Number);
  return new Date(a, m - 1, j).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Icône d'un rayon : un emoji choisi d'après les mots du nom de rayon (natif iPhone, aucun fichier)
function iconeRayon(rayon) {
  const r = String(rayon || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const table = [
    [/hygiene|beaute|parfum|sante/, '🧴'],
    [/creme|laitier|fromage|yaourt|laitage|beurre|oeuf/, '🧀'], [/fruit|legume|primeur/, '🥕'],
    [/boucher|viande|volaille|charcut|poisson|traiteur|maree/, '🥩'], [/boisson|\beaux?\b|\bjus\b|\bvins?\b|biere|alcool|soda/, '🥤'],
    [/surgel|glace/, '🧊'], [/boulang|pain|patiss|viennois/, '🥖'],
    [/entretien|menage|nettoy|lessive/, '🧽'], [/epicerie|conserve|pate|riz|sec|sucre|petit.?dej|biscuit/, '🥫']
  ];
  for (const [re, emoji] of table) if (re.test(r)) return emoji;
  return '🛒';
}
function pastilleRayon(rayon) { const s = el('span', 'ico', iconeRayon(rayon)); s.setAttribute('aria-hidden', 'true'); return s; }

function dateCourte(s) {
  const [a, m, j] = s.split('-').map(Number);
  return new Date(a, m - 1, j).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' }).replace(/^./, c => c.toUpperCase());
}

function rendreAccueilChiffres() {
  const b = bilan(donnees);
  // Pas de « 0,00 € » en vedette : tant que rien n'est récupéré, le héros invite à la chasse
  const gros = document.getElementById('acc-recupere');
  gros.textContent = b.recupere > 0 ? eur(b.recupere) : 'Prêt pour la chasse\u00a0?';
  gros.classList.toggle('phrase', b.recupere === 0);
  document.getElementById('acc-hero-label').textContent = b.recupere > 0 ? 'Carottes évitées' : 'Aucune carotte récupérée pour l\'instant';
  const dec = document.getElementById('acc-declares');
  dec.hidden = b.declares === 0;
  dec.textContent = b.declares + (b.declares > 1 ? ' écarts déclarés' : ' écart déclaré');
  document.getElementById('acc-attente').textContent = b.enAttente + ' à réclamer ›';
  document.getElementById('acc-attente').hidden = b.enAttente === 0;
  const pc = document.getElementById('acc-comparer');
  pc.hidden = b.aComparer === 0;
  pc.textContent = b.aComparer + (b.aComparer > 1 ? ' courses à comparer ›' : ' course à comparer ›');
  document.getElementById('acc-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase());
  rendreDernieres();
}

// Badge d'une course (même logique pour l'accueil et l'historique)
function badgeCourse(r) {
  if (r.etat === 'sans_ticket') return el('span', 'st', 'À comparer');
  if (r.etat === 'ok') return el('span', 'st ok', 'Aucun écart');
  return el('span', 'st warn', pluriel(r.nbEcarts, 'écart'));
}

// Une ligne de course dans une liste (accueil, historique)
function ligneCourse(i) {
  const c = donnees.courses[i];
  const r = resumeCourse(c, donnees.habituels);
  const bouton = el('button', 'ligne-h');
  bouton.type = 'button';
  const ico = el('span', 'ico', '🛒'); ico.setAttribute('aria-hidden', 'true');
  const n = el('div', 'n');
  n.append(el('div', 't', dateCourte(c.date)));
  n.append(el('div', 'sub', pluriel(nbArticles(c.panier), 'article') + ' · ' + eur(totalCourse(c.panier)) + (r.nbADecider > 0 ? ' · ' + r.nbADecider + ' à décider' : '')));
  bouton.append(ico, n, badgeCourse(r));
  bouton.addEventListener('click', () => ouvrirDetail(i));
  return bouton;
}

function ordreCourses() {
  // Plus récentes d'abord (à date égale, la dernière terminée en premier)
  return donnees.courses.map((c, i) => i).sort((a, b) => donnees.courses[b].date.localeCompare(donnees.courses[a].date) || b - a);
}

function rendreDernieres() {
  const zone = document.getElementById('acc-dernieres');
  zone.replaceChildren();
  const ordre = ordreCourses().slice(0, 3);
  if (ordre.length === 0) return;
  const carte = el('div', 'card');
  for (const i of ordre) carte.append(ligneCourse(i));
  zone.append(carte);
}

function rendreHistorique() {
  const zone = document.getElementById('his-liste');
  zone.replaceChildren();
  if (donnees.courses.length === 0) {
    const vide = el('div', 'vide-illu');
    const img = el('img'); img.src = 'img/illustration.jpg'; img.alt = ''; img.width = 150; img.height = 150;
    const b = el('button', 'big', 'Nouvelle course'); b.type = 'button'; b.dataset.go = 'course';
    vide.append(img, el('p', '', 'Pas encore de course. Lance ta première chasse !'), b);
    zone.append(vide);
    return;
  }
  const carte = el('div', 'card');
  for (const i of ordreCourses()) carte.append(ligneCourse(i));
  zone.append(carte);
}

function ouvrirDetail(i) {
  courseOuverte = i;
  remboursementOuvert = null;
  relierOuvert = null;
  rendreDetail();
  aller('detail');
}

function ligneResume(libelle, valeur, classe) {
  const r = el('div', 'row');
  r.append(el('div', 'n', libelle), el('div', 'mnt' + (classe ? ' ' + classe : ''), valeur));
  return r;
}

function rendreDetail() {
  const c = donnees.courses[courseOuverte];
  if (!c) { aller('historique'); return; } // course disparue (restauration d'une autre sauvegarde)
  document.getElementById('det-titre').textContent = dateCourte(c.date);
  const resume = document.getElementById('det-resume');
  resume.replaceChildren();
  resume.hidden = false;
  document.getElementById('det-h-resume').hidden = false;
  const attendu = totalCourse(c.panier);
  resume.append(ligneResume('Total attendu (' + pluriel(nbArticles(c.panier), 'article') + ')', eur(attendu)));
  const zone = document.getElementById('det-resultat');
  zone.replaceChildren();
  const bouton = document.getElementById('det-comparer');
  bouton.className = c.ticket ? 'btn' : 'big';
  if (!c.ticket) {
    bouton.textContent = 'Comparer au ticket';
    zone.append(el('div', 'vide', 'Pas encore de ticket pour cette course. Colle le texte de ton e-ticket pour repérer les écarts de caisse.'));
    return;
  }
  bouton.textContent = 'Recoller le ticket';
  const cmp = comparerCourse(c, donnees.habituels);
  resume.append(ligneResume('Total payé (ticket)', eur(cmp.ticketTotal)));
  const d = cmp.difference;
  const signe = x => (x > 0 ? '+' : x < 0 ? '-' : '') + eur(Math.abs(x));
  resume.append(ligneResume('Différence', signe(d), d > 0 ? 'car-txt' : 'ok-txt'));
  // La différence est expliquée ligne par ligne : écarts de prix/remise/quantité, lignes hors course, reste
  const surCourse = cmp.ecarts.filter(e => e.type !== 'absent').reduce((t, e) => t + e.montant, 0);
  const horsCourse = cmp.ecarts.filter(e => e.type === 'absent').reduce((t, e) => t + e.montant, 0);
  // v1.4 : les « À savoir » chiffrés (remise plus forte que prévu, prix en ta faveur, poids…) expliquent le reste
  const aSavoir = cmp.infos.reduce((t, x) => t + (x.montant || 0), 0);
  const reste = d - surCourse - horsCourse - aSavoir;
  if (surCourse) resume.append(ligneResume('dont carottes (prix, remise, quantité)', signe(surCourse), 'sous'));
  if (horsCourse) resume.append(ligneResume('dont lignes hors course à vérifier', signe(horsCourse), 'sous'));
  if (aSavoir) resume.append(ligneResume('dont écarts à savoir (pas à réclamer)', signe(aSavoir), 'sous'));
  if (reste) resume.append(ligneResume('dont reste (non expliqué)', signe(reste), 'sous'));

  zone.append(enTeteEcarts(cmp.ecarts, c));
  // L'écran est un ticket de caisse : écarts, infos, puis totaux (le résumé chiffré y est déplacé)
  const ticket = el('div', 'ticket');
  ticket.append(el('div', 'entete', 'Ticket du ' + dateCourte(c.date) + ' · comparé à ta liste'));
  if (cmp.ecarts.length === 0) ticket.append(el('div', 'note', 'Aucun écart : chaque ligne du ticket correspond à ta course.'));
  for (const e of cmp.ecarts) { ticket.append(carteEcart(e, c)); ticket.append(el('div', 'sep')); }
  if (cmp.infos.length) {
    ticket.append(el('div', 'note gras', 'À savoir (pas à réclamer)'));
    for (const x of cmp.infos) {
      const r = el('div', 'info-l' + (x.montant ? ' chiffre' : ''));
      r.append(el('span', '', x.texte));
      if (x.montant) r.append(el('span', 'mnt', signe(x.montant)));
      ticket.append(r);
    }
    ticket.append(el('div', 'sep'));
  }
  const totaux = el('div', 'totaux');
  while (resume.firstChild) totaux.append(resume.firstChild);
  ticket.append(totaux);
  zone.append(ticket);
  document.getElementById('det-h-resume').hidden = true;
  resume.hidden = true;
  // Rappel de la course saisie
  zone.append(el('h2', '', 'Ta course'));
  const carte = el('div', 'card');
  for (const l of c.panier) {
    const h = donnees.habituels.find(x => x.id === l.habituel_id);
    const r = el('div', 'row');
    const n = el('div', 'n');
    const kg = uniteLigne(l, h) === 'kg';
    n.append(el('div', 't', (h ? h.nom : '?') + (kg ? (l.qte ? ' · ' + textePoids(l.qte) : ' · pesé en caisse') : (l.qte !== 1 ? ' × ' + texteQte(l.qte) : ''))));
    n.append(el('div', 'sub', eur(l.prix_rayon) + (kg ? '/kg' : '') + (l.promo ? ' · ' + etiquettePromo(l.promo) : '') + (l.dlc_courte ? ' · DLC courte' : '')));
    r.append(n, el('div', 'mnt', poidsInconnu(l) ? '—' : eur(totalLigne(l))));
    carte.append(r);
  }
  zone.append(carte);
  zone.append(ticketLu(c));
}

// v1.4.1 : relire le ticket enregistré, ligne par ligne, avec le produit auquel l'app a relié chaque libellé.
// Seules les lignes d'articles, les remises et le total sont gardés : pas l'en-tête ni la carte de fidélité.
function ticketLu(c) {
  const bloc = el('details', 'avance');
  bloc.id = 'det-ticket-lu';
  bloc.append(el('summary', '', 'Revoir le ticket collé (' + pluriel(c.ticket.lignes.length, 'ligne') + ')'));
  const ids = new Set(c.panier.map(l => l.habituel_id));
  const index = indexAlias(donnees.habituels, ids);
  const carte = el('div', 'card');
  for (const l of c.ticket.lignes) {
    const id = idDuLibelle(l.libelle, index);
    const h = donnees.habituels.find(x => x.id === id);
    const r = el('div', 'row'), n = el('div', 'n');
    n.append(el('div', 't', l.libelle));
    n.append(el('div', 'sub', (l.poids !== undefined ? textePoids(l.poids / 1000) + ' × ' + eur(l.prix_kg) + '/kg · ' : '')
      + (h && ids.has(id) ? 'Relié à : ' + h.nom : 'Pas dans ta course')));
    r.append(n, el('div', 'mnt', eur(l.prix)));
    carte.append(r);
  }
  for (const x of c.ticket.remises) carte.append(ligneResume(x.libelle, (x.montant < 0 ? '-' : '') + eur(Math.abs(x.montant))));
  carte.append(ligneResume('MONTANT DU', eur(c.ticket.total)));
  bloc.append(carte);
  return bloc;
}

function bouton(texte, classe, action, aria) {
  const b = el('button', classe, texte);
  b.type = 'button';
  if (aria) b.setAttribute('aria-label', aria);
  b.addEventListener('click', action);
  return b;
}

function changerStatut(cle, statut, montant) {
  const res = fixerStatut(donnees, courseOuverte, cle, statut, montant);
  if (!res.ok) { dire(res.erreur); return; }
  remboursementOuvert = null;
  relierOuvert = null;
  if (!enregistrerCourse(res.donnees)) return; // réaffiche l'écran détail
  rendreDetail();
  // Le bouton tapé a disparu : on redonne le focus à l'écart modifié (VoiceOver garde sa place)
  for (const b of document.querySelectorAll('#det-resultat .ecart')) {
    if (b.dataset.cle === cle) { const premier = b.querySelector('button'); if (premier) premier.focus({ preventScroll: true }); }
  }
}

// Prix, remise et « compté en trop » = orange carotte (une carotte trouvée : à réclamer) ;
// pas dans ta course = gris (souvent un simple libellé à relier, ou un article pris sans le noter)
function classeEcart(e) { return e.type === 'prix' || e.type === 'remise' || e.type === 'trop' ? 'carotte' : (e.type === 'absent' ? 'gris' : ''); }
const TYPES_ECART = { prix: 'Prix', remise: 'Remise', trop: 'Compté en trop', absent: 'Hors course' };
function etiquetteEcart(e) { return el('span', 'etq ' + classeEcart(e), TYPES_ECART[e.type] || ''); }

// En-tête de l'écran détail : ce qu'il y a à réclamer, d'un coup d'œil.
// Compte les écarts non écartés (« Pas un écart » / « Je l'ai bien pris » exclus) ; un « hors course » ne compte
// que si tu l'as passé « À réclamer » (il est souvent un simple libellé à relier).
function enTeteEcarts(ecarts, course) {
  const compte = [], aVerifier = [];
  let recupere = 0, refuses = 0;
  for (const e of ecarts) {
    const dec = decision(course, e.cle);
    if (dec && dec.statut === 'pas_ecart') continue;
    if (dec && dec.statut === 'rembourse') { recupere += dec.montant || e.montant; continue; } // déjà récupéré : plus à réclamer
    if (dec && dec.statut === 'refuse') { refuses++; continue; } // refusé par le magasin : plus à réclamer
    if (e.type === 'absent' && !dec) { aVerifier.push(e); continue; }
    compte.push(e);
  }
  // Verdict en une phrase (sans mot coloré) : l'orange est réservé au tampon et aux montants
  const bloc = el('p', 'verdict');
  bloc.setAttribute('role', 'status');
  const nbL = n => n + '\u00a0' + (n > 1 ? 'lignes' : 'ligne');
  const dej = [];
  if (recupere) dej.push(eur(recupere).replace(' ', '\u00a0') + ' déjà récupérés');
  if (refuses) dej.push(refuses + ' refus');
  if (compte.length) {
    const tot = compte.reduce((t, e) => t + e.montant, 0);
    bloc.textContent = 'Bien vu ! ' + eur(tot).replace(' ', '\u00a0') + ' à réclamer sur ' + nbL(compte.length) + '.' + (dej.length ? ' (' + dej.join(', ') + ')' : '');
  } else if (aVerifier.length === 0 && dej.length) {
    bloc.textContent = recupere ? 'Tout est réglé : ' + eur(recupere).replace(' ', '\u00a0') + ' récupérés.' : 'Tout est réglé : rien de plus à réclamer.';
  } else if (aVerifier.length === 0) {
    bloc.textContent = 'Course parfaite : pas une carotte ✓';
  } else {
    bloc.textContent = 'Rien à réclamer pour l\'instant. ' + nbL(aVerifier.length) + ' hors course à vérifier.';
  }
  return bloc;
}

// Produits de la course, triés par nom (pour relier une ligne du ticket)
function produitsDeLaCourse(course) {
  const ids = [...new Set(course.panier.map(l => l.habituel_id))];
  return ids.map(id => donnees.habituels.find(h => h.id === id)).filter(Boolean).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

let relierOuvert = null; // clé de l'écart « hors course » dont on choisit le produit

function relierEcart(e, id) {
  const res = relierLibelle(donnees, courseOuverte, e.libelleTicket, id);
  if (!res.ok) { dire(res.erreur); return; }
  relierOuvert = null;
  if (!enregistrerCourse(res.donnees)) return;
  rendreDetail();
  const h = donnees.habituels.find(x => x.id === id);
  dire('« ' + e.libelleTicket + ' » relié à « ' + (h ? h.nom : '?') + ' » : l\'app s\'en souviendra. Pense à sauvegarder dans Réglages.');
}

function carteEcart(e, course) {
  const dec = decision(course, e.cle);
  const bloc = el('div', 'ecart ' + classeEcart(e));
  bloc.dataset.cle = e.cle;
  const tete = el('div', 'tete');
  const titre = el('div', 't');
  titre.append(el('span', '', e.titre));
  bloc.dataset.type = e.type;
  tete.append(titre, el('div', 'mnt', eur(e.montant)));
  bloc.append(tete);
  // Hors course : la question tient dans le tampon, les 3 réponses dans les boutons (plus de paragraphe)
  if (e.type !== 'absent') bloc.append(el('div', 'note', e.detail));
  if (e.type === 'absent' && (!dec || dec.statut === 'pas_ecart')) {
    if (!dec) bloc.append(el('span', 'tampon doute', 'Tu l\'as pris ?'));
  } else if (!dec || dec.statut === 'a_reclamer') {
    bloc.append(el('span', 'tampon', 'Carotte +' + eur(e.montant).replace(' ', '\u00a0')));
  } else {
    bloc.append(el('span', 'tampon doute', TYPES_ECART[e.type] || ''));
  }
  const actions = el('div', 'actions');
  if (relierOuvert === e.cle && !dec) {
    const sel = el('select', 'saisie');
    sel.setAttribute('aria-label', 'Produit de ta course pour ' + e.libelleTicket);
    sel.append(new Option('Choisis le produit…', ''));
    for (const h of produitsDeLaCourse(course)) sel.append(new Option(h.nom, h.id));
    bloc.append(el('div', 'etat', 'Quel produit de ta course est « ' + e.libelleTicket + ' » ?'), sel);
    actions.append(
      bouton('Relier', 'pri', () => { if (!sel.value) { dire('Choisis d\'abord un produit.'); return; } relierEcart(e, sel.value); }, 'Relier au produit choisi'),
      bouton('Annuler', '', () => { relierOuvert = null; rendreDetail(); }));
  } else if (remboursementOuvert === e.cle) {
    bloc.append(el('div', 'etat', 'Montant remboursé par le magasin (€)'));
    const champ = el('input', 'saisie');
    champ.type = 'text'; champ.inputMode = 'decimal'; champ.maxLength = 10; champ.autocomplete = 'off';
    champ.value = ((dec && dec.statut === 'rembourse' ? dec.montant : e.montant) / 100).toFixed(2).replace('.', ',');
    champ.setAttribute('aria-label', 'Montant remboursé en euros');
    actions.append(champ,
      bouton('Valider', 'pri', () => {
        const m = montantEnCentimes(champ.value);
        if (m === null) { dire('Montant invalide : écris par exemple 4,90.'); return; }
        changerStatut(e.cle, 'rembourse', m);
      }, 'Valider le remboursement'),
      bouton('Annuler', '', () => { remboursementOuvert = null; rendreDetail(); }));
  } else if (!dec && e.type === 'absent') {
    actions.append(
      bouton('Oui', '', () => changerStatut(e.cle, 'pas_ecart'), 'Oui, je l\'ai bien pris : ' + e.titre),
      bouton('Autre nom', '', () => { relierOuvert = e.cle; remboursementOuvert = null; rendreDetail(); }, 'Autre nom : relier à un produit de ta course : ' + e.titre),
      bouton('Non', 'rec', () => changerStatut(e.cle, 'a_reclamer'), 'Non, je ne l\'ai pas pris : à réclamer : ' + e.titre));
  } else if (!dec) {
    actions.append(
      bouton('À réclamer', 'pri rec', () => changerStatut(e.cle, 'a_reclamer'), 'À réclamer : ' + e.titre),
      bouton('Pas un écart', '', () => changerStatut(e.cle, 'pas_ecart'), 'Pas un écart : ' + e.titre));
  } else if (dec.statut === 'a_reclamer') {
    bloc.append(el('div', 'etat car-txt', 'À réclamer à l\'accueil'));
    actions.append(
      bouton('Remboursé', 'pri', () => { remboursementOuvert = e.cle; rendreDetail(); }, 'Remboursé : ' + e.titre),
      bouton('Refusé', '', () => changerStatut(e.cle, 'refuse'), 'Refusé : ' + e.titre),
      bouton('Annuler', '', () => changerStatut(e.cle, null), 'Remettre à décider : ' + e.titre));
  } else if (dec.statut === 'rembourse') {
    bloc.append(el('div', 'etat ok-txt', 'Remboursé : ' + eur(dec.montant)));
    actions.append(
      bouton('Modifier le montant', '', () => { remboursementOuvert = e.cle; rendreDetail(); }, 'Modifier le montant remboursé : ' + e.titre),
      bouton('Remettre en attente', '', () => changerStatut(e.cle, 'a_reclamer'), 'Remettre en attente : ' + e.titre));
  } else if (dec.statut === 'refuse') {
    bloc.append(el('div', 'etat', 'Refusé par le magasin'));
    actions.append(bouton('Remettre en attente', '', () => changerStatut(e.cle, 'a_reclamer'), 'Remettre en attente : ' + e.titre));
  } else {
    bloc.append(el('div', 'etat', e.type === 'absent' ? 'Pris sans le noter' : 'Pas un écart'));
    actions.append(bouton('Annuler', '', () => changerStatut(e.cle, null), 'Remettre à décider : ' + e.titre));
  }
  bloc.append(actions);
  return bloc;
}

// --- Coller et analyser un ticket ---------------------------------------------------

function demarrerCollage() {
  const c = donnees.courses[courseOuverte];
  if (!c) return;
  ticketCmp = null; analyseCmp = null; confirmeCmp = false; choixCmp = new Map();
  document.getElementById('col-texte').value = '';
  document.getElementById('col-resultat').hidden = true;
  document.getElementById('col-intro').textContent = 'Course du ' + dateComplete(c.date) + '. Colle le texte de ton e-ticket, du début jusqu\'à la fin du paiement : le dernier « MONTANT DU » fait foi.'
    + (c.ticket ? ' Un ticket est déjà enregistré : celui-ci le remplacera (tes décisions sur les écarts qui restent sont gardées).' : '');
  aller('coller');
}
document.getElementById('det-comparer').addEventListener('click', demarrerCollage);
document.getElementById('col-retour').addEventListener('click', () => { if (donnees.courses[courseOuverte]) ouvrirDetail(courseOuverte); else aller('historique'); });

function analyserCollage() {
  const c = donnees.courses[courseOuverte];
  const msg = document.querySelector('#v-coller .msg');
  const texte = document.getElementById('col-texte').value;
  document.getElementById('col-resultat').hidden = true;
  if (!c) { msg.textContent = 'Course introuvable.'; return; }
  if (!texte.trim()) { msg.textContent = 'Colle d\'abord le texte du ticket.'; return; }
  const a = analyserTicket(texte, { suite: true });
  if (a.avertissements.length && a.total === null) { msg.textContent = a.avertissements.join(' '); return; }
  if (a.lignes.length === 0) { msg.textContent = 'Aucune ligne d\'article reconnue : vérifie que tu as collé le ticket.'; return; }
  if (a.total === null) { msg.textContent = 'La ligne « MONTANT DU » est introuvable : colle le ticket complet.'; return; }
  analyseCmp = a; ticketCmp = versTicket(a); choixCmp = new Map(); confirmeCmp = false;
  if (ticketCmp.lignes.length === 0) { msg.textContent = 'Le ticket ne contient aucun article (tout est annulé ?).'; return; }
  rendreCollage(true);
  const resultat = document.getElementById('col-resultat');
  resultat.hidden = false;
  msg.textContent = 'Analyse faite : ' + document.getElementById('col-resume').textContent + '.';
  // Clavier fermé (sinon il cache le résultat), puis défilement jusqu'au résultat une fois l'écran redimensionné
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const doux = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const aller_ = () => resultat.scrollIntoView({ behavior: doux ? 'smooth' : 'auto', block: 'start' });
  requestAnimationFrame(aller_);
  setTimeout(aller_, 350);
}
document.getElementById('col-analyser').addEventListener('click', analyserCollage);
// Si le texte change après « Analyser », l'ancienne analyse ne doit plus pouvoir être enregistrée
document.getElementById('col-texte').addEventListener('input', () => {
  ticketCmp = null; analyseCmp = null; confirmeCmp = false;
  document.querySelector('#v-coller .msg').textContent = '';
  document.getElementById('col-resultat').hidden = true;
});

// premiere = true : (re)construit aussi la liste « à relier » ; sinon seulement le contrôle et l'aperçu des écarts
function rendreCollage(premiere) {
  const c = donnees.courses[courseOuverte];
  const controle = document.getElementById('col-controle');
  controle.replaceChildren();
  const ok = analyseCmp.ecart === 0;
  const l1 = el('div', 'row');
  l1.append(el('div', 'n', ok ? 'Le ticket est lu en entier : articles et remises = MONTANT DU (' + eur(analyseCmp.total) + ').' : 'Articles et remises = ' + eur(analyseCmp.somme) + ' mais MONTANT DU = ' + eur(analyseCmp.total) + ' (écart ' + eur(analyseCmp.ecart) + '). Une ligne a sans doute été mal lue ou le texte est incomplet.'));
  l1.append(el('div', ok ? 'ok-txt' : 'ko-txt', ok ? 'OK' : '!'));
  controle.append(l1);
  if (analyseCmp.ignorees.length) controle.append(el('div', 'info-l', pluriel(analyseCmp.ignorees.length, 'ligne') + ' non reconnue' + (analyseCmp.ignorees.length > 1 ? 's' : '') + ' ignorée' + (analyseCmp.ignorees.length > 1 ? 's' : '') + ' (en-têtes, vignettes, etc.).'));

  if (premiere) {
    const reste = aRapprocher(ticketCmp, c, donnees.habituels, choixCmp);
    const zone = document.getElementById('col-lier');
    zone.replaceChildren();
    document.getElementById('col-lier-bloc').hidden = reste.length === 0;
    const ids = [...new Set(c.panier.map(l => l.habituel_id))];
    const produits = ids.map(id => donnees.habituels.find(h => h.id === id)).filter(Boolean).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    reste.forEach((r, k) => {
      const bloc = el('div', 'lier');
      bloc.append(el('div', 't', r.libelle + (r.nb > 1 ? ' × ' + r.nb : '')));
      bloc.append(el('div', 'sub', eur(r.prix) + ' l\'unité sur le ticket'));
      const sel = el('select', 'saisie');
      sel.id = 'col-lier-' + k;
      sel.setAttribute('aria-label', 'Produit de ta course pour ' + r.libelle);
      sel.append(new Option('Pas dans ma course', ''));
      for (const h of produits) sel.append(new Option(h.nom, h.id));
      if (r.suggestion) {
        // Proposition automatique : préchoisie (et prise en compte dans l'aperçu), à vérifier par l'utilisateur
        sel.value = r.suggestion;
        choixCmp.set(r.cle, { id: r.suggestion, libelle: r.libelle });
        bloc.append(el('div', 'sub', 'Proposition automatique : vérifie, ou change le produit.'));
      }
      sel.addEventListener('change', () => {
        if (sel.value) choixCmp.set(r.cle, { id: sel.value, libelle: r.libelle }); else choixCmp.delete(r.cle);
        rendreCollage(false);
      });
      bloc.append(sel);
      zone.append(bloc);
    });
  }

  const apercu = document.getElementById('col-apercu');
  apercu.replaceChildren();
  const cmp = comparerCourse({ date: c.date, panier: c.panier, ticket: ticketCmp, reclamations: c.reclamations }, donnees.habituels, choixCmp);
  const aRegarder = cmp.ecarts.filter(e => e.type !== 'absent');
  const horsCourse = cmp.ecarts.length - aRegarder.length;
  document.getElementById('col-resume').textContent = (aRegarder.length === 0 ? 'Aucun écart' : pluriel(aRegarder.length, 'écart') + ' · ' + eur(aRegarder.reduce((s, e) => s + e.montant, 0)))
    + (horsCourse ? ' · ' + pluriel(horsCourse, 'ligne') + ' hors course' : '');
  apercu.append(ligneResume('Total attendu', eur(cmp.attendu)));
  apercu.append(ligneResume('Total payé (ticket)', eur(cmp.ticketTotal)));
  if (cmp.ecarts.length === 0) apercu.append(el('div', 'vide', 'Aucun écart.'));
  for (const e of cmp.ecarts) {
    const r = el('div', 'row ecart-l ' + classeEcart(e));
    const n = el('div', 'n');
    const t = el('div', 't');
    t.append(etiquetteEcart(e), el('span', '', e.titre));
    n.append(t, el('div', 'sub', e.detail));
    r.append(n, el('div', 'mnt', eur(e.montant)));
    apercu.append(r);
  }
  const b = document.getElementById('col-enregistrer');
  b.textContent = (!ok && confirmeCmp) ? 'Le total ne tombe pas juste : toucher encore pour enregistrer' : 'Enregistrer la comparaison';
}

document.getElementById('col-enregistrer').addEventListener('click', () => {
  const c = donnees.courses[courseOuverte];
  const msg = document.querySelector('#v-coller .msg');
  if (!c || !ticketCmp || !analyseCmp) return;
  if (analyseCmp.ecart !== 0 && !confirmeCmp) { confirmeCmp = true; rendreCollage(false); msg.textContent = 'Le total ne tombe pas juste : les écarts affichés peuvent être faux. Touche encore pour enregistrer quand même.'; return; }
  const res = enregistrerTicket(donnees, courseOuverte, ticketCmp, choixCmp);
  if (!res.ok) { msg.textContent = res.erreur; return; }
  if (c.ticket) copieDeSecours(); // remplacement d'un ticket déjà enregistré : on garde l'ancien état une fois
  if (!enregistrerCourse(res.donnees)) return;
  const i = courseOuverte;
  ticketCmp = null; analyseCmp = null; choixCmp = new Map();
  ouvrirDetail(i);
  const env = res.enviesRetirees && res.enviesRetirees.length ? ' Envie' + (res.enviesRetirees.length > 1 ? 's' : '') + ' trouvée' + (res.enviesRetirees.length > 1 ? 's' : '') + ' sur le ticket et retirée' + (res.enviesRetirees.length > 1 ? 's' : '') + ' : ' + res.enviesRetirees.join(', ') + '.' : '';
  dire('Comparaison enregistrée.' + env + ' Pense à sauvegarder dans Réglages.');
});

// « ‹ Retour » en haut des écrans secondaires : déclenche le bouton de retour du bas (même comportement)
for (const b of document.querySelectorAll('.retour[data-retour]')) {
  b.addEventListener('click', () => { const cible = document.getElementById(b.dataset.retour); if (cible) cible.click(); });
}

majAffichage();


// --- Feuille « Modifier la ligne » : se ferme en touchant le voile ou avec Échap ---
let debutSurVoile = false;
document.addEventListener('pointerdown', e => { debutSurVoile = e.target === document.body; });
document.addEventListener('click', e => {
  if (e.target === document.body && debutSurVoile && document.body.classList.contains('feuille-ouverte')) document.getElementById('lig-annuler').click();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('feuille-ouverte')) document.getElementById('lig-annuler').click();
});

// --- v1.4.1 : feuille et clavier iOS ---
// Sur iPhone le clavier recouvre la page sans la redimensionner : la feuille (90 % de l'écran) passait derrière lui.
// On la cale sur la zone réellement visible (visualViewport) et on amène le champ tapé en vue.
(function () {
  const vv = window.visualViewport;
  if (!vv) return;
  const racine = document.documentElement.style;
  function caler() {
    const ouverte = document.body.classList.contains('feuille-ouverte');
    const bas = Math.max(0, window.innerHeight - vv.height - vv.offsetTop); // hauteur du clavier
    const clavier = ouverte && bas > 80;
    document.body.classList.toggle('clavier', clavier);
    if (clavier) { racine.setProperty('--vv-h', Math.round(vv.height * 0.96) + 'px'); racine.setProperty('--vv-bas', Math.round(bas) + 'px'); }
    else { racine.removeProperty('--vv-h'); racine.removeProperty('--vv-bas'); }
  }
  function enVue(e) {
    const c = e.target;
    if (!c || !c.closest || !c.closest('#v-ligne') || !/^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName)) return;
    setTimeout(() => { caler(); c.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 300); // laisse le clavier finir de monter
  }
  vv.addEventListener('resize', caler);
  vv.addEventListener('scroll', caler);
  document.addEventListener('focusin', enVue);
})();

// --- v1.4.1 : barre d'onglets restée au milieu de l'écran après fermeture du clavier ---
// Défaut connu d'iOS 26 : après le clavier, les éléments « position: fixed » peuvent garder leur position décalée.
// Une fois le clavier fermé, on retire puis remet la barre et on défile d'un pixel aller-retour : Safari recalcule sa place.
(function () {
  let minuterie = null;
  function replacer() {
    if (estChampTexte(document.activeElement) || document.body.classList.contains('feuille-ouverte')) return;
    for (const barre of document.querySelectorAll('.tabs, .barre')) {
      barre.style.display = 'none';
      void barre.offsetHeight; // force le calcul de la mise en page
      barre.style.display = '';
    }
    window.scrollBy(0, 1);
    window.scrollBy(0, -1);
  }
  document.addEventListener('focusout', e => {
    if (!estChampTexte(e.target)) return;
    clearTimeout(minuterie);
    minuterie = setTimeout(replacer, 400); // laisse le clavier finir de descendre
  });
  // Autres occasions de se remettre en place : changement d'onglet, retour dans l'app
  document.addEventListener('click', e => { if (e.target.closest('[data-go]')) { clearTimeout(minuterie); minuterie = setTimeout(replacer, 400); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(minuterie); minuterie = setTimeout(replacer, 400); } });
})();
