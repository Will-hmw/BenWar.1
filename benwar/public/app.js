// Ce fichier s'occupe de tout ce qui est HORS match :
// connexion au compte, salon des joueurs en ligne, défis et historique.
// Le match lui-même (rendu 3D, barres de vie) est dans game.js.

const appUi = {
  auth: $("auth"),
  salon: $("salon"),
  avatarScreen: $("avatarScreen"),
  avatarGrid: $("avatarGrid"),
  btnAvatarOk: $("btnAvatarOk"),
  btnAvatar: $("btnAvatar"),
  historyScreen: $("history"),

  tabLogin: $("tabLogin"),
  tabRegister: $("tabRegister"),
  userInput: $("userInput"),
  passInput: $("passInput"),
  passConfirm: $("passConfirm"),
  authHint: $("authHint"),
  btnAuth: $("btnAuth"),
  authError: $("authError"),

  meName: $("meName"),
  meStats: $("meStats"),
  playerList: $("playerList"),
  emptyList: $("emptyList"),
  btnHistory: $("btnHistory"),
  btnLogout: $("btnLogout"),

  btnCreateFfa: $("btnCreateFfa"),
  btnCreateTeam: $("btnCreateTeam"),
  roomList: $("roomList"),
  emptyRooms: $("emptyRooms"),

  roomScreen: $("roomScreen"),
  roomTitle: $("roomTitle"),
  roomSub: $("roomSub"),
  roomPlayers: $("roomPlayers"),
  mapList: $("mapList"),
  mapDesc: $("mapDesc"),
  mapPreview: $("mapPreview"),
  duelMap: $("duelMap"),
  duelMapDesc: $("duelMapDesc"),
  duelMapPreview: $("duelMapPreview"),
  mapName: $("mapName"),
  mapLegend: $("mapLegend"),
  btnRoomLeave: $("btnRoomLeave"),
  btnRoomStart: $("btnRoomStart"),
  roomHint: $("roomHint"),
  inviteList: $("inviteList"),
  inviteHint: $("inviteHint"),

  arenaDash: $("arenaDash"),
  arenaStats: $("arenaStats"),
  arenaBody: $("arenaBody"),

  btnHistoryClose: $("btnHistoryClose"),
  historyStats: $("historyStats"),
  historyBody: $("historyBody"),
  opponentsBody: $("opponentsBody"),
  dashBody: $("dashBody"),
  historyEmpty: $("historyEmpty"),

  toast: $("toast"),
  toastText: $("toastText"),
  toastYes: $("toastYes"),
  toastNo: $("toastNo"),
};

let me = null;                // le joueur connecté : { id, name }
let ws = null;                // la connexion au serveur
let authMode = "login";       // "login" ou "register"
let intentionalClose = false; // vrai quand c'est nous qui fermons la connexion
let onlinePlayers = [];
let rooms = [];               // salles ouvertes (liste du salon)
let arenaInfo = null;         // la salle où je suis (message "arena" du serveur)
let pendingOut = null;        // défi que j'ai envoyé : { id, name }
let pendingIn = null;         // défi que j'ai reçu : { id, name, goal }
let pendingInvite = null;     // invitation à rejoindre une salle : { id, name }
let toastTimer = null;
let toastCountdown = null;

// ---------- Outils ----------
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Erreur du serveur.");
    err.status = res.status;
    throw err;
  }
  return data;
}

