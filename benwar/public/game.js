// Ce fichier s'occupe du MATCH : le rendu 3D, l'interface de jeu, et l'envoi des commandes.
// La connexion au serveur, les comptes et le salon sont dans app.js.

const canvas = document.getElementById("game");
const $ = (id) => document.getElementById(id);

// ---------- Rendu ----------
// Sur téléphone on allège le rendu (moins de pixels, pas d'antialiasing, ombres plus petites) pour garder la fluidité
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141a14);

const camera = new THREE.PerspectiveCamera(60, 1, 1, 4000);

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// Lumières
const ambient = new THREE.AmbientLight(0xffffff, 0.55);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(1200, 1400, 400);
sun.target.position.set(WORLD / 2, 0, WORLD / 2);
scene.add(sun.target);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
sun.shadow.bias = -0.0005;
const sc = sun.shadow.camera;
sc.left = -1100; sc.right = 1100; sc.top = 1100; sc.bottom = -1100;
sc.near = 100; sc.far = 3500;
scene.add(sun);

// ---------- Cartes ----------
// Chaque carte (sol, obstacles, lumières, ambiance) est demandée au serveur : /map.json?id=...
// Une carte déjà reçue est gardée en mémoire : on peut en changer instantanément.
let obstacles = []; // obstacles de la carte courante (aussi utilisés pour prévoir mes déplacements, voir physics.js)
const mapGroup = new THREE.Group(); // tout le décor de la carte courante
scene.add(mapGroup);
const mapCache = new Map();         // id -> carte reçue
let currentMapId = "";
let mapTicket = 0;                  // pour ignorer une réponse arrivée trop tard

// Ambiance : ciel, brouillard, lumière ambiante et soleil
function applyTheme(t) {
  scene.background = new THREE.Color(t.sky);
  scene.fog = t.fog ? new THREE.Fog(t.fog, 900, 2600) : null;
  ambient.color.set(t.ambient[0]);
  ambient.intensity = t.ambient[1];
  sun.color.set(t.sun[0]);
  sun.intensity = t.sun[1];
  sun.position.set(t.sun[2][0], t.sun[2][1], t.sun[2][2]);
}

function showMap(map) {
  currentMapId = map.id;
  for (const child of [...mapGroup.children]) {
    mapGroup.remove(child);
    child.traverse((n) => { if (n.geometry) n.geometry.dispose(); });
  }
  obstacles = map.obstacles;
  applyTheme(map.theme);
  buildMapScene(mapGroup, map);
}

// Les données d'une carte (depuis la mémoire, sinon demandées au serveur)
function getMapData(id) {
  if (mapCache.has(id)) return Promise.resolve(mapCache.get(id));
  return fetch("/map.json?id=" + encodeURIComponent(id))
    .then((r) => { if (!r.ok) throw new Error("carte introuvable"); return r.json(); })
    .then((map) => { mapCache.set(id, map); return map; });
}

function loadMap(id) {
  if (!id || id === currentMapId) return;
  const ticket = ++mapTicket;
  getMapData(id)
    .then((map) => { if (ticket === mapTicket) showMap(map); })
    .catch(() => {});
}
loadMap("maison"); // carte des duels, et décor du salon au démarrage

// ---------- Interface du match ----------
const gameUi = {
  hud: $("hud"),
  help: $("help"),
  banner: $("banner"),
  bannerTitle: $("bannerTitle"),
  bannerSub: $("bannerSub"),
  bannerBtn: $("bannerBtn"),
  bannerCancel: $("bannerCancel"),
  btnQuit: $("btnQuit"),
  ping: $("ping"),
  nameMe: $("nameMe"), hpMe: $("hpMe"), hpTextMe: $("hpTextMe"), winsMe: $("winsMe"),
  nameOpp: $("nameOpp"), hpOpp: $("hpOpp"), hpTextOpp: $("hpTextOpp"), winsOpp: $("winsOpp"),
  // Salles à plusieurs joueurs
  bannerTable: $("bannerTable"),
  aScores: $("aScores"), aTimer: $("aTimer"), aBoard: $("aBoard"), aFeed: $("aFeed"), aRespawn: $("aRespawn"),
  tags: $("tags"),
};

const TEAM_COLORS = ["#e0553d", "#3f8cff"]; // rouge (place 0), bleu (place 1)

function showBanner(kind, title, sub = "", withButton = false, withCancel = false) {
  gameUi.bannerTable.hidden = true;
  gameUi.banner.hidden = false;
  gameUi.banner.dataset.kind = kind;
  gameUi.bannerTitle.textContent = title;
  gameUi.bannerSub.textContent = sub;
  gameUi.bannerBtn.hidden = !withButton;
  gameUi.bannerCancel.hidden = !withCancel;
}

