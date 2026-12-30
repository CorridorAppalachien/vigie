// Fond de carte en ligne (sans PDF) et préparation pour le hors ligne.
//
// La carte reste en coordonnées « écran » comme pour un PDF (L.CRS.Simple) : ici, une unité =
// un pixel de la grille Web Mercator au zoom 0 (monde de 256 × 256). Au zoom z de Leaflet, les
// tuiles demandées sont donc exactement les tuiles z/x/y habituelles, et la saisie et le tracé de
// visite fonctionnent sans changement (même objet « trans » que pour un PDF).
//
// ➜ Pour ajouter un fond (par exemple une carte préparée au Corridor), ajouter une entrée à FONDS
//   et, si le serveur est nouveau, son adresse à HOTES_TUILES dans sw.js.

const R = 6378137;
const MONDE = 256;
const TOUR = 2 * Math.PI * R;

// Sources : Gouvernement du Québec (MRNF), licence CC BY 4.0.
// zMax : dernier niveau demandé au serveur (au-delà, Leaflet agrandit ce niveau); ko : poids moyen d'une tuile.
const ORTHO = {
  url: (z, x, y) => `https://servicesmatriciels.mern.gouv.qc.ca/erdas-iws/ogc/wmts/Imagerie_Continue/Imagerie_GQ/default/GoogleMapsCompatibleExt2:epsg:3857/${z}/${y}/${x}.jpg`,
  zMax: 18, ko: 14,
};
// Relief ombré lidar, en WMS (celui de Forêt ouverte). Diffusé « dégradé » : pas plus de détail après le zoom 15.
const LIDAR = {
  url: (z, x, y) => {
    const t = TOUR / 2 ** z, minx = -TOUR / 2 + x * t, maxy = TOUR / 2 - y * t;
    return 'https://geoegl.msp.gouv.qc.ca/apis/ws/mffpecofor.fcgi?service=WMS&version=1.3.0&request=GetMap' +
      '&layers=lidar_ombre&styles=&crs=EPSG:3857' +
      `&bbox=${minx.toFixed(2)},${(maxy - t).toFixed(2)},${(minx + t).toFixed(2)},${maxy.toFixed(2)}` +
      '&width=256&height=256&format=image/jpeg';
  },
  zMax: 15, ko: 5,
};

// Courbes de niveau tirées du lidar (même service), transparentes : aux 10 m en vue large,
// aux 5 m à partir du zoom 16 (le serveur n'affiche les 5 m qu'au 1/10 000 et plus près).
const COURBES = {
  url: (z, x, y) => {
    const t = TOUR / 2 ** z, minx = -TOUR / 2 + x * t, maxy = TOUR / 2 - y * t;
    return 'https://geoegl.msp.gouv.qc.ca/apis/ws/mffpecofor.fcgi?service=WMS&version=1.3.0&request=GetMap' +
      `&layers=${z >= 16 ? 'courbes_niveau_5m' : 'courbes_niveau_10m'}&styles=&crs=EPSG:3857` +
      `&bbox=${minx.toFixed(2)},${(maxy - t).toFixed(2)},${(minx + t).toFixed(2)},${maxy.toFixed(2)}` +
      '&width=256&height=256&format=image/png&transparent=true';
  },
  zMax: 17, ko: 8,
  blanc: true, // traits orange du ministère redessinés en blanc (voir TuileSource)
  opacite: 0.5,
};

export const FONDS = {
  ortho: { nom: 'Ortho', couches: [ORTHO] },
  lidar: { nom: 'Lidar', couches: [LIDAR] },
  courbes: { nom: 'Ortho + courbes', couches: [ORTHO, COURBES] },
};
const ORDRE = ['ortho', 'lidar', 'courbes'];
export const ATTRIBUTION = 'Imagerie et lidar © Gouvernement du Québec';

const Z_MIN_HORS_LIGNE = 11;          // la vue d'ensemble de la région
const MAX_TUILES = 6000;               // ≈ 80 Mo : au-delà, demander de rapprocher la vue
const CACHE_TUILES = 'fonds-vigie';    // même nom dans sw.js (hors du préfixe « vigie- » des versions)
const SIMULTANES = 4;                  // politesse envers les serveurs publics

/* ---------------- Conversions ---------------- */

const versMonde = (lat, lon) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * MONDE, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * MONDE];
};
const depuisMonde = (px, py) => ({
  lon: (px / MONDE) * 360 - 180,
  lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / MONDE))) * 180) / Math.PI,
});

