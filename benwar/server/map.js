// Les cartes de BenWar. Toutes font WORLD x WORLD (1600 x 1600).
// Le serveur est la seule source de vérité : le client reçoit les obstacles par /map.json?id=... et ne fait que les dessiner.
//
// Une carte est décrite avec un petit "constructeur" (voir createMap) :
//   - on dessine UNE moitié, le constructeur ajoute automatiquement la moitié symétrique (équité entre équipes) ;
//   - sym "mirror" : miroir gauche/droite (rouge à gauche, bleu à droite)
//   - sym "rot"    : rotation de 180° autour du centre (rouge en haut à gauche, bleu en bas à droite)
//
// Un obstacle : { x, y, w, h, height, color, type? }.   type = apparence (container, car, bus, crate, barrel, tree...)
// Les collisions sont toujours le rectangle x, y, w, h : seul le rendu change selon le type.
const WORLD = 1600;
const T = 24; // épaisseur des murs intérieurs

function createMap(sym) {
  const obstacles = [];
  const patches = [];        // taches de sol (routes, tapis...) : décor seulement
  const spawns = [[], []];   // points de départ : équipe 0 (rouge) et équipe 1 (bleue)
  const lights = [];         // lumières ponctuelles (cartes de nuit)

  const mirrorPos = (x, y, w, h) => (sym === "mirror" ? [WORLD - x - w, y] : [WORLD - x - w, WORLD - y - h]);
  const pickColor = (c, i) => (Array.isArray(c) && !Array.isArray(c[0]) && typeof c[0] === "number" ? c[i] : c);

  const m = {
    // Un obstacle et son symétrique. color peut être [couleur, couleur du symétrique].
    add(x, y, w, h, height, color, type) {
      m.one(x, y, w, h, height, pickColor(color, 0), type);
      const [mx, my] = mirrorPos(x, y, w, h);
      m.one(mx, my, w, h, height, pickColor(color, 1), type);
    },
    // Un obstacle unique (au centre de la carte, déjà symétrique)
    one(x, y, w, h, height, color, type) {
      const o = { x, y, w, h, height, color };
      if (type) o.type = type;
      obstacles.push(o);
    },
    // Mur horizontal sur la ligne y, de x1 à x2, avec des trous (portes) [[debut, fin], ...]
    wallH(y, x1, x2, gaps, color, height = 90) {
      let a = x1;
      for (const [g1, g2] of [...(gaps || []), [x2, x2]].sort((p, q) => p[0] - q[0])) {
        if (g1 > a) m.add(a, y, g1 - a, T, height, color);
        a = Math.max(a, g2);
      }
    },
    // Mur vertical sur la colonne x, de y1 à y2, avec des trous
    wallV(x, y1, y2, gaps, color, height = 90) {
      let a = y1;
      for (const [g1, g2] of [...(gaps || []), [y2, y2]].sort((p, q) => p[0] - q[0])) {
        if (g1 > a) m.add(x, a, T, g1 - a, height, color);
        a = Math.max(a, g2);
      }
    },
    // Murs extérieurs : un cadre d'épaisseur 40 autour de la zone (par défaut toute la carte)
    outer(color, height = 110, x = 0, y = 0, size = WORLD, thick = 40) {
      m.one(x, y, size, thick, height, color);
      m.one(x, y + size - thick, size, thick, height, color);
      m.one(x, y, thick, size, height, color);
      m.one(x + size - thick, y, thick, size, height, color);
    },
    // Tache de sol (et sa symétrique). color : nombre (uni) ou ["#a", "#b", "#ligne"] (carrelage)
    patch(x, y, w, h, color) {
      m.patchOne(x, y, w, h, color);
      const [mx, my] = mirrorPos(x, y, w, h);
      m.patchOne(mx, my, w, h, color);
    },
    patchOne(x, y, w, h, color) {
      patches.push({ x, y, w, h, color });
    },
    // Point de départ de l'équipe rouge ; le point bleu symétrique est ajouté tout seul
    spawn(x, y) {
      spawns[0].push({ x, y });
      spawns[1].push({ x: WORLD - x, y: sym === "mirror" ? y : WORLD - y });
    },
    light(x, y, color, intensity, distance) {
      lights.push({ x, y, color, intensity, distance });
      lights.push({ x: WORLD - x, y: sym === "mirror" ? y : WORLD - y, color, intensity, distance });
    },
  };
  return { m, obstacles, patches, spawns, lights };
}

