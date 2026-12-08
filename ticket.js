'use strict';

// ============================================================================
// Analyse d'un ticket de caisse collé en texte.
// Fichier « pur » : il ne touche ni à l'écran ni au stockage. On lui donne du texte,
// il rend un résultat. C'est ce qui permet de le tester sans iPhone.
// Tous les prix sont des centimes entiers (979 = 9,79 €) : jamais de nombres à virgule.
// ============================================================================

const MAX_LIGNES = 2000;     // garde-fou : un ticket normal en a une centaine
const MAX_LIGNE = 300;       // une ligne plus longue n'est pas un article (et évite une analyse très lente)
const MAX_LIBELLE = 100;     // même limite que le contrôle des habituels (donnees.js)

// « -4,90 » ou « 9.79 » -> centimes (entier). Renvoie null si ce n'est pas un montant.
function enCentimes(texte) {
  const m = /^(-?)(\d{1,5})[.,](\d{2})$/.exec(texte);
  if (!m) return null;
  const c = Number(m[2]) * 100 + Number(m[3]);
  return m[1] ? -c : c;
}

// Pour comparer deux libellés sans être gêné par les majuscules ou les espaces doubles
function normaliser(s) {
  return String(s).toUpperCase().replace(/\s+/g, ' ').trim();
}

// Une ligne article ou remise : [*] libellé  montant  [lettre A/B]
//   - « * » devant : sens inconnu, ignoré
//   - lettre à la fin : TVA probable, ignorée
const LIGNE = /^\s*\*?\s*(\S.*?)\s+(-?\d{1,5}[.,]\d{2})\s*(?:€|EUR)?\s*(?:[A-Z])?\s*$/;
const MONTANT = /-?\d{1,5}[.,]\d{2}/g;

function analyserTicket(texte) {
  const res = { lignes: [], remises: [], total: null, somme: 0, ecart: null, ignorees: [], produits: [], avertissements: [] };
  const brutes = String(texte).split(/\r?\n/);
  if (brutes.length > MAX_LIGNES) {
    res.avertissements.push('Texte trop long (plus de ' + MAX_LIGNES + ' lignes) : colle uniquement le ticket.');
    return res;
  }

  // 1. Lecture ligne par ligne, jusqu'à la ligne « MONTANT DU »
  for (const brute of brutes) {
    const ligne = brute.trim().slice(0, MAX_LIGNE);
    if (!ligne) continue;
    if (/MONTANT\s+DU/i.test(ligne)) {
      const montants = ligne.match(MONTANT);
      if (montants) res.total = enCentimes(montants[montants.length - 1]);
      break; // tout ce qui suit (paiement, TVA...) ne nous intéresse pas
    }
    const m = brute.trim().length > MAX_LIGNE ? null : LIGNE.exec(ligne);
    const prix = m ? enCentimes(m[2]) : null;
    const libelle = m ? m[1].trim() : '';
    if (!m || prix === null || libelle.length > MAX_LIBELLE) { res.ignorees.push(ligne); continue; }
    res.lignes.push({ libelle, prix, dc: /^DC-/i.test(libelle), annule: false });
  }

  // 2. Séparer remises (négatif avec « % ») et annulations (négatif identique à un article)
  const positives = res.lignes.filter(l => l.prix > 0);
  const negatives = res.lignes.filter(l => l.prix < 0);
  const reste = [];
  for (const n of negatives) {
    if (/\d\s*%/.test(n.libelle)) { reste.push(n); continue; }
    const cle = normaliser(n.libelle);
    const paire = positives.find(p => !p.annule && p.prix === -n.prix && normaliser(p.libelle) === cle);
    if (paire) { paire.annule = true; n.annule = true; } else reste.push(n);
  }
  // Un négatif sans « % » ni article correspondant est traité comme une remise : le contrôle de la somme le dira
  res.remises = reste.map(r => ({ libelle: r.libelle, montant: r.prix }));
  res.lignes = res.lignes.filter(l => !reste.includes(l));

  // 3. Contrôle : lignes (annulations comprises) + remises = MONTANT DU
  res.somme = res.lignes.reduce((s, l) => s + l.prix, 0) + res.remises.reduce((s, r) => s + r.montant, 0);
  if (res.total === null) res.avertissements.push('Ligne « MONTANT DU » introuvable : le ticket est peut-être coupé trop tôt.');
  else res.ecart = res.somme - res.total;

  // 4. Produits distincts : hors DC- et hors annulés. Prix retenu = le plus fréquent (le dernier en cas d'égalité).
  const groupes = new Map();
  for (const l of res.lignes) {
    if (l.dc || l.annule || l.prix <= 0) continue;
    const cle = normaliser(l.libelle);
    if (!groupes.has(cle)) groupes.set(cle, { libelle: l.libelle, prix: new Map() });
    const g = groupes.get(cle);
    g.prix.set(l.prix, (g.prix.get(l.prix) || 0) + 1);
  }
  for (const g of groupes.values()) {
    let best = null, nb = 0, total = 0;
    for (const [p, n] of g.prix) { total += n; if (n >= nb) { best = p; nb = n; } }
    res.produits.push({ libelle: g.libelle, prix: best, nb: total, plusieursPrix: g.prix.size > 1 });
  }
  return res;
}