// Utilisé aussi par game.js pour envoyer les commandes
function netSend(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function pluralize(n, one, many) {
  return n + " " + (n === 1 ? one : many);
}

// ---------- Notification (défi reçu, défi envoyé, messages courts) ----------
let toastMode = ""; // "incoming", "outgoing" ou ""

function showToast(text, { yes = "", no = "", autoHide = 0 } = {}) {
  clearTimeout(toastTimer);
  appUi.toastText.textContent = text;
  appUi.toastYes.hidden = !yes;
  appUi.toastNo.hidden = !no;
  if (yes) appUi.toastYes.textContent = yes;
  if (no) appUi.toastNo.textContent = no;
  appUi.toast.hidden = false;
  if (autoHide) toastTimer = setTimeout(hideToast, autoHide);
}

function hideToast() {
  clearTimeout(toastTimer);
  clearInterval(toastCountdown);
  appUi.toast.hidden = true;
  toastMode = "";
}

// Affiche un texte avec un compte à rebours qui diminue chaque seconde
function showCountdownToast(buildText, seconds, buttons) {
  let left = seconds;
  showToast(buildText(left), buttons);
  clearInterval(toastCountdown);
  toastCountdown = setInterval(() => {
    left = Math.max(0, left - 1);
    appUi.toastText.textContent = buildText(left);
  }, 1000);
}

appUi.toastYes.addEventListener("click", () => {
  if (toastMode === "incoming" && pendingIn) {
    netSend({ t: "respond", id: pendingIn.id, accept: true });
    hideToast();
  } else if (toastMode === "invite" && pendingInvite) {
    // on garde pendingInvite : le serveur répond soit par la salle, soit par « salle pleine »
    netSend({ t: "invite_respond", id: pendingInvite.id, accept: true });
    hideToast();
  }
});

appUi.toastNo.addEventListener("click", () => {
  if (toastMode === "incoming" && pendingIn) {
    netSend({ t: "respond", id: pendingIn.id, accept: false });
  } else if (toastMode === "invite" && pendingInvite) {
    netSend({ t: "invite_respond", id: pendingInvite.id, accept: false });
  } else if (toastMode === "outgoing" && pendingOut) {
    netSend({ t: "cancel", id: pendingOut.id });
  }
  hideToast();
});

function clearChallenges() {
  pendingOut = null;
  pendingIn = null;
  pendingInvite = null;
  hideToast();
}

// ---------- Écrans ----------
function showAuth(message = "") {
  closeConnection();
  me = null;
  clearChallenges();
  endMatchView();
  appUi.auth.hidden = false;
  appUi.avatarScreen.hidden = true;
  appUi.salon.hidden = true;
  appUi.historyScreen.hidden = true;
  appUi.roomScreen.hidden = true;
  arenaInfo = null;
  appUi.authError.textContent = message;
}

// ---------- Avatars : initiale + couleur déterminée par le pseudo ----------
function makeAvatar(name) {
  const el = document.createElement("span");
  el.className = "avatar";
  el.textContent = (name || "?").trim().charAt(0).toUpperCase();
  let hash = 2166136261; // FNV-1a : bien répartir les couleurs même pour des pseudos courts
  for (const ch of String(name)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  el.style.setProperty("--h", Math.abs(hash) % 360);
  return el;
}

// ---------- Choix de l'avatar ----------
// Le choix est gardé dans le navigateur (par pseudo) et envoyé au serveur à chaque connexion.
let myAvatar = 0;
let avatarPick = 0;

function savedAvatar(name) {
  try {
    const v = parseInt(localStorage.getItem("benwar_avatar_" + name), 10);
    return v >= 0 && v < AVATAR_COUNT ? v : -1;
  } catch { return -1; }
}

function sendAvatar() {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "avatar", v: myAvatar }));
}

function buildAvatarGrid() {
  appUi.avatarGrid.textContent = "";
  for (let i = 0; i < AVATAR_COUNT; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "avatarOpt";
    const c = document.createElement("canvas");
    c.width = 160; c.height = 200;
    drawAvatarPortrait(c, i, PALETTES.blue);
    const label = document.createElement("span");
    label.textContent = AVATAR_NAMES[i];
    b.append(c, label);
    b.addEventListener("click", () => selectAvatar(i));
    appUi.avatarGrid.append(b);
  }
}

function selectAvatar(i) {
  avatarPick = i;
  [...appUi.avatarGrid.children].forEach((el, k) => el.classList.toggle("selected", k === i));
}

function showAvatarPicker() {
  if (!appUi.avatarGrid.children.length) buildAvatarGrid();
  selectAvatar(myAvatar);
  appUi.avatarScreen.hidden = false;
}

appUi.btnAvatarOk.addEventListener("click", () => {
  myAvatar = avatarPick;
  try { if (me) localStorage.setItem("benwar_avatar_" + me.name, String(myAvatar)); } catch {}
  sendAvatar();
  appUi.avatarScreen.hidden = true;
});
appUi.btnAvatar.addEventListener("click", showAvatarPicker);

