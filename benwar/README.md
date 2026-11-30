# BenWar

Combats en ligne en 3D, dans une maison ou dans de grandes cartes (ville, docks, toits...) : **duel 1 contre 1**, ou **salles jusqu'à 10 joueurs** en
**mêlée générale** (chacun pour soi) ou **par équipes** (rouge contre bleu), comme dans Call of Duty.
On peut **sauter**, **glisser** et tirer **vers le haut ou le bas** : les balles montent et descendent, et on peut
se battre sur les toits. La caméra est à la 3e personne, derrière ton personnage.
Chaque joueur a son compte, voit les joueurs en ligne et les salles ouvertes, et suit ses parties dans son tableau de bord.

## Lancer le jeu

Il faut **Node 22.13 ou plus récent** (`node -v` pour vérifier).

```bash
npm install
npm start
```

Ouvre ensuite http://localhost:3000. Sans réglage, les comptes sont rangés dans un fichier SQLite (`data/benwar.db`), intégré à Node : rien d'autre à installer.
Pour essayer avec une vraie base PostgreSQL, lance `DATABASE_URL=postgresql://... npm start`.

Pour vérifier que tout marche : `npm test` (voir « Tests » plus bas).

Pour tester seul, ouvre le jeu dans **deux navigateurs différents** (ou un onglet normal et un onglet privé),
puis crée deux comptes : un compte = un joueur.

## Comment ça se joue

1. **Inscription / connexion** : pseudo (3 à 16 caractères) et mot de passe (8 caractères minimum).
2. **Salon** : la liste des joueurs en ligne, avec leur état (disponible, occupé, en partie).
3. **Défi** : « Défier » un joueur disponible. Il a 30 secondes pour accepter ou refuser. On ne peut pas défier
   un joueur qui est déjà en partie ou qui a un défi en cours.
4. **Décompte de départ (5 s)** : dès que le défi est accepté. Pendant ce décompte, **les deux joueurs peuvent
   annuler la partie** avec le bouton « Annuler la partie » : personne ne perd, rien n'est enregistré.
5. **Match** : le premier à 3 manches gagne. Quitter une partie déjà commencée compte comme un abandon.
6. **Tableau de bord** : statistiques (parties, victoires, séries, manches, durée moyenne), face-à-face avec
   chaque adversaire, et historique des dernières parties.

### Salles à plusieurs joueurs

1. Depuis le salon, **« Créer une mêlée générale »** ou **« Créer une salle par équipes »**. Les salles ouvertes de tous les
   joueurs apparaissent dans la liste, avec leur mode, le nombre de joueurs (max. 10) et leur état.
2. **Salle d'attente** : le créateur est le *chef*. En mode équipes, les joueurs sont répartis automatiquement (équipe la moins
   remplie) et chacun peut changer d'équipe (5 joueurs maximum par équipe). Le chef lance la partie : il faut au moins
   2 joueurs, et au moins un joueur dans chaque équipe en mode équipes.
