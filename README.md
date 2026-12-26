# Soufflerie thermique 2D

**[Essayer en ligne](https://loorisr.github.io/Soufflerie-thermique-2D/)**

Simulateur CFD 2D didactique dans le navigateur.
- Écoulement : Lattice Boltzmann D2Q9, collisionneur MRT (Lallemand & Luo) + LES Smagorinsky, forçage de Guo.
- Thermique : D2Q5, Boussinesq ; diffusivité numérique relevée seulement là où le Péclet de maille dépasse 6.
  Échange aux parois à température imposée par une loi de paroi (conduction + terme de Stanton).
- Échangeurs : zone poreuse (Δp ∝ v², dans le sens de la plus petite dimension) + source de chaleur (T de batterie ou puissance imposée).
- Parois adiabatiques ou à température imposée ; la puissance qu'elles échangent est comptée exactement.
- Ventilateurs : débit imposé par force asservie (régulateur intégral).
- Moteur GPU (WebGPU, `gpu.js`) avec repli automatique sur le processeur : noyau WebAssembly SIMD (`noyau.c`) dans un Web Worker,
  ou `solver.js` si le navigateur n'a pas ces instructions. Tous donnent les mêmes résultats.

## Utiliser
Ouvrir `index.html` dans un navigateur récent (Chrome/Edge 113+, Safari 26+ pour WebGPU). Le fichier est autonome :
il fonctionne hors ligne, polices comprises.

- **Dessiner** : choisir Paroi, Échangeur ou Ventilateur, puis tracer un rectangle. `Suppr` efface le composant
  sélectionné, `Ctrl+Z` et `Ctrl+Maj+Z` annulent et rétablissent, `Échap` revient à la sélection.
- **Résultats** : débits, Δp, puissance des échangeurs et des parois à température imposée, chaleur nette reçue.
  « Stabilisé » veut dire que la moyenne n'a pas bougé de plus de 2 % (et que les fluctuations restent sous ±10 %)
  pendant le temps de traverser cinq fois le domaine à la vitesse de référence.
- **Menu Fichier** : enregistrer ou ouvrir un montage (JSON), copier un lien qui contient tout le montage,
  exporter l'image (PNG) ou les courbes (CSV, séparateur « ; » et virgule décimale).

## Cas exemples
Menu « Cas » en haut de l'interface :
- **Pompe à chaleur, unité extérieure** : évaporateur à −3 °C et ventilateur à débit imposé.
- **Radiateur dans une pièce** : boucle de convection naturelle entre radiateur et fenêtre froide.
- **Conduit avec batterie chaude** : convection forcée, puissance imposée, obstacle en aval.
- **Panache thermique dans l'eau** : résistance chauffante au fond d'une cuve.
- **Cellules de Rayleigh-Bénard** : couche d'air entre plaque chaude (35 °C) et plaque froide (5 °C) ;
  un petit défaut sur la plaque chaude amorce l'instabilité et les rouleaux de convection.
- **Allée de Kármán derrière un tube chauffé** : sillage alterné rendu visible par la température.
- **Baie de serveurs et climatiseur** : 3 kW dissipés dans la baie, soufflage froid vers le bas,
  recirculation d'air chaud dans la salle.
- **Cheminée solaire** : mur absorbeur à 55 °C derrière un vitrage, tirage thermique sans ventilateur.
- **Cavité différentiellement chauffée** : paroi verticale chaude face à une paroi froide,
  cas de référence de la convection naturelle (de Vahl Davis).
- **Convecteur sous une fenêtre** : le panache chaud remonte le long du vitrage froid et contre la descente d'air froid.
- **Dissipateur à ailettes** : semelle et ailettes à 70 °C en convection naturelle.
- **Plancher chauffant contre radiateur** : deux pièces identiques côte à côte, chauffées différemment.
- **Rideau d'air de porte** : jet descendant entre l'extérieur (zone maintenue à −5 °C par un échangeur)
  et une pièce chauffée ; mettre le débit du rideau à zéro pour voir l'air froid entrer par le bas.
- **Faisceau de tubes en quinconce** : tubes chauds dans un conduit ventilé, sillages et mélange.
- **Lac en hiver** : eau à 10 °C sous la glace, avec le fluide « Eau froide » dont la densité est maximale
  à 4 °C. L'eau refroidie plonge d'abord, puis l'eau sous 4 °C, plus légère, reste en surface.
- **Rue canyon et façade ensoleillée** : vent de 3 m/s au-dessus de deux immeubles, tourbillon piégé dans la rue.
- **Ballon d'eau chaude stratifié** : la résistance chauffe le bas, l'eau chaude s'accumule en haut.
- **Bassin chauffé, à moitié couvert** : l'air ne reçoit de chaleur qu'au-dessus de la partie découverte.
  (Seul l'air est simulé : la surface de l'eau est une paroi à 28 °C.)

## Fichiers
- `solver.js` : solveur de référence en JavaScript (aussi utilisable sous Node).
- `noyau.c` : le même pas de calcul en C, 5 à 9 fois plus rapide dans la page ; compilé dans `noyau.wasm`, que `wasm.js` utilise.
- `gpu.js` : noyau WebGPU (shaders WGSL), même interface que `solver.js`.
- `worker.js` : exécution du solveur processeur dans un Web Worker, avec repli sur le fil principal.
- `cas.js` : enregistrement, lien de partage et vérification des montages.
- `fonts/` : IBM Plex Sans et Mono (licence SIL OFL 1.1), intégrées dans `index.html`.
- `index.src.html` : interface, avec les marqueurs `/*SOLVER*/`, `/*WASM*/`, `/*NOYAU*/`, `/*GPU*/`, `/*WORKER*/`, `/*CAS*/` et `/*FONTS*/`.
- `build.py` : régénère `index.html` (`python3 build.py`) ; à relancer après chaque modification des sources.
  Après une modification de `noyau.c` : `python3 build.py --noyau`.

Les équations sont écrites trois fois (`solver.js`, `noyau.c`, `gpu.js`) : toute modification se reporte dans les trois,
et les tests comparent les résultats.

## Tests
| Commande | Vérifie | Durée |
|---|---|---|
| `npm test` | physique (cavité de De Vahl Davis, conduction, bilan d'énergie, pertes de charge, débits), noyau WebAssembly identique à `solver.js`, montages, `index.html` à jour | 40 s |
| `npm run test:presets` | les 18 cas exemples : valeurs finies, températures bornées, débits atteints (`node tests/presets.js rb` pour un seul) | 1 min |
| `npm run test:gpu` | mêmes champs et mêmes bilans sur le GPU et le processeur | 30 s |
| `npm run test:ui` | l'interface dans Chromium | 30 s |

Les deux dernières utilisent un GPU émulé par logiciel : aucune carte graphique n'est nécessaire.

## Dépendances
Aucune pour utiliser le simulateur. Pour recompiler le noyau : `clang` et `lld` (cible wasm32). Pour les tests : Node.js 24 ou plus récent ; pour `test:gpu` et `test:ui`,
Playwright (`pip install -r requirements.txt && playwright install chromium`, ou `CHROMIUM=/chemin/vers/chrome`).

## Limites
- Fluide « Eau froide » : ρ = ρmax (1 − k (T − 4 °C)²), k = 8·10⁻⁶ K⁻², pour les phénomènes autour de 4 °C.
- Viscosité de base relevée au minimum stable du maillage (au plus 4 fois celle du fluide dans les cas exemples,
  sauf « Rue canyon ») : affiner la grille rapproche de la physique.
- Débits et puissances pour la profondeur réglée dans l'onglet Domaine. 2D : turbulence qualitative.
- Puissance des parois : à moins de 3 % des références en convection laminaire (cavité de De Vahl Davis, Ra ≤ 10⁶).
  En convection turbulente, une loi de paroi donne un ordre de grandeur : de 0,5 à 0,9 fois les corrélations usuelles
  selon le cas. Plus la grille est fine près des parois, meilleure est l'estimation.
- La température peut dépasser localement celle des sources (défaut numérique), surtout dans « Rideau d'air de porte »,
  où l'air de la zone froide descend jusqu'à une dizaine de degrés sous la consigne.
- « Rue canyon » : les rafales atteignent par endroits la vitesse maximale du solveur (jusqu'à 1,5 % des cellules).
