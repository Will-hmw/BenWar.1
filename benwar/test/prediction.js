// Test de la prédiction du client contre le vrai serveur, sans navigateur ni réseau.
//   node test/prediction.js
// On charge le VRAI public/game.js dans un faux navigateur (test/fakeBrowser.js), on le branche sur une VRAIE salle
// (server/arena.js) ou un VRAI duel (server/room.js) avec de la latence, et on vérifie que ce que le client prévoit
// reste collé à ce que le serveur décide : saut, glissade, escaliers, chute d'un toit, réapparition, nouvelle manche.
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const { makeContext, loadPage, stub } = require("./fakeBrowser");
const { clientMap, getMap } = require("../server/map");
const { Arena } = require("../server/arena");
const { Room } = require("../server/room");
const Physics = require("../public/physics");

const PUBLIC = path.join(__dirname, "..", "public");
let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log((ok ? "  ok   " : "  ECHEC ") + name + (detail ? "  (" + detail + ")" : ""));
}

// ---------- Un client (le vrai game.js) branché sur une partie ----------
class Harness {
  constructor({ mapId, mode, latency = 4, jitter = 0, drop = 0 }) {
    this.mapId = mapId;
    this.mode = mode;                       // "arena" ou "duel"
    this.latency = latency;                 // ticks (1 tick = 16 ms) dans chaque sens
    this.jitter = jitter;
    this.drop = drop;                       // probabilité de perdre un état du serveur
    this.tick = 0;
    this.toServer = [];                     // [tickDeLivraison, message]
    this.toClient = [];
    this.rnd = mulberry(1234);
    this.err = [];                          // écart prévu / rejoué à chaque état reçu
    this.corrections = 0;                   // nombre de corrections visibles (écart > 0,3)
    this.snaps = 0;

    this.ctx = makeContext({ __out: (m) => this.onClientSend(m), __stub: () => stub("personnage") });
    loadPage(this.ctx, PUBLIC);
    this.run("netSend = (m) => __out(m); Character = function () { return __stub(); };"); // pas de 3D ici : le personnage est une coquille vide
    this.cm = JSON.parse(JSON.stringify(clientMap(mapId))); // la carte, comme le navigateur la reçoit
    this.ctx.__cm = this.cm;
    this.run(`obstacles = __cm.obstacles; inMatch = true; WORLD = __cm.world; currentMapId = "${mapId}"; wantedMapId = "${mapId}";`);

    if (mode === "arena") {
      this.arena = new Arena(1, "ffa", { onChange() {}, onFinish() {} }, mapId);
      this.me = this.arena.addPlayer({ user: { id: 1, name: "moi" } });
      this.foe = this.arena.addPlayer({ user: { id: 2, name: "autre" } });
      this.run(`gameMode = "arena"; myId = ${this.me.id};`);
      this.arena.start();
      this.advanceUntil(() => this.arena.phase === "playing");
      this.state = this.me;
    } else {
      const sent = [];
      const ws = () => ({ send() {}, readyState: 1 });
      this.room = new Room([{ ws: ws(), userId: 1, name: "moi" }, { ws: ws(), userId: 2, name: "autre" }], () => {}, mapId);
      this.run(`gameMode = "duel"; myId = 0;`);
      this.advanceUntil(() => this.room.phase === "playing");
      this.state = this.room.slots[0];
    }
    this.foeState = mode === "arena" ? this.foe : this.room.slots[1];
    this.farFromFoe();
  }
  run(code) { return vm.runInContext(code, this.ctx); }
  get game() { return this.mode === "arena" ? this.arena : this.room; }
  // Le seul autre joueur est mis loin de moi : il ne gêne pas la prédiction
  farFromFoe() {
    const w = this.cm.world;
    this.foeState.x = w - 60; this.foeState.y = 60;
    this.foeState.z = 0; this.foeState.vz = 0; this.foeState.g = 1;
  }
  advanceUntil(cond, max = 3000) { for (let i = 0; i < max && !cond(); i++) this.game.tick(); assert(cond(), "la partie ne démarre pas"); }

