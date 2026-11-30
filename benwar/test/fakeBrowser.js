// Un faux navigateur minimal pour exécuter les scripts de public/ dans Node (sans écran, sans réseau).
// Ce qui est connu (document, window, THREE...) est simulé par un objet « qui accepte tout » ;
// tout le reste reste INDÉFINI : un script chargé trop tôt provoque donc une vraie ReferenceError.
const vm = require("vm");
const fs = require("fs");
const path = require("path");

function stub(name = "stub") {
  const fn = function () {};
  const handler = {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === "then") return undefined;
      if (k === "length") return 0;
      if (k === "style" || k === "classList" || k === "dataset") return t[k] || (t[k] = new Proxy(function () {}, handler));
      if (!(k in t)) t[k] = new Proxy(function () {}, handler);
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; },
    apply() { return new Proxy(function () {}, handler); },
    construct() { return new Proxy(function () {}, handler); },
  };
  return new Proxy(fn, handler);
}

// THREE : les constructeurs fonctionnent, et on garde les vrais Vector3 simplifiés dont game.js a besoin
function makeThree() {
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; }
    project() { return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
  }
  // Une caméra qui retient simplement sa position (pour tester updateCamera)
  class PerspectiveCamera {
    constructor() { this.position = new Vec3(); this.aspect = 16 / 9; }
    lookAt() {} updateProjectionMatrix() {} updateMatrixWorld() {}
  }
  return new Proxy({ Vector3: Vec3, PerspectiveCamera }, {
    get(t, k) { if (k in t) return t[k]; return stub("THREE." + String(k)); },
  });
}

function makeContext(extra = {}) {
  const storage = new Map();
  const sandbox = {
    console, Math, JSON, Date, Number, String, Array, Object, Map, Set, WeakMap, Promise, Symbol, Error, RegExp, Infinity, NaN,
    isFinite, parseInt, parseFloat, setTimeout, clearTimeout, setInterval, clearInterval,
    document: stub("document"), window: undefined, navigator: { userAgent: "node", maxTouchPoints: 0, languages: ["fr"] },
    location: { protocol: "http:", host: "localhost", hostname: "localhost", search: "", hash: "", href: "http://localhost/" },
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    fetch: () => new Promise(() => {}), WebSocket: stub("WebSocket"), Audio: stub("Audio"),
    AudioContext: stub("AudioContext"), Image: stub("Image"), MutationObserver: stub("MutationObserver"), ResizeObserver: stub("ResizeObserver"),
    URL: stub("URL"), Blob: stub("Blob"), Event: stub("Event"), KeyboardEvent: stub("KeyboardEvent"), TextEncoder, TextDecoder, requestIdleCallback: () => 0,
    addEventListener() {}, removeEventListener() {},
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    THREE: makeThree(),
    ...extra,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

// Charge les scripts dans l'ordre exact de public/index.html (sauf les scripts distants : three.js)
function loadPage(ctx, publicDir) {
  const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s));
  for (const file of scripts) {
    const code = fs.readFileSync(path.join(publicDir, file), "utf8");
    try {
      vm.runInContext(code, ctx, { filename: file });
    } catch (e) {
      e.message = `[${file}] ${e.message}`;
      throw e;
    }
  }
  return scripts;
}

module.exports = { makeContext, loadPage, stub };
