'use strict';

// ============================================================================
// Données de l'app : format v2, stockage, contrôle (validation).
// Fichier séparé de app.js : ici, rien ne touche à l'écran. Plus simple à tester et à relire.
// ============================================================================

// Clés du stockage de Safari (localStorage). Préfixe « anticarotte: » obligatoire :
// tous les sites github.io d'un même compte partagent le même stockage.
const CLE_DONNEES = 'anticarotte:donnees';
const CLE_SAUVEGARDE = 'anticarotte:derniere-sauvegarde';
const CLE_SECOURS = 'anticarotte:donnees-avant-remplacement';

const MAX_PRIX = 10000000; // 100 000,00 € en centimes : garde-fou contre les valeurs absurdes

function donneesVides() {
  return { version: 2, habituels: [], courses: [] };
}

// Exemple 100 % fictif pour tester la sauvegarde. Prix en centimes entiers.
// Cohérent avec la règle du schéma : remise 2e à -50 % = 249 x 50 / 100 = 124,5 -> arrondi SUPÉRIEUR = 125.
// Total = 249 + 249 + 1099 - 125 = 1472.
function exempleFictif() {
  return {
    version: 2,
    habituels: [
      { id: 'h1', nom: 'Produit A', libelles_ticket: ['PRODUIT A 1KG'], unite: 'piece', rayon: 'Rayon 1', prix_rayon: 249 },
      { id: 'h2', nom: 'Produit B', libelles_ticket: [], unite: 'piece', rayon: 'Rayon 2', prix_rayon: 1099 },
      { id: 'h3', nom: 'Produit C', libelles_ticket: [], unite: 'kg', rayon: 'Rayon 1', prix_rayon: 89 }
    ],
    courses: [{
      date: '2026-01-15',
      panier: [
        { habituel_id: 'h1', qte: 2, prix_rayon: 249, dlc_courte: false, promo: { type: '2eme_remise', pct: 50 } },
        { habituel_id: 'h2', qte: 1, prix_rayon: 1099, dlc_courte: false, promo: null }
      ],
      ticket: {
        lignes: [
          { libelle: 'PRODUIT A 1KG', prix: 249 },
          { libelle: 'PRODUIT A 1KG', prix: 249 },
          { libelle: 'PRODUIT B', prix: 1099 }
        ],
        remises: [{ libelle: '2EME A -50% PRODUIT A', montant: -125 }],
        total: 1472
      }
    }]
  };
}

// --- Petits contrôleurs réutilisables ---------------------------------------
const estTexte = (v, max, minLong) => typeof v === 'string' && v.length >= (minLong === undefined ? 0 : minLong) && v.length <= max;
const estCentimes = (v, negatifOk) => Number.isSafeInteger(v) && Math.abs(v) <= MAX_PRIX && (negatifOk || v >= 0);

// Date réelle au format AAAA-MM-JJ (refuse « 2026-02-31 »)
function dateValide(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [a, m, j] = s.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j;
}

function validerHabituel(h) {
  if (!h || typeof h !== 'object') return null;
  if (!estTexte(h.id, 50, 1) || !estTexte(h.nom, 200, 1) || !estCentimes(h.prix_rayon, false)) return null;
  const libelles = h.libelles_ticket === undefined ? [] : h.libelles_ticket;
  if (!Array.isArray(libelles) || libelles.length > 20 || !libelles.every(l => estTexte(l, 100, 1))) return null;
  const unite = h.unite === undefined ? 'piece' : h.unite;
  if (unite !== 'piece' && unite !== 'kg') return null;
  const rayon = h.rayon === undefined ? '' : h.rayon;
  if (!estTexte(rayon, 100)) return null;
  // prix_date (facultatif) : date du ticket d'où vient le prix. Sert à garder le prix du ticket le plus récent.
  if (h.prix_date !== undefined && h.prix_date !== null && !dateValide(h.prix_date)) return null;
  const sortie = { id: h.id, nom: h.nom, libelles_ticket: libelles.slice(), unite, rayon, prix_rayon: h.prix_rayon };
  if (typeof h.prix_date === 'string') sortie.prix_date = h.prix_date;
  return sortie;
}

function validerPromo(p) {
  if (p === undefined || p === null) return null;
  if (typeof p !== 'object') return undefined; // undefined = invalide (null = « pas de promo », valide)
  if ((p.type !== '2eme_remise' && p.type !== 'remise_pct') || !Number.isInteger(p.pct) || p.pct < 1 || p.pct > 100) return undefined;
  return { type: p.type, pct: p.pct };
}

