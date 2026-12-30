import * as pdfjsLib from './lib/pdf.min.mjs';
import { lireGeoref, creerTransformation } from './geo.js';
import { listerCartes, lireCarte, lireFichier, ajouterCarte, supprimerCarte, listerElements, majCarte } from './stockage.js';
import { demarrerSaisie, arreterSaisie, rafraichirSaisie, avis } from './saisie.js';
import {
  FONDS, ATTRIBUTION, transMercator, versCarteLL, couchesFond, fondSuivant, fondChoisi, memoriserFond,
  tuilesZone, telechargerTuiles, tailleTuiles, viderTuiles,
} from './fond.js';
import { demarrerVisite, quitterVisite, positionVisite, pauseVisite } from './visite.js';
import { preparerEnvoi, partager, marquerEnvoyes, LIMITE_COURRIEL } from './envoi.js';
import { LISTES } from './listes.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const MAX_PIXELS = 12e6; // taille de l'image rendue (≈ 5× une page lettre)

/* ---------------- Accueil : liste des cartes ---------------- */

function message(txt) {
  $('message').textContent = txt;
  $('message').hidden = !txt;
}

const taille = (o) => (o > 1048576 ? (o / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.round(o / 1024) + ' ko');

async function afficherListe() {
  const [cartes, elements] = await Promise.all([listerCartes(), listerElements()]);
  cartes.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const ul = $('liste');
  ul.replaceChildren();
  $('vide').hidden = cartes.length > 0;
  for (const c of cartes) {
    const tous = elements.filter((e) => e.carte === c.id);
    const enCours = tous.some((e) => e.en_cours);
    const siens = tous.filter((e) => !e.en_cours);
    const nouveaux = siens.filter((e) => !e.envoye).length;
    const li = document.createElement('li');
    const ouvrir = document.createElement('button');
    ouvrir.className = 'ouvrir';
    ouvrir.innerHTML = '<span class="nom"></span><span class="details"></span>';
    const fond = c.type === 'fond';
    const zones = (c.zones || []).length;
    ouvrir.querySelector('.nom').textContent = fond ? nomFond(c) : c.nom;
    ouvrir.querySelector('.details').textContent =
      (c.propriete && !fond ? c.propriete + ' · ' : '') +
      `${siens.length} élément${siens.length > 1 ? 's' : ''}` +
      (nouveaux ? ` (${nouveaux} à envoyer)` : '') +
      (fond ? ` · ${zones ? `${zones} zone${zones > 1 ? 's' : ''} hors ligne` : 'en ligne seulement'}` : ` · ${taille(c.taille)}`) +
      (enCours ? ' · tracé de visite en cours (reprend à l’ouverture)' : '');
    ouvrir.onclick = () => ouvrirCarteEnregistree(c);
    const suppr = document.createElement('button');
    suppr.className = 'supprimer';
    suppr.setAttribute('aria-label', 'Retirer ' + (c.type === 'fond' ? nomFond(c) : c.nom));
    suppr.textContent = '✕';
    suppr.onclick = async () => {
      const avert = nouveaux ? `\nSes ${nouveaux} élément(s) non envoyé(s) restent dans le téléphone et pourront être envoyés.` : '';
      if (!confirm(`Retirer la carte « ${fond ? nomFond(c) : c.nom} » de ce téléphone?${avert}`)) return;
      await supprimerCarte(c.id);
      afficherListe();
    };
    li.append(ouvrir, suppr);
    ul.append(li);
  }
  afficherEnvoi(elements.filter((e) => !e.en_cours)); // un tracé en cours ne part pas
}

// Codes de propriété GAP présents dans le nom du fichier, comme mots entiers
// (séparés par _ - espace ou point), sans tenir compte des majuscules.
// « SPCI-Sentier » l'emporte sur « SPCI » quand les deux sont trouvés.
const CODES = [...new Set(LISTES.proprietes.map((p) => p.code))].filter((c) => c !== 'AUTRE' && c !== 'HORS');
function codesDansNom(nom) {
  const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const trouves = CODES.filter((c) => new RegExp(`(^|[_\\-\\s.])${echapper(c)}($|[_\\-\\s.])`, 'i').test(nom));
  return trouves.filter((c) => !trouves.some((autre) => autre !== c && autre.toLowerCase().includes(c.toLowerCase())));
}

function nouvelleMeta(nom, taille) {
  const codes = codesDansNom(nom);
  return {
    id: crypto.randomUUID(), nom, ajout: Date.now(), taille,
    propriete: codes.length === 1 ? codes[0] : null,
    proprieteDetectee: codes.length === 1,      // message à la première ouverture
    candidats: codes.length > 1 ? codes : null, // choix limité à ces propriétés
  };
}

$('fichier').addEventListener('change', async (e) => {
  const fichiers = [...e.target.files];
  e.target.value = '';
  const refuses = [];
  for (const f of fichiers) {
    message(`Lecture de ${f.name}…`);
    try {
      const octets = await f.arrayBuffer();
      const georef = await lireGeoref(octets.slice(0));
      if (!georef) { refuses.push(f.name); continue; }
      await ajouterCarte(nouvelleMeta(f.name.replace(/\.pdf$/i, ''), f.size), octets);
    } catch (err) {
      console.error(err);
      refuses.push(f.name);
    }
  }
  message(refuses.length ? `Non géoréférencé ou illisible : ${refuses.join(', ')}` : '');
  afficherListe();
});

// Carte sans PDF : fond de carte en ligne. Son nom suit la propriété choisie.
const nomFond = (c) => `Fond de carte${c.propriete ? ' – ' + (c.propriete === 'HORS' ? 'hors propriété' : c.propriete) : ''}`;

$('nouveau-fond').onclick = async () => {
  const meta = { id: crypto.randomUUID(), type: 'fond', nom: 'Fond de carte', ajout: Date.now(), taille: 0, propriete: null, zones: [] };
  await majCarte(meta);
  ouvrirCarteEnregistree(meta);
};

/* ---------------- Accueil : envoi au Corridor ---------------- */

let envoiPret = null; // { blob, nom, ids, n } : préparé, en attente du toucher « Partager »

function afficherEnvoi(elements) {
  const aEnvoyer = elements.filter((e) => !e.envoye).length;
  $('envoi').hidden = elements.length === 0;
  $('envoi-resume').textContent = aEnvoyer
    ? `${aEnvoyer} élément${aEnvoyer > 1 ? 's' : ''} à envoyer (sur ${elements.length}).`
    : `Tout a été envoyé (${elements.length} élément${elements.length > 1 ? 's' : ''}).`;
  $('envoyer').disabled = aEnvoyer === 0 && !envoiPret;
  if (!envoiPret) $('envoyer').textContent = 'Préparer l’envoi au Corridor';
}

function messageEnvoi(txt) {
  $('envoi-message').textContent = txt;
  $('envoi-message').hidden = !txt;
}

// Deux temps : préparer le fichier, puis partager. Le partage doit suivre
// immédiatement un toucher, sinon le téléphone le refuse.
async function preparer(tous) {
  messageEnvoi('Préparation du fichier…');
  try {
    envoiPret = await preparerEnvoi(tous);
  } catch (err) {
    console.error(err);
    messageEnvoi('Impossible de préparer le fichier.');
    return;
  }
  if (!envoiPret) { messageEnvoi('Rien à envoyer.'); return; }
  const lourd = envoiPret.blob.size > LIMITE_COURRIEL;
  messageEnvoi(
    `${envoiPret.nom} : ${envoiPret.n} élément${envoiPret.n > 1 ? 's' : ''}, ${taille(envoiPret.blob.size)}.` +
    (lourd ? ' Trop lourd pour un courriel : choisissez Drive ou un autre service de partage.' : ''),
  );
  $('envoyer').disabled = false;
  $('envoyer').textContent = 'Partager le fichier';
}

$('envoyer').onclick = async () => {
  if (!envoiPret) return preparer(false);
  const pret = envoiPret;
  const resultat = await partager(pret);
  if (resultat === 'annule') return;
  if (resultat === 'telecharge' &&
      !confirm(`Le fichier ${pret.nom} est enregistré dans Téléchargements.\n\n` +
               'Joignez-le à votre courriel au Corridor appalachien.\n\n' +
               'Touchez OK une fois le courriel envoyé : les éléments seront marqués comme envoyés.\n' +
               'Pas encore envoyé? Touchez Annuler : ils resteront à envoyer.')) {
    return;
  }
  await marquerEnvoyes(pret.ids, Date.now());
  envoiPret = null;
  messageEnvoi(resultat === 'partage' ? 'Fichier partagé. Éléments marqués comme envoyés.' : 'Éléments marqués comme envoyés.');
  afficherListe();
};

$('renvoyer-tout').onclick = () => {
  envoiPret = null;
  preparer(true);
};

/* ---------------- Vue carte ---------------- */

let carte = null, urlImage = null, trans = null, idSuivi = null, verrouEcran = null;
let suivre = true, derniere = null, capBoussole = null, capAffiche = null;
let marqueurPos = null, cercle = null, fleche = null;

const declinaison = () => parseFloat(localStorage.getItem('declinaison') ?? '-14.5') || 0;
$('declinaison').value = declinaison();
$('declinaison').addEventListener('change', (e) => localStorage.setItem('declinaison', e.target.value));

async function ouvrirCarteEnregistree(meta) {
  demanderBoussole(); // avant tout « await » : doit rester dans le geste de l'utilisateur
  envoiPret = null;
  messageEnvoi('');
  if (meta.type === 'fond') {
    history.pushState({ carte: meta.id }, '');
    return ouvrirFond(meta);
  }
  const f = await lireFichier(meta.id);
  history.pushState({ carte: meta.id }, '');
  await ouvrirCarte(f.octets, meta);
}

async function ouvrirCarte(octets, meta) {
  $('accueil').hidden = true;
  $('vue-carte').hidden = false;
  $('titre-carte').textContent = meta.nom;
  $('chargement').hidden = false;
  try {
    const georef = await lireGeoref(octets.slice(0));
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(octets.slice(0)) }).promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const echelle = Math.min(8, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
    const vp = page.getViewport({ scale: echelle });

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, background: 'white' }).promise;
    const W = canvas.width, H = canvas.height;
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    canvas.width = canvas.height = 0;
    pdf.destroy();
    urlImage = URL.createObjectURL(blob);

    trans = georef && creerTransformation(georef, (x, y) => vp.convertToViewportPoint(x, y));

    const limites = [[-H, 0], [0, W]];
    carte = L.map('carte', {
      crs: L.CRS.Simple, minZoom: -6, maxZoom: 2, zoomSnap: 0.25, zoomDelta: 0.5,
      attributionControl: false, zoomControl: false,
    });
    L.imageOverlay(urlImage, limites).addTo(carte);
    carte.fitBounds(limites);
    carte.setMinZoom(carte.getZoom() - 1);
    carte.setMaxBounds(L.latLngBounds(limites).pad(0.3));

    if (!trans) {
      etat('Carte sans géoréférencement : position et saisie non disponibles', 'erreur');
      $('outils').hidden = true;
      suivre = true;
      demarrerBoussole();
      garderEcranAllume();
    } else {
      await demarrerOutils(meta, 1);
    }
  } catch (err) {
    console.error(err);
    etat('Impossible d’afficher cette carte', 'erreur');
  } finally {
    $('chargement').hidden = true;
  }
}

