// Règles de déplacement PARTAGÉES entre le serveur (Node) et le navigateur.
// Un seul fichier pour les deux : le client peut ainsi prévoir exactement où le serveur
// va placer le joueur (prédiction), sans que les deux versions puissent se désynchroniser.
//
// Le monde a maintenant une hauteur. Un joueur a : x, y (au sol), z (hauteur des pieds), vz (vitesse
// verticale), g (1 = au sol), sl (ticks de glissade restants), sa (direction de la glissade), cd (attente avant
// une nouvelle glissade). Un obstacle a : height (hauteur du DESSUS) et base (hauteur du DESSOUS, 0 par défaut).
// Un toit, c'est donc un obstacle dont on peut atteindre le dessus : marches (<= STEP), caisses + saut...
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); // serveur
  else root.Physics = factory();                                               // navigateur
})(typeof self !== "undefined" ? self : this, function () {
  const SPEED = 3;        // pixels par tick (60 ticks par seconde)
  const HALF = 14;        // demi-côté de la boîte de collision d'un joueur
  const PH = 60;          // hauteur d'un joueur debout
  const SLIDE_PH = 26;    // hauteur pendant la glissade (on passe sous les obstacles hauts de 27+)
  const STEP = 20;        // plus haut qu'un pas : on monte automatiquement (escaliers, trottoirs)
  const GRAV = 0.5;       // gravité par tick
  const JUMP_V = 8;       // vitesse du saut : monte d'environ 60 (caisses de 45-50 : OK, murs de 90 : non)
  const SLIDE_TICKS = 36; // durée d'une glissade
  const SLIDE_BOOST = 0.9; // vitesse de départ : +90 %, qui retombe à la vitesse normale
  const SLIDE_COOLDOWN = 50; // attente avant de pouvoir glisser à nouveau

  const baseOf = (o) => o.base || 0;

  function hitsRect(o, cx, cy, half) {
    return cx + half > o.x && cx - half < o.x + o.w && cy + half > o.y && cy - half < o.y + o.h;
  }

  // Un joueur (pieds en z, hauteur h) est-il bloqué par un obstacle ? Non si le dessus est à portée de pas,
  // ou si le dessous est au-dessus de sa tête (il passe dessous).
  function hitsAnyObstacle(obstacles, cx, cy, half, z = 0, h = PH) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.height > z + STEP && baseOf(o) < z + h && hitsRect(o, cx, cy, half)) return true;
    }
    return false;
  }

  // Hauteur du sol sous (cx, cy) pour un joueur dont les pieds sont en z : le plus haut dessus à portée de pas
  function groundAt(obstacles, cx, cy, half, z) {
    let g = 0;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.height <= z + STEP && o.height > g && hitsRect(o, cx, cy, half)) g = o.height;
    }
    return g;
  }

  // Balle : touche-t-elle un obstacle (en 3D) ?
  function bulletHits(obstacles, x, y, z, r) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (z + r > baseOf(o) && z - r < o.height && hitsRect(o, x, y, r)) return true;
    }
    return false;
  }

  function hitsOthers(pos, others) {
    if (!others) return false;
    const test = (o) => Math.abs(pos.x - o.x) < HALF * 2 && Math.abs(pos.y - o.y) < HALF * 2 &&
      Math.abs((pos.z || 0) - (o.z || 0)) < PH; // un joueur sur un toit ne gêne pas celui d'en dessous
    if (!Array.isArray(others)) return test(others);
    for (let i = 0; i < others.length; i++) if (test(others[i])) return true;
    return false;
  }

  // Remplit les champs verticaux d'un joueur qui n'en a pas encore (apparition)
  function initState(p) {
    p.z = p.z || 0; p.vz = p.vz || 0; p.g = p.g === undefined ? 1 : p.g;
    p.sl = p.sl || 0; p.sa = p.sa || 0; p.cd = p.cd || 0;
    return p;
  }

  const heightOf = (p) => (p.sl > 0 ? SLIDE_PH : PH);

  // Un pas de déplacement (1 tick). `pos` est modifié sur place.
  // mx, my entre -1 et 1 ; jump et crouch : touches saut et glissade (maintenues).
  function movePlayer(pos, mx, my, obstacles, other, jump, crouch) {
    if (pos.z === undefined || pos.g === undefined) initState(pos);
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; } // pas plus vite en diagonale

    if (pos.cd > 0) pos.cd--;

    // --- Glissade : démarre en courant au sol, direction verrouillée, vitesse qui retombe ---
    if (crouch && pos.g && pos.sl <= 0 && pos.cd <= 0 && len > 0.3) {
      pos.sl = SLIDE_TICKS;
      pos.sa = Math.atan2(my, mx);
    }
    let speed = SPEED;
    if (pos.sl > 0) {
      mx = Math.cos(pos.sa);
      my = Math.sin(pos.sa);
      speed = SPEED * (1 + SLIDE_BOOST * (pos.sl / SLIDE_TICKS));
      const wantEnd = !crouch || pos.sl <= 1 || !pos.g;
      // On ne se relève pas sous un obstacle bas : la glissade continue tant qu'il n'y a pas la place
      if (wantEnd && !hitsAnyObstacle(obstacles, pos.x, pos.y, HALF, pos.z, PH)) {
        pos.sl = 0;
        pos.cd = SLIDE_COOLDOWN;
      } else if (!wantEnd) pos.sl--;
    }

    // --- Saut (on peut sauter hors d'une glissade) ---
    if (jump && pos.g && !hitsAnyObstacle(obstacles, pos.x, pos.y, HALF, pos.z + JUMP_V, PH)) {
      pos.vz = JUMP_V;
      pos.g = 0;
      if (pos.sl > 0) { pos.sl = 0; pos.cd = SLIDE_COOLDOWN; }
    }

    // --- Horizontal : axe X puis axe Y séparément, pour glisser le long des murs ---
    const h = heightOf(pos);
    const blocked = () => hitsAnyObstacle(obstacles, pos.x, pos.y, HALF, pos.z, h) || hitsOthers(pos, other);
    const dx = mx * speed;
    const dy = my * speed;
    pos.x += dx;
    if (blocked()) { pos.x -= dx; if (pos.sl > 0) pos.sl = 0; }
    pos.y += dy;
    if (blocked()) { pos.y -= dy; if (pos.sl > 0) pos.sl = 0; }

    // --- Vertical ---
    const gr = groundAt(obstacles, pos.x, pos.y, HALF, pos.z);
    if (pos.g) {
      if (pos.z - gr <= STEP) pos.z = gr;       // marche montante ou descendante : on reste collé au sol
      else { pos.g = 0; pos.vz = 0; }           // le sol a disparu (bord de toit) : on tombe
    }
    if (!pos.g) {
      pos.vz -= GRAV;
      let nz = pos.z + pos.vz;
      if (pos.vz > 0) { // plafond : on se cogne la tête
        for (let i = 0; i < obstacles.length; i++) {
          const o = obstacles[i];
          const b = baseOf(o);
          if (b >= pos.z + h - 0.5 && b < nz + h && hitsRect(o, pos.x, pos.y, HALF)) { nz = b - h; pos.vz = 0; }
        }
      }
      if (nz <= gr) { pos.z = gr; pos.vz = 0; pos.g = 1; }
      else pos.z = nz;
    }
  }

  // Réconciliation : on part de l'état confirmé par le serveur (serverPos, qui a déjà appliqué les commandes
  // jusqu'au numéro `ack`), puis on rejoue les commandes que le serveur n'a pas encore vues.
  function reconcile(serverPos, ack, history, obstacles, other) {
    const pending = history.filter((h) => h.s > ack);
    const pos = initState({
      x: serverPos.x, y: serverPos.y, z: serverPos.z, vz: serverPos.vz, g: serverPos.g,
      sl: serverPos.sl, sa: serverPos.sa, cd: serverPos.cd,
    });
    for (const h of pending) movePlayer(pos, h.mx, h.my, obstacles, other, h.j, h.c);
    return { pending, pos };
  }

  return {
    SPEED, HALF, PH, SLIDE_PH, STEP, GRAV, JUMP_V, SLIDE_TICKS,
    hitsRect, hitsAnyObstacle, groundAt, bulletHits, initState, heightOf, movePlayer, reconcile,
  };
});