function validerLignePanier(l) {
  if (!l || typeof l !== 'object') return null;
  if (!estTexte(l.habituel_id, 50, 1) || !estCentimes(l.prix_rayon, false)) return null;
  // v1.4 : unité de la ligne (facultative ; absente = unité du produit). Au kilo, qte = poids en kg, 0 = poids inconnu.
  if (l.unite !== undefined && l.unite !== 'piece' && l.unite !== 'kg') return null;
  // Quantité : nombre fini > 0 (décimal permis pour un produit au kilo ; 0 seulement pour une pesée sans poids noté)
  if (typeof l.qte !== 'number' || !Number.isFinite(l.qte) || l.qte < 0 || l.qte > 10000 || (l.qte === 0 && l.unite !== 'kg')) return null;
  const dlc = l.dlc_courte === undefined ? false : l.dlc_courte;
  if (typeof dlc !== 'boolean') return null;
  const promo = validerPromo(l.promo);
  if (promo === undefined) return null;
  const sortie = { habituel_id: l.habituel_id, qte: l.qte, prix_rayon: l.prix_rayon, dlc_courte: dlc, promo };
  if (l.unite !== undefined) sortie.unite = l.unite;
  return sortie;
}

function validerTicket(t) {
  if (t === undefined || t === null) return null;
  if (typeof t !== 'object' || !Array.isArray(t.lignes) || !Array.isArray(t.remises)) return undefined;
  if (t.lignes.length > 1000 || t.remises.length > 1000) return undefined;
  if (!estCentimes(t.total, true)) return undefined;
  const lignes = [], remises = [];
  for (const l of t.lignes) {
    if (!l || typeof l !== 'object' || !estTexte(l.libelle, 200, 1) || !estCentimes(l.prix, true)) return undefined; // négatif permis : annulation
    const v = { libelle: l.libelle, prix: l.prix };
    // v1.4 : produit pesé (facultatif) : poids en grammes et prix au kg en centimes, lus sur le ticket
    if (l.poids !== undefined || l.prix_kg !== undefined) {
      if (!Number.isSafeInteger(l.poids) || l.poids <= 0 || l.poids > 999999 || !estCentimes(l.prix_kg, false)) return undefined;
      v.poids = l.poids; v.prix_kg = l.prix_kg;
    }
    lignes.push(v);
  }
  for (const r of t.remises) {
    if (!r || typeof r !== 'object' || !estTexte(r.libelle, 200, 1) || !estCentimes(r.montant, true)) return undefined;
    remises.push({ libelle: r.libelle, montant: r.montant });
  }
  return { lignes, remises, total: t.total };
}

// Étape 7 : décisions de l'utilisateur sur les écarts d'une course (facultatif).
// cle = identifiant stable d'un écart (voir comparaison.js), statut = où en est la réclamation,
// montant = centimes réellement remboursés (seulement pour « rembourse »).
const STATUTS_RECLAMATION = ['a_reclamer', 'pas_ecart', 'rembourse', 'refuse'];
function validerReclamations(r) {
  if (r === undefined || r === null) return [];
  if (!Array.isArray(r) || r.length > 2000) return undefined;
  const sortie = [], vues = new Set();
  for (const x of r) {
    if (!x || typeof x !== 'object' || !estTexte(x.cle, 200, 1) || vues.has(x.cle)) return undefined;
    if (!STATUTS_RECLAMATION.includes(x.statut)) return undefined;
    vues.add(x.cle);
    const v = { cle: x.cle, statut: x.statut };
    if (x.statut === 'rembourse') {
      if (!estCentimes(x.montant, false)) return undefined;
      v.montant = x.montant;
    }
    sortie.push(v);
  }
  return sortie;
}

function validerCourse(c) {
  if (!c || typeof c !== 'object' || !dateValide(c.date)) return null;
  if (!Array.isArray(c.panier) || c.panier.length > 1000) return null;
  const panier = [];
  for (const l of c.panier) {
    const v = validerLignePanier(l);
    if (!v) return null;
    panier.push(v);
  }
  const ticket = validerTicket(c.ticket);
  if (ticket === undefined) return null;
  const reclamations = validerReclamations(c.reclamations);
  if (reclamations === undefined) return null;
  const sortie = { date: c.date, panier, ticket };
  if (reclamations.length) sortie.reclamations = reclamations; // champ facultatif : absent = aucune décision
  return sortie;
}

// v1.4 : une ligne enregistrée avant la v1.4 n'a pas d'unité (elle prenait celle du produit).
// On l'écrit sur la ligne : changer plus tard l'unité d'un produit ne doit pas réinterpréter l'historique.
// Une ligne au poids décimal reste au kilo même si le produit est passé à la pièce.
function figerUnites(panier, habituels) {
  for (const l of panier) {
    if (l.unite !== undefined) continue;
    const h = habituels.find(x => x.id === l.habituel_id);
    l.unite = (h && h.unite === 'kg') || !Number.isInteger(l.qte) ? 'kg' : 'piece';
  }
}

