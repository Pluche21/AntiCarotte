'use strict';

// ============================================================================
// Étape 5 : gestion des produits habituels (logique pure, sans écran).
// Séparé de app.js comme ticket.js : plus simple à tester et à relire.
// Aucune fonction ici ne modifie ses arguments : elles renvoient des copies.
// ============================================================================

const PRIX_MAX = 10000000; // 100 000,00 € en centimes (même garde-fou que donnees.js)

// Texte comparable : sans accents, minuscules, espaces simplifiés
function comparable(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

// « 2,49 », « 2.49 », « 2 », « 2,5 € » -> centimes (249, 200, 250). Renvoie null si invalide ou <= 0.
function prixEnCentimes(texte) {
  const t = String(texte).replace(/€/g, '').replace(/\s/g, '');
  const m = /^(\d{1,6})(?:[.,](\d{0,2}))?$/.exec(t);
  if (!m) return null;
  const c = Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0);
  return c > 0 && c <= PRIX_MAX ? c : null;
}

// Centimes -> « 2,49 » (pour pré-remplir le champ de saisie)
function centimesEnTexte(c) {
  return (c / 100).toFixed(2).replace('.', ',');
}

// Rayons déjà utilisés, sans doublon (casse et accents ignorés), triés
function rayonsConnus(habituels) {
  const vus = new Map();
  for (const h of habituels) {
    const r = h.rayon.trim();
    if (r && !vus.has(comparable(r))) vus.set(comparable(r), r);
  }
  return [...vus.values()].sort((a, b) => a.localeCompare(b, 'fr'));
}

// Filtre par recherche (nom ou rayon). Recherche vide = tout.
function filtrer(habituels, recherche) {
  const q = comparable(recherche || '');
  if (!q) return habituels.slice();
  return habituels.filter(h => comparable(h.nom).includes(q) || comparable(h.rayon).includes(q));
}

// Groupes par rayon : « sans rayon » en premier (c'est ce qu'il reste à ranger), puis rayons A-Z ;
// dans chaque groupe, produits A-Z. Renvoie [{ rayon, items }] ; rayon '' = sans rayon.
function grouperParRayon(habituels) {
  const groupes = new Map();
  for (const h of habituels) {
    const cle = comparable(h.rayon);
    if (!groupes.has(cle)) groupes.set(cle, { rayon: h.rayon.trim(), items: [] });
    groupes.get(cle).items.push(h);
  }
  const liste = [...groupes.values()];
  for (const g of liste) g.items.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  liste.sort((a, b) => (a.rayon === '' ? -1 : b.rayon === '' ? 1 : a.rayon.localeCompare(b.rayon, 'fr')));
  return liste;
}

// Modifie un produit. champs = { nom, rayon, unite, prix } (prix = texte saisi).
// Le prix n'est daté (prix_date = aujourdhui) que s'il change : un prix corrigé à la main passe devant
// un ticket plus ancien importé plus tard.
// Renvoie { ok: true, habituels } ou { ok: false, erreur }.
function modifierHabituel(habituels, id, champs, aujourdhui) {
  const copie = JSON.parse(JSON.stringify(habituels));
  const h = copie.find(x => x.id === id);
  if (!h) return { ok: false, erreur: 'Produit introuvable.' };
  const nom = String(champs.nom).trim().replace(/\s+/g, ' ');
  const rayon = String(champs.rayon).trim().replace(/\s+/g, ' ');
  if (nom.length < 1 || nom.length > 200) return { ok: false, erreur: 'Le nom est obligatoire (200 caractères maximum).' };
  if (rayon.length > 100) return { ok: false, erreur: 'Le rayon est trop long (100 caractères maximum).' };
  if (champs.unite !== 'piece' && champs.unite !== 'kg') return { ok: false, erreur: 'Unité invalide.' };
  const prix = prixEnCentimes(champs.prix);
  if (prix === null) return { ok: false, erreur: 'Prix invalide : écris par exemple 2,49 (supérieur à 0).' };
  // Un nom déjà pris par un autre produit (nom ou libellé de ticket) rendrait la reconnaissance ambiguë
  const cle = comparable(nom);
  for (const x of copie) {
    if (x.id === id) continue;
    if (comparable(x.nom) === cle || x.libelles_ticket.some(l => comparable(l) === cle)) {
      return { ok: false, erreur: 'Ce nom est déjà utilisé par « ' + x.nom + ' ».' };
    }
  }
  h.nom = nom;
  h.rayon = rayon;
  h.unite = champs.unite;
  if (prix !== h.prix_rayon) { h.prix_rayon = prix; h.prix_date = aujourdhui; }
  return { ok: true, habituels: copie };
}

// Supprime un produit, sauf s'il apparaît dans une course (la course pointerait vers rien).
// enCours (facultatif) = course en cours de saisie, à protéger de la même façon.
function supprimerHabituel(habituels, courses, id, enCours) {
  if (!habituels.some(x => x.id === id)) return { ok: false, erreur: 'Produit introuvable.' };
  if (enCours && enCours.panier.some(l => l.habituel_id === id)) return { ok: false, erreur: 'Impossible : ce produit est dans la course en cours.' };
  const n = courses.filter(c => c.panier.some(l => l.habituel_id === id)).length;
  if (n > 0) return { ok: false, erreur: 'Impossible : ce produit est dans ' + n + (n > 1 ? ' courses.' : ' course.') };
  return { ok: true, habituels: habituels.filter(x => x.id !== id) };
}

if (typeof module !== 'undefined') {
  module.exports = { prixEnCentimes, centimesEnTexte, rayonsConnus, filtrer, grouperParRayon, modifierHabituel, supprimerHabituel, comparable };
}