// ======================================================================================
// NUKETOWN : deux maisons face à face, une rue au milieu. Petite, rapide, nerveuse. (jour)
// ======================================================================================
function nuketown(m) {
  m.outer(0xb7a98e);
  m.patchOne(560, 40, 480, 1520, 0x9c9c94);   // trottoirs
  m.patchOne(600, 40, 400, 1520, 0x3a3d42);   // route
  for (let y = 60; y < 1560; y += 90) m.patchOne(796, y, 8, 45, 0xe8d34a); // ligne jaune
  m.patch(200, 560, 320, 480, ["#9b7b52", "#8f7048", "#6b5236"]); // parquet de la maison
  m.patch(80, 1180, 240, 180, 0x3aa0d8);      // piscine

  // Maison (jaune à gauche, verte à droite)
  const wall = [0xe0c46c, 0x7fae7a];
  m.wallH(560, 200, 520, [[350, 430]], wall);              // façade nord, porte
  m.wallH(1016, 200, 520, [[230, 310]], wall);             // façade sud, porte
  m.wallV(200, 560, 1040, [[760, 840]], wall);             // mur du fond, porte de derrière
  m.wallV(496, 560, 1040, [[680, 780], [900, 980]], wall); // façade sur la rue, deux portes
  m.wallV(340, 584, 1016, [[700, 780]], 0xcdbb8a, 80);     // cloison
  m.wallH(820, 364, 496, [[400, 470]], 0xcdbb8a, 80);
  m.add(230, 590, 100, 40, 34, 0x7a3b3b);  // canapé
  m.add(228, 880, 50, 120, 50, 0xdddddd);  // cuisine
  m.add(380, 600, 90, 70, 30, 0x4a6fa5);   // lit
  m.add(390, 880, 70, 70, 36, 0x6b4a2a);   // table

  // Jardin nord
  m.add(240, 110, 180, 110, 70, 0xa8825a);                       // abri
  m.add(80, 90, 36, 36, 130, 0x3d2a18, "tree");
  m.add(120, 420, 36, 36, 130, 0x3d2a18, "tree");
  m.add(430, 330, 130, 70, 44, 0xc03a2b, "car");
  m.add(300, 400, 60, 60, 50, 0x8a6a44, "crate");
  m.add(80, 250, 50, 50, 45, 0x8a6a44, "crate");
  // Jardin sud
  m.add(300, 1380, 180, 110, 70, 0xa8825a);
  m.add(80, 1480, 36, 36, 130, 0x3d2a18, "tree");
  m.add(450, 1130, 36, 36, 130, 0x3d2a18, "tree");
  m.add(90, 1070, 130, 70, 44, 0x2b8a5a, "car");
  m.add(400, 1260, 60, 60, 50, 0x8a6a44, "crate");
  m.add(500, 1480, 28, 28, 40, 0x3f5b7a, "barrel");
  m.add(60, 440, 28, 28, 40, 0x3f5b7a, "barrel");
  // Rue : bus au centre, voitures, barrières, bennes
  m.one(755, 650, 90, 300, 80, 0xe8b923, "bus");
  m.add(620, 260, 70, 140, 44, 0x2b6cb0, "car");
  m.add(620, 1150, 70, 140, 44, 0x9a9a9a, "car");
  m.add(640, 540, 60, 26, 40, 0xb0b0a8);
  m.add(640, 1030, 60, 26, 40, 0xb0b0a8);
  m.add(610, 820, 60, 90, 56, 0x2f5d3a);
  m.add(700, 140, 60, 26, 40, 0xb0b0a8);
  m.add(700, 1430, 60, 26, 40, 0xb0b0a8);

  [[100, 640], [100, 720], [100, 800], [100, 880], [100, 960], [150, 480], [280, 1100], [90, 350], [90, 1300]]
    .forEach(([x, y]) => m.spawn(x, y));
}

