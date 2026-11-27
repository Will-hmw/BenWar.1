// Ce fichier s'occupe du MATCH : le rendu 3D, l'interface de jeu, et l'envoi des commandes.
// La connexion au serveur, les comptes et le salon sont dans app.js.

const canvas = document.getElementById("game");
const $ = (id) => document.getElementById(id);

// ---------- Rendu ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(1200, 1400, 400);
sun.target.position.set(WORLD / 2, 0, WORLD / 2);
scene.add(sun.target);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
const sc = sun.shadow.camera;
sc.left = -1100; sc.right = 1100; sc.top = 1100; sc.bottom = -1100;
sc.near = 100; sc.far = 3500;
scene.add(sun);

// Décor, puis obstacles reçus du serveur
buildScenery(scene);
fetch("/map.json")
  .then((r) => r.json())
  .then((map) => map.obstacles.forEach((o) => scene.add(obstacleToMesh(o))))
  .catch(() => {});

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
  nameMe: $("nameMe"), hpMe: $("hpMe"), hpTextMe: $("hpTextMe"), winsMe: $("winsMe"),
  nameOpp: $("nameOpp"), hpOpp: $("hpOpp"), hpTextOpp: $("hpTextOpp"), winsOpp: $("winsOpp"),
};

const TEAM_COLORS = ["#e0553d", "#3f8cff"]; // rouge (place 0), bleu (place 1)