// Commun au PDF et au fond de carte : GPS, saisie, tracé de visite, boussole, écran allumé.
// zoomDetail : zoom maximal quand on cadre un élément de la liste.
async function demarrerOutils(meta, zoomDetail) {
  suivre = true;
  $('recentrer').classList.remove('actif');
  carte.on('dragstart', () => { suivre = false; $('recentrer').classList.add('actif'); });
  $('outils').hidden = false;
  demarrerPosition();
  await demarrerSaisie({ carte, trans, meta, position: () => derniere, etat, zoomDetail });
  await demarrerVisite({ carte, trans, meta, position: () => derniere, etat, rafraichir: rafraichirSaisie });
  demarrerBoussole();
  garderEcranAllume();
}

/* ---------------- Fond de carte (sans PDF) ---------------- */

let metaFond = null, coucheFond = null, cleFond = null, zonesFond = null, centrerSurGps = false, telechargement = null;

async function ouvrirFond(meta) {
  $('accueil').hidden = true;
  $('vue-carte').hidden = false;
  $('titre-carte').textContent = nomFond(meta);
  $('commandes-fond').hidden = false;
  $('attribution').textContent = ATTRIBUTION;
  metaFond = meta;
  trans = transMercator;
  carte = L.map('carte', {
    crs: L.CRS.Simple, minZoom: 5, maxZoom: 21, zoomSnap: 0.25, zoomDelta: 0.5,
    attributionControl: false, zoomControl: false,
  });
  changerFond(fondChoisi());
  // Dernière vue de cette carte; sinon le sud du Québec, puis la première position GPS.
  const v = meta.vue;
  carte.setView(v ? versCarteLL(v.lat, v.lon) : versCarteLL(45.4, -72.3), v ? v.zoom : 8);
  centrerSurGps = !v;
  carte.on('moveend', memoriserVue);
  zonesFond = L.layerGroup().addTo(carte);
  dessinerZones();
  await demarrerOutils(meta, 18);
  $('titre-carte').textContent = nomFond(meta);
}

