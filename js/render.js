// Rod Rivals: the 3D table. Draws a "view" of the match (from the local simulation, or from the host's snapshots).
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { L, W, G, GH, ND, BR, POS, humanZone } from './sim.js';

export const TEAM_COLORS = [
  { shirt: 0xff8a14, trim: 0x2b1b0e, shorts: 0x2a2d3a, keeper: 0x3b2f6b, css: '#f2a23a' }, // Amber
  { shirt: 0x0b9e92, trim: 0xf4efe6, shorts: 0xf1ede4, keeper: 0xc9d64a, css: '#22b3a8' }, // Teal
];
export const PLAYER_COLORS = ['#ffffff', '#ffd84d', '#ff7ad9', '#8cffcf'];

const WALL_H = 0.75;      // wooden rail
const GLASS_H = 2.2;      // clear side panels above the rail
const ROD_Y = 2.45;
const SKINS = [0xf1c7a3, 0xd9a27c, 0xb7774f, 0x8a5634, 0x5e3b25, 0xe8b996];
const HAIRS = [0x1d1511, 0x3b2516, 0x6b4423, 0xc49a5b, 0x151515, 0x8b3a1e];

export class TableRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.82;
    r.outputColorSpace = THREE.SRGBColorSpace;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0a09);
    scene.fog = new THREE.Fog(0x0d0a09, 60, 130);
    const pm = new THREE.PMREMGenerator(r);
    scene.environment = pm.fromScene(new RoomEnvironment(r), 0.04).texture;
    scene.environmentIntensity = 0.22;

    this.camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.5, 300);
    this.cam = { x: 0, look: new THREE.Vector3(0, 0, 1.5), shake: 0, t: 0, zoom: 0 };

    this.buildLights();
    this.buildRoom();
    this.buildTable();
    this.buildBall();
    this.buildFx();
    this.figures = [];
    this.locals = [];   // [{ index, color, label }]
    this.zoneMeshes = [];
    this.beads = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // ---------------------------------------------------------------- scene
  buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x8fa6c8, 0x3a2414, 0.4));
    const key = this.key = new THREE.SpotLight(0xffe2b8, 500, 0, Math.PI / 5.2, 0.55, 1.15);
    key.position.set(0, 46, 9);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 20; key.shadow.camera.far = 70;
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    s.add(key, key.target);
    // Two warm pools over each half, no shadows (cheap), make the felt glow under "lamps".
    for (const x of [-11, 11]) {
      const p = new THREE.PointLight(0xffb871, 45, 34, 1.6);
      p.position.set(x, 13, 2);
      s.add(p);
    }
    const rim = new THREE.DirectionalLight(0x6f9fff, 0.9);
    rim.position.set(-10, 14, -30);
    s.add(rim);
  }

  buildRoom() {
    const s = this.scene;
    // Floor far below: dark boards.
    const floorTex = woodTexture(1024, 1024, ['#2a1a12', '#24160f', '#30200f'], 34, true);
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(6, 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.8, color: 0x8a7a70 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -11; floor.receiveShadow = true;
    s.add(floor);
    // Back wall with string lights and a neon sign: the bar the table stands in.
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(240, 70), new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 0.95 }));
    wall.position.set(0, 20, -52);
    s.add(wall);
    const bulbs = new THREE.Group();
    const bulbMat = new THREE.SpriteMaterial({ map: glowTexture('#ffcf8a'), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    for (let i = 0; i < 46; i++) {
      const x = -70 + i * 3.1, y = 23 + Math.cos(i * 0.42) * 2.2 - Math.abs(Math.sin(i * 0.21)) * 3;
      const sp = new THREE.Sprite(bulbMat); sp.position.set(x, y, -50); sp.scale.setScalar(2.4 + (i % 3) * 0.4);
      bulbs.add(sp);
    }
    s.add(bulbs);
    this.bulbs = bulbs;
    const neon = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), new THREE.MeshBasicMaterial({ map: neonTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    neon.position.set(18, 33, -50.5);
    s.add(neon);
    this.neon = neon;
    // Dust in the lamp light.
    const n = 260, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 50; pos[i * 3 + 1] = Math.random() * 22 + 1; pos[i * 3 + 2] = (Math.random() - 0.5) * 30; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.09, color: 0xffe0b0, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.add(this.dust);
  }

  buildTable() {
    const s = this.scene;
    const table = this.table = new THREE.Group();
    s.add(table);
    // Playing surface.
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(2 * L + 2 * ND + 0.2, 2 * W), new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.92, metalness: 0 }));
    felt.rotation.x = -Math.PI / 2; felt.receiveShadow = true;
    table.add(felt);

    const wood = new THREE.MeshPhysicalMaterial({ map: woodTexture(1024, 256, ['#5a2f17', '#4a2512', '#6b3a1c'], 70), roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.25 });
    wood.map.wrapS = wood.map.wrapT = THREE.RepeatWrapping;
    const darkWood = new THREE.MeshPhysicalMaterial({ map: wood.map, color: 0x7a6a60, roughness: 0.5, clearcoat: 0.6 });
    const brass = new THREE.MeshStandardMaterial({ color: 0x9c7a3e, metalness: 1, roughness: 0.38 });
    const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; table.add(b); return b; };
    const T = 0.9; // rail thickness
    const outerL = L + ND + T;
    // Side rails and cabinet body.
    for (const sz of [1, -1]) {
      box(2 * outerL, WALL_H, T, wood, 0, WALL_H / 2, sz * (W + T / 2));
      box(2 * outerL + 0.3, 0.16, T + 0.3, brass, 0, WALL_H + 0.02, sz * (W + T / 2));
    }
    box(2 * outerL, 3.2, 2 * W + 2 * T, darkWood, 0, -1.65, 0);
    // Legs.
    for (const sx of [1, -1]) for (const sz of [1, -1]) box(1.6, 8, 1.6, darkWood, sx * (outerL - 1.6), -7, sz * (W - 0.4));
    // End walls with the goal mouth cut out, and the goal box behind.
    for (const sx of [1, -1]) {
      const sideLen = W - G;
      for (const sz of [1, -1]) box(T, WALL_H + 0.9, sideLen, wood, sx * (L + T / 2), (WALL_H + 0.9) / 2, sz * (G + sideLen / 2));
      box(T, 0.7, 2 * G + 0.2, wood, sx * (L + T / 2), GH + 0.35, 0); // over the goal
      // Goal box: back and sides in dark wood, roof open so the camera sees in.
      box(T * 0.6, GH + 0.7, 2 * G + 2 * T * 0.6, darkWood, sx * (L + ND + T * 0.3), (GH + 0.7) / 2, 0);
      for (const sz of [1, -1]) box(ND, GH + 0.7, T * 0.6, darkWood, sx * (L + ND / 2), (GH + 0.7) / 2, sz * (G + T * 0.3));
      // Posts and bar: white enamel.
      const postMat = new THREE.MeshPhysicalMaterial({ color: 0xf4f1ea, roughness: 0.3, clearcoat: 1 });
      for (const sz of [1, -1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, GH, 16), postMat); p.position.set(sx * L, GH / 2, sz * G); p.castShadow = true; table.add(p); }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2 * G, 16), postMat); bar.rotation.x = Math.PI / 2; bar.position.set(sx * L, GH, 0); bar.castShadow = true; table.add(bar);
      // Net.
      table.add(netMesh(sx));
    }
    // Clear side panels (acrylic) that the rods run through.
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd9ff, metalness: 0, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.08, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
    for (const sz of [1, -1]) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(2 * outerL - 0.4, GLASS_H), glass);
      g.position.set(0, WALL_H + GLASS_H / 2 + 0.1, sz * (W + 0.35));
      table.add(g);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(2 * outerL - 0.4, 0.06, 0.08), new THREE.MeshStandardMaterial({ color: 0xd8ecff, emissive: 0x6f8fb0, emissiveIntensity: 0.05, roughness: 0.1, transparent: true, opacity: 0.35 }));
      edge.position.set(0, WALL_H + GLASS_H + 0.1, sz * (W + 0.35));
      table.add(edge);
    }
    // Rods: one per line of figures, sliding with them, handles on the owner's side.
    const chrome = new THREE.MeshStandardMaterial({ color: 0x8d949c, metalness: 1, roughness: 0.22 });
    this.rods = [];
    const lines = new Map();
    POS.forEach((p, i) => { const k = p.team + ':' + p.role; if (!lines.has(k)) lines.set(k, { team: p.team, role: p.role, x: p.rodX, idx: [] }); lines.get(k).idx.push(i); });
    for (const line of lines.values()) {
      const grp = new THREE.Group();
      const len = 2 * W + 7;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, len, 12), chrome);
      rod.rotation.x = Math.PI / 2; rod.castShadow = true;
      grp.add(rod);
      const side = line.team === 0 ? 1 : -1;
      const handle = new THREE.Group();
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.24, 1.8, 18), new THREE.MeshPhysicalMaterial({ color: TEAM_COLORS[line.team].shirt, roughness: 0.55, clearcoat: 0.3 }));
      grip.rotation.x = Math.PI / 2; grip.castShadow = true;
      handle.add(grip);
      for (let k = -2; k <= 2; k++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.035, 8, 20), new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 0.8 })); ring.position.z = k * 0.32; handle.add(ring); }
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 10), new THREE.MeshPhysicalMaterial({ color: 0x15100c, roughness: 0.4, clearcoat: 0.6 })); cap.position.z = 0.95; handle.add(cap);
      handle.position.z = side * (len / 2 - 0.2);
      if (side < 0) handle.rotation.y = Math.PI;
      grp.add(handle);
      // Bumper rings either side of the figures' span.
      for (const sz of [1, -1]) { const b = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.05, 8, 16), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 })); b.position.z = sz * (W + 0.15); grp.add(b); }
      grp.position.set(line.x, ROD_Y, 0);
      table.add(grp);
      this.rods.push({ ...line, grp, rod, spin: 0, spinV: 0, z: 0 });
    }
    // Brass score beads on a wire along the far rail: one bead per goal needed.
    this.beadGroup = new THREE.Group();
    table.add(this.beadGroup);
  }

  setTarget(target) {
    const g = this.beadGroup;
    while (g.children.length) g.remove(g.children[0]);
    this.beads = [[], []];
    const y = WALL_H + 0.5, z = -(W + 0.55);
    for (let t = 0; t < 2; t++) {
      const x0 = t === 0 ? -L + 1 : 4, x1 = t === 0 ? -4 : L - 1;
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, x1 - x0 + 1, 8), new THREE.MeshStandardMaterial({ color: 0xd9c7a1, metalness: 1, roughness: 0.25 }));
      wire.rotation.z = Math.PI / 2; wire.position.set((x0 + x1) / 2, y, z); g.add(wire);
      for (const xe of [x0 - 0.5, x1 + 0.5]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 8), wire.material); post.position.set(xe, y - 0.25, z); g.add(post); }
      for (let i = 0; i < target; i++) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), new THREE.MeshPhysicalMaterial({ color: 0xe9dcc0, roughness: 0.35, clearcoat: 1, emissive: TEAM_COLORS[t].shirt, emissiveIntensity: 0 }));
        bead.scale.set(0.7, 1, 1);
        bead.castShadow = true;
        const xFree = t === 0 ? x0 + 0.35 + i * 0.6 : x1 - 0.35 - i * 0.6;      // waiting end (outer)
        const xWon = t === 0 ? x1 - 0.35 - (target - 1 - i) * 0.6 : x0 + 0.35 + (target - 1 - i) * 0.6; // scored end (inner)
        bead.userData = { xFree, xWon, x: xFree };
        bead.position.set(xFree, y, z);
        g.add(bead);
        this.beads[t].push(bead);
      }
    }
  }

  buildBall() {
    const tex = ballTexture();
    const m = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
    const ball = this.ball = new THREE.Mesh(new THREE.SphereGeometry(BR, 32, 20), m);
    ball.castShadow = true;
    this.scene.add(ball);
    // Soft contact shadow that reads the ball's height.
    const sh = this.ballShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), new THREE.MeshBasicMaterial({ map: glowTexture('#000000', true), transparent: true, opacity: 0.5, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.02;
    this.scene.add(sh);
    this.trail = [];
    const tm = new THREE.SpriteMaterial({ map: glowTexture('#ffffff'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.0 });
    for (let i = 0; i < 12; i++) { const sp = new THREE.Sprite(tm.clone()); sp.scale.setScalar(0.5); this.scene.add(sp); this.trail.push(sp); }
    this.trailPos = [];
  }

  buildFx() {
    this.particles = [];
    const dustTex = glowTexture('#ffffff');
    this.puffMat = new THREE.SpriteMaterial({ map: dustTex, transparent: true, depthWrite: false });
    for (let i = 0; i < 140; i++) {
      const sp = new THREE.Sprite(this.puffMat.clone()); sp.visible = false; this.scene.add(sp);
      this.particles.push({ sp, life: 0 });
    }
    this.confetti = [];
    const cg = new THREE.PlaneGeometry(0.22, 0.12);
    for (let i = 0; i < 180; i++) {
      const m = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.2 }));
      m.visible = false; this.scene.add(m);
      this.confetti.push({ m, life: 0, v: new THREE.Vector3(), r: new THREE.Vector3() });
    }
    // Charge ring for the local player's shot power.
    this.chargeRings = [];
  }

  // ---------------------------------------------------------------- players
  setRoster(roster, locals) {
    for (const f of this.figures) if (f) this.scene.remove(f.root);
    for (const z of this.zoneMeshes) this.scene.remove(z);
    this.zoneMeshes = [];
    this.locals = locals || [];
    this.figures = POS.map((pos, i) => {
      const r = roster[i];
      if (!r || r.kind === 'empty') return null;
      const f = makeFigure(pos.team, pos.role === 'gk', i);
      this.scene.add(f.root);
      const local = this.locals.find((l) => l.index === i);
      if (r.kind === 'human' || local) {
        const color = local ? local.color : '#e8e2d6';
        f.ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: local ? 0.95 : 0.55, depthWrite: false }));
        f.ring.rotation.x = -Math.PI / 2; f.ring.position.y = 0.03;
        f.root.add(f.ring);
        f.label = makeLabel(local ? local.label : (r.name || 'Player'), color, !!local);
        f.label.position.y = 2.55;
        f.root.add(f.label);
        if (local) {
          f.charge = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 48, 1, 0, 0.001), new THREE.MeshBasicMaterial({ color: 0xffc04a, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
          f.charge.rotation.x = -Math.PI / 2; f.charge.position.y = 0.04;
          f.root.add(f.charge);
          const zm = zoneMesh(humanZone(pos), color);
          this.scene.add(zm); this.zoneMeshes.push(zm);
          f.zone = zm;
        }
      }
      f.name = r.name; f.kind = r.kind;
      return f;
    });
  }

  // ---------------------------------------------------------------- per frame
  // view: { st, stT, sc, tg, b: {x,y,z,vx,vy,vz,owner}, p: [ {x,z,vx,vz,face,dive,down,kick,charge,stun,cel,auto} | null ] }
  render(view, dt, opts = {}) {
    const time = (this.cam.t += dt);
    const b = view.b;
    // Figures.
    view.p.forEach((p, i) => {
      const f = this.figures[i];
      if (!f || !p) return;
      animateFigure(f, p, dt, time, b.owner === i);
      if (f.ring) {
        const pulse = 0.85 + Math.sin(time * 5) * 0.15;
        f.ring.scale.setScalar(pulse);
        f.ring.rotation.z = -f.inner.rotation.y;
      }
      if (f.charge) {
        const c = p.charge || 0;
        if (c > 0.01 && b.owner === i) {
          f.charge.visible = true;
          f.charge.geometry.dispose();
          f.charge.geometry = new THREE.RingGeometry(0.85, 1.05, 48, 1, Math.PI / 2, -Math.PI * 2 * c);
          f.charge.material.color.setHSL(0.13 - c * 0.13, 1, 0.55);
        } else f.charge.visible = false;
      }
      if (f.label) f.label.material.opacity = p.auto ? 0.45 : 1;
    });
    // Rods follow their figures across, and spin on a kick.
    for (const rod of this.rods) {
      let sum = 0, n = 0, home = 0;
      for (const i of rod.idx) if (view.p[i]) { sum += view.p[i].z; home += POS[i].home.z; n++; }
      const target = n ? (sum - home) / n : 0;
      rod.z += (target - rod.z) * Math.min(1, dt * 10);
      rod.grp.position.z = Math.max(-2.5, Math.min(2.5, rod.z));
      rod.spinV *= Math.pow(0.02, dt); rod.spin += rod.spinV * dt;
      rod.grp.rotation.z = Math.sin(rod.spin) * 0.6 * Math.min(1, Math.abs(rod.spinV) / 10);
      rod.grp.visible = n > 0;
    }
    // Ball.
    const ball = this.ball;
    const prev = ball.position.clone();
    ball.position.set(b.x, b.y, b.z);
    const mv = ball.position.clone().sub(prev); mv.y = 0;
    const dist = mv.length();
    if (dist > 0.0001 && dist < 3) {
      const axis = new THREE.Vector3(mv.z, 0, -mv.x).normalize();
      ball.rotateOnWorldAxis(axis, dist / BR);
    }
    this.ballShadow.position.set(b.x, 0.02, b.z);
    const hs = 1 + (b.y - BR) * 0.45;
    this.ballShadow.scale.setScalar(hs);
    this.ballShadow.material.opacity = 0.5 / (hs * hs);
    // Trail when fast.
    const sp = Math.hypot(b.vx, b.vz);
    this.trailPos.unshift(ball.position.clone()); if (this.trailPos.length > 12) this.trailPos.pop();
    this.trail.forEach((s, k) => {
      const q = this.trailPos[k];
      if (!q || sp < 13 || b.owner >= 0) { s.material.opacity = 0; return; }
      s.position.copy(q); s.scale.setScalar(0.62 * (1 - k / 12));
      s.material.opacity = Math.min(1, (sp - 13) / 10) * 0.35 * (1 - k / 12);
      s.material.color.setHSL(0.1, 0.6, 0.85);
    });
    // Beads.
    if (this.beads) for (let t = 0; t < 2; t++) this.beads[t].forEach((bead, i) => {
      const won = i >= this.beads[t].length - view.sc[t];
      const tx = won ? bead.userData.xWon : bead.userData.xFree;
      bead.userData.x += (tx - bead.userData.x) * Math.min(1, dt * 8);
      bead.position.x = bead.userData.x;
      bead.material.emissiveIntensity += ((won ? 0.55 : 0) - bead.material.emissiveIntensity) * Math.min(1, dt * 4);
    });
    // Zone outlines breathe gently.
    for (const z of this.zoneMeshes) z.material.opacity = 0.55 + Math.sin(time * 2.2) * 0.15;
    this.updateFx(dt);
    // Dust drifts.
    const dp = this.dust.geometry.attributes.position;
    for (let i = 0; i < dp.count; i++) { let y = dp.getY(i) + dt * 0.25; if (y > 23) y = 1; dp.setY(i, y); dp.setX(i, dp.getX(i) + Math.sin(time * 0.3 + i) * dt * 0.08); }
    dp.needsUpdate = true;
    this.neon.material.opacity = 0.85 + (Math.sin(time * 37) > 0.97 ? -0.4 : 0) + Math.sin(time * 3) * 0.05;
    this.updateCamera(view, dt, opts);
    this.renderer.render(this.scene, this.camera);
  }

  updateCamera(view, dt, opts) {
    const c = this.cam, b = view.b;
    const aspect = this.camera.aspect;
    // Fit the table's width; on narrow screens back off further and pan more.
    const fovH = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * aspect);
    const needW = aspect < 0.8 ? 8.5 : aspect < 1.2 ? 12 : 17.5;
    const distFit = needW / Math.tan(fovH / 2);
    let focus = b.x;
    if (opts.focus != null) focus = b.x * 0.75 + opts.focus * 0.25;
    if (opts.attract) focus = Math.sin(c.t * 0.07) * 8;
    const panRange = aspect < 0.8 ? L - 6 : aspect < 1.2 ? L - 4 : 10;
    const tx = Math.max(-panRange, Math.min(panRange, focus * (aspect < 1.2 ? 0.9 : 0.62)));
    c.x += (tx - c.x) * Math.min(1, dt * 2.2);
    const goalNear = view.st === 'goal' ? Math.min(1, view.stT * 1.5) * (view.stT < 2.6 ? 1 : Math.max(0, 1 - (view.stT - 2.6) * 2)) : 0;
    c.zoom += ((goalNear ? 0.22 : 0) - c.zoom) * Math.min(1, dt * 2);
    const dist = Math.max(aspect < 0.8 ? 30 : 27, distFit) * (1 - c.zoom);
    const elev = 0.74; // radians above the table
    const lookZ = 1.2;
    const gx = view.st === 'goal' ? (b.x > 0 ? 1 : -1) * 6 * goalNear : 0;
    const cx = c.x + gx;
    this.camera.position.set(cx, Math.sin(elev) * dist, lookZ + Math.cos(elev) * dist);
    c.look.set(cx * 0.96, 0, lookZ);
    if (c.shake > 0) {
      c.shake = Math.max(0, c.shake - dt * 1.8);
      const s = c.shake * c.shake * 0.6;
      this.camera.position.x += (Math.random() - 0.5) * s; this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(c.look);
  }

  // ---------------------------------------------------------------- effects
  event(e, view) {
    const b = view.b;
    if (e.k === 'kick') {
      const f = this.figures[e.p];
      const rod = this.rods.find((r) => r.idx.includes(e.p));
      if (rod) rod.spinV = 10 + (e.power || 0.5) * 18;
      this.puff(e.x ?? b.x, e.z ?? b.z, e.kind === 'shot' ? 10 : 5, 0xcfe8c8);
      if (e.kind === 'shot') this.cam.shake = Math.max(this.cam.shake, 0.25 + (e.power || 0) * 0.35);
      void f;
    } else if (e.k === 'goal') {
      this.cam.shake = 1.1;
      const gx = e.team === 0 ? L + 0.6 : -L - 0.6;
      this.burst(gx, 1.2, 0, e.team);
      this.flash = 1;
    } else if (e.k === 'save' || e.k === 'parry') {
      this.puff(b.x, b.z, 12, 0xffffff);
      this.cam.shake = Math.max(this.cam.shake, 0.35);
    } else if (e.k === 'post' || e.k === 'bar') {
      this.cam.shake = Math.max(this.cam.shake, 0.3);
      this.puff(b.x, b.z, 6, 0xffffff);
    } else if (e.k === 'tackle') {
      this.puff(b.x, b.z, 8, 0xd6c9a8);
    } else if (e.k === 'dive') {
      const p = view.p[e.p]; if (p) this.puff(p.x, p.z, 8, 0xcfe8c8);
    } else if (e.k === 'over') {
      this.burst(0, 3, 0, e.team, 180);
    }
  }

  puff(x, z, n, color) {
    for (let i = 0; i < n; i++) {
      const p = this.particles.find((q) => q.life <= 0);
      if (!p) return;
      p.life = p.max = 0.5 + Math.random() * 0.4;
      p.sp.visible = true;
      p.sp.position.set(x + (Math.random() - 0.5) * 0.4, 0.15 + Math.random() * 0.2, z + (Math.random() - 0.5) * 0.4);
      p.v = new THREE.Vector3((Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3);
      p.sp.material.color.setHex(color);
      p.size = 0.35 + Math.random() * 0.4;
    }
  }

  burst(x, y, z, team, n = 140) {
    const cols = [TEAM_COLORS[team].shirt, 0xffe7a8, 0xffffff, TEAM_COLORS[team].shirt];
    let k = 0;
    for (const c of this.confetti) {
      if (k >= n) break;
      if (c.life > 0) continue;
      k++;
      c.life = 2.2 + Math.random() * 1.6;
      c.m.visible = true;
      c.m.position.set(x + (Math.random() - 0.5) * 2, y, z + (Math.random() - 0.5) * 5);
      const a = Math.random() * Math.PI * 2;
      const toward = x > 0 ? -1 : x < 0 ? 1 : 0;
      c.v.set(toward * (2 + Math.random() * 7) + Math.cos(a) * 2.5, 7 + Math.random() * 8, Math.sin(a) * 5);
      c.r.set(Math.random() * 10, Math.random() * 10, Math.random() * 10);
      c.m.material.color.setHex(cols[k % cols.length]);
      c.m.material.emissive.setHex(cols[k % cols.length]); c.m.material.emissiveIntensity = 0.25;
    }
  }

  updateFx(dt) {
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { p.sp.visible = false; continue; }
      p.v.y -= 3 * dt; p.v.multiplyScalar(1 - dt * 2.5);
      p.sp.position.addScaledVector(p.v, dt);
      const k = p.life / p.max;
      p.sp.material.opacity = k * 0.5;
      p.sp.scale.setScalar(p.size * (1.6 - k));
    }
    for (const c of this.confetti) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0 || c.m.position.y < -0.1) { c.m.visible = false; c.life = 0; continue; }
      c.v.y -= 9 * dt; c.v.multiplyScalar(1 - dt * 1.6);
      if (c.m.position.y < 0.05) { c.v.set(0, 0, 0); c.m.position.y = 0.05; }
      c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += c.r.x * dt; c.m.rotation.y += c.r.y * dt; c.m.rotation.z += c.r.z * dt;
    }
    if (this.flash) { this.flash = Math.max(0, this.flash - dt * 1.5); }
    this.key.intensity = 500 * (1 + (this.flash || 0) * 0.6);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  // World position of a figure's head on screen, for HTML overlays.
  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2, behind: v.z > 1 };
  }
}

