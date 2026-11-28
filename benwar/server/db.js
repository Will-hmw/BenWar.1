const fs = require("fs");
const path = require("path");

// Deux moteurs, une seule interface :
//  - DATABASE_URL défini  -> PostgreSQL (Neon, Render Postgres...). C'est le mode « en ligne » :
//    les données vivent hors du serveur, donc elles survivent aux redémarrages et aux redéploiements.
//  - DATABASE_URL absent  -> SQLite local dans data/ (rien à installer, pratique pour développer).
// Toutes les fonctions exportées sont ASYNCHRONES (Postgres l'impose), même en mode SQLite.
const DATABASE_URL = process.env.DATABASE_URL || "";
const usePostgres = DATABASE_URL !== "";

let query; // async (sql, params) -> tableau de lignes. Les paramètres s'écrivent $1, $2, ... dans l'ordre.
let exec;  // async (sql) -> exécute un script SQL (création des tables)

if (usePostgres) {
  const { Pool, types } = require("pg");

  // Les dates sont des millisecondes (Date.now()) : ça dépasse un entier 32 bits, donc BIGINT.
  // pg renvoie les BIGINT sous forme de texte : on les reconvertit en nombres.
  types.setTypeParser(20, (v) => Number(v));

  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL);
  const pool = new Pool({
    connectionString: DATABASE_URL,
    // Neon impose SSL. Si l'URL contient déjà sslmode=..., c'est elle qui décide.
    ssl: isLocal || /sslmode=/.test(DATABASE_URL) ? undefined : { rejectUnauthorized: true },
    max: 5,                         // peu de connexions : suffisant pour ce jeu, et ménage l'offre gratuite
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000, // Neon met quelques secondes à se réveiller après une pause
    keepAlive: true,
  });

  // Neon coupe les connexions inactives : sans cet écouteur, l'erreur ferait planter tout le serveur.
  pool.on("error", (err) => console.error("Connexion inactive à la base perdue (sans gravité) :", err.message));

  const TRANSIENT = /Connection terminated|ECONNRESET|ETIMEDOUT|EPIPE|server closed the connection/i;
  query = async (sql, params = []) => {
    try {
      return (await pool.query(sql, params)).rows;
    } catch (err) {
      // Une connexion du pool a pu être coupée pendant la pause de Neon : on réessaie UNE fois
      if (!TRANSIENT.test(String(err.message)) && !TRANSIENT.test(String(err.code))) throw err;
      return (await pool.query(sql, params)).rows;
    }
  };
  exec = async (sql) => {
    await pool.query(sql);
  };
} else {
  // SQLite intégré à Node 22.13+, rien à installer. Chargé seulement ici : en ligne, Node n'en a pas besoin.
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    console.error(`BenWar demande Node 22.13 ou plus récent (tu as ${process.version}).`);
    console.error("Installe une version récente sur https://nodejs.org puis relance : npm start");
    process.exit(1);
  }

  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const sqlite = new DatabaseSync(path.join(DATA_DIR, "benwar.db"));

  const prepared = new Map();
  query = async (sql, params = []) => {
    let stmt = prepared.get(sql);
    if (!stmt) {
      // SQLite écrit les paramètres « ? » : on traduit $1, $2... (chacun utilisé une fois, dans l'ordre)
      stmt = sqlite.prepare(sql.replace(/\$\d+/g, "?"));
      prepared.set(sql, stmt);
    }
    return stmt.all(...params);
  };
  exec = async (sql) => {
    sqlite.exec(sql);
  };
}

// ---------- Création des tables ----------
const SCHEMA_POSTGRES = `
  CREATE TABLE IF NOT EXISTS users (
    id         SERIAL PRIMARY KEY,
    username   TEXT NOT NULL,
    pass_hash  TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  -- Pseudo unique sans tenir compte des majuscules (équivalent de COLLATE NOCASE de SQLite)
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (lower(username));

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    expires_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id         SERIAL PRIMARY KEY,
    p1_id      INTEGER NOT NULL REFERENCES users(id),
    p2_id      INTEGER NOT NULL REFERENCES users(id),
    p1_score   INTEGER NOT NULL,
    p2_score   INTEGER NOT NULL,
    winner_id  INTEGER NOT NULL REFERENCES users(id),
    forfeit    INTEGER NOT NULL DEFAULT 0,
    duration   INTEGER NOT NULL DEFAULT 0,
    played_at  BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_matches_p1 ON matches(p1_id, played_at);
  CREATE INDEX IF NOT EXISTS idx_matches_p2 ON matches(p2_id, played_at);

  -- Parties en salle (mêlée générale ou équipes) : une ligne par joueur et par partie
  CREATE TABLE IF NOT EXISTS arena_results (
    id        SERIAL PRIMARY KEY,
    game_key  TEXT NOT NULL,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    mode      TEXT NOT NULL,
    team      INTEGER NOT NULL,
    kills     INTEGER NOT NULL,
    deaths    INTEGER NOT NULL,
    rank      INTEGER NOT NULL,
    won       INTEGER NOT NULL,
    players   INTEGER NOT NULL,
    duration  INTEGER NOT NULL DEFAULT 0,
    played_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_arena_user ON arena_results(user_id, played_at);
`;