function changerFond(cle) {
  if (coucheFond) coucheFond.remove();
  cleFond = cle;
  memoriserFond(cle);
  coucheFond = couchesFond(cle).addTo(carte); // tuiles sous les éléments (volets distincts de Leaflet)
  $('bouton-fond').textContent = `Fond : ${FONDS[cle].nom}`;
}
$('bouton-fond').onclick = () => changerFond(fondSuivant(cleFond));

let minuterieVue = null;
function memoriserVue() {
  clearTimeout(minuterieVue);
  minuterieVue = setTimeout(() => {
    if (!carte || !metaFond) return;
    const c = carte.getCenter(), p = transMercator.versLatLon(c.lng, -c.lat);
    metaFond.vue = { lat: p.lat, lon: p.lon, zoom: carte.getZoom() };
    majCarte(metaFond);
  }, 1000);
}

function dessinerZones() {
  zonesFond.clearLayers();
  for (const z of metaFond.zones || []) {
    L.rectangle(z.limites, { className: 'zone-hors-ligne', interactive: false }).addTo(zonesFond);
  }
}

// Garde la zone affichée (plus une marge) pour l'utiliser sans réseau.
$('bouton-hors-ligne').onclick = async () => {
  if (telechargement) { telechargement.annule = true; return; }
  const limites = carte.getBounds().pad(0.15);
  const { urls, mo, tropGrand } = tuilesZone(limites);
  if (tropGrand) {
    avis('Zone trop grande pour le hors ligne : rapprochez la vue (environ 6 km de côté au plus), puis recommencez.', 10000);
    return;
  }
  if (!navigator.onLine) { avis('Pas de réseau : la zone se prépare avant de partir, idéalement sur Wi-Fi.'); return; }
  if (!confirm(`Garder la zone affichée pour l’utiliser sans réseau?\n\n` +
               `${Object.values(FONDS).map((f) => f.nom).join(' et ')} : environ ${Math.max(1, Math.round(mo))} Mo (${urls.length} tuiles). ` +
               `Idéalement sur Wi-Fi.\n\nLa carte reste utilisable pendant le téléchargement.`)) return;
  const t = telechargement = { annule: false, meta: metaFond };
  const bouton = $('bouton-hors-ligne');
  bouton.classList.add('actif');
  const r = await telechargerTuiles(urls, (fait, total) => {
    bouton.textContent = `Arrêter · ${Math.floor((fait / total) * 100)} %`;
  }, () => t.annule);
  telechargement = null;
  bouton.classList.remove('actif');
  bouton.textContent = 'Hors ligne';
  if (metaFond !== t.meta) return; // carte fermée pendant le téléchargement
  if (r.annule) { avis('Téléchargement arrêté : la zone n’est que partiellement gardée.'); return; }
  const b = limites;
  metaFond.zones = [...(metaFond.zones || []), {
    limites: [[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]], date: Date.now(),
  }];
  await majCarte(metaFond);
  dessinerZones();
  avis(r.echecs
    ? `Zone gardée, mais ${r.echecs} tuile(s) n’ont pas pu être téléchargées (réseau ou serveur). Recommencez pour compléter.`
    : 'Zone gardée pour le hors ligne (tous les fonds), encadrée en pointillé.', 10000);
};