// askAvatar : true juste après une connexion (on propose le choix), ou si aucun avatar n'est encore enregistré
function enterSalon(user, askAvatar) {
  me = user;
  const saved = savedAvatar(user.name);
  myAvatar = saved >= 0 ? saved : user.id % AVATAR_COUNT;
  if (askAvatar || saved < 0) showAvatarPicker();
  appUi.meName.textContent = user.name;
  appUi.meName.dataset.initial = user.name.trim().charAt(0).toUpperCase();
  appUi.auth.hidden = true;
  appUi.salon.hidden = false;
  renderPlayers([]);
  renderRooms([]);
  refreshHistory();
  connect();
}

// ---------- Connexion / inscription ----------
function setAuthMode(mode) {
  authMode = mode;
  appUi.tabLogin.classList.toggle("active", mode === "login");
  appUi.tabRegister.classList.toggle("active", mode === "register");
  appUi.btnAuth.textContent = mode === "login" ? "Se connecter" : "Créer mon compte";
  appUi.passInput.autocomplete = mode === "login" ? "current-password" : "new-password";
  // À l'inscription : on demande le mot de passe deux fois pour éviter une faute de frappe
  appUi.passConfirm.hidden = mode !== "register";
  appUi.authHint.hidden = mode !== "register";
  appUi.passConfirm.value = "";
  appUi.authError.textContent = "";
}

async function submitAuth() {
  appUi.authError.textContent = "";
  if (authMode === "register" && appUi.passInput.value !== appUi.passConfirm.value) {
    appUi.authError.textContent = "Les deux mots de passe ne sont pas identiques.";
    return;
  }
  appUi.btnAuth.disabled = true;
  try {
    const data = await api(authMode === "login" ? "/api/login" : "/api/register", {
      username: appUi.userInput.value,
      password: appUi.passInput.value,
    });
    appUi.passInput.value = "";
    appUi.passConfirm.value = "";
    enterSalon(data.user, true);
  } catch (err) {
    appUi.authError.textContent = err.message;
  } finally {
    appUi.btnAuth.disabled = false;
  }
}

appUi.tabLogin.addEventListener("click", () => setAuthMode("login"));
appUi.tabRegister.addEventListener("click", () => setAuthMode("register"));
appUi.btnAuth.addEventListener("click", submitAuth);
[appUi.userInput, appUi.passInput, appUi.passConfirm].forEach((input) =>
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitAuth();
  })
);

appUi.btnLogout.addEventListener("click", async () => {
  try {
    await api("/api/logout", {});
  } catch {}
  showAuth();
});

// ---------- Connexion au serveur de jeu ----------
function closeConnection() {
  intentionalClose = true;
  if (ws) ws.close();
  ws = null;
}

function connect() {
  intentionalClose = false;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${proto}://${location.host}`);
  ws = socket;

  socket.onopen = () => { if (ws === socket) sendAvatar(); };
  socket.onmessage = (event) => {
    if (ws === socket) handleMessage(JSON.parse(event.data));
  };

  socket.onclose = () => {
    if (ws === socket && !intentionalClose) handleDisconnected();
  };
}

// Connexion perdue : on revient au salon et on tente de se reconnecter
async function handleDisconnected() {
  endMatchView();
  clearChallenges();
  renderPlayers([]);
  renderRooms([]);
  arenaInfo = null;
  appUi.roomScreen.hidden = true;
  appUi.salon.hidden = false;
  showToast("Connexion perdue. Reconnexion…", { autoHide: 2500 });

  try {
    await api("/api/me");
  } catch (err) {
    if (err.status === 401) return showAuth("Ta session a expiré. Reconnecte-toi.");
  }
  setTimeout(() => {
    if (me && !intentionalClose) connect();
  }, 2000);
}

