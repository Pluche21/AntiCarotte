'use strict';

// ============================================================================
// Étape 7 : comparaison d'une course avec son ticket de caisse (logique pure, sans écran).
// Même principe que ticket.js, habituels.js et course.js : on donne des données, on reçoit un résultat,
// rien n'est modifié sur place (les fonctions d'écriture travaillent sur une copie).
//
// Le ticket est rangé dans course.ticket = { lignes: [{libelle, prix}], remises: [{libelle, montant}], total }
//   - une ligne PAR EXEMPLAIRE (« 4 X 0,59 » devient 4 lignes), annulations déjà retirées ;
//   - total = dernier « MONTANT DU ».
// Les écarts ne sont JAMAIS stockés : ils sont recalculés à chaque affichage.
// Seules les décisions de l'utilisateur sont stockées : course.reclamations = [{cle, statut, montant?}].
// ============================================================================

// Dans le navigateur ces fonctions viennent des fichiers chargés avant (ticket.js, course.js) ;
// sous Node (tests), on les importe.
const OUTILS_CMP = (typeof module !== 'undefined')
  ? Object.assign({}, require('./ticket.js'), require('./course.js'))
  : { normaliser, remiseLigne, brutLigne, totalCourse, totalLigne };

const STATUTS = ['a_reclamer', 'pas_ecart', 'rembourse', 'refuse'];

const eurosCmp = c => (c / 100).toFixed(2).replace('.', ',') + '\u00a0€';

// --- Préparer le ticket ---------------------------------------------------------

// Résultat de analyserTicket(texte, {suite: true}) -> ticket à ranger dans la course.
// Une ligne par exemplaire ; les lignes annulées (article + son annulation) disparaissent des deux côtés.
function versTicket(analyse) {
  const lignes = [];
  for (const l of analyse.lignes) {
    if (l.annule || l.prix <= 0) continue;
    if (l.qte > 1 && l.unitaire !== undefined) {
      for (let i = 0; i < l.qte - (l.qteAnnulee || 0); i++) lignes.push({ libelle: l.libelle, prix: l.unitaire });
    } else {
      lignes.push({ libelle: l.libelle, prix: l.prix });
    }
  }
  return { lignes, remises: analyse.remises.map(r => ({ libelle: r.libelle, montant: r.montant })), total: analyse.total };
}

// Clé de rapprochement d'un libellé de ticket : sans « * », sans « DC- », sans majuscules ni espaces doubles.
// (Le préfixe DC- dit seulement « DLC courte » : c'est le même produit.)
function cleLibelle(libelle) {
  return OUTILS_CMP.normaliser(String(libelle).replace(/^\*\s*/, '').replace(/^DC-/i, '')).slice(0, 100);
}

// Une ligne facturée puis annulée par une remise de même libellé et de même montant (erreur de caisse
// corrigée : -5,30 € après +5,30 €) ne coûte rien au final : on la retire des deux côtés.
// Renvoie { lignes, remises, annulees: [{libelle, montant}] } ; le ticket d'origine n'est pas modifié.
function nettoyerTicket(ticket) {
  const lignes = ticket.lignes.slice(), remises = [], annulees = [];
  for (const r of ticket.remises) {
    const i = r.montant < 0 ? lignes.findIndex(l => l.prix === -r.montant && cleLibelle(l.libelle) === cleLibelle(r.libelle)) : -1;
    if (i >= 0) { lignes.splice(i, 1); annulees.push({ libelle: r.libelle, montant: -r.montant }); }
    else remises.push(r);
  }
  return { lignes, remises, annulees };
}

// --- Rapprocher les lignes du ticket et les produits de la course ---------------------

// Index « libellé -> identifiant d'habituel ». On remplit d'abord avec tous les habituels, puis les produits
// de la course PAR-DESSUS : si deux produits partagent un libellé, celui de la course gagne.
function indexAlias(habituels, idsCourse) {
  const index = new Map();
  const remplir = h => {
    index.set(cleLibelle(h.nom), h.id);
    for (const l of h.libelles_ticket) index.set(cleLibelle(l), h.id);
  };
  for (const h of habituels) remplir(h);
  for (const h of habituels) if (idsCourse.has(h.id)) remplir(h);
  return index;
}

