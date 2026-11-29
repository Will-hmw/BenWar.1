const { WORLD, getMap, DUEL_MAP } = require("./map");
const Physics = require("../public/physics"); // règles de déplacement partagées avec le navigateur


// ---------- Réglages du jeu ----------
const TICK_RATE = 60;           // mises à jour par seconde
const WINS_TO_WIN = 3;          // il faut gagner 3 manches pour gagner le match
const MAX_HP = 100;
const { SPEED, HALF } = Physics; // vitesse (pixels par tick) et demi-côté de collision : voir public/physics.js
const HIT_RADIUS = 16;          // rayon où les balles touchent un joueur
const FIRE_DELAY = 14;          // ticks entre deux tirs
const BULLET_SPEED = 10;
const BULLET_RADIUS = 3;
const MAX_BOUNCES = 3;
const DAMAGE = 10;
const STARTING_TICKS = 5 * TICK_RATE;    // décompte avant le début du match (on peut encore annuler)
const COUNTDOWN_TICKS = 3 * TICK_RATE;   // compte à rebours avant chaque manche suivante
const ROUND_OVER_TICKS = 3 * TICK_RATE;  // pause après une manche
const FINISH_TICKS = 12 * TICK_RATE;     // temps pour voir le résultat final

// File d'attente des commandes de déplacement : le client en envoie une par tick (60 par seconde),
// le serveur en applique une par tick. Ça empêche un joueur de tricher en envoyant trop de commandes.
const MAX_QUEUE = 8;             // au-delà, les plus anciennes commandes sont oubliées
const CATCHUP_QUEUE = 2;         // si la file dépasse ça (réseau en retard), on rattrape avec un pas de plus...
const CATCHUP_RATE = 1 / 20;     // ...mais seulement dans la limite de ce crédit (5 % de vitesse en plus au maximum)
const CATCHUP_CAP = 4;           // crédit maximum de pas de rattrapage

// Positions de départ symétriques, face à face
const SPAWNS = [
  { x: 250, y: 420, angle: 0.6 },
  { x: WORLD - 250, y: WORLD - 420, angle: 0.6 + Math.PI },
];

// Un match entre deux joueurs.
// Phases : starting (annulation possible) -> playing -> roundover -> countdown -> playing ... -> finished
// Si quelqu'un annule pendant "starting" : cancelled (rien n'est enregistré)
class Room {
  // players : [{ ws, userId, name }, { ws, userId, name }]
  // onFinish(résultat) est appelé une seule fois, quand le match se termine
  // mapId : la carte choisie par le joueur qui défie (voir map.js)
  constructor(players, onFinish, mapId) {
    this.map = getMap(mapId) || getMap(DUEL_MAP);
    this.obstacles = this.map.obstacles;
    this.spawnIdx = 0;
    this.slots = players.map((pl) => ({
      ws: pl.ws,
      userId: pl.userId,
      name: pl.name,
      gone: false, // true quand le joueur a quitté le match
      wins: 0,     // manches gagnées
      x: 0, y: 0, angle: 0, hp: MAX_HP, cooldown: 0,
      input: { a: 0, f: false }, // visée et tir : on garde toujours la dernière valeur reçue
      queue: [],     // commandes de déplacement en attente : { s: numéro, mx, my }
      lastSeq: 0,    // numéro de la dernière commande acceptée
      ack: 0,        // numéro de la dernière commande appliquée (renvoyé au client)
      extra: 0,      // crédit de rattrapage
    }));
    this.onFinish = onFinish;
    this.bullets = [];
    this.nextBulletId = 1;
    this.round = 0;
    this.winner = null;      // gagnant de la manche : null, 0, 1 ou -1 (manche nulle)
    this.matchWinner = null; // gagnant du match
    this.forfeit = false;
    this.closed = false;     // vrai quand le match peut être supprimé
    this.startedAt = Date.now();
    this.startCountdown(true);
  }

