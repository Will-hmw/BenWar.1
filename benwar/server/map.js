// La maison est un grand carré de WORLD x WORLD.
// Le serveur est la seule source de vérité : le client reçoit ces obstacles
// par /map.json et ne fait que les dessiner.
const WORLD = 1600;
const OUTER = 40; // épaisseur des murs extérieurs
const WALL = 24;  // épaisseur des murs intérieurs

// Renvoie une liste d'obstacles simples : { x, y, w, h, height, color }
function buildObstacles() {
  const list = [];
  const add = (x, y, w, h, height, color) => list.push({ x, y, w, h, height, color });

  const wall = (x, y, w, h, height = 80) => add(x, y, w, h, height, 0xd8cfc0);

  // Un meuble + son symétrique (la carte est symétrique par rapport au centre)
  const furniture = (x, y, w, h, height, color) => {
    add(x, y, w, h, height, color);
    add(WORLD - x - w, WORLD - y - h, w, h, height, color);
  };

  // --- Murs extérieurs ---
  const outer = 0xb9ad98;
  add(0, 0, WORLD, OUTER, 110, outer);
  add(0, WORLD - OUTER, WORLD, OUTER, 110, outer);
  add(0, 0, OUTER, WORLD, 110, outer);
  add(WORLD - OUTER, 0, OUTER, WORLD, 110, outer);

  // --- Deux grands murs verticaux (les trous sont des portes) ---
  [[40, 400], [540, 1060], [1200, 1560]].forEach(([a, b]) => {
    wall(520, a, WALL, b - a);
    wall(1056, a, WALL, b - a);
  });

  // --- Murs horizontaux : coupent chaque pièce latérale en deux ---
  [[40, 200], [340, 544]].forEach(([a, b]) => wall(a, 788, b - a, WALL));
  [[1056, 1260], [1400, 1560]].forEach(([a, b]) => wall(a, 788, b - a, WALL));

  // --- Meubles : (x, y, largeur, profondeur, hauteur, couleur) ---
  furniture(70, 70, 170, 50, 32, 0x8a3b3b);
  furniture(190, 230, 130, 90, 36, 0x7a5a38);
  furniture(440, 150, 40, 160, 90, 0x3e2f20);
  furniture(80, 480, 60, 60, 50, 0x6b5a3a);
  furniture(300, 620, 90, 50, 34, 0x4f6b55);

  furniture(80, 900, 140, 60, 34, 0x3f5b7a);
  furniture(300, 950, 60, 160, 70, 0x4a3a2a);
  furniture(120, 1200, 120, 120, 40, 0x7a5a38);
  furniture(380, 1300, 100, 100, 50, 0x6b5a3a);
  furniture(70, 1470, 200, 50, 30, 0x8a3b3b);

  furniture(600, 150, 60, 60, 60, 0x77777f);
  furniture(640, 430, 120, 50, 34, 0x3f5b7a);
  furniture(640, 600, 50, 50, 50, 0x6b5a3a);
  furniture(580, 900, 60, 160, 60, 0x4a3a2a);
  furniture(650, 1150, 100, 60, 34, 0x8a3b3b);
  furniture(600, 1420, 60, 60, 60, 0x77777f);

  // Table centrale (unique, déjà symétrique)
  add(740, 740, 120, 120, 50, 0x5b4636);

  return list;
}

module.exports = { WORLD, buildObstacles };