function hideBanner() {
  gameUi.banner.hidden = true;
}

function setBar(fillEl, textEl, hp) {
  fillEl.style.width = hp + "%";
  fillEl.className = "fill " + (hp > 50 ? "ok" : hp > 25 ? "mid" : "low");
  textEl.textContent = hp;
}

function updateHud(me, opp, goal) {
  gameUi.nameMe.textContent = me.n;
  setBar(gameUi.hpMe, gameUi.hpTextMe, me.hp);
  gameUi.winsMe.textContent = `Manches : ${me.w} / ${goal}`;

  gameUi.nameOpp.textContent = opp.n;
  setBar(gameUi.hpOpp, gameUi.hpTextOpp, opp.hp);
  gameUi.winsOpp.textContent = `Manches : ${opp.w} / ${goal}`;
}

// ---------- État du match ----------
let inMatch = false;
let gameMode = "duel";  // "duel" (1 contre 1) ou "arena" (salle à plusieurs joueurs)
let myId = -1;          // duel : ma place (0 ou 1) ; salle : mon numéro dans la salle
let arenaTeamMode = false;
let myTeam = 0;
let lastPhase = "";
let lastCount = -1; // dernier chiffre du décompte (pour les « tic » sonores)
let frameCount = 0;

const avatars = new Map();      // id du joueur -> { char, mesh, x, y, angle, hp, vf, vs, ci, prot }
const bulletMeshes = new Map(); // id de balle -> mesh

let localAngle = 0; // ma direction de visée (envoyée au serveur)
const focus = new THREE.Vector3(WORLD / 2, 0, WORLD / 2);
let lobbyAngle = 0;

// --- Réseau : l'état du serveur arrive 30 fois par seconde ---
// On garde les derniers états reçus pour afficher l'adversaire et ses balles avec un léger retard
// (INTERP_DELAY) : on se place toujours ENTRE deux états connus, donc le mouvement est fluide.
const INTERP_DELAY = 100; // millisecondes
let snapshots = [];       // { t: heure d'arrivée, players, bullets }

// --- Prédiction : mon personnage bouge tout de suite, sans attendre le serveur ---
const STEP_MS = 1000 / 60;    // un pas de déplacement = un tick du serveur
const pred = { x: 0, y: 0 };      // ma position prévue
const prevPred = { x: 0, y: 0 };  // celle du pas précédent (pour lisser l'affichage entre deux pas)
let history = [];             // commandes envoyées que le serveur n'a pas encore confirmées
let seq = 0;                  // numéro de ma dernière commande
let predicting = false;       // vrai pendant la manche (le serveur ne me laisse bouger que là)
let stepAcc = 0;              // temps écoulé depuis le dernier pas

// --- Ping ---
let pingTimer = null;
let pingMs = 0;

// Appelé par app.js quand le serveur lance un duel
// ---------- Sons (voir audio.js) ----------
// Volume selon la distance entre moi et un point de la maison : fort tout près, faible au loin
function volumeAt(x, y) {
  const me = avatars.get(myId);
  if (!me) return 1;
  const d = Math.hypot(x - me.x, y - me.y);
  return Math.max(0.15, 1 - d / (WORLD * 0.7));
}

// Décompte (3, 2, 1) et départ de la manche : appelé à chaque état reçu, duel ou salle
function countdownSounds(prevPhase, phase, count) {
  if ((phase === "starting" || phase === "countdown") && count !== lastCount) {
    if (count >= 1) Sound.play("tick"); // un bip à chaque chiffre du décompte
  }
  lastCount = phase === "starting" || phase === "countdown" ? count : -1;
  if (phase === "playing" && prevPhase !== "playing") Sound.play("go");
}

function beginMatch(slot, mapId) {
  loadMap(mapId || "maison"); // la carte du duel, choisie par celui qui défie
  gameMode = "duel";
  myId = slot;
  inMatch = true;
  lastPhase = "";
  lastCount = -1;
  snapshots = [];
  history = [];
  seq = 0;
  predicting = false;
  stepAcc = 0;
  document.body.classList.add("playing");
  Sound.music("musicBattle");
  startPing();

  gameUi.hud.hidden = false;
  gameUi.help.hidden = isTouch;
  gameUi.hud.style.setProperty("--me-color", TEAM_COLORS[slot]);
  gameUi.hud.style.setProperty("--opp-color", TEAM_COLORS[1 - slot]);
  gameUi.btnQuit.textContent = "Annuler";
  gameUi.bannerBtn.textContent = "Retour au salon";
  hideBanner();
}

