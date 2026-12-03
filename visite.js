// Tracé de visite : enregistre le chemin parcouru, de « Démarrer » à « Arrêter ».
// Facultatif, et indépendant de la saisie : on peut placer points, lignes et polygones pendant qu'il roule.
//
// Une application web ne reçoit le GPS que si elle est ouverte à l'écran. Quand Vigie passe en
// arrière-plan (écran éteint, appareil photo, autre application), le tracé est en pause; à la reprise,
// il continue s'il n'y a presque pas eu de déplacement, sinon il commence un nouveau segment
// (un trou, jamais une ligne droite inventée).
// Le tracé est enregistré dans le téléphone au fur et à mesure (élément de type « visite »).
import { listerElements, enregistrerElement, supprimerElement } from './stockage.js';
import { normaliserObservateurs, avis, proprieteChoisie } from './saisie.js';

const $ = (id) => document.getElementById(id);

const PRECISION_MAX = 30;   // m : positions moins précises ignorées
const DISTANCE_MIN = 5;     // m entre deux positions retenues
const DELAI_MIN = 2000;     // ms entre deux positions retenues
const VITESSE_MAX = 30;     // m/s : au-delà, saut du GPS ignoré
const RACCORD_MAX = 30;     // m : à la reprise après une pause, en deçà on continue le même segment
const DELAI_SAUVEGARDE = 5000; // au pire, quelques secondes perdues si la page est arrêtée net

let ctx = null;        // { carte, trans, meta, position(), etat() }
let visite = null;     // élément en cours sur cette carte
let derniereT = 0;     // heure de la dernière position retenue
let pause = false;     // interruption : la prochaine position raccorde ou ouvre un segment
let calque = null;
let minuterie = null;

/* ---------------- Utilitaires ---------------- */

const R = 6371008.8;
function distance([la1, lo1], [la2, lo2]) {
  const r = Math.PI / 180;
  const a = Math.sin(((la2 - la1) * r) / 2) ** 2 +
    Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
export const formatDistance = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m) + ' m');
export function formatDuree(ms) {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}
const nbPositions = (v) => v.segments.reduce((n, s) => n + s.length, 0);
const versCarte = ([lat, lon]) => {
  const r = ctx.trans.localiser(lat, lon);
  return L.latLng(-r.py, r.px);
};

/* ---------------- Ouverture / fermeture de la carte ---------------- */

export async function demarrerVisite(contexte) {
  ctx = contexte;
  calque = L.layerGroup().addTo(ctx.carte);
  visite = (await listerElements()).find((e) => e.type === 'visite' && e.en_cours && e.carte === ctx.meta.id) || null;
  if (visite) {
    pause = true;
    avis(`Tracé de visite repris (${formatDistance(visite.attributs.distance_m)} jusqu’ici).`);
  }
  $('bouton-visite').hidden = false;
  majBouton();
  dessiner();
}

// Fermeture de la carte : le tracé reste « en cours » et reprend à la réouverture de la carte.
export function quitterVisite() {
  clearTimeout(minuterie);
  if (visite) enregistrerElement(visite).catch(console.error);
  if (calque) calque.remove();
  ctx = visite = calque = null;
  $('bouton-visite').hidden = true;
}

// Vigie passe en arrière-plan : on enregistre tout de suite (la page peut être arrêtée).
export function pauseVisite() {
  if (!visite) return;
  pause = true;
  clearTimeout(minuterie);
  enregistrerElement(visite).catch(console.error);
}

/* ---------------- Positions ---------------- */

