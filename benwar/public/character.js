// Personnages BenWar : style cartoon (grosse tête ronde avec un visage, corps tout rond, baskets, genouillères).
//
// 4 looks différents (le numéro vient de game.js, selon le joueur) :
//   0 = sweat à capuche, teint de zombie     1 = t-shirt rouge avec une tête de mort
//   2 = t-shirt noir avec un cœur vert       3 = costume blanc et moustache
// La couleur d'équipe se voit sur les baskets, les genouillères et le brassard (rouge ou bleu).

// Hauteur du canon, en 3D : les balles partent de cette hauteur (utilisée par game.js)
const MUZZLE_HEIGHT = 27;

// Couleurs de chaque équipe : place 0 = rouge, place 1 = bleu
const PALETTES = {
  red:  { main: 0xe0392d, dark: 0x9c241b },
  blue: { main: 0x2f7be0, dark: 0x1d4f94 },
};

const HIP_HEIGHT = 15; // hauteur des hanches : c'est là que le haut du corps pivote
const HEAD_Y = 47;     // centre de la tête
const HEAD_R = 12.5;   // rayon de la tête (grosse, comme sur le modèle)

// Les 4 looks
const LOOKS = [
  { skin: 0x9ccb86, hair: null,     top: 0x6f7f8c, pants: 0x3b4658, face: "zombie", decal: "hoodie", hood: 0x6f7f8c },
  { skin: 0xf2c9a0, hair: 0x3a2418, top: 0xe9e9e9, pants: 0x2f3a52, face: "grin",   decal: "skull",  spiky: true },
  { skin: 0xf7d6b8, hair: 0xf2c94c, top: 0x1c1c22, pants: 0x3b3f4a, face: "happy",  decal: "heart" },
  { skin: 0xe8b88e, hair: 0x15151a, top: 0xf4f4f4, pants: 0xf4f4f4, face: "smile",  decal: "suit",   stache: true },
];

// ---------- Textures dessinées en 2D (visage, motif du torse) ----------
const charTexCache = new Map();
function charTexture(key, w, h, draw, repeatWrap) {
  if (!charTexCache.has(key)) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    if (repeatWrap) t.wrapS = THREE.RepeatWrapping;
    charTexCache.set(key, t);
  }
  return charTexCache.get(key);
}