// ---------------------------------------------------------------- figure model
const geoCache = {};
function geo(key, make) { return geoCache[key] || (geoCache[key] = make()); }
const shirtTexCache = {};

function makeFigure(team, keeper, i) {
  const col = TEAM_COLORS[team];
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  const inner = new THREE.Group();
  root.add(tilt); tilt.add(inner);
  const key = team + (keeper ? 'k' : 'o');
  const shirtTex = shirtTexCache[key] || (shirtTexCache[key] = shirtTexture(keeper ? col.keeper : col.shirt, col.trim, keeper));
  const lacquer = (c, extra = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.45, clearcoat: 0.7, clearcoatRoughness: 0.2, envMapIntensity: 0.6, ...extra });
  const shirt = lacquer(0xffffff, { map: shirtTex });
  const shorts = lacquer(keeper ? 0x1d1d22 : col.shorts);
  const skin = lacquer(SKINS[(i * 7 + team * 3) % SKINS.length], { roughness: 0.5, clearcoat: 0.6 });
  const hair = lacquer(HAIRS[(i * 5 + 1) % HAIRS.length], { roughness: 0.7, clearcoat: 0.2 });
  const sock = lacquer(keeper ? 0x1d1d22 : col.shirt);
  const boot = lacquer(0x141414, { roughness: 0.3 });
  const mesh = (g, m) => { const x = new THREE.Mesh(g, m); x.castShadow = true; return x; };

  const torso = mesh(geo('torso', () => new THREE.CapsuleGeometry(0.25, 0.42, 6, 18)), shirt);
  torso.position.y = 1.2; torso.scale.set(1, 1, 1.12);
  inner.add(torso);
  const hip = mesh(geo('hip', () => new THREE.CylinderGeometry(0.255, 0.23, 0.3, 18)), shorts);
  hip.position.y = 0.86; hip.scale.z = 1.12;
  inner.add(hip);
  const head = mesh(geo('head', () => new THREE.SphereGeometry(0.19, 20, 14)), skin);
  head.position.y = 1.72;
  inner.add(head);
  const hairM = mesh(geo('hair', () => new THREE.SphereGeometry(0.2, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)), hair);
  hairM.position.y = 1.74; hairM.rotation.z = 0.25;
  inner.add(hairM);
  const neck = mesh(geo('neck', () => new THREE.CylinderGeometry(0.08, 0.09, 0.14, 10)), skin);
  neck.position.y = 1.55; inner.add(neck);
  const legs = [], arms = [];
  for (const s of [1, -1]) {
    const leg = new THREE.Group(); leg.position.set(0, 0.82, s * 0.13);
    const thigh = mesh(geo('thigh', () => new THREE.CapsuleGeometry(0.095, 0.3, 4, 10)), skin); thigh.position.y = -0.2; leg.add(thigh);
    const shin = mesh(geo('shin', () => new THREE.CapsuleGeometry(0.085, 0.28, 4, 10)), sock); shin.position.y = -0.5; leg.add(shin);
    const foot = mesh(geo('foot', () => new THREE.BoxGeometry(0.28, 0.1, 0.14)), boot); foot.position.set(0.07, -0.74, 0); leg.add(foot);
    inner.add(leg); legs.push(leg);
    const arm = new THREE.Group(); arm.position.set(0, 1.42, s * 0.33);
    const upper = mesh(geo('arm', () => new THREE.CapsuleGeometry(0.07, 0.36, 4, 10)), keeper ? shirt : skin); upper.position.y = -0.24; arm.add(upper);
    if (keeper) { const glove = mesh(geo('glove', () => new THREE.SphereGeometry(0.1, 10, 8)), lacquer(0xf5f5f0)); glove.position.y = -0.5; arm.add(glove); }
    else { const sleeve = mesh(geo('sleeve', () => new THREE.CapsuleGeometry(0.085, 0.1, 4, 10)), shirt); sleeve.position.y = -0.08; arm.add(sleeve); }
    arm.rotation.x = s * 0.12;
    inner.add(arm); arms.push(arm);
  }
  root.scale.setScalar(1.18);
  return { root, tilt, inner, legs, arms, torso, phase: Math.random() * 6, keeper, bob: 0 };
}

