// Hauteur du canon, en 3D : les balles partent de cette hauteur (utilisée par game.js).
// Le personnage est dessiné à taille humaine puis réduit de CHAR_SCALE : 40 x 0.92 = 36.8, proche du canon côté serveur (36).
const CHAR_SCALE = 0.92;
const MUZZLE_HEIGHT = 40 * CHAR_SCALE;

// Couleurs de chaque équipe : place 0 = rouge, place 1 = bleu (la couleur du tee-shirt change, le reste est commun)
const PALETTES = {
  red: { shirt: 0x8a2b2b, shirtDark: 0x6a1f1f },
  blue: { shirt: 0x2c5190, shirtDark: 0x203c6c },
};

// Couleurs communes aux deux équipes (modifie-les pour changer l'apparence)
const SKIN = 0x9a6a47;
const HAIR = 0x1b1410;
const SHORTS = 0x8d8668;       // short cargo kaki
const SHORTS_DARK = 0x777055;  // poches et coutures
const BELT = 0x2a2420;
const SHOE = 0xeeeeee;         // baskets blanches
const SHOE_ACCENT = 0x4a4a4a;
const SOLE = 0xd8d4cc;
const GUN = 0x2a2a2a;
const GUN_DARK = 0x111111;

const HIP_HEIGHT = 28; // hauteur des hanches : c'est là que le haut du corps pivote
const SHOULDER_PIVOT = 45; // hauteur de l'épaule : l'arme pivote autour pour suivre la visée