function fermerFond() {
  if (telechargement) telechargement.annule = true;
  clearTimeout(minuterieVue);
  $('commandes-fond').hidden = true;
  metaFond = coucheFond = cleFond = zonesFond = null;
  centrerSurGps = false;
}

function fermerCarte() {
  fermerFond();
  quitterVisite();
  arreterSaisie();
  if (idSuivi !== null) navigator.geolocation.clearWatch(idSuivi);
  clearInterval(simulation);
  idSuivi = null;
  window.removeEventListener(EVT_BOUSSOLE, surOrientation);
  if (verrouEcran) verrouEcran.release().catch(() => {});
  verrouEcran = null;
  if (carte) carte.remove();
  if (urlImage) URL.revokeObjectURL(urlImage);
  carte = urlImage = trans = derniere = marqueurPos = cercle = fleche = null;
  capBoussole = capAffiche = null;
  $('vue-carte').hidden = true;
  $('accueil').hidden = false;
  afficherListe();
}

$('retour').onclick = () => (history.state && history.state.carte ? history.back() : fermerCarte());
window.addEventListener('popstate', () => { if (carte || !$('vue-carte').hidden) fermerCarte(); });

$('recentrer').onclick = () => {
  suivre = true;
  $('recentrer').classList.remove('actif');
  if (derniere) placerPosition(derniere);
};

