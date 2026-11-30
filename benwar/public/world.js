// Le décor 3D : sol, taches de sol (routes, tapis...), obstacles et lumières ponctuelles d'une carte.
// Les données viennent du serveur (/map.json?id=...) ; voir server/map.js pour leur description.
// Les collisions sont toujours le rectangle { x, y, w, h } de l'obstacle : le "type" ne change que l'apparence.
let WORLD = 1600; // taille de la carte courante (map.world, voir server/map.js) : mise à jour par showMap()

// Couleur des balles selon la place du tireur : orange (rouge) ou bleu clair
const BULLET_COLORS = [0xff9a3c, 0x6fd3ff];

// Géométrie et matériaux partagés par toutes les balles
const bulletGeometry = new THREE.SphereGeometry(3, 8, 8);
const bulletMaterials = {};
function bulletMaterialFor(color) {
  if (!bulletMaterials[color]) {
    bulletMaterials[color] = new THREE.MeshBasicMaterial({ color });
  }
  return bulletMaterials[color];
}

// ---------- Matériaux et textures (partagés pour alléger le rendu) ----------
const stdCache = new Map();
function stdMaterial(color, extra) {
  const key = color + (extra ? JSON.stringify(extra) : "");
  if (!stdCache.has(key)) stdCache.set(key, new THREE.MeshStandardMaterial({ color, ...(extra || {}) }));
  return stdCache.get(key);
}

const texCache = new Map();
function cachedTexture(key, size, draw, repeatU = 1, repeatV = 1) {
  const k = key + "|" + repeatU.toFixed(2) + "|" + repeatV.toFixed(2);
  if (!texCache.has(k)) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    draw(c.getContext("2d"), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatU, repeatV);
    texCache.set(k, t);
  }
  return texCache.get(k);
}

const hex = (n) => "#" + n.toString(16).padStart(6, "0");
function shade(n, f) { // éclaircit (f > 1) ou assombrit (f < 1) une couleur 0xRRGGBB
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return (r << 16) | (g << 8) | b;
}

// Texture de carrelage en damier dessinée avec le canvas 2D
function makeFloorTexture(colorA, colorB, lineColor, repeatX, repeatY) {
  return cachedTexture("floor" + colorA + colorB + lineColor, 128, (g) => {
    g.fillStyle = colorA;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = colorB;
    g.fillRect(0, 0, 64, 64);
    g.fillRect(64, 64, 64, 64);
    g.strokeStyle = lineColor;
    g.lineWidth = 2;
    for (const [x, y] of [[0, 0], [64, 0], [0, 64], [64, 64]]) g.strokeRect(x + 1, y + 1, 62, 62);
  }, repeatX, repeatY);
}

// Tôle ondulée des conteneurs : stries verticales
function ribbedTexture(color, repeatU) {
  return cachedTexture("rib" + color, 64, (g, s) => {
    g.fillStyle = hex(color);
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = hex(shade(color, 0.78));
      g.fillRect(i * 8, 0, 3, s);
      g.fillStyle = hex(shade(color, 1.18));
      g.fillRect(i * 8 + 3, 0, 1, s);
    }
    g.fillStyle = hex(shade(color, 0.6));
    g.fillRect(0, 0, s, 3);
    g.fillRect(0, s - 3, s, 3);
  }, repeatU, 1);
}

// Caisse en bois : planches et croix
function crateTexture(color) {
  return cachedTexture("crate" + color, 64, (g, s) => {
    g.fillStyle = hex(color);
    g.fillRect(0, 0, s, s);
    g.strokeStyle = hex(shade(color, 0.55));
    g.lineWidth = 4;
    g.strokeRect(2, 2, s - 4, s - 4);
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(4, 4); g.lineTo(s - 4, s - 4);
    g.moveTo(s - 4, 4); g.lineTo(4, s - 4);
    g.stroke();
  });
}

