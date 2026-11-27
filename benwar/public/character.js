// Hauteur du canon, en 3D : les balles partent de cette hauteur (utilisée par game.js)
const MUZZLE_HEIGHT = 39.4;

// Couleurs de chaque équipe : place 0 = rouge, place 1 = bleu
const PALETTES = {
  red: {
    scarf: 0xb3261e, knot: 0x8f1d17,
    vest: 0x3d4a2e, pants: 0x4a5636, arms: 0x6b7a4a,
  },
  blue: {
    scarf: 0x1f5fbf, knot: 0x163f80,
    vest: 0x2e3d4a, pants: 0x36465a, arms: 0x4a6b7a,
  },
};

// Couleurs communes aux deux équipes
const SKIN = 0x6b3f24;
const BOOT = 0x3b2a1e;
const SOLE = 0x141414;
const GLOVE = 0x1c1c1c;
const GUN = 0x2a2a2a;
const GUN_DARK = 0x111111;
const GEAR = 0x2d3522; // sacoches, radio, ceinture

const HIP_HEIGHT = 26; // hauteur des hanches : c'est là que le haut du corps pivote

// Côté client, le personnage ne fait que s'afficher : la logique (déplacements,
// vie, collisions) est sur le serveur.
//
// Le personnage regarde vers +x (comme en 2D). Sa droite est +z.
// Structure :
//   root
//   ├─ jambes (une par côté) : hanche -> genou -> mollet, botte, semelle
//   ├─ ceinture
//   └─ upper (pivote aux hanches : balancement, penché en avant quand il avance)
//      └─ model (remet les coordonnées à la hauteur du sol)
//         ├─ torse, gilet, sacoches, sac radio, tête, foulard, lunettes
//         └─ weapon (le fusil, les deux bras et les deux mains : tout recule quand elle tire)
class Character {
  constructor() {
    this.hitFlash = 0;   // images restantes de flash rouge
    this.materials = [];

    this.walk = 0;       // avancement du pas
    this.time = 0;       // pour la respiration
    this.recoil = 0;     // recul du fusil : 1 = tout juste tiré, redescend vers 0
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

  // Appelé quand elle tire : le fusil recule et le canon flashe
  kick() {
    this.recoil = 1;
  }

  // À appeler à chaque image.
  //   dt : secondes écoulées depuis l'image précédente
  //   vf : vitesse vers l'avant (entre -1 et 1, négatif = elle recule)
  //   vs : vitesse sur le côté (entre -1 et 1, positif = vers sa droite)
  animate(dt, vf, vs) {
    if (!this.upper) return;
    const speed = Math.min(1, Math.hypot(vf, vs));
    this.time += dt;
    this.walk += dt * 12 * speed;

    // Les jambes : chaque jambe est en opposition de phase avec l'autre
    this.legs.forEach((leg, i) => {
      const p = this.walk + (i === 0 ? 0 : Math.PI);
      leg.hip.rotation.z = Math.sin(p) * 0.8 * vf;    // cuisse d'avant en arrière
      leg.hip.rotation.x = -Math.sin(p) * 0.5 * vs;   // pas chassé sur le côté
      leg.knee.rotation.z = -Math.max(0, Math.cos(p)) * 0.9 * speed; // le genou se plie quand la jambe passe devant
    });

    // Le haut du corps : rebond du pas, respiration, légèrement penché en avançant
    const breathe = Math.sin(this.time * 2.2) * 0.25;
    this.upper.position.y = HIP_HEIGHT + Math.abs(Math.sin(this.walk)) * 1.6 * speed + breathe;
    this.upper.rotation.z = -0.07 * vf;

    // Le recul du fusil
    this.recoil = Math.max(0, this.recoil - dt * 9);
    this.weapon.position.x = -this.recoil * 2.2;
    this.weapon.rotation.z = this.recoil * 0.03;
    this.muzzleFlash.visible = this.recoil > 0.55;
  }

  // Fabrique la guerrière en 3D.
  toMesh(palette = PALETTES.red) {
    const root = new THREE.Group();
    this.materials = [];
    this.legs = [];

    const material = (color) => {
      const m = new THREE.MeshStandardMaterial({ color });
      this.materials.push(m);
      return m;
    };

    const put = (parent, geometry, color, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material(color));
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const box = (parent, w, h, d, color, x, y, z) =>
      put(parent, new THREE.BoxGeometry(w, h, d), color, x, y, z);
    const ball = (parent, r, color, x, y, z) =>
      put(parent, new THREE.SphereGeometry(r, 10, 10), color, x, y, z);

    // Un membre : une boîte tendue entre deux points (épaule -> coude, coude -> main)
    const limb = (parent, from, to, thickness, color) => {
      const a = new THREE.Vector3(from[0], from[1], from[2]);
      const b = new THREE.Vector3(to[0], to[1], to[2]);
      const dir = b.clone().sub(a);
      const length = dir.length();
      const mesh = put(parent, new THREE.BoxGeometry(length, thickness, thickness), color, 0, 0, 0);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
      return mesh;
    };

    // ---------- Les jambes : cuisse, genou, mollet, botte avec son pied ----------
    [-5.5, 5.5].forEach((z) => {
      const hip = new THREE.Group();
      hip.position.set(0, HIP_HEIGHT, z);
      root.add(hip);

      box(hip, 8, 12, 8, palette.pants, 0, -6, 0);            // la cuisse

      const knee = new THREE.Group();
      knee.position.set(0, -12, 0);
      hip.add(knee);

      box(knee, 7, 8, 7, palette.pants, 0, -4, 0);            // le mollet
      box(knee, 3, 4, 6.5, GEAR, 3.8, -0.5, 0);               // la genouillère
      box(knee, 7.5, 8, 7.5, BOOT, -0.5, -10, 0);             // la botte (cheville)
      box(knee, 6, 5, 7.5, BOOT, 5, -11.5, 0);                // le pied (bout de la botte)
      box(knee, 15, 1.5, 8, SOLE, 2.5, -13.25, 0);            // la semelle

      this.legs.push({ hip, knee });
    });

    // La ceinture
    box(root, 13, 4, 25, GEAR, 0, 27, 0);

    // ---------- Le haut du corps ----------
    this.upper = new THREE.Group();
    this.upper.position.set(0, HIP_HEIGHT, 0);
    root.add(this.upper);

    const model = new THREE.Group();   // coordonnées à partir du sol, pour écrire les hauteurs plus facilement
    model.position.set(0, -HIP_HEIGHT, 0);
    this.upper.add(model);

    // Le torse, le gilet pare-balles et ses plaques
    box(model, 12, 22, 26, palette.arms, 0, 38, 0);
    box(model, 14, 18, 27.5, palette.vest, 0.5, 39, 0);
    box(model, 2, 13, 17, 0x58653f, 8, 40, 0);                // plaque de poitrine
    [-7, 0, 7].forEach((z) => box(model, 2.6, 6, 4.5, GEAR, 8.6, 33, z)); // 3 sacoches de chargeurs
    box(model, 5, 13, 16, GEAR, -9, 41, 0);                   // sac radio dans le dos

    // L'écusson du Bénin sur chaque épaule, vu de dessus : vert, jaune, rouge
    [-10.5, 10.5].forEach((z) => {
      box(model, 2.2, 0.6, 4.5, 0x008751, -2.2, 49.4, z);
      box(model, 2.2, 0.6, 4.5, 0xfcd116, 0, 49.4, z);
      box(model, 2.2, 0.6, 4.5, 0xe8112d, 2.2, 49.4, z);
    });

    // Le cou et la tête
    box(model, 4, 4, 4, SKIN, 0, 50.5, 0);
    ball(model, 8.5, SKIN, 0, 57, 0);

    // Le foulard (demi-sphère) et le bandeau jaune
    put(
      model,
      new THREE.SphereGeometry(9.2, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      palette.scarf, 0, 57.6, 0
    );
    const band = put(model, new THREE.TorusGeometry(9, 1.2, 8, 24), 0xfcd116, 0, 58.2, 0);
    band.rotation.x = Math.PI / 2;

    // Le nœud derrière la tête et les deux pans
    ball(model, 3.6, palette.knot, -9.5, 58.2, 0);
    const tailA = box(model, 13, 2, 4, palette.knot, -16.5, 56.2, -4);
    tailA.rotation.y = 0.4;
    const tailB = box(model, 13, 2, 4, palette.knot, -16.5, 56.2, 4);
    tailB.rotation.y = -0.4;

    // Les lunettes tactiques : monture, verres teintés et sangle
    box(model, 3, 4.2, 13.5, 0x111111, 8.2, 57.6, 0);
    box(model, 0.6, 2.8, 11.5, 0x2a6a8a, 9.9, 57.6, 0);
    const strap = put(model, new THREE.TorusGeometry(8.8, 0.7, 6, 20), 0x111111, 0, 57.6, 0);
    strap.rotation.x = Math.PI / 2;

    // ---------- Le fusil, les bras et les mains (tout recule ensemble) ----------
    this.weapon = new THREE.Group();
    model.add(this.weapon);
    const w = this.weapon;
    const Z = 6.5; // le fusil est porté sur sa droite

    box(w, 18, 5, 4, GUN, 15, 39, Z);                         // le boîtier
    box(w, 13, 4.4, 4.4, 0x333333, 30.5, 38.8, Z);            // le garde-main
    box(w, 19, 1.8, 1.8, GUN_DARK, 46.5, MUZZLE_HEIGHT, Z);   // le canon
    box(w, 3, 2.8, 2.8, 0x0a0a0a, 57.5, MUZZLE_HEIGHT, Z);    // le frein de bouche
    box(w, 8, 4.6, 3.4, 0x333333, 2, 38, Z);                  // la crosse
    box(w, 3, 7, 3, GUN, 11, 34.5, Z).rotation.z = 0.35;      // la poignée
    box(w, 3.6, 9, 3.6, GUN_DARK, 19, 33.5, Z).rotation.z = -0.15; // le chargeur
    box(w, 22, 1.2, 2.4, GUN_DARK, 17, 42.1, Z);              // le rail du dessus
    box(w, 5, 3, 3.2, 0x0d0d0d, 14, 44, Z);                   // le viseur point rouge

    // Le flash au bout du canon, visible un court instant quand elle tire
    this.muzzleFlash = new THREE.Mesh(
      new THREE.SphereGeometry(3.5, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffc04a })
    );
    this.muzzleFlash.position.set(61, MUZZLE_HEIGHT, Z);
    this.muzzleFlash.visible = false;
    w.add(this.muzzleFlash);

    // Une main gantée : la paume, trois doigts qui entourent le fusil, et le pouce de l'autre côté
    const hand = (x, y, z) => {
      box(w, 4.5, 4, 4.5, GLOVE, x, y, z);
      for (let i = 0; i < 3; i++) box(w, 3.4, 1.2, 1.4, GLOVE, x + 0.4, y + 1.2 - i * 1.4, z + 3.1);
      box(w, 2.6, 1.2, 1.2, GLOVE, x + 0.5, y + 1.4, z - 2.7);
    };

    // Bras droit : il tient la poignée
    const shoulderR = [1, 46, 13.5];
    const elbowR = [4, 38.75, 14];
    const handR = [11, 35.5, Z];
    limb(w, shoulderR, elbowR, 5, palette.arms);
    limb(w, elbowR, handR, 4.2, palette.arms);
    ball(w, 3.2, palette.arms, ...shoulderR);
    ball(w, 2.7, palette.arms, ...elbowR);
    hand(...handR);

    // Bras gauche : il passe devant le torse et soutient le garde-main
    const shoulderL = [1, 46, -13.5];
    const elbowL = [15, 37.5, -8];
    const handL = [30, 36.2, Z];
    limb(w, shoulderL, elbowL, 5, palette.arms);
    limb(w, elbowL, handL, 4.2, palette.arms);
    ball(w, 3.2, palette.arms, ...shoulderL);
    ball(w, 2.7, palette.arms, ...elbowL);
    hand(...handL);

    return root;
  }
}
