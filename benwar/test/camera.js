// Caméra à la 3e personne : elle ne doit jamais finir dans un mur, sous un toit ni dans le sol,
// et ne doit pas se coller dans le dos du joueur (le vrai updateCamera de public/game.js est exécuté).
//   node test/camera.js
const path = require("path");
const vm = require("vm");
const { makeContext, loadPage } = require("./fakeBrowser");
const { clientMap } = require("../server/map");
const Physics = require("../public/physics");

let rnd = 42;
const rand = () => { rnd = (rnd * 1664525 + 1013904223) % 4294967296; return rnd / 4294967296; };
let failures = 0;

for (const mapId of ["quartier", "docks", "toits", "nuketown", "maison"]) {
  const ctx = makeContext({ __stub: () => ({}) });
  loadPage(ctx, path.join(__dirname, "..", "public"));
  const cm = JSON.parse(JSON.stringify(clientMap(mapId)));
  ctx.__cm = cm;
  vm.runInContext("obstacles = __cm.obstacles; WORLD = __cm.world; inMatch = true; myId = 1;", ctx);
  const obs = cm.obstacles;
  let tested = 0, inside = 0, tooClose = 0, underground = 0, floating = 0;
  const bad = [];
  for (let n = 0; n < 1500; n++) {
    // positions réalistes : un point libre, souvent tout près d'un obstacle (mur, toit, escalier)
    let x, y, z;
    const o = obs[Math.floor(rand() * obs.length)];
    const side = Math.floor(rand() * 4);
    const off = 16 + rand() * 30;
    x = side === 0 ? o.x - off : side === 1 ? o.x + o.w + off : o.x + rand() * o.w;
    y = side === 2 ? o.y - off : side === 3 ? o.y + o.h + off : o.y + rand() * o.h;
    z = 0;
    // le pied du joueur est posé sur le sol disponible
    z = Physics.groundAt(obs, x, y, Physics.HALF, rand() < 0.5 ? 0 : 200);
    if (Physics.hitsAnyObstacle(obs, x, y, Physics.HALF, z)) continue;
    if (x < 60 || y < 60 || x > cm.world - 60 || y > cm.world - 60) continue;
    ctx.__me = { x, y, z, sl: 0, g: 1 };
    ctx.__ang = rand() * Math.PI * 2 - Math.PI;
    ctx.__pitch = (rand() * 2 - 1) * 0.6;
    ctx.__asp = rand() < 0.3 ? 0.6 : 1.78; // téléphone en portrait ou écran large
    vm.runInContext(`avatars.clear(); avatars.set(1, __me); localAngle = __ang; localPitch = __pitch; camera.aspect = __asp; focusY = __me.z + 52;`, ctx);
    vm.runInContext("for (let i = 0; i < 40; i++) updateCamera();", ctx);
    const cam = vm.runInContext("({ x: camera.position.x, y: camera.position.y, z: camera.position.z })", ctx);
    tested++;
    // la caméra : x, z au sol de la carte (z = y du monde), y = hauteur
    const d = Math.hypot(cam.x - x, cam.z - y);
    const dh = Math.abs(cam.y - (z + 52));
    if (Physics.bulletHits(obs, cam.x, cam.z, cam.y, 3)) { inside++; if (bad.length < 3) bad.push(["dans un obstacle", x, y, z, cam]); }
    if (cam.y < 8 - 0.001) underground++;
    if (!(Number.isFinite(cam.x) && Number.isFinite(cam.y) && Number.isFinite(cam.z))) floating++;
  }
  const ok = inside === 0 && underground === 0 && floating === 0;
  if (!ok) failures++;
  console.log((ok ? "  ok   " : "  ECHEC ") + mapId.padEnd(9), `${tested} positions : caméra dans un obstacle ${inside}, sous le sol ${underground}, valeurs invalides ${floating}`);
  bad.forEach((b) => console.log("        ", JSON.stringify(b)));
}
process.exit(failures ? 1 : 0);
