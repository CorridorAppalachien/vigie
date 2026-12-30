// Saisie de points, lignes et polygones sur la carte, fiche GAP, liste et modification.
import { LISTES } from './listes.js';
import {
  elementsDeCarte, enregistrerElement, supprimerElement,
  lirePhoto, enregistrerPhoto, supprimerPhotos, majCarte,
} from './stockage.js';

const $ = (id) => document.getElementById(id);
const NOUVEAU = { point: 'Nouveau point', ligne: 'Nouvelle ligne', polygone: 'Nouveau polygone' };
const MIN_SOMMETS = { point: 1, ligne: 2, polygone: 3 };
const PHOTO_MAX_OCTETS = 1024 * 1024;
const PHOTO_COTE = 1600;

let ctx = null;          // { carte, trans, meta, position() , etat() }
let couche = null;       // éléments enregistrés
let trace = null;        // tracé en cours : { type, sommets: [[lat, lon]], precision, calque }
let forme = null;        // modification de forme : { el, sommets, marqueurs, calque }
let fiche = null;        // fiche ouverte : { el, nouveau, photos: [{ id, blob, url, nouvelle }], retirees: [] }

/* ---------------- Utilitaires ---------------- */

const versCarte = ([lat, lon]) => {
  const r = ctx.trans.localiser(lat, lon);
  return L.latLng(-r.py, r.px);
};
const depuisCarte = (ll) => {
  const p = ctx.trans.versLatLon(ll.lng, -ll.lat);
  return [p.lat, p.lon];
};
const heureHHMM = (d = new Date()) => String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
const aujourdhui = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const proprieteDe = (code) => LISTES.proprietes.find((p) => p.code === code);
const libelleElement = (el) => {
  const a = el.attributs;
  return [a.categorie, a.sous_categorie].filter(Boolean).join(' – ') || 'Sans catégorie';
};

// Avis temporaire sous la barre du haut (l'état GPS, lui, se met à jour sans arrêt).
let minuterieAvis = null;
export function avis(txt, duree = 7000) {
  const el = $('avis');
  el.textContent = txt;
  el.hidden = false;
  clearTimeout(minuterieAvis);
  minuterieAvis = setTimeout(() => { el.hidden = true; }, duree);
  el.onclick = () => { el.hidden = true; };
}

// « A et  B; a / C » → « A, B, C » : séparateurs uniformes, espaces nettoyées, doublons retirés
// (sans tenir compte des majuscules; la première écriture est gardée, majuscules intactes).
export function normaliserObservateurs(txt) {
  const vus = new Set();
  return txt
    .split(/\s+et\s+|[,;/+]/i)
    .map((n) => n.replace(/\s+/g, ' ').trim())
    .filter((n) => n && !vus.has(n.toLowerCase()) && vus.add(n.toLowerCase()))
    .join(', ');
}

function message(txt) {
  $('fiche-erreur').textContent = txt;
  $('fiche-erreur').hidden = !txt;
}

/* ---------------- Démarrage / arrêt avec la carte ---------------- */

export async function demarrerSaisie(contexte) {
  ctx = contexte;
  couche = L.layerGroup().addTo(ctx.carte);
  ctx.carte.on('click', surClicCarte);
  afficherPropriete();
  await dessinerElements();
  if (!ctx.meta.propriete) {
    ouvrirChoixPropriete(ctx.meta.candidats);
  } else if (ctx.meta.proprieteDetectee) {
    const p = proprieteDe(ctx.meta.propriete);
    avis(`Propriété détectée : ${p ? `${p.libelle} (${p.code})` : ctx.meta.propriete}. Touchez la pastille en haut pour changer.`, 15000);
    ctx.meta.proprieteDetectee = false;
    await majCarte(ctx.meta);
  }
}