// ======================================================================================
// RUST : cour de conteneurs en plein désert, une tour au centre. (coucher de soleil)
// ======================================================================================
function rust(m) {
  m.outer(0x8a6a45);
  const R = 0xa8472f, B = 0x3f6b8a, G = 0x4f7a4f, Y = 0xc9a23a, O = 0xd2762a, W = 0xb8b8b0;
  const H = (x, y, c, h = 80) => m.add(x, y, 200, 60, h, c, "container"); // conteneur couché
  const V = (x, y, c, h = 80) => m.add(x, y, 60, 200, h, c, "container"); // conteneur debout

  m.patch(60, 60, 260, 260, 0xa88555);        // zone de départ (terre battue)
  m.patchOne(640, 640, 320, 320, 0x8a7a68);   // dalle de la tour

  // Tour centrale : 4 murs, une porte au milieu de chacun
  m.wallH(640, 640, 960, [[760, 840]], 0xb5a58a, 100);
  m.wallV(640, 664, 936, [[760, 840]], 0xb5a58a, 100);
  m.one(780, 780, 40, 40, 70, 0x7a5a38, "crate");
  m.add(690, 700, 50, 50, 45, 0x7a5a38, "crate");

  // Protection de la zone de départ
  V(360, 80, B);
  H(80, 350, R);
  // Couloir nord
  H(500, 150, G);
  V(760, 60, O);
  V(1000, 150, Y);
  H(1180, 260, B);
  // Couloir ouest
  H(80, 600, G);
  V(260, 720, R);
  H(80, 1000, Y);
  // Milieu
  H(420, 480, W, 110);
  V(520, 620, R);
  H(1000, 520, O);
  V(1220, 430, G);
  H(760, 420, W);
  // Caisses, tonneaux, épaves
  m.add(300, 540, 130, 70, 44, 0x7a3a28, "car");
  m.add(180, 460, 28, 28, 40, 0xb04a2a, "barrel");
  m.add(200, 860, 60, 60, 50, 0x8a6a44, "crate");
  m.add(620, 330, 60, 60, 50, 0x8a6a44, "crate");
  m.add(900, 330, 100, 30, 34, 0xb9a577);
  m.add(460, 900, 100, 30, 34, 0xb9a577);
  m.add(1200, 100, 60, 60, 50, 0x8a6a44, "crate");

  [[100, 100], [180, 100], [260, 100], [100, 180], [100, 260], [180, 180], [260, 260], [200, 270]]
    .forEach(([x, y]) => m.spawn(x, y));
}

// ======================================================================================
// SHIPMENT : une toute petite cour de conteneurs, entourée de murs. Très nerveux. (nuit, projecteurs)
// La carte fait toujours 1600 x 1600, mais seul le carré central (320 à 1280) se joue.
// ======================================================================================
function shipment(m) {
  m.outer(0x55585e, 120, 320, 320, 960, 40);
  const R = 0xa8472f, B = 0x3f6b8a, G = 0x4f7a4f, Y = 0xc9a23a, O = 0xd2762a;
  const H = (x, y, c) => m.add(x, y, 180, 60, 80, c, "container");
  const V = (x, y, c) => m.add(x, y, 60, 180, 80, c, "container");

  m.patchOne(360, 360, 880, 880, 0x5a5d60);   // bitume
  m.patchOne(796, 360, 8, 880, 0x8d8f2f);     // ligne

  H(440, 400, B);
  V(640, 380, Y);
  H(780, 420, R);
  V(1040, 380, G);
  V(1180, 440, O);
  V(360, 560, O);
  H(500, 620, G);
  V(780, 560, B);
  H(420, 860, R);
  V(600, 900, G);
  m.add(520, 500, 50, 50, 45, 0x8a6a44, "crate");
  m.add(700, 760, 28, 28, 40, 0xb04a2a, "barrel");
  m.one(780, 780, 40, 40, 45, 0x8a6a44, "crate");

  m.light(500, 500, 0xcfe4ff, 0.9, 600);
  [[395, 395], [395, 465], [395, 520], [470, 520], [470, 590], [455, 680]].forEach(([x, y]) => m.spawn(x, y));
}

