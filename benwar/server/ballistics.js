// Tir en 3D, partagé par les duels (room.js) et les salles à plusieurs (arena.js).
// Une balle a une position (x, y, z) et une vitesse (vx, vy, vz). x et y sont au sol, z est la hauteur.
const Physics = require("../public/physics");

const MAX_PITCH = 0.7; // inclinaison maximale de la visée (environ 40 degrés vers le haut ou le bas)
const MAX_Z = 700;     // une balle montée plus haut disparaît

const r1 = (v) => Math.round(v * 10) / 10;

// Hauteur du canon : plus bas pendant une glissade
function muzzleZ(p) {
  return (p.z || 0) + (p.sl > 0 ? 18 : 36);
}

// Remet un joueur au sol, debout (apparition)
function resetVertical(p) {
  p.z = 0; p.vz = 0; p.g = 1; p.sl = 0; p.sa = 0; p.cd = 0;
}

// Les champs verticaux d'un joueur à envoyer aux clients
function verticalState(p) {
  return {
    z: r1(p.z || 0), vz: Math.round((p.vz || 0) * 100) / 100, g: p.g === 0 ? 0 : 1,
    sl: p.sl || 0, sa: Math.round((p.sa || 0) * 1000) / 1000, cd: p.cd || 0,
    e: Math.round(((p.input && p.input.e) || 0) * 100) / 100, // inclinaison de visée (pour pencher l'arme des autres joueurs)
  };
}

// Crée une balle partant du canon de p, dans la direction p.angle (à plat) et p.input.e (inclinaison)
function makeBullet(p, id, speed) {
  const e = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, (p.input && p.input.e) || 0));
  const c = Math.cos(e);
  const side = p.angle + Math.PI / 2;
  return {
    id,
    x: p.x + Math.cos(p.angle) * 60 + Math.cos(side) * 7,
    y: p.y + Math.sin(p.angle) * 60 + Math.sin(side) * 7,
    z: muzzleZ(p),
    vx: Math.cos(p.angle) * c * speed,
    vy: Math.sin(p.angle) * c * speed,
    vz: Math.sin(e) * speed,
    bounces: 0,
    dead: false,
  };
}

// Avance une balle d'un tick. Un obstacle ne l'arrête que si elle est à sa hauteur.
function stepBullet(b, obstacles, world, radius, maxBounces) {
  const hit = () => Physics.bulletHits(obstacles, b.x, b.y, b.z, radius);
  b.x += b.vx;
  if (hit()) { b.x -= b.vx; b.vx = -b.vx; b.bounces++; }
  b.y += b.vy;
  if (hit()) { b.y -= b.vy; b.vy = -b.vy; b.bounces++; }
  b.z += b.vz;
  if (b.z < 0 || b.z > MAX_Z) b.dead = true;       // sol ou ciel
  else if (hit()) { b.z -= b.vz; b.vz = -b.vz; b.bounces++; } // toit, dessous d'un linteau

  if (b.bounces > maxBounces) b.dead = true;
  if (b.x < 0 || b.x > world || b.y < 0 || b.y > world) b.dead = true;
}

// La balle touche-t-elle ce joueur ? (cylindre : rayon `reach` au sol, hauteur de son corps)
function hitsPlayer(b, p, reach) {
  const dx = b.x - p.x;
  const dy = b.y - p.y;
  if (dx * dx + dy * dy >= reach * reach) return false;
  const h = Physics.heightOf(p);
  const zc = (p.z || 0) + h / 2;
  return Math.abs(b.z - zc) < h / 2 + 3;
}

module.exports = { MAX_PITCH, r1, muzzleZ, resetVertical, verticalState, makeBullet, stepBullet, hitsPlayer };