export function arreterSaisie() {
  annulerTrace();
  annulerForme();
  fermerFiche();
  $('panneau-liste').hidden = true;
  $('choix-propriete').hidden = true;
  $('avis').hidden = true;
  ctx = couche = null;
}

/* ---------------- Affichage des éléments ---------------- */

export const rafraichirSaisie = () => dessinerElements();

async function dessinerElements() {
  if (!ctx) return;
  couche.clearLayers();
  const els = await elementsDeCarte(ctx.meta.id);
  for (const el of els) {
    const classe = 'element ' + (el.envoye ? 'envoye' : 'a-envoyer');
    if (el.type === 'visite') {
      // Tracé de visite : non touchable (la carte reste libre pour la saisie). Celui en cours est dessiné par visite.js.
      if (el.en_cours) continue;
      for (const s of el.segments) {
        if (s.length > 1) couche.addLayer(L.polyline(s.map(versCarte), { className: classe + ' visite', weight: 3, interactive: false }));
      }
      continue;
    }
    let calque;
    if (el.type === 'point') calque = L.circleMarker(versCarte(el.coords[0]), { radius: 8, className: classe });
    else if (el.type === 'ligne') calque = L.polyline(el.coords.map(versCarte), { className: classe + ' ligne', weight: 5 });
    else calque = L.polygon(el.coords.map(versCarte), { className: classe, weight: 3 });
    calque.on('click', (e) => {
      if (trace || forme) return; // le clic passe à la carte (sommet posé par-dessus un élément)
      L.DomEvent.stop(e);
      ouvrirFiche(el);
    });
    couche.addLayer(calque);
  }
  remplirListe(els);
}

function remplirListe(els) {
  const ul = $('liste-elements');
  ul.replaceChildren();
  $('liste-vide').hidden = els.length > 0;
  els.sort((a, b) => b.cree - a.cree);
  for (const el of els) {
    if (el.type === 'visite') { ul.append(ligneVisite(el)); continue; }
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.innerHTML = '<span class="type"></span><span class="texte"><span class="nom"></span><span class="details"></span></span>';
    b.querySelector('.type').textContent = { point: '●', ligne: '╱', polygone: '⬠' }[el.type];
    b.querySelector('.nom').textContent = libelleElement(el);
    b.querySelector('.details').textContent =
      `${el.attributs.date_obs} · ${el.attributs.identifiant}` +
      ` · ${el.photos.length} photo${el.photos.length > 1 ? 's' : ''}` +
      (el.envoye ? ' · envoyé ✓' : ' · à envoyer');
    b.onclick = () => {
      $('panneau-liste').hidden = true;
      const ll = el.coords.map(versCarte);
      if (el.type === 'point') ctx.carte.panTo(ll[0]); else ctx.carte.fitBounds(L.latLngBounds(ll), { maxZoom: ctx.zoomDetail ?? 1 });
      ouvrirFiche(el);
    };
    li.append(b);
    ul.append(li);
  }
}