function animateFigure(f, p, dt, time, hasBall) {
  f.root.position.set(p.x, 0, p.z);
  f.inner.rotation.y = -p.face;
  const sp = Math.hypot(p.vx, p.vz);
  f.phase += dt * (4 + sp * 1.7);
  const stride = Math.min(1, sp / 6.5);
  let l0 = Math.sin(f.phase) * 0.85 * stride, l1 = -l0;
  let a0 = -l0 * 0.8, a1 = -l1 * 0.8;
  let lift = Math.abs(Math.sin(f.phase)) * 0.07 * stride;
  // Kick: the right leg whips through.
  if (p.kick > 0) { const k = 1 - p.kick / 0.3; l0 = -0.6 + Math.sin(k * Math.PI) * 2.0; a1 = 0.7; }
  if (p.cel) { a0 = Math.PI * 0.92 + Math.sin(time * 12) * 0.15; a1 = -Math.PI * 0.92 - Math.sin(time * 12) * 0.15; lift = Math.abs(Math.sin(time * 7 + f.phase)) * 0.4; }
  // Keeper ready stance: arms out.
  if (f.keeper && !hasBall && !p.cel && Math.abs(p.dive) <= 0) { a0 = 0.5; a1 = -0.5; f.arms[0].rotation.x = 0.6; f.arms[1].rotation.x = -0.6; }
  else { f.arms[0].rotation.x = 0.12; f.arms[1].rotation.x = -0.12; }
  f.legs[0].rotation.z = l0; f.legs[1].rotation.z = l1;
  f.arms[0].rotation.z = a0; f.arms[1].rotation.z = a1;
  // Dive: the whole figure tips toward the dive side; lying there afterwards.
  let roll = 0, y = lift;
  if (p.dive) { const s = Math.sign(p.dive), k = Math.abs(p.dive) / 0.34; roll = s * (1.35 - k * 0.5); y = 0.25 + Math.sin(k * Math.PI) * 0.5; f.diveSide = s; f.arms[0].rotation.x = s * 1.3; f.arms[1].rotation.x = s * 1.3; }
  else if (p.down > 0) { roll = (f.diveSide || 1) * 1.35 * Math.min(1, p.down / 0.2); y = 0.22 * Math.min(1, p.down / 0.2); }
  f.tilt.rotation.x = f.tilt.rotation.x + (roll - f.tilt.rotation.x) * Math.min(1, dt * 18);
  if (p.stun > 0) f.tilt.rotation.z = Math.sin(time * 30) * 0.12; else f.tilt.rotation.z *= 0.8;
  f.root.position.y = y;
  f.torso.rotation.z = -stride * 0.18;
}