function handleMessage(msg) {
  switch (msg.t) {
    case "online":
      renderPlayers(msg.players);
      break;

    case "rooms":
      renderRooms(msg.rooms);
      break;

    case "arena":
      onArenaInfo(msg);
      break;

    case "astate":
      onArenaState(msg);
      break;

    case "room_left":
      arenaInfo = null;
      previewKey = "";
      loadMap("maison"); // décor du salon
      endMatchView();
      appUi.roomScreen.hidden = true;
      appUi.salon.hidden = false;
      refreshHistory();
      break;

    case "notice":
      showToast(msg.message, { autoHide: 3500 });
      break;

    case "challenge_sent":
      pendingOut = { id: msg.id, name: msg.to.name };
      toastMode = "outgoing";
      showCountdownToast(
        (n) => `En attente de la réponse de ${pendingOut.name} (carte : ${msg.map || "?"})… (${n} s)`,
        msg.seconds,
        { no: "Annuler" }
      );
      toastMode = "outgoing"; // showToast ne change pas le mode, mais on le garde explicite
      renderPlayers();
      break;

    case "challenged":
      Sound.play("challenge");
      pendingIn = { id: msg.id, name: msg.from.name, goal: msg.goal };
      toastMode = "incoming";
      showCountdownToast(
        (n) => `${pendingIn.name} te défie en duel sur ${msg.map || "la maison"} ! Le premier à ${msg.goal} manches gagne. (${n} s)`,
        msg.seconds,
        { yes: "Accepter", no: "Refuser" }
      );
      toastMode = "incoming";
      renderPlayers();
      break;

    case "challenge_end":
      onChallengeEnd(msg);
      break;

    case "invited":
      Sound.play("challenge");
      pendingInvite = { id: msg.id, name: msg.from.name };
      toastMode = "invite";
      showCountdownToast(
        (n) => `${pendingInvite.name} t’invite dans sa salle « ${MODE_LABELS[msg.mode] || msg.mode} » sur ${msg.map || "une carte"} (${msg.n}/${msg.max} joueurs). (${n} s)`,
        msg.seconds,
        { yes: "Rejoindre", no: "Refuser" }
      );
      toastMode = "invite";
      renderPlayers();
      break;

    case "invite_end":
      onInviteEnd(msg);
      break;

    case "joined":
      clearChallenges();
      appUi.salon.hidden = true;
      appUi.historyScreen.hidden = true;
      beginMatch(msg.slot, msg.map);
      break;

    case "state":
      onGameState(msg);
      break;

    case "pong":
      onPong(msg);
      break;

    case "match_end":
      endMatchView();
      appUi.salon.hidden = false;
      refreshHistory();
      if (msg.reason === "cancelled") showToast(`${msg.by} a annulé la partie.`, { autoHide: 3500 });
      else if (msg.reason === "cancelled_self") showToast("Partie annulée.", { autoHide: 2500 });
      break;

    case "replaced":
      showAuth("Ton compte s’est connecté depuis un autre appareil.");
      break;
  }
}

function onChallengeEnd(msg) {
  const iSent = pendingOut && pendingOut.id === msg.id;
  const iReceived = pendingIn && pendingIn.id === msg.id;
  if (!iSent && !iReceived) return;

  let text = "";
  if (iSent) {
    text = {
      declined: `${msg.name} a refusé ton défi.`,
      expired: `${msg.name} n’a pas répondu.`,
      unavailable: `${msg.name} n’est plus disponible.`,
    }[msg.reason] || "";
    pendingOut = null;
  } else {
    text = {
      cancelled: `${msg.name} a annulé son défi.`,
      expired: "Le défi a expiré.",
      unavailable: `${msg.name} n’est plus disponible.`,
    }[msg.reason] || "";
    pendingIn = null;
  }

  if (text) showToast(text, { autoHide: 3500 });
  else hideToast();
  renderPlayers();
}

// Une invitation reçue se termine (expirée, salle pleine, invitant parti...)
function onInviteEnd(msg) {
  if (!pendingInvite || pendingInvite.id !== msg.id) return;
  const text = {
    cancelled: `${msg.name} a quitté sa salle : l’invitation n’est plus valable.`,
    expired: "L’invitation a expiré.",
    full: "Trop tard : la salle est pleine ou la partie est terminée.",
  }[msg.reason] || "";
  pendingInvite = null;
  if (text) showToast(text, { autoHide: 3500 });
  else hideToast();
  renderPlayers();
}

// ---------- Liste des joueurs en ligne ----------
const STATUS_LABELS = { free: "Disponible", busy: "Occupé", playing: "En partie", inroom: "Dans une salle" };