// Côté client, le personnage ne fait que s'afficher : la logique (déplacements,
// vie, collisions) est sur le serveur.
//
// Le personnage regarde vers +x (comme en 2D). Sa droite est +z.
// Structure :
//   root
//   ├─ jambes (une par côté) : hanche -> genou -> mollet, chaussette, basket
//   └─ upper (pivote aux hanches : balancement, penché en avant quand il avance)
//      └─ model (remet les coordonnées à la hauteur du sol)
//         ├─ short, ceinture, tee-shirt, cou, tête, cheveux, visage
//         └─ weapon (pivote à l'épaule) -> rig : le fusil, les deux bras et les deux mains (tout recule quand il tire)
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
    this.air = 0;        // 0 = au sol, 1 = en l'air (poses lissées)
    this.slide = 0;      // 0 = debout, 1 = glissade
    this.aim = 0;        // inclinaison de la visée (radians, positif = vers le haut)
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

  // À appeler après animate(), à chaque image : pose en l'air, pose de glissade, arme inclinée selon la visée.
  //   air : vrai si elle n'est pas au sol ; slide : vrai pendant la glissade ; pitch : inclinaison de la visée
  pose(dt, air, slide, pitch) {
    if (!this.upper) return;
    const k = Math.min(1, dt * 14);
    this.air += ((air ? 1 : 0) - this.air) * k;
    this.slide += ((slide ? 1 : 0) - this.slide) * k;
    this.aim += (Math.max(-0.7, Math.min(0.7, pitch || 0)) - this.aim) * k;

    // Glissade : le corps bascule en arrière et descend, les jambes partent devant
    this.upper.position.y = HIP_HEIGHT - this.slide * 12 + this.air * 1.5;
    this.upper.rotation.z += this.slide * 0.9 + this.air * -0.1;
    this.legs.forEach((leg, i) => {
      leg.hip.rotation.z = leg.hip.rotation.z * (1 - this.slide) + (1.35 + i * 0.1) * this.slide
        + (i === 0 ? -0.7 : 0.35) * this.air * (1 - this.slide);
      leg.knee.rotation.z = leg.knee.rotation.z * (1 - this.slide) - 0.2 * this.slide - 0.9 * this.air * (1 - this.slide);
    });

    // L'arme suit la hauteur de visée (le fusil pivote autour de l'épaule)
    this.weapon.rotation.z += this.aim;
  }

  // Fabrique le personnage en 3D : un homme aux proportions réalistes (tee-shirt, short cargo, baskets).
  toMesh(palette = PALETTES.red) {
    const root = new THREE.Group();
    this.materials = [];
    this.legs = [];

    const material = (color) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0 });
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
    const box = (parent, w, h, d, color, x, y, z) => put(parent, new THREE.BoxGeometry(w, h, d), color, x, y, z);
    const ball = (parent, r, color, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = put(parent, new THREE.SphereGeometry(r, 14, 12), color, x, y, z);
      m.scale.set(sx, sy, sz);
      return m;
    };
    // Un cylindre vertical (rTop en haut, rBottom en bas), éventuellement aplati : sx = épaisseur avant-arrière, sz = largeur
    const cyl = (parent, rTop, rBottom, h, color, x, y, z, sx = 1, sz = 1) => {
      const m = put(parent, new THREE.CylinderGeometry(rTop, rBottom, h, 14), color, x, y, z);
      m.scale.set(sx, 1, sz);
      return m;
    };
    // Un membre rond tendu entre deux points : rFrom au départ, rTo à l'arrivée
    const limb = (parent, from, to, rFrom, rTo, color) => {
      const a = new THREE.Vector3(...from);
      const b = new THREE.Vector3(...to);
      const dir = b.clone().sub(a);
      const m = put(parent, new THREE.CylinderGeometry(rTo, rFrom, dir.length(), 12), color, 0, 0, 0);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      return m;
    };
    const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

    // ---------- Les jambes : cuisse (short), genou, mollet, chaussette, basket ----------
    [-3.8, 3.8].forEach((z) => {
      const hip = new THREE.Group();
      hip.position.set(0, HIP_HEIGHT, z);
      root.add(hip);

      cyl(hip, 4.7, 4.1, 12.6, SHORTS, 0, -6.3, 0);                 // la cuisse, dans le short qui s'arrête au genou
      cyl(hip, 4.3, 4.35, 1.2, SHORTS_DARK, 0, -12.2, 0);            // l'ourlet du short
      box(hip, 2.6, 4.6, 1.6, SHORTS_DARK, 0.4, -6.2, Math.sign(z) * 4.5); // la poche cargo, sur le côté

      const knee = new THREE.Group();
      knee.position.set(0, -12.5, 0);
      hip.add(knee);

      ball(knee, 2.8, SKIN, 0, -0.3, 0);                             // le genou
      cyl(knee, 2.9, 2.0, 10.5, SKIN, 0, -5.4, 0);                   // le mollet
      cyl(knee, 2.5, 2.4, 2.6, SOLE, 0, -10.3, 0);                   // la chaussette
      box(knee, 7.2, 3.6, 5.0, SHOE, 0.6, -12.3, 0);                 // la basket : l'arrière et le dessus
      box(knee, 2.2, 1.0, 5.2, SHOE_ACCENT, 0.4, -12.0, 0);          // la bande sur le côté
      ball(knee, 2.7, SHOE, 5.0, -13.3, 0, 1.4, 0.85, 0.95);         // le bout arrondi
      box(knee, 11.8, 1.7, 5.4, SOLE, 2.2, -14.65, 0);               // la semelle

      this.legs.push({ hip, knee });
    });

    // ---------- Le haut du corps ----------
    this.upper = new THREE.Group();
    this.upper.position.set(0, HIP_HEIGHT, 0);
    root.add(this.upper);

    const model = new THREE.Group();   // coordonnées à partir du sol, pour écrire les hauteurs plus facilement
    model.position.set(0, -HIP_HEIGHT, 0);
    this.upper.add(model);

    cyl(model, 5.3, 5.4, 6, SHORTS, 0, 28.6, 0, 0.82, 1.5);          // le bassin, dans le short
    cyl(model, 5.45, 5.45, 1.3, BELT, 0, 31.2, 0, 0.82, 1.5);        // la ceinture
    box(model, 0.7, 1.3, 1.6, 0xb8a46a, 4.55, 31.2, 0);              // la boucle
    cyl(model, 4.85, 5.3, 17.6, palette.shirt, 0, 40.2, 0, 0.8, 1.55); // le tee-shirt (torse)
    cyl(model, 4.9, 4.9, 1.0, palette.shirtDark, 0, 32.3, 0, 0.81, 1.56); // l'ourlet du tee-shirt

    // Le cou, le col du tee-shirt et la tête
    cyl(model, 1.9, 2.2, 3.8, SKIN, 0, 49.6, 0);
    const collar = put(model, new THREE.TorusGeometry(2.5, 0.55, 8, 18), palette.shirtDark, 0, 48.7, 0);
    collar.rotation.x = Math.PI / 2;
    ball(model, 4.3, SKIN, 0, 54.2, 0, 0.98, 1.2, 0.92);             // la tête
    ball(model, 0.95, SKIN, 0, 54.4, -4.0, 0.7, 1.3, 0.8);           // oreilles
    ball(model, 0.95, SKIN, 0, 54.4, 4.0, 0.7, 1.3, 0.8);
    ball(model, 0.85, SKIN, 4.25, 53.6, 0, 0.9, 1.1, 0.9);           // le nez
    [-1.7, 1.7].forEach((z) => {
      ball(model, 0.55, 0x15110e, 3.75, 54.9, z, 0.5, 1, 1);         // les yeux
      box(model, 0.5, 0.35, 1.9, HAIR, 3.8, 56.0, z);                // les sourcils
    });
    box(model, 0.5, 0.35, 2.4, 0x5a2a22, 3.95, 51.9, 0);             // la bouche

    // Les cheveux courts : une calotte inclinée vers l'arrière, pour laisser voir le front
    const hair = put(model, new THREE.SphereGeometry(4.55, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), HAIR, 0, 54.5, 0);
    hair.scale.set(1.0, 1.2, 0.95);
    hair.rotation.z = 0.32;

    // ---------- Le fusil, les bras et les mains ----------
    // weapon pivote à l'épaule ; rig remet les coordonnées à zéro ; gun est le fusil réduit à une taille réaliste
    this.weapon = new THREE.Group();
    this.weapon.position.set(0, SHOULDER_PIVOT, 0);
    model.add(this.weapon);
    const rig = new THREE.Group();
    rig.position.set(0, -SHOULDER_PIVOT, 0);
    this.weapon.add(rig);

    const GS = 0.62;                                   // échelle du fusil
    const OX = 3.8, OY = 15.6, OZ = 2.5;               // où il est posé (sa crosse contre l'épaule)
    const gun = new THREE.Group();
    gun.position.set(OX, OY, OZ);
    gun.scale.setScalar(GS);
    rig.add(gun);
    const G = (x, y, z) => [x * GS + OX, y * GS + OY, z * GS + OZ]; // coordonnées du fusil -> coordonnées du corps
    const Z = 6.5;

    box(gun, 18, 5, 4, GUN, 15, 39, Z);                         // le boîtier
    box(gun, 13, 4.4, 4.4, 0x333333, 30.5, 38.8, Z);            // le garde-main
    box(gun, 19, 1.8, 1.8, GUN_DARK, 46.5, 39.4, Z);            // le canon
    box(gun, 3, 2.8, 2.8, 0x0a0a0a, 57.5, 39.4, Z);             // le frein de bouche
    box(gun, 8, 4.6, 3.4, 0x333333, 2, 38, Z);                  // la crosse
    box(gun, 3, 7, 3, GUN, 11, 34.5, Z).rotation.z = 0.35;      // la poignée
    box(gun, 3.6, 9, 3.6, GUN_DARK, 19, 33.5, Z).rotation.z = -0.15; // le chargeur
    box(gun, 22, 1.2, 2.4, GUN_DARK, 17, 42.1, Z);              // le rail du dessus
    box(gun, 5, 3, 3.2, 0x0d0d0d, 14, 44, Z);                   // le viseur point rouge

    // Le flash au bout du canon, visible un court instant quand il tire
    this.muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(3.5, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffc04a }));
    this.muzzleFlash.position.set(61, 39.4, Z);
    this.muzzleFlash.visible = false;
    gun.add(this.muzzleFlash);

    // Un bras : manche de tee-shirt sur le haut, peau ensuite, main avec son pouce
    const arm = (shoulder, elbow, hand, side) => {
      ball(rig, 3.0, palette.shirt, shoulder[0], shoulder[1], shoulder[2]);          // l'épaule
      const sleeveEnd = lerp3(shoulder, elbow, 0.5);
      limb(rig, shoulder, sleeveEnd, 3.0, 2.8, palette.shirt);                        // la manche courte
      limb(rig, sleeveEnd, elbow, 2.4, 2.1, SKIN);                                    // le haut du bras
      ball(rig, 2.1, SKIN, elbow[0], elbow[1], elbow[2]);                             // le coude
      limb(rig, elbow, hand, 2.1, 1.6, SKIN);                                         // l'avant-bras
      ball(rig, 2.0, SKIN, hand[0], hand[1], hand[2], 1.1, 0.9, 1);                   // la main
      ball(rig, 0.85, SKIN, hand[0] + 0.5, hand[1] + 1.5, hand[2] - side * 1.9);      // le pouce
    };
    // Bras droit : il tient la poignée. Bras gauche : il soutient le garde-main.
    arm([0, 46.2, 8.0], [4.2, 39.6, 10.4], G(11, 35.5, Z), 1);
    arm([0, 46.2, -8.0], [9.5, 40.2, -3.8], G(22, 36.8, Z), -1);

    root.scale.setScalar(CHAR_SCALE);
    return root;
  }
}