// Même interface que creerTransformation (geo.js) pour un PDF.
export const transMercator = {
  localiser(lat, lon) {
    const [px, py] = versMonde(lat, lon);
    return { px, py, dedans: true, distanceHors: 0, pxParMetre: MONDE / (TOUR * Math.cos((lat * Math.PI) / 180)), angleNord: 0 };
  },
  versLatLon: depuisMonde,
};
export const versCarteLL = (lat, lon) => { const [px, py] = versMonde(lat, lon); return L.latLng(-py, px); };

/* ---------------- Couches Leaflet ---------------- */

const TuileSource = L.TileLayer.extend({
  initialize(source, options) {
    this._source = source;
    L.TileLayer.prototype.initialize.call(this, '', options);
  },
  getTileUrl(c) { return this._source.url(c.z, c.x, c.y); },
  // Source « blanc » : on dessine la tuile dans un canevas et les pixels orangés (traits) deviennent
  // blancs, transparence gardée; les chiffres (foncés) et leur halo restent tels quels.
  createTile(c, fini) {
    if (!this._source.blanc) return L.TileLayer.prototype.createTile.call(this, c, fini);
    const canevas = document.createElement('canvas');
    canevas.width = canevas.height = 256;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const g = canevas.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 256, 256);
      const d = g.getImageData(0, 0, 256, 256), p = d.data;
      for (let i = 0; i < p.length; i += 4) {
        if (p[i + 3] && p[i] - p[i + 2] > 40) { p[i] = p[i + 1] = p[i + 2] = 255; }
      }
      g.putImageData(d, 0, 0);
      fini(null, canevas);
    };
    img.onerror = (e) => fini(e, canevas);
    img.src = this.getTileUrl(c);
    return canevas;
  },
});

export function couchesFond(cle) {
  return L.layerGroup(FONDS[cle].couches.map((s, i) => new TuileSource(s, {
    maxNativeZoom: s.zMax, maxZoom: 21, minZoom: 3, crossOrigin: 'anonymous', zIndex: i + 1, className: 'tuile-fond', opacity: s.opacite ?? 1,
    bounds: [[-MONDE, 0], [0, MONDE]], keepBuffer: 4,
  })));
}

export const fondSuivant = (cle) => ORDRE[(ORDRE.indexOf(cle) + 1) % ORDRE.length];
export const fondChoisi = () => (FONDS[localStorage.getItem('vigie-fond')] ? localStorage.getItem('vigie-fond') : 'ortho');
export const memoriserFond = (cle) => localStorage.setItem('vigie-fond', cle);

/* ---------------- Hors ligne ---------------- */

// Tuiles couvrant les limites (coordonnées carte) pour TOUS les fonds (on peut changer de fond sans
// réseau), du zoom 11 au zoom max de chaque couche.
export function tuilesZone(limites) {
  const x0 = limites.getWest(), x1 = limites.getEast(), y0 = -limites.getNorth(), y1 = -limites.getSouth();
  const urls = [];
  let ko = 0;
  for (const s of new Set(Object.values(FONDS).flatMap((f) => f.couches))) {
    for (let z = Z_MIN_HORS_LIGNE; z <= s.zMax; z++) {
      const k = 2 ** z / MONDE, max = 2 ** z - 1;
      const borne = (v) => Math.min(max, Math.max(0, Math.floor(v * k)));
      for (let x = borne(x0); x <= borne(x1); x++) {
        for (let y = borne(y0); y <= borne(y1); y++) { urls.push(s.url(z, x, y)); ko += s.ko; }
      }
    }
  }
  return { urls, mo: ko / 1024, tropGrand: urls.length > MAX_TUILES };
}

// Télécharge les tuiles absentes du cache. suivi(fait, total) ; annuler() → true pour arrêter.
export async function telechargerTuiles(urls, suivi, annuler) {
  const cache = await caches.open(CACHE_TUILES);
  let fait = 0, echecs = 0, i = 0;
  const travailleur = async () => {
    while (i < urls.length && !annuler()) {
      const url = urls[i++];
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { mode: 'cors' });
          if (r.ok) await cache.put(url, r); else echecs++;
        }
      } catch { echecs++; }
      suivi(++fait, urls.length);
    }
  };
  await Promise.all(Array.from({ length: SIMULTANES }, travailleur));
  return { fait, echecs, annule: annuler() };
}

export async function tailleTuiles() {
  if (!('caches' in window) || !(await caches.has(CACHE_TUILES))) return 0;
  return (await (await caches.open(CACHE_TUILES)).keys()).length;
}
export const viderTuiles = () => caches.delete(CACHE_TUILES);