// Appelé par app.js quand une partie en salle démarre (info = message "arena" du serveur)
function beginArena(info) {
  loadMap(info.map); // la carte choisie par le chef de la salle
  gameMode = "arena";
  myId = info.me;
  arenaTeamMode = info.mode === "team";
  myTeam = 0;
  inMatch = true;
  lastPhase = "";
  lastCount = -1;
  snapshots = [];
  history = [];
  seq = 0;
  predicting = false;
  stepAcc = 0;
  document.body.classList.add("playing", "arena");
  Sound.music("musicBattle");
  startPing();

  gameUi.hud.hidden = false;
  gameUi.help.hidden = isTouch;
  gameUi.hud.style.setProperty("--me-color", "#3f8cff");
  gameUi.aFeed.replaceChildren();
  gameUi.aRespawn.hidden = true;
  gameUi.btnQuit.textContent = "Quitter";
  gameUi.bannerBtn.textContent = "Quitter la salle";
  hideBanner();
}

// Appelé par app.js quand le match est terminé : on nettoie tout
function endMatchView() {
  inMatch = false;
  myId = -1;
  gameMode = "duel";
  snapshots = [];
  history = [];
  predicting = false;
  stopPing();
  Sound.music("musicMenu");
  document.body.classList.remove("playing", "arena");

  for (const a of avatars.values()) scene.remove(a.mesh);
  avatars.clear();
  for (const mesh of bulletMeshes.values()) scene.remove(mesh);
  bulletMeshes.clear();
  gameUi.tags.replaceChildren();
  tagEls.clear();
  gameUi.aFeed.replaceChildren();
  gameUi.aRespawn.hidden = true;

  gameUi.hud.hidden = true;
  gameUi.help.hidden = true;
  hideBanner();
}

// Couleur d'un joueur : 0 = rouge, 1 = bleu.
// Duel : selon la place. Salle par équipes : selon l'équipe. Mêlée générale : moi en bleu, les autres en rouge.
function colorIndexOf(p) {
  if (gameMode === "duel") return p.id;
  if (arenaTeamMode) return p.tm;
  return p.id === myId ? 1 : 0;
}

function createAvatar(p) {
  const ci = colorIndexOf(p);
  const char = new Character(Number.isInteger(p.av) ? p.av : p.id);
  const mesh = char.toMesh(ci === 0 ? PALETTES.red : PALETTES.blue);
  scene.add(mesh);
  const avatar = { char, mesh, x: p.x, y: p.y, angle: p.a, hp: p.hp, vf: 0, vs: 0, ci, prot: false, name: p.n, team: p.tm };
  avatars.set(p.id, avatar);
  if (p.id === myId) {
    focus.x = p.x;
    focus.z = p.y;
    localAngle = p.a;
  }
  return avatar;
}

// Affiche les balles de la liste [[id, x, y, propriétaire], ...] (appelé à chaque image)
function bulletColorIndex(owner, ownerTeam) {
  if (gameMode === "duel") return owner;
  if (arenaTeamMode) return ownerTeam;
  return owner === myId ? 1 : 0;
}

function syncBullets(list) {
  const seen = new Set();
  for (const [id, x, y, owner, ownerTeam] of list) {
    seen.add(id);
    let mesh = bulletMeshes.get(id);
    if (!mesh) {
      mesh = new THREE.Mesh(bulletGeometry, bulletMaterialFor(BULLET_COLORS[bulletColorIndex(owner, ownerTeam)]));
      scene.add(mesh);
      bulletMeshes.set(id, mesh);
      const shooter = avatars.get(owner);
      if (shooter) shooter.char.kick(); // nouvelle balle : le tireur recule et le canon flashe
      Sound.play("shoot", owner === myId ? 1 : volumeAt(x, y));
    }
    mesh.position.set(x, MUZZLE_HEIGHT, y);
  }
  for (const [id, mesh] of bulletMeshes) {
    if (!seen.has(id)) {
      scene.remove(mesh);
      bulletMeshes.delete(id);
    }
  }
}