// Tracé de visite dans la liste : toucher → cadrer la carte dessus; ✕ → supprimer.
function ligneVisite(el) {
  const a = el.attributs;
  const hm = (ms) => { const d = new Date(ms); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`; };
  const km = a.distance_m >= 1000 ? (a.distance_m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(a.distance_m) + ' m';
  const li = document.createElement('li');
  li.className = 'avec-supprimer';
  const b = document.createElement('button');
  b.innerHTML = '<span class="type visite">〰</span><span class="texte"><span class="nom">Tracé de visite</span><span class="details"></span></span>';
  b.querySelector('.details').textContent =
    `${a.date_obs} · ${hm(a.debut)} à ${hm(a.fin)} · ${km}` +
    (el.en_cours ? ' · en cours' : el.envoye ? ' · envoyé ✓' : ' · à envoyer');
  b.onclick = () => {
    const ll = el.segments.flat().map(versCarte);
    if (!ll.length) return;
    $('panneau-liste').hidden = true;
    ctx.carte.fitBounds(L.latLngBounds(ll), { maxZoom: ctx.zoomDetail ?? 1 });
  };
  li.append(b);
  if (!el.en_cours) {
    const x = document.createElement('button');
    x.className = 'supprimer';
    x.textContent = '✕';
    x.setAttribute('aria-label', 'Supprimer ce tracé de visite');
    x.onclick = async () => {
      if (!confirm(`Supprimer le tracé de visite du ${a.date_obs} (${km}) de ce téléphone?`)) return;
      await supprimerElement(el);
      await dessinerElements();
    };
    li.append(x);
  }
  return li;
}

$('ouvrir-liste').onclick =() => { $('panneau-liste').hidden = !$('panneau-liste').hidden; };
$('fermer-liste').onclick = () => { $('panneau-liste').hidden = true; };

/* ---------------- Propriété de la carte ---------------- */

function afficherPropriete() {
  const p = proprieteDe(ctx.meta.propriete);
  $('bouton-propriete').textContent = p ? p.code : 'Propriété ?';
  $('bouton-propriete').classList.toggle('manque', !p);
}

// candidats : codes trouvés dans le nom du fichier; la liste se limite à eux tant qu'on ne cherche pas.
let candidats = null;

function ouvrirChoixPropriete(codes = null) {
  candidats = codes && codes.length ? codes : null;
  $('propriete-recherche').value = '';
  $('propriete-recherche').placeholder = candidats
    ? 'Rechercher une autre propriété'
    : 'Rechercher un nom ou un code';
  filtrerProprietes();
  $('choix-propriete').hidden = false;
}

function filtrerProprietes() {
  const q = $('propriete-recherche').value.trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ul = $('propriete-liste');
  ul.replaceChildren();
  // Carte sans PDF : souvent hors d'une propriété, d'où « Hors propriété » en premier choix.
  const liste = ctx.meta.type === 'fond'
    ? [...LISTES.proprietes.filter((p) => p.code === 'HORS'), ...LISTES.proprietes.filter((p) => p.code !== 'HORS')]
    : LISTES.proprietes;
  for (const p of liste) {
    const texte = `${p.libelle} ${p.code}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (q && !texte.includes(q)) continue;
    if (!q && candidats && !candidats.includes(p.code)) continue;
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.innerHTML = '<span class="nom"></span><span class="details"></span>';
    b.querySelector('.nom').textContent = p.libelle;
    b.querySelector('.details').textContent = p.code + (p.organisme ? ' · ' + p.organisme : '');
    if (p.code === ctx.meta.propriete) b.classList.add('choisi');
    b.onclick = async () => {
      ctx.meta.propriete = p.code;
      ctx.meta.candidats = null;
      ctx.meta.proprieteDetectee = false;
      await majCarte(ctx.meta);
      afficherPropriete();
      $('choix-propriete').hidden = true;
    };
    li.append(b);
    ul.append(li);
  }
}

$('propriete-recherche').addEventListener('input', filtrerProprietes);
$('bouton-propriete').onclick = () => ouvrirChoixPropriete();
$('propriete-fermer').onclick = () => { $('choix-propriete').hidden = true; };

/* ---------------- Tracé d'un nouvel élément ---------------- */

document.querySelectorAll('#outils [data-outil]').forEach((b) => {
  b.onclick = () => commencerTrace(b.dataset.outil);
});

// Propriété de la carte, ou null après avoir ouvert le choix de propriété.
export function proprieteChoisie() {
  if (!ctx) return null;
  const p = proprieteDe(ctx.meta.propriete);
  if (!p) ouvrirChoixPropriete();
  return p || null;
}