function makeLabel(text, color, strong) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.font = '700 54px "Barlow Condensed", "Arial Narrow", sans-serif';
  const w = Math.min(480, g.measureText(text).width + 56);
  g.fillStyle = strong ? 'rgba(14,12,10,0.82)' : 'rgba(14,12,10,0.6)';
  roundRect(g, 256 - w / 2, 18, w, 84, 42); g.fill();
  g.lineWidth = 5; g.strokeStyle = color; roundRect(g, 256 - w / 2, 18, w, 84, 42); g.stroke();
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text.slice(0, 14), 256, 62);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  sp.scale.set(strong ? 3.4 : 2.6, strong ? 0.85 : 0.65, 1); sp.renderOrder = 10;
  return sp;
}

function zoneMesh(z, color) {
  const w = z.x1 - z.x0, h = z.z1 - z.z0;
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.max(64, Math.round(512 * h / w));
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = color; g.lineWidth = 10; g.setLineDash([34, 22]);
  g.strokeRect(5, 5, c.width - 10, c.height - 10);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.6, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set((z.x0 + z.x1) / 2, 0.025, (z.z0 + z.z1) / 2);
  return m;
}

function netMesh(sx) {
  const pts = [];
  const x0 = sx * L, x1 = sx * (L + ND);
  const step = 0.32;
  // Back, roof and sides as a diamond-ish grid.
  for (let z = -G; z <= G + 0.001; z += step) { pts.push(x1, 0, z, x1, GH, z); pts.push(x0, GH, z, x1, GH, z); }
  for (let y = 0; y <= GH + 0.001; y += step) { pts.push(x1, y, -G, x1, y, G); for (const s of [-1, 1]) pts.push(x0, y, s * G, x1, y, s * G); }
  for (let x = 0; x <= ND + 0.001; x += step) { const xx = sx * (L + x); pts.push(xx, GH, -G, xx, GH, G); for (const s of [-1, 1]) pts.push(xx, 0, s * G, xx, GH, s * G); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xf2efe8, transparent: true, opacity: 0.55 }));
}

