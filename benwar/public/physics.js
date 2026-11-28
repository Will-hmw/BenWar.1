// Règles de déplacement PARTAGÉES entre le serveur (Node) et le navigateur.
// Un seul fichier pour les deux : le client peut ainsi prévoir exactement où le serveur
// va placer le joueur (prédiction), sans que les deux versions puissent se désynchroniser.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); // serveur
  else root.Physics = factory();                                               // navigateur
})(typeof self !== "undefined" ? self : this, function () {
  const SPEED = 3; // pixels par tick (60 ticks par seconde)
  const HALF = 14; // demi-côté de la boîte de collision d'un joueur

  function hitsRect(o, cx, cy, half) {
    return cx + half > o.x && cx - half < o.x + o.w && cy + half > o.y && cy - half < o.y + o.h;
  }

  function hitsAnyObstacle(obstacles, cx, cy, half) {
    for (let i = 0; i < obstacles.length; i++) {
      if (hitsRect(obstacles[i], cx, cy, half)) return true;
    }
    return false;
  }

  // `others` peut être un seul joueur ({ x, y }), une liste de joueurs, ou rien.
  function hitsOthers(pos, others) {
    if (!others) return false;
    if (!Array.isArray(others)) {
      return Math.abs(pos.x - others.x) < HALF * 2 && Math.abs(pos.y - others.y) < HALF * 2;
    }
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (Math.abs(pos.x - o.x) < HALF * 2 && Math.abs(pos.y - o.y) < HALF * 2) return true;
    }
    return false;
  }

  // Un pas de déplacement (1 tick). `pos` ({x, y}) est modifié sur place.
  // `other` : un autre joueur, une LISTE d'autres joueurs (salles à plusieurs), ou rien.
  // mx et my sont entre -1 et 1.
  function movePlayer(pos, mx, my, obstacles, other) {
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; } // pas plus vite en diagonale

    const blocked = () => hitsAnyObstacle(obstacles, pos.x, pos.y, HALF) || hitsOthers(pos, other);

    // Axe X puis axe Y séparément, pour glisser le long des murs
    const dx = mx * SPEED;
    const dy = my * SPEED;
    pos.x += dx;
    if (blocked()) pos.x -= dx;
    pos.y += dy;
    if (blocked()) pos.y -= dy;
  }

  // Réconciliation : on part de la position confirmée par le serveur (serverPos, qui a déjà
  // appliqué les commandes jusqu'au numéro `ack`), puis on rejoue les commandes que le serveur
  // n'a pas encore vues. Renvoie { pending, pos } : les commandes en attente et la position prévue.
  function reconcile(serverPos, ack, history, obstacles, other) {
    const pending = history.filter((h) => h.s > ack);
    const pos = { x: serverPos.x, y: serverPos.y };
    for (const h of pending) movePlayer(pos, h.mx, h.my, obstacles, other);
    return { pending, pos };
  }

  return { SPEED, HALF, hitsRect, hitsAnyObstacle, movePlayer, reconcile };
});