function commencerTrace(type) {
  if (!ctx) return;
  if (!proprieteChoisie()) return;
  annulerTrace();
  $('panneau-liste').hidden = true;
  trace = { type, sommets: [], precision: null, calque: L.layerGroup().addTo(ctx.carte) };
  $('outils').hidden = true;
  $('bandeau-trace').hidden = false;
  $('trace-gps').textContent = type === 'point' ? 'À ma position' : 'Sommet à ma position';
  $('trace-retirer').hidden = type === 'point';
  $('trace-terminer').hidden = type === 'point';
  majTrace();
}

function majTrace() {
  const n = trace.sommets.length;
  $('trace-consigne').textContent = trace.type === 'point'
    ? 'Touchez la carte à l’endroit du point, ou prenez votre position.'
    : `Touchez la carte pour chaque sommet, ou ajoutez votre position en marchant. ${n} sommet${n > 1 ? 's' : ''}` +
      (n < MIN_SOMMETS[trace.type] ? ` (minimum ${MIN_SOMMETS[trace.type]})` : '');
  $('trace-terminer').disabled = n < MIN_SOMMETS[trace.type];
  trace.calque.clearLayers();
  const ll = trace.sommets.map(versCarte);
  if (trace.type === 'ligne' && n > 1) L.polyline(ll, { className: 'trace ligne', weight: 4 }).addTo(trace.calque);
  if (trace.type === 'polygone' && n > 1) L.polygon(ll, { className: 'trace', weight: 3 }).addTo(trace.calque);
  ll.forEach((p) => L.circleMarker(p, { radius: 6, className: 'sommet-trace', interactive: false }).addTo(trace.calque));
}

function ajouterSommet(latlon, precision = null) {
  if (!trace) return;
  if (trace.type === 'point') {
    trace.sommets = [latlon];
    trace.precision = precision;
    terminerTrace();
    return;
  }
  trace.sommets.push(latlon);
  majTrace();
}

function surClicCarte(e) {
  if (trace) ajouterSommet(depuisCarte(e.latlng));
}

$('trace-gps').onclick = () => {
  if (!ctx) return;
  const pos = ctx.position();
  if (!pos) { ctx.etat('Position GPS pas encore disponible', 'erreur'); return; }
  if (!precisionAcceptee(pos.precision)) return;
  ajouterSommet([pos.lat, pos.lon], pos.precision);
};

// Précision GPS : confirmation au-delà de 10 m, avertissement plus fort au-delà de 100 m.
const PRECISION_AVERTIR = 10, PRECISION_ALERTE = 100;
function precisionAcceptee(precision) {
  const m = Math.round(precision);
  if (!(precision > PRECISION_AVERTIR)) return true;
  if (precision > PRECISION_ALERTE) {
    return confirm(`⚠ Précision GPS très faible : ± ${m} m.\n\n` +
      'La position pourrait être loin de l’endroit réel. Attendez que le signal s’améliore ' +
      '(ciel dégagé, téléphone immobile) ou touchez plutôt la carte à l’endroit voulu.\n\n' +
      'Utiliser quand même cette position?');
  }
  return confirm(`Précision GPS : ± ${m} m.\n\nUtiliser cette position?`);
}
$('trace-retirer').onclick = () => { if (trace) { trace.sommets.pop(); majTrace(); } };
$('trace-annuler').onclick = () => annulerTrace();
$('trace-terminer').onclick = () => terminerTrace();

function annulerTrace() {
  if (trace && trace.calque) trace.calque.remove();
  trace = null;
  $('bandeau-trace').hidden = true;
  $('outils').hidden = false;
}

