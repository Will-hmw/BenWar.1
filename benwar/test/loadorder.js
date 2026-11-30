// Ordre de chargement des scripts de public/index.html : chacun ne doit utiliser, au chargement, que ce qui est défini avant lui.
//   node test/loadorder.js
const path = require("path");
const fs = require("fs");
const vm = require("vm");
const { makeContext, loadPage } = require("./fakeBrowser");
const PUBLIC = path.join(__dirname, "..", "public");

let failures = 0;
// 1. L'ordre réel de index.html doit se charger sans erreur
try {
  const list = loadPage(makeContext(), PUBLIC);
  console.log("  ok   chargement dans l'ordre de index.html :", list.join(" > "));
} catch (e) { failures++; console.log("  ECHEC chargement :", e.message); }

// 2. Contre-épreuve : si on charge game.js AVANT world.js et physics.js, le test doit le voir (sinon il ne vaut rien)
try {
  const ctx = makeContext();
  for (const f of ["audio.js", "game.js"]) vm.runInContext(fs.readFileSync(path.join(PUBLIC, f), "utf8"), ctx, { filename: f });
  failures++; console.log("  ECHEC le test n'a pas détecté un mauvais ordre de chargement");
} catch (e) { console.log("  ok   un mauvais ordre est bien détecté :", e.message.split("\n")[0]); }

process.exit(failures ? 1 : 0);
