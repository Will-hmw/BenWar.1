const { WORLD, getMap, mapChoices, DEFAULT_MAP } = require("./map");
const Physics = require("../public/physics"); // mêmes règles de déplacement que le navigateur
const { TICK_RATE, MAX_HP, RULES } = require("./room");

const { HALF } = Physics;
const {
  HIT_RADIUS, FIRE_DELAY, BULLET_SPEED, BULLET_RADIUS, MAX_BOUNCES, DAMAGE,
  MAX_QUEUE, CATCHUP_QUEUE, CATCHUP_RATE, CATCHUP_CAP,
} = RULES;

// ---------- Réglages d'une salle ----------
const MAX_PLAYERS = 10;
const TEAM_SIZE = MAX_PLAYERS / 2;          // 5 joueurs maximum par équipe
const MATCH_SECONDS = 5 * 60;               // durée d'une partie : 5 minutes
const MATCH_TICKS = MATCH_SECONDS * TICK_RATE;
const STARTING_TICKS = 5 * TICK_RATE;       // décompte avant le début
const FINISH_TICKS = 12 * TICK_RATE;        // temps pour lire le tableau final
const RESPAWN_TICKS = 3 * TICK_RATE;        // attente avant de réapparaître
const PROTECT_TICKS = 2 * TICK_RATE;        // invincibilité après une apparition

// Points d'apparition de la mêlée générale : une grille sur la zone de jeu de la carte, sans les obstacles.
// (En équipes, chaque équipe réapparaît dans son camp : voir map.spawns dans map.js.)
const gridCache = new Map();
function gridSpawns(map) {
  if (!gridCache.has(map.id)) {
    const list = [];
    const b = map.bounds;
    for (let x = b.x1 + 20; x <= b.x2 - 20; x += 60) {
      for (let y = b.y1 + 20; y <= b.y2 - 20; y += 60) {
        if (!Physics.hitsAnyObstacle(map.obstacles, x, y, HALF + 10)) list.push({ x, y });
      }
    }
    gridCache.set(map.id, list);
  }
  return gridCache.get(map.id);
}

// Une salle : on y attend, puis le chef lance la partie.
// Phases : waiting -> starting -> playing -> finished -> waiting ...
// mode : "ffa" (mêlée générale, chacun pour soi) ou "team" (équipe rouge 0 contre équipe bleue 1)
class Arena {
  // hooks.onChange(arena) : la liste des joueurs ou la phase a changé (à renvoyer aux joueurs)
  // hooks.onFinish(résultat) : la partie est terminée normalement (à enregistrer)
  constructor(id, mode, hooks, mapId) {
    this.id = id;
    this.mode = mode === "team" ? "team" : "ffa";
    this.map = getMap(mapId) || getMap(DEFAULT_MAP); // la carte (choisie par le chef dans la salle d'attente)
    this.obstacles = this.map.obstacles;
    this.hooks = hooks;
    this.players = new Map(); // id du joueur dans la salle -> joueur
    this.nextPlayerId = 1;
    this.hostId = null;
    this.phase = "waiting";
    this.timer = 0;           // décompte (starting, finished)
    this.timeLeft = 0;        // temps restant de la partie (playing)
    this.bullets = [];
    this.nextBulletId = 1;
    this.events = [];         // éliminations depuis le dernier envoi : [[tireur, victime], ...]
    this.teamScore = [0, 0];
    this.results = null;      // tableau final
    this.startedAt = 0;
    this.scratch = [];
  }

  get isTeam() { return this.mode === "team"; }
  get size() { return this.players.size; }

  // ---------- Joueurs ----------
  teamCount(team) {
    let n = 0;
    for (const p of this.players.values()) if (p.team === team) n++;
    return n;
  }