// ======================================================================================
// TERMINAL : le grand hall d'un aéroport, comptoirs, boutiques, colonnes. (soir)
// ======================================================================================
function terminal(m) {
  m.outer(0x8c93a3);
  m.patchOne(40, 40, 1520, 1520, ["#9aa3b2", "#8f98a8", "#7a8393"]);   // carrelage
  m.patchOne(40, 760, 1520, 80, 0x6e7686);                              // bande centrale
  m.patch(60, 60, 300, 300, 0x3d5a80);                                  // zone de départ

  const shop = [0xc9d1e0, 0xc9d1e0];
  // Boutiques le long du mur ouest (portes vers le hall)
  m.wallV(380, 380, 740, [[470, 550], [640, 700]], shop, 100);
  m.wallH(380, 40, 380, [[250, 320]], shop, 100);
  m.wallH(740, 40, 380, [[150, 230]], shop, 100);
  m.add(60, 560, 140, 30, 40, 0x6b4a2a);      // comptoir de la boutique
  m.add(60, 440, 30, 60, 40, 0x3f5b7a);

  // Comptoirs d'enregistrement (rangées)
  [[520, 120], [820, 120], [1120, 120]].forEach(([x, y]) => m.add(x, y, 200, 40, 40, 0x44506a, "counter"));
  [[520, 260], [820, 260]].forEach(([x, y]) => m.add(x, y, 200, 40, 40, 0x44506a, "counter"));
  // Colonnes
  [[500, 440], [700, 440], [900, 440], [1100, 440], [500, 600], [1100, 600]]
    .forEach(([x, y]) => m.add(x, y, 40, 40, 110, 0xd9dde6, "pillar"));
  // Sièges
  [[560, 520], [800, 520], [1000, 520]].forEach(([x, y]) => m.add(x, y, 120, 30, 30, 0x2f4f7a));
  // Carrousel à bagages central
  m.one(700, 700, 200, 200, 30, 0x2b2f38, "counter");
  m.add(1300, 340, 120, 50, 50, 0x6b6f78);
  m.add(1300, 520, 60, 160, 40, 0x44506a, "counter");
  // Rayons de la boutique, cafés, portiques
  m.add(160, 440, 30, 110, 40, 0x7a5a38);
  m.add(260, 600, 30, 100, 40, 0x7a5a38);
  m.add(1060, 220, 60, 60, 60, 0x7a5a38);
  m.add(420, 300, 60, 60, 60, 0x7a5a38);
  [[560, 360], [640, 360]].forEach(([x, y]) => m.add(x, y, 12, 60, 40, 0x2b3345));

  [[100, 100], [180, 100], [260, 100], [100, 180], [100, 260], [180, 180], [260, 260], [200, 300]]
    .forEach(([x, y]) => m.spawn(x, y));
}

// ======================================================================================
// RUINES : un carrefour en ville détruite, murs écroulés, épaves, gravats. (nuit, brouillard)
// ======================================================================================
function ruines(m) {
  m.outer(0x3a3835);
  m.patchOne(40, 700, 1520, 200, 0x24262a);     // grande rue horizontale
  m.patchOne(700, 40, 200, 1520, 0x24262a);     // grande rue verticale
  for (let x = 60; x < 1560; x += 100) m.patchOne(x, 796, 50, 8, 0x6a6a30);
  const wall = 0x6f6a64, dark = 0x57524c;

  // Bloc haut-gauche : un immeuble éventré, un entrepôt écroulé
  m.wallH(200, 80, 380, [[170, 260]], wall, 100);
  m.wallH(476, 80, 380, [[150, 200], [290, 350]], wall, 100);
  m.wallV(80, 224, 476, [[300, 380]], wall, 100);
  m.wallV(356, 224, 476, [[270, 420]], wall, 100);
  m.add(140, 290, 70, 50, 40, dark);
  m.add(240, 380, 50, 50, 40, dark);
  m.wallH(80, 440, 660, [[500, 560]], wall, 90);
  m.wallV(440, 104, 330, [[200, 270]], wall, 90);
  m.add(520, 180, 90, 40, 36, 0x4a4036);
  m.add(500, 420, 130, 70, 44, 0x4a3a30, "car");
  m.add(560, 560, 60, 60, 40, dark);
  m.add(300, 580, 90, 50, 36, dark);
  m.add(140, 580, 50, 50, 40, dark);
  m.add(420, 520, 28, 28, 40, 0x9a4a1a, "firebarrel");

  // Bloc haut-droit : un bâtiment effondré, un parking
  m.wallH(160, 1000, 1400, [[1100, 1170], [1290, 1340]], wall, 100);
  m.wallV(1000, 184, 460, [[280, 350]], wall, 100);
  m.wallV(1376, 184, 460, [[300, 380]], wall, 100);
  m.wallH(436, 1000, 1376, [[1150, 1230]], wall, 80);
  m.add(1050, 220, 120, 40, 36, 0x4a4036);
  m.add(1230, 290, 60, 60, 40, dark);
  m.wallH(560, 1100, 1500, [[1200, 1270], [1380, 1420]], wall, 60);
  m.wallV(1100, 584, 680, [], wall, 60);
  m.add(1300, 620, 70, 50, 36, dark);
  m.add(960, 500, 130, 70, 44, 0x3a4a5a, "car");
  m.add(1450, 220, 60, 60, 40, dark);
  m.add(1160, 600, 28, 28, 40, 0x9a4a1a, "firebarrel");

  // Rues : épaves, bus brûlé, barricades
  m.add(560, 740, 130, 70, 44, 0x4a3a30, "car");
  m.add(740, 540, 70, 130, 44, 0x3a4a5a, "car");
  m.one(765, 765, 70, 70, 50, 0x4a3a30, "bus");
  m.add(80, 740, 28, 28, 40, 0x9a4a1a, "firebarrel");
  m.add(620, 650, 100, 30, 34, 0x8a8478);
  m.add(1000, 740, 80, 30, 34, 0x8a8478);
  m.light(300, 780, 0xff7a2a, 1.1, 420);
  m.light(780, 300, 0xff7a2a, 1.1, 420);
  m.light(300, 300, 0xffb070, 0.7, 380);

  [[80, 90], [160, 90], [240, 90], [320, 90], [80, 150], [160, 150], [300, 150], [80, 560], [230, 660]]
    .forEach(([x, y]) => m.spawn(x, y));
}