function showBanner(kind, title, sub = "", withButton = false, withCancel = false) {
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
let mySlot = -1;
let lastPhase = "";

const avatars = [null, null];   // un par place : { char, mesh, x, y, angle, target, hp }
const bulletMeshes = new Map(); // id de balle -> mesh

let localAngle = 0; // ma direction de visée (envoyée au serveur)
const focus = new THREE.Vector3(WORLD / 2, 0, WORLD / 2);
let lobbyAngle = 0;

// Appelé par app.js quand le serveur lance le match
function beginMatch(slot) {
  mySlot = slot;
  inMatch = true;
  lastPhase = "";
  document.body.classList.add("playing");

  gameUi.hud.hidden = false;
  gameUi.help.hidden = isTouch;
  gameUi.hud.style.setProperty("--me-color", TEAM_COLORS[slot]);
  gameUi.hud.style.setProperty("--opp-color", TEAM_COLORS[1 - slot]);
  gameUi.btnQuit.textContent = "Annuler";
  hideBanner();
}

// Appelé par app.js quand le match est terminé : on nettoie tout
function endMatchView() {
  inMatch = false;
  mySlot = -1;
  document.body.classList.remove("playing");

  avatars.forEach((a, i) => {
    if (a) scene.remove(a.mesh);
    avatars[i] = null;
  });
  for (const mesh of bulletMeshes.values()) scene.remove(mesh);
  bulletMeshes.clear();

  gameUi.hud.hidden = true;
  gameUi.help.hidden = true;
  hideBanner();
}

function createAvatar(slot, p) {
  const char = new Character();
  const mesh = char.toMesh(slot === 0 ? PALETTES.red : PALETTES.blue);
  scene.add(mesh);
  const avatar = { char, mesh, x: p.x, y: p.y, angle: p.a, target: p, hp: p.hp, vf: 0, vs: 0 };
  avatars[slot] = avatar;
  if (slot === mySlot) {
    focus.x = p.x;
    focus.z = p.y;
    localAngle = p.a;
  }
  return avatar;
}

function syncBullets(list) {
  const seen = new Set();
  for (const [id, x, y, owner] of list) {
    seen.add(id);
    let mesh = bulletMeshes.get(id);
    if (!mesh) {
      mesh = new THREE.Mesh(bulletGeometry, bulletMaterialFor(BULLET_COLORS[owner]));
      scene.add(mesh);
      bulletMeshes.set(id, mesh);
      if (avatars[owner]) avatars[owner].char.kick(); // nouvelle balle : le tireur recule et le canon flashe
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

// Un état arrive du serveur (60 fois par seconde)
function onGameState(s) {
  if (!inMatch) return;

  s.players.forEach((p, slot) => {
    const a = avatars[slot] || createAvatar(slot, p);
    if (p.hp < a.hp) a.char.hitFlash = 8; // touché : flash rouge
    a.hp = p.hp;
    a.target = p;
  });

  syncBullets(s.bullets);

  const me = s.players[mySlot];
  const opp = s.players[1 - mySlot];
  updateHud(me, opp, s.goal);
  lastPhase = s.phase;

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
    else if (s.winner === mySlot) title = "Tu gagnes la manche !";
    else title = `${opp.n} gagne la manche`;
    showBanner("over", title, `${me.w} – ${opp.w}`);
  } else if (s.phase === "finished") {
    const won = s.mw === mySlot;
    let sub;
    if (s.ff) sub = won ? `${opp.n} a abandonné` : "Tu as abandonné";
    else sub = `Score final : ${me.w} – ${opp.w}`;
    showBanner("final", won ? "Victoire !" : "Défaite", sub, true);
  } else {
    hideBanner();
  }
}

// Bouton Annuler (pendant le décompte de départ) : personne ne perd, on retourne au salon
function cancelClicked() {
  netSend({ t: "cancel_match" });
}

// Bouton Quitter / Retour au salon
function leaveClicked() {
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
  const me = avatars[mySlot];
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

function sendInput(c) {
  const payload = {
    t: "input",
    mx: Math.round(c.mx * 100) / 100,
    my: Math.round(c.my * 100) / 100,
    a: Math.round(localAngle * 1000) / 1000,
    f: c.fire ? 1 : 0,
  };
  const text = JSON.stringify(payload);
  const now = performance.now();
  // On n'envoie que si quelque chose a changé (ou toutes les 100 ms par sécurité)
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
const MAX_SPEED = 180; // pixels par seconde : 3 pixels par tick x 60 ticks (voir server/room.js)
const clamp1 = (v) => Math.max(-1, Math.min(1, v));
let lastFrame = performance.now();

function loop() {
  const now = performance.now();
  const dt = Math.min(0.1, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;

  const c = readControls();
  const myAvatar = avatars[mySlot];

  // Ma visée : joystick de droite, sinon la souris
  if (inMatch && myAvatar) {
    if (c.aimAngle !== null) {
      localAngle = c.aimAngle;
    } else if (mouseMoved) {
      raycaster.setFromCamera(mouseNDC, camera);
      if (raycaster.ray.intersectPlane(groundPlane, aimPoint)) {
        localAngle = Math.atan2(aimPoint.z - myAvatar.y, aimPoint.x - myAvatar.x);
      }
    }
    sendInput(c);
  }

  // Les personnages glissent doucement vers la position envoyée par le serveur
  avatars.forEach((a, slot) => {
    if (!a) return;
    const t = a.target;
    const prevX = a.x;
    const prevY = a.y;
    let teleported = false;
    if (Math.hypot(t.x - a.x, t.y - a.y) > 120) {
      a.x = t.x; // grosse différence (début de manche) : on saute directement
      a.y = t.y;
      teleported = true;
    } else {
      a.x += (t.x - a.x) * 0.4;
      a.y += (t.y - a.y) * 0.4;
    }
    // Ma propre visée s'affiche tout de suite, celle de l'adversaire est lissée
    a.angle = slot === mySlot ? localAngle : lerpAngle(a.angle, t.a, 0.5);

    // Sa vitesse, séparée en "vers l'avant" et "sur le côté", pour animer les jambes
    const vx = teleported ? 0 : (a.x - prevX) / dt / MAX_SPEED;
    const vy = teleported ? 0 : (a.y - prevY) / dt / MAX_SPEED;
    const forward = clamp1(vx * Math.cos(a.angle) + vy * Math.sin(a.angle));
    const side = clamp1(-vx * Math.sin(a.angle) + vy * Math.cos(a.angle));
    a.vf += (forward - a.vf) * 0.25; // lissé : les jambes ne tremblent pas
    a.vs += (side - a.vs) * 0.25;
    a.char.animate(dt, a.vf, a.vs);

    a.char.refreshFlash();
    a.mesh.visible = a.hp > 0; // un joueur à 0 vie disparaît
    a.mesh.position.set(a.x, 0, a.y);
    a.mesh.rotation.y = -a.angle;
  });

  updateCamera();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

loop();