// ---------------------------------------------------------------- textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

function pitchTexture() {
  const PL = 2 * L + 2 * ND + 0.2, PW = 2 * W;
  const S = 56; // px per unit
  const [c, g] = canvas(Math.round(PL * S), Math.round(PW * S));
  const X = (x) => (x + PL / 2) * S, Z = (z) => (z + PW / 2) * S;
  // Felt base and mowing stripes.
  g.fillStyle = '#12502a'; g.fillRect(0, 0, c.width, c.height);
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    const x0 = -L + (i * 2 * L) / stripes;
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(X(x0), 0, (2 * L / stripes) * S, c.height);
  }
  // Felt fibre noise.
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 14; d[i] += n; d[i + 1] += n * 1.2; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  // Goal areas behind the lines are darker (inside the nets).
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, Z(-G), X(-L), 2 * G * S); g.fillRect(X(L), Z(-G), X(L + ND + 0.1) - X(L), 2 * G * S);
  // Rod lanes: faint bands where each line of figures can run, in its team's colour.
  POS.forEach((p) => {
    if (p.slot !== 0) return;
    const col = p.team === 0 ? 'rgba(242,162,58,0.07)' : 'rgba(34,179,168,0.07)';
    g.fillStyle = col; g.fillRect(X(p.zone.x0), 0, (p.zone.x1 - p.zone.x0) * S, c.height);
  });
  g.strokeStyle = 'rgba(245,243,235,0.9)'; g.lineWidth = 0.14 * S;
  g.strokeRect(X(-L), Z(-W + 0.07), 2 * L * S, (2 * W - 0.14) * S);
  g.beginPath(); g.moveTo(X(0), Z(-W)); g.lineTo(X(0), Z(W)); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 4.2 * S, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(245,243,235,0.95)'; g.beginPath(); g.arc(X(0), Z(0), 0.22 * S, 0, Math.PI * 2); g.fill();
  for (const s of [1, -1]) {
    const bx = s > 0 ? L - 7.2 : -L;
    g.strokeRect(X(bx), Z(-8), 7.2 * S, 16 * S);
    const gx = s > 0 ? L - 2.8 : -L;
    g.strokeRect(X(gx), Z(-G - 1.6), 2.8 * S, (2 * G + 3.2) * S);
    g.beginPath(); g.arc(X(s * (L - 5.2)), Z(0), 0.18 * S, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(X(s * (L - 5.2)), Z(0), 3.4 * S, s > 0 ? Math.PI * 0.62 : -Math.PI * 0.38, s > 0 ? Math.PI * 1.38 : Math.PI * 0.38); g.stroke();
    for (const sz of [1, -1]) { g.beginPath(); g.arc(X(s * L), Z(sz * W), 0.9 * S, 0, Math.PI * 2); g.stroke(); }
  }
  // Maker's mark in the centre circle.
  g.save(); g.translate(X(0), Z(0)); g.fillStyle = 'rgba(245,243,235,0.10)'; g.font = `700 ${1.5 * S}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ROD RIVALS', 0, 2.4 * S); g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}

function woodTexture(w, h, cols, lines, planks) {
  const [c, g] = canvas(w, h);
  g.fillStyle = cols[0]; g.fillRect(0, 0, w, h);
  for (let i = 0; i < lines * 6; i++) {
    const y = Math.random() * h;
    g.strokeStyle = cols[1 + (i % 2)]; g.globalAlpha = 0.25 + Math.random() * 0.4; g.lineWidth = 1 + Math.random() * 3;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 4 + (Math.random() - 0.5) * 2);
    g.stroke();
  }
  g.globalAlpha = 1;
  if (planks) { g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 3; for (let y = 0; y < h; y += h / 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function shirtTexture(base, trim, keeper) {
  const [c, g] = canvas(256, 256);
  const hex = '#' + new THREE.Color(base).getHexString(), th = '#' + new THREE.Color(trim).getHexString();
  g.fillStyle = hex; g.fillRect(0, 0, 256, 256);
  if (keeper) { g.fillStyle = 'rgba(255,255,255,0.13)'; for (let i = -256; i < 256; i += 36) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 18, 0); g.lineTo(i + 274, 256); g.lineTo(i + 256, 256); g.fill(); } }
  else { g.fillStyle = th; g.globalAlpha = 0.85; g.fillRect(0, 108, 256, 16); g.globalAlpha = 1; }
  g.fillStyle = th; g.fillRect(0, 0, 256, 18); // collar
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function ballTexture() {
  const [c, g] = canvas(512, 256);
  g.fillStyle = '#f7f3ea'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#25211d';
  const spots = [[64, 64], [192, 128], [320, 64], [448, 128], [64, 192], [320, 192], [192, 20], [448, 236]];
  for (const [x, y] of spots) { g.beginPath(); for (let k = 0; k < 5; k++) { const a = k * Math.PI * 2 / 5 - Math.PI / 2; g.lineTo(x + Math.cos(a) * 26, y + Math.sin(a) * 22); } g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function glowTexture(color, soft) {
  const [c, g] = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, color); gr.addColorStop(soft ? 0.35 : 0.2, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  if (color !== '#000000') { gr.addColorStop(0.2, color); }
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function neonTexture() {
  const [c, g] = canvas(1024, 256);
  g.font = 'italic 800 150px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [blur, col, alpha] of [[40, '#ff6a3d', 0.9], [18, '#ff9a5a', 1], [0, '#ffe6d2', 1]]) {
    g.shadowColor = col; g.shadowBlur = blur; g.globalAlpha = alpha; g.fillStyle = col;
    g.fillText('ROD RIVALS', 512, 130);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