  // Renvoie le joueur créé, ou null si la salle est pleine
  addPlayer(ws) {
    if (this.players.size >= MAX_PLAYERS) return null;
    const p = {
      id: this.nextPlayerId++,
      ws,
      userId: ws.user.id,
      name: ws.user.name,
      team: this.teamCount(0) <= this.teamCount(1) ? 0 : 1, // l'équipe la moins remplie
      kills: 0, deaths: 0,
      alive: false, hp: 0, x: 0, y: 0, angle: 0,
      cooldown: 0, protect: 0, respawn: 0,
      input: { a: 0, f: false },
      queue: [], lastSeq: 0, ack: 0, extra: 0,
    };
    this.players.set(p.id, p);
    if (this.hostId === null) this.hostId = p.id;

    // On peut rejoindre une partie déjà lancée : le nouveau joueur apparaît tout de suite
    if (this.phase === "starting" || this.phase === "playing") this.spawn(p);
    return p;
  }

  removePlayer(id) {
    if (!this.players.delete(id)) return;
    if (this.players.size === 0) return;
    if (this.hostId === id) this.hostId = this.players.keys().next().value; // le suivant devient chef

    if (this.phase === "starting" && !this.canStart()) {
      this.phase = "waiting"; // plus assez de monde : on annule le décompte
      this.bullets = [];
    } else if (this.phase === "playing" && !this.canStart()) {
      this.finish(true); // plus d'adversaire : la partie s'arrête, rien n'est enregistré
    }
  }

  // Le chef change la carte, seulement dans la salle d'attente. Renvoie false si ce n'est pas possible.
  setMap(mapId) {
    const map = getMap(mapId);
    if (!map || map.id === "maison" || this.phase !== "waiting") return false;
    this.map = map;
    this.obstacles = map.obstacles;
    return true;
  }

  setTeam(id, team) {
    const p = this.players.get(id);
    if (!p || !this.isTeam || this.phase !== "waiting") return false;
    if (team !== 0 && team !== 1) return false;
    if (p.team === team) return true;
    if (this.teamCount(team) >= TEAM_SIZE) return false;
    p.team = team;
    return true;
  }

  // Il faut au moins 2 joueurs, et en mode équipes au moins un joueur dans chaque équipe
  canStart() {
    if (this.players.size < 2) return false;
    return !this.isTeam || (this.teamCount(0) > 0 && this.teamCount(1) > 0);
  }

  // ---------- Apparition ----------
  // Choisit un point loin des ennemis (et pas sur quelqu'un)
  spawn(p) {
    let best = [];
    // En équipes : le camp de son équipe (comme dans CoD). En mêlée : toute la carte.
    const campPoints = this.isTeam ? this.map.spawns[p.team] : null;
    const points = campPoints && campPoints.length ? campPoints : gridSpawns(this.map);
    for (const pt of points) {
      let minDist = Infinity;
      let taken = false;
      for (const q of this.players.values()) {
        if (q === p || !q.alive) continue;
        const dx = pt.x - q.x;
        const dy = pt.y - q.y;
        if (Math.abs(dx) < HALF * 2 + 6 && Math.abs(dy) < HALF * 2 + 6) { taken = true; break; }
        if (this.isTeam && q.team === p.team) continue; // un coéquipier n'est pas une menace
        minDist = Math.min(minDist, Math.hypot(dx, dy));
      }
      if (!taken) best.push({ pt, minDist });
    }
    best.sort((a, b) => b.minDist - a.minDist);
    best = best.slice(0, 6); // les 6 points les plus sûrs, on en tire un au hasard
    const pick = (best[Math.floor(Math.random() * best.length)] || { pt: points[0] }).pt;

    p.x = pick.x;
    p.y = pick.y;
    p.angle = Math.atan2(WORLD / 2 - pick.y, WORLD / 2 - pick.x); // regarde vers le centre
    p.input.a = p.angle;
    p.hp = MAX_HP;
    p.alive = true;
    p.cooldown = 0;
    p.protect = PROTECT_TICKS;
    p.respawn = 0;
    p.queue.length = 0;
    p.extra = 0;
  }