// Contrôle strict d'un objet de données (fichier restauré OU contenu du stockage).
// Renvoie une copie propre, ou null si quoi que ce soit est invalide.
// « Liste blanche » : seuls les champs connus sont recopiés, tout le reste est jeté.
// Un fichier de l'étape 1 (habituels simples, sans « courses ») reste accepté.
// Étape 6 : « course_en_cours » (facultatif) est la course en cours de saisie.
function valider(d) {
  if (!d || typeof d !== 'object' || d.version !== 2 || !Array.isArray(d.habituels)) return null;
  const courses = d.courses === undefined ? [] : d.courses;
  if (!Array.isArray(courses) || d.habituels.length > 5000 || courses.length > 5000) return null;
  const ids = new Set();
  const habituels = [];
  for (const h of d.habituels) {
    const v = validerHabituel(h);
    if (!v || ids.has(v.id)) return null;
    ids.add(v.id);
    habituels.push(v);
  }
  const sortieCourses = [];
  for (const c of courses) {
    const v = validerCourse(c);
    if (!v) return null;
    // Chaque ligne de panier doit pointer vers un habituel existant
    if (!v.panier.every(l => ids.has(l.habituel_id))) return null;
    figerUnites(v.panier, habituels);
    sortieCourses.push(v);
  }
  // Course en cours de saisie (facultative) : même forme qu'une course, sans ticket
  let enCours = null;
  if (d.course_en_cours !== undefined && d.course_en_cours !== null) {
    const v = validerCourse(d.course_en_cours);
    if (!v || !v.panier.every(l => ids.has(l.habituel_id))) return null;
    figerUnites(v.panier, habituels);
    enCours = { date: v.date, panier: v.panier };
  }
  // v1.4 : liste d'envies (facultative). Une envie peut pointer vers un produit (habituel_id) ou pas encore.
  const envies = [];
  if (d.envies !== undefined && d.envies !== null) {
    if (!Array.isArray(d.envies) || d.envies.length > 200) return null;
    const vues = new Set();
    for (const e of d.envies) {
      if (!e || typeof e !== 'object' || !estTexte(e.id, 50, 1) || vues.has(e.id) || !estTexte(e.nom, 200, 1)) return null;
      const prix = e.prix === undefined ? null : e.prix;
      if (prix !== null && (!estCentimes(prix, false) || prix === 0)) return null;
      vues.add(e.id);
      const v = { id: e.id, nom: e.nom, prix };
      if (e.habituel_id !== undefined && e.habituel_id !== null) {
        if (!estTexte(e.habituel_id, 50, 1)) return null;
        if (ids.has(e.habituel_id)) v.habituel_id = e.habituel_id; // produit supprimé depuis : le lien est simplement oublié
      }
      envies.push(v);
    }
  }
  const sortie = { version: 2, habituels, courses: sortieCourses };
  if (enCours) sortie.course_en_cours = enCours;
  if (envies.length) sortie.envies = envies;
  return sortie;
}

// Lecture protégée : si le contenu est illisible, on repart de zéro mais on garde l'ancien texte
// sous une autre clé (rien n'est perdu en silence).
function chargerDonnees() {
  try {
    const brut = localStorage.getItem(CLE_DONNEES);
    if (brut) {
      const v = valider(JSON.parse(brut));
      if (v) return v;
      localStorage.setItem(CLE_DONNEES + '-corrompu', brut);
    }
  } catch (e) { /* stockage inaccessible ou JSON illisible */ }
  return donneesVides();
}

// Renvoie true si l'enregistrement a réussi, false sinon (stockage plein ou bloqué).
function enregistrerDonnees(d) {
  try {
    localStorage.setItem(CLE_DONNEES, JSON.stringify(d));
    return true;
  } catch (e) {
    return false;
  }
}

// Avant de remplacer les données (restauration, exemple, effacement) : on garde l'ancien contenu
// sous une clé de secours. Une seule copie, écrasée à chaque remplacement. Renvoie false si impossible.
function copieDeSecours() {
  try {
    const brut = localStorage.getItem(CLE_DONNEES);
    if (brut) localStorage.setItem(CLE_SECOURS, brut);
    return true;
  } catch (e) { return false; }
}

function effacerDonnees() {
  try { copieDeSecours(); localStorage.removeItem(CLE_DONNEES); localStorage.removeItem(CLE_SAUVEGARDE); return true; } catch (e) { return false; }
}

// Date de la dernière sauvegarde (objet Date) ou null si jamais / illisible
function lireDerniereSauvegarde() {
  try {
    const t = Date.parse(localStorage.getItem(CLE_SAUVEGARDE));
    return Number.isNaN(t) ? null : new Date(t);
  } catch (e) { return null; }
}

function noterSauvegarde() {
  try { localStorage.setItem(CLE_SAUVEGARDE, new Date().toISOString()); } catch (e) { /* ignoré */ }
}

// Nombre de jours entiers écoulés depuis une date (jamais négatif)
function joursDepuis(date, maintenant) {
  return Math.max(0, Math.floor((maintenant - date.getTime()) / 86400000));
}

// Faut-il afficher le rappel ? Seulement s'il y a des données à perdre ET que la dernière
// sauvegarde date d'au moins 7 jours (ou n'existe pas).
function rappelNecessaire(d, derniere, maintenant) {
  if (d.habituels.length === 0 && d.courses.length === 0) return false;
  return derniere === null || joursDepuis(derniere, maintenant) >= 7;
}

if (typeof module !== 'undefined') {
  module.exports = { valider, exempleFictif, donneesVides, rappelNecessaire, joursDepuis, dateValide };
}
