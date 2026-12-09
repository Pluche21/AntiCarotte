'use strict';

// ============================================================================
// Étape 6 : saisie d'une course (logique pure, sans écran).
// Séparé de app.js comme ticket.js et habituels.js : plus simple à tester et à relire.
// Aucune fonction ici ne modifie ses arguments : elles renvoient des copies.
// La course en cours est stockée dans donnees.course_en_cours = { date, panier: [...] }
// (même forme qu'une course terminée, sans ticket). « Terminer » la range dans donnees.courses.
// ============================================================================

// Dans le navigateur, comparable() et prixEnCentimes() viennent de habituels.js (chargé avant) ;
// sous Node (tests), on les importe.
const OUTILS = (typeof module !== 'undefined') ? require('./habituels.js') : { comparable, prixEnCentimes };

const QTE_MAX = 10000;

// Division entière arrondie au SUPÉRIEUR, en entiers (pas de virgule flottante : 1201/100 -> 13).
// Règle du schéma : une remise est arrondie au centime supérieur.
function divHaut(a, b) { return Math.floor((a + b - 1) / b); }

// --- Calcul des montants -----------------------------------------------------

// Prix de la ligne avant remise (un produit au kilo a une quantité décimale : arrondi au centime)
// (quantité arrondie au gramme d'abord : évite 1290 x 0,35 = 451,49999 en virgule flottante)
function brutLigne(l) { return Math.round(l.prix_rayon * Math.round(l.qte * 1000) / 1000); }

// Remise attendue sur une ligne, en centimes (nombre positif)
//  - 2eme_remise : « 2e à -X % », une fois par lot de 2 (à confirmer avec 3 ou 4 articles, cf. schéma)
//  - remise_pct  : « -X % » sur toute la ligne
function remiseLigne(l) {
  if (!l.promo) return 0;
  if (l.promo.type === '2eme_remise') return Math.floor(l.qte / 2) * divHaut(l.prix_rayon * l.promo.pct, 100);
  return Math.min(brutLigne(l), divHaut(brutLigne(l) * l.promo.pct, 100));
}

function totalLigne(l) { return brutLigne(l) - remiseLigne(l); }
function totalCourse(panier) { return panier.reduce((s, l) => s + totalLigne(l), 0); }
function nbArticles(panier) { return Math.round(panier.reduce((s, l) => s + l.qte, 0) * 1000) / 1000; }

function etiquettePromo(p) {
  if (!p) return '';
  return p.type === '2eme_remise' ? '2e à -' + p.pct + ' %' : 'Remise immédiate -' + p.pct + ' %';
}

// --- Lecture de la saisie « Nom prix », « Nom 2x0,99 », « Nom 9,79 (50% sur le 2eme) » ------------

// Annotation entre parenthèses -> { promo, dlc, carte } ou { erreur }.
// Mots reconnus : « 2eme / 2e / second » (2e à -X %), « immédiate / remise » (remise immédiate),
// « carte / avantage / fidélité » (crédit de fidélité : ignoré en V1), « dlc / dc » (DLC courte).
// Les remises sont toujours des pourcentages (confirmé par Christophe) : « 40% », « 40 % » et « 40 de remise » donnent 40 %.
function lireAnnotation(texte) {
  if (/€|euro|\d[.,]\d/i.test(texte)) return { erreur: 'Seuls les pourcentages entiers sont acceptés (exemple : 50%), pas les montants en euros.' };
  let s = OUTILS.comparable(texte);
  const dlc = /\b(dlc|dc)\b/.test(s);
  s = s.replace(/\b(dlc|dc)\b/g, ' ');
  if (/carte|fidelite|avantage/.test(s)) return { promo: null, dlc, carte: true };
  const motSecond = /\b(2|deux)\s*(e|eme|ieme)\b|\bsecond\w*/g;
  let type = null;
  if (motSecond.test(s)) { type = '2eme_remise'; s = s.replace(motSecond, ' '); }
  else if (/immediat|remise/.test(s)) type = 'remise_pct';
  const m = /(\d+)\s*%?/.exec(s);
  if (type === null && !m) {
    if (dlc && !/\d/.test(s) && s.replace(/[^a-z]/g, '') === '') return { promo: null, dlc, carte: false };
    return { erreur: 'Parenthèse non reconnue. Exemples : (50% sur le 2eme), (50% remise immediate), (dlc).' };
  }
  if (!m) return { erreur: 'Il manque le pourcentage (exemple : 50%).' };
  if (type === null) return { erreur: 'Précise la promo : « 50% sur le 2eme » ou « 50% remise immediate ».' };
  const pct = Number(m[1]);
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) return { erreur: 'Le pourcentage doit être entre 1 et 100.' };
  return { promo: { type, pct }, dlc, carte: false };
}