  // ---------- Déroulement ----------
  start() {
    if (this.phase !== "waiting" || !this.canStart()) return false;
    this.phase = "starting";
    this.timer = STARTING_TICKS;
    this.bullets = [];
    this.events = [];
    this.teamScore = [0, 0];
    this.results = null;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.alive = false;
    }
    for (const p of this.players.values()) this.spawn(p);
    return true;
  }

  // Valide ce que le client envoie : on ne fait jamais confiance au client
  setInput(id, msg) {
    const p = this.players.get(id);
    if (!p) return;
    const clamp1 = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

    if (Number.isFinite(msg.a)) p.input.a = msg.a;
    p.input.f = !!msg.f;

    // Déplacement : seulement pendant la partie, vivant, et si le numéro avance
    if (this.phase !== "playing" || !p.alive) return;
    if (!Number.isInteger(msg.s) || msg.s <= p.lastSeq) return;
    p.lastSeq = msg.s;
    p.queue.push({ s: msg.s, mx: clamp1(msg.mx), my: clamp1(msg.my) });
    while (p.queue.length > MAX_QUEUE) p.queue.shift();
  }

  // Un tick = 1/60 s
  tick() {
    if (this.phase === "waiting") return;

    if (this.phase === "finished") {
      if (--this.timer <= 0) {
        this.phase = "waiting"; // retour à la salle d'attente : on peut rejouer
        this.results = null;
        this.bullets = [];
        this.hooks.onChange(this);
      }
      return;
    }

    for (const p of this.players.values()) p.angle = p.input.a;

    if (this.phase === "starting") {
      if (--this.timer <= 0) {
        this.phase = "playing";
        this.timeLeft = MATCH_TICKS;
        this.startedAt = Date.now();
      }
      return;
    }

    this.step();
    if (this.phase === "playing" && --this.timeLeft <= 0) this.finish(false);
  }

  // Applique les commandes de déplacement : une par tick, plus une de rattrapage si on a pris du retard
  consumeMoves(p) {
    const others = this.scratch;
    others.length = 0;
    for (const q of this.players.values()) if (q !== p && q.alive) others.push(q);

    p.extra = Math.min(CATCHUP_CAP, p.extra + CATCHUP_RATE);
    let steps = 0;
    while (p.queue.length && steps < 2) {
      if (steps === 1) {
        if (p.queue.length <= CATCHUP_QUEUE || p.extra < 1) break;
        p.extra -= 1;
      }
      const m = p.queue.shift();
      p.ack = m.s;
      Physics.movePlayer(p, m.mx, m.my, this.obstacles, others);
      steps++;
    }
  }

  fire(p) {
    p.cooldown = FIRE_DELAY;
    const side = p.angle + Math.PI / 2;
    this.bullets.push({
      id: this.nextBulletId++,
      x: p.x + Math.cos(p.angle) * 60 + Math.cos(side) * 7,
      y: p.y + Math.sin(p.angle) * 60 + Math.sin(side) * 7,
      vx: Math.cos(p.angle) * BULLET_SPEED,
      vy: Math.sin(p.angle) * BULLET_SPEED,
      owner: p.id,
      ownerTeam: p.team,
      bounces: 0,
      dead: false,
    });
  }

  step() {
    for (const p of this.players.values()) {
      if (p.protect > 0) p.protect--;

      if (!p.alive) {
        if (--p.respawn <= 0) this.spawn(p); // réapparition
        continue;
      }
      this.consumeMoves(p);
      if (p.cooldown > 0) p.cooldown--;
      if (p.input.f && p.cooldown <= 0) this.fire(p);
    }
    this.updateBullets();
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
      if (b.dead) continue;

      // Une balle blesse le premier ennemi touché. Elle ne blesse ni son tireur,
      // ni ses coéquipiers (pas de tir ami), ni un joueur qui vient d'apparaître.
      for (const p of this.players.values()) {
        if (!p.alive || p.protect > 0 || p.id === b.owner) continue;
        if (this.isTeam && p.team === b.ownerTeam) continue;
        const dx = b.x - p.x;
        const dy = b.y - p.y;
        if (dx * dx + dy * dy < reach * reach) {
          p.hp = Math.max(0, p.hp - DAMAGE);
          b.dead = true;
          if (p.hp <= 0) this.kill(p, b);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter((b) => !b.dead);
  }

  kill(victim, bullet) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.respawn = RESPAWN_TICKS;
    victim.queue.length = 0;

    const killer = this.players.get(bullet.owner); // peut avoir quitté la salle entre-temps
    if (killer) killer.kills++;
    if (this.isTeam) this.teamScore[bullet.ownerTeam]++;
    this.events.push([bullet.owner, victim.id]);
  }

  // ---------- Fin de partie ----------
  // aborted = vrai si la partie s'arrête faute d'adversaires : aucun résultat enregistré
  finish(aborted) {
    if (this.phase === "finished") return;

    const list = [...this.players.values()].map((p) => ({
      id: p.id, userId: p.userId, n: p.name, tm: p.team, kl: p.kills, dt: p.deaths,
    }));
    list.sort((a, b) => b.kl - a.kl || a.dt - b.dt);
    // Rang : 1 + nombre de joueurs strictement meilleurs (égalité parfaite = même rang)
    for (const r of list) {
      r.rank = 1 + list.filter((o) => o.kl > r.kl || (o.kl === r.kl && o.dt < r.dt)).length;
    }

    let winnerTeam = null; // mode équipes : 0, 1, ou -1 (égalité)
    if (this.isTeam) {
      winnerTeam = this.teamScore[0] === this.teamScore[1] ? -1 : this.teamScore[0] > this.teamScore[1] ? 0 : 1;
    }
    for (const r of list) {
      r.won = this.isTeam ? r.tm === winnerTeam : r.rank === 1;
    }

    this.phase = "finished";
    this.timer = FINISH_TICKS;
    this.bullets = [];
    for (const p of this.players.values()) p.queue.length = 0;
    this.results = { list, winnerTeam, aborted: !!aborted, scores: this.teamScore.slice() };

    if (!aborted) {
      this.hooks.onFinish({
        mode: this.mode,
        seconds: Math.min(MATCH_SECONDS, Math.round((Date.now() - this.startedAt) / 1000)),
        count: list.length,
        players: list.map((r) => ({
          userId: r.userId, team: this.isTeam ? r.tm : -1, kills: r.kl, deaths: r.dt, rank: r.rank, won: r.won,
        })),
      });
    }
  }

  // ---------- Ce qu'on envoie aux joueurs ----------
  // Informations de la salle d'attente (envoyées à chaque joueur, avec son propre numéro)
  info(forPlayer) {
    return {
      t: "arena",
      id: this.id,
      mode: this.mode,
      map: this.map.id,
      maps: mapChoices(),
      phase: this.phase,
      host: this.hostId,
      me: forPlayer ? forPlayer.id : 0,
      max: MAX_PLAYERS,
      teamSize: TEAM_SIZE,
      minutes: MATCH_SECONDS / 60,
      canStart: this.canStart(),
      players: [...this.players.values()].map((p) => ({ id: p.id, n: p.name, tm: p.team })),
    };
  }

  // Résumé pour la liste des salles du salon
  summary() {
    const host = this.players.get(this.hostId);
    return {
      id: this.id,
      mode: this.mode,
      map: this.map.name,
      host: host ? host.name : "?",
      n: this.players.size,
      max: MAX_PLAYERS,
      phase: this.phase,
    };
  }

  // L'état de la partie (texte JSON compact), envoyé 30 fois par seconde
  snapshot() {
    const r1 = (v) => Math.round(v * 10) / 10;
    const state = {
      t: "astate",
      ph: this.phase,
      count: Math.ceil((this.phase === "playing" ? this.timeLeft : this.timer) / TICK_RATE),
      mode: this.mode,
      ts: this.teamScore,
      ev: this.events,
      players: [...this.players.values()].map((p) => ({
        id: p.id, n: p.name, tm: p.team, av: p.ws.avatar,
        x: r1(p.x), y: r1(p.y), a: Math.round(p.angle * 1000) / 1000,
        hp: p.hp, kl: p.kills, dt: p.deaths, k: p.ack,
        pr: p.protect > 0 ? 1 : 0,
        rs: p.alive ? 0 : Math.ceil(p.respawn / TICK_RATE),
      })),
      bullets: this.bullets.map((b) => [b.id, r1(b.x), r1(b.y), b.owner, b.ownerTeam]),
    };
    if (this.phase === "finished") state.res = this.results;
    this.events = [];
    return JSON.stringify(state);
  }
}

module.exports = { Arena, MAX_PLAYERS, MATCH_SECONDS };