function etat(txt, classe = '') {
  $('etat').textContent = txt;
  $('etat').className = 'etat ' + classe;
}

/* ---------------- GPS ---------------- */

let simulation = null;

function demarrerPosition() {
  etat('Recherche du signal GPS…');
  // essai : ?sim=lat,lon[,précision[,vitesse m/s vers l'est]]
  const sim = new URLSearchParams(location.search).get('sim');
  if (sim) {
    const [lat, lon, prec, vitesse] = sim.split(',').map(Number);
    let k = 0;
    const pas = ((vitesse || 0) * 2) / (111320 * Math.cos((lat * Math.PI) / 180)); // degrés de longitude aux 2 s
    const envoyer = () => placerPosition({ lat, lon: lon + pas * k++, precision: prec || 5, cap: null });
    envoyer();
    simulation = setInterval(envoyer, 2000);
    return;
  }
  if (!('geolocation' in navigator)) return etat('GPS non disponible sur cet appareil', 'erreur');
  idSuivi = navigator.geolocation.watchPosition(
    (p) => placerPosition({
      lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy,
      cap: p.coords.speed > 1 && Number.isFinite(p.coords.heading) ? p.coords.heading : null,
    }),
    (e) => etat(e.code === 1 ? 'Localisation refusée : autorisez-la dans les réglages du navigateur' : 'Signal GPS indisponible', 'erreur'),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 },
  );
}

