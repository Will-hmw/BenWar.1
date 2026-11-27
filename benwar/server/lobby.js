const db = require("./db");
const { Room, WINS_TO_WIN } = require("./room");

const CHALLENGE_SECONDS = 30; // temps laissé pour accepter un défi

// Le salon sait qui est en ligne, gère les défis, et crée les matchs.
// Chaque connexion `ws` porte : ws.user ({ id, name }), ws.room, ws.slot,
// ws.outgoing (défi envoyé) et ws.incoming (défi reçu).
class Lobby {
  constructor() {
    this.clients = new Map();    // id du joueur -> ws
    this.rooms = new Set();      // matchs en cours
    this.challenges = new Map(); // id du défi -> { id, from, to, timer }
    this.nextChallengeId = 1;
  }

  send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  // free = peut être défié, busy = a déjà un défi en cours, playing = en match
  status(ws) {
    if (ws.room) return "playing";
    if (ws.incoming || ws.outgoing) return "busy";
    return "free";
  }

  // ---------- Joueurs en ligne ----------
  addClient(ws) {
    // Un seul appareil par compte : la nouvelle connexion remplace l'ancienne
    const old = this.clients.get(ws.user.id);
    if (old) {
      this.send(old, { t: "replaced" });
      this.dropClient(old);
      old.close(4002);
    }

    ws.room = null;
    ws.slot = -1;
    ws.outgoing = null;
    ws.incoming = null;
    this.clients.set(ws.user.id, ws);

    this.send(ws, { t: "hello", me: ws.user });
    this.broadcastOnline();
  }

  dropClient(ws) {
    if (ws.dropped) return;
    ws.dropped = true;

    this.cancelChallengesOf(ws, "unavailable");
    if (ws.room) this.leaveMatch(ws);
    if (this.clients.get(ws.user.id) === ws) this.clients.delete(ws.user.id);
    this.broadcastOnline();
  }

  // Envoie la liste des joueurs en ligne à tous ceux qui sont dans le salon
  broadcastOnline() {
    const players = [...this.clients.values()].map((ws) => ({
      id: ws.user.id,
      name: ws.user.name,
      status: this.status(ws),
    }));
    for (const ws of this.clients.values()) {
      if (!ws.room) this.send(ws, { t: "online", players });
    }
  }

  // ---------- Défis ----------
  challenge(ws, toId) {
    if (ws.room || ws.incoming || ws.outgoing) {
      return this.send(ws, { t: "notice", message: "Tu as déjà un défi en cours." });
    }

    const target = this.clients.get(toId);
    if (!target || target === ws) {
      return this.send(ws, { t: "notice", message: "Ce joueur n’est plus en ligne." });
    }
    if (this.status(target) !== "free") {
      return this.send(ws, { t: "notice", message: `${target.user.name} n’est pas disponible.` });
    }

    const id = this.nextChallengeId++;
    const timer = setTimeout(() => this.endChallenge(id, "expired"), CHALLENGE_SECONDS * 1000);
    this.challenges.set(id, { id, from: ws, to: target, timer });
    ws.outgoing = id;
    target.incoming = id;

    this.send(target, {
      t: "challenged", id, from: ws.user, seconds: CHALLENGE_SECONDS, goal: WINS_TO_WIN,
    });
    this.send(ws, { t: "challenge_sent", id, to: target.user, seconds: CHALLENGE_SECONDS });
    this.broadcastOnline();
  }

  // Termine un défi sans lancer de match. reason : declined, cancelled, expired, unavailable
  endChallenge(id, reason) {
    const ch = this.challenges.get(id);
    if (!ch) return;
    clearTimeout(ch.timer);
    this.challenges.delete(id);
    ch.from.outgoing = null;
    ch.to.incoming = null;

    this.send(ch.from, { t: "challenge_end", id, reason, name: ch.to.user.name });
    this.send(ch.to, { t: "challenge_end", id, reason, name: ch.from.user.name });
    this.broadcastOnline();
  }

  cancelChallengesOf(ws, reason) {
    if (ws.outgoing) this.endChallenge(ws.outgoing, reason);
    if (ws.incoming) this.endChallenge(ws.incoming, reason);
  }