// Texte saisi -> { ok, nom, qte (null = non précisée), prix (centimes, null = non précisé), promo, dlc, carte }
// ou { ok: false, erreur }.
function lireSaisie(texte) {
  const t = String(texte).replace(/\s+/g, ' ').trim();
  if (!t) return { ok: false, erreur: 'Tape le nom d\'un produit.' };
  let partie = t, annot = null;
  if (/[()]/.test(t)) {
    const m = /^([^()]*)\(([^()]*)\)?$/.exec(t);
    if (!m) return { ok: false, erreur: 'Parenthèses mal placées. Exemple : Pâtes 1,98 (50% sur le 2eme).' };
    partie = m[1].trim();
    annot = m[2];
  }
  let nom = partie, qte = null, prix = null;
  const m2 = /^(.*?)\s+(?:(\d+(?:[.,]\d{1,3})?)\s*[x×]\s*)?(\d+(?:[.,]\d{1,2})?)\s*€?$/i.exec(partie);
  if (m2) {
    nom = m2[1].trim();
    prix = OUTILS.prixEnCentimes(m2[3]);
    if (prix === null) return { ok: false, erreur: 'Prix invalide : écris par exemple 1,98 (supérieur à 0).' };
    if (m2[2] !== undefined) {
      qte = Number(m2[2].replace(',', '.'));
      if (!(qte > 0 && qte <= QTE_MAX)) return { ok: false, erreur: 'Quantité invalide (entre 0,001 et ' + QTE_MAX + ').' };
    }
  }
  if (/\d[.,]\d{3,}$/.test(nom) || /\d\s*[x×]$/i.test(nom)) return { ok: false, erreur: 'Prix ou quantité mal écrit : au maximum 2 décimales pour un prix (exemple : Pâtes 2x1,98).' };
  if (!/[a-zà-ÿ]/i.test(nom)) return { ok: false, erreur: 'Le nom du produit manque. Exemple : Pâtes 1,98.' };
  if (nom.length > 200) return { ok: false, erreur: 'Le nom est trop long (200 caractères maximum).' };
  let promo = null, dlc = false, carte = false;
  if (annot !== null) {
    const a = lireAnnotation(annot);
    if (a.erreur) return { ok: false, erreur: a.erreur };
    promo = a.promo; dlc = a.dlc; carte = a.carte;
  }
  return { ok: true, nom, qte, prix, promo, dlc, carte };
}

// --- Recherche dans les habituels ---------------------------------------------

// Cherche un habituel dont le nom ou un libellé de ticket est EXACTEMENT le texte (accents et casse ignorés).
function trouverExact(habituels, nom) {
  const c = OUTILS.comparable(nom);
  return habituels.find(h => OUTILS.comparable(h.nom) === c || h.libelles_ticket.some(l => OUTILS.comparable(l) === c)) || null;
}

// Partie « nom » d'une saisie en cours de frappe (sans prix, quantité ni parenthèse)
function nomPartiel(texte) {
  const avant = String(texte).split('(')[0];
  return avant.replace(/\s+(?:\d+(?:[.,]\d+)?\s*[x×]\s*)?\d[\d.,]*\s*€?\s*$/i, '').trim();
}

// Suggestions pendant la frappe : noms qui commencent par le texte, puis mots qui commencent, puis contenant.
function suggestions(habituels, texte, max) {
  const q = OUTILS.comparable(nomPartiel(texte));
  if (!q) return [];
  const notes = [];
  for (const h of habituels) {
    const noms = [OUTILS.comparable(h.nom), ...h.libelles_ticket.map(OUTILS.comparable)];
    let note = null;
    for (const n of noms) {
      let k = null;
      if (n.startsWith(q)) k = 0;
      else if (n.split(' ').some(mot => mot.startsWith(q))) k = 1;
      else if (n.includes(q)) k = 2;
      if (k !== null && (note === null || k < note)) note = k;
    }
    if (note !== null) notes.push({ h, note });
  }
  notes.sort((a, b) => a.note - b.note || a.h.nom.localeCompare(b.h.nom, 'fr'));
  return notes.slice(0, max || 8).map(x => x.h);
}

// --- Modification de la course en cours ------------------------------------------

const copier = x => JSON.parse(JSON.stringify(x));

function idLibreHabituel(habituels) {
  const ids = new Set(habituels.map(h => h.id));
  let n = ids.size + 1;
  while (ids.has('h' + n)) n++;
  return 'h' + n;
}