  spawn(slot) {
    const p = this.slots[slot];
    // Départs : les points de camp de la carte (le point bleu est le symétrique du rouge, donc équitable).
    // Les cartes sans points de camp (la maison) gardent les positions fixes d'origine.
    const camp = this.map.spawns[slot];
    let s = SPAWNS[slot];
    if (camp && camp.length) {
      const pt = camp[this.spawnIdx % camp.length];
      s = { x: pt.x, y: pt.y, angle: Math.atan2(WORLD / 2 - pt.y, WORLD / 2 - pt.x) };
    }
    p.x = s.x;
    p.y = s.y;
    p.angle = s.angle;
    p.input.a = s.angle;
    p.hp = MAX_HP;
    p.cooldown = 0;
    p.queue.length = 0;
    p.extra = 0;
  }

  // first = vrai pour le tout premier décompte du match : c'est le seul où l'on peut annuler
  startCountdown(first = false) {
    this.spawnIdx = Math.floor(Math.random() * Math.max(1, this.map.spawns[0].length)); // paire de départs de cette manche
    this.slots.forEach((_, i) => this.spawn(i));
    this.bullets = [];
    this.winner = null;
    this.round++;
    this.phase = first ? "starting" : "countdown";
    this.timer = first ? STARTING_TICKS : COUNTDOWN_TICKS;
  }

  // Annulation pendant le décompte de départ : le match n'a pas eu lieu.
  // Renvoie false si c'est trop tard (le match a déjà commencé).
  cancel(slot) {
    if (this.phase !== "starting") return false;
    this.slots[slot].gone = true;
    this.phase = "cancelled";
    this.closed = true;
    return true;
  }

  // Valide ce que le client envoie : on ne fait jamais confiance au client
  // Message : { s: numéro de commande, mx, my: déplacement (-1 à 1), a: angle de visée, f: tir }
  setInput(slot, msg) {
    const p = this.slots[slot];
    if (!p || p.gone) return;
    const clamp1 = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

    // Visée et tir : toujours la dernière valeur reçue
    if (Number.isFinite(msg.a)) p.input.a = msg.a;
    p.input.f = !!msg.f;

    // Déplacement : mis en file, seulement pendant la manche, et seulement si le numéro avance
    if (this.phase !== "playing") return;
    if (!Number.isInteger(msg.s) || msg.s <= p.lastSeq) return;
    p.lastSeq = msg.s;
    p.queue.push({ s: msg.s, mx: clamp1(msg.mx), my: clamp1(msg.my) });
    while (p.queue.length > MAX_QUEUE) p.queue.shift();
  }

  // Un joueur quitte : s'il part pendant le match, il perd par abandon
  leave(slot) {
    if (this.phase === "cancelled") return;
    this.slots[slot].gone = true;
    if (this.phase !== "finished") this.finish(1 - slot, true);
  }

  finish(winnerSlot, forfeit) {
    if (this.phase === "finished") return;
    this.phase = "finished";
    this.timer = FINISH_TICKS;
    this.slots.forEach((p) => (p.queue.length = 0));
    this.matchWinner = winnerSlot;
    this.forfeit = forfeit;
    this.bullets = [];
    this.onFinish({
      winnerSlot,
      forfeit,
      scores: this.slots.map((p) => p.wins),
      seconds: Math.round((Date.now() - this.startedAt) / 1000),
    });
  }

  // Un tick = 1/60 s
  tick() {
    if (this.phase === "cancelled") return;
    if (this.phase === "finished") {
      if (--this.timer <= 0) this.closed = true;
      return;
    }
    if (this.phase === "roundover") {
      if (--this.timer <= 0) this.startCountdown();
      return;
    }

    this.slots.forEach((p) => (p.angle = p.input.a));

    if (this.phase === "starting" || this.phase === "countdown") {
      if (--this.timer <= 0) this.phase = "playing";
      return;
    }

    this.step();
  }

  // Applique les commandes de déplacement reçues : une par tick, plus une de rattrapage si on a pris du retard
  consumeMoves(slot) {
    const p = this.slots[slot];
    const other = this.slots[1 - slot];

    p.extra = Math.min(CATCHUP_CAP, p.extra + CATCHUP_RATE);
    let steps = 0;
    while (p.queue.length && steps < 2) {
      if (steps === 1) {
        if (p.queue.length <= CATCHUP_QUEUE || p.extra < 1) break;
        p.extra -= 1;
      }
      const m = p.queue.shift();
      p.ack = m.s;
      Physics.movePlayer(p, m.mx, m.my, this.obstacles, other);
      steps++;
    }
  }