// Le visage est peint sur toute la sphère de la tête : l'avant (+x) est le milieu de l'image
function faceTexture(look, idx) {
  return charTexture("face" + idx, 512, 256, (g, w, h) => drawFace(g, w, h, look), true);
}
function drawFace(g, w, h, look) {
  {
    g.fillStyle = "#" + look.skin.toString(16).padStart(6, "0");
    g.fillRect(0, 0, w, h);
    const cx = w / 2; // milieu = devant
    const ey = 128;   // hauteur des yeux
    const eye = (x, rx, ry, pupil) => {
      g.fillStyle = "#fff";
      g.strokeStyle = "#1a1a1a";
      g.lineWidth = 4;
      g.beginPath(); g.ellipse(x, ey, rx, ry, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = "#111";
      g.beginPath(); g.ellipse(x + 2, ey + 2, pupil, pupil * 1.25, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff";
      g.beginPath(); g.arc(x + 5, ey - 4, pupil * 0.3, 0, Math.PI * 2); g.fill();
    };
    const brow = (x1, y1, x2, y2, col) => {
      g.strokeStyle = col || "#1a1a1a";
      g.lineWidth = 6; g.lineCap = "round";
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    };
    const mouthSmile = (w2, depth, filled) => {
      g.lineWidth = 5; g.lineCap = "round"; g.strokeStyle = "#1a1a1a";
      g.beginPath();
      g.moveTo(cx - w2, ey + 44);
      g.quadraticCurveTo(cx, ey + 44 + depth, cx + w2, ey + 44);
      if (filled) { g.closePath(); g.fillStyle = "#7a2230"; g.fill(); }
      g.stroke();
    };

    if (look.face === "zombie") {
      g.fillStyle = "rgba(60,110,60,.35)"; // cernes
      g.beginPath(); g.ellipse(cx - 36, ey + 6, 22, 14, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(cx + 36, ey + 6, 22, 14, 0, 0, Math.PI * 2); g.fill();
      eye(cx - 36, 17, 21, 6);
      eye(cx + 36, 17, 21, 6);
      brow(cx - 56, ey - 36, cx - 18, ey - 28);
      brow(cx + 56, ey - 36, cx + 18, ey - 28);
      mouthSmile(24, 22, true);
      g.fillStyle = "#fff"; g.fillRect(cx - 7, ey + 46, 6, 8); g.fillRect(cx + 3, ey + 46, 6, 8); // dents
    } else if (look.face === "grin") {
      eye(cx - 34, 17, 22, 7);
      eye(cx + 34, 17, 22, 7);
      brow(cx - 54, ey - 36, cx - 16, ey - 32);
      brow(cx + 54, ey - 36, cx + 16, ey - 32);
      mouthSmile(30, 28, true);
      g.fillStyle = "#fff"; g.fillRect(cx - 18, ey + 45, 36, 7);
    } else if (look.face === "happy") {
      eye(cx - 34, 17, 23, 7);
      eye(cx + 34, 17, 23, 7);
      brow(cx - 54, ey - 40, cx - 16, ey - 38, "#7a5a10");
      brow(cx + 54, ey - 40, cx + 16, ey - 38, "#7a5a10");
      mouthSmile(20, 20, false);
      g.fillStyle = "rgba(255,120,120,.35)";
      g.beginPath(); g.ellipse(cx - 58, ey + 28, 12, 8, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(cx + 58, ey + 28, 12, 8, 0, 0, Math.PI * 2); g.fill();
    } else { // smile : le monsieur en costume
      eye(cx - 33, 15, 20, 6);
      eye(cx + 33, 15, 20, 6);
      brow(cx - 54, ey - 36, cx - 14, ey - 38);
      brow(cx + 54, ey - 36, cx + 14, ey - 38);
      mouthSmile(18, 14, false);
    }
  }
}

// Le motif du devant du torse (plan transparent collé sur le torse)
function decalTexture(look, idx) {
  return charTexture("decal" + idx, 128, 128, (g, w, h) => drawDecal(g, w, h, look));
}
function drawDecal(g, w, h, look) {
  {
    g.clearRect(0, 0, w, h);
    if (look.decal === "skull") {
      g.fillStyle = "#c0161a"; // le t-shirt est blanc, la tête de mort est rouge
      g.beginPath(); g.arc(64, 54, 36, 0, Math.PI * 2); g.fill();
      g.fillRect(40, 70, 48, 32);
      g.fillStyle = "#fff";
      g.beginPath(); g.ellipse(50, 54, 10, 12, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(78, 54, 10, 12, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.moveTo(64, 64); g.lineTo(58, 78); g.lineTo(70, 78); g.fill();
      for (let i = 0; i < 4; i++) g.fillRect(46 + i * 10, 86, 6, 14);
    } else if (look.decal === "heart") {
      g.fillStyle = "#2fd64f";
      g.beginPath();
      g.moveTo(64, 104);
      g.bezierCurveTo(10, 66, 22, 18, 64, 44);
      g.bezierCurveTo(106, 18, 118, 66, 64, 104);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.55)";
      g.beginPath(); g.ellipse(42, 48, 7, 11, -0.6, 0, Math.PI * 2); g.fill();
    } else if (look.decal === "suit") {
      g.fillStyle = "#1c1c22"; // chemise noire dans l'ouverture de la veste
      g.beginPath(); g.moveTo(40, 0); g.lineTo(88, 0); g.lineTo(64, 120); g.fill();
      g.fillStyle = "#d9d9de"; // revers
      g.beginPath(); g.moveTo(34, 0); g.lineTo(46, 0); g.lineTo(66, 118); g.lineTo(58, 120); g.fill();
      g.beginPath(); g.moveTo(94, 0); g.lineTo(82, 0); g.lineTo(62, 118); g.lineTo(70, 120); g.fill();
      g.fillStyle = "#c9a227"; // boutons dorés
      g.beginPath(); g.arc(64, 96, 4, 0, Math.PI * 2); g.fill();
    } else { // hoodie : poche kangourou et cordons
      g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 4;
      g.beginPath(); g.moveTo(22, 76); g.lineTo(106, 76); g.lineTo(98, 120); g.lineTo(30, 120); g.closePath(); g.stroke();
      g.strokeStyle = "#f0f0f0"; g.lineWidth = 5; g.lineCap = "round";
      g.beginPath(); g.moveTo(50, 8); g.lineTo(48, 44); g.moveTo(78, 8); g.lineTo(80, 44); g.stroke();
    }
  }
}

// Côté client, le personnage ne fait que s'afficher : la logique (déplacements,
// vie, collisions) est sur le serveur.
//
// Le personnage regarde vers +x (comme en 2D). Sa droite est +z.
// Structure :
//   root
//   ├─ jambes (une par côté) : hanche -> genou -> basket
//   └─ upper (pivote aux hanches : balancement, penché en avant quand il avance)
//      └─ model (remet les coordonnées à la hauteur du sol)
//         ├─ torse + motif, tête (visage, cheveux/capuche, moustache)
//         └─ weapon (le fusil et les deux bras : tout recule quand il tire)
class Character {
  constructor(variant = 0) {
    this.variant = ((variant % LOOKS.length) + LOOKS.length) % LOOKS.length;
    this.hitFlash = 0;   // images restantes de flash rouge
    this.materials = [];

    this.walk = 0;       // avancement du pas
    this.time = 0;       // pour la respiration
    this.recoil = 0;     // recul du fusil : 1 = tout juste tiré, redescend vers 0
    this.air = 0;        // 1 = en l'air (saut), 0 = au sol (lissé)
    this.slide = 0;      // 1 = en glissade (lissé)
    this.inAir = false;
    this.sliding = false;
    this.legs = [];
    this.upper = null;
    this.weapon = null;
    this.muzzleFlash = null;
  }

  // À appeler à chaque image : allume le personnage en rouge tant que hitFlash > 0
  refreshFlash() {
    const color = this.hitFlash > 0 ? 0x772222 : 0x000000;
    if (this.hitFlash > 0) this.hitFlash--;
    this.materials.forEach((m) => m.emissive.setHex(color));
  }

  // Appelé quand il tire : le fusil recule et le canon flashe
  kick() {
    this.recoil = 1;
  }

  // Saut / glissade (utilisé quand le jeu gère la hauteur)
  setState(inAir, sliding) {
    this.inAir = !!inAir;
    this.sliding = !!sliding;
  }

  // À appeler à chaque image.
  //   dt : secondes écoulées depuis l'image précédente
  //   vf : vitesse vers l'avant (entre -1 et 1, négatif = il recule)
  //   vs : vitesse sur le côté (entre -1 et 1, positif = vers sa droite)
  animate(dt, vf, vs) {
    if (!this.upper) return;
    const speed = Math.min(1, Math.hypot(vf, vs));
    this.time += dt;
    this.walk += dt * 13 * speed;
    const k = Math.min(1, dt * 14);
    this.air += ((this.inAir ? 1 : 0) - this.air) * k;
    this.slide += ((this.sliding ? 1 : 0) - this.slide) * k;

    // Les jambes : chaque jambe est en opposition de phase avec l'autre
    this.legs.forEach((leg, i) => {
      const p = this.walk + (i === 0 ? 0 : Math.PI);
      let swing = Math.sin(p) * 0.85 * vf;
      let bend = -Math.max(0, Math.cos(p)) * 0.9 * speed;
      // en l'air : jambes repliées ; en glissade : jambes tendues devant
      swing = swing * (1 - this.air - this.slide) + this.air * (i === 0 ? 0.5 : -0.3) + this.slide * (i === 0 ? 1.25 : 1.0);
      bend = bend * (1 - this.air - this.slide) + this.air * -0.9;
      leg.hip.rotation.z = swing;
      leg.hip.rotation.x = -Math.sin(p) * 0.5 * vs * (1 - this.air - this.slide);
      leg.knee.rotation.z = bend;
    });

    // Le haut du corps : rebond du pas (saute un peu à chaque pas), respiration, penché en avançant
    const breathe = Math.sin(this.time * 2.2) * 0.3;
    const bounce = Math.abs(Math.sin(this.walk)) * 2.2 * speed;
    this.upper.position.y = HIP_HEIGHT + (bounce + breathe) * (1 - this.slide) - this.slide * 7;
    this.upper.rotation.z = -0.08 * vf * (1 - this.slide) + this.slide * 0.55;
    this.upper.rotation.x = Math.sin(this.walk) * 0.06 * speed;

    // Le recul du fusil
    this.recoil = Math.max(0, this.recoil - dt * 9);
    this.weapon.position.x = -this.recoil * 2.4;
    this.weapon.rotation.z = this.recoil * 0.04;
    this.muzzleFlash.visible = this.recoil > 0.55;
  }

  // Fabrique le personnage en 3D.
  toMesh(palette = PALETTES.red) {
    const look = LOOKS[this.variant];
    const root = new THREE.Group();
    this.materials = [];
    this.legs = [];

    const material = (color, extra) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...(extra || {}) });
      this.materials.push(m);
      return m;
    };
    const put = (parent, geometry, mat, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const ball = (parent, r, color, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = put(parent, new THREE.SphereGeometry(r, 14, 12), material(color), x, y, z);
      m.scale.set(sx, sy, sz);
      return m;
    };
    const box = (parent, w, h, d, color, x, y, z) =>
      put(parent, new THREE.BoxGeometry(w, h, d), material(color), x, y, z);

    // Un membre arrondi : un cylindre entre deux points
    const limb = (parent, from, to, radius, color) => {
      const a = new THREE.Vector3(from[0], from[1], from[2]);
      const b = new THREE.Vector3(to[0], to[1], to[2]);
      const dir = b.clone().sub(a);
      const length = dir.length();
      const mesh = put(parent, new THREE.CylinderGeometry(radius, radius, length, 10), material(color), 0, 0, 0);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      return mesh;
    };

    // ---------- Les jambes : cuisse, genouillère (couleur d'équipe), mollet, basket ----------
    [-4.8, 4.8].forEach((z) => {
      const hip = new THREE.Group();
      hip.position.set(0, HIP_HEIGHT, z);
      root.add(hip);
      limb(hip, [0, 0, 0], [0, -6.5, 0], 3.7, look.pants);
      ball(hip, 3.7, look.pants, 0, 0, 0);

      const knee = new THREE.Group();
      knee.position.set(0, -6.5, 0);
      hip.add(knee);
      limb(knee, [0, 0, 0], [0, -5.2, 0], 3.1, look.decal === "suit" ? look.pants : look.skin);
      ball(knee, 3.9, palette.main, 1.6, 0.3, 0, 0.8, 1, 1.05);        // la genouillère
      ball(knee, 4.4, 0xffffff, 1.4, -6.2, 0, 1.45, 0.8, 1);            // la semelle blanche
      ball(knee, 4.2, palette.main, 1.4, -5.1, 0, 1.45, 0.95, 1);       // la basket
      ball(knee, 1.6, 0xffffff, 4.3, -4.6, 0, 1, 0.8, 1.6);             // le bout de la basket

      this.legs.push({ hip, knee });
    });

    // ---------- Le haut du corps ----------
    this.upper = new THREE.Group();
    this.upper.position.set(0, HIP_HEIGHT, 0);
    root.add(this.upper);

    const model = new THREE.Group();   // coordonnées à partir du sol
    model.position.set(0, -HIP_HEIGHT, 0);
    this.upper.add(model);

    // Le torse : un cylindre aplati, avec le motif collé devant
    const torso = put(model, new THREE.CylinderGeometry(7.6, 8.6, 18, 16), material(look.top), 0, 24.5, 0);
    torso.scale.set(0.85, 1, 1.22);
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(10.5, 10.5),
      new THREE.MeshBasicMaterial({ map: decalTexture(look, this.variant), transparent: true, depthWrite: false })
    );
    decal.position.set(7.2, 26, 0);
    decal.rotation.y = Math.PI / 2;
    model.add(decal);

    // Le bas du torse (pantalon / ceinture), les épaules
    const belt = put(model, new THREE.CylinderGeometry(8.4, 8.3, 3.4, 16), material(look.pants), 0, 16.8, 0);
    belt.scale.set(0.85, 1, 1.22);
    ball(model, 4.4, look.top, 0, 31.5, -9.6);
    ball(model, 4.4, look.top, 0, 31.5, 9.6);

    // La tête : grosse boule avec le visage peint
    const head = put(
      model,
      new THREE.SphereGeometry(HEAD_R, 28, 22),
      material(0xffffff, { map: faceTexture(look, this.variant) }),
      0, HEAD_Y, 0
    );
    ball(model, 2.6, look.skin, 0, HEAD_Y - 11.5, 0);                    // le cou
    ball(model, 2.1, look.skin, HEAD_R * 0.97, HEAD_Y - 2.4, 0, 0.8, 1, 0.9); // le nez
    ball(model, 2.7, look.skin, 0, HEAD_Y, -HEAD_R * 0.98, 0.7, 1, 0.6);  // (oreilles)
    ball(model, 2.7, look.skin, 0, HEAD_Y, HEAD_R * 0.98, 0.7, 1, 0.6);
    // oreilles sur les côtés : les deux sphères ci-dessus sont déjà placées à gauche et à droite

    // Cheveux / capuche selon le look
    if (look.hood) {
      // La capuche : une grosse calotte ouverte devant, avec un bord épais
      const hood = put(
        model,
        new THREE.SphereGeometry(HEAD_R * 1.14, 26, 18, Math.PI + 0.95, Math.PI * 2 - 1.9, 0, 2.35),
        material(look.hood, { side: THREE.DoubleSide }),
        -0.6, HEAD_Y - 0.2, 0
      );
      hood.castShadow = true;
    } else {
      // Calotte de cheveux : le tour de la tête, avec une frange devant
      const cap = put(
        model,
        new THREE.SphereGeometry(HEAD_R * 1.07, 24, 14, 0, Math.PI * 2, 0, 1.35),
        material(look.hair, { side: THREE.DoubleSide }),
        -0.5, HEAD_Y + 0.2, 0
      );
      cap.rotation.z = look.spiky ? 0 : 0.12; // un peu penchée vers l'arrière
      if (look.spiky) {
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          const r = i % 2 ? 6 : 8.5;
          const spike = put(model, new THREE.ConeGeometry(2.6, 7, 6), material(look.hair), Math.cos(a) * r - 1, HEAD_Y + 10.5 + (i % 2) * 1.5, Math.sin(a) * r);
          spike.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
        }
      } else if (this.variant === 2) {
        // mèche blonde qui retombe devant
        const tuft = put(model, new THREE.ConeGeometry(4.2, 8, 8), material(look.hair), HEAD_R * 0.78, HEAD_Y + 8.2, 2.5);
        tuft.rotation.z = -1.9;
        ball(model, 3.3, look.hair, -HEAD_R * 0.95, HEAD_Y + 1.5, 0, 0.9, 1.1, 1.4); // volume à l'arrière
      } else {
        ball(model, 3.2, look.hair, -HEAD_R * 0.9, HEAD_Y + 1, 0, 0.9, 1.1, 1.5);    // cheveux plaqués en arrière
      }
    }

    // La moustache
    if (look.stache) {
      ball(model, 2.5, 0x15151a, HEAD_R * 0.93, HEAD_Y - 5, -2.4, 0.5, 0.6, 1.5);
      ball(model, 2.5, 0x15151a, HEAD_R * 0.93, HEAD_Y - 5, 2.4, 0.5, 0.6, 1.5);
    }

    // ---------- Le fusil et les bras (tout recule ensemble) ----------
    this.weapon = new THREE.Group();
    model.add(this.weapon);
    const w = this.weapon;
    const Z = 5.5;       // le fusil est porté sur sa droite
    const GY = MUZZLE_HEIGHT - 1; // hauteur du fusil
    const GUN = 0x35383f;
    const GUN_DARK = 0x1a1b1f;

    box(w, 16, 4.6, 4, GUN, 13, GY, Z);                          // le boîtier
    box(w, 12, 4, 4.2, 0x4b4f59, 27, GY - 0.2, Z);               // le garde-main
    box(w, 16, 1.8, 1.8, GUN_DARK, 41, GY + 0.6, Z);             // le canon
    box(w, 2.8, 2.6, 2.6, 0x0a0a0a, 50, GY + 0.6, Z);            // le frein de bouche
    box(w, 8, 4.4, 3.4, 0x4b4f59, 2, GY - 0.8, Z);               // la crosse
    box(w, 3, 6.5, 3, GUN, 9, GY - 5, Z).rotation.z = 0.35;     // la poignée
    box(w, 3.4, 8, 3.4, GUN_DARK, 17, GY - 5.5, Z).rotation.z = -0.15; // le chargeur
    box(w, 5, 2.8, 3, 0x0d0d0d, 13, GY + 3.7, Z);                // le viseur
    box(w, 1.2, 1.2, 2.4, palette.main, 24, GY + 2.5, Z);        // une touche de la couleur d'équipe

    this.muzzleFlash = new THREE.Mesh(
      new THREE.SphereGeometry(3.4, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffc04a })
    );
    this.muzzleFlash.position.set(54, GY + 0.6, Z);
    this.muzzleFlash.visible = false;
    w.add(this.muzzleFlash);

    // Bras droit (poignée) et bras gauche (garde-main) : manches, mains rondes, gants
    const sleeve = look.decal === "hoodie" || look.decal === "suit" ? look.top : look.skin;
    const arm = (shoulder, elbow, hand, band) => {
      limb(w, shoulder, elbow, 2.7, sleeve);
      limb(w, elbow, hand, 2.4, sleeve);
      ball(w, 2.9, sleeve, ...shoulder);
      ball(w, 2.5, sleeve, ...elbow);
      ball(w, 2.9, look.skin, ...hand);                          // la main
      if (band) {
        const b = put(w, new THREE.CylinderGeometry(3.1, 3.1, 2.2, 10), material(palette.main), 0, 0, 0);
        b.position.set(...elbow);
      }
    };
    arm([0, 31.5, 9.6], [4, 27, 10], [9, GY - 4.5, Z], true);
    arm([0, 31.5, -9.6], [14, 27.5, -6], [27, GY - 2.5, Z], false);

    return root;
  }
}