3. **Partie de 5 minutes**, après un décompte de 5 secondes. Une élimination = 1 point (pour le joueur, et pour son équipe en
   mode équipes). Le **meilleur score gagne** (mêlée : le plus d'éliminations, à égalité le moins de morts ; équipes : le
   plus gros score d'équipe, sinon égalité).
4. **Réapparition** 3 secondes après une élimination, sur un point éloigné des ennemis, avec 2 secondes de protection
   (le personnage clignote). Pas de tir ami : les balles ne blessent ni le tireur ni ses coéquipiers.
5. On peut **rejoindre une partie en cours**. Si un joueur quitte, rien ne se passe, sauf s'il ne reste plus d'adversaire :
   la partie s'arrête alors et n'est pas enregistrée.
6. À la fin, un tableau des scores s'affiche, puis tout le monde revient dans la salle d'attente pour rejouer.
   Les résultats (éliminations, morts, rang, victoire) vont dans le **tableau de bord**, section « Salles à plusieurs joueurs ».

Pendant la partie : le classement (top 5 + toi), le chrono, les scores d'équipe et le fil des éliminations s'affichent à l'écran,
et chaque joueur a son nom et sa barre de vie au-dessus de lui. En mêlée générale, tu es en bleu et les autres en rouge.

Réglages de jeu (haut de `server/arena.js`) : `MAX_PLAYERS`, `MATCH_SECONDS` (durée), `RESPAWN_TICKS`, `PROTECT_TICKS`.
Les dégâts et la cadence de tir sont ceux du duel (`server/room.js`).

Commandes (ordinateur) : **ZQSD** ou flèches pour bouger, **souris** pour viser (clique une première fois dans le jeu pour
verrouiller la souris), **clic gauche** pour tirer (maintenu = tir continu), **Espace** pour sauter, **C**, **Ctrl** ou **Maj**
pour glisser (en courant). La souris vers le haut ou le bas incline la visée : les balles partent en hauteur.
Sur téléphone : joystick gauche pour bouger, joystick droit pour viser, boutons **Tir**, **Saut** et **Glisse**. Le bouton **Plein écran**
(en haut, à côté de « Quitter ») apparaît là où le navigateur le permet, et l'écran reste allumé pendant un match.
Sur iPhone, Safari n'offre pas de plein écran : utilise *Partager → Sur l'écran d'accueil*, puis lance BenWar
depuis cette icône.

## Les cartes

Le chef d'une salle choisit la carte dans la salle d'attente (un aperçu vu de dessus s'affiche). Pour un duel, le joueur
qui défie choisit la carte ; par défaut, c'est la maison. Le serveur est la seule source de vérité : le navigateur
reçoit chaque carte par `/map.json?id=...` et ne fait que la dessiner. Chaque carte est dessinée sur une moitié puis
symétrisée, pour que les deux camps soient équitables.

| Carte | Taille | Ambiance |
|---|---|---|
| Quartier | 2400 | Ville de jour : immeubles à toits, escaliers, fenêtres à sauter, banque au carrefour. **Carte par défaut des salles.** |
| Docks | 2400 | Entrepôts, conteneurs empilés par deux, tour de contrôle, coucher de soleil. |
| Toits | 2400 | Ville dense de nuit : ruelles étroites, on court de toit en toit. |
| Nuketown | 1600 | Deux maisons face à face, une rue au milieu. Rapide et nerveux. |
| Rust | 1600 | Cour de conteneurs dans le désert, avec une tour au centre. |
| Shipment | 1600 | Toute petite cour de conteneurs : combat rapproché non-stop. |
| Terminal | 1600 | Hall d'aéroport : comptoirs, boutiques, colonnes. |
| Ville en ruine | 1600 | Carrefour détruit, de nuit. |
| La maison | 1600 | L'ancienne carte, réservée aux duels. **Carte par défaut des duels.** |

Un obstacle a une hauteur du dessus (`height`) et, s'il est suspendu (toit, linteau, haut de fenêtre), une hauteur du
dessous (`base`). Le saut monte d'environ 60 : on franchit les caisses mais pas les murs de 90. Pour ajouter une carte,
copie une fonction de `server/map.js` et déclare-la dans `DEFS`.

## Fluidité du jeu (réseau)

Entre le Bénin et un serveur en Europe, un message met facilement 100 ms ou plus à faire l'aller-retour.
Si ton personnage attendait la réponse du serveur pour bouger, il aurait toujours un retard visible. Trois
techniques règlent ça, toutes dans le code :

- **Prédiction** : ton navigateur applique tout de suite tes déplacements, avec **exactement les mêmes règles**
  que le serveur, parce que les deux utilisent le même fichier `public/physics.js`. Chaque commande est numérotée.
  Le serveur confirme le dernier numéro qu'il a appliqué ; ton navigateur rejoue alors les commandes pas encore
  confirmées et corrige en douceur s'il y a un écart (collision avec l'adversaire par exemple).
- **Interpolation** : l'adversaire et ses balles sont affichés 100 ms dans le passé, toujours entre deux états
  connus du serveur, donc leur mouvement est fluide même si un paquet arrive en retard.
- **30 états par seconde** au lieu de 60 : deux fois moins de trafic. Le jeu, lui, calcule toujours 60 ticks par
  seconde. Réglage : `TICKS_PER_SEND` dans `server/index.js`.

Le saut et la glissade font partie de ces règles partagées (hauteur `z`, vitesse verticale, glissade verrouillée dans sa
direction) : ton navigateur les prédit aussi, et le serveur envoie la hauteur de chaque joueur dans ses états. Les balles
ont une hauteur et une vitesse verticale (`server/ballistics.js`) : un mur ne les arrête que si elles sont à sa hauteur,
et elles rebondissent sur les toits.

Le serveur ne fait jamais confiance au client : il applique au plus une commande par tick (un joueur qui en
envoie deux fois trop vite ne va pas plus vite, à 5 % près), et ignore les numéros qui n'avancent pas.
Le **ping** s'affiche en bas de l'écran pendant un match : vert sous 90 ms, orange sous 180 ms, rouge au-delà.

## Les personnages

Le personnage est un homme aux proportions réalistes (environ 8 % plus petit qu'avant) : tee-shirt à la couleur de
l'équipe (rouge ou bleu), short cargo kaki avec poches, baskets blanches, cheveux courts, visage (yeux, nez, sourcils).
Il marche (les jambes bougent selon la direction), respire, se penche en avançant, saute, glisse, le fusil recule et
flashe quand il tire, l'arme suit la hauteur de visée, et il clignote en rouge quand il est touché.
Tout est dans `public/character.js` : les couleurs (peau, cheveux, short, baskets) sont des constantes en haut du fichier,
et `CHAR_SCALE` règle sa taille. Il est construit en formes 3D simples (pas de fichier de modèle). Pour un rendu plus proche
d'une vraie photo, il faudrait charger un modèle 3D animé (.glb) fait par un artiste.

## Organisation

```
benwar/
├── package.json, render.yaml, .env.example
├── server/                 le serveur (la seule source de vérité)
│   ├── index.js            serveur web + WebSocket + boucle de jeu à 60 ticks/s (états envoyés à 30/s)
│   ├── auth.js             inscription, connexion, sessions, tableau de bord (/api/...)
│   ├── db.js               base de données (PostgreSQL en ligne, SQLite en local) : comptes, sessions, matchs, parties en salle, statistiques
│   ├── lobby.js            joueurs en ligne, défis, salles à plusieurs joueurs, création et annulation des matchs
│   ├── ballistics.js       tir en 3D : balles avec hauteur, touche contre un joueur, hauteur du canon
│   ├── room.js             un duel : décompte, manches, commandes de déplacement, balles, dégâts
│   ├── arena.js            une salle à plusieurs joueurs : équipes, chrono, éliminations, réapparition, résultats
│   └── map.js              toutes les cartes (obstacles, points de départ, décor, thème)
└── public/                 ce que le navigateur charge
    ├── index.html, style.css, favicon.svg
    ├── app.js              comptes, salon, défis, tableau de bord
    ├── game.js             rendu 3D du match, prédiction, interpolation, ping, barres de vie, décompte
    ├── physics.js          règles de déplacement PARTAGÉES par le serveur et le navigateur
    ├── controls.js         clavier, souris, joysticks tactiles
    ├── mobile.js           plein écran, écran toujours allumé pendant un match
    ├── world.js            sol, murs, toits et meubles en 3D
    └── character.js        la guerrière en 3D et son animation
test/                       tests automatiques (voir ci-dessous)
```

## Tests

`npm test` lance tout. Aucun navigateur n'est nécessaire.

| Fichier | Ce qu'il vérifie |
|---|---|
| `test/db.js` | La base **SQLite** : comptes, sessions, historique des duels, statistiques des salles. |
| `test/integration.js` | Le vrai serveur : connexion WebSocket par cookie, salle sur Toits, lancement, saut, tirs qui montent, coupure d'un message de plus de 1024 octets. |
| `test/prediction.js` | La prédiction du client (saut, glissade) contre le serveur, la mort et la réapparition, la nouvelle manche en duel. |
| `test/camera.js` | La caméra à la 3e personne ne finit jamais dans un mur ni sous le sol, sur 5 cartes. |
| `test/loadorder.js` | Les scripts du navigateur se chargent dans l'ordre de `index.html`. |

**Pas couvert** : PostgreSQL (le test de base tourne en SQLite ; essaie ta vraie base Neon avant de déployer), et le
parcours complet dans un navigateur (inscription, salon, clic sur une carte).

## Mettre en ligne (Render + Neon, gratuit)

Le jeu est un serveur qui reste allumé (WebSocket, parties en mémoire) : il lui faut un hébergeur qui fait tourner Node, pas un hébergeur de pages statiques comme GitHub Pages. Render héberge le serveur et Neon héberge la base PostgreSQL. Les deux sont nécessaires, parce que le disque d'un service gratuit Render est effacé à chaque redémarrage : sans base externe, les comptes disparaîtraient.

**1. La base (Neon).** Crée un projet sur neon.tech, de préférence dans la région AWS Frankfurt, puis copie l'adresse de connexion (`postgresql://...`). Si Neon propose le choix, prends l'adresse « pooled » (son nom d'hôte contient `-pooler`). Le jeu crée lui-même ses tables au premier démarrage.

**2. Le code (GitHub).** Dans le dossier `benwar/`, lance `git init`, fais un premier commit et pousse-le sur un dépôt GitHub. Le `.gitignore` exclut déjà `node_modules/`, `data/` et `.env`.

**3. Le serveur (Render).** Sur render.com, choisis *New → Blueprint*, connecte ton dépôt : Render lit `render.yaml` et prépare tout. Quand il demande `DATABASE_URL`, colle l'adresse Neon. Une fois le déploiement terminé, ouvre `https://benwar.onrender.com` (ou l'adresse donnée par Render), puis `/health` doit répondre `ok`.

**Ce qu'il faut savoir de l'offre gratuite.** Render endort le service après 15 minutes sans aucun trafic (les messages WebSocket d'une partie en cours comptent comme du trafic), et le premier visiteur suivant attend environ une minute. Render peut aussi redémarrer le service à tout moment : une partie en cours est alors coupée, mais les comptes, sessions et historiques restent, car ils sont dans Neon. Les joueurs n'ont pas à se reconnecter. Neon met aussi sa base en veille quand elle est inactive : la première requête est un peu plus lente, et le jeu réessaie tout seul si besoin. Pour un service toujours disponible, il faut une instance payante chez Render.

**Si tous les joueurs reçoivent « Trop d'essais ».** Le serveur limite les connexions par adresse IP, et chez certains hébergeurs plusieurs proxys se trouvent devant lui. Ajoute la variable `DEBUG_IP=1` sur Render, ouvre `/ip` depuis ton téléphone en 4G et compare `ip` avec ta vraie adresse. Si elles diffèrent, augmente `TRUST_PROXY` (essaie 2, puis 3) jusqu'à ce qu'elles correspondent, puis retire `DEBUG_IP`.

## Sécurité (déjà en place)

Mots de passe hachés avec scrypt, sessions par cookie `HttpOnly`, 10 essais de connexion par minute et par IP,
WebSocket réservé aux joueurs connectés (et à la même origine), limite de messages par seconde, entrées des
joueurs validées par le serveur (jamais de confiance au client).