function terminerTrace() {
  if (!trace || trace.sommets.length < MIN_SOMMETS[trace.type]) return;
  const p = proprieteDe(ctx.meta.propriete);
  const maintenant = new Date();
  const el = {
    id_app: crypto.randomUUID(),
    carte: ctx.meta.id,
    type: trace.type,
    coords: trace.sommets,
    photos: [],
    cree: maintenant.getTime(),
    envoye: null,
    attributs: {
      date_obs: aujourdhui(),
      observateurs: localStorage.getItem('vigie-observateurs') || '',
      propriete: p.code,
      code_projet: p.code,
      organisme: p.organisme,
      identifiant: heureHHMM(maintenant),
      categorie: '', sous_categorie: '',
      nombre_indiv: null, longueur_m: null, largeur_m: null,
      id_suivi: '', commentaire: '',
      ...(trace.type === 'point' ? { ESRIGNSS_H_RMS: trace.precision != null ? Math.round(trace.precision * 10) / 10 : null } : {}),
    },
  };
  // Le tracé reste affiché derrière la fiche ; il disparaît à l'enregistrement ou à l'annulation.
  $('bandeau-trace').hidden = true;
  ouvrirFiche(el, true);
}

/* ---------------- Fiche ---------------- */

// Listes déroulantes
(function remplirCategories() {
  const s = $('f-categorie');
  s.append(new Option('— Choisir —', ''));
  for (const c of LISTES.categories) s.append(new Option(c, c));
})();

function majChampsConditionnels() {
  const cat = $('f-categorie').value;
  const sous = LISTES.sous_categories[cat] || [];
  const s = $('f-sous');
  const garde = s.value;
  s.replaceChildren(new Option('— Aucune —', ''));
  for (const v of sous) s.append(new Option(v, v));
  s.value = sous.includes(garde) ? garde : '';
  $('bloc-sous').hidden = sous.length === 0;
  majSousConditionnels();
}
function majSousConditionnels() {
  const v = $('f-sous').value;
  $('bloc-nombre').hidden = !LISTES.nombre_si.includes(v);
  $('bloc-dimensions').hidden = !LISTES.dimension_si.includes(v);
}
$('f-categorie').addEventListener('change', majChampsConditionnels);
$('f-sous').addEventListener('change', majSousConditionnels);

async function ouvrirFiche(el, nouveau = false) {
  const copie = structuredClone(el);
  fiche = { el: copie, nouveau, photos: [], retirees: [] };
  const a = copie.attributs;
  const p = proprieteDe(a.propriete);
  $('fiche-titre').textContent = nouveau ? NOUVEAU[el.type] : libelleElement(el);
  $('fiche-contexte').textContent =
    `${{ point: 'Point', ligne: 'Ligne', polygone: 'Polygone' }[el.type]} · ` +
    `${p ? p.libelle + ' (' + p.code + ')' : a.propriete}` +
    (el.type === 'point' && a.ESRIGNSS_H_RMS != null ? ` · GPS ± ${a.ESRIGNSS_H_RMS} m` : '') +
    (el.envoye ? ' · déjà envoyé (sera renvoyé si modifié)' : '');

  $('f-categorie').value = a.categorie;
  majChampsConditionnels();
  $('f-sous').value = a.sous_categorie;
  majSousConditionnels();
  $('f-nombre').value = a.nombre_indiv ?? '';
  $('f-longueur').value = a.longueur_m ?? '';
  $('f-largeur').value = a.largeur_m ?? '';
  $('f-observateurs').value = a.observateurs;
  $('f-date').value = a.date_obs;
  $('f-identifiant').value = a.identifiant;
  $('f-suivi').value = a.id_suivi;
  $('f-commentaire').value = a.commentaire;
  $('fiche-supprimer').hidden = nouveau;
  $('fiche-forme').hidden = nouveau;
  message('');

  for (const id of copie.photos) {
    const r = await lirePhoto(id);
    if (r) fiche.photos.push({ id, blob: r.blob, url: URL.createObjectURL(r.blob), nouvelle: false });
  }
  afficherVignettes();
  $('fiche').hidden = false;
  $('fiche').scrollTop = 0;
}

function fermerFiche() {
  if (fiche) for (const ph of fiche.photos) URL.revokeObjectURL(ph.url);
  fiche = null;
  $('fiche').hidden = true;
}

