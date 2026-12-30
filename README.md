# Vigie – Corridor appalachien

**Version d’essai.** Application web pour noter des observations sur le terrain à partir d’une
carte PDF géoréférencée : on voit sa position GPS sur la carte, on y place des **points, lignes et
polygones** avec une fiche et des photos, puis on **envoie** le tout au Corridor appalachien.

👉 **https://corridorappalachien.github.io/vigie/**

- Fonctionne **hors ligne** une fois installée (pas besoin de réseau en forêt).
- Les cartes et les données **restent dans le téléphone** jusqu’à ce que vous les envoyiez.
  Rien n’est transmis automatiquement, aucun compte n’est nécessaire.
- Android (Chrome) et iPhone (Safari, iOS 17.4 ou plus récent).

## Installation

1. Ouvrir l’adresse ci-dessus :
   - **Android** : dans Chrome, toucher *Installer l’application* (ou menu ⋮ → *Installer l’application*);
   - **iPhone** : dans Safari, bouton Partager → *Sur l’écran d’accueil*.
2. Ouvrir Vigie **à partir de son icône**, une première fois avec du réseau.
   Sur iPhone, c’est important : Safari efface les données d’un site non visité depuis 7 jours,
   mais pas celles d’une application de l’écran d’accueil.
3. *Ajouter une carte PDF* : choisir un PDF géoréférencé (exporté d’ArcGIS Pro avec le
   géoréférencement), reçu par courriel, dans Drive, Fichiers, etc.
4. À la première ouverture d’une carte, autoriser la **localisation**
   (et, sur iPhone, l’accès « mouvement et orientation » pour la boussole).

## Carte sans PDF (fond de carte)

Sans PDF préparé : **Carte sans PDF (fond de carte)** sur l’écran d’accueil. La carte s’ouvre sur votre
position; la propriété se choisit comme pour un PDF. Tout fonctionne de la même façon (points, lignes,
polygones, tracé de visite, envoi).

- **Fond** : *Ortho* (orthophoto du Québec), *Lidar* (relief ombré) ou *Ortho + courbes* (courbes de
  niveau tirées du lidar, en blanc à 50 % : aux 10 m en vue large, aux 5 m à partir du 1/10 000 environ).
  Le bouton passe de l’un à l’autre. Le relief ombré est diffusé simplifié par le ministère : au-delà
  du 1/15 000 environ, l’image est agrandie.
- **Hors ligne** : le fond se télécharge au fur et à mesure, il faut donc du réseau. Avant de partir,
  idéalement sur Wi-Fi, cadrer la propriété et toucher *Hors ligne* : la zone affichée (environ 6 km
  de côté au plus) est gardée dans le téléphone pour tous les fonds, et encadrée en pointillé.
  Compter environ 5 à 15 Mo pour une propriété. Les endroits déjà regardés restent aussi gardés.
- *Réglages* → *Effacer les fonds de carte gardés* libère la place.

Sources : imagerie, relief ombré et courbes de niveau lidar © Gouvernement du Québec (MRNF), licence CC BY 4.0.

## Sur le terrain

**Propriété** : si le nom du PDF contient un code de propriété (ex. `TARJ_suivi_2026.pdf`), elle est
choisie automatiquement; sinon, on la choisit à la première ouverture de la carte. Elle se change
avec la pastille en haut à droite.

- Point bleu : votre position; cercle : précision GPS; cône : direction du téléphone.
  Le bouton ◎ recentre la carte sur vous.
- **Point** : toucher la carte à l’endroit voulu, ou *À ma position*.
- **Ligne** / **Polygone** : toucher la carte pour chaque sommet, ou *Sommet à ma position* en marchant.
  ↶ retire le dernier sommet; *Terminer* ouvre la fiche.
- Avec *À ma position*, une confirmation est demandée si la précision GPS dépasse 10 m,
  avec un avertissement plus fort au-delà de 100 m.
- **Fiche** : catégorie (et sous-catégorie), observateurs, date, identifiant (heure), code de suivi,
  commentaire et jusqu’à 5 photos (facultatives). Selon l’espèce, le nombre d’individus ou la taille de la colonie
  est demandé. Les photos sont réduites automatiquement (moins de 1 Mo chacune).
- **Liste** : tous les éléments de la carte. Toucher un élément (dans la liste ou sur la carte) pour
  modifier sa fiche, *Modifier la forme sur la carte* (glisser les sommets) ou *Supprimer*.

En **orange** : à envoyer. En **violet** : déjà envoyé.

**Tracé de visite** (facultatif) : le bouton *Tracé de visite* enregistre le chemin parcouru jusqu’à
*Arrêter*. Pendant ce temps, on prend des points, lignes et polygones comme d’habitude.
- Gardez Vigie **ouverte à l’écran** : une application web ne reçoit plus le GPS quand l’écran
  s’éteint ou qu’on passe à une autre application. Vigie empêche l’écran de se mettre en veille
  (prévoir 10 à 20 % de batterie par heure).
- Une interruption (appareil photo, écran éteint) met le tracé en pause; il reprend au retour.
  S’il y a eu déplacement entre-temps, cette portion reste un trou, sans ligne droite inventée.
