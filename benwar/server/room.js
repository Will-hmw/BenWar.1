const { WORLD, buildObstacles } = require("./map");

// Les obstacles ne changent jamais : tous les matchs les partagent.
const obstacles = buildObstacles();

// ---------- Réglages du jeu ----------
const TICK_RATE = 60;           // mises à jour par seconde
const WINS_TO_WIN = 3;          // il faut gagner 3 manches pour gagner le match
const MAX_HP = 100;
const SPEED = 3;                // pixels par tick
const HALF = 14;                // demi-côté de la boîte de collision (murs)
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

// Positions de départ symétriques, face à face
const SPAWNS = [
  { x: 250, y: 420, angle: 0.6 },
  { x: WORLD - 250, y: WORLD - 420, angle: 0.6 + Math.PI },
];

function hitsRect(o, cx, cy, half) {
  return (
    cx + half > o.x && cx - half < o.x + o.w &&
    cy + half > o.y && cy - half < o.y + o.h
  );
}

function hitsAnyObstacle(cx, cy, half) {
  return obstacles.some((o) => hitsRect(o, cx, cy, half));
}

// Un match entre deux joueurs.
// Phases : starting (annulation possible) -> playing -> roundover -> countdown -> playing ... -> finished
// Si quelqu'un annule pendant "starting" : cancelled (rien n'est enregistré)
class Room {
  // players : [{ ws, userId, name }, { ws, userId, name }]
  // onFinish(résultat) est appelé une seule fois, quand le match se termine
  constructor(players, onFinish) {
    this.slots = players.map((pl) => ({
      ws: pl.ws,
      userId: pl.userId,
      name: pl.name,
      gone: false, // true quand le joueur a quitté le match
      wins: 0,     // manches gagnées
      x: 0, y: 0, angle: 0, hp: MAX_HP, cooldown: 0,
      input: { mx: 0, my: 0, a: 0, f: false },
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
    const s = SPAWNS[slot];
    p.x = s.x;
    p.y = s.y;
    p.angle = s.angle;
    p.input.a = s.angle;
    p.hp = MAX_HP;
    p.cooldown = 0;
  }

  // first = vrai pour le tout premier décompte du match : c'est le seul où l'on peut annuler
  startCountdown(first = false) {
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
  setInput(slot, msg) {
    const p = this.slots[slot];
    if (!p || p.gone) return;
    const clamp1 = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
    p.input.mx = clamp1(msg.mx);
    p.input.my = clamp1(msg.my);
    if (Number.isFinite(msg.a)) p.input.a = msg.a;
    p.input.f = !!msg.f;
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

  movePlayer(slot) {
    const p = this.slots[slot];
    const other = this.slots[1 - slot];

    let mx = p.input.mx;
    let my = p.input.my;
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; } // pas plus vite en diagonale

    const blocked = () =>
      hitsAnyObstacle(p.x, p.y, HALF) ||
      (Math.abs(p.x - other.x) < HALF * 2 && Math.abs(p.y - other.y) < HALF * 2);

    // Axe X puis axe Y séparément, pour glisser le long des murs
    const dx = mx * SPEED;
    const dy = my * SPEED;
    p.x += dx;
    if (blocked()) p.x -= dx;
    p.y += dy;
    if (blocked()) p.y -= dy;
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
      this.movePlayer(i);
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
      if (hitsAnyObstacle(b.x, b.y, BULLET_RADIUS)) { b.x -= b.vx; b.vx = -b.vx; b.bounces++; }
      b.y += b.vy;
      if (hitsAnyObstacle(b.x, b.y, BULLET_RADIUS)) { b.y -= b.vy; b.vy = -b.vy; b.bounces++; }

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
        hp: p.hp, n: p.name, w: p.wins,
      })),
      bullets: this.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.owner]),
    });
  }
}

module.exports = { Room, TICK_RATE, WINS_TO_WIN, MAX_HP, STARTING_TICKS };
