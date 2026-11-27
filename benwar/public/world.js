// Doit correspondre à server/map.js (la maison est un carré de 1600)
const WORLD = 1600;
const OUTER = 40;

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

// Transforme un obstacle reçu du serveur ({ x, y, w, h, height, color }) en cube 3D
function obstacleToMesh(o) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(o.w, o.height, o.h),
    new THREE.MeshStandardMaterial({ color: o.color })
  );
  // Three.js place un objet par son centre, et notre y 2D devient z
  mesh.position.set(o.x + o.w / 2, o.height / 2, o.y + o.h / 2);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Texture de carrelage en damier dessinée avec le canvas 2D
function makeFloorTexture(colorA, colorB, lineColor, repeatX, repeatY) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");

  g.fillStyle = colorA;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = colorB;
  g.fillRect(0, 0, 64, 64);
  g.fillRect(64, 64, 64, 64);

  g.strokeStyle = lineColor;
  g.lineWidth = 2;
  for (const [x, y] of [[0, 0], [64, 0], [0, 64], [64, 64]]) {
    g.strokeRect(x + 1, y + 1, 62, 62);
  }

  const texture = new THREE.CanvasTexture(c);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

// Herbe autour, parquet dans la maison, tapis dans le grand salon
function buildScenery(scene) {
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000),
    new THREE.MeshStandardMaterial({ color: 0x233323 })
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(WORLD / 2, -1, WORLD / 2);
  grass.receiveShadow = true;
  scene.add(grass);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD, WORLD),
    new THREE.MeshStandardMaterial({
      map: makeFloorTexture("#8b6b45", "#7e5f3c", "#5e4529", WORLD / 160, WORLD / 160),
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(WORLD / 2, 0, WORLD / 2);
  floor.receiveShadow = true;
  scene.add(floor);

  const carpetW = 1056 - 544;
  const carpetH = WORLD - 2 * OUTER;
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(carpetW, carpetH),
    new THREE.MeshStandardMaterial({
      map: makeFloorTexture("#6d2a2f", "#5f2429", "#4a1c20", carpetW / 160, carpetH / 160),
    })
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.set(544 + carpetW / 2, 0.5, OUTER + carpetH / 2);
  carpet.receiveShadow = true;
  scene.add(carpet);
}
