// Sons et musiques de BenWar.
//
// COMMENT AJOUTER UN SON : 1) mets le fichier dans le dossier public/sounds/
//                          2) écris son nom de fichier dans la liste SOUNDS ci-dessous (à la place de null).
// Tant qu'un son vaut null (ou que son fichier est introuvable), il est simplement muet : le jeu ne plante jamais.
//
// volume : 0 à 1.   loop : pour les musiques.   cooldown : délai minimum (ms) entre deux lectures du même son.
const SOUNDS = {
  // ----- Effets (courts) -----
  shoot:      { file: "shoot.wav", volume: 0.45, cooldown: 60 },  // un tir (le tien et ceux des autres, plus faible si loin)
  hit:        { file: null, volume: 0.6,  cooldown: 80 },  // tu touches un adversaire
  hurt:       { file: null, volume: 0.7,  cooldown: 150 }, // tu es touché
  death:      { file: null, volume: 0.8 },                 // un joueur est éliminé
  respawn:    { file: null, volume: 0.6 },                 // tu réapparais
  tick:       { file: "tick.wav", volume: 0.6 },                 // chaque seconde du décompte (3, 2, 1)
  go:         { file: "go.wav", volume: 0.8 },                 // « Partez ! » / début de manche
  roundWin:   { file: null, volume: 0.7 },                 // tu gagnes une manche
  roundLose:  { file: null, volume: 0.7 },                 // tu perds une manche
  victory:    { file: null, volume: 0.9 },                 // victoire finale
  defeat:     { file: null, volume: 0.9 },                 // défaite finale
  challenge:  { file: null, volume: 0.8 },                 // tu reçois un défi ou une invitation
  click:      { file: null, volume: 0.4,  cooldown: 50 },  // clic sur un bouton

  // ----- Musiques (longues, en boucle) -----
  musicMenu:   { file: "Juice WRLD - Already Dead (Official Music Video)_1755265664574.mp3", volume: 0.35, loop: true },   // salon, salles d'attente
  musicBattle: { file: null, volume: 0.30, loop: true },   // pendant le match
};