// Mémorise un prix vu en rayon dans l'habituel (daté du jour), sauf DLC courte : ce prix est celui d'un paquet
function majPrixHabituel(d, habituelId, prix, dlc, aujourdhui) {
  if (dlc) return;
  const h = d.habituels.find(x => x.id === habituelId);
  if (h && h.prix_rayon !== prix) { h.prix_rayon = prix; h.prix_date = aujourdhui; }
}

function ajouterLigne(d, habituelId, qte, prix, promo, dlc, aujourdhui) {
  if (!d.course_en_cours) d.course_en_cours = { date: aujourdhui, panier: [] };
  const panier = d.course_en_cours.panier;
  // Même produit, même prix, même promo : on augmente la quantité plutôt que d'empiler des lignes identiques
  const cle = JSON.stringify(promo);
  const meme = dlc ? null : panier.find(l => l.habituel_id === habituelId && !l.dlc_courte && l.prix_rayon === prix && JSON.stringify(l.promo) === cle);
  if (meme) {
    const somme = Math.round((meme.qte + qte) * 1000) / 1000;
    if (somme > QTE_MAX) return false;
    meme.qte = somme;
  } else {
    if (panier.length >= 1000) return false;
    panier.push({ habituel_id: habituelId, qte, prix_rayon: prix, dlc_courte: dlc, promo });
  }
  return true;
}

// Vérifie qu'une quantité convient à l'unité du produit (entière pour une pièce)
function qteValide(qte, unite) {
  return Number.isFinite(qte) && qte > 0 && qte <= QTE_MAX && (unite === 'kg' || Number.isInteger(qte));
}

// Ajoute un produit HABITUEL à la course. lect = résultat de lireSaisie().
// Prix non précisé = prix rayon de l'habituel ; prix différent = mémorisé dans l'habituel (sauf DLC courte).
function ajouterProduit(donnees, habituelId, lect, aujourdhui) {
  const d = copier(donnees);
  const h = d.habituels.find(x => x.id === habituelId);
  if (!h) return { ok: false, erreur: 'Produit introuvable.' };
  const qte = lect.qte === null ? 1 : lect.qte;
  if (!qteValide(qte, h.unite)) return { ok: false, erreur: 'Quantité invalide : un nombre entier pour ce produit.' };
  if (h.unite === 'kg' && lect.promo && lect.promo.type === '2eme_remise') return { ok: false, erreur: '« 2e à -X % » n\'a pas de sens pour un produit au kilo : utilise une remise immédiate.' };
  const prix = lect.prix === null ? h.prix_rayon : lect.prix;
  if (prix <= 0) return { ok: false, erreur: 'Ce produit n\'a pas de prix : précise-le, par exemple « ' + h.nom + ' 1,98 ».' };
  if (!ajouterLigne(d, h.id, qte, prix, lect.promo, lect.dlc, aujourdhui)) return { ok: false, erreur: 'Limite atteinte (quantité ou nombre de lignes).' };
  if (lect.prix !== null) majPrixHabituel(d, h.id, prix, lect.dlc, aujourdhui);
  return { ok: true, donnees: d };
}

// Crée un NOUVEAU produit habituel (pièce, sans rayon) et l'ajoute à la course. lect.prix est obligatoire.
function creerEtAjouter(donnees, lect, aujourdhui) {
  const d = copier(donnees);
  const nom = lect.nom.charAt(0).toUpperCase() + lect.nom.slice(1);
  if (lect.prix === null || lect.prix <= 0) return { ok: false, erreur: 'Le prix est obligatoire pour un nouveau produit.' };
  if (trouverExact(d.habituels, nom)) return { ok: false, erreur: 'Ce produit existe déjà : choisis-le dans les suggestions.' };
  const qte = lect.qte === null ? 1 : lect.qte;
  if (!qteValide(qte, 'piece')) return { ok: false, erreur: 'Quantité invalide : un nombre entier.' };
  const id = idLibreHabituel(d.habituels);
  d.habituels.push({ id, nom, libelles_ticket: [], unite: 'piece', rayon: '', prix_rayon: lect.prix, prix_date: aujourdhui });
  if (!ajouterLigne(d, id, qte, lect.prix, lect.promo, lect.dlc, aujourdhui)) return { ok: false, erreur: 'Limite atteinte (nombre de lignes).' };
  return { ok: true, donnees: d };
}

