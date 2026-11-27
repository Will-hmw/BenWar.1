const crypto = require("crypto");
const { promisify } = require("util");
const express = require("express");
const db = require("./db");

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;

// ---------- Mots de passe : on ne stocke jamais le mot de passe, seulement son empreinte ----------
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64); // version asynchrone : ne bloque pas les parties
  return salt.toString("hex") + ":" + hash.toString("hex");
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(":");
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), 64);
  return crypto.timingSafeEqual(expected, actual);
}

// ---------- Sessions : un jeton aléatoire dans un cookie (la base ne garde que son empreinte) ----------
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return cookies;
}

// Marche pour une requête HTTP comme pour une connexion WebSocket.
// ASYNCHRONE : la session est lue dans la base (Postgres répond avec un petit délai).
async function userFromRequest(req) {
  const token = parseCookies(req.headers.cookie).sid;
  if (!token) return null;
  return db.getSessionUser(sha256(token));
}

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const maxAge = SESSION_DAYS * 24 * 3600;
  await db.createSession(sha256(token), userId, Date.now() + maxAge * 1000);
  res.setHeader(
    "Set-Cookie",
    `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${req.secure ? "; Secure" : ""}`
  );
}

// ---------- Limite anti-force-brute : 10 tentatives par minute et par adresse IP ----------
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  if (attempts.size > 5000) attempts.clear();
  const recent = (attempts.get(ip) || []).filter((t) => now - t < 60000);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length > 10;
}

const USERNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;

const router = express.Router();

// Express 4 ne rattrape pas les erreurs des fonctions asynchrones : sans ce filet, une panne de base
// de données ferait planter tout le serveur (et couperait toutes les parties en cours).
const safe = (handler) => (req, res) => {
  Promise.resolve(handler(req, res)).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: "Erreur du serveur." });
  });
};

router.post("/register", safe(async (req, res) => {
  if (tooManyAttempts(req.ip)) return res.status(429).json({ error: "Trop d’essais. Réessaie dans une minute." });

  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: "Le pseudo doit faire 3 à 16 caractères : lettres, chiffres, _ ou -." });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Le mot de passe doit faire entre 8 et 72 caractères." });
  }
  if (await db.getUserByName(username)) {
    return res.status(409).json({ error: "Ce pseudo est déjà pris." });
  }

  try {
    const user = await db.createUser(username, await hashPassword(password));
    await startSession(req, res, user.id);
    res.json({ user });
  } catch (err) {
    // Deux inscriptions au même instant avec le même pseudo
    if (db.isUniqueViolation(err)) return res.status(409).json({ error: "Ce pseudo est déjà pris." });
    throw err; // le filet « safe » répond 500 et l'écrit dans les logs
  }
}));

router.post("/login", safe(async (req, res) => {
  if (tooManyAttempts(req.ip)) return res.status(429).json({ error: "Trop d’essais. Réessaie dans une minute." });

  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "").slice(0, 72);
  const found = await db.getUserByName(username);

  // Même message et même durée que le pseudo existe ou non : on ne révèle pas quels pseudos existent
  const ok = found
    ? await verifyPassword(password, found.passHash)
    : (await hashPassword(password), false);

  if (!ok) return res.status(401).json({ error: "Pseudo ou mot de passe incorrect." });

  await startSession(req, res, found.id);
  res.json({ user: { id: found.id, name: found.name } });
}));

router.post("/logout", safe(async (req, res) => {
  const token = parseCookies(req.headers.cookie).sid;
  if (token) await db.deleteSession(sha256(token));
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
  res.json({ ok: true });
}));

router.get("/me", safe(async (req, res) => {
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Non connecté." });
  res.json({ user });
}));

router.get("/history", safe(async (req, res) => {
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Non connecté." });
  res.json(await db.getDashboard(user.id));
}));

module.exports = { router, userFromRequest };
