// Ce fichier lit les commandes du joueur (clavier, souris, doigts)
// et les range dans un objet simple que game.js envoie au serveur.

const keys = {};
let mouseDown = false;
let mouseMoved = false;
const mouseNDC = new THREE.Vector2(0, 0);

// État des joysticks tactiles
const touch = { mx: 0, my: 0, aimActive: false, aimAngle: 0, aimMag: 0 };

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
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
    e.preventDefault();
  }
});
window.addEventListener("keyup", (e) => (keys[e.code] = false));

// Si la fenêtre perd le focus, on relâche tout (sinon le personnage continue tout seul)
window.addEventListener("blur", () => {
  for (const k in keys) keys[k] = false;
  mouseDown = false;
});

const stage = document.getElementById("game");
window.addEventListener("mousemove", (e) => {
  const rect = stage.getBoundingClientRect();
  mouseNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouseNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  mouseMoved = true;
});
stage.addEventListener("mousedown", () => (mouseDown = true));
window.addEventListener("mouseup", () => (mouseDown = false));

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
    activeId = null;
    knob.style.transform = "translate(0, 0)";
    onChange(0, 0, false);
  };
  zone.addEventListener("pointerup", end);
  zone.addEventListener("pointercancel", end);
}

// Joystick de gauche : se déplacer
makeStick(document.getElementById("stickMove"), (x, y) => {
  touch.mx = x;
  touch.my = y;
});

// Joystick de droite : viser dans la direction du doigt, et tirer en le poussant
makeStick(document.getElementById("stickAim"), (x, y, active) => {
  touch.aimActive = active;
  touch.aimMag = Math.hypot(x, y);
  if (active && touch.aimMag > 0.15) touch.aimAngle = Math.atan2(y, x);
});

// Lecture des commandes, appelée à chaque image
function readControls() {
  // Clavier : ZQSD (touches physiques W A S D) ou flèches
  let mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  let my = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);

  // Le joystick prend le dessus s'il est utilisé
  if (touch.mx || touch.my) {
    mx = touch.mx;
    my = touch.my;
  }

  const fire = !!keys.Space || mouseDown || (touch.aimActive && touch.aimMag > 0.35);

  return {
    mx,
    my,
    fire,
    aimAngle: touch.aimActive ? touch.aimAngle : null, // null = viser à la souris
  };
}