// ======================================================================================
// MAISON : l'ancienne carte, utilisée pour les duels 1 contre 1 (pas proposée dans les salles).
// ======================================================================================
function maison(m) {
  m.outer(0xb9ad98);
  const wall = 0xd8cfc0;
  [[40, 400], [540, 1060], [1200, 1560]].forEach(([a, b]) => {
    m.one(520, a, T, b - a, 80, wall);
    m.one(1056, a, T, b - a, 80, wall);
  });
  [[40, 200], [340, 544]].forEach(([a, b]) => m.one(a, 788, b - a, T, 80, wall));
  [[1056, 1260], [1400, 1560]].forEach(([a, b]) => m.one(a, 788, b - a, T, 80, wall));
  m.add(70, 70, 170, 50, 32, 0x8a3b3b);
  m.add(190, 230, 130, 90, 36, 0x7a5a38);
  m.add(440, 150, 40, 160, 90, 0x3e2f20);
  m.add(80, 480, 60, 60, 50, 0x6b5a3a);
  m.add(300, 620, 90, 50, 34, 0x4f6b55);
  m.add(80, 900, 140, 60, 34, 0x3f5b7a);
  m.add(300, 950, 60, 160, 70, 0x4a3a2a);
  m.add(120, 1200, 120, 120, 40, 0x7a5a38);
  m.add(380, 1300, 100, 100, 50, 0x6b5a3a);
  m.add(70, 1470, 200, 50, 30, 0x8a3b3b);
  m.add(600, 150, 60, 60, 60, 0x77777f);
  m.add(640, 430, 120, 50, 34, 0x3f5b7a);
  m.add(640, 600, 50, 50, 50, 0x6b5a3a);
  m.add(580, 900, 60, 160, 60, 0x4a3a2a);
  m.add(650, 1150, 100, 60, 34, 0x8a3b3b);
  m.add(600, 1420, 60, 60, 60, 0x77777f);
  m.one(740, 740, 120, 120, 50, 0x5b4636);
  m.patchOne(544, 40, 512, 1520, ["#6d2a2f", "#5f2429", "#4a1c20"]);
}

// ======================================================================================
// Liste des cartes
// theme : ciel, lumières, sol. bounds : zone où l'on peut apparaître en mêlée générale.
// ======================================================================================
const FLOOR_WOOD = { a: "#8b6b45", b: "#7e5f3c", line: "#5e4529", tile: 160 };