// Éclaircit / assombrit une couleur 0xRRGGBB
function shadeColor(n, f) {
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return (r << 16) | (g << 8) | b;
}

// ---------- Choix de l'avatar : portrait en 2D (écran de sélection, pas besoin de la 3D) ----------
const AVATAR_COUNT = LOOKS.length;
const AVATAR_NAMES = ["Zombie", "Rockeur", "Cœur vert", "Gentleman"];

const cssColor = (n) => "#" + n.toString(16).padStart(6, "0");

// Dessine le personnage (buste) dans un <canvas>. Fait pour un canvas de 160 x 200.
function drawAvatarPortrait(canvas, variant, team = PALETTES.blue) {
  const look = LOOKS[((variant % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT];
  const W = canvas.width, H = canvas.height;
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, W, H);
  const cx = W / 2;

  // Corps : épaules et torse arrondis
  g.fillStyle = cssColor(look.top);
  g.beginPath();
  g.moveTo(cx - W * 0.36, H);
  g.quadraticCurveTo(cx - W * 0.38, H * 0.6, cx - W * 0.2, H * 0.58);
  g.lineTo(cx + W * 0.2, H * 0.58);
  g.quadraticCurveTo(cx + W * 0.38, H * 0.6, cx + W * 0.36, H);
  g.fill();
  // Motif du torse
  const dec = document.createElement("canvas");
  dec.width = dec.height = 128;
  drawDecal(dec.getContext("2d"), 128, 128, look);
  const ds = W * 0.36;
  g.drawImage(dec, cx - ds / 2, H * 0.62, ds, ds);
  // Brassard d'équipe
  g.fillStyle = cssColor(team.main);
  g.fillRect(cx - W * 0.37, H * 0.8, W * 0.12, H * 0.07);

  // Capuche (derrière la tête) ou cheveux arrière
  const hr = W * 0.34, hy = H * 0.36;
  if (look.hood) {
    g.fillStyle = cssColor(look.hood);
    g.beginPath(); g.arc(cx, hy - 2, hr * 1.18, 0, Math.PI * 2); g.fill();
  } else if (look.hair) {
    g.fillStyle = cssColor(look.hair);
    g.beginPath(); g.arc(cx, hy - 4, hr * 1.06, 0, Math.PI * 2); g.fill();
  }

  // Tête : on découpe le milieu de la texture du visage dans un cercle
  const face = document.createElement("canvas");
  face.width = 512; face.height = 256;
  drawFace(face.getContext("2d"), 512, 256, look);
  g.save();
  g.beginPath(); g.arc(cx, hy, hr, 0, Math.PI * 2); g.clip();
  g.fillStyle = cssColor(look.skin);
  g.fillRect(cx - hr, hy - hr, hr * 2, hr * 2);
  g.drawImage(face, 156, 16, 200, 200, cx - hr, hy - hr, hr * 2, hr * 2);
  g.restore();
  g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, hy, hr, 0, Math.PI * 2); g.stroke();

  // Cheveux du dessus / frange
  if (look.hair && !look.hood) {
    g.fillStyle = cssColor(look.hair);
    g.beginPath();
    g.arc(cx, hy, hr * 1.04, Math.PI * 1.08, Math.PI * 1.92);
    g.quadraticCurveTo(cx + hr * 0.3, hy - hr * 0.55, cx - hr * 0.2, hy - hr * 0.5);
    g.quadraticCurveTo(cx - hr * 0.7, hy - hr * 0.6, cx - hr * 0.98, hy - hr * 0.3);
    g.fill();
    if (look.spiky) {
      for (let i = 0; i < 5; i++) {
        const x = cx - hr * 0.7 + i * hr * 0.35;
        g.beginPath(); g.moveTo(x - 9, hy - hr * 0.8); g.lineTo(x, hy - hr * 1.35); g.lineTo(x + 9, hy - hr * 0.8); g.fill();
      }
    }
  }
  if (look.hood) { // bord de la capuche autour du visage
    g.strokeStyle = cssColor(look.hood); g.lineWidth = 9;
    g.beginPath(); g.arc(cx, hy, hr * 1.02, 0, Math.PI * 2); g.stroke();
  }
  // Moustache
  if (look.stache) {
    g.fillStyle = "#15151a";
    g.beginPath(); g.ellipse(cx - 9, hy + hr * 0.28, 11, 5, -0.2, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(cx + 9, hy + hr * 0.28, 11, 5, 0.2, 0, Math.PI * 2); g.fill();
  }
}