const Sound = (function () {
  const FOLDER = "sounds/";
  const Ctx = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let master = null;
  let unlocked = false;
  let muted = false;
  const buffers = new Map();    // nom -> AudioBuffer (effets)
  const loading = new Map();    // nom -> promesse en cours
  const lastPlayed = new Map(); // nom -> heure de la dernière lecture
  const musicEls = new Map();   // nom -> <audio> (musiques)
  let wantedMusic = "";         // la musique qu'on veut entendre
  let currentMusic = "";

  try { muted = localStorage.getItem("benwar_muted") === "1"; } catch {}

  function url(name) {
    return SOUNDS[name] && SOUNDS[name].file ? FOLDER + SOUNDS[name].file : null;
  }

  // ---------- Effets : chargés une fois, joués instantanément ----------
  function load(name) {
    if (buffers.has(name)) return Promise.resolve(buffers.get(name));
    if (loading.has(name)) return loading.get(name);
    const src = url(name);
    if (!src || !ctx) return Promise.resolve(null);
    const p = fetch(src)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((data) => new Promise((ok, fail) => ctx.decodeAudioData(data, ok, fail))) // forme à callbacks : marche aussi sur vieux Safari
      .then((buf) => { buffers.set(name, buf); return buf; })
      .catch(() => null); // fichier absent ou illisible : on reste muet
    loading.set(name, p);
    return p;
  }

  // vol : facteur de volume (0 à 1) selon la distance, voir game.js
  function play(name, vol = 1) {
    const def = SOUNDS[name];
    if (!def || !def.file || def.loop || muted || !ctx || !unlocked || vol <= 0.01) return;
    const now = performance.now();
    if (def.cooldown && now - (lastPlayed.get(name) || 0) < def.cooldown) return;
    lastPlayed.set(name, now);
    const buf = buffers.get(name);
    if (!buf) { load(name); return; } // pas encore chargé : prêt pour la prochaine fois
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = (def.volume ?? 1) * vol;
    src.connect(gain).connect(master);
    src.start();
  }

  // ---------- Musiques ----------
  function musicEl(name) {
    let el = musicEls.get(name);
    if (!el) {
      const src = url(name);
      if (!src) return null;
      el = new Audio(src);
      el.loop = true;
      el.preload = "auto";
      el.addEventListener("error", () => {}, { once: true });
      musicEls.set(name, el);
    }
    return el;
  }

  function applyMusic() {
    for (const [name, el] of musicEls) {
      if (name !== wantedMusic || muted) el.pause();
    }
    // La musique (balise <audio>) essaie de démarrer tout de suite, sans attendre un clic : ça marche si le navigateur l'autorise
    if (!wantedMusic || muted) { currentMusic = ""; return; }
    const el = musicEl(wantedMusic);
    if (!el) return;
    el.volume = Math.min(1, SOUNDS[wantedMusic].volume ?? 0.4);
    const name = wantedMusic;
    currentMusic = name;
    const p = el.play();
    // Le navigateur a refusé (pas assez « d'activation » de l'utilisateur) : on réessaiera au prochain clic
    if (p && p.catch) p.catch(() => { if (currentMusic === name) currentMusic = ""; });
  }

  // Lance une musique (ou "" pour l'arrêt). Appeler plusieurs fois avec la même musique ne la relance pas.
  function music(name) {
    if (name === wantedMusic && (currentMusic === name || muted)) return;
    wantedMusic = name || "";
    applyMusic();
  }

  // ---------- Déblocage : les navigateurs interdisent le son avant un premier clic / toucher ----------
  function unlock() {
    if (unlocked) return;
    if (Ctx && !ctx) {
      try {
        ctx = new Ctx();
        master = ctx.createGain();
        master.gain.value = 1;
        master.connect(ctx.destination);
      } catch { ctx = null; }
    }
    if (ctx && ctx.state === "suspended") ctx.resume();
    unlocked = true;
    for (const name in SOUNDS) if (!SOUNDS[name].loop) load(name);
    applyMusic();
  }
  // À chaque geste de l'utilisateur : on débloque l'audio, et si la musique voulue ne joue pas encore, on réessaie
  function onGesture() {
    unlock();
    if (muted || !wantedMusic) return;
    const el = musicEls.get(wantedMusic);
    if (!el || el.paused) applyMusic();
  }
  for (const evt of ["pointerdown", "pointerup", "click", "touchend", "keydown"]) {
    window.addEventListener(evt, onGesture, { passive: true });
  }
  // Retour sur l'onglet (téléphone verrouillé, etc.) : on relance l'audio
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      for (const el of musicEls.values()) el.pause();
    } else {
      if (ctx && ctx.state === "suspended") ctx.resume();
      applyMusic();
    }
  });

  // ---------- Bouton muet ----------
  function setMuted(v) {
    muted = v;
    try { localStorage.setItem("benwar_muted", v ? "1" : "0"); } catch {}
    refreshButton();
    applyMusic();
  }

  let button = null;
  function refreshButton() {
    if (!button) return;
    button.textContent = muted ? "🔇" : "🔊";
    button.setAttribute("aria-label", muted ? "Activer le son" : "Couper le son");
  }
  function makeButton() {
    const style = document.createElement("style");
    style.textContent =
      "#btnSound{position:fixed;bottom:6px;left:calc(50% + 74px);z-index:50;width:34px;height:28px;padding:0;" +
      "font-size:15px;line-height:1;background:rgba(8,10,24,.75);border:1px solid rgba(255,255,255,.15);" +
      "border-radius:8px;cursor:pointer;color:#fff}";
    document.head.appendChild(style);
    button = document.createElement("button");
    button.id = "btnSound";
    button.type = "button";
    button.addEventListener("click", () => setMuted(!muted));
    document.body.appendChild(button);
    refreshButton();
  }
  if (document.body) makeButton();
  else document.addEventListener("DOMContentLoaded", makeButton);

  // Clic sur n'importe quel bouton du jeu = petit son de clic
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button");
    if (b && b.id !== "btnSound") play("click");
  });

  return { play, music, unlock, isMuted: () => muted };
})();
