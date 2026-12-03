// Préparation et partage du fichier .zip destiné au Corridor (format du pilote GAP).
//   points.geojson, lignes.geojson, polygones.geojson (WGS 84) + photos/<identifiant>.jpg
import { listerElements, lirePhoto, marquerEnvoyes } from './stockage.js';
import { creerZip } from './zip.js';

//   + traces.geojson : tracés de visite (MultiLineString, un segment par portion enregistrée sans interruption)
const FICHIERS = { point: 'points.geojson', ligne: 'lignes.geojson', polygone: 'polygones.geojson', visite: 'traces.geojson' };
const LIMITE_COURRIEL = 20 * 1024 * 1024;
const arrondir = ([lat, lon]) => [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7];

function geometrie(el) {
  const c = el.coords.map(arrondir);
  if (el.type === 'point') return { type: 'Point', coordinates: c[0] };
  if (el.type === 'ligne') return { type: 'LineString', coordinates: c };
  return { type: 'Polygon', coordinates: [[...c, c[0]]] };
}

// Date et heure locales, sans fuseau : « 2026-12-03T10:15:00 »
const dateHeure = (ms) => {
  const d = new Date(ms), z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
};

function entiteVisite(el) {
  const a = el.attributs;
  const segments = el.segments.filter((s) => s.length > 1).map((s) => s.map(arrondir));
  if (!segments.length) return null;
  return {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: segments },
    properties: {
      id_app: el.id_app,
      date_obs: a.date_obs,
      observateurs: a.observateurs,
      propriete: a.propriete,
      code_projet: a.code_projet,
      organisme: a.organisme,
      debut: dateHeure(a.debut),
      fin: dateHeure(a.fin),
      distance_m: Math.round(a.distance_m),
      nb_positions: a.nb_positions,
    },
  };
}

function entite(el) {
  if (el.type === 'visite') return entiteVisite(el);
  const a = el.attributs;
  const proprietes = {
    id_app: el.id_app,
    date_obs: a.date_obs,
    observateurs: a.observateurs,
    propriete: a.propriete,
    code_projet: a.code_projet,
    organisme: a.organisme,
    identifiant: a.identifiant,
    categorie: a.categorie,
    sous_categorie: a.sous_categorie || null,
    nombre_indiv: a.nombre_indiv,
    longueur_m: a.longueur_m,
    largeur_m: a.largeur_m,
    id_suivi: a.id_suivi || null,
    commentaire: a.commentaire || null,
    photos: el.photos.join(','),
  };
  if (el.type === 'point') proprietes.ESRIGNSS_H_RMS = a.ESRIGNSS_H_RMS ?? null;
  return { type: 'Feature', geometry: geometrie(el), properties: proprietes };
}

export async function compterAEnvoyer() {
  const els = await listerElements();
  return { total: els.length, aEnvoyer: els.filter((e) => !e.envoye).length };
}

export async function preparerEnvoi(tous = false) {
  // Un tracé de visite en cours ne part pas : il partira une fois arrêté.
  const els = (await listerElements()).filter((e) => !e.en_cours && (tous || !e.envoye));
  if (!els.length) return null;

  const fichiers = [];
  for (const type of ['point', 'ligne', 'polygone', 'visite']) {
    const choix = els.filter((e) => e.type === type).map(entite).filter(Boolean);
    if (!choix.length) continue;
    fichiers.push({
      nom: FICHIERS[type],
      donnees: JSON.stringify({ type: 'FeatureCollection', features: choix }, null, 1),
    });
  }
  for (const el of els) {
    for (const id of el.photos) {
      const p = await lirePhoto(id);
      if (p) fichiers.push({ nom: `photos/${id}.jpg`, donnees: p.blob });
    }
  }

  const codes = [...new Set(els.map((e) => e.attributs.code_projet))].sort();
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const heure = `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const nom = `GAP_${codes.length <= 3 ? codes.join('-') : 'plusieurs'}_${date}_${heure}.zip`;

  const blob = await creerZip(fichiers);
  return { blob, nom, ids: els.map((e) => e.id_app), n: els.length };
}

// Partage par le menu du téléphone si possible, sinon téléchargement.
// Retourne 'partage', 'telecharge' ou 'annule'.
export async function partager({ blob, nom }) {
  const fichier = new File([blob], nom, { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
    try {
      await navigator.share({ files: [fichier], title: nom, text: 'Données de terrain pour le Corridor appalachien' });
      return 'partage';
    } catch (err) {
      if (err.name === 'AbortError') return 'annule';
      console.warn('Partage impossible, téléchargement à la place', err);
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return 'telecharge';
}

export { marquerEnvoyes, LIMITE_COURRIEL };