// Identique à l'ancienne base : un fichier SQLite déjà créé continue de fonctionner
const SCHEMA_SQLITE = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY,
    username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash  TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id         INTEGER PRIMARY KEY,
    p1_id      INTEGER NOT NULL REFERENCES users(id),
    p2_id      INTEGER NOT NULL REFERENCES users(id),
    p1_score   INTEGER NOT NULL,
    p2_score   INTEGER NOT NULL,
    winner_id  INTEGER NOT NULL REFERENCES users(id),
    forfeit    INTEGER NOT NULL DEFAULT 0,
    duration   INTEGER NOT NULL DEFAULT 0,
    played_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_matches_p1 ON matches(p1_id, played_at);
  CREATE INDEX IF NOT EXISTS idx_matches_p2 ON matches(p2_id, played_at);

  CREATE TABLE IF NOT EXISTS arena_results (
    id        INTEGER PRIMARY KEY,
    game_key  TEXT NOT NULL,
    user_id   INTEGER NOT NULL REFERENCES users(id),
    mode      TEXT NOT NULL,
    team      INTEGER NOT NULL,
    kills     INTEGER NOT NULL,
    deaths    INTEGER NOT NULL,
    rank      INTEGER NOT NULL,
    won       INTEGER NOT NULL,
    players   INTEGER NOT NULL,
    duration  INTEGER NOT NULL DEFAULT 0,
    played_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_arena_user ON arena_results(user_id, played_at);
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cleanupSessions() {
  await query("DELETE FROM sessions WHERE expires_at < $1", [Date.now()]);
}

// À appeler UNE fois au démarrage, avant d'ouvrir le serveur.
// Quelques essais : la base Neon peut mettre un moment à se réveiller.
async function init() {
  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await exec(usePostgres ? SCHEMA_POSTGRES : SCHEMA_SQLITE);
      await cleanupSessions(); // on oublie les sessions expirées
      // Le serveur reste allumé longtemps en ligne : on refait le ménage toutes les heures
      setInterval(() => cleanupSessions().catch(() => {}), 3600 * 1000).unref();
      return;
    } catch (err) {
      lastErr = err;
      console.error(`Base de données indisponible (essai ${attempt}/5) :`, err.message);
      await sleep(2000 * attempt);
    }
  }
  throw lastErr;
}

// Vrai si l'erreur vient d'un pseudo déjà pris (Postgres : code 23505, SQLite : « UNIQUE constraint »)
function isUniqueViolation(err) {
  return !!err && (err.code === "23505" || /UNIQUE constraint/i.test(String(err.message)));
}

// ---------- Utilisateurs ----------
async function getUserByName(username) {
  const rows = await query("SELECT id, username, pass_hash FROM users WHERE lower(username) = lower($1)", [username]);
  const row = rows[0];
  return row ? { id: row.id, name: row.username, passHash: row.pass_hash } : null;
}

async function createUser(username, passHash) {
  const rows = await query(
    "INSERT INTO users (username, pass_hash, created_at) VALUES ($1, $2, $3) RETURNING id",
    [username, passHash, Date.now()]
  );
  return { id: Number(rows[0].id), name: username };
}

// ---------- Sessions ----------
async function createSession(tokenHash, userId, expiresAt) {
  await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [tokenHash, userId, expiresAt]);
}

async function getSessionUser(tokenHash) {
  const rows = await query(
    `SELECT u.id, u.username FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash, Date.now()]
  );
  const row = rows[0];
  return row ? { id: row.id, name: row.username } : null;
}

async function deleteSession(tokenHash) {
  await query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

// ---------- Historique et tableau de bord ----------
// Le résultat d'un match est précieux : si la base ne répond pas (réveil de Neon...), on réessaie 3 fois.
async function saveMatch(m) {
  const params = [m.p1Id, m.p2Id, m.p1Score, m.p2Score, m.winnerId, m.forfeit ? 1 : 0, m.duration, Date.now()];
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await query(
        `INSERT INTO matches (p1_id, p2_id, p1_score, p2_score, winner_id, forfeit, duration, played_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        params
      );
      return;
    } catch (err) {
      lastErr = err;
      await sleep(1500 * attempt);
    }
  }
  throw lastErr;
}

// Renvoie les parties de ce joueur, vues de son côté (adversaire, mon score, son score...)
async function getHistory(userId, limit = 50) {
  const rows = await query(
    `SELECT m.id, m.p1_id, m.p2_id, m.p1_score, m.p2_score, m.winner_id, m.forfeit, m.duration, m.played_at,
            u1.username AS p1_name, u2.username AS p2_name
     FROM matches m
     JOIN users u1 ON u1.id = m.p1_id
     JOIN users u2 ON u2.id = m.p2_id
     WHERE m.p1_id = $1 OR m.p2_id = $2
     ORDER BY m.played_at DESC, m.id DESC
     LIMIT $3`,
    [userId, userId, limit]
  );
  return rows.map((m) => {
    const iAmP1 = m.p1_id === userId;
    return {
      id: m.id,
      opponent: iAmP1 ? m.p2_name : m.p1_name,
      myScore: iAmP1 ? m.p1_score : m.p2_score,
      oppScore: iAmP1 ? m.p2_score : m.p1_score,
      won: m.winner_id === userId,
      forfeit: !!m.forfeit,
      duration: m.duration,
      playedAt: m.played_at,
    };
  });
}