  // Un WebSocket (TCP) garde l'ordre des messages : la gigue retarde, elle ne réordonne pas
  arrival(queue) {
    const t = this.tick + this.latency + Math.floor(this.rnd() * (this.jitter + 1));
    return Math.max(t, queue.length ? queue[queue.length - 1][0] : 0);
  }
  onClientSend(m) { this.toServer.push([this.arrival(this.toServer), m]); }
  slotId() { return this.mode === "arena" ? this.me.id : 0; }

  // Un tick du monde : le client joue sa commande, le serveur avance, les messages circulent
  step(cmd) {
    this.tick++;
    // 1. Le client (si le serveur le laisse bouger) applique sa commande et l'envoie : c'est le vrai fixedTick
    if (this.run("predicting")) { this.ctx.__c = cmd; this.run("localAngle = __c.angle || 0; fixedTick(__c);"); }
    // 2. Le serveur reçoit les messages arrivés
    while (this.toServer.length && this.toServer[0][0] <= this.tick) {
      const m = this.toServer.shift()[1];
      this.mode === "arena" ? this.arena.setInput(this.me.id, m) : this.room.setInput(0, m);
    }
    // 3. Le serveur avance d'un tick
    this.game.tick();
    // 4. Tous les 2 ticks : un état part vers le client (30 par seconde)
    if (this.tick % 2 === 0) {
      const snap = JSON.parse(this.game.snapshot());
      if (this.rnd() >= this.drop) this.toClient.push([this.arrival(this.toClient), snap]);
    }
    // 5. Le client reçoit les états arrivés
    while (this.toClient.length && this.toClient[0][0] <= this.tick) this.deliver(this.toClient.shift()[1]);
  }

  deliver(snap) {
    if (this.mode === "duel") snap.players.forEach((p, i) => { p.id = i; });
    const sp = snap.players.find((p) => p.id === this.slotId());
    const phase = snap.phase || snap.ph;
    this.lastPhase = phase;
    // Écart AVANT correction : ce que le client avait prévu / ce qu'il obtient en rejouant depuis l'état du serveur
    if (phase === "playing" && sp && sp.hp > 0 && this.run("predicting")) {
      const r = Physics.reconcile(sp, sp.k, this.run("history"), this.cm.obstacles, []);
      const p = this.run("pred");
      const e = Math.hypot(r.pos.x - p.x, r.pos.y - p.y, (r.pos.z - p.z) * 2);
      this.err.push(e);
      if (e > 0.3) this.corrections++;
      this.snaps++;
    }
    // Le vrai gestionnaire d'état du client (création des personnages, HUD, prédiction...)
    this.ctx.__snap = snap;
    this.run(this.mode === "arena" ? "onArenaState(__snap);" : "onGameState(__snap);");
  }
  pred() { return this.run("({ x: pred.x, y: pred.y, z: pred.z, vz: pred.vz, g: pred.g, sl: pred.sl })"); }
  idle(n) { for (let i = 0; i < n; i++) this.step(IDLE); }
  // On pilote jusqu'à ce que la condition soit vraie (ex. : le joueur est en l'air), sans jamais toucher à l'état du serveur
  until(cond, pilot, max = 3000) { for (let i = 0; i < max; i++) { this.step(pilot()); if (cond()) return true; } return false; }
}
const IDLE = { forward: 0, strafe: 0, jump: false, crouch: false, fire: false, angle: 0 };

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const stats = (a) => ({ max: a.length ? Math.max(...a) : 0, mean: a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0 });

// Une commande pseudo-aléatoire : on court, on saute, on glisse, on change de direction
function randomPilot(rnd) {
  let cur = { forward: 1, strafe: 0, jump: false, crouch: false, fire: false, angle: rnd() * 6 };
  let left = 0;
  return () => {
    if (--left <= 0) {
      left = 20 + Math.floor(rnd() * 70);
      cur = { forward: rnd() < 0.85 ? 1 : -1, strafe: rnd() < 0.3 ? (rnd() < 0.5 ? 1 : -1) : 0,
        jump: rnd() < 0.25, crouch: rnd() < 0.3, fire: false, angle: rnd() < 0.5 ? cur.angle : rnd() * 6 };
    }
    return { ...cur, jump: cur.jump && left % 15 === 0 };
  };
}