// ---------- Obstacles ----------
function meshOf(geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Transforme un obstacle reçu du serveur ({ x, y, w, h, height, color, type }) en objet 3D.
// Three.js place un objet par son centre, et notre y 2D devient z.
function obstacleToMesh(o) {
  const cx = o.x + o.w / 2;
  const cz = o.y + o.h / 2;
  const group = new THREE.Group();
  group.position.set(cx, 0, cz);
  // Obstacle suspendu (toit, linteau de porte, haut d'une fenêtre, abri sur un toit) : un bloc entre base et dessus
  if (o.base) {
    const hh = o.height - o.base;
    const mat = o.type === "crate" ? stdMaterial(0xffffff, { map: crateTexture(o.color) }) : stdMaterial(o.color);
    const m = meshOf(new THREE.BoxGeometry(o.w, hh, o.h), mat);
    m.position.y = o.base + hh / 2;
    group.add(m);
    return group;
  }
  const add = (mesh, y) => { mesh.position.y = y; group.add(mesh); return mesh; };
  const long = o.w >= o.h; // sens de la longueur

  switch (o.type) {
    case "container": {
      const mats = [
        stdMaterial(0xffffff, { map: ribbedTexture(o.color, o.h / 36) }), // +x
        stdMaterial(0xffffff, { map: ribbedTexture(o.color, o.h / 36) }), // -x
        stdMaterial(shade(o.color, 0.85)),                                 // toit
        stdMaterial(0x222222),                                             // dessous
        stdMaterial(0xffffff, { map: ribbedTexture(o.color, o.w / 36) }), // +z
        stdMaterial(0xffffff, { map: ribbedTexture(o.color, o.w / 36) }), // -z
      ];
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), mats), o.height / 2);
      break;
    }
    case "crate": {
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), stdMaterial(0xffffff, { map: crateTexture(o.color) })), o.height / 2);
      break;
    }
    case "car": {
      const body = o.height * 0.6;
      add(meshOf(new THREE.BoxGeometry(o.w, body, o.h), stdMaterial(o.color)), body / 2);
      const cabW = long ? o.w * 0.5 : o.w * 0.86;
      const cabD = long ? o.h * 0.86 : o.h * 0.5;
      add(meshOf(new THREE.BoxGeometry(cabW, o.height - body, cabD), stdMaterial(0x1f2a33)), body + (o.height - body) / 2)
        .position.set(long ? -o.w * 0.06 : 0, body + (o.height - body) / 2, long ? 0 : -o.h * 0.06);
      break;
    }
    case "bus": {
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), stdMaterial(o.color)), o.height / 2);
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(o.w + 1.5, o.height * 0.22, o.h * 0.94),
        stdMaterial(0x1b2a38)
      );
      add(band, o.height * 0.62);
      break;
    }
    case "barrel":
    case "firebarrel": {
      const r = Math.min(o.w, o.h) / 2;
      add(meshOf(new THREE.CylinderGeometry(r, r, o.height, 14), stdMaterial(o.color)), o.height / 2);
      if (o.type === "firebarrel") {
        add(new THREE.Mesh(new THREE.ConeGeometry(r * 0.8, o.height * 0.8, 8), new THREE.MeshBasicMaterial({ color: 0xffa23a })), o.height + o.height * 0.35);
      } else {
        add(new THREE.Mesh(new THREE.CylinderGeometry(r * 1.02, r * 1.02, 3, 14), stdMaterial(shade(o.color, 0.6))), o.height * 0.6);
      }
      break;
    }
    case "tree": {
      const r = Math.min(o.w, o.h) / 2;
      add(meshOf(new THREE.CylinderGeometry(r * 0.7, r, o.height * 0.65, 8), stdMaterial(o.color)), o.height * 0.325);
      add(meshOf(new THREE.SphereGeometry(o.height * 0.42, 10, 8), stdMaterial(0x2f6a2f)), o.height * 0.85);
      break;
    }
    case "counter": {
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), stdMaterial(o.color)), o.height / 2);
      add(new THREE.Mesh(new THREE.BoxGeometry(o.w + 2, 3, o.h + 2), stdMaterial(shade(o.color, 1.6))), o.height + 1.5);
      break;
    }
    case "pillar": {
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), stdMaterial(o.color)), o.height / 2);
      add(new THREE.Mesh(new THREE.BoxGeometry(o.w + 6, 6, o.h + 6), stdMaterial(shade(o.color, 0.8))), 3);
      break;
    }
    default: // mur, meuble : un simple bloc
      add(meshOf(new THREE.BoxGeometry(o.w, o.height, o.h), stdMaterial(o.color)), o.height / 2);
  }
  return group;
}

// ---------- Carte complète ----------
// Remplit `group` avec le sol, les taches de sol, les obstacles et les lumières ponctuelles de la carte.
function buildMapScene(group, map) {
  const theme = map.theme;

  // Sol autour de la carte (herbe, bitume, sable...)
  const outside = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000),
    new THREE.MeshStandardMaterial({ color: theme.ground })
  );
  outside.rotation.x = -Math.PI / 2;
  outside.position.set(WORLD / 2, -1, WORLD / 2);
  outside.receiveShadow = true;
  group.add(outside);

  // Sol principal (damier doux)
  const f = theme.floor;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD, WORLD),
    new THREE.MeshStandardMaterial({ map: makeFloorTexture(f.a, f.b, f.line, WORLD / f.tile, WORLD / f.tile) })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(WORLD / 2, 0, WORLD / 2);
  floor.receiveShadow = true;
  group.add(floor);

  // Taches de sol : routes, tapis, dalles, piscine...
  (map.patches || []).forEach((p, i) => {
    const material = Array.isArray(p.color)
      ? new THREE.MeshStandardMaterial({ map: makeFloorTexture(p.color[0], p.color[1], p.color[2], p.w / 160, p.h / 160) })
      : stdMaterial(p.color);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(p.x + p.w / 2, 0.4 + i * 0.12, p.y + p.h / 2);
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  map.obstacles.forEach((o) => group.add(obstacleToMesh(o)));

  // Lumières ponctuelles (cartes de nuit)
  (map.lights || []).forEach((l) => {
    const light = new THREE.PointLight(l.color, l.intensity, l.distance, 1.5);
    light.position.set(l.x, 90, l.y);
    group.add(light);
  });
}