// manuel : Map (clé de libellé -> {id, libelle}) des choix faits avant enregistrement (facultatif)
function idDuLibelle(libelle, index, manuel) {
  const cle = cleLibelle(libelle);
  if (manuel && manuel.has(cle)) return manuel.get(cle).id;
  return index.get(cle) || null;
}

// Mots (3 lettres ou plus) d'un libellé : « KINDER 4 CONES CLASS » -> KINDER, CONES, CLASS
const motsDe = t => String(t).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').split(' ').filter(m => m.length >= 3 && !/^\d+$/.test(m));
// Deux mots se ressemblent s'ils sont égaux ou si l'un commence par l'autre (au moins 4 lettres : KIND. ~ KINDER)
const memeMot = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

// Produit de la course le plus probable pour un libellé du ticket (ou null).
// prix = liste des prix vus sur le ticket pour ce libellé (un même libellé peut avoir plusieurs prix).
// Points : 1 par mot en commun avec le nom ou un libellé connu du produit ; +1,5 si un des prix est celui noté dans la course ;
// -2 si le produit est déjà entièrement expliqué par d'autres lignes du ticket (l'ajouter ferait un « en trop »).
// Sans mot commun, un prix identique ne suffit que s'il n'y a qu'un seul candidat à ce prix.
function proposition(libelle, prix, produits, couverts) {
  const mots = motsDe(libelle);
  const prixVus = Array.isArray(prix) ? prix : [prix];
  const notes = [];
  for (const h of produits) {
    const miens = [...motsDe(h.nom), ...h.libelles_ticket.flatMap(motsDe)];
    const communs = new Set();
    for (const m of mots) for (const x of miens) if (memeMot(m, x)) communs.add(x);
    const memePrix = h.prixCourse.some(p => prixVus.includes(p));
    const plein = (couverts.get(h.id) || 0) >= h.qteCourse;
    notes.push({ h, mots: communs.size, memePrix, plein, note: communs.size + (memePrix ? 1.5 : 0) - (plein ? 2 : 0) });
  }
  // Candidats : les produits qui ont un mot en commun, plus (s'il est seul) le produit au même prix sans mot commun
  const memePrix = notes.filter(n => n.memePrix && !n.plein);
  const candidats = notes.filter(n => n.mots > 0 || (memePrix.length === 1 && n === memePrix[0]));
  candidats.sort((x, y) => y.note - x.note || y.mots - x.mots);
  return candidats.length ? candidats[0].h.id : null;
}

// Libellés du ticket que l'app ne sait pas relier à un produit DE LA COURSE : l'utilisateur choisit.
// Renvoie [{cle, libelle, nb, prix, suggestion}] (un par libellé distinct) ; suggestion = identifiant proposé ou null.
function aRapprocher(ticket, course, habituels, manuel) {
  const ids = new Set(course.panier.map(l => l.habituel_id));
  const index = indexAlias(habituels, ids);
  const groupes = new Map();
  const couverts = new Map(); // exemplaires du ticket déjà expliqués, par produit
  for (const l of nettoyerTicket(ticket).lignes) {
    const id = idDuLibelle(l.libelle, index, manuel);
    if (id !== null && ids.has(id)) { couverts.set(id, (couverts.get(id) || 0) + 1); continue; }
    const cle = cleLibelle(l.libelle);
    if (!groupes.has(cle)) groupes.set(cle, { cle, libelle: String(l.libelle).replace(/^\*\s*/, '').replace(/^DC-/i, ''), nb: 0, prix: l.prix, prixVus: [], suggestion: null });
    const g = groupes.get(cle);
    g.nb++;
    if (!g.prixVus.includes(l.prix)) g.prixVus.push(l.prix);
  }
  const produits = [...ids].map(id => {
    const h = habituels.find(x => x.id === id);
    if (!h) return null;
    const lignes = course.panier.filter(l => l.habituel_id === id);
    return { id, nom: h.nom, libelles_ticket: h.libelles_ticket, prixCourse: lignes.map(l => l.prix_rayon), qteCourse: lignes.reduce((s, l) => s + l.qte, 0) };
  }).filter(Boolean);
  // Une proposition occupe la place du produit : le libellé suivant sera proposé vers un autre produit s'il est « plein »
  for (const g of groupes.values()) {
    g.suggestion = proposition(g.libelle, g.prixVus, produits, couverts);
    if (g.suggestion !== null) couverts.set(g.suggestion, (couverts.get(g.suggestion) || 0) + g.nb);
  }
  return [...groupes.values()];
}