// Compare les produits du ticket aux habituels déjà connus, selon la date saisie du ticket.
// etat : nouveau | identique (rien à faire) | change (prix différent) | ancien (ticket plus vieux que le prix connu)
function comparer(produits, habituels, dateTicket) {
  const index = new Map();
  for (const h of habituels) {
    index.set(normaliser(h.nom), h);
    for (const l of h.libelles_ticket) index.set(normaliser(l), h);
  }
  return produits.map(p => {
    const h = index.get(normaliser(p.libelle));
    const ligne = { libelle: p.libelle, prix: p.prix, nb: p.nb, plusieursPrix: p.plusieursPrix, hId: h ? h.id : null, ancienPrix: h ? h.prix_rayon : null, etat: 'nouveau' };
    if (h) {
      if (h.prix_rayon === p.prix) {
        ligne.etat = 'identique';
        // Prix identique mais ticket plus récent (ou prix jamais daté) : on rafraîchit seulement la date
        ligne.rafraichir = !h.prix_date || dateTicket > h.prix_date;
      } else if (h.prix_date && dateTicket < h.prix_date) ligne.etat = 'ancien';
      else ligne.etat = 'change';
    }
    ligne.cochable = ligne.etat === 'nouveau' || ligne.etat === 'change' || (ligne.etat === 'identique' && ligne.rafraichir === true);
    ligne.coche = ligne.cochable;
    return ligne;
  });
}

// Prochain identifiant libre : h1, h2, ... (jamais un identifiant déjà pris)
function idLibre(ids) {
  let n = ids.size + 1;
  while (ids.has('h' + n)) n++;
  return 'h' + n;
}

// Applique les lignes cochées à une COPIE des habituels. Renvoie la copie.
function appliquer(habituels, lignes, dateTicket) {
  const copie = JSON.parse(JSON.stringify(habituels));
  const ids = new Set(copie.map(h => h.id));
  for (const l of lignes) {
    if (!l.coche || !l.cochable) continue;
    if (l.etat === 'nouveau') {
      const id = idLibre(ids);
      ids.add(id);
      copie.push({ id, nom: l.libelle, libelles_ticket: [l.libelle], unite: 'piece', rayon: '', prix_rayon: l.prix, prix_date: dateTicket });
    } else if (l.etat === 'identique') {
      const h = copie.find(x => x.id === l.hId);
      if (h) h.prix_date = dateTicket;
    } else if (l.etat === 'change') {
      const h = copie.find(x => x.id === l.hId);
      if (!h) continue;
      h.prix_rayon = l.prix;
      h.prix_date = dateTicket;
      if (!h.libelles_ticket.some(x => normaliser(x) === normaliser(l.libelle)) && h.libelles_ticket.length < 20) h.libelles_ticket.push(l.libelle);
    }
  }
  return copie;
}

if (typeof module !== 'undefined') {
  module.exports = { analyserTicket, comparer, appliquer, enCentimes, normaliser };
}
