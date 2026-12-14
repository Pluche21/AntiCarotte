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
// Article vendu en plusieurs exemplaires sur UNE ligne, le libellé étant sur la ligne d'avant :
//   KIWI VERT PIECE
//   4 X 0,59 EUR 2,36 EUR A     (quantité X prix unitaire, puis total de la ligne)
const LIGNE_QTE = /^(\d{1,3})\s*X\s*(\d{1,5}[.,]\d{2})\s*(?:€|EUR)\s+(\d{1,5}[.,]\d{2})\s*(?:€|EUR)?\s*(?:[A-Z])?$/i;

// v1.4 : produit pesé, sur 2 lignes (format confirmé le 14/12) :
//   CITRON JAUNE VRAC
//   0,352 kg X 3,99EURO/kg 1,40 EUR A     (poids X prix au kg, puis montant arrondi au centime le plus proche)
const LIGNE_KG = /^(\d{1,3}(?:[.,]\d{1,3})?)\s*KG\s*X\s*(\d{1,5}[.,]\d{2})\s*(?:€|EUR|EURO|EUROS)?\s*\/\s*KG\s+(\d{1,5}[.,]\d{2})\s*(?:€|EUR)?\s*(?:[A-Z])?$/i;

// « 0,352 » -> 352 (grammes, entier)
function enGrammes(texte) {
  const m = /^(\d{1,3})(?:[.,](\d{1,3}))?$/.exec(texte); // « 1 » (pesée pile d'un kilo, par précaution) = 1000 g
  return m ? Number(m[1]) * 1000 + Number((m[2] || '0').padEnd(3, '0')) : null;
}
// Montant attendu pour un poids (g) et un prix au kg (centimes), arrondi au centime le plus proche (calcul en entiers)
function montantPese(grammes, prixKg) { return Math.floor((grammes * prixKg + 500) / 1000); }

// Mots qui ouvrent la partie « paiement » du ticket (après le dernier MONTANT DU)
const FIN_TICKET = /^(BON\b|BA\s|CB\b|REMISE\s+FIDELITE|REPRISE|ESPECES|A\s+RENDRE|NOMBRE|TOTAL\s+ELIGIBLE|VIREMENT|CHEQUE)/i;

