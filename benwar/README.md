# BenWar

Duel en ligne en 3D dans une grande maison. Chaque joueur a son compte, voit les joueurs en ligne,
défie qui il veut et suit ses parties dans son tableau de bord.

## Lancer le jeu

Il faut **Node 22.13 ou plus récent** (`node -v` pour vérifier).

```bash
npm install
npm start
```

Ouvre ensuite http://localhost:3000. Sans réglage, les comptes sont rangés dans un fichier SQLite (`data/benwar.db`), intégré à Node : rien d'autre à installer.
Pour essayer avec une vraie base PostgreSQL, lance `DATABASE_URL=postgresql://... npm start`.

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

Commandes : **ZQSD** ou flèches pour bouger, **souris** pour viser, **clic** ou **Espace** pour tirer.
Sur téléphone : joystick gauche pour bouger, joystick droit pour viser et tirer.

## Les personnages

La guerrière Agojie est articulée : jambes avec genoux, bottes et pieds, bras, mains gantées sur le fusil.
Elle marche (les jambes bougent selon la direction), respire, se penche en avançant, le fusil recule et flashe
quand elle tire, et elle clignote en rouge quand elle est touchée. Équipe rouge ou bleue selon la place.
Tout est dans `public/character.js`.

## Organisation

```
benwar/
├── package.json, render.yaml, .env.example
├── server/                 le serveur (la seule source de vérité)
│   ├── index.js            serveur web + WebSocket + boucle de jeu à 60 ticks/s
│   ├── auth.js             inscription, connexion, sessions, tableau de bord (/api/...)
│   ├── db.js               base de données (PostgreSQL en ligne, SQLite en local) : comptes, sessions, matchs, statistiques
│   ├── lobby.js            joueurs en ligne, défis, création et annulation des matchs
│   ├── room.js             un match : décompte, manches, déplacements, balles, dégâts
│   └── map.js              la maison (murs et meubles)
└── public/                 ce que le navigateur charge
    ├── index.html, style.css, favicon.svg
    ├── app.js              comptes, salon, défis, tableau de bord
    ├── game.js             rendu 3D du match, barres de vie, décompte, envoi des commandes
    ├── controls.js         clavier, souris, joysticks tactiles
    ├── world.js            sol, murs et meubles en 3D
    └── character.js        la guerrière en 3D et son animation
```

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