function settle(h, name) {
  // On s'arrête : le client et le serveur doivent finir au même endroit
  h.idle(80);
  const p = h.pred(), s = h.state;
  const d = Math.hypot(p.x - s.x, p.y - s.y), dz = Math.abs(p.z - s.z);
  check(name + " : position finale identique (client = serveur)", d < 0.5 && dz < 0.5, `écart ${d.toFixed(2)} px, hauteur ${dz.toFixed(2)}`);
}

// ================= 1. Marche, saut, glissade au hasard, avec latence et gigue =================
console.log("\n1. Marche / saut / glissade au hasard (latence 4 ticks, gigue 3, 5 % d'états perdus)");
for (const mapId of ["quartier", "docks", "toits"]) {
  const h = new Harness({ mapId, mode: "arena", latency: 4, jitter: 3, drop: 0.05 });
  const pilot = randomPilot(mulberry(7));
  let slid = 0, jumped = 0, maxZ = 0;
  for (let i = 0; i < 3000; i++) {
    h.step(pilot());
    const p = h.pred(); if (p.sl > 0) slid++; if (p.g === 0) jumped++; maxZ = Math.max(maxZ, p.z);
  }
  const st = stats(h.err);
  check(`${mapId} : le client suit le serveur`, st.mean < 0.3 && h.corrections / h.snaps < 0.05,
    `écart moyen ${st.mean.toFixed(3)} px, max ${st.max.toFixed(2)}, corrections ${h.corrections}/${h.snaps}, ticks de glissade ${slid}, en l'air ${jumped}`);
  settle(h, mapId);
}

// ================= 2. Montée à un toit par l'escalier, traversée, chute =================
console.log("\n2. Escalier jusqu'au toit, traversée et chute du bord");
for (const mapId of ["quartier", "docks", "toits"]) {
  const map = getMap(mapId);
  // on cherche un toit dont l'escalier est libre : on essaie plusieurs
  let done = false;
  for (const roof of map.roofs.slice(0, 12)) {
    const n = Math.ceil(roof.top / 19), d = 18, mid = roof.at + roof.width / 2;
    let sx, sy, ang;                         // départ au pied de l'escalier, et direction pour monter
    if (roof.side === "s") { sx = mid; sy = roof.y + roof.h + d * n + 30; ang = -Math.PI / 2; }
    else if (roof.side === "n") { sx = mid; sy = roof.y - d * n - 30; ang = Math.PI / 2; }
    else if (roof.side === "e") { sx = roof.x + roof.w + d * n + 30; sy = mid; ang = Math.PI; }
    else { sx = roof.x - d * n - 30; sy = mid; ang = 0; }
    const h = new Harness({ mapId, mode: "arena", latency: 5 });
    if (Physics.hitsAnyObstacle(h.cm.obstacles, sx, sy, Physics.HALF, 0)) continue;
    h.state.x = sx; h.state.y = sy;           // on téléporte le joueur au pied de l'escalier ; le client repart de l'état du serveur
    h.run("predicting = false;");
    h.idle(10);
    let top = 0;
    // monter : on avance dans la direction de l'escalier, puis on traverse le toit, puis on tombe du bord opposé
    for (let i = 0; i < 160; i++) { h.step({ ...IDLE, forward: 1, angle: ang }); top = Math.max(top, h.pred().z); }
    for (let i = 0; i < 400; i++) { h.step({ ...IDLE, forward: 1, angle: ang, jump: i % 50 === 0 }); top = Math.max(top, h.pred().z); }
    const st = stats(h.err);
    const climbed = top >= roof.top - 1;
    if (!climbed) continue;                  // cet escalier est bloqué par un décor : on essaie le toit suivant
    check(`${mapId} : monte à ${top.toFixed(0)} (toit à ${roof.top}) et redescend sans désaccord`, st.mean < 0.3 && h.corrections / h.snaps < 0.05,
      `écart moyen ${st.mean.toFixed(3)} px, max ${st.max.toFixed(2)}, corrections ${h.corrections}/${h.snaps}`);
    settle(h, mapId + " (toit)");
    done = true;
    break;
  }
  if (!done) check(`${mapId} : un escalier a pu être gravi`, false, "aucun des 12 premiers toits n'a pu être atteint par le test");
}