// --- Comparer --------------------------------------------------------------------

function lireRemise(libelle) {
  const t = String(libelle).trim();
  let m = /^1\s*\+\s*1\s*(.*)$/.exec(t); // « 1+1 PRODUIT » : le 2e offert = 2e à -100 %
  if (m) return { type: '2eme_remise', pct: 100, mot: m[1] };
  m = /^2\s*EME\s*A\s*-?\s*(\d{1,3})\s*%\s*(.*)$/i.exec(t);
  if (m) return { type: '2eme_remise', pct: Number(m[1]), mot: m[2] };
  m = /^(\d{1,3})\s*%\s*(.*)$/.exec(t);
  if (m) return { type: 'remise_pct', pct: Number(m[1]), mot: m[2] };
  return { type: null, pct: null, mot: t };
}

const alnum = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
// Les mots d'un libellé (lettres et chiffres seulement) : « FRUI.SHO » -> FRUI, SHO
const motsAlnum = s => String(s).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
function prefixeCommun(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }

// Résultat : { attendu, ticketTotal, difference, ecarts: [...], infos: [...] }
// écart = { cle, type: 'prix'|'trop'|'absent'|'remise', titre, detail, montant (centimes > 0), habituel_id }
// info  = { texte } (à savoir, mais pas à réclamer)
function comparerCourse(course, habituels, manuel) {
  const net = nettoyerTicket(course.ticket);
  const ticket = { lignes: net.lignes, remises: net.remises, total: course.ticket.total };
  const O = OUTILS_CMP;
  const nomDe = id => { const h = habituels.find(x => x.id === id); return h ? h.nom : 'Produit inconnu'; };
  const ecarts = [], infos = [];
  for (const a of net.annulees) infos.push({ texte: '« ' + a.libelle + ' » : ' + eurosCmp(a.montant) + ' facturés puis annulés en caisse (ligne et remise de même montant) : rien à réclamer.' });
  const ids = new Set(course.panier.map(l => l.habituel_id));
  const index = indexAlias(habituels, ids);

  // 1. Les exemplaires du ticket, rangés par produit de la course (ou « absents »)
  const parProduit = new Map();   // identifiant -> [{libelle, prix}]
  const sansProduit = [];         // exemplaires qu'aucun produit de la course n'explique
  for (const l of ticket.lignes) {
    const id = idDuLibelle(l.libelle, index, manuel);
    if (id !== null && ids.has(id)) {
      if (!parProduit.has(id)) parProduit.set(id, []);
      parProduit.get(id).push(l);
    } else sansProduit.push(l);
  }

  // 2. Produit par produit : ce que tu as noté, contre ce que la caisse a compté
  const compteur = new Map(); // pour des clés d'écart uniques : type|produit|prix -> n
  const cleUnique = base => { const n = (compteur.get(base) || 0) + 1; compteur.set(base, n); return base + '|' + n; };
  const lignesVues = new Set(); // produits de la course qui ont au moins un exemplaire sur le ticket
  for (const id of ids) {
    const lignes = course.panier.filter(l => l.habituel_id === id);
    const h = habituels.find(x => x.id === id);
    const unites = parProduit.get(id) || [];
    const nom = nomDe(id);
    if (unites.length === 0) {
      infos.push({ texte: nom + ' : dans ta course mais absent du ticket (non facturé, ou pas passé en caisse).' });
      continue;
    }
    lignesVues.add(id);
    if (h && h.unite === 'kg') {
      // Au kilo : le poids exact n'est pas sur le ticket, on compare seulement le montant
      const attendu = lignes.reduce((s, l) => s + O.brutLigne(l), 0);
      const reel = unites.reduce((s, u) => s + u.prix, 0);
      if (reel > attendu) ecarts.push({ cle: cleUnique('prix|' + id + '|kg|' + reel), type: 'prix', habituel_id: id, montant: reel - attendu,
        titre: nom + ' : plus cher que prévu', detail: 'Prévu ' + eurosCmp(attendu) + ', facturé ' + eurosCmp(reel) + ' (produit au kilo).' });
      else if (reel < attendu) infos.push({ texte: nom + ' : facturé ' + eurosCmp(reel) + ' pour ' + eurosCmp(attendu) + ' prévus (en ta faveur ou poids différent).' });
      continue;
    }
    // Une « place » attendue par exemplaire noté
    const places = [];
    for (const l of lignes) for (let i = 0; i < Math.round(l.qte); i++) places.push({ prix: l.prix_rayon, pris: false });
    const restantes = unites.map(u => ({ prix: u.prix, pris: false }));
    // a. même prix : tout va bien, on les associe d'abord
    for (const p of places) {
      const u = restantes.find(x => !x.pris && x.prix === p.prix);
      if (u) { u.pris = true; p.pris = true; }
    }
    // b. le reste est apparié dans l'ordre : prix différent
    // triés du moins cher au plus cher : chaque exemplaire est comparé à celui qui lui ressemble le plus
    const pl = places.filter(p => !p.pris).sort((x, y) => x.prix - y.prix), un = restantes.filter(u => !u.pris).sort((x, y) => x.prix - y.prix);
    const n = Math.min(pl.length, un.length);
    for (let i = 0; i < n; i++) {
      if (un[i].prix > pl[i].prix) ecarts.push({ cle: cleUnique('prix|' + id + '|' + un[i].prix + '|' + pl[i].prix), type: 'prix', habituel_id: id, montant: un[i].prix - pl[i].prix,
        titre: nom + ' : plus cher en caisse', detail: 'Prix noté ' + eurosCmp(pl[i].prix) + ', prix caisse ' + eurosCmp(un[i].prix) + '.' });
      else infos.push({ texte: nom + ' : ' + eurosCmp(un[i].prix) + ' en caisse contre ' + eurosCmp(pl[i].prix) + ' noté (en ta faveur).' });
    }
    // c. exemplaires en trop sur le ticket
    for (let i = n; i < un.length; i++) {
      ecarts.push({ cle: cleUnique('trop|' + id + '|' + un[i].prix), type: 'trop', habituel_id: id, montant: un[i].prix,
        titre: nom + ' : compté en trop', detail: 'Le ticket en compte plus que ta course (' + eurosCmp(un[i].prix) + ' en plus).' });
    }
    // d. exemplaires notés mais pas facturés
    if (pl.length > n) infos.push({ texte: nom + ' : ' + (pl.length - n) + ' exemplaire(s) noté(s) mais pas sur le ticket.' });
  }

  // 3. Lignes du ticket qui ne correspondent à rien dans ta course
  for (const l of sansProduit) {
    const lib = String(l.libelle).replace(/^\*\s*/, '');
    // libelleTicket : le libellé tel qu'on l'apprend (sans « * » ni « DC- »), pour le bouton « Relier à un produit »
    ecarts.push({ cle: cleUnique('absent|' + cleLibelle(l.libelle) + '|' + l.prix), type: 'absent', habituel_id: null, montant: l.prix,
      libelleTicket: lib.replace(/^DC-/i, ''),
      titre: lib + ' : pas dans ta course', detail: 'Facturé ' + eurosCmp(l.prix) + ' sur le ticket, mais tu ne l\'avais pas noté. Pris sans le noter : « Je l\'ai bien pris ». Produit de ta course sous un autre nom : « Relier ». Jamais pris : « À réclamer ».' });
  }

  // 4. Remises : celles que tu attendais, contre celles du ticket
  const attendues = [];
  course.panier.forEach((l, i) => {
    if (!l.promo || !lignesVues.has(l.habituel_id)) return;
    const montant = O.remiseLigne(l);
    if (montant <= 0) return;
    const h = habituels.find(x => x.id === l.habituel_id);
    const mots = [h ? h.nom : '', ...(h ? h.libelles_ticket : []), ...(parProduit.get(l.habituel_id) || []).map(u => u.libelle)].map(alnum);
    const ws = [...new Set(mots.length ? [h ? h.nom : '', ...(h ? h.libelles_ticket : []), ...(parProduit.get(l.habituel_id) || []).map(u => u.libelle)].flatMap(motsAlnum) : [])];
    attendues.push({ i, id: l.habituel_id, type: l.promo.type, pct: l.promo.pct, montant, mots, ws, ticket: null, somme: 0 });
  });
  const remisesTicket = ticket.remises.map(r => Object.assign({ brut: r, pris: false, montant: Math.abs(r.montant) }, lireRemise(r.libelle)));
  const proximite = (r, a) => { const mot = alnum(r.mot); return a.mots.reduce((m, x) => Math.max(m, prefixeCommun(mot, x)), 0); };
  // « lie » : le libellé de la remise ressemble au produit. Un mot de la remise doit être un mot du produit, ou en être
  // le début (CASSEGRA ~ CASS.HARICOT ; BN ~ BN MINI) : 3 lettres communes au hasard (BON de BONNE MAMAN / BONDUELLE) ne suffisent pas.
  const lie = (r, a) => motsAlnum(r.mot).some(v => a.ws.some(w => (v === w && v.length >= 2) || (v.length >= 3 && w.startsWith(v)) || (w.length >= 4 && v.startsWith(w))));
  for (const passe of [1, 2]) {
    const paires = [];
    for (const r of remisesTicket) {
      if (r.pris || r.type === null) continue;
      for (const a of attendues) {
        if (a.ticket !== null || a.type !== r.type) continue;
        if (passe === 1 && a.pct !== r.pct) continue;
        if (!lie(r, a)) continue; // une remise ne peut compenser que le produit qu'elle désigne
        paires.push({ r, a, note: (r.montant === a.montant ? 100 : 0) + proximite(r, a) });
      }
    }
    paires.sort((x, y) => y.note - x.note);
    for (const p of paires) {
      if (p.r.pris || p.a.ticket !== null) continue;
      p.r.pris = true; p.a.ticket = p.r; p.a.somme = p.r.montant;
    }
  }
  // Le ticket peut imprimer une remise PAR lot ou par exemplaire (ex. 4 yaourts : 2 lignes « 2e à -50 % ») :
  // les remises restantes de même type et même pourcentage s'ajoutent à celle du produit, tant qu'on n'a pas atteint l'attendu
  for (const r of remisesTicket) {
    if (r.pris || r.type === null) continue;
    const a = attendues.filter(x => x.ticket !== null && x.type === r.type && x.pct === r.pct && x.somme < x.montant && lie(r, x))
      .sort((x, y) => proximite(r, y) - proximite(r, x))[0];
    if (a) { r.pris = true; a.somme += r.montant; }
  }
  // Même marque, produits différents, remises « 2e à -X % » : le ticket peut imprimer UNE seule remise pour plusieurs produits
  // (2 pestos différents, « 2EME A -68% BARILLA » de 2,66 €) ou former les lots entre produits différents
  // (2 pâtes à 1,98 € et 2 à 1,48 € : lots 1,98+1,48, soit -0,74 € deux fois = 1,48 € au lieu de 1,73 €).
  // On regroupe les produits liés à une même remise et on compare le total reçu au MINIMUM possible avec des lots mélangés :
  // au-dessus, ce n'est pas une erreur de caisse ; en dessous, un seul écart, calculé sur ce minimum.
  for (const a of attendues) {
    if (a.pool || a.type !== '2eme_remise' || !(a.ticket === null || a.somme < a.montant)) continue;
    const remisesDuType = remisesTicket.filter(r => r.type === a.type && r.pct === a.pct);
    const liees = remisesDuType.filter(r => lie(r, a));
    const membres = attendues.filter(x => !x.pool && x.type === a.type && x.pct === a.pct && (x === a || liees.some(r => lie(r, x))));
    if (new Set(membres.map(m => m.id)).size < 2) continue; // 2 PRODUITS distincts (pas 2 lignes du même produit)
    const remisesGroupe = remisesDuType.filter(r => membres.some(m => lie(r, m)));
    const unites = [];
    for (const m of membres) { const l = course.panier[m.i]; for (let i = 0; i < Math.round(l.qte); i++) unites.push(l.prix_rayon); } // la ligne de CETTE entrée (pas de double compte)
    unites.sort((x, y) => x - y);
    let minimum = 0;
    for (let i = 0; i < Math.floor(unites.length / 2); i++) minimum += Math.ceil(unites[i] * a.pct / 100);
    const recu = remisesGroupe.reduce((t, r) => t + r.montant, 0);
    const piscine = { recu, attendu: membres.reduce((t, m) => t + m.montant, 0), minimum, noms: [...new Set(membres.map(m => m.id))].map(id => nomDe(id)), libelle: remisesGroupe.map(r => r.brut.libelle).join(' + ') || a.mots[0], premier: membres[0].id, deficit: recu < minimum, dit: false };
    for (const m of membres) m.pool = piscine;
    for (const r of remisesGroupe) r.pris = true;
  }
  for (const a of attendues) {
    const nom = nomDe(a.id);
    const etiquette = a.type === '2eme_remise' ? '2e à -' + a.pct + ' %' : '-' + a.pct + ' %';
    if (a.pool) {
      const p = a.pool;
      if (!p.dit) {
        p.dit = true;
        if (p.deficit) {
          ecarts.push({ cle: cleUnique('remise|' + p.premier + '|' + a.type + '|' + a.pct), type: 'remise', habituel_id: p.premier, montant: p.minimum - p.recu,
            titre: p.noms.join(' + ') + ' : remise plus faible',
            detail: 'Remise partagée entre ' + p.noms.join(', ') + ' : ' + eurosCmp(p.recu) + ' sur le ticket (« ' + p.libelle + ' »), au moins ' + eurosCmp(p.minimum) + ' attendus même avec des lots mélangés.' });
        } else if (p.recu < p.attendu) {
          infos.push({ texte: 'Remise « ' + p.libelle + ' » partagée entre ' + p.noms.join(', ') + ' : ' + eurosCmp(p.recu) + ' sur le ticket pour ' + eurosCmp(p.attendu) + ' attendus. Normal si la caisse a mélangé les produits dans les lots (minimum possible : ' + eurosCmp(p.minimum) + ').' });
        }
      }
      continue;
    }
    if (a.ticket === null) {
      ecarts.push({ cle: cleUnique('remise|' + a.id + '|' + a.type + '|' + a.pct), type: 'remise', habituel_id: a.id, montant: a.montant,
        titre: nom + ' : remise absente', detail: 'Tu attendais ' + etiquette + ' (' + eurosCmp(a.montant) + ') : rien sur le ticket.' });
    } else if (a.somme < a.montant) {
      ecarts.push({ cle: cleUnique('remise|' + a.id + '|' + a.type + '|' + a.pct), type: 'remise', habituel_id: a.id, montant: a.montant - a.somme,
        titre: nom + ' : remise plus faible',
        detail: 'Attendu ' + eurosCmp(a.montant) + ' (' + etiquette + '), ticket ' + eurosCmp(a.ticket.montant) + '.' + (a.ticket.pct !== a.pct ? ' Le ticket indique ' + a.ticket.pct + ' %.' : '') });
    } else if (a.somme > a.montant) {
      infos.push({ texte: nom + ' : remise de ' + eurosCmp(a.somme) + ' sur le ticket pour ' + eurosCmp(a.montant) + ' attendus (en ta faveur).' });
    }
  }
  for (const r of remisesTicket) {
    if (!r.pris) infos.push({ texte: 'Remise du ticket non prévue : « ' + r.brut.libelle + ' » (' + eurosCmp(r.montant) + '), que tu n\'avais pas notée.' });
  }

  // Les erreurs de prix et de remise d'abord (ce sont celles à réclamer), les « pas dans ta course » en dernier
  const rang = { prix: 0, remise: 1, trop: 2, absent: 3 };
  ecarts.sort((a, b) => rang[a.type] - rang[b.type] || b.montant - a.montant);
  const attendu = O.totalCourse(course.panier);
  return { attendu, ticketTotal: ticket.total, difference: ticket.total - attendu, ecarts, infos };
}