function renderPlayers(players) {
  if (players) onlinePlayers = players;
  const others = onlinePlayers.filter((p) => !me || p.id !== me.id);
  const iAmFree = !pendingOut && !pendingIn && !pendingInvite;
  setCreateButtons();

  appUi.playerList.replaceChildren();
  appUi.emptyList.hidden = others.length > 0;

  for (const p of others) {
    const li = document.createElement("li");

    const dot = document.createElement("span");
    dot.className = "dot " + p.status;

    const name = document.createElement("span");
    name.className = "pname";
    name.textContent = p.name; // textContent : un pseudo ne peut jamais injecter du HTML

    const label = document.createElement("span");
    label.className = "pstatus";
    label.textContent = STATUS_LABELS[p.status] || "";

    const button = document.createElement("button");
    button.textContent = "Défier";
    button.disabled = !(p.status === "free" && iAmFree);
    button.addEventListener("click", () => netSend({ t: "challenge", to: p.id, map: appUi.duelMap.value }));

    li.append(makeAvatar(p.name), name, dot, label, button);
    appUi.playerList.append(li);
  }
  renderRooms(); // les boutons « Rejoindre » dépendent aussi de mon état (défi en cours ou non)
  renderInvite(); // la liste d'invitation de la salle d'attente se met à jour en même temps
}

// ---------- Salles à plusieurs joueurs ----------
const MODE_LABELS = { ffa: "Mêlée générale", team: "Par équipes" };
const PHASE_LABELS = { waiting: "En attente", starting: "Démarre…", playing: "En cours", finished: "Terminée" };

function setCreateButtons() {
  const free = !pendingOut && !pendingIn && !pendingInvite;
  appUi.btnCreateFfa.disabled = !free;
  appUi.btnCreateTeam.disabled = !free;
}

function renderRooms(list) {
  if (list) rooms = list;
  appUi.roomList.replaceChildren();
  appUi.emptyRooms.hidden = rooms.length > 0;
  const iAmFree = !pendingOut && !pendingIn && !pendingInvite;

  for (const r of rooms) {
    const li = document.createElement("li");
    li.className = "room" + (r.mode === "team" ? " team" : "");

    const icon = document.createElement("span");
    icon.className = "roomIcon";
    const glyph = document.createElement("span");
    glyph.textContent = r.mode === "team" ? "⚑" : "✦";
    icon.append(glyph);

    const name = document.createElement("span");
    name.className = "pname";
    name.textContent = `Salle de ${r.host}`; // textContent : un pseudo ne peut jamais injecter du HTML

    const count = document.createElement("span");
    count.className = "pstatus";
    count.textContent = `${r.map ? r.map + " · " : ""}${r.n}/${r.max} · ${PHASE_LABELS[r.phase] || ""}`;

    // jauge de places : une case allumée par joueur présent
    const slots = document.createElement("div");
    slots.className = "slots";
    for (let i = 0; i < r.max; i++) {
      const s = document.createElement("i");
      if (i < r.n) s.className = "on";
      slots.append(s);
    }

    const main = document.createElement("div");
    main.className = "roomMain";
    main.append(name, slots, count);

    const mode = document.createElement("span");
    mode.className = "tag" + (r.mode === "team" ? " team" : "");
    mode.textContent = MODE_LABELS[r.mode] || r.mode;

    const button = document.createElement("button");
    button.textContent = r.phase === "playing" || r.phase === "starting" ? "Rejoindre en cours" : "Rejoindre";
    button.disabled = !iAmFree || r.n >= r.max || r.phase === "finished";
    button.addEventListener("click", () => netSend({ t: "room_join", id: r.id }));

    li.append(icon, main, mode, button);
    appUi.roomList.append(li);
  }
}

appUi.btnCreateFfa.addEventListener("click", () => netSend({ t: "room_create", mode: "ffa" }));
appUi.btnCreateTeam.addEventListener("click", () => netSend({ t: "room_create", mode: "team" }));
appUi.btnRoomLeave.addEventListener("click", () => netSend({ t: "room_leave" }));
appUi.btnRoomStart.addEventListener("click", () => netSend({ t: "room_start" }));

// Joueurs en ligne que je peux inviter dans ma salle (affichée dans la salle d'attente)
function renderInvite() {
  appUi.inviteList.replaceChildren();
  if (!arenaInfo) return;

  const full = arenaInfo.players.length >= arenaInfo.max;
  const inRoom = new Set(arenaInfo.players.map((p) => p.n));
  const order = { free: 0, busy: 1, inroom: 2, playing: 3 };
  const candidates = onlinePlayers
    .filter((p) => (!me || p.id !== me.id) && !inRoom.has(p.name))
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

  if (full) {
    appUi.inviteHint.textContent = "La salle est pleine : on ne peut plus inviter personne.";
    appUi.inviteHint.hidden = false;
    return;
  }
  appUi.inviteHint.textContent = "Aucun autre joueur en ligne pour l’instant.";
  appUi.inviteHint.hidden = candidates.length > 0;

  for (const p of candidates) {
    const li = document.createElement("li");

    const dot = document.createElement("span");
    dot.className = "dot " + p.status;

    const name = document.createElement("span");
    name.className = "pname";
    name.textContent = p.name; // textContent : un pseudo ne peut jamais injecter du HTML

    const label = document.createElement("span");
    label.className = "pstatus";
    label.textContent = STATUS_LABELS[p.status] || "";

    const button = document.createElement("button");
    button.textContent = "Inviter";
    button.disabled = p.status !== "free";
    button.addEventListener("click", () => netSend({ t: "invite", to: p.id }));

    li.append(makeAvatar(p.name), name, dot, label, button);
    appUi.inviteList.append(li);
  }
}