export function positionVisite(pos) {
  if (!visite || !(pos.precision <= PRECISION_MAX)) return;
  const t = Date.now();
  const p = [Math.round(pos.lat * 1e7) / 1e7, Math.round(pos.lon * 1e7) / 1e7];
  const segs = visite.segments;
  const a = visite.attributs;

  if (!segs.length) {
    segs.push([p]);
  } else {
    const d = distance(segs[segs.length - 1].at(-1), p);
    if (pause) {
      pause = false;
      if (d > RACCORD_MAX) segs.push([p]);       // déplacement pendant la pause : nouveau segment
      else if (d >= DISTANCE_MIN) { segs[segs.length - 1].push(p); a.distance_m += d; }
      else { derniereT = t; return; }
    } else {
      if (d < DISTANCE_MIN || t - derniereT < DELAI_MIN) return;
      if (d / ((t - derniereT) / 1000) > VITESSE_MAX) return;
      segs[segs.length - 1].push(p);
      a.distance_m += d;
    }
  }
  derniereT = t;
  a.fin = t;
  a.nb_positions = nbPositions(visite);
  majBouton();
  dessiner();
  if (!minuterie) {
    minuterie = setTimeout(() => {
      minuterie = null;
      if (visite) enregistrerElement(visite).catch(console.error);
    }, DELAI_SAUVEGARDE);
  }
}

/* ---------------- Démarrer / arrêter ---------------- */

async function demarrer() {
  const p = proprieteChoisie(); // ouvre le choix de propriété au besoin
  if (!p) return;
  let obs = localStorage.getItem('vigie-observateurs') || '';
  if (!obs) {
    const r = prompt('Observateurs (Prénom Nom, Prénom Nom) :', '');
    if (r === null) return;
    obs = normaliserObservateurs(r);
    if (obs) localStorage.setItem('vigie-observateurs', obs);
  }
  // Un seul tracé en cours à la fois : celui d'une autre carte est terminé.
  for (const autre of (await listerElements()).filter((e) => e.type === 'visite' && e.en_cours)) {
    await terminer(autre);
  }
  const maintenant = new Date();
  const jour = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`;
  visite = {
    id_app: crypto.randomUUID(),
    carte: ctx.meta.id,
    type: 'visite',
    segments: [],
    photos: [],
    cree: maintenant.getTime(),
    envoye: null,
    en_cours: true,
    attributs: {
      date_obs: jour,
      observateurs: obs,
      propriete: p.code,
      code_projet: p.code,
      organisme: p.organisme,
      debut: maintenant.getTime(),
      fin: maintenant.getTime(),
      distance_m: 0,
      nb_positions: 0,
    },
  };
  pause = false;
  derniereT = 0;
  await enregistrerElement(visite);
  avis('Tracé de visite démarré. Gardez Vigie ouverte à l’écran : le GPS s’arrête si l’écran s’éteint.', 10000);
  majBouton();
  const pos = ctx.position();
  if (pos) positionVisite(pos);
}

// Termine un tracé; un tracé de moins de deux positions n'est pas gardé.
async function terminer(v) {
  v.en_cours = false;
  v.modifie = Date.now();
  if (!v.segments.some((s) => s.length > 1)) {
    await supprimerElement(v);
    return false;
  }
  await enregistrerElement(v);
  return true;
}

async function arreter() {
  const a = visite.attributs;
  if (!confirm(`Arrêter le tracé de visite?\n\n${formatDistance(a.distance_m)} en ${formatDuree(a.fin - a.debut)}.`)) return;
  clearTimeout(minuterie);
  minuterie = null;
  const garde = await terminer(visite);
  visite = null;
  majBouton();
  dessiner();
  avis(garde
    ? `Tracé de visite enregistré : ${formatDistance(a.distance_m)}. Il partira avec le prochain envoi.`
    : 'Tracé trop court : rien n’a été gardé.');
  if (ctx && ctx.rafraichir) await ctx.rafraichir();
}

$('bouton-visite').onclick = () => {
  if (!ctx) return;
  if (visite) arreter(); else demarrer();
};

/* ---------------- Affichage ---------------- */

function majBouton() {
  const b = $('bouton-visite');
  b.classList.toggle('actif', !!visite);
  b.setAttribute('aria-label', visite ? 'Arrêter le tracé de visite' : 'Démarrer le tracé de visite');
  $('visite-texte').textContent = visite ? `Arrêter · ${formatDistance(visite.attributs.distance_m)}` : 'Tracé de visite';
}

function dessiner() {
  if (!calque) return;
  calque.clearLayers();
  if (!visite) return;
  for (const s of visite.segments) {
    if (s.length > 1) L.polyline(s.map(versCarte), { className: 'visite en-cours', weight: 4, interactive: false }).addTo(calque);
  }
}