const DEFS = {
  nuketown: {
    name: "Nuketown", desc: "Deux maisons face à face, une rue au milieu. Rapide et nerveux.", sym: "mirror", build: nuketown,
    theme: { sky: 0x8ec5ee, ambient: [0xffffff, 0.62], sun: [0xfff1d0, 0.95, [1200, 1500, 500]], ground: 0x3f6f35,
      floor: { a: "#5a9a45", b: "#549240", line: "#487f36", tile: 160 } },
  },
  rust: {
    name: "Rust", desc: "Cour de conteneurs dans le désert, avec une tour au centre.", sym: "rot", build: rust,
    theme: { sky: 0xe8a96a, ambient: [0xffd9a8, 0.68], sun: [0xffb070, 1.05, [1500, 800, 200]], ground: 0xb98b52,
      floor: { a: "#c9a060", b: "#c19857", line: "#b58d4f", tile: 160 } },
  },
  shipment: {
    name: "Shipment", desc: "Une toute petite cour de conteneurs. Du combat rapproché non-stop.", sym: "rot", build: shipment,
    bounds: { x1: 360, y1: 360, x2: 1240, y2: 1240 },
    theme: { sky: 0x080b14, ambient: [0x8aa0c8, 0.5], sun: [0xaec4ff, 0.55, [900, 1500, 600]], ground: 0x10141c,
      floor: { a: "#171c26", b: "#141922", line: "#0e121a", tile: 160 } },
  },
  terminal: {
    name: "Terminal", desc: "Le hall d'un aéroport : comptoirs, boutiques, colonnes.", sym: "rot", build: terminal,
    theme: { sky: 0x1b2233, ambient: [0xdfe8ff, 0.75], sun: [0xffffff, 0.6, [800, 1500, 800]], ground: 0x20283a,
      floor: { a: "#9aa3b2", b: "#8f98a8", line: "#7a8393", tile: 160 } },
  },
  ruines: {
    name: "Ville en ruine", desc: "Un carrefour détruit : murs écroulés, épaves, gravats. De nuit.", sym: "rot", build: ruines,
    theme: { sky: 0x0f1014, fog: 0x0f1014, ambient: [0x7a82a0, 0.5], sun: [0x8fa0d0, 0.5, [900, 1500, 500]], ground: 0x1a1a1c,
      floor: { a: "#4a4642", b: "#44403c", line: "#38342f", tile: 160 } },
  },
  maison: {
    name: "La maison", desc: "L'ancienne carte (duels 1 contre 1).", sym: "rot", build: maison, hidden: true,
    theme: { sky: 0x141a14, ambient: [0xffffff, 0.55], sun: [0xffffff, 0.85, [1200, 1400, 400]], ground: 0x233323, floor: FLOOR_WOOD },
  },
};

const DEFAULT_MAP = "nuketown";
const DUEL_MAP = "maison";
const MAP_LIST = Object.keys(DEFS).filter((id) => !DEFS[id].hidden); // cartes proposées dans les salles
const cache = new Map();

// Construit (une seule fois) et renvoie une carte, ou null si l'identifiant n'existe pas
function getMap(id) {
  if (!DEFS[id]) return null;
  if (!cache.has(id)) {
    const def = DEFS[id];
    const { m, obstacles, patches, spawns, lights } = createMap(def.sym);
    def.build(m);
    cache.set(id, {
      id, name: def.name, desc: def.desc, world: WORLD, theme: def.theme,
      bounds: def.bounds || { x1: 100, y1: 100, x2: WORLD - 100, y2: WORLD - 100 },
      obstacles, patches, spawns, lights,
    });
  }
  return cache.get(id);
}

// Ce que le navigateur reçoit (les points de départ servent à l'aperçu de la salle d'attente)
function clientMap(id) {
  const map = getMap(id);
  if (!map) return null;
  const { bounds, ...rest } = map;
  return rest;
}

// Liste des cartes proposées. Salles à plusieurs : les 5 cartes. Duels 1 contre 1 (forDuel) : les 5 + la maison.
function mapChoices(forDuel = false) {
  const ids = forDuel ? [...MAP_LIST, DUEL_MAP] : MAP_LIST;
  return ids.map((id) => ({ id, name: DEFS[id].name, desc: DEFS[id].desc }));
}

// Compatibilité : l'ancienne fonction (carte des duels)
function buildObstacles(id = DUEL_MAP) {
  return getMap(id).obstacles;
}

const DUEL_LIST = [...MAP_LIST, DUEL_MAP]; // cartes possibles pour un duel

module.exports = { WORLD, getMap, clientMap, mapChoices, buildObstacles, MAP_LIST, DUEL_LIST, DEFAULT_MAP, DUEL_MAP };