  respond(ws, id, accept) {
    const ch = this.challenges.get(id);
    if (!ch || ch.to !== ws) return; // seul le joueur défié peut répondre

    if (!accept) return this.endChallenge(id, "declined");

    clearTimeout(ch.timer);
    this.challenges.delete(id);
    ch.from.outgoing = null;
    ch.to.incoming = null;
    this.startMatch(ch.from, ch.to);
  }

  cancel(ws, id) {
    const ch = this.challenges.get(id);
    if (ch && ch.from === ws) this.endChallenge(id, "cancelled");
  }

  // ---------- Matchs ----------
  startMatch(a, b) {
    const room = new Room(
      [a, b].map((ws) => ({ ws, userId: ws.user.id, name: ws.user.name })),
      (result) => this.recordMatch(room, result)
    );
    a.room = room; a.slot = 0; // le joueur qui défie est rouge
    b.room = room; b.slot = 1; // le joueur défié est bleu
    this.rooms.add(room);

    this.send(a, { t: "joined", slot: 0 });
    this.send(b, { t: "joined", slot: 1 });
    this.broadcastOnline();
  }

  // Écrit le résultat dans l'historique des deux joueurs
  recordMatch(room, result) {
    const [p0, p1] = room.slots;
    // saveMatch est asynchrone : on N'ATTEND PAS sa fin, pour ne jamais ralentir la boucle de jeu.
    // Il réessaie lui-même plusieurs fois ; si tout échoue, on écrit l'erreur dans les logs.
    db.saveMatch({
      p1Id: p0.userId,
      p2Id: p1.userId,
      p1Score: result.scores[0],
      p2Score: result.scores[1],
      winnerId: room.slots[result.winnerSlot].userId,
      forfeit: result.forfeit,
      duration: result.seconds,
    }).catch((err) => console.error("Impossible d’enregistrer le match :", err));
  }

  // Bouton « Annuler la partie » pendant le décompte de départ.
  // Rien n'est enregistré : les deux joueurs reviennent au salon.
  cancelMatch(ws) {
    const room = ws.room;
    if (!room) return;
    if (room.phase !== "starting") {
      return this.send(ws, { t: "notice", message: "Trop tard : la partie a déjà commencé." });
    }
    this.abortStart(ws);
  }

  abortStart(ws) {
    const room = ws.room;
    const slot = ws.slot;
    const other = room.slots[1 - slot];
    if (!room.cancel(slot)) return;

    ws.room = null;
    ws.slot = -1;
    this.send(ws, { t: "match_end", reason: "cancelled_self" });

    if (!other.gone && other.ws.room === room) {
      other.gone = true;
      other.ws.room = null;
      other.ws.slot = -1;
      this.send(other.ws, { t: "match_end", reason: "cancelled", by: room.slots[slot].name });
    }
    this.rooms.delete(room);
    this.broadcastOnline();
  }

  // Un joueur quitte son match (bouton Quitter, retour au salon, ou connexion perdue)
  leaveMatch(ws) {
    const room = ws.room;
    if (!room) return;

    // Pendant le décompte de départ, partir = annuler : aucune défaite n'est enregistrée
    if (room.phase === "starting") return this.abortStart(ws);

    room.leave(ws.slot);
    ws.room = null;
    ws.slot = -1;
    this.send(ws, { t: "match_end" });

    if (room.slots.every((p) => p.gone)) this.rooms.delete(room);
    this.broadcastOnline();
  }

  // ---------- Boucle de jeu (appelée par index.js) ----------
  tick() {
    for (const room of this.rooms) room.tick();
  }

  // Envoie l'état de chaque match à ses joueurs, et ferme les matchs terminés
  sendStates() {
    for (const room of this.rooms) {
      const snapshot = room.snapshot();
      for (const p of room.slots) {
        if (!p.gone && p.ws.readyState === 1 && p.ws.bufferedAmount < 65536) p.ws.send(snapshot);
      }
    }

    let changed = false;
    for (const room of this.rooms) {
      if (!room.closed) continue;
      for (const p of room.slots) {
        if (p.gone) continue;
        p.ws.room = null;
        p.ws.slot = -1;
        this.send(p.ws, { t: "match_end" });
      }
      this.rooms.delete(room);
      changed = true;
    }
    if (changed) this.broadcastOnline();
  }
}

module.exports = { Lobby };