// Le serveur envoie l'état de ma salle : salle d'attente, ou début d'une partie
function onArenaInfo(info) {
  arenaInfo = info;
  clearChallenges();
  appUi.salon.hidden = true;
  appUi.historyScreen.hidden = true;

  if (info.phase === "waiting") {
    endMatchView(); // retour à la salle d'attente après une partie
    appUi.roomScreen.hidden = false;
    renderRoom();
  } else {
    appUi.roomScreen.hidden = true;
    if (!inMatch) beginArena(info);
  }
}

function playerRow(p, info) {
  const row = document.createElement("div");
  row.className = "who" + (p.id === info.me ? " me" : "");
  const n = document.createElement("span");
  n.className = "n";
  n.textContent = p.n;
  row.append(makeAvatar(p.n), n);
  if (p.id === info.host) {
    const crown = document.createElement("span");
    crown.className = "crown";
    crown.textContent = "chef";
    row.append(crown);
  }
  return row;
}

// Carte du duel : la liste vient du serveur, le choix est mémorisé sur cet appareil
let duelMaps = [];
function showDuelMapPreview() {
  const m = duelMaps.find((x) => x.id === appUi.duelMap.value);
  appUi.duelMapDesc.textContent = m ? m.desc : "";
  try { localStorage.setItem("benwar_duel_map", appUi.duelMap.value); } catch {}
  if (!m) return;
  getMapData(m.id)
    .then((map) => { if (appUi.duelMap.value === map.id) drawMapPreview(appUi.duelMapPreview, map, false); })
    .catch(() => {});
}
fetch("/maps.json")
  .then((r) => r.json())
  .then((list) => {
    duelMaps = list;
    appUi.duelMap.replaceChildren(...list.map((m) => {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = m.name;
      return o;
    }));
    let saved = "";
    try { saved = localStorage.getItem("benwar_duel_map") || ""; } catch {}
    appUi.duelMap.value = list.some((m) => m.id === saved) ? saved : list[0].id;
    showDuelMapPreview();
  })
  .catch(() => {});
appUi.duelMap.addEventListener("change", showDuelMapPreview);

// Aperçu vu de dessus de la carte choisie (dessiné avec les données du serveur)
let previewKey = "";
function drawMapPreview(canvas, map, showCamps) {
  const g = canvas.getContext("2d");
  const size = canvas.width;
  const k = size / map.world;
  const css = (c) => (typeof c === "number" ? "#" + c.toString(16).padStart(6, "0") : Array.isArray(c) ? c[0] : c);
  g.fillStyle = css(map.theme.ground);
  g.fillRect(0, 0, size, size);
  g.fillStyle = css(map.theme.floor.a);
  g.fillRect(0, 0, size, size);
  for (const p of map.patches || []) {
    g.fillStyle = css(p.color);
    g.fillRect(p.x * k, p.y * k, p.w * k, p.h * k);
  }
  g.strokeStyle = "rgba(0,0,0,0.5)";
  g.lineWidth = 1;
  for (const o of map.obstacles) {
    g.fillStyle = css(o.color);
    if (o.type === "barrel" || o.type === "firebarrel" || o.type === "tree") {
      g.beginPath();
      g.arc((o.x + o.w / 2) * k, (o.y + o.h / 2) * k, (o.type === "tree" ? 26 : Math.min(o.w, o.h) / 2 + 2) * k, 0, Math.PI * 2);
      if (o.type === "tree") g.fillStyle = "#2f6a2f";
      g.fill();
    } else {
      g.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
      g.strokeRect(o.x * k, o.y * k, o.w * k, o.h * k);
    }
  }
  if (showCamps && map.spawns) {
    [["#ff4d5e", 0], ["#4d9bff", 1]].forEach(([color, team]) => {
      for (const p of map.spawns[team] || []) {
        g.beginPath();
        g.arc(p.x * k, p.y * k, 7, 0, Math.PI * 2);
        g.fillStyle = color;
        g.fill();
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.stroke();
      }
    });
  }
}

