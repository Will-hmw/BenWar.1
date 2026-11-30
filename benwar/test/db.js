// Test de la base de données sur SQLite (fichier temporaire, supprimé à la fin). Lancer : node test/db.js
// PostgreSQL n'est PAS testé ici : ce test force le mode SQLite.
delete process.env.DATABASE_URL;
const fs = require("fs");
const os = require("os");
const path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "benwar-db-"));
process.env.DATA_DIR = dir;
const db = require("../server/db");

let fails = 0, total = 0;
const ok = (cond, label, info = "") => {
  total++;
  if (!cond) fails++;
  console.log(`  ${cond ? "ok  " : "ECHEC"} ${label}${info ? "  (" + info + ")" : ""}`);
};

(async () => {
  ok(db.usePostgres === false, "mode SQLite actif");
  await db.init();
  await db.init(); // relancer ne doit rien casser (tables déjà là)
  ok(true, "init() deux fois de suite sans erreur");

  const a = await db.createUser("Alice", "hashA");
  const b = await db.createUser("Bob", "hashB");
  ok(a.id !== b.id && Number.isInteger(a.id), "création de deux joueurs", `ids ${a.id}, ${b.id}`);
  let dup = null;
  try { await db.createUser("Alice", "x"); } catch (e) { dup = e; }
  ok(dup && db.isUniqueViolation(dup), "pseudo déjà pris détecté", dup && dup.message);
  const found = await db.getUserByName("aLiCe");
  ok(found && found.id === a.id && found.passHash === "hashA", "recherche insensible à la casse");
  ok((await db.getUserByName("inconnu")) === null, "pseudo inconnu : null");

  await db.createSession("tok1", a.id, Date.now() + 60000);
  await db.createSession("tok2", a.id, Date.now() - 1000);
  ok((await db.getSessionUser("tok1")).name === "Alice", "session valide");
  ok((await db.getSessionUser("tok2")) === null, "session expirée refusée");
  await db.deleteSession("tok1");
  ok((await db.getSessionUser("tok1")) === null, "déconnexion supprime la session");

  await db.saveMatch({ p1Id: a.id, p2Id: b.id, p1Score: 3, p2Score: 1, winnerId: a.id, forfeit: false, duration: 120 });
  await db.saveMatch({ p1Id: b.id, p2Id: a.id, p1Score: 3, p2Score: 2, winnerId: b.id, forfeit: true, duration: 90 });
  const ha = await db.getHistory(a.id);
  ok(ha.length === 2, "historique : 2 parties", String(ha.length));
  ok(ha[0].opponent === "Bob" && ha[0].won === false && ha[0].myScore === 2 && ha[0].forfeit === true, "vue du joueur 2 : scores inversés, forfait");
  ok(ha[1].won === true && ha[1].myScore === 3, "vue du joueur 1");
  const da = await db.getDashboard(a.id);
  ok(da.stats && da.opponents.length === 1 && da.matches.length === 2, "tableau de bord duel", JSON.stringify(da.stats));

  await db.saveArenaMatch({ mode: "team", seconds: 300, count: 4, players: [
    { userId: a.id, team: 0, kills: 7, deaths: 2, rank: 1, won: true },
    { userId: b.id, team: 1, kills: 3, deaths: 5, rank: 2, won: false },
  ] });
  await db.saveArenaMatch({ mode: "ffa", seconds: 200, count: 3, players: [
    { userId: a.id, team: 0, kills: 4, deaths: 0, rank: 2, won: false },
  ] });
  const ar = await db.getArenaDashboard(a.id);
  ok(ar.stats.played === 2 && ar.stats.wins === 1 && ar.stats.kills === 11 && ar.stats.deaths === 2 && ar.stats.bestKills === 7, "stats de salle", JSON.stringify(ar.stats));
  ok(ar.stats.ratio === 5.5, "ratio K/D", String(ar.stats.ratio));
  ok(ar.matches.length === 2, "dernières parties de salle");
  const ar0 = await db.getArenaDashboard(99999);
  ok(ar0.stats.played === 0 && ar0.stats.ratio === 0, "joueur sans partie : zéros, pas de division par 0");

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `\n${fails} échec(s) sur ${total}` : `\nTout est bon sur ${total} vérifications.`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("ERREUR", e); process.exit(1); });