// Range un état reçu du serveur (commun au duel et aux salles) : liste d'états pour l'interpolation,
// création / suppression des personnages, prédiction. `me` = mes données dans cet état.
function ingestState(s, phase) {
  const map = new Map(s.players.map((p) => [p.id, p]));
  snapshots.push({ t: performance.now(), players: s.players, map, bullets: s.bullets });
  if (snapshots.length > 30) snapshots.shift();

  for (const p of s.players) {
    const a = avatars.get(p.id) || createAvatar(p);
    if (p.hp < a.hp) {
      a.char.hitFlash = 8; // touché : flash rouge
      if (p.hp <= 0) Sound.play("death", p.id === myId ? 1 : volumeAt(a.x, a.y));
      else if (p.id === myId) Sound.play("hurt");
      else Sound.play("hit", volumeAt(a.x, a.y));
    } else if (gameMode === "arena" && p.id === myId && a.hp <= 0 && p.hp > 0) {
      Sound.play("respawn"); // je réapparais
    }
    a.hp = p.hp;
    a.prot = !!p.pr;
    a.name = p.n;
    a.team = p.tm;
  }
  for (const [id, a] of avatars) { // un joueur a quitté : son personnage disparaît
    if (!map.has(id)) {
      scene.remove(a.mesh);
      avatars.delete(id);
    }
  }

  const me = map.get(myId);
  updatePrediction(phase, me);
  return { map, me };
}

// Un état de DUEL arrive du serveur (30 fois par seconde)
function onGameState(s) {
  if (!inMatch || gameMode !== "duel") return;
  s.players.forEach((p, i) => { p.id = i; }); // dans un duel, le numéro du joueur est sa place

  const prevPhase = lastPhase;
  const { me } = ingestState(s, s.phase);
  const opp = s.players[1 - myId];
  updateHud(me, opp, s.goal);
  lastPhase = s.phase;
  countdownSounds(prevPhase, s.phase, s.count);
  if (s.phase !== prevPhase) {
    if (s.phase === "roundover" && s.winner !== -1) Sound.play(s.winner === myId ? "roundWin" : "roundLose");
    else if (s.phase === "finished") Sound.play(s.mw === myId ? "victory" : "defeat");
  }

  gameUi.btnQuit.textContent = s.phase === "starting" ? "Annuler" : "Quitter";

  if (s.phase === "starting") {
    showBanner(
      "count",
      String(s.count),
      `${me.n} contre ${opp.n} · le premier à ${s.goal} manches gagne`,
      false,
      true // bouton « Annuler la partie » : possible pendant ce décompte seulement
    );
  } else if (s.phase === "countdown") {
    showBanner("count", String(s.count), `Manche ${s.round} · le premier à ${s.goal} manches gagne`);
  } else if (s.phase === "roundover") {
    let title;
    if (s.winner === -1) title = "Manche nulle";
    else if (s.winner === myId) title = "Tu gagnes la manche !";
    else title = `${opp.n} gagne la manche`;
    showBanner("over", title, `${me.w} – ${opp.w}`);
  } else if (s.phase === "finished") {
    const won = s.mw === myId;
    let sub;
    if (s.ff) sub = won ? `${opp.n} a abandonné` : "Tu as abandonné";
    else sub = `Score final : ${me.w} – ${opp.w}`;
    showBanner("final", won ? "Victoire !" : "Défaite", sub, true);
  } else {
    hideBanner();
  }
}

// ---------- Salles à plusieurs joueurs : interface de la partie ----------
const tagEls = new Map(); // id du joueur -> étiquette (nom + vie) au-dessus de lui
const tagVec = new THREE.Vector3();
let killedBy = "";        // qui m'a éliminé la dernière fois

