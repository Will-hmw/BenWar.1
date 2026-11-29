const db = require("./db");
const { Room, WINS_TO_WIN } = require("./room");
const { Arena, MAX_PLAYERS } = require("./arena");
const { getMap, DUEL_LIST, DUEL_MAP } = require("./map");

const CHALLENGE_SECONDS = 30; // temps laissé pour accepter un défi
const INVITE_SECONDS = 30;    // temps laissé pour accepter une invitation dans une salle

// Le salon sait qui est en ligne, gère les défis, et crée les matchs.
// Chaque connexion `ws` porte : ws.user ({ id, name }), ws.room, ws.slot,
// ws.outgoing (défi envoyé), ws.incoming (défi reçu) et ws.invite (invitation de salle reçue).
class Lobby {
  constructor() {
    this.clients = new Map();    // id du joueur -> ws
    this.rooms = new Set();      // matchs en cours
    this.challenges = new Map(); // id du défi -> { id, from, to, timer }
    this.nextChallengeId = 1;
    this.arenas = new Map();     // id de la salle -> Arena (salles à plusieurs joueurs)
    this.nextArenaId = 1;
    this.invites = new Map();    // id de l'invitation -> { id, from, to, arena, timer }
    this.nextInviteId = 1;
  }

  send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  // free = peut être défié, busy = a déjà un défi en cours, playing = en match, inroom = dans une salle
  status(ws) {
    if (ws.room) return "playing";
    if (ws.arena) return "inroom";
    if (ws.incoming || ws.outgoing || ws.invite) return "busy";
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
    if (!Number.isInteger(ws.avatar)) ws.avatar = ws.user.id % 4; // look du personnage (le client envoie son choix)
    ws.arena = null; // salle à plusieurs joueurs
    ws.pid = 0;      // mon numéro dans cette salle
    ws.outgoing = null;
    ws.incoming = null;
    ws.invite = null; // invitation reçue pour rejoindre une salle (id)
    this.clients.set(ws.user.id, ws);

    this.send(ws, { t: "hello", me: ws.user });
    this.broadcastOnline();
  }

  dropClient(ws) {
    if (ws.dropped) return;
    ws.dropped = true;

    this.cancelChallengesOf(ws, "unavailable");
    this.cancelInvitesOf(ws);
    if (ws.room) this.leaveMatch(ws);
    if (ws.arena) this.leaveArena(ws);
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
    const rooms = [...this.arenas.values()].map((a) => a.summary());
    for (const ws of this.clients.values()) {
      if (ws.room) continue; // en duel : pas besoin de la liste
      this.send(ws, { t: "online", players }); // les joueurs d'une salle la reçoivent aussi : ils peuvent inviter
      if (ws.arena) continue;                  // mais la liste des salles ne sert qu'au salon
      this.send(ws, { t: "rooms", rooms });
    }
  }

