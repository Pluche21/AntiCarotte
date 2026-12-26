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
  : { normaliser, remiseLigne, brutLigne, totalCourse, totalLigne, uniteLigne, montantPese, textePoids, divHaut };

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
    } else if (l.poids !== undefined) {
      lignes.push({ libelle: l.libelle, prix: l.prix, poids: l.poids, prix_kg: l.prixKg }); // produit pesé (v1.4)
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

const O_unite = (l, h) => OUTILS_CMP.uniteLigne(l, h);
const poidsTxt = g => (g / 1000).toFixed(3).replace('.', ',') + '\u00a0kg';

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
    if (l.prix_kg !== undefined && !g.prixVus.includes(l.prix_kg)) g.prixVus.push(l.prix_kg);
  }
  const produits = [...ids].map(id => {
    const h = habituels.find(x => x.id === id);
    if (!h) return null;
    const lignes = course.panier.filter(l => l.habituel_id === id);
    return { id, nom: h.nom, libelles_ticket: h.libelles_ticket, prixCourse: lignes.map(l => l.prix_rayon), qteCourse: lignes.reduce((s, l) => s + (O_unite(l, h) === 'kg' ? 1 : l.qte), 0) };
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

// v1.4 : un produit au kilo. Lignes du ticket pesées (poids + prix au kg) ou non (anciens tickets).
// On cherche 2 carottes possibles, chacune chiffrée au centime :
//   1. le montant de la ligne dépasse poids × prix au kg du ticket (mal calculé) ;
//   2. le prix au kg du ticket dépasse le prix au kg noté en rayon (calculé sur le poids pesé en caisse).
// Tout le reste (poids différent de celui noté, poids non noté) est « à savoir » avec son montant signé.
function comparerPese(id, nom, lignes, unites, ecarts, infos, cleUnique, baseRemise) {
  const O = OUTILS_CMP;
  const attendu = lignes.reduce((s, l) => s + O.brutLigne(l), 0);
  const reel = unites.reduce((s, u) => s + u.prix, 0);
  // Chaque pesée du ticket est associée à une ligne AU KILO de ta course : même prix au kg d'abord,
  // sinon la ligne au prix noté le plus élevé (jamais une ligne à la pièce, jamais selon l'ordre du ticket)
  const lignesKg = lignes.filter(l => O.uniteLigne(l) === 'kg' || l.unite === undefined);
  const libres = lignesKg.slice();
  let explique = 0, moinsCher = false;
  for (const u of unites) {
    if (u.poids === undefined || u.prix_kg === undefined || !lignesKg.length) continue;
    let l = libres.find(x => x.prix_rayon === u.prix_kg);
    if (!l) l = libres.slice().sort((a, b) => b.prix_rayon - a.prix_rayon)[0];
    if (!l) l = lignesKg.slice().sort((a, b) => b.prix_rayon - a.prix_rayon)[0]; // plus de pesées que de lignes
    const k = libres.indexOf(l);
    if (k >= 0) libres.splice(k, 1);
    baseRemise.set(l, (baseRemise.get(l) || 0) + u.prix); // la remise -X % du ticket porte sur le montant pesé
    const calcule = O.montantPese(u.poids, u.prix_kg);
    if (u.prix > calcule) {
      ecarts.push({ cle: cleUnique('kgcalc|' + id + '|' + u.poids + '|' + u.prix), type: 'prix', habituel_id: id, montant: u.prix - calcule,
        titre: nom + ' : pesée mal calculée', detail: poidsTxt(u.poids) + ' × ' + eurosCmp(u.prix_kg) + '/kg = ' + eurosCmp(calcule) + ', facturé ' + eurosCmp(u.prix) + '.' });
      explique += u.prix - calcule;
    }
    if (u.prix_kg < l.prix_rayon) moinsCher = true;
    if (u.prix_kg > l.prix_rayon) {
      const m = calcule - O.montantPese(u.poids, l.prix_rayon);
      if (m > 0) {
        ecarts.push({ cle: cleUnique('kgprix|' + id + '|' + u.prix_kg + '|' + l.prix_rayon), type: 'prix', habituel_id: id, montant: m,
          titre: nom + ' : prix au kg plus cher en caisse', detail: 'Noté ' + eurosCmp(l.prix_rayon) + '/kg, caisse ' + eurosCmp(u.prix_kg) + '/kg (sur ' + poidsTxt(u.poids) + ').' });
        explique += m;
      }
    }
  }
  // Remise -X % au kilo : attendue sur le montant PESÉ (pas sur le poids noté). L'écart de remise dû au poids
  // fait partie de l'info « poids » ci-dessous.
  let ajustRemise = 0;
  for (const [l, base] of baseRemise) {
    if (!lignes.includes(l) || !l.promo || l.promo.type !== 'remise_pct') continue;
    ajustRemise += O.remiseLigne(l) - remisePesee(l, base);
  }
  const pesees = unites.some(u => u.poids !== undefined);
  const sansPoids = lignes.some(l => l.qte === 0);
  const reste = reel - attendu - explique + ajustRemise;
  if (!pesees && !sansPoids && reste > 0) {
    // Ancien ticket sans poids : on ne compare que le montant (comme en v1.3)
    ecarts.push({ cle: cleUnique('prix|' + id + '|kg|' + reel), type: 'prix', habituel_id: id, montant: reste,
      titre: nom + ' : plus cher que prévu', detail: 'Prévu ' + eurosCmp(attendu) + ', facturé ' + eurosCmp(reel) + ' (produit au kilo).' });
    return;
  }
  if (reste === 0) return;
  const caisse = unites.filter(u => u.poids !== undefined).map(u => poidsTxt(u.poids)).join(' + ');
  const notes = lignes.filter(l => l.qte > 0).map(l => O.textePoids(l.qte)).join(' + ');
  const grammes = l => Math.round(l.qte * 1000);
  const memesPoids = pesees && JSON.stringify(unites.filter(u => u.poids !== undefined).map(u => u.poids).sort((a, b) => a - b))
    === JSON.stringify(lignes.filter(l => l.qte > 0).map(grammes).sort((a, b) => a - b));
  let texte;
  if (sansPoids) texte = nom + ' : pesé en caisse' + (caisse ? ' (' + caisse + ')' : '') + ', ' + eurosCmp(reel) + ' facturés ; poids non noté dans ta course.';
  else if (memesPoids && moinsCher) texte = nom + ' : prix au kg plus bas en caisse que noté (en ta faveur).';
  else if (pesees) texte = nom + ' : poids différent, ' + caisse + ' en caisse contre ' + notes + ' noté (' + eurosCmp(reel) + ' facturés pour ' + eurosCmp(attendu) + ' prévus).';
  else texte = nom + ' : facturé ' + eurosCmp(reel) + ' pour ' + eurosCmp(attendu) + ' prévus (en ta faveur ou poids différent).';
  infos.push({ texte, montant: reste });
}
// Remise « -X % » sur un montant pesé, arrondie au centime supérieur (règle du ticket)
function remisePesee(l, base) { return Math.min(base, OUTILS_CMP.divHaut(base * l.promo.pct, 100)); }

// Résultat : { attendu, ticketTotal, difference, ecarts: [...], infos: [...] }
// écart = { cle, type: 'prix'|'trop'|'absent'|'remise', titre, detail, montant (centimes > 0), habituel_id }
// info  = { texte, montant? } (à savoir, mais pas à réclamer). v1.4 : montant SIGNÉ = effet sur la différence
//         « payé − attendu » (+ tu as payé plus que prévu, − moins). Ainsi : différence = écarts + infos chiffrées
//         (+ reste seulement si le ticket est mal lu). Exemple : remise plus forte que prévu -> montant négatif.
function comparerCourse(course, habituels, manuel) {
  const net = nettoyerTicket(course.ticket);
  const ticket = { lignes: net.lignes, remises: net.remises, total: course.ticket.total };
  const O = OUTILS_CMP;
  const nomDe = id => { const h = habituels.find(x => x.id === id); return h ? h.nom : 'Produit inconnu'; };
  const ecarts = [], infos = [];
  // Facturé puis annulé : effet nul sur le total (pas de montant)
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
  const baseRemise = new Map(); // v1.4 : ligne au kilo -> montant pesé sur le ticket (base de sa remise -X %)
  const enTrop = [], manquants = []; // v1.4.1 : exemplaires en trop / non facturés, rapprochés après la boucle
  const lignesVues = new Set(); // produits de la course qui ont au moins un exemplaire sur le ticket
  for (const id of ids) {
    const lignes = course.panier.filter(l => l.habituel_id === id);
    const h = habituels.find(x => x.id === id);
    const unites = parProduit.get(id) || [];
    const nom = nomDe(id);
    if (unites.length === 0) {
      // À la pièce et sans promo : le même article est peut-être sur le ticket sous un autre nom (voir 2 bis)
      if (lignes.every(l => O_unite(l, h) !== 'kg' && !l.promo)) {
        manquants.push({ id, nom, total: true, prix: lignes.flatMap(l => Array(Math.round(l.qte)).fill(l.prix_rayon)) });
        continue;
      }
      infos.push({ texte: nom + ' : dans ta course mais absent du ticket (non facturé, ou pas passé en caisse).', montant: -lignes.reduce((s, l) => s + O.totalLigne(l), 0) });
      continue;
    }
    lignesVues.add(id);
    if (lignes.some(l => O_unite(l, h) === 'kg')) {
      comparerPese(id, nom, lignes, unites, ecarts, infos, cleUnique, baseRemise);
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
      else infos.push({ texte: nom + ' : ' + eurosCmp(un[i].prix) + ' en caisse contre ' + eurosCmp(pl[i].prix) + ' noté (en ta faveur).', montant: un[i].prix - pl[i].prix });
    }
    // c. exemplaires en trop sur le ticket
    for (let i = n; i < un.length; i++) enTrop.push({ id, nom, prix: un[i].prix });
    // d. exemplaires notés mais pas facturés
    if (pl.length > n) manquants.push({ id, nom, total: false, prix: pl.slice(n).map(p => p.prix) });
  }

  // 2 bis (v1.4.1). « Steak haché » compté en trop et « Haché de veau » absent du ticket, au même prix et avec un mot
  // en commun : c'est le même article sous deux noms. L'effet sur le total est nul, il n'y a rien à réclamer.
  // Le mot commun est exigé : deux produits sans rapport au même prix restent deux constats séparés.
  const motsProduit = id => { const h = habituels.find(x => x.id === id); return h ? [h.nom, ...h.libelles_ticket].flatMap(motsDe) : []; };
  for (const m of manquants) {
    const miens = motsProduit(m.id), echanges = new Map(); // nom du produit en trop -> nombre
    m.prix = m.prix.filter(prix => {
      const k = enTrop.findIndex(t => t.id !== m.id && t.prix === prix && motsProduit(t.id).some(a => miens.some(b => memeMot(a, b))));
      if (k < 0) return true;
      echanges.set(enTrop[k].nom, (echanges.get(enTrop[k].nom) || 0) + 1);
      enTrop.splice(k, 1);
      return false;
    });
    for (const [nom, nb] of echanges) infos.push({ texte: m.nom + ' : ' + nb + ' exemplaire(s) facturé(s) sous le nom « ' + nom + ' », au même prix. Rien à réclamer.' });
    if (!m.prix.length) continue;
    const montant = -m.prix.reduce((t, p) => t + p, 0);
    if (m.total && !echanges.size) infos.push({ texte: m.nom + ' : dans ta course mais absent du ticket (non facturé, ou pas passé en caisse).', montant });
    else infos.push({ texte: m.nom + ' : ' + m.prix.length + ' exemplaire(s) noté(s) mais pas sur le ticket.', montant });
  }
  for (const t of enTrop) {
    ecarts.push({ cle: cleUnique('trop|' + t.id + '|' + t.prix), type: 'trop', habituel_id: t.id, montant: t.prix,
      titre: t.nom + ' : compté en trop', detail: 'Le ticket en compte plus que ta course (' + eurosCmp(t.prix) + ' en plus).' });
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
    const montant = baseRemise.has(l) && l.promo.type === 'remise_pct' ? remisePesee(l, baseRemise.get(l)) : O.remiseLigne(l);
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
  // v1.4.1 : remise libellée par la MARQUE, absente du nom du produit (« 2EME A -60% PRESIDEN » pour « Beurre doux la motte »).
  // Rattachée seulement si tout concorde : même type, même %, même montant au centime, un seul candidat de chaque côté,
  // et la remise ne désigne aucun autre produit de la course.
  const motsPanier = [...ids].map(id => { const h = habituels.find(x => x.id === id); return { id, ws: h ? [h.nom, ...h.libelles_ticket].flatMap(motsAlnum) : [] }; });
  for (const a of attendues) {
    if (a.ticket !== null) continue;
    const memes = (x, y) => x.type === y.type && x.pct === y.pct && x.montant === y.montant;
    const candidates = remisesTicket.filter(r => !r.pris && r.type !== null && memes(r, a));
    if (candidates.length !== 1 || attendues.filter(x => x.ticket === null && memes(x, a)).length !== 1) continue;
    const r = candidates[0];
    if (motsPanier.some(p => p.id !== a.id && lie(r, p))) continue;
    r.pris = true; a.ticket = r; a.somme = r.montant;
    infos.push({ texte: nomDe(a.id) + ' : remise « ' + r.brut.libelle + ' » rattachée à ce produit (même pourcentage, même montant). Rien à réclamer.' });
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
          // Entre le minimum et ce que tu attendais : normal (lots mélangés), à savoir seulement
          if (p.attendu > p.minimum) infos.push({ texte: 'Remise « ' + p.libelle + ' » : ' + eurosCmp(p.attendu) + ' attendus, mais ' + eurosCmp(p.minimum) + ' seulement sont dus si la caisse mélange les produits dans les lots.', montant: p.attendu - p.minimum });
          else if (p.attendu < p.minimum) infos.push({ texte: 'Remise « ' + p.libelle + ' » : en mélangeant les produits, la caisse forme plus de lots que ta liste (' + eurosCmp(p.minimum) + ' dus au lieu des ' + eurosCmp(p.attendu) + ' notés).', montant: p.attendu - p.minimum });
        } else if (p.recu < p.attendu) {
          infos.push({ texte: 'Remise « ' + p.libelle + ' » partagée entre ' + p.noms.join(', ') + ' : ' + eurosCmp(p.recu) + ' sur le ticket pour ' + eurosCmp(p.attendu) + ' attendus. Normal si la caisse a mélangé les produits dans les lots (minimum possible : ' + eurosCmp(p.minimum) + ').', montant: p.attendu - p.recu });
        } else if (p.recu > p.attendu) {
          infos.push({ texte: 'Remise « ' + p.libelle + ' » partagée entre ' + p.noms.join(', ') + ' : ' + eurosCmp(p.recu) + ' sur le ticket pour ' + eurosCmp(p.attendu) + ' attendus (en ta faveur).', montant: p.attendu - p.recu });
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
      infos.push({ texte: nom + ' : remise de ' + eurosCmp(a.somme) + ' sur le ticket pour ' + eurosCmp(a.montant) + ' attendus (en ta faveur).', montant: a.montant - a.somme });
    }
  }
  for (const r of remisesTicket) {
    if (!r.pris) infos.push({ texte: 'Remise du ticket non prévue : « ' + r.brut.libelle + ' » (' + eurosCmp(r.montant) + '), que tu n\'avais pas notée.', montant: r.brut.montant });
  }

  // Les erreurs de prix et de remise d'abord (ce sont celles à réclamer), les « pas dans ta course » en dernier
  const rang = { prix: 0, remise: 1, trop: 2, absent: 3 };
  ecarts.sort((a, b) => rang[a.type] - rang[b.type] || b.montant - a.montant);
  for (const x of infos) if (x.montant === 0) delete x.montant;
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
  const retirees = retirerEnviesDuTicket(d, c);
  return { ok: true, donnees: d, enviesRetirees: retirees };
}

// v1.4 : une envie disparaît quand son produit apparaît sur un ticket enregistré. Modifie d (déjà une copie).
// Renvoie les noms des envies retirées.
function retirerEnviesDuTicket(d, c) {
  if (!d.envies || !d.envies.length || !c.ticket) return [];
  // Seulement pour la course la plus récente : recoller le ticket d'une vieille course ne doit pas effacer une envie d'aujourd'hui
  if (d.courses.some(x => x !== c && x.date > c.date)) return [];
  const index = indexAlias(d.habituels, new Set(c.panier.map(l => l.habituel_id)));
  const vus = new Set(), cles = new Set();
  for (const l of c.ticket.lignes) { const cle = cleLibelle(l.libelle); cles.add(cle); const id = index.get(cle); if (id) vus.add(id); }
  const retirees = [];
  d.envies = d.envies.filter(e => {
    const lie = (e.habituel_id && vus.has(e.habituel_id)) || cles.has(cleLibelle(e.nom));
    if (lie) retirees.push(e.nom);
    return !lie;
  });
  if (!d.envies.length) delete d.envies;
  return retirees;
}

// --- v1.4 : produits achetés à (presque) chaque course ------------------------------------------
// Un produit est proposé s'il est dans au moins `seuil` (4) des `nb` (5) dernières courses (panier ou ticket),
// avec la quantité la plus fréquente (la plus récente en cas d'égalité). Rien n'est ajouté sans confirmation,
// et un refus ne cache rien : il sera reproposé à la course suivante.
function suggestionsHabituelles(donnees, nb, seuil) {
  nb = nb || 5; seuil = seuil || 4;
  const courses = donnees.courses.map((c, i) => ({ c, i })).sort((a, b) => a.c.date.localeCompare(b.c.date) || a.i - b.i).slice(-nb).map(x => x.c);
  if (courses.length < seuil) return [];
  const dejaLa = new Set(donnees.course_en_cours ? donnees.course_en_cours.panier.map(l => l.habituel_id) : []);
  const stats = new Map(); // id -> { fois, quantites: [qte par course, de la plus ancienne à la plus récente] }
  for (const c of courses) {
    const qtes = new Map();
    for (const l of c.panier) {
      const h = donnees.habituels.find(x => x.id === l.habituel_id);
      if (!h) continue;
      qtes.set(h.id, (qtes.get(h.id) || 0) + (O_unite(l, h) === 'kg' ? 1 : l.qte));
    }
    if (c.ticket) {
      const index = indexAlias(donnees.habituels, new Set(c.panier.map(l => l.habituel_id)));
      const surTicket = new Map();
      for (const l of nettoyerTicket(c.ticket).lignes) { const id = index.get(cleLibelle(l.libelle)); if (id) surTicket.set(id, (surTicket.get(id) || 0) + 1); }
      for (const [id, n] of surTicket) if (!qtes.has(id)) qtes.set(id, n); // acheté sans être noté
    }
    for (const [id, q] of qtes) {
      if (!stats.has(id)) stats.set(id, { fois: 0, quantites: [] });
      const s = stats.get(id); s.fois++; s.quantites.push(q);
    }
  }
  const res = [];
  for (const [id, s] of stats) {
    if (s.fois < seuil || dejaLa.has(id)) continue;
    const h = donnees.habituels.find(x => x.id === id);
    if (!h || h.prix_rayon <= 0) continue;
    const compte = new Map();
    let qte = null, best = 0;
    for (const q of s.quantites) { const n = (compte.get(q) || 0) + 1; compte.set(q, n); if (n >= best) { best = n; qte = q; } }
    res.push({ id, nom: h.nom, kg: h.unite === 'kg', qte: h.unite === 'kg' ? 0 : Math.max(1, Math.round(qte)), prix: h.prix_rayon, fois: s.fois, sur: courses.length });
  }
  res.sort((a, b) => b.fois - a.fois || a.nom.localeCompare(b.nom, 'fr'));
  return res;
}

// Ajoute les suggestions cochées (liste d'identifiants) à la course en cours. Au kilo : sans poids (pesée en caisse).
function ajouterSuggestions(donnees, ids, aujourdhui) {
  const props = suggestionsHabituelles(donnees);
  let d = donnees, n = 0;
  for (const id of ids) {
    const p = props.find(x => x.id === id);
    if (!p) continue;
    const res = OUTILS_SUG.ajouterProduit(d, id, { qte: p.kg ? null : p.qte, prix: null, promo: null, dlc: false, kg: p.kg, poids: null }, aujourdhui);
    if (!res.ok) return res;
    d = res.donnees; n++;
  }
  if (!n) return { ok: false, erreur: 'Coche au moins un produit.' };
  return { ok: true, donnees: d, nb: n };
}
const OUTILS_SUG = (typeof module !== 'undefined') ? require('./course.js') : { ajouterProduit };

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
  module.exports = { suggestionsHabituelles, ajouterSuggestions, retirerEnviesDuTicket, comparerPese, versTicket, cleLibelle, aRapprocher, nettoyerTicket, proposition, comparerCourse, fixerStatut, montantEnCentimes, enregistrerTicket, resumeCourse, bilan, decision, indexAlias, relierLibelle };
}