function placerPosition(pos) {
  if (!carte || !trans) return;
  derniere = pos;
  positionVisite(pos);
  const r = trans.localiser(pos.lat, pos.lon);
  derniere.r = r;
  const ll = L.latLng(-r.py, r.px);

  if (!marqueurPos) {
    cercle = L.circle(ll, { radius: 1, className: 'precision', interactive: false }).addTo(carte);
    fleche = L.marker(ll, {
      interactive: false,
      icon: L.divIcon({ className: 'fleche', html: '<div class="cone"><svg viewBox="0 0 80 80"><path d="M40 40 L25 3 A40 40 0 0 1 55 3 Z"/></svg></div>', iconSize: [80, 80] }),
    }).addTo(carte);
    marqueurPos = L.circleMarker(ll, { radius: 8, className: 'position', interactive: false }).addTo(carte);
  }
  cercle.setLatLng(ll).setRadius(pos.precision * r.pxParMetre);
  fleche.setLatLng(ll);
  marqueurPos.setLatLng(ll);
  majFleche();

  const prec = `± ${Math.round(pos.precision)} m`;
  if (r.dedans) etat(prec, pos.precision > 30 ? 'faible' : 'ok');
  else etat(`Hors de la carte, à ${formatDistance(r.distanceHors)} · ${prec}`, 'hors');

  if (centrerSurGps) { // fond de carte ouvert pour la première fois : aller à sa position
    centrerSurGps = false;
    carte.setView(ll, 16);
  } else if (suivre && r.dedans) carte.panTo(ll, { animate: true });
}

const formatDistance = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m) + ' m');

/* ---------------- Boussole ---------------- */

// Android (Chrome) : « deviceorientationabsolute », alpha compté anti-horaire.
// iPhone (Safari) : « deviceorientation » avec webkitCompassHeading (déjà horaire, nord magnétique).
const EVT_BOUSSOLE = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';

function surOrientation(e) {
  const ecran = (screen.orientation ? screen.orientation.angle : window.orientation) || 0;
  let cap;
  if (e.webkitCompassHeading != null && e.webkitCompassHeading >= 0) cap = e.webkitCompassHeading;
  else if (e.alpha != null && (e.absolute || e.type === 'deviceorientationabsolute')) cap = 360 - e.alpha;
  else return;
  capBoussole = (cap + ecran + declinaison() + 720) % 360;
  majFleche();
}

// iPhone : la boussole doit être autorisée, et la demande doit partir d'un toucher de l'utilisateur.
let boussoleAutorisee = null;
function demanderBoussole() {
  const D = window.DeviceOrientationEvent;
  if (boussoleAutorisee || !D || typeof D.requestPermission !== 'function') return;
  boussoleAutorisee = D.requestPermission()
    .then((r) => r === 'granted')
    .catch(() => { boussoleAutorisee = null; return false; });
}

function demarrerBoussole() {
  window.addEventListener(EVT_BOUSSOLE, surOrientation);
}

function majFleche() {
  if (!fleche || !derniere) return;
  const cap = derniere.cap ?? capBoussole;
  const el = fleche.getElement();
  if (!el) return;
  if (cap == null) { el.classList.add('cache'); return; }
  el.classList.remove('cache');
  // lissage avec gestion du passage 359° → 0°
  if (capAffiche == null) capAffiche = cap;
  else capAffiche += ((((cap - capAffiche) % 360) + 540) % 360 - 180) * 0.3;
  el.firstChild.style.transform = `rotate(${capAffiche + derniere.r.angleNord}deg)`;
}

/* ---------------- Écran allumé ---------------- */

async function garderEcranAllume() {
  try {
    if ('wakeLock' in navigator && !document.hidden) verrouEcran = await navigator.wakeLock.request('screen');
  } catch { /* refusé : sans conséquence */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseVisite(); // plus de GPS en arrière-plan : le tracé est en pause
  else if (carte) garderEcranAllume();
});
window.addEventListener('pagehide', pauseVisite);