  // ---------- Défis ----------
  // mapId : la carte du duel, choisie par le joueur qui défie
  challenge(ws, toId, mapId) {
    if (ws.room || ws.arena || ws.incoming || ws.outgoing || ws.invite) {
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
    const map = getMap(DUEL_LIST.includes(mapId) ? mapId : DUEL_MAP);
    this.challenges.set(id, { id, from: ws, to: target, timer, map: map.id });
    ws.outgoing = id;
    target.incoming = id;

    this.send(target, {
      t: "challenged", id, from: ws.user, seconds: CHALLENGE_SECONDS, goal: WINS_TO_WIN, map: map.name,
    });
    this.send(ws, { t: "challenge_sent", id, to: target.user, seconds: CHALLENGE_SECONDS, map: map.name });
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
    this.startMatch(ch.from, ch.to, ch.map);
  }

  cancel(ws, id) {
    const ch = this.challenges.get(id);
    if (ch && ch.from === ws) this.endChallenge(id, "cancelled");
  }

  // ---------- Matchs ----------
  startMatch(a, b, mapId) {
    const room = new Room(
      [a, b].map((ws) => ({ ws, userId: ws.user.id, name: ws.user.name })),
      (result) => this.recordMatch(room, result),
      mapId
    );
    a.room = room; a.slot = 0; // le joueur qui défie est rouge
    b.room = room; b.slot = 1; // le joueur défié est bleu
    this.rooms.add(room);

    this.send(a, { t: "joined", slot: 0, map: room.map.id });
    this.send(b, { t: "joined", slot: 1, map: room.map.id });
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

  // ---------- Salles à plusieurs joueurs ----------
  // Envoie à chaque joueur de la salle son état (liste des joueurs, équipes, chef...)
  pushArena(arena) {
    for (const p of arena.players.values()) this.send(p.ws, arena.info(p));
    this.broadcastOnline(); // met à jour la liste des salles du salon
  }

  canEnterArena(ws) {
    if (ws.room || ws.arena || ws.incoming || ws.outgoing || ws.invite) {
      this.send(ws, { t: "notice", message: "Termine d’abord ton défi ou ta partie en cours." });
      return false;
    }
    return true;
  }

  createArena(ws, mode, mapId) {
    if (!this.canEnterArena(ws)) return;
    const arena = new Arena(this.nextArenaId++, mode, {
      onChange: (a) => this.pushArena(a),
      onFinish: (result) => this.recordArena(result),
    }, mapId);
    this.arenas.set(arena.id, arena);
    this.enterArena(ws, arena);
  }

  joinArena(ws, id) {
    if (!this.canEnterArena(ws)) return;
    const arena = this.arenas.get(id);
    if (!arena) return this.send(ws, { t: "notice", message: "Cette salle n’existe plus." });
    if (arena.phase === "finished") {
      return this.send(ws, { t: "notice", message: "La partie se termine : réessaie dans quelques secondes." });
    }
    if (arena.size >= MAX_PLAYERS) return this.send(ws, { t: "notice", message: "Cette salle est pleine." });
    this.enterArena(ws, arena);
  }

  enterArena(ws, arena) {
    const p = arena.addPlayer(ws);
    if (!p) return this.send(ws, { t: "notice", message: "Cette salle est pleine." });
    ws.arena = arena;
    ws.pid = p.id;
    this.pushArena(arena);
  }

  leaveArena(ws) {
    const arena = ws.arena;
    if (!arena) return;
    this.cancelInvitesFrom(ws); // les invitations que j'avais envoyées n'ont plus de salle où mener
    ws.arena = null;
    const pid = ws.pid;
    ws.pid = 0;
    arena.removePlayer(pid);
    this.send(ws, { t: "room_left" });

    if (arena.size === 0) this.arenas.delete(arena.id);
    else this.pushArena(arena);
    this.broadcastOnline();
  }

  // Le chef de la salle choisit la carte (avant de lancer la partie, donc avant ou pendant les invitations)
  setArenaMap(ws, mapId) {
    const arena = ws.arena;
    if (!arena) return;
    if (arena.hostId !== ws.pid) {
      return this.send(ws, { t: "notice", message: "Seul le chef de la salle peut choisir la carte." });
    }
    if (!arena.setMap(String(mapId))) {
      return this.send(ws, { t: "notice", message: "Impossible de changer la carte maintenant." });
    }
    this.pushArena(arena);
  }

  setArenaTeam(ws, team) {
    if (!ws.arena) return;
    if (!ws.arena.setTeam(ws.pid, team)) {
      return this.send(ws, { t: "notice", message: "Impossible de changer d’équipe (équipe pleine ou partie lancée)." });
    }
    this.pushArena(ws.arena);
  }

  startArena(ws) {
    const arena = ws.arena;
    if (!arena) return;
    if (arena.hostId !== ws.pid) {
      return this.send(ws, { t: "notice", message: "Seul le chef de la salle peut lancer la partie." });
    }
    if (!arena.start()) {
      const why = arena.phase !== "waiting"
        ? "La partie est déjà lancée."
        : arena.mode === "team"
          ? "Il faut au moins un joueur dans chaque équipe."
          : "Il faut au moins 2 joueurs.";
      return this.send(ws, { t: "notice", message: why });
    }
    this.pushArena(arena);
  }

  // ---------- Invitations dans une salle ----------
  // Tout joueur présent dans une salle peut inviter un joueur en ligne disponible, tant qu'il reste de la place.
  invite(ws, toId) {
    const arena = ws.arena;
    if (!arena) {
      return this.send(ws, { t: "notice", message: "Tu dois être dans une salle pour inviter un joueur." });
    }
    if (arena.phase === "finished") {
      return this.send(ws, { t: "notice", message: "La partie se termine : réessaie dans quelques secondes." });
    }
    if (arena.size >= MAX_PLAYERS) {
      return this.send(ws, { t: "notice", message: "La salle est pleine." });
    }

    const target = this.clients.get(toId);
    if (!target || target === ws) {
      return this.send(ws, { t: "notice", message: "Ce joueur n’est plus en ligne." });
    }
    if (this.status(target) !== "free") {
      return this.send(ws, { t: "notice", message: `${target.user.name} n’est pas disponible.` });
    }

    const id = this.nextInviteId++;
    const timer = setTimeout(() => this.endInvite(id, "expired"), INVITE_SECONDS * 1000);
    this.invites.set(id, { id, from: ws, to: target, arena, timer });
    target.invite = id;

    this.send(target, {
      t: "invited", id, from: ws.user, mode: arena.mode, map: arena.map.name, n: arena.size, max: MAX_PLAYERS, seconds: INVITE_SECONDS,
    });
    this.send(ws, { t: "notice", message: `Invitation envoyée à ${target.user.name}.` });
    this.broadcastOnline(); // la personne invitée passe en « Occupé » pour tout le monde
  }

  // Termine une invitation sans que le joueur rejoigne la salle.
  // reason : declined, expired, unavailable (l'invité a disparu), cancelled (l'inviteur est parti)
  endInvite(id, reason) {
    const inv = this.invites.get(id);
    if (!inv) return;
    clearTimeout(inv.timer);
    this.invites.delete(id);
    inv.to.invite = null;

    this.send(inv.to, { t: "invite_end", id, reason, name: inv.from.user.name });
    const text = {
      declined: `${inv.to.user.name} a refusé ton invitation.`,
      expired: `${inv.to.user.name} n’a pas répondu à ton invitation.`,
      unavailable: `${inv.to.user.name} n’est plus disponible.`,
    }[reason];
    if (text) this.send(inv.from, { t: "notice", message: text });
    this.broadcastOnline();
  }

  respondInvite(ws, id, accept) {
    const inv = this.invites.get(id);
    if (!inv || inv.to !== ws) return; // seul le joueur invité peut répondre
    if (!accept) return this.endInvite(id, "declined");

    const { arena, from } = inv;
    clearTimeout(inv.timer);
    this.invites.delete(id);
    ws.invite = null;

    // La salle a pu se remplir ou se terminer pendant que l'invité réfléchissait
    if (this.arenas.get(arena.id) !== arena || arena.phase === "finished" || arena.size >= MAX_PLAYERS) {
      this.send(ws, { t: "invite_end", id, reason: "full", name: from.user.name });
      return this.broadcastOnline();
    }

    this.joinArena(ws, arena.id);
    if (ws.arena === arena) {
      this.send(from, { t: "notice", message: `${ws.user.name} a rejoint ta salle.` });
    }
  }

  // Annule les invitations que ce joueur a envoyées (il quitte la salle)
  cancelInvitesFrom(ws) {
    for (const inv of [...this.invites.values()]) {
      if (inv.from === ws) this.endInvite(inv.id, "cancelled");
    }
  }

  // Annule toutes les invitations liées à ce joueur (il se déconnecte)
  cancelInvitesOf(ws) {
    for (const inv of [...this.invites.values()]) {
      if (inv.from === ws) this.endInvite(inv.id, "cancelled");
      else if (inv.to === ws) this.endInvite(inv.id, "unavailable");
    }
  }

  // Écrit le résultat de la partie dans l'historique de chaque joueur
  recordArena(result) {
    db.saveArenaMatch(result).catch((err) => console.error("Impossible d’enregistrer la partie en salle :", err));
  }

  // ---------- Boucle de jeu (appelée par index.js) ----------
  tick() {
    for (const room of this.rooms) room.tick();
    for (const arena of this.arenas.values()) arena.tick();
  }

  // Envoie l'état de chaque match à ses joueurs, et ferme les matchs terminés
  sendStates() {
    for (const room of this.rooms) {
      const snapshot = room.snapshot();
      for (const p of room.slots) {
        if (!p.gone && p.ws.readyState === 1 && p.ws.bufferedAmount < 65536) p.ws.send(snapshot);
      }
    }

    for (const arena of this.arenas.values()) {
      if (arena.phase === "waiting") continue;
      const snapshot = arena.snapshot();
      for (const p of arena.players.values()) {
        if (p.ws.readyState === 1 && p.ws.bufferedAmount < 65536) p.ws.send(snapshot);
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
