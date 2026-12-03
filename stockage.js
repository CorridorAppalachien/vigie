// Stockage dans le téléphone (IndexedDB).
// Base distincte de la version stable (« carte-terrain ») : même adresse GitHub Pages,
// mais aucune donnée partagée entre les deux applications.

const bd = new Promise((ok, ko) => {
  const r = indexedDB.open('vigie', 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    db.createObjectStore('cartes', { keyPath: 'id' });   // métadonnées des cartes
    db.createObjectStore('fichiers', { keyPath: 'id' }); // octets des PDF
    db.createObjectStore('elements', { keyPath: 'id_app' }).createIndex('carte', 'carte');
    db.createObjectStore('photos', { keyPath: 'id' });   // { id, blob }
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
});

async function requete(magasins, mode, fn) {
  const db = await bd;
  return new Promise((ok, ko) => {
    const t = db.transaction(magasins, mode);
    const r = fn(t);
    t.oncomplete = () => ok(r && r.result);
    t.onerror = () => ko(t.error);
  });
}

/* Cartes */
export const listerCartes = () => requete(['cartes'], 'readonly', (t) => t.objectStore('cartes').getAll());
export const lireCarte = (id) => requete(['cartes'], 'readonly', (t) => t.objectStore('cartes').get(id));
export const majCarte = (meta) => requete(['cartes'], 'readwrite', (t) => { t.objectStore('cartes').put(meta); });
export const lireFichier = (id) => requete(['fichiers'], 'readonly', (t) => t.objectStore('fichiers').get(id));
export const ajouterCarte = (meta, octets) =>
  requete(['cartes', 'fichiers'], 'readwrite', (t) => {
    t.objectStore('fichiers').put({ id: meta.id, octets });
    t.objectStore('cartes').put(meta);
  });
// Les éléments saisis sur une carte retirée sont gardés (ils peuvent encore être envoyés).
export const supprimerCarte = (id) =>
  requete(['cartes', 'fichiers'], 'readwrite', (t) => {
    t.objectStore('cartes').delete(id);
    t.objectStore('fichiers').delete(id);
  });

/* Éléments (points, lignes, polygones) */
export const listerElements = () => requete(['elements'], 'readonly', (t) => t.objectStore('elements').getAll());
export const elementsDeCarte = (carte) =>
  requete(['elements'], 'readonly', (t) => t.objectStore('elements').index('carte').getAll(carte));
export const enregistrerElement = (el) => requete(['elements'], 'readwrite', (t) => { t.objectStore('elements').put(el); });
export const supprimerElement = (el) =>
  requete(['elements', 'photos'], 'readwrite', (t) => {
    t.objectStore('elements').delete(el.id_app);
    for (const p of el.photos || []) t.objectStore('photos').delete(p);
  });
export const marquerEnvoyes = (ids, quand) =>
  requete(['elements'], 'readwrite', (t) => {
    const m = t.objectStore('elements');
    for (const id of ids) {
      const r = m.get(id);
      r.onsuccess = () => { if (r.result) { r.result.envoye = quand; m.put(r.result); } };
    }
  });

/* Photos */
export const lirePhoto = (id) => requete(['photos'], 'readonly', (t) => t.objectStore('photos').get(id));
export const enregistrerPhoto = (id, blob) => requete(['photos'], 'readwrite', (t) => { t.objectStore('photos').put({ id, blob }); });
export const supprimerPhotos = (ids) =>
  requete(['photos'], 'readwrite', (t) => { for (const id of ids) t.objectStore('photos').delete(id); });