// options.suite = true (étape 7) : un ticket peut être corrigé APRÈS un premier « MONTANT DU »
// (article ajouté ou annulé à la caisse, puis nouveau « MONTANT DU »). On continue alors la lecture
// jusqu'à la partie paiement, et le DERNIER « MONTANT DU » fait foi.
// Sans option (import des étapes 4 à 6) : on s'arrête au premier « MONTANT DU », comme avant.
function analyserTicket(texte, options) {
  const suite = !!(options && options.suite);
  const res = { lignes: [], remises: [], total: null, somme: 0, ecart: null, ignorees: [], produits: [], avertissements: [] };
  const brutes = String(texte).split(/\r?\n/);
  if (brutes.length > MAX_LIGNES) {
    res.avertissements.push('Texte trop long (plus de ' + MAX_LIGNES + ' lignes) : colle uniquement le ticket.');
    return res;
  }

  // 1. Lecture ligne par ligne, jusqu'à la ligne « MONTANT DU »
  let derniere = null; // (mode suite) où en était la lecture au dernier « MONTANT DU »
  let precedente = null; // dernière ligne non reconnue (peut être le libellé d'une ligne « 4 X 0,59 EUR 2,36 EUR »)
  for (const brute of brutes) {
    const ligne = brute.trim().slice(0, MAX_LIGNE);
    if (!ligne) continue;
    if (/MONTANT\s+DU/i.test(ligne)) {
      const montants = ligne.match(MONTANT);
      if (montants) res.total = enCentimes(montants[montants.length - 1]);
      if (!suite) break; // tout ce qui suit (paiement, TVA...) ne nous intéresse pas
      derniere = { l: res.lignes.length, i: res.ignorees.length };
      continue;
    }
    if (suite && res.total !== null && FIN_TICKET.test(ligne)) break; // début de la partie paiement
    const k = brute.trim().length > MAX_LIGNE ? null : LIGNE_KG.exec(ligne);
    if (k && res.ignorees.length && res.ignorees[res.ignorees.length - 1] === precedente) {
      const poids = enGrammes(k[1]), prixKg = enCentimes(k[2]), prixTotal = enCentimes(k[3]);
      if (poids && prixKg !== null && prixTotal !== null && precedente.length <= MAX_LIBELLE) {
        res.ignorees.pop(); // la ligne du dessus est le libellé du produit pesé
        const lib = precedente.replace(/^\*\s*/, '');
        res.lignes.push({ libelle: lib, prix: prixTotal, dc: /^DC-/i.test(lib), annule: false, poids, prixKg });
        if (montantPese(poids, prixKg) !== prixTotal) res.avertissements.push('« ' + lib + ' » : ' + k[1] + ' kg x ' + k[2] + ' €/kg ne fait pas ' + k[3] + ' €.');
        precedente = null;
        continue;
      }
    }
    const q = brute.trim().length > MAX_LIGNE ? null : LIGNE_QTE.exec(ligne);
    if (q && res.ignorees.length && res.ignorees[res.ignorees.length - 1] === precedente) {
      const unitaire = enCentimes(q[2]), prixTotal = enCentimes(q[3]), qte = Number(q[1]);
      if (unitaire !== null && prixTotal !== null && qte > 0 && precedente.length <= MAX_LIBELLE) {
        res.ignorees.pop(); // la ligne du dessus n'était pas « non reconnue » : c'est le libellé
        const lib = precedente.replace(/^\*\s*/, '');
        res.lignes.push({ libelle: lib, prix: prixTotal, dc: /^DC-/i.test(lib), annule: false, qte, unitaire });
        if (qte * unitaire !== prixTotal) res.avertissements.push('« ' + lib + ' » : ' + qte + ' x ' + q[2] + ' ne fait pas ' + q[3] + ' : vérifie cette ligne.');
        precedente = null;
        continue;
      }
    }
    const m = brute.trim().length > MAX_LIGNE ? null : LIGNE.exec(ligne);
    const prix = m ? enCentimes(m[2]) : null;
    const libelle = m ? m[1].trim() : '';
    if (!m || prix === null || libelle.length > MAX_LIBELLE) { res.ignorees.push(ligne); precedente = ligne; continue; }
    precedente = null;
    res.lignes.push({ libelle: libelle.replace(/\s*=$/, ''), prix, dc: /^DC-/i.test(libelle), annule: false });
  }

  // Mode suite : tout ce qui suit le DERNIER « MONTANT DU » (paiement, TVA, fidélité...) est jeté, quel que soit son vocabulaire
  if (suite && derniere) { res.lignes.length = derniere.l; res.ignorees.length = derniere.i; }

  // 2. Séparer remises (négatif avec « % ») et annulations (négatif identique à un article)
  const positives = res.lignes.filter(l => l.prix > 0);
  const negatives = res.lignes.filter(l => l.prix < 0);
  const reste = [];
  for (const n of negatives) {
    if (/\d\s*%/.test(n.libelle)) { reste.push(n); continue; }
    const cle = normaliser(n.libelle);
    const paire = positives.find(p => !p.annule && p.prix === -n.prix && normaliser(p.libelle) === cle);
    if (paire) { paire.annule = true; n.annule = true; continue; }
    // Annulation d'UN exemplaire d'une ligne « N X prix » : le négatif vaut le prix unitaire
    const lot = positives.find(p => !p.annule && p.qte > 1 && (p.qteAnnulee || 0) < p.qte && p.unitaire === -n.prix && normaliser(p.libelle) === cle);
    if (lot) { lot.qteAnnulee = (lot.qteAnnulee || 0) + 1; n.annule = true; } else reste.push(n);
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
    // prix d'un exemplaire ; produit pesé : prix au kg
    const unite = l.prixKg !== undefined ? l.prixKg : l.unitaire !== undefined ? l.unitaire : l.prix;
    const exemplaires = l.qte || 1;
    if (!groupes.has(cle)) groupes.set(cle, { libelle: l.libelle, prix: new Map(), kg: false });
    const g = groupes.get(cle);
    if (l.prixKg !== undefined) g.kg = true;
    g.prix.set(unite, (g.prix.get(unite) || 0) + exemplaires);
  }
  for (const g of groupes.values()) {
    let best = null, nb = 0, total = 0;
    for (const [p, n] of g.prix) { total += n; if (n >= nb) { best = p; nb = n; } }
    res.produits.push({ libelle: g.libelle, prix: best, nb: total, plusieursPrix: g.prix.size > 1, kg: g.kg });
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
    const ligne = { libelle: p.libelle, prix: p.prix, nb: p.nb, plusieursPrix: p.plusieursPrix, kg: !!p.kg, hId: h ? h.id : null, ancienPrix: h ? h.prix_rayon : null, etat: 'nouveau' };
    // Un produit pesé sur le ticket alors qu'il est noté « à la pièce » : son prix est à mettre à jour (au kg)
    if (h && p.kg && h.unite !== 'kg') { ligne.etat = 'change'; ligne.cochable = ligne.coche = true; return ligne; }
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

// Nom lisible pour un nouveau produit : « PAT EMMENTAL RAPE ZI » -> « Pat emmental rape zi ».
// Le libellé d'origine reste dans libelles_ticket (c'est lui qui sert à reconnaître le produit sur le ticket).
function nomLisible(libelle) {
  const t = String(libelle).replace(/^\*\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(libelle);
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
      copie.push({ id, nom: nomLisible(l.libelle), libelles_ticket: [l.libelle], unite: l.kg ? 'kg' : 'piece', rayon: '', prix_rayon: l.prix, prix_date: dateTicket });
    } else if (l.etat === 'identique') {
      const h = copie.find(x => x.id === l.hId);
      if (h) h.prix_date = dateTicket;
    } else if (l.etat === 'change') {
      const h = copie.find(x => x.id === l.hId);
      if (!h) continue;
      h.prix_rayon = l.prix;
      h.prix_date = dateTicket;
      if (l.kg) h.unite = 'kg';
      if (!h.libelles_ticket.some(x => normaliser(x) === normaliser(l.libelle)) && h.libelles_ticket.length < 20) h.libelles_ticket.push(l.libelle);
    }
  }
  return copie;
}

if (typeof module !== 'undefined') {
  module.exports = { analyserTicket, comparer, appliquer, enCentimes, normaliser, nomLisible, montantPese };
}
