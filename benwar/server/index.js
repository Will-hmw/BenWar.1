const path = require("path");
const http = require("http");
const express = require("express");
const { WebSocketServer } = require("ws");
const { performance } = require("perf_hooks");
const { clientMap, mapChoices, DUEL_MAP, MAP_LIST } = require("./map");
const { TICK_RATE } = require("./room");
const { Lobby } = require("./lobby");
const db = require("./db");
const { router: authRouter, userFromRequest } = require("./auth");

const PORT = process.env.PORT || 3000;

// ---------- Serveur web ----------
const app = express();
app.disable("x-powered-by");
// Derrière le proxy de l'hébergeur, req.secure et req.ip dépendent du nombre de proxys à croire.
// 1 convient à la plupart des cas ; si l'hébergeur en met plusieurs (Render), règle TRUST_PROXY (voir le README).
const trustProxy = process.env.TRUST_PROXY === undefined ? 1 : Number(process.env.TRUST_PROXY);
app.set("trust proxy", Number.isInteger(trustProxy) && trustProxy >= 0 ? trustProxy : 1);
app.use(express.json({ limit: "2kb" }));
app.use(express.static(path.join(__dirname, "..", "public")));
app.use("/api", authRouter);

// La liste des cartes pour les duels (le salon l'utilise pour le choix de la carte)
app.get("/maps.json", (req, res) => res.json(mapChoices(true)));

// Une carte à la demande : /map.json?id=nuketown (sans id : la carte des duels)
app.get("/map.json", (req, res) => {
  const id = req.query.id ? String(req.query.id) : DUEL_MAP;
  const map = clientMap(id);
  if (!map) return res.status(404).json({ error: "carte inconnue" });
  res.set("Cache-Control", "no-cache");
  res.json(map);
});
// /health ne touche volontairement PAS la base : l'hébergeur l'interroge sans cesse, et cela
// empêcherait la base Neon de se mettre en veille.
app.get("/health", (req, res) => res.send("ok"));

// Outil de diagnostic, actif seulement si DEBUG_IP=1 : montre l'adresse IP que le serveur croit voir
if (process.env.DEBUG_IP) {
  app.get("/ip", (req, res) => res.json({ ip: req.ip, forwardedFor: req.headers["x-forwarded-for"] || null }));
}

const server = http.createServer(app);

// ---------- WebSocket : réservé aux joueurs connectés ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const lobby = new Lobby();

// Empêche un autre site d'ouvrir une connexion au nom du joueur
function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

server.on("upgrade", async (req, socket, head) => {
  // Une erreur de socket pendant qu'on interroge la base ne doit pas faire planter le serveur
  socket.on("error", () => {});

  let user = null;
  try {
    // La vérification de session est asynchrone (lecture en base)
    user = originOk(req) ? await userFromRequest(req) : null;
  } catch (err) {
    console.error("Vérification de session impossible :", err.message);
  }

  if (!user || socket.destroyed) {
    if (!socket.destroyed) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
    }
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.user = user;
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.msgCount = 0;
  lobby.addClient(ws);

  ws.on("pong", () => (ws.isAlive = true));

  ws.on("message", (data) => {
    ws.msgCount++;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    switch (msg.t) {
      case "input":
        if (ws.room) ws.room.setInput(ws.slot, msg);
        else if (ws.arena) ws.arena.setInput(ws.pid, msg);
        break;
      case "avatar":
        // Le look du personnage : un numéro de 0 à 3 (voir public/character.js)
        if (Number.isInteger(msg.v) && msg.v >= 0 && msg.v < 4) ws.avatar = msg.v;
        break;
      case "ping":
        // Le client mesure son ping : on lui renvoie tout de suite le nombre qu'il a envoyé
        if (Number.isFinite(msg.c) && ws.readyState === 1) ws.send(JSON.stringify({ t: "pong", c: msg.c }));
        break;
      case "challenge":
        lobby.challenge(ws, Number(msg.to), String(msg.map || ""));
        break;
      case "respond":
        lobby.respond(ws, Number(msg.id), !!msg.accept);
        break;
      case "cancel":
        lobby.cancel(ws, Number(msg.id));
        break;
      case "cancel_match":
        lobby.cancelMatch(ws);
        break;
      case "leave":
        lobby.leaveMatch(ws);
        break;
      case "room_create":
        lobby.createArena(ws, msg.mode === "team" ? "team" : "ffa", MAP_LIST.includes(msg.map) ? msg.map : undefined);
        break;
      case "room_join":
        lobby.joinArena(ws, Number(msg.id));
        break;
      case "room_leave":
        lobby.leaveArena(ws);
        break;
      case "room_map":
        lobby.setArenaMap(ws, msg.map);
        break;
      case "room_team":
        lobby.setArenaTeam(ws, Number(msg.team));
        break;
      case "room_start":
        lobby.startArena(ws);
        break;
      case "invite":
        lobby.invite(ws, Number(msg.to));
        break;
      case "invite_respond":
        lobby.respondInvite(ws, Number(msg.id), !!msg.accept);
        break;
    }
  });

  ws.on("close", () => lobby.dropClient(ws));
  ws.on("error", () => lobby.dropClient(ws));
});

// Anti-spam : plus de 240 messages par seconde = on coupe
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.msgCount > 240) return ws.terminate();
    ws.msgCount = 0;
  });
}, 1000);

// Coupe les connexions mortes (téléphone qui s'endort, réseau coupé...)
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

// ---------- Boucle de jeu à pas fixe : exactement 60 ticks par seconde ----------
const STEP = 1000 / TICK_RATE;
const TICKS_PER_SEND = 2; // le jeu tourne à 60 ticks/s, mais on n'envoie l'état que 30 fois par seconde (moitié moins de trafic)
let last = performance.now();
let acc = 0;
let sinceSend = 0;

setInterval(() => {
  const now = performance.now();
  acc = Math.min(acc + (now - last), 250);
  last = now;

  while (acc >= STEP) {
    acc -= STEP;
    lobby.tick();
    sinceSend++;
  }
  if (sinceSend >= TICKS_PER_SEND) {
    sinceSend = 0;
    lobby.sendStates();
  }
}, 8);

// On prépare la base AVANT d'ouvrir le serveur, pour ne jamais recevoir une requête sans tables
db.init()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`BenWar tourne sur http://localhost:${PORT} (base : ${db.usePostgres ? "PostgreSQL" : "SQLite local"})`);
    });
  })
  .catch((err) => {
    console.error("Démarrage impossible : la base de données ne répond pas.", err);
    process.exit(1);
  });

// Dernier filet : une promesse oubliée quelque part ne doit pas tuer les parties en cours
process.on("unhandledRejection", (err) => console.error("Promesse non gérée :", err));
