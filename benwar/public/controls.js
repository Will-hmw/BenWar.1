// Ce fichier lit les commandes du joueur (clavier, souris, doigts)
// et les range dans un objet simple que game.js envoie au serveur.

const keys = {};
let mouseDown = false;

// Visée libre : la souris (verrouillée dans le jeu) tourne la caméra et le personnage. On accumule les
// mouvements ici ; game.js les récupère à chaque image avec readControls() (dyaw : gauche/droite, dpitch : haut/bas).
const MOUSE_SENS = 0.0024; // radians par pixel
let lookYaw = 0;
let lookPitch = 0;

// État des commandes tactiles : joystick de gauche (se déplacer), de droite (tourner la caméra), boutons
const touch = { mx: 0, my: 0, lookX: 0, lookY: 0, fire: false, jump: false, crouch: false };

// Écran tactile ? On affiche alors les joysticks.
const isTouch = window.matchMedia("(pointer: coarse)").matches;
if (isTouch) document.body.classList.add("touch");

// Quand on écrit dans un champ (pseudo, code), le jeu ne doit pas réagir
function typing() {
  const el = document.activeElement;
  return el && el.tagName === "INPUT";
}

window.addEventListener("keydown", (e) => {
  if (typing()) return;
  keys[e.code] = true;
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ControlLeft"].includes(e.code)) {
    e.preventDefault();
  }
});
window.addEventListener("keyup", (e) => (keys[e.code] = false));

// Si la fenêtre perd le focus (ou si l'onglet passe en arrière-plan, ou si un appel arrive sur
// le téléphone), on relâche tout : sinon le personnage continue tout seul.
const stickResets = []; // fonctions qui remettent chaque joystick au centre
function releaseAll() {
  for (const k in keys) keys[k] = false;
  mouseDown = false;
  stickResets.forEach((reset) => reset());
}
window.addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseAll();
});

// Un appui long sur téléphone (ou un clic droit) ne doit pas ouvrir de menu pendant la partie
document.addEventListener("contextmenu", (e) => {
  if (document.body.classList.contains("playing")) e.preventDefault();
});

const stage = document.getElementById("game");
const playing = () => document.body.classList.contains("playing");
const locked = () => document.pointerLockElement === stage;

// Clic dans le jeu : on verrouille la souris (elle ne sort plus de la fenêtre, on peut viser librement)
stage.addEventListener("mousedown", (e) => {
  if (!playing() || isTouch) return;
  if (!locked()) {
    if (stage.requestPointerLock) {
      try { const r = stage.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch {}
    }
    return; // le premier clic sert seulement à verrouiller la souris
  }
  if (e.button === 0) mouseDown = true;
});
window.addEventListener("mouseup", (e) => { if (e.button === 0) mouseDown = false; });
document.addEventListener("pointerlockchange", () => { if (!locked()) mouseDown = false; });
window.addEventListener("mousemove", (e) => {
  if (!locked()) return;
  lookYaw += e.movementX * MOUSE_SENS;
  lookPitch -= e.movementY * MOUSE_SENS;
});
// En quittant le match, on rend la souris
new MutationObserver(() => { if (!playing() && locked()) document.exitPointerLock(); })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

// Petite zone morte au centre : un doigt qui tremble un peu ne fait pas bouger le personnage.
// Au-delà, la valeur repart de 0 pour rester progressive.
function deadzone(x, y, dz) {
  const m = Math.hypot(x, y);
  if (m < dz) return [0, 0];
  const k = (m - dz) / (1 - dz) / m;
  return [x * k, y * k];
}

// Un joystick : il appelle onChange(x, y, actif) avec x et y entre -1 et 1
function makeStick(zone, onChange) {
  const knob = zone.querySelector(".knob");
  const RADIUS = 50; // jusqu'où le bouton peut s'éloigner du centre
  let activeId = null;

  function update(e) {
    const r = zone.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    const k = len > RADIUS ? RADIUS / len : 1;
    dx *= k;
    dy *= k;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    onChange(dx / RADIUS, dy / RADIUS, true);
  }

  zone.addEventListener("pointerdown", (e) => {
    activeId = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    update(e);
    e.preventDefault();
  });
  zone.addEventListener("pointermove", (e) => {
    if (e.pointerId === activeId) update(e);
  });
  const end = (e) => {
    if (e.pointerId !== activeId) return;
    reset();
  };
  function reset() {
    activeId = null;
    knob.style.transform = "translate(0, 0)";
    onChange(0, 0, false);
  }
  zone.addEventListener("pointerup", end);
  zone.addEventListener("pointercancel", end);
  stickResets.push(reset);
}

// Joystick de gauche : se déplacer
makeStick(document.getElementById("stickMove"), (x, y) => {
  [touch.mx, touch.my] = deadzone(x, y, 0.15);
});

// Joystick de droite : tourner la caméra (pousser à droite = tourner à droite, vers le haut = lever la visée)
makeStick(document.getElementById("stickAim"), (x, y) => {
  [touch.lookX, touch.lookY] = deadzone(x, y, 0.12);
});

// Boutons tactiles : tirer, sauter, glisser (restent actifs tant que le doigt est posé)
function makeButton(id, key) {
  const el = document.getElementById(id);
  if (!el) return;
  const set = (v) => { touch[key] = v; el.classList.toggle("down", v); };
  el.addEventListener("pointerdown", (e) => { set(true); el.setPointerCapture(e.pointerId); e.preventDefault(); });
  const up = () => set(false);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  stickResets.push(up);
}
makeButton("btnFire", "fire");
makeButton("btnJump", "jump");
makeButton("btnSlide", "crouch");

const TOUCH_YAW = 2.4;   // radians par seconde, joystick à fond
const TOUCH_PITCH = 1.4;
let lastRead = performance.now();

// Lecture des commandes, appelée à chaque image.
//   forward : avancer (1) / reculer (-1) ; strafe : à droite (1) / à gauche (-1), par rapport à où l'on regarde
//   dyaw, dpitch : de combien la visée a tourné depuis la dernière lecture
function readControls() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastRead) / 1000);
  lastRead = now;

  // Clavier : ZQSD (touches physiques W A S D) ou flèches
  let strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  let forward = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);

  // Le joystick prend le dessus s'il est utilisé
  if (touch.mx || touch.my) {
    strafe = touch.mx;
    forward = -touch.my;
  }

  let dyaw = lookYaw + touch.lookX * TOUCH_YAW * dt;
  let dpitch = lookPitch - touch.lookY * TOUCH_PITCH * dt;
  lookYaw = 0;
  lookPitch = 0;

  return {
    forward, strafe, dyaw, dpitch,
    fire: mouseDown || touch.fire,
    jump: !!keys.Space || touch.jump,
    crouch: !!(keys.KeyC || keys.ControlLeft || keys.ShiftLeft) || touch.crouch,
  };
}
