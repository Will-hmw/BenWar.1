// Test d'intégration du serveur : vrai server/index.js, vraie base SQLite temporaire, vrais WebSocket.
// Scénario : deux joueurs, une salle sur Toits, lancement, saut + tir vers le haut.
// Si `express` n'est pas installé (machine sans réseau), un faux minimal le remplace : les routes HTTP
// ne sont alors PAS testées, mais le WebSocket, l'authentification par cookie et le jeu le sont.
delete process.env.DATABASE_URL;
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto"), Module = require("module");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "benwar-int-"));
process.env.DATA_DIR = dir;
process.env.PORT = String(20000 + Math.floor(Math.random() * 20000));

let fakeExpress = false;
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  try { return realResolve.call(this, req, ...rest); } catch (e) {
    if (req === "ws" && fs.existsSync("/opt/npm-tools/node_modules/ws")) return realResolve.call(this, "/opt/npm-tools/node_modules/ws", ...rest);
    throw e;
  }
};
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === "express" && !fakeExpress) { try { realResolve.call(Module, "express", rest[0]); } catch { fakeExpress = true; } }
  if (req === "express" && fakeExpress) {
    const mk = () => { const f = (q, s) => { s.statusCode = 404; s.end(); }; for (const m of ["set", "use", "get", "post", "disable"]) f[m] = () => f; return f; };
    const ex = mk; ex.json = () => (q, s, n) => n && n(); ex.static = () => (q, s, n) => n && n(); ex.Router = mk;
    return ex;
  }
  return realLoad.call(this, req, ...rest);
};

const WebSocket = require("ws");
const db = require("../server/db");
require("../server/index.js");

let fails = 0, total = 0;
const ok = (c, label, info = "") => { total++; if (!c) fails++; console.log(`  ${c ? "ok  " : "ECHEC"} ${label}${info ? "  (" + info + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");

function client(token) {
  const ws = new WebSocket(`ws://127.0.0.1:${process.env.PORT}/`, { headers: token ? { Cookie: "sid=" + token } : {} });
  const c = { ws, msgs: [], closed: null, states: [] };
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); c.msgs.push(m); if (m.t === "astate") c.states.push(m); });
  ws.on("close", (code) => (c.closed = code));
  c.opened = new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); ws.on("unexpected-response", (q, r) => rej(Object.assign(new Error("HTTP " + r.statusCode), { status: r.statusCode }))); });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.wait = async (pred, ms = 15000) => { const t0 = Date.now(); for (;;) { const m = c.msgs.find(pred); if (m) return m; if (Date.now() - t0 > ms) return null; await sleep(20); } };
  return c;
}

(async () => {
  await db.init();
  await sleep(300); // laisse le serveur ouvrir son port
  const ua = await db.createUser("Alice", "x"), ub = await db.createUser("Bob", "x");
  await db.createSession(sha("tokA"), ua.id, Date.now() + 3600e3);
  await db.createSession(sha("tokB"), ub.id, Date.now() + 3600e3);

  // 1. Sans session : refusé
  let status = 0;
  try { await client(null).opened; } catch (e) { status = e.status; }
  ok(status === 401, "connexion WebSocket sans session refusée", "HTTP " + status);

  // 2. Deux joueurs connectés
  const A = client("tokA"), B = client("tokB");
  await Promise.all([A.opened, B.opened]);
  ok(true, "deux joueurs connectés avec leur cookie de session");

  // 3. Salle sur Toits
  A.send({ t: "room_create", mode: "ffa", map: "toits" });
  const arenaMsg = await A.wait((m) => m.t === "arena");
  ok(!!arenaMsg, "la salle est créée", arenaMsg && "salle n°" + arenaMsg.id);
  ok(arenaMsg && arenaMsg.map === "toits", "la carte de la salle est Toits", arenaMsg && arenaMsg.map);
  const roomId = arenaMsg && arenaMsg.id;
  B.send({ t: "room_join", id: roomId });
  await B.wait((m) => m.t === "arena" && m.players.length === 2);
  ok(true, "le 2e joueur rejoint");
  A.send({ t: "room_start" });
  const playing = await A.wait((m) => m.t === "astate" && m.ph === "playing", 20000);
  ok(!!playing, "la partie passe en phase « playing »");
  ok(playing && playing.players.every((p) => "z" in p && "vz" in p && "g" in p && "sl" in p), "les états contiennent la hauteur (z, vz, g, sl)");

  // 4. Saut + tir vers le haut
  const meId = A.msgs.find((m) => m.t === "astate").players.find((p) => p.n === "Alice").id;
  let seq = 0;
  const t0 = Date.now();
  const timer = setInterval(() => {
    const el = Date.now() - t0;
    A.send({ t: "input", s: ++seq, mx: 0, my: 0, j: el > 200 && el < 400, c: false, a: 0, e: 0.4, f: 1 });
    B.send({ t: "input", s: seq, mx: 0, my: 0, j: false, c: false, a: 1, e: 0, f: 0 });
  }, 16);
  await sleep(2500);
  clearInterval(timer);
  const mine = A.states.filter((s) => s.ph === "playing").map((s) => s.players.find((p) => p.id === meId));
  const maxZ = Math.max(...mine.map((p) => p.z));
  ok(maxZ > 20, "le joueur a sauté (hauteur maximale)", "z max " + maxZ);
  ok(mine[mine.length - 1].z === 0 && mine[mine.length - 1].g === 1, "il est retombé au sol", "z final " + mine[mine.length - 1].z);
  const tracks = new Map();
  for (const s of A.states) for (const b of s.bullets) { if (!tracks.has(b[0])) tracks.set(b[0], []); tracks.get(b[0]).push(b[5]); }
  const rising = [...tracks.values()].filter((zs) => zs.length >= 3 && zs[zs.length - 1] > zs[0] + 5);
  ok(tracks.size > 0, "des balles ont été tirées", tracks.size + " balles");
  ok(rising.length > 0, "les balles montent (z croissant dans les états)", rising.length ? `z ${rising[0][0]} -> ${rising[0][rising[0].length - 1]}` : "aucune");

  // 5. Message trop gros : connexion coupée
  B.ws.send(JSON.stringify({ t: "ping", c: 1, pad: "x".repeat(1100) }));
  await sleep(300);
  ok(B.closed === 1009, "message de plus de 1024 octets : connexion coupée (code 1009)", "code " + B.closed);

  console.log(fakeExpress ? "  (note : faux express utilisé, routes HTTP non testées)" : "  (vrai express utilisé)");
  console.log(fails ? `\n${fails} échec(s) sur ${total}` : `\nTout est bon sur ${total} vérifications.`);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERREUR", e); process.exit(1); });