function afficherVignettes() {
  const div = $('vignettes');
  div.replaceChildren();
  fiche.photos.forEach((ph, i) => {
    const v = document.createElement('div');
    v.className = 'vignette';
    const img = document.createElement('img');
    img.src = ph.url;
    img.alt = `Photo ${i + 1}`;
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '✕';
    x.setAttribute('aria-label', `Retirer la photo ${i + 1}`);
    x.onclick = () => {
      URL.revokeObjectURL(ph.url);
      fiche.photos.splice(i, 1);
      if (!ph.nouvelle) fiche.retirees.push(ph.id);
      afficherVignettes();
    };
    v.append(img, x);
    div.append(v);
  });
  $('f-photo').parentElement.hidden = fiche.photos.length >= 5;
}

$('f-photo').addEventListener('change', async (e) => {
  const fichiers = [...e.target.files];
  e.target.value = '';
  for (const f of fichiers) {
    if (fiche.photos.length >= 5) { message('Maximum 5 photos.'); break; }
    try {
      const blob = await reduirePhoto(f);
      fiche.photos.push({ id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), nouvelle: true });
    } catch (err) {
      console.error(err);
      message(`Photo illisible : ${f.name}`);
    }
  }
  afficherVignettes();
});

// Réduit la photo (1600 px au plus long côté, JPEG) pour rester sous 1 Mo.
async function reduirePhoto(fichier) {
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // l'élément <img> applique l'orientation EXIF
    let cote = PHOTO_COTE;
    for (const [c, q] of [[PHOTO_COTE, 0.8], [PHOTO_COTE, 0.65], [1280, 0.6], [1024, 0.55]]) {
      cote = c;
      const k = Math.min(1, cote / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * k);
      canvas.height = Math.round(img.naturalHeight * k);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
      canvas.width = canvas.height = 0;
      if (blob.size <= PHOTO_MAX_OCTETS) return blob;
    }
    throw new Error('Photo encore trop lourde après réduction');
  } finally {
    URL.revokeObjectURL(url);
  }
}

$('formulaire').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!fiche) return;
  const a = fiche.el.attributs;
  const nombreVisible = !$('bloc-nombre').hidden, dimVisible = !$('bloc-dimensions').hidden;
  const v = {
    categorie: $('f-categorie').value,
    sous_categorie: $('bloc-sous').hidden ? '' : $('f-sous').value,
    nombre_indiv: nombreVisible ? parseInt($('f-nombre').value, 10) : null,
    longueur_m: dimVisible ? parseFloat($('f-longueur').value) : null,
    largeur_m: dimVisible ? parseFloat($('f-largeur').value) : null,
    observateurs: normaliserObservateurs($('f-observateurs').value),
    date_obs: $('f-date').value,
    identifiant: $('f-identifiant').value.trim(),
    id_suivi: $('f-suivi').value.trim().toUpperCase(),
    commentaire: $('f-commentaire').value.trim(),
  };
  const erreurs = [];
  if (!v.categorie) erreurs.push('la catégorie');
  if (nombreVisible && !(v.nombre_indiv >= 1)) erreurs.push('le nombre d’individus (1 ou plus)');
  if (dimVisible && !(v.longueur_m > 0 && v.largeur_m > 0)) erreurs.push('la longueur et la largeur');
  if (!v.observateurs) erreurs.push('les observateurs');
  if (!v.date_obs) erreurs.push('la date');
  if (v.identifiant.length < 4) erreurs.push('l’identifiant (4 caractères ou plus)');
  if (erreurs.length) { message('À remplir : ' + erreurs.join(', ') + '.'); return; }

  Object.assign(a, v);
  localStorage.setItem('vigie-observateurs', v.observateurs);
  for (const ph of fiche.photos) if (ph.nouvelle) await enregistrerPhoto(ph.id, ph.blob);
  if (fiche.retirees.length) await supprimerPhotos(fiche.retirees);
  fiche.el.photos = fiche.photos.map((ph) => ph.id);
  fiche.el.modifie = Date.now();
  fiche.el.envoye = null; // nouveau ou modifié : à (r)envoyer
  await enregistrerElement(fiche.el);

  const etaitNouveau = fiche.nouveau;
  fermerFiche();
  if (etaitNouveau) annulerTrace();
  await dessinerElements();
  ctx.etat(etaitNouveau ? 'Élément enregistré dans le téléphone' : 'Modifications enregistrées', 'ok');
});