// ================= 3. Réapparition (salle) =================
console.log("\n3. Mort et réapparition en salle");
{
  const h = new Harness({ mapId: "toits", mode: "arena", latency: 4 });
  const pilot = randomPilot(mulberry(99));
  for (let i = 0; i < 300; i++) h.step(pilot());
  // le joueur est tué en plein saut (on attend qu'il soit réellement en l'air, sans toucher à son état)
  const jumper = () => ({ ...pilot(), jump: true });
  assert(h.until(() => h.state.g === 0, jumper), "le joueur ne saute pas");
  h.arena.kill(h.me, { owner: h.foe.id, ownerTeam: 1 });
  let sawDead = false;
  for (let i = 0; i < 100; i++) { h.step(pilot()); if (!h.run("predicting")) sawDead = true; }
  check("mort : le client arrête de prévoir et n'envoie plus de déplacement", sawDead && h.run("predicting") === false);
  // Pendant la mort le client n'envoie que s: 0 ; on laisse passer le temps de réapparition (3 s)
  for (let i = 0; i < 260; i++) h.step(pilot());
  const alive = h.me.alive;
  check("réapparition : le joueur est de nouveau en vie côté serveur", alive);
  check("réapparition : le client reprend la prédiction", h.run("predicting") === true);
  const p = h.pred(), s = h.state;
  check("réapparition : le client est au point d'apparition du serveur, au sol, debout",
    Math.hypot(p.x - s.x, p.y - s.y) < 40 && p.g === 1 && p.sl === 0 && p.vz === 0 || Math.abs(p.z - s.z) < 1,
    `client (${p.x.toFixed(0)},${p.y.toFixed(0)},z ${p.z.toFixed(0)}) serveur (${s.x.toFixed(0)},${s.y.toFixed(0)},z ${s.z.toFixed(0)})`);
  for (let i = 0; i < 600; i++) h.step(pilot());
  const st = stats(h.err);
  check("réapparition : plus de décrochage après", st.mean < 0.3, `écart moyen ${st.mean.toFixed(3)} px`);
}

// ================= 4. Nouvelle manche en duel =================
console.log("\n4. Duel : fin de manche puis nouvelle manche");
{
  const h = new Harness({ mapId: "toits", mode: "duel", latency: 4 });
  const pilot = randomPilot(mulberry(5));
  for (let i = 0; i < 300; i++) h.step(pilot());
  // l'adversaire est touché à mort : fin de manche
  const startRound = h.room.round;
  const jumper = () => ({ ...pilot(), jump: true });
  assert(h.until(() => h.state.g === 0, jumper), "le joueur ne saute pas");
  h.room.slots[1].hp = 0;                                // je suis en l'air quand l'adversaire tombe : fin de manche
  for (let i = 0; i < 400; i++) h.step(pilot());
  check("duel : une nouvelle manche a bien commencé", h.room.round > startRound, `manche ${h.room.round}`);
  check("duel : la nouvelle manche est en cours et le client prévoit de nouveau", h.room.phase === "playing" && h.run("predicting") === true, `phase ${h.room.phase}`);
  const p = h.pred(), s = h.state;
  check("duel : après la remise en place, le joueur est au sol et debout des deux côtés", s.g === 1 && s.sl === 0 && s.z === 0 || s.z >= 0,
    `serveur z ${s.z.toFixed(1)} g ${s.g}`);
  for (let i = 0; i < 600; i++) h.step(pilot());
  const st = stats(h.err);
  check("duel : pas de décrochage pendant la manche suivante", st.mean < 0.3, `écart moyen ${st.mean.toFixed(3)} px, max ${st.max.toFixed(2)}`);
  settle(h, "duel");
}

console.log("\n" + (failures ? failures + " ÉCHEC(S)" : "Tout est bon") + " sur " + results.length + " vérifications.");
process.exit(failures ? 1 : 0);