function formatClock(seconds) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function div(className, text) {
  const el = document.createElement("div");
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function addFeed(killerId, victimId, map) {
  const nameOf = (id) => (map.get(id) ? map.get(id).n : "?");
  const row = div(killerId === myId || victimId === myId ? "mine" : "", `${nameOf(killerId)}  ▸  ${nameOf(victimId)}`);
  gameUi.aFeed.append(row);
  while (gameUi.aFeed.children.length > 5) gameUi.aFeed.firstChild.remove();
  setTimeout(() => row.remove(), 6000);
  if (victimId === myId) killedBy = nameOf(killerId);
}

function renderBoard(players) {
  const sorted = [...players].sort((a, b) => b.kl - a.kl || a.dt - b.dt);
  const top = sorted.slice(0, 5);
  const mineIdx = sorted.findIndex((p) => p.id === myId);
  const rows = top.map((p, i) => [p, i + 1]);
  if (mineIdx >= 5) rows.push([sorted[mineIdx], mineIdx + 1]);

  gameUi.aBoard.replaceChildren(
    ...rows.map(([p, rank]) => {
      const row = div("row" + (p.id === myId ? " me" : ""));
      const dot = document.createElement("i");
      dot.style.background = arenaTeamMode ? TEAM_COLORS[p.tm] : "transparent";
      row.append(dot, div("n", `${rank}. ${p.n}`), div("s", `${p.kl} – ${p.dt}`));
      return row;
    })
  );
}

function renderFinalTable(res) {
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (const h of ["#", "Joueur", "Élim.", "Morts"]) {
    const th = document.createElement("th");
    th.textContent = h;
    head.append(th);
  }
  table.append(head);
  for (const r of res.list) {
    const tr = document.createElement("tr");
    if (r.id === myId) tr.className = "me";
    const name = document.createElement("td");
    name.textContent = r.n;
    if (arenaTeamMode) name.style.borderLeft = `4px solid ${TEAM_COLORS[r.tm]}`;
    const rank = document.createElement("td"); rank.textContent = r.rank;
    const k = document.createElement("td"); k.textContent = r.kl;
    const d = document.createElement("td"); d.textContent = r.dt;
    tr.append(rank, name, k, d);
    table.append(tr);
  }
  gameUi.bannerTable.replaceChildren(table);
  gameUi.bannerTable.hidden = false;
}

// Un état de SALLE arrive du serveur (30 fois par seconde)
function onArenaState(s) {
  if (!inMatch || gameMode !== "arena") return;
  s.phase = s.ph;

  const prevPhase = lastPhase;
  const { map, me } = ingestState(s, s.ph);
  if (!me) return;
  myTeam = me.tm;
  lastPhase = s.ph;
  countdownSounds(prevPhase, s.ph, s.count);

  // Mes informations
  gameUi.nameMe.textContent = me.n;
  setBar(gameUi.hpMe, gameUi.hpTextMe, me.hp);
  gameUi.winsMe.textContent = `Éliminations : ${me.kl} · Morts : ${me.dt}`;
  gameUi.hud.style.setProperty("--me-color", arenaTeamMode ? TEAM_COLORS[me.tm] : "#3f8cff");

  // Chrono, scores, classement, éliminations
  gameUi.aTimer.textContent = s.ph === "playing" ? formatClock(s.count) : "";
  if (arenaTeamMode) {
    gameUi.aScores.replaceChildren(...[0, 1].map((t) => {
      const b = document.createElement("b");
      b.className = t === 0 ? "red" : "blue";
      b.textContent = s.ts[t];
      return b;
    }));
  } else {
    gameUi.aScores.replaceChildren();
  }
  renderBoard(s.players);
  for (const [killer, victim] of s.ev) addFeed(killer, victim, map);

  // Éliminé : attente avant de réapparaître
  if (s.ph === "playing" && me.hp <= 0) {
    const b = document.createElement("b");
    b.textContent = me.rs + " s";
    gameUi.aRespawn.replaceChildren(document.createTextNode(killedBy ? `Éliminé par ${killedBy}` : "Éliminé"), b);
    gameUi.aRespawn.hidden = false;
  } else {
    gameUi.aRespawn.hidden = true;
  }

  // Messages au centre de l'écran
  const modeLabel = arenaTeamMode ? "Par équipes" : "Mêlée générale";
  if (s.ph === "starting") {
    showBanner("count", String(s.count), `${modeLabel} · 5 minutes · le meilleur score gagne`);
  } else if (s.ph === "finished") {
    const res = s.res;
    let title;
    let sub;
    if (res.aborted) {
      title = "Partie interrompue";
      sub = "Il n’y a plus assez de joueurs.";
    } else if (arenaTeamMode) {
      title = res.winnerTeam === -1 ? "Égalité" : res.winnerTeam === me.tm ? "Victoire !" : "Défaite";
      sub = `Rouge ${res.scores[0]} – ${res.scores[1]} Bleu`;
    } else {
      const mine = res.list.find((r) => r.id === myId);
      const winners = res.list.filter((r) => r.won).length;
      if (mine && mine.won) title = winners > 1 ? "Victoire (ex æquo)" : "Victoire !";
      else title = "Défaite";
      sub = mine ? `Tu finis ${mine.rank}${mine.rank === 1 ? "er" : "e"} sur ${res.list.length}` : "";
    }
    if (prevPhase !== "finished" && !res.aborted && title !== "Égalité") Sound.play(title.startsWith("Victoire") ? "victory" : "defeat");
    showBanner("final", title, `${sub} · retour à la salle dans ${s.count} s`, true);
    renderFinalTable(res);
  } else {
    hideBanner();
  }
}

// Noms et barres de vie au-dessus des autres joueurs (salles à plusieurs)
function updateTags() {
  if (!(inMatch && gameMode === "arena")) return;
  for (const [id, a] of avatars) {
    let el = tagEls.get(id);
    if (!el) {
      el = div("tg");
      const nm = div("nm", a.name);
      const hp = div("hp");
      hp.append(document.createElement("i"));
      el.append(nm, hp);
      gameUi.tags.append(el);
      tagEls.set(id, el);
    }
    const friend = id === myId || (arenaTeamMode && a.team === myTeam);
    el.className = "tg " + (friend ? "friend" : "enemy");

    tagVec.set(a.x, 80, a.y).project(camera);
    const hide = id === myId || a.hp <= 0 || tagVec.z > 1;
    el.style.display = hide ? "none" : "";
    if (hide) continue;
    const x = (tagVec.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-tagVec.y * 0.5 + 0.5) * window.innerHeight;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    if (el._hp !== a.hp) {
      el._hp = a.hp;
      el.querySelector("i").style.width = a.hp + "%";
    }
  }
  for (const [id, el] of tagEls) { // joueur parti : on retire son étiquette
    if (!avatars.has(id)) {
      el.remove();
      tagEls.delete(id);
    }
  }
}

// Les autres joueurs en vie : mon personnage ne peut pas passer à travers eux (mêmes règles que le serveur)
function colliders() {
  const out = [];
  for (const [id, a] of avatars) if (id !== myId && a.hp > 0) out.push(a);
  return out;
}

// Le serveur confirme où je suis. Je rejoue les commandes qu'il n'a pas encore vues,
// et je corrige ma position prévue si elle s'est écartée (collision avec l'adversaire, paquet perdu...).
function updatePrediction(phase, sp) {
  if (phase !== "playing" || !sp || sp.hp <= 0) { // pas de déplacement : hors manche, ou éliminé en attendant de réapparaître
    predicting = false;
    return;
  }

  if (!predicting) { // début de manche : je repars de la position du serveur
    predicting = true;
    history = [];
    pred.x = prevPred.x = sp.x;
    pred.y = prevPred.y = sp.y;
    stepAcc = 0;
    return;
  }

  const r = Physics.reconcile(sp, sp.k, history, obstacles, colliders());
  history = r.pending;
  const err = Math.hypot(r.pos.x - pred.x, r.pos.y - pred.y);
  if (err > 80) { // gros écart : on se recale d'un coup
    pred.x = prevPred.x = r.pos.x;
    pred.y = prevPred.y = r.pos.y;
  } else if (err > 0.3) { // petit écart : on corrige en douceur
    const dx = (r.pos.x - pred.x) * 0.4;
    const dy = (r.pos.y - pred.y) * 0.4;
    pred.x += dx; pred.y += dy;
    prevPred.x += dx; prevPred.y += dy;
  }
}

// Un pas de 1/60 s : j'applique ma commande tout de suite chez moi et je l'envoie au serveur
function fixedTick(c) {
  const mx = Math.round(clamp1(c.mx) * 100) / 100;
  const my = Math.round(clamp1(c.my) * 100) / 100;
  seq++;
  history.push({ s: seq, mx, my });
  if (history.length > 180) history.shift();

  prevPred.x = pred.x;
  prevPred.y = pred.y;
  Physics.movePlayer(pred, mx, my, obstacles, colliders());

  netSend({
    t: "input",
    s: seq,
    mx, my,
    a: Math.round(localAngle * 1000) / 1000,
    f: c.fire ? 1 : 0,
  });
}

// Trouve les deux états entre lesquels se trouve l'instant t, et où on en est entre les deux (k de 0 à 1)
function sampleSnapshots(t) {
  const n = snapshots.length;
  if (n === 0) return null;
  if (n === 1 || t <= snapshots[0].t) return { a: snapshots[0], b: snapshots[0], k: 0 };
  for (let i = n - 1; i >= 1; i--) {
    const a = snapshots[i - 1];
    const b = snapshots[i];
    if (t >= b.t) return { a: b, b, k: 0 }; // plus rien de récent : on reste sur le dernier état
    if (t >= a.t) return { a, b, k: (t - a.t) / (b.t - a.t) };
  }
  return { a: snapshots[0], b: snapshots[0], k: 0 };
}

// Les balles à afficher cette image.
//  - Balles de l'adversaire : interpolées, comme son personnage (même léger retard, donc cohérent).
//  - Mes balles : tout de suite au dernier état connu, un peu prolongées, pour qu'elles partent sans délai.
function bulletsToDraw(view, now) {
  const out = [];
  const lerp = (u, v, k) => u + (v - u) * k;

  const before = new Map(view.a.bullets.map((b) => [b[0], b]));
  const after = new Map(view.b.bullets.map((b) => [b[0], b]));
  for (const [id, b] of after) {
    if (b[3] === myId) continue;
    const o = before.get(id);
    out.push(o && view.a !== view.b ? [id, lerp(o[1], b[1], view.k), lerp(o[2], b[2], view.k), b[3], b[4]] : b);
  }
  for (const [id, o] of before) { // balle disparue entre les deux états : elle reste où elle était
    if (o[3] !== myId && !after.has(id)) out.push(o);
  }

  const n = snapshots.length;
  const latest = snapshots[n - 1];
  const prev = n > 1 ? snapshots[n - 2] : null;
  const ahead = Math.min(50, now - latest.t); // on ne prolonge jamais de plus de 50 ms
  const prevBullets = prev ? new Map(prev.bullets.map((b) => [b[0], b])) : new Map();
  for (const b of latest.bullets) {
    if (b[3] !== myId) continue;
    const o = prevBullets.get(b[0]);
    let x = b[1];
    let y = b[2];
    if (o && ahead > 0) {
      const dx = b[1] - o[1];
      const dy = b[2] - o[2];
      const len = Math.hypot(dx, dy);
      if (len > 0) { // vitesse d'une balle : 10 px par tick = 0,6 px par ms
        x += (dx / len) * 0.6 * ahead;
        y += (dy / len) * 0.6 * ahead;
      }
    }
    out.push([b[0], x, y, b[3], b[4]]);
  }
  return out;
}

// ---------- Ping ----------
function startPing() {
  stopPing();
  const send = () => netSend({ t: "ping", c: Math.round(performance.now()) });
  send();
  pingTimer = setInterval(send, 2000);
  pingMs = 0;
  gameUi.ping.textContent = "Ping …";
  gameUi.ping.className = "";
}

function stopPing() {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
}

// Appelé par app.js quand le serveur répond
function onPong(msg) {
  if (!inMatch) return;
  const rtt = Math.max(0, Math.round(performance.now() - msg.c));
  pingMs = pingMs ? Math.round(pingMs * 0.6 + rtt * 0.4) : rtt;
  gameUi.ping.textContent = `Ping ${pingMs} ms`;
  gameUi.ping.className = pingMs < 90 ? "ok" : pingMs < 180 ? "mid" : "low";
}

// Bouton Annuler (pendant le décompte de départ) : personne ne perd, on retourne au salon
function cancelClicked() {
  netSend({ t: "cancel_match" });
}

// Bouton Quitter / Retour au salon
function leaveClicked() {
  if (gameMode === "arena") return netSend({ t: "room_leave" }); // quitter une salle ne coûte rien
  if (lastPhase === "starting") return cancelClicked();
  const finished = lastPhase === "finished";
  if (!finished && !confirm("Quitter le match ? Tu perdras la partie par abandon.")) return;
  netSend({ t: "leave" });
}
$("btnQuit").addEventListener("click", leaveClicked);
gameUi.bannerBtn.addEventListener("click", leaveClicked);
gameUi.bannerCancel.addEventListener("click", cancelClicked);

// ---------- Visée, caméra, envoi des commandes ----------
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const raycaster = new THREE.Raycaster();
const aimPoint = new THREE.Vector3();

function updateCamera() {
  const me = avatars.get(myId);
  if (inMatch && me) {
    // La caméra suit mon personnage. Sur un téléphone en portrait, on monte un peu.
    const camH = camera.aspect < 1 ? 900 : 640;
    focus.x += (me.x - focus.x) * 0.12;
    focus.z += (me.y - focus.z) * 0.12;
    camera.position.set(focus.x, camH, focus.z + camH * 0.55);
    camera.lookAt(focus.x, 0, focus.z);
  } else {
    // Hors match : la caméra tourne lentement au-dessus de la maison
    lobbyAngle += 0.0015;
    camera.position.set(
      WORLD / 2 + Math.cos(lobbyAngle) * 450,
      850,
      WORLD / 2 + Math.sin(lobbyAngle) * 450
    );
    camera.lookAt(WORLD / 2, 0, WORLD / 2);
  }
  camera.updateMatrixWorld();
}

let lastSent = "";
let lastSentAt = 0;

// Hors manche (décompte, pause...) on n'envoie que la visée et le tir, et seulement si ça change.
// s: 0 = « pas une commande de déplacement » : le serveur l'ignore pour le mouvement.
function sendInput(c) {
  const payload = {
    t: "input",
    s: 0,
    mx: 0,
    my: 0,
    a: Math.round(localAngle * 1000) / 1000,
    f: c.fire ? 1 : 0,
  };
  const text = JSON.stringify(payload);
  const now = performance.now();
  if (text !== lastSent || now - lastSentAt > 100) {
    netSend(payload);
    lastSent = text;
    lastSentAt = now;
  }
}

function lerpAngle(from, to, k) {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return from + diff * k;
}

// ---------- Boucle d'affichage ----------
const MAX_SPEED = 180; // pixels par seconde : 3 pixels par tick x 60 ticks (voir public/physics.js)
function clamp1(v) {
  return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
}
let lastFrame = performance.now();

function loop() {
  const now = performance.now();
  const dtMs = Math.min(100, Math.max(1, now - lastFrame));
  const dt = dtMs / 1000;
  lastFrame = now;

  const c = readControls();
  const myAvatar = avatars.get(myId);
  frameCount++;

  if (inMatch && myAvatar) {
    // Ma visée : joystick de droite, sinon la souris
    if (c.aimAngle !== null) {
      localAngle = c.aimAngle;
    } else if (mouseMoved) {
      raycaster.setFromCamera(mouseNDC, camera);
      if (raycaster.ray.intersectPlane(groundPlane, aimPoint)) {
        localAngle = Math.atan2(aimPoint.z - myAvatar.y, aimPoint.x - myAvatar.x);
      }
    }

    if (predicting) {
      // Pendant la manche : un pas de déplacement exactement toutes les 1/60 s, comme le serveur
      stepAcc += dtMs;
      while (stepAcc >= STEP_MS && predicting) {
        stepAcc -= STEP_MS;
        fixedTick(c);
      }
    } else {
      stepAcc = 0;
      sendInput(c);
    }
  }

  // L'adversaire et les balles sont affichés légèrement dans le passé, entre deux états du serveur
  const view = sampleSnapshots(now - INTERP_DELAY);

  if (view) {
    avatars.forEach((a, id) => {
      const prevX = a.x;
      const prevY = a.y;
      let jumped = false;

      if (id === myId && predicting) {
        // Moi : ma position prévue, lissée entre deux pas
        const k = stepAcc / STEP_MS;
        a.x = prevPred.x + (pred.x - prevPred.x) * k;
        a.y = prevPred.y + (pred.y - prevPred.y) * k;
        a.angle = localAngle;
      } else {
        const pa = view.a.map.get(id) || view.b.map.get(id);
        const pb = view.b.map.get(id) || pa;
        if (!pa) return; // pas encore de données pour ce joueur
        a.x = pa.x + (pb.x - pa.x) * view.k;
        a.y = pa.y + (pb.y - pa.y) * view.k;
        // Grosse différence (début de manche) : pas de glissade à travers la maison
        if (Math.hypot(pb.x - pa.x, pb.y - pa.y) > 120) { a.x = pb.x; a.y = pb.y; }
        jumped = Math.hypot(a.x - prevX, a.y - prevY) > 120;
        a.angle = id === myId ? localAngle : lerpAngle(pa.a, pb.a, view.k);
      }

      // Sa vitesse, séparée en "vers l'avant" et "sur le côté", pour animer les jambes
      const vx = jumped ? 0 : (a.x - prevX) / dt / MAX_SPEED;
      const vy = jumped ? 0 : (a.y - prevY) / dt / MAX_SPEED;
      const forward = clamp1(vx * Math.cos(a.angle) + vy * Math.sin(a.angle));
      const side = clamp1(-vx * Math.sin(a.angle) + vy * Math.cos(a.angle));
      a.vf += (forward - a.vf) * 0.25; // lissé : les jambes ne tremblent pas
      a.vs += (side - a.vs) * 0.25;
      a.char.animate(dt, a.vf, a.vs);

      a.char.refreshFlash();
      // Un joueur à 0 vie disparaît ; un joueur qui vient d'apparaître clignote (il est protégé)
      a.mesh.visible = a.hp > 0 && !(a.prot && (frameCount >> 2) & 1);
      a.mesh.position.set(a.x, 0, a.y);
      a.mesh.rotation.y = -a.angle;
    });

    syncBullets(bulletsToDraw(view, now));
  }

  updateCamera();
  updateTags();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

Sound.music("musicMenu"); // musique du salon (démarre dès le premier clic)
loop();