  fire(p, slot) {
    p.cooldown = FIRE_DELAY;
    const side = p.angle + Math.PI / 2;
    this.bullets.push({
      id: this.nextBulletId++,
      x: p.x + Math.cos(p.angle) * 60 + Math.cos(side) * 7,
      y: p.y + Math.sin(p.angle) * 60 + Math.sin(side) * 7,
      vx: Math.cos(p.angle) * BULLET_SPEED,
      vy: Math.sin(p.angle) * BULLET_SPEED,
      owner: slot,
      bounces: 0,
      dead: false,
    });
  }

  step() {
    this.slots.forEach((p, i) => {
      this.consumeMoves(i);
      if (p.cooldown > 0) p.cooldown--;
      if (p.input.f && p.cooldown <= 0) this.fire(p, i);
    });

    this.updateBullets();

    // Fin de manche ?
    const dead = this.slots.map((p) => p.hp <= 0);
    if (!dead[0] && !dead[1]) return;

    this.bullets = [];
    if (dead[0] && dead[1]) {
      this.winner = -1; // les deux touchés en même temps : manche nulle
    } else {
      this.winner = dead[0] ? 1 : 0;
      this.slots[this.winner].wins++;
    }

    if (this.winner >= 0 && this.slots[this.winner].wins >= WINS_TO_WIN) {
      this.finish(this.winner, false);
    } else {
      this.phase = "roundover";
      this.timer = ROUND_OVER_TICKS;
    }
  }

  updateBullets() {
    const reach = BULLET_RADIUS + HIT_RADIUS;

    for (const b of this.bullets) {
      // Rebonds : on annule le déplacement et on inverse la vitesse de l'axe
      b.x += b.vx;
      if (Physics.hitsAnyObstacle(this.obstacles, b.x, b.y, BULLET_RADIUS)) { b.x -= b.vx; b.vx = -b.vx; b.bounces++; }
      b.y += b.vy;
      if (Physics.hitsAnyObstacle(this.obstacles, b.x, b.y, BULLET_RADIUS)) { b.y -= b.vy; b.vy = -b.vy; b.bounces++; }

      if (b.bounces > MAX_BOUNCES) b.dead = true;
      if (b.x < 0 || b.x > WORLD || b.y < 0 || b.y > WORLD) b.dead = true;

      // Une balle blesse le premier joueur touché, même celui qui l'a tirée
      if (!b.dead) {
        for (const p of this.slots) {
          if (p.hp <= 0) continue;
          const dx = b.x - p.x;
          const dy = b.y - p.y;
          if (dx * dx + dy * dy < reach * reach) {
            p.hp = Math.max(0, p.hp - DAMAGE);
            b.dead = true;
            break;
          }
        }
      }
    }
    this.bullets = this.bullets.filter((b) => !b.dead);
  }

  // Ce qu'on envoie aux deux joueurs à chaque tick (texte JSON compact)
  snapshot() {
    const r1 = (v) => Math.round(v * 10) / 10;
    return JSON.stringify({
      t: "state",
      phase: this.phase,
      count: Math.ceil(this.timer / TICK_RATE),
      round: this.round,
      goal: WINS_TO_WIN,
      winner: this.winner,
      mw: this.matchWinner,
      ff: this.forfeit ? 1 : 0,
      players: this.slots.map((p) => ({
        x: r1(p.x), y: r1(p.y), a: Math.round(p.angle * 1000) / 1000,
        hp: p.hp, n: p.name, w: p.wins, k: p.ack, av: p.ws.avatar,
      })),
      bullets: this.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.owner]),
    });
  }
}

// Réglages de tir partagés avec les salles à plusieurs (server/arena.js)
const RULES = {
  HIT_RADIUS, FIRE_DELAY, BULLET_SPEED, BULLET_RADIUS, MAX_BOUNCES, DAMAGE,
  MAX_QUEUE, CATCHUP_QUEUE, CATCHUP_RATE, CATCHUP_CAP,
};

module.exports = { Room, TICK_RATE, WINS_TO_WIN, MAX_HP, STARTING_TICKS, RULES };