// Lit les champs de la feuille « ligne » (textes saisis) : { ok, prix, qte, promo, dlc } ou { ok: false, erreur }.
// champs = { prix, qte, promo: 'none'|'2eme_remise'|'remise_pct', pct, dlc }
function lireChamps(champs) {
  const prix = OUTILS.prixEnCentimes(champs.prix);
  if (prix === null) return { ok: false, erreur: 'Prix invalide : écris par exemple 1,98 (supérieur à 0).' };
  const qte = Number(String(champs.qte).trim().replace(',', '.'));
  if (!(qte > 0 && qte <= QTE_MAX)) return { ok: false, erreur: 'Quantité invalide : un nombre supérieur à 0.' };
  let promo = null;
  if (champs.promo === '2eme_remise' || champs.promo === 'remise_pct') {
    const pct = Number(String(champs.pct).trim());
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return { ok: false, erreur: 'Le pourcentage doit être un nombre entier entre 1 et 100.' };
    promo = { type: champs.promo, pct };
  } else if (champs.promo !== 'none') {
    return { ok: false, erreur: 'Promo invalide.' };
  }
  return { ok: true, prix, qte, promo, dlc: !!champs.dlc };
}

// Modifie une ligne de la course en cours.
function modifierLigne(donnees, index, champs, aujourdhui) {
  const d = copier(donnees);
  const c = d.course_en_cours;
  if (!c || !c.panier[index]) return { ok: false, erreur: 'Ligne introuvable.' };
  const l = c.panier[index];
  const h = d.habituels.find(x => x.id === l.habituel_id);
  if (!h) return { ok: false, erreur: 'Produit introuvable.' };
  const lu = lireChamps(champs);
  if (!lu.ok) return lu;
  if (!qteValide(lu.qte, h.unite)) return { ok: false, erreur: 'Quantité invalide : un nombre entier supérieur à 0 pour ce produit.' };
  if (h.unite === 'kg' && lu.promo && lu.promo.type === '2eme_remise') return { ok: false, erreur: '« 2e à -X % » n\'a pas de sens pour un produit au kilo : utilise une remise immédiate.' };
  const ancienPrix = l.prix_rayon;
  l.prix_rayon = lu.prix; l.qte = lu.qte; l.promo = lu.promo; l.dlc_courte = lu.dlc;
  // Compare à l'ancien prix de la LIGNE : changer seulement la quantité ne doit pas toucher le prix habituel
  if (lu.prix !== ancienPrix) majPrixHabituel(d, h.id, lu.prix, lu.dlc, aujourdhui);
  return { ok: true, donnees: d };
}

// Quantité +1 / -1 (au kilo : par 0,1). Ne descend pas sous le minimum : la suppression se fait dans la fiche de la ligne.
function changerQte(donnees, index, sens) {
  const d = copier(donnees);
  const c = d.course_en_cours;
  if (!c || !c.panier[index]) return { ok: false, erreur: 'Ligne introuvable.' };
  const l = c.panier[index];
  const h = d.habituels.find(x => x.id === l.habituel_id);
  const pas = h && h.unite === 'kg' ? 0.1 : 1;
  const depart = pas === 1 ? Math.round(l.qte) : l.qte; // pièce : toujours un nombre entier
  const q = Math.round((depart + sens * pas) * 1000) / 1000;
  if (q < pas - 1e-9) return { ok: false, erreur: '' };
  if (q > QTE_MAX) return { ok: false, erreur: 'Quantité maximale atteinte.' };
  l.qte = q;
  return { ok: true, donnees: d };
}

function supprimerLigne(donnees, index) {
  const d = copier(donnees);
  const c = d.course_en_cours;
  if (!c || !c.panier[index]) return { ok: false, erreur: 'Ligne introuvable.' };
  c.panier.splice(index, 1);
  if (c.panier.length === 0) delete d.course_en_cours;
  return { ok: true, donnees: d };
}

// Range la course en cours dans l'historique (sans ticket : la comparaison avec le ticket viendra plus tard)
function terminerCourse(donnees) {
  const d = copier(donnees);
  const c = d.course_en_cours;
  if (!c || c.panier.length === 0) return { ok: false, erreur: 'Ajoute au moins un produit avant de terminer.' };
  d.courses.push({ date: c.date, panier: c.panier, ticket: null });
  delete d.course_en_cours;
  return { ok: true, donnees: d };
}

function abandonnerCourse(donnees) {
  const d = copier(donnees);
  delete d.course_en_cours;
  return { ok: true, donnees: d };
}

if (typeof module !== 'undefined') {
  module.exports = {
    remiseLigne, totalLigne, totalCourse, nbArticles, brutLigne, etiquettePromo, lireAnnotation, lireSaisie,
    lireChamps, trouverExact, nomPartiel, suggestions, ajouterProduit, creerEtAjouter, modifierLigne, changerQte,
    supprimerLigne, terminerCourse, abandonnerCourse, divHaut
  };
}