$('fiche-annuler').onclick = () => {
  const etaitNouveau = fiche && fiche.nouveau;
  fermerFiche();
  if (etaitNouveau && trace) {
    // Retour au tracé pour corriger, plutôt que tout perdre.
    if (trace.type === 'point') annulerTrace();
    else { $('bandeau-trace').hidden = false; majTrace(); }
  }
};

$('fiche-supprimer').onclick = async () => {
  const el = fiche.el;
  if (!confirm(`Supprimer « ${libelleElement(el)} » et ses photos de ce téléphone?`)) return;
  fermerFiche();
  await supprimerElement(el);
  await dessinerElements();
};

/* ---------------- Modification de la forme ---------------- */

$('fiche-forme').onclick = () => {
  const el = fiche.el;
  fermerFiche();
  commencerForme(el);
};

function commencerForme(el) {
  annulerForme();
  forme = { el, sommets: el.coords.map((c) => [...c]), marqueurs: [], calque: L.layerGroup().addTo(ctx.carte), bouge: false };
  $('outils').hidden = true;
  $('bandeau-trace').hidden = false;
  $('trace-consigne').textContent = el.type === 'point'
    ? 'Glissez le point à sa nouvelle place.'
    : 'Glissez les sommets à leur nouvelle place.';
  $('trace-gps').hidden = $('trace-retirer').hidden = true;
  $('trace-terminer').hidden = false;
  $('trace-terminer').disabled = false;
  $('trace-terminer').textContent = 'Enregistrer';
  $('trace-terminer').onclick = enregistrerForme;
  $('trace-annuler').onclick = annulerForme;

  forme.sommets.forEach((s, i) => {
    const m = L.marker(versCarte(s), {
      draggable: true,
      icon: L.divIcon({ className: 'poignee', iconSize: [26, 26] }),
    }).addTo(forme.calque);
    m.on('drag', () => { forme.sommets[i] = depuisCarte(m.getLatLng()); forme.bouge = true; dessinerForme(); });
    forme.marqueurs.push(m);
  });
  dessinerForme();
}

function dessinerForme() {
  if (forme.ligne) forme.ligne.remove();
  const ll = forme.sommets.map(versCarte);
  if (forme.el.type === 'ligne') forme.ligne = L.polyline(ll, { className: 'trace ligne', weight: 4, interactive: false }).addTo(forme.calque);
  else if (forme.el.type === 'polygone') forme.ligne = L.polygon(ll, { className: 'trace', weight: 3, interactive: false }).addTo(forme.calque);
}

async function enregistrerForme() {
  const el = forme.el;
  if (forme.bouge) {
    el.coords = forme.sommets;
    if (el.type === 'point') el.attributs.ESRIGNSS_H_RMS = null; // déplacé à la main : plus une mesure GPS
    el.modifie = Date.now();
    el.envoye = null;
    await enregistrerElement(el);
  }
  annulerForme();
  await dessinerElements();
  if (ctx) ctx.etat('Forme enregistrée', 'ok');
}

function annulerForme() {
  if (forme) forme.calque.remove();
  forme = null;
  $('bandeau-trace').hidden = true;
  $('outils').hidden = false;
  $('trace-gps').hidden = false;
  $('trace-terminer').textContent = 'Terminer';
  $('trace-terminer').onclick = () => terminerTrace();
  $('trace-annuler').onclick = () => annulerTrace();
}