// --- Décisions de l'utilisateur ------------------------------------------------------

const copierCmp = x => JSON.parse(JSON.stringify(x));

function decision(course, cle) {
  return (course.reclamations || []).find(r => r.cle === cle) || null;
}

// Fixe le statut d'un écart (null = remettre « à décider »). montant : seulement pour « rembourse », en centimes.
function fixerStatut(donnees, indexCourse, cle, statut, montant) {
  const d = copierCmp(donnees);
  const c = d.courses[indexCourse];
  if (!c) return { ok: false, erreur: 'Course introuvable.' };
  if (statut !== null && !STATUTS.includes(statut)) return { ok: false, erreur: 'Statut inconnu.' };
  const reste = (c.reclamations || []).filter(r => r.cle !== cle);
  if (statut !== null) {
    const r = { cle, statut };
    if (statut === 'rembourse') {
      if (!Number.isSafeInteger(montant) || montant < 0) return { ok: false, erreur: 'Montant invalide.' };
      r.montant = montant;
    }
    reste.push(r);
  }
  if (reste.length) c.reclamations = reste; else delete c.reclamations;
  return { ok: true, donnees: d };
}

// Montant en euros tapé par l'utilisateur -> centimes (« 4,9 » -> 490), ou null
function montantEnCentimes(texte) {
  const t = String(texte).trim().replace(/\s/g, '').replace('€', '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const c = Math.round(Number(t) * 100);
  return c > 10000000 ? null : c; // même plafond que les données (donnees.js)
}

// Range le ticket dans la course et apprend les libellés choisis à la main.
// choix : Map (clé de libellé -> {id, libelle}) des produits que l'utilisateur a désignés.
// Les décisions déjà prises sont gardées si l'écart existe encore, sinon elles sont retirées.
function enregistrerTicket(donnees, indexCourse, ticket, choix) {
  const d = copierCmp(donnees);
  const c = d.courses[indexCourse];
  if (!c) return { ok: false, erreur: 'Course introuvable.' };
  if (!ticket || !Array.isArray(ticket.lignes) || ticket.lignes.length === 0) return { ok: false, erreur: 'Ticket vide.' };
  if (!Number.isSafeInteger(ticket.total)) return { ok: false, erreur: 'MONTANT DU introuvable.' };
  c.ticket = copierCmp(ticket);
  if (choix) {
    for (const [cle, v] of choix) {
      const h = d.habituels.find(x => x.id === v.id);
      if (!h) continue;
      if (!h.libelles_ticket.some(l => cleLibelle(l) === cle) && cleLibelle(h.nom) !== cle && h.libelles_ticket.length < 20) h.libelles_ticket.push(String(v.libelle).slice(0, 200));
    }
  }
  nettoyerDecisions(c, d.habituels);
  return { ok: true, donnees: d };
}

// Retire les décisions d'une course dont l'écart n'existe plus (après un nouveau ticket ou un libellé relié)
function nettoyerDecisions(c, habituels) {
  if (!c.reclamations) return;
  const cles = new Set(comparerCourse(c, habituels).ecarts.map(e => e.cle));
  c.reclamations = c.reclamations.filter(r => cles.has(r.cle));
  if (!c.reclamations.length) delete c.reclamations;
}

// « Relier à un produit » depuis un écart « pas dans ta course » d'une course déjà comparée :
// le libellé du ticket est appris par le produit choisi (même règle qu'à l'enregistrement du ticket, 20 au maximum).
// L'écart « pas dans ta course » disparaît ; un éventuel « compté en trop » ou « plus cher » apparaît à sa place.
function relierLibelle(donnees, indexCourse, libelle, habituelId) {
  const d = copierCmp(donnees);
  const c = d.courses[indexCourse];
  if (!c || !c.ticket) return { ok: false, erreur: 'Course introuvable.' };
  const h = d.habituels.find(x => x.id === habituelId);
  if (!h || !c.panier.some(l => l.habituel_id === habituelId)) return { ok: false, erreur: 'Choisis un produit de cette course.' };
  const cle = cleLibelle(libelle);
  if (!cle) return { ok: false, erreur: 'Libellé vide.' };
  if (!h.libelles_ticket.some(l => cleLibelle(l) === cle) && cleLibelle(h.nom) !== cle) {
    if (h.libelles_ticket.length >= 20) return { ok: false, erreur: '« ' + h.nom + ' » a déjà 20 libellés appris : retires-en un dans sa fiche (Réglages > Produits habituels).' };
    h.libelles_ticket.push(String(libelle).slice(0, 200));
  }
  nettoyerDecisions(c, d.habituels);
  return { ok: true, donnees: d };
}

// --- Chiffres de l'accueil et de l'historique -----------------------------------------

// Pour une course : { etat: 'sans_ticket'|'ok'|'ecarts', nbEcarts, nbADecider }
function resumeCourse(course, habituels) {
  if (!course.ticket) return { etat: 'sans_ticket', nbEcarts: 0, nbADecider: 0 };
  const cmp = comparerCourse(course, habituels);
  const decides = new Set((course.reclamations || []).map(r => r.cle));
  const nbADecider = cmp.ecarts.filter(e => !decides.has(e.cle)).length;
  return { etat: cmp.ecarts.length ? 'ecarts' : 'ok', nbEcarts: cmp.ecarts.length, nbADecider };
}

// Pour tout l'historique : { recupere (centimes), declares, enAttente, aComparer, aDecider }
//  - declares = écarts que tu as décidé de réclamer (à réclamer + remboursés + refusés)
function bilan(donnees) {
  const b = { recupere: 0, declares: 0, enAttente: 0, aComparer: 0, aDecider: 0 };
  for (const c of donnees.courses) {
    if (!c.ticket) { b.aComparer++; continue; }
    const cles = new Set(comparerCourse(c, donnees.habituels).ecarts.map(e => e.cle));
    const decides = new Set();
    for (const r of c.reclamations || []) {
      if (!cles.has(r.cle)) continue;
      decides.add(r.cle);
      if (r.statut === 'pas_ecart') continue;
      b.declares++;
      if (r.statut === 'a_reclamer') b.enAttente++;
      if (r.statut === 'rembourse') b.recupere += r.montant || 0;
    }
    b.aDecider += cles.size - decides.size;
  }
  return b;
}

if (typeof module !== 'undefined') {
  module.exports = { versTicket, cleLibelle, aRapprocher, nettoyerTicket, proposition, comparerCourse, fixerStatut, montantEnCentimes, enregistrerTicket, resumeCourse, bilan, decision, indexAlias, relierLibelle };
}