// ---------- Parties en salle ----------
// result : { mode, seconds, count, players: [{ userId, team, kills, deaths, rank, won }] }
// Une ligne par joueur. Chaque ligne est réessayée seule : un échec ne perd pas les autres.
async function saveArenaMatch(result) {
  const key = Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  const playedAt = Date.now();
  for (const p of result.players) {
    const params = [key, p.userId, result.mode, p.team, p.kills, p.deaths, p.rank, p.won ? 1 : 0, result.count, result.seconds, playedAt];
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await query(
          `INSERT INTO arena_results (game_key, user_id, mode, team, kills, deaths, rank, won, players, duration, played_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          params
        );
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await sleep(1500 * attempt);
      }
    }
    if (lastErr) console.error("Résultat de salle non enregistré pour le joueur", p.userId, lastErr.message);
  }
}

// Statistiques et dernières parties en salle d'un joueur
async function getArenaDashboard(userId, lastCount = 20) {
  const rows = await query(
    `SELECT mode, team, kills, deaths, rank, won, players, duration, played_at
     FROM arena_results WHERE user_id = $1
     ORDER BY played_at DESC, id DESC LIMIT $2`,
    [userId, 500]
  );
  const stats = { played: rows.length, wins: 0, kills: 0, deaths: 0, bestKills: 0, ratio: 0 };
  for (const r of rows) {
    if (r.won) stats.wins++;
    stats.kills += r.kills;
    stats.deaths += r.deaths;
    if (r.kills > stats.bestKills) stats.bestKills = r.kills;
  }
  stats.ratio = stats.deaths ? Math.round((stats.kills / stats.deaths) * 100) / 100 : stats.kills;
  return {
    stats,
    matches: rows.slice(0, lastCount).map((r) => ({
      mode: r.mode, team: r.team, kills: r.kills, deaths: r.deaths, rank: r.rank,
      won: !!r.won, players: r.players, duration: r.duration, playedAt: r.played_at,
    })),
  };
}

// Tout ce qu'affiche le tableau de bord : statistiques, face-à-face par adversaire, dernières parties.
// `all` va de la partie la plus récente à la plus ancienne.
async function getDashboard(userId, lastCount = 50) {
  const all = await getHistory(userId, 1000);

  const stats = {
    played: all.length,
    wins: 0,
    losses: 0,
    roundsWon: 0,
    roundsLost: 0,
    forfeits: 0,       // parties que j'ai abandonnées
    currentStreak: 0,  // victoires d'affilée en ce moment
    bestStreak: 0,     // meilleure série de victoires
    avgDuration: 0,    // durée moyenne d'une partie jouée jusqu'au bout (en secondes)
  };

  let durationTotal = 0;
  let durationCount = 0;
  const opponents = new Map();

  for (const m of all) {
    if (m.won) stats.wins++;
    else stats.losses++;
    stats.roundsWon += m.myScore;
    stats.roundsLost += m.oppScore;
    if (m.forfeit && !m.won) stats.forfeits++;
    if (!m.forfeit && m.duration > 0) {
      durationTotal += m.duration;
      durationCount++;
    }

    let o = opponents.get(m.opponent);
    if (!o) {
      o = { name: m.opponent, played: 0, wins: 0, losses: 0, roundsWon: 0, roundsLost: 0, lastPlayedAt: m.playedAt };
      opponents.set(m.opponent, o);
    }
    o.played++;
    if (m.won) o.wins++;
    else o.losses++;
    o.roundsWon += m.myScore;
    o.roundsLost += m.oppScore;
    if (m.playedAt > o.lastPlayedAt) o.lastPlayedAt = m.playedAt;
  }

  // Séries : on parcourt de la plus récente à la plus ancienne
  let run = 0;
  let stillCurrent = true;
  for (const m of all) {
    if (m.won) {
      run++;
      if (run > stats.bestStreak) stats.bestStreak = run;
      if (stillCurrent) stats.currentStreak = run;
    } else {
      run = 0;
      stillCurrent = false;
    }
  }

  stats.avgDuration = durationCount ? Math.round(durationTotal / durationCount) : 0;

  return {
    stats,
    opponents: [...opponents.values()].sort((a, b) => b.played - a.played || b.lastPlayedAt - a.lastPlayedAt),
    matches: all.slice(0, lastCount),
    arena: await getArenaDashboard(userId),
  };
}

module.exports = {
  init, usePostgres, isUniqueViolation,
  getUserByName, createUser,
  createSession, getSessionUser, deleteSession,
  saveMatch, getHistory, getDashboard, saveArenaMatch, getArenaDashboard,
};