function renderMapPreview(info) {
  const chosen = info.maps.find((m) => m.id === info.map);
  appUi.mapName.textContent = chosen ? chosen.name : "";
  appUi.mapLegend.hidden = info.mode !== "team";
  const key = info.map + "|" + info.mode;
  if (key === previewKey) return;
  previewKey = key;
  getMapData(info.map)
    .then((map) => {
      if (arenaInfo && arenaInfo.map === map.id) drawMapPreview(appUi.mapPreview, map, info.mode === "team");
    })
    .catch(() => {});
}

function renderRoom() {
  const info = arenaInfo;
  if (!info) return;
  const isTeam = info.mode === "team";
  const amHost = info.host === info.me;
  const mine = info.players.find((p) => p.id === info.me);

  appUi.roomTitle.textContent = MODE_LABELS[info.mode];
  appUi.roomSub.textContent = `${info.players.length} / ${info.max} joueurs · ${info.minutes} minutes · réapparition après chaque élimination`;

  if (!isTeam) {
    const col = document.createElement("div");
    col.className = "col";
    col.style.width = "100%";
    const h = document.createElement("h3");
    h.textContent = "Joueurs";
    col.append(h, ...info.players.map((p) => playerRow(p, info)));
    appUi.roomPlayers.replaceChildren(col);
  } else {
    const cols = [0, 1].map((team) => {
      const members = info.players.filter((p) => p.tm === team);
      const col = document.createElement("div");
      col.className = "col " + (team === 0 ? "red" : "blue");
      const h = document.createElement("h3");
      h.append(document.createTextNode(team === 0 ? "Équipe rouge" : "Équipe bleue"));
      const count = document.createElement("span");
      count.textContent = `${members.length}/${info.teamSize}`;
      h.append(count);
      col.append(h, ...members.map((p) => playerRow(p, info)));

      if (mine && mine.tm !== team) {
        const join = document.createElement("button");
        join.textContent = "Rejoindre cette équipe";
        join.disabled = members.length >= info.teamSize;
        join.addEventListener("click", () => netSend({ t: "room_team", team }));
        col.append(join);
      }
      return col;
    });
    appUi.roomPlayers.replaceChildren(...cols);
  }

  // Choix de la carte : le chef clique, les autres voient le choix (et le décor derrière change tout de suite)
  loadMap(info.map);
  renderMapPreview(info);
  appUi.mapList.replaceChildren(...info.maps.map((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mapCard" + (m.id === info.map ? " on" : "");
    b.textContent = m.name;
    b.disabled = !amHost;
    b.addEventListener("click", () => netSend({ t: "room_map", map: m.id }));
    return b;
  }));
  const chosen = info.maps.find((m) => m.id === info.map);
  appUi.mapDesc.textContent = (chosen ? chosen.desc : "") + (amHost ? "" : " (Le chef choisit la carte.)");

  appUi.btnRoomStart.hidden = !amHost;
  appUi.btnRoomStart.disabled = !info.canStart;
  if (amHost) {
    appUi.roomHint.textContent = info.canStart
      ? "Tu es le chef de la salle : lance la partie quand tout le monde est prêt. D’autres joueurs peuvent aussi rejoindre en cours de partie."
      : isTeam
        ? "Il faut au moins un joueur dans chaque équipe pour lancer la partie."
        : "Il faut au moins 2 joueurs pour lancer la partie. Invite un ami : la salle apparaît dans son salon.";
  } else {
    appUi.roomHint.textContent = "Le chef de la salle va lancer la partie.";
  }
  renderInvite();
}

// ---------- Historique ----------
function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m + " min " + String(s).padStart(2, "0") + " s";
}

function statBox(value, label) {
  const box = document.createElement("div");
  box.className = "stat";
  const b = document.createElement("b");
  b.textContent = value;
  const span = document.createElement("span");
  span.textContent = label;
  box.append(b, span);
  return box;
}

