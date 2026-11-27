// Ce fichier s'occupe de tout ce qui est HORS match :
// connexion au compte, salon des joueurs en ligne, défis et historique.
// Le match lui-même (rendu 3D, barres de vie) est dans game.js.

const appUi = {
  auth: $("auth"),
  salon: $("salon"),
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
let pendingOut = null;        // défi que j'ai envoyé : { id, name }
let pendingIn = null;         // défi que j'ai reçu : { id, name, goal }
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
  }
});

appUi.toastNo.addEventListener("click", () => {
  if (toastMode === "incoming" && pendingIn) {
    netSend({ t: "respond", id: pendingIn.id, accept: false });
  } else if (toastMode === "outgoing" && pendingOut) {
    netSend({ t: "cancel", id: pendingOut.id });
  }
  hideToast();
});

function clearChallenges() {
  pendingOut = null;
  pendingIn = null;
  hideToast();
}

// ---------- Écrans ----------
function showAuth(message = "") {
  closeConnection();
  me = null;
  clearChallenges();
  endMatchView();
  appUi.auth.hidden = false;
  appUi.salon.hidden = true;
  appUi.historyScreen.hidden = true;
  appUi.authError.textContent = message;
}

function enterSalon(user) {
  me = user;
  appUi.meName.textContent = user.name;
  appUi.auth.hidden = true;
  appUi.salon.hidden = false;
  renderPlayers([]);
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
    enterSalon(data.user);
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

    case "notice":
      showToast(msg.message, { autoHide: 3500 });
      break;

    case "challenge_sent":
      pendingOut = { id: msg.id, name: msg.to.name };
      toastMode = "outgoing";
      showCountdownToast(
        (n) => `En attente de la réponse de ${pendingOut.name}… (${n} s)`,
        msg.seconds,
        { no: "Annuler" }
      );
      toastMode = "outgoing"; // showToast ne change pas le mode, mais on le garde explicite
      renderPlayers();
      break;

    case "challenged":
      pendingIn = { id: msg.id, name: msg.from.name, goal: msg.goal };
      toastMode = "incoming";
      showCountdownToast(
        (n) => `${pendingIn.name} te défie en duel ! Le premier à ${msg.goal} manches gagne. (${n} s)`,
        msg.seconds,
        { yes: "Accepter", no: "Refuser" }
      );
      toastMode = "incoming";
      renderPlayers();
      break;

    case "challenge_end":
      onChallengeEnd(msg);
      break;

    case "joined":
      clearChallenges();
      appUi.salon.hidden = true;
      appUi.historyScreen.hidden = true;
      beginMatch(msg.slot);
      break;

    case "state":
      onGameState(msg);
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

// ---------- Liste des joueurs en ligne ----------
const STATUS_LABELS = { free: "Disponible", busy: "Occupé", playing: "En partie" };

function renderPlayers(players) {
  if (players) onlinePlayers = players;
  const others = onlinePlayers.filter((p) => !me || p.id !== me.id);
  const iAmFree = !pendingOut && !pendingIn;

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
    button.addEventListener("click", () => netSend({ t: "challenge", to: p.id }));

    li.append(dot, name, label, button);
    appUi.playerList.append(li);
  }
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

  const empty = matches.length === 0;
  appUi.dashBody.hidden = empty;
  appUi.historyEmpty.hidden = !empty;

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