/* ---------------- Installation sur l'écran d'accueil ---------------- */

const installee = () =>
  navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const estIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPad récent

if (estIOS && !installee() && !localStorage.getItem('vigie-installer-masque')) $('installer-ios').hidden = false;
$('fermer-installer').onclick = () => {
  $('installer-ios').hidden = true;
  localStorage.setItem('vigie-installer-masque', '1');
};

let demandeInstallation = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  demandeInstallation = e;
  $('installer-android').hidden = false;
});
$('installer-android').onclick = async () => {
  if (!demandeInstallation) return;
  demandeInstallation.prompt();
  await demandeInstallation.userChoice;
  demandeInstallation = null;
  $('installer-android').hidden = true;
};
window.addEventListener('appinstalled', () => { $('installer-android').hidden = true; });

/* ---------------- Démarrage ---------------- */

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// Numéro de version affiché en bas de l'accueil : celui du code EN USAGE (et non de la dernière
// version téléchargée, qui ne sert qu'à l'ouverture suivante).
// ⚠ Doit être identique au numéro de CACHE dans sw.js (« vigie-v0.8 » → '0.8').
const VERSION = '0.9';
$('version').textContent = `V ${VERSION}`;

// Vérification sur le poste de développement : sw.js et app.js doivent porter le même numéro.
async function verifierVersion() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname) || !navigator.serviceWorker) return;
  await navigator.serviceWorker.ready;
  const cles = (await caches.keys()).filter((k) => k.startsWith('vigie-v'));
  if (cles.length && !cles.includes(`vigie-v${VERSION}`)) {
    const txt = `⚠ app.js (V ${VERSION}) ≠ sw.js (${cles.join(', ')}) : mettre le même numéro aux deux endroits`;
    console.error(txt);
    $('version').textContent = txt;
    $('version').style.color = '#b3261e';
  }
}
verifierVersion().catch(() => {});

// Réglages : fonds de carte gardés dans le téléphone (zones hors ligne et tuiles déjà vues).
async function afficherTuiles() {
  const n = await tailleTuiles().catch(() => 0);
  $('tuiles-resume').textContent = n
    ? `Fonds de carte gardés dans ce téléphone : ${n} tuiles (environ ${Math.max(1, Math.round((n * 12) / 1024))} Mo).`
    : 'Aucun fond de carte gardé dans ce téléphone.';
  $('vider-tuiles').hidden = !n;
}
$('vider-tuiles').onclick = async () => {
  if (!confirm('Effacer les fonds de carte gardés dans ce téléphone?\n\nLes zones hors ligne devront être préparées de nouveau. Vos éléments ne sont pas touchés.')) return;
  await viderTuiles();
  for (const c of (await listerCartes()).filter((c) => c.type === 'fond' && c.zones?.length)) {
    c.zones = [];
    await majCarte(c);
  }
  afficherTuiles();
  afficherListe();
};
document.querySelector('.reglages').addEventListener('toggle', (e) => { if (e.target.open) afficherTuiles(); });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

afficherListe();

// Essai sur poste : ?pdf=chemin/vers/carte.pdf ajoute ce PDF (une fois) et l'ouvre.
const essai = new URLSearchParams(location.search).get('pdf');
if (essai) {
  (async () => {
    const nom = essai.split('/').pop().replace(/\.pdf$/i, '');
    let meta = (await listerCartes()).find((c) => c.nom === nom);
    if (!meta) {
      const octets = await (await fetch(essai)).arrayBuffer();
      meta = nouvelleMeta(nom, octets.byteLength);
      await ajouterCarte(meta, octets);
    } else {
      meta = await lireCarte(meta.id);
    }
    ouvrirCarteEnregistree(meta);
  })();
}