function cell(text, className = "") {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function formatDate(timestamp) {
  return new Date(timestamp).toLocaleString("fr-FR", {
    day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

function renderHistory(data) {
  const { stats, opponents, matches } = data;

  appUi.meStats.textContent = stats.played
    ? `${pluralize(stats.played, "partie", "parties")} · ${pluralize(stats.wins, "victoire", "victoires")}`
    : "Aucune partie jouée";

  // Les statistiques
  const rate = stats.played ? Math.round((stats.wins / stats.played) * 100) + " %" : "–";
  appUi.historyStats.replaceChildren(
    statBox(stats.played, "Parties"),
    statBox(stats.wins, "Victoires"),
    statBox(stats.losses, "Défaites"),
    statBox(rate, "Réussite"),
    statBox(stats.currentStreak, "Série en cours"),
    statBox(stats.bestStreak, "Meilleure série"),
    statBox(`${stats.roundsWon} – ${stats.roundsLost}`, "Manches"),
    statBox(stats.avgDuration ? formatDuration(stats.avgDuration) : "–", "Durée moyenne")
  );

  const arenaPlayed = data.arena && data.arena.stats.played > 0;
  const empty = matches.length === 0;
  appUi.dashBody.hidden = empty;
  appUi.historyEmpty.hidden = !(empty && !arenaPlayed);
  renderArenaHistory(data.arena);

  // Le face-à-face avec chaque adversaire
  appUi.opponentsBody.replaceChildren();
  for (const o of opponents) {
    const tr = document.createElement("tr");
    tr.append(
      cell(o.name),
      cell(o.played),
      cell(`${o.wins} – ${o.losses}`, "score"),
      cell(`${o.roundsWon} – ${o.roundsLost}`, "score"),
      cell(formatDate(o.lastPlayedAt))
    );
    appUi.opponentsBody.append(tr);
  }

  // Les dernières parties
  appUi.historyBody.replaceChildren();
  for (const m of matches) {
    const tr = document.createElement("tr");

    const score = cell(`${m.myScore} – ${m.oppScore}`, "score");
    const small = document.createElement("div");
    small.className = "small";
    small.textContent = m.forfeit ? (m.won ? "Abandon de l’adversaire" : "Tu as abandonné") : formatDuration(m.duration);
    score.append(small);

    const result = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "badge " + (m.won ? "win" : "loss");
    badge.textContent = m.won ? "Victoire" : "Défaite";
    result.append(badge);

    tr.append(cell(formatDate(m.playedAt)), cell(m.opponent), score, result);
    appUi.historyBody.append(tr);
  }
}

function renderArenaHistory(arena) {
  const has = !!arena && arena.stats.played > 0;
  appUi.arenaDash.hidden = !has;
  if (!has) return;
  const st = arena.stats;

  appUi.arenaStats.replaceChildren(
    statBox(st.played, "Parties"),
    statBox(st.wins, "Victoires"),
    statBox(`${st.kills} – ${st.deaths}`, "Élim. – Morts"),
    statBox(st.ratio, "Ratio élim./mort")
  );

  appUi.arenaBody.replaceChildren();
  for (const m of arena.matches) {
    const tr = document.createElement("tr");

    const result = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "badge " + (m.won ? "win" : "loss");
    badge.textContent = m.won ? "Victoire" : "Défaite";
    result.append(badge);

    const rank = m.mode === "ffa" ? `${m.rank}ᵉ / ${m.players}` : m.team === 0 ? "Rouge" : "Bleu";
    tr.append(
      cell(formatDate(m.playedAt)),
      cell(MODE_LABELS[m.mode] || m.mode),
      cell(`${m.kills} – ${m.deaths}`, "score"),
      cell(rank),
      result
    );
    appUi.arenaBody.append(tr);
  }
}

async function refreshHistory() {
  try {
    renderHistory(await api("/api/history"));
  } catch (err) {
    if (err.status === 401) showAuth("Ta session a expiré. Reconnecte-toi.");
  }
}

appUi.btnHistory.addEventListener("click", () => {
  appUi.historyScreen.hidden = false;
  refreshHistory();
});
appUi.btnHistoryClose.addEventListener("click", () => (appUi.historyScreen.hidden = true));

// ---------- Démarrage : déjà connecté ? ----------
(async function boot() {
  setAuthMode("login");
  try {
    const data = await api("/api/me");
    enterSalon(data.user);
  } catch {
    showAuth();
  }
})();