- Le tracé est enregistré au fur et à mesure. En quittant la carte, il reste en cours et reprend
  à la prochaine ouverture de la même carte.
- Un tracé en cours n’est pas envoyé : il part avec l’envoi qui suit son arrêt.
  Dans la *Liste*, ✕ le supprime.

## Envoyer au Corridor

Sur l’écran d’accueil : **Préparer l’envoi au Corridor**, puis **Partager le fichier**.

- **iPhone** : le menu Partager s’ouvre (courriel, Drive, etc.).
- **Android** : le fichier est enregistré dans **Téléchargements**; le joindre au courriel.
  Touchez OK une fois le courriel envoyé, ou Annuler s’il ne l’est pas encore.
- Les éléments sont ensuite marqués « envoyé ». Un élément modifié après coup redevient « à envoyer » :
  le renvoyer ne crée pas de doublon.
- Au-delà d’environ 20 Mo (beaucoup de photos), passer par Drive plutôt que par courriel.
- *Tout renvoyer* refait un fichier avec tous les éléments, déjà envoyés ou non.

## Fichier envoyé

```
GAP_<code de propriété>_<date>_<heure>.zip
├── points.geojson
├── lignes.geojson
├── polygones.geojson
├── traces.geojson       (tracés de visite, s’il y en a)
└── photos/<identifiant>.jpg
```

GeoJSON en WGS 84, un fichier par type de géométrie (lisible dans ArcGIS Pro avec *JSON To Features*,
QGIS, etc.). Champs : `id_app` (identifiant unique de l’élément), `date_obs`, `observateurs`,
`propriete`, `code_projet`, `organisme`, `identifiant`, `categorie`, `sous_categorie`, `nombre_indiv`,
`longueur_m`, `largeur_m`, `id_suivi`, `commentaire`, `photos` (identifiants des photos, séparés par
des virgules) et, pour les points, `ESRIGNSS_H_RMS` (précision GPS en mètres, vide si le point a été
placé à la main).

`traces.geojson` : une entité *MultiLineString* par tracé de visite (une partie par portion enregistrée
sans interruption). Champs : `id_app`, `date_obs`, `observateurs`, `propriete`, `code_projet`,
`organisme`, `debut` et `fin` (heure locale du téléphone, `AAAA-MM-JJTHH:MM:SS`), `distance_m`,
`nb_positions`.

## Pour les développeurs

Application statique (HTML, CSS, JavaScript en modules), sans étape de compilation.

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css` | pages et mise en forme |
| `app.js` | accueil, affichage du PDF, GPS, boussole, installation, envoi |
| `saisie.js` | tracé, fiche, liste, modification de forme |
| `visite.js` | tracé de visite (chemin parcouru) |
| `fond.js` | carte sans PDF : sources du fond de carte (liste `FONDS`), zones hors ligne |
| `envoi.js`, `zip.js` | GeoJSON et fichier .zip (écrit sans librairie) |
| `stockage.js` | stockage dans le téléphone (IndexedDB) |
| `geo.js` | lecture du géoréférencement du PDF (ISO 32000, `/VP` → `/Measure /GEO`), conversions lat/long ↔ carte |
| `listes.js` | listes du formulaire (catégories, propriétés), générées à partir des listes GAP |
| `sw.js`, `manifest.webmanifest` | fonctionnement hors ligne et installation |
| `lib/` | pdf.js 4.10.38, pdf-lib 1.17.1, proj4 2.15.0, Leaflet 1.9.4 |

**Essai sur un poste** : servir le dossier avec un serveur web local qui envoie les fichiers `.mjs`
en `text/javascript` (par exemple `npx http-server -p 8766`), puis ouvrir
`http://localhost:8766/?pdf=chemin/carte.pdf&sim=45.2325,-72.2635`
(`pdf` : un PDF servi par le même serveur, ajouté à la liste; `sim` : position GPS simulée,
`lat,lon,précision,vitesse` — avec une vitesse en m/s, la position avance vers l’est).

**Mise à jour** : remplacer les fichiers dans ce dépôt **et toujours augmenter la version** dans
`sw.js` (`vigie-v0.9` → `vigie-v0.10`…), **avec le même numéro dans `app.js`** (`const VERSION`). Sans ce changement, les téléphones gardent l’ancienne version.
Un nouveau fond de carte s’ajoute dans `FONDS` (`fond.js`); un nouveau serveur de tuiles, dans
`HOTES_TUILES` (`sw.js`), pour le hors ligne. Les tuiles gardées (cache `fonds-vigie`) survivent aux mises à jour.
Le téléphone télécharge alors toute la nouvelle version en arrière-plan et ne l’utilise qu’une fois
complète (jamais de mélange d’ancien et de nouveau, même avec un signal faible); elle s’affiche à
l’ouverture suivante. Le numéro de la version en usage apparaît en bas de l’accueil (« V 0.9 »);
en essai sur le poste (`localhost`), il passe au rouge si `sw.js` et `app.js` ne concordent pas. Un nouveau fichier doit
aussi être ajouté à la liste `FICHIERS` de `sw.js`.

Ne pas verser de cartes PDF réelles dans ce dépôt public.
