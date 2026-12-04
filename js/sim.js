// Rod Rivals: the match simulation. No rendering, no DOM, no network.
// One instance runs on the machine that owns the match (single player, or the room's host);
// everyone else draws the snapshots it sends.
//
// Coordinates: x runs along the table (Amber attacks +x, Teal attacks -x), z across it, y up.

export const L = 20;        // half length (goal lines at x = ±L)
export const W = 12;        // half width (side walls at z = ±W)
export const G = 3.2;       // goal half width
export const GH = 2.2;      // goal height
export const ND = 1.7;      // net depth
export const BR = 0.32;     // ball radius
export const GRAV = 22;
// Real foosball is flat: the ball never leaves the table. Set to true to bring back chips, lobs and lifted shots.
export const BALL_IN_AIR = false;

export const ROLES = ['gk', 'def', 'mid', 'fwd'];
export const ROLE_NAMES = { gk: 'Keeper', def: 'Defence', mid: 'Midfield', fwd: 'Attack' };
export const TEAM_NAMES = ['Amber', 'Teal'];
// Rod x for Amber (team 0); Teal mirrors it. Rods alternate teams down the table like on a real foosball table.
const ROD_X = { gk: -19, def: -14, mid: -3, fwd: 8.5 };
const ROD_N = { gk: 1, def: 2, mid: 2, fwd: 2 };
export const PER_TEAM = 7;
export const MAX_CPU = 2 * PER_TEAM - 1;
const ROD_DEPTH = 2.6;

// Which positions the computer fills first when it may not fill them all (alternating teams).
const FILL_ORDER = [0, 3, 5, 1, 2, 4, 6];

const LEVELS = {
  1: { react: 0.30, tackle: 0.18, passErr: 0.11, shotErr: 1.1, speed: 0.88, catch: 0.75, think: [0.6, 1.3], trap: 0.85 },
  2: { react: 0.21, tackle: 0.28, passErr: 0.07, shotErr: 0.75, speed: 0.97, catch: 0.85, think: [0.4, 1.0], trap: 1.0 },
  3: { react: 0.14, tackle: 0.38, passErr: 0.04, shotErr: 0.5, speed: 1.04, catch: 0.93, think: [0.25, 0.75], trap: 1.12 },
};

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = (x, z) => Math.sqrt(x * x + z * z);

// Like a real table, rods never share ground. Along the table each rod owns the stretch up to halfway to the
// next rod (either team's), less a small gap; across it the figures on one rod split the width into lanes
// that meet but never overlap.
const ROD_GAP = 0.15;
const RODS = [...new Set(ROLES.flatMap((r) => [ROD_X[r], -ROD_X[r]]))].sort((a, b) => a - b);
function rodBand(rodX) {
  const k = RODS.indexOf(rodX);
  return {
    x0: k > 0 ? (RODS[k - 1] + rodX) / 2 + ROD_GAP : -L + 0.35,
    x1: k < RODS.length - 1 ? (RODS[k + 1] + rodX) / 2 - ROD_GAP : L - 0.35,
  };
}

// The 14 positions: team 0 is players 0-6, team 1 is 7-13. Within a team: GK, DEF x2, MID x2, FWD x2.
export function positions() {
  const out = [];
  for (let team = 0; team < 2; team++) {
    const dir = team === 0 ? 1 : -1;
    for (const role of ROLES) {
      const n = ROD_N[role];
      for (let s = 0; s < n; s++) {
        const rodX = ROD_X[role] * dir;
        const band = rodBand(rodX);
        let x0, x1, z0, z1;
        if (role === 'gk') {
          x0 = team === 0 ? -L + 0.35 : L - 2.95; x1 = x0 + 2.6;
          z0 = -(G + 1.5); z1 = G + 1.5;
        } else {
          x0 = rodX - ROD_DEPTH; x1 = rodX + ROD_DEPTH;
          const span = (2 * W) / n;
          z0 = Math.max(-W + 0.45, -W + s * span); z1 = Math.min(W - 0.45, -W + (s + 1) * span);
        }
        x0 = Math.max(x0, band.x0); x1 = Math.min(x1, band.x1);
        const hz = role === 'gk' ? 0 : -W + (s + 0.5) * (2 * W) / n;
        out.push({ team, role, slot: s, rodX, band, zone: { x0, x1, z0, z1 }, home: { x: role === 'gk' ? (team === 0 ? -L + 1.2 : L - 1.2) : rodX, z: hz } });
      }
    }
  }
  return out;
}
export const POS = positions();

// A person's figure gets a bigger patch than a computer's, but only where that takes no ground from another
// figure: it may use its rod's whole stretch of the table, and a keeper (alone on its rod) a wider goal mouth.
// Across the table it keeps its own lane, so it never reaches into a team-mate's.
export function humanZone(pos) {
  const z = pos.zone, b = pos.band;
  if (pos.role === 'gk') return { x0: b.x0, x1: b.x1, z0: z.z0 - 0.8, z1: z.z1 + 0.8 };
  return { x0: b.x0, x1: b.x1, z0: z.z0, z1: z.z1 };
}

// roster: 14 entries { kind: 'human' | 'cpu' | 'empty', id?, name? }
// Build one from a list of humans with wishes, and how many computer players may join.
export function buildRoster(humans, aiCount = MAX_CPU) {
  const roster = POS.map(() => ({ kind: 'empty' }));
  const teamCount = [0, 0];
  // Humans with a team and a position first, then a team only, then anything.
  const order = humans.map((h, i) => ({ ...h, i })).sort((a, b) => score(b) - score(a) || a.i - b.i);
  function score(h) { return (h.team === 0 || h.team === 1 ? 2 : 0) + (h.role && h.role !== 'auto' ? 1 : 0); }
  for (const h of order) {
    const teams = h.team === 0 || h.team === 1 ? [h.team, 1 - h.team] : teamCount[0] <= teamCount[1] ? [0, 1] : [1, 0];
    let placed = -1;
    for (const t of teams) {
      const roles = h.role && h.role !== 'auto' ? [h.role, 'mid', 'fwd', 'def', 'gk'] : ['mid', 'fwd', 'def', 'gk'];
      for (const r of roles) {
        // Middle slot of a rod first: that figure sees the most of the ball.
        const idx = POS.map((p, i) => i).filter((i) => POS[i].team === t && POS[i].role === r && roster[i].kind === 'empty')
          .sort((a, b) => Math.abs(POS[a].home.z) - Math.abs(POS[b].home.z));
        if (idx.length) { placed = idx[0]; break; }
      }
      if (placed >= 0) break;
    }
    if (placed < 0) continue;
    roster[placed] = { kind: 'human', id: h.id, name: h.name || 'Player' };
    teamCount[POS[placed].team]++;
  }
  let left = aiCount;
  for (const k of FILL_ORDER) {
    for (const t of [0, 1]) {
      const i = t * PER_TEAM + k;
      if (left > 0 && roster[i].kind === 'empty') { roster[i] = { kind: 'cpu' }; left--; }
    }
  }
  return roster;
}

export class Sim {
  constructor({ roster, target = 10, level = 2, seed = 1, air = BALL_IN_AIR }) {
    this.air = air;
    this.rng = mulberry32(seed >>> 0);
    this.target = target;
    this.level = LEVELS[level] ? level : 2;
    this.L = LEVELS[this.level];
    this.roster = roster;
    this.t = 0;
    this.score = [0, 0];
    this.events = [];
    this.stats = { goals: {}, shots: [0, 0], saves: [0, 0] };
    this.players = POS.map((pos, i) => ({
      i, ...pos, zone: roster[i].kind === 'human' ? humanZone(pos) : pos.zone, kind: roster[i].kind, id: roster[i].id ?? null, name: roster[i].name ?? null, auto: false,
      x: pos.home.x, z: pos.home.z, vx: 0, vz: 0, face: pos.team === 0 ? 0 : Math.PI,
      touchCd: 0, tackleCd: 0, stunT: 0, diveT: 0, diveDir: 0, downT: 0, kickT: 0, gainT: 0, holdT: 0,
      think: 0, charge: 0, inp: { mx: 0, mz: 0, a: false, b: false, na: 0, nb: 0, nr: 0 }, seen: { na: 0, nb: 0, nr: 0 },
      wish: null, celebrate: 0,
    }));
    this.active = this.players.filter((p) => p.kind !== 'empty');
    this.ball = { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, target: -1, kickBy: -1, lastTeam: -1, lastKickT: -10, stallT: 0, inNet: 0 };
    this.state = 'kickoff';
    this.stateT = 0;
    this.kickoffTeam = this.rng() < 0.5 ? 0 : 1;
    this.lastScorer = -1;
    this.winner = -1;
    this.resetKickoff();
  }

  emit(e) { this.events.push(e); if (this.events.length > 64) this.events.shift(); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  setInput(i, inp) {
    const p = this.players[i];
    if (!p) return;
    p.inp = { mx: clamp(+inp.mx || 0, -1, 1), mz: clamp(+inp.mz || 0, -1, 1), a: !!inp.a, b: !!inp.b, na: inp.na | 0, nb: inp.nb | 0, nr: inp.nr | 0 };
  }
  // A human whose connection dropped: the computer plays their figure until they are back.
  setAuto(i, on) { const p = this.players[i]; if (p) { p.auto = !!on; if (on) p.charge = 0; } }
  isCpu(p) { return p.kind === 'cpu' || p.auto; }

  resetKickoff() {
    for (const p of this.players) {
      p.x = p.home.x; p.z = p.home.z; p.vx = p.vz = 0; p.face = p.team === 0 ? 0 : Math.PI;
      p.diveT = p.downT = p.stunT = p.kickT = 0; p.charge = 0; p.touchCd = 0; p.tackleCd = 0.5; p.celebrate = 0;
    }
    const b = this.ball;
    Object.assign(b, { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, target: -1, inNet: 0, stallT: 0 });
    // The centre midfielder of the team kicking off starts on the ball.
    const taker = this.active.filter((p) => p.team === this.kickoffTeam && p.role !== 'gk')
      .sort((a, c) => Math.abs(a.rodX) - Math.abs(c.rodX) || (c.kind === 'human') - (a.kind === 'human') || a.slot - c.slot)[0];
    if (taker) {
      const dir = taker.team === 0 ? 1 : -1;
      taker.x = clamp(-0.95 * dir, taker.zone.x0, taker.zone.x1); taker.z = 0; taker.face = taker.team === 0 ? 0 : Math.PI;
      this.give(taker, true);
    }
    this.state = 'kickoff'; this.stateT = 0;
  }

  give(p, quiet) {
    const b = this.ball;
    b.owner = p.i; b.target = -1; b.lastTeam = p.team; b.stallT = 0;
    p.gainT = 0; p.holdT = 0; p.charge = 0;
    const L = this.L;
    p.think = (L.think[0] + this.rng() * (L.think[1] - L.think[0])) * (p.role === 'gk' ? 1.4 : 1);
    if (!quiet) this.emit({ k: 'trap', p: p.i });
  }

  // ---------------------------------------------------------------- step
  step(dt) {
    if (this.state === 'over') { this.stateT += dt; this.animIdle(dt); return; }
    this.t += dt;
    this.stateT += dt;
    if (this.state === 'kickoff') {
      this.readButtons(true);
      this.animIdle(dt);
      this.attachBall();
      if (this.stateT > 1.7) { this.state = 'play'; this.stateT = 0; this.emit({ k: 'whistle' }); }
      return;
    }
    if (this.state === 'goal') {
      // Players celebrate; the ball settles in the net.
      this.animIdle(dt);
      this.ballPhysics(dt);
      if (this.stateT > 3.4) {
        if (this.score[0] >= this.target || this.score[1] >= this.target) {
          this.state = 'over'; this.stateT = 0; this.winner = this.score[0] > this.score[1] ? 0 : 1; this.emit({ k: 'over', team: this.winner });
        } else this.resetKickoff();
      }
      return;
    }
    this.readButtons(false);
    for (const p of this.active) this.think(p, dt);
    for (const p of this.active) this.move(p, dt);
    this.separate();
    this.attachBall();
    this.tackles(dt);
    if (this.ball.owner < 0) {
      this.ballPhysics(dt);
      if (this.state === 'play') this.touches();
    }
  }

  animIdle(dt) {
    for (const p of this.active) {
      p.vx *= 0.85; p.vz *= 0.85;
      if (p.celebrate > 0) p.celebrate += dt;
      p.diveT = Math.max(0, p.diveT - dt); p.downT = Math.max(0, p.downT - dt); p.kickT = Math.max(0, p.kickT - dt);
    }
  }

  // Button presses from humans. Counters, so a quick tap between two network messages is never lost.
  readButtons(frozen) {
    for (const p of this.active) {
      if (p.kind !== 'human') continue;
      const inp = p.inp, s = p.seen;
      const pa = inp.na !== s.na, pb = inp.nb !== s.nb, rb = inp.nr !== s.nr;
      s.na = inp.na; s.nb = inp.nb; s.nr = inp.nr;
      if (p.auto || frozen) { p.charge = 0; continue; }
      const hasBall = this.ball.owner === p.i;
      if (pa) {
        if (hasBall) this.pass(p, inp.mx, inp.mz, true);
        else if (p.role === 'gk') this.dive(p, Math.abs(inp.mz) > 0.2 ? Math.sign(inp.mz) : Math.sign(this.ball.z - p.z) || 1);
        else this.tryTackle(p, true);
      }
      if (pb && !hasBall && p.role === 'gk' && this.ball.owner !== p.i) {
        this.dive(p, Math.abs(inp.mz) > 0.2 ? Math.sign(inp.mz) : Math.sign(this.ball.z - p.z) || 1);
      }
      if (this.ball.owner === p.i && inp.b) p.charge = Math.min(1, p.charge + 1 / 60 / 0.85);
      if (rb) {
        if (this.ball.owner === p.i) this.shoot(p, Math.max(0.28, p.charge), inp.mz, true);
        p.charge = 0;
      }
      if (!inp.b && this.ball.owner !== p.i) p.charge = 0;
    }
  }

  // ---------------------------------------------------------------- AI and movement
  think(p, dt) {
    p.touchCd = Math.max(0, p.touchCd - dt); p.tackleCd = Math.max(0, p.tackleCd - dt);
    p.stunT = Math.max(0, p.stunT - dt); p.kickT = Math.max(0, p.kickT - dt);
    p.gainT += dt;
    if (this.ball.owner === p.i) p.holdT += dt;
    if (p.diveT > 0) { p.diveT -= dt; if (p.diveT <= 0) { p.diveT = 0; p.downT = 0.55; } }
    else if (p.downT > 0) p.downT = Math.max(0, p.downT - dt);

    if (!this.isCpu(p)) { p.wish = { mx: p.inp.mx, mz: p.inp.mz, run: 1 }; return; }

    const b = this.ball, dir = p.team === 0 ? 1 : -1, L = this.L;
    let tx = p.home.x, tz = p.home.z, run = 0.8;

    if (b.owner === p.i) {
      // Carry the ball a moment, then pass or shoot.
      p.think -= dt;
      const goalDist = Math.abs(dir * L_ - p.x);
      const pressed = this.nearestOpp(p, b.x, b.z) < 1.4;
      if (pressed) p.think -= dt * 1.5;
      // Dribble forward and away from the nearest opponent.
      const opp = this.nearestOppPlayer(p);
      tx = p.x + dir * 2.5;
      tz = p.z + (opp ? Math.sign(p.z - opp.z || 0.1) * 1.6 : 0);
      if (p.role === 'gk') { tx = p.home.x; tz = p.z * 0.9; }
      run = 0.75;
      if (p.think <= 0) {
        const canShoot = p.role === 'fwd' ? goalDist < 17.5 : p.role === 'mid' ? goalDist < 23.5 && this.rng() < 0.3 : false;
        if (canShoot && this.shotLaneOpen(p)) this.shoot(p, 0.55 + this.rng() * 0.45, null, false);
        else if (canShoot && p.role === 'fwd' && this.rng() < 0.15) this.shoot(p, 0.6 + this.rng() * 0.4, null, false);
        else this.pass(p, 0, 0, false);
      }
    } else if (p.role === 'gk') {
      const goalX = -dir * L_;
      tx = p.home.x;
      tz = clamp(b.z * 0.38, -G + 0.5, G - 0.5);
      const threat = this.goalThreat(p.team);
      if (threat && this.t - b.lastKickT > L.react) {
        tz = clamp(threat.z, p.zone.z0, p.zone.z1);
        if (p.diveT <= 0 && p.downT <= 0 && threat.t < 0.42 && Math.abs(threat.z - p.z) > 0.95) this.dive(p, Math.sign(threat.z - p.z));
        run = 1;
      } else if (b.owner < 0 && this.inZone(p, b.x, b.z, 0.4)) {
        tx = b.x; tz = b.z; run = 1;
      }
      void goalX;
    } else {
      const carrier = b.owner >= 0 ? this.players[b.owner] : null;
      if (carrier && carrier.team !== p.team) {
        // Press the carrier if they are on my patch; otherwise block their lane like a rod figure would.
        if (this.inZone(p, b.x, b.z, 0.8)) { tx = b.x - dir * 0.35; tz = b.z; run = 1; }
        else { tz = clamp(b.z + (p.home.z - b.z) * 0.25, p.zone.z0, p.zone.z1); tx = p.home.x - dir * 0.6; }
      } else if (carrier && carrier.team === p.team) {
        // Get open: step forward and away from the nearest marker.
        const opp = this.nearestOppPlayer(p);
        tx = p.home.x + dir * 1.3;
        tz = p.home.z + (opp && hyp(opp.x - p.x, opp.z - p.z) < 3 ? Math.sign(p.z - opp.z || 1) * 1.8 : (this.rng() - 0.5) * 0.1);
        run = 0.6;
      } else {
        // Loose ball: go for it if I can get there; else shadow it across my slot.
        // Nobody can run down a hard shot: figures only react to balls they can follow.
        const ic = b.lastTeam !== p.team && hyp(b.vx, b.vz) > 17 ? null : this.intercept(p);
        if (ic) { tx = ic.x; tz = ic.z; run = 1; }
        else { tz = clamp(b.z, p.zone.z0 + 0.6, p.zone.z1 - 0.6); tx = p.home.x + (b.x - p.home.x) * 0.15; run = 0.8; }
      }
    }
    tx = clamp(tx, p.zone.x0, p.zone.x1); tz = clamp(tz, p.zone.z0, p.zone.z1);
    const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz);
    const slow = clamp(d / 0.6, 0, 1);
    p.wish = d > 0.05 ? { mx: (dx / d) * slow, mz: (dz / d) * slow, run } : { mx: 0, mz: 0, run };
  }

  move(p, dt) {
    const b = this.ball;
    if (p.diveT > 0) {
      p.vz = p.diveDir * 10.5 * (0.45 + p.diveT / 0.34 * 0.55); p.vx *= 0.8;
    } else if (p.downT > 0 || p.stunT > 0) {
      p.vx *= 0.8; p.vz *= 0.8;
    } else {
      const w = p.wish || { mx: 0, mz: 0, run: 0 };
      const cpu = this.isCpu(p);
      let max = (b.owner === p.i ? 5.7 : 6.9) * (cpu ? this.L.speed * (0.75 + 0.25 * (w.run ?? 1)) : 1);
      if (p.role === 'gk') max *= 0.95;
      let mx = w.mx, mz = w.mz; const m = hyp(mx, mz);
      if (m > 1) { mx /= m; mz /= m; }
      const ax = mx * max - p.vx, az = mz * max - p.vz;
      const k = Math.min(1, dt * 14);
      p.vx += ax * k; p.vz += az * k;
    }
    p.x += p.vx * dt; p.z += p.vz * dt;
    const z = p.zone;
    if (p.x < z.x0) { p.x = z.x0; p.vx = Math.max(0, p.vx); }
    if (p.x > z.x1) { p.x = z.x1; p.vx = Math.min(0, p.vx); }
    if (p.z < z.z0) { p.z = z.z0; p.vz = Math.max(0, p.vz); }
    if (p.z > z.z1) { p.z = z.z1; p.vz = Math.min(0, p.vz); }
    // Face where we run; with no run, face the ball (or the opponents' goal when holding it).
    const sp = hyp(p.vx, p.vz);
    let want = p.face;
    if (b.owner === p.i && !this.isCpu(p) && hyp(p.inp.mx, p.inp.mz) > 0.25) want = Math.atan2(p.inp.mz, p.inp.mx);
    else if (sp > 0.8 && p.diveT <= 0) want = Math.atan2(p.vz, p.vx);
    else if (b.owner === p.i) want = p.team === 0 ? 0 : Math.PI;
    else want = Math.atan2(b.z - p.z, b.x - p.x);
    let da = want - p.face; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    p.face += da * Math.min(1, dt * (b.owner === p.i ? 9 : 12));
  }

  separate() {
    const a = this.active;
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
      const p = a[i], q = a[j];
      const dx = q.x - p.x, dz = q.z - p.z, d = hyp(dx, dz), min = 0.85;
      if (d > 0.0001 && d < min) {
        const push = (min - d) / 2, nx = dx / d, nz = dz / d;
        p.x -= nx * push; p.z -= nz * push; q.x += nx * push; q.z += nz * push;
        for (const r of [p, q]) { r.x = clamp(r.x, r.zone.x0, r.zone.x1); r.z = clamp(r.z, r.zone.z0, r.zone.z1); }
      }
    }
  }

  attachBall() {
    const b = this.ball;
    if (b.owner < 0) return;
    const p = this.players[b.owner];
    const off = p.role === 'gk' && this.isCpu(p) ? 0.55 : 0.66;
    b.x = clamp(p.x + Math.cos(p.face) * off, -L_ + BR, L_ - BR);
    b.z = clamp(p.z + Math.sin(p.face) * off, -W + BR, W - BR);
    b.y = BR; b.vx = p.vx; b.vz = p.vz; b.vy = 0;
  }

  // ---------------------------------------------------------------- actions
  dive(p, dirz) {
    if (p.diveT > 0 || p.downT > 0) return;
    p.diveT = 0.34; p.diveDir = dirz; p.downT = 0;
    this.emit({ k: 'dive', p: p.i });
  }

  tryTackle(p, human) {
    const b = this.ball;
    if (p.tackleCd > 0 || p.stunT > 0) return;
    p.tackleCd = human ? 0.55 : 0.85;
    const c = b.owner >= 0 ? this.players[b.owner] : null;
    p.kickT = 0.25;
    if (!c || c.team === p.team || c.role === 'gk') { this.emit({ k: 'whiff', p: p.i }); return; }
    const d = hyp(b.x - p.x, b.z - p.z);
    const reach = human ? 1.65 : 1.05;
    if (d > reach || c.gainT < 0.35) { if (human) { p.stunT = 0.18; this.emit({ k: 'whiff', p: p.i }); } return; }
    // A lunge toward the ball.
    p.x = clamp(p.x + (b.x - p.x) * 0.4, p.zone.x0, p.zone.x1); p.z = clamp(p.z + (b.z - p.z) * 0.4, p.zone.z0, p.zone.z1);
    const chance = human ? 0.62 : this.L.tackle;
    if (this.rng() < chance) {
      c.stunT = 0.5; c.charge = 0;
      this.give(p, true);
      this.emit({ k: 'tackle', p: p.i, from: c.i });
    } else {
      p.stunT = human ? 0.22 : 0.3;
      this.emit({ k: 'whiff', p: p.i });
    }
  }

  tackles() {
    const b = this.ball;
    if (b.owner < 0) return;
    const c = this.players[b.owner];
    for (const p of this.active) {
      if (p.team === c.team || !this.isCpu(p) || p.tackleCd > 0 || p.stunT > 0 || p.role === 'gk') continue;
      if (hyp(b.x - p.x, b.z - p.z) < 1.0) this.tryTackle(p, false);
    }
  }

  kick(p, vx, vy, vz, kind, power = 0.5) {
    const b = this.ball;
    if (!this.air) vy = 0;
    b.owner = -1; b.vx = vx; b.vy = vy; b.vz = vz; b.kickBy = p.i; b.lastTeam = p.team; b.lastKickT = this.t; b.stallT = 0;
    // Start the ball just clear of the kicker so it does not touch them again.
    b.x = clamp(p.x + Math.cos(p.face) * 0.7, -L_ + BR, L_ - BR); b.z = clamp(p.z + Math.sin(p.face) * 0.7, -W + BR, W - BR); b.y = Math.max(BR, b.y);
    p.touchCd = 0.32; p.kickT = 0.3; p.charge = 0;
    this.emit({ k: 'kick', p: p.i, kind, power, x: b.x, z: b.z });
  }

  pass(p, imx, imz, human) {
    const b = this.ball, dir = p.team === 0 ? 1 : -1;
    const want = hyp(imx, imz) > 0.3 ? { x: imx / hyp(imx, imz), z: imz / hyp(imx, imz) } : null;
    let best = null, bestS = -1e9;
    for (const q of this.active) {
      if (q === p || q.team !== p.team) continue;
      const dx = q.x - p.x, dz = q.z - p.z, d = hyp(dx, dz);
      if (d < 2.2) continue;
      const fwd = dx * dir;
      let s = fwd * 0.3 - Math.abs(d - 10) * 0.12 + Math.min(3, this.laneClear(p.x, p.z, q.x, q.z, p.team)) * 1.1;
      if (q.role === 'gk') s -= 6;
      if (fwd < -1) s -= 2;
      if (q.kind === 'human' && !q.auto && !human) s += 0.6; // the computer likes to involve people
      if (want) { const c = (dx * want.x + dz * want.z) / d; s += c * 9; if (c < 0.35) s -= 8; }
      s += (this.rng() - 0.5) * (human ? 0.2 : 1.5);
      if (s > bestS) { bestS = s; best = q; }
    }
    if (!best) { this.shoot(p, 0.4, 0, human); return; }
    // Lead the receiver a little, inside their patch.
    let tx = clamp(best.x + best.vx * 0.3 + dir * 0.4, best.zone.x0, best.zone.x1), tz = clamp(best.z + best.vz * 0.3, best.zone.z0, best.zone.z1);
    let dx = tx - b.x, dz = tz - b.z; const d = Math.max(0.5, hyp(dx, dz));
    let ang = Math.atan2(dz, dx);
    if (!human) ang += (this.rng() - 0.5) * 2 * this.L.passErr;
    const lob = this.air && this.laneClear(b.x, b.z, tx, tz, p.team) < 0.95 && d > 4.5;
    let sp, vy;
    if (lob) { sp = clamp(7 + d * 0.55, 9.5, 16); const t = d / sp; vy = 0.5 * GRAV * t * 0.9; }
    else { sp = clamp(10.5 + d * 0.72, 12, 23); vy = 0; }
    p.face = ang;
    this.kick(p, Math.cos(ang) * sp, vy, Math.sin(ang) * sp, lob ? 'lob' : 'pass', 0.4);
    b.target = best.i;
  }

  shoot(p, power, aimMz, human) {
    const b = this.ball, dir = p.team === 0 ? 1 : -1;
    const gx = dir * (L_ + 0.4);
    const keeper = this.players[(1 - p.team) * PER_TEAM];
    const kz = keeper.kind !== 'empty' ? keeper.z : 0;
    let aim;
    if (human && aimMz != null && Math.abs(aimMz) > 0.25) aim = Math.sign(aimMz) * (G - 0.6) * Math.min(1, Math.abs(aimMz) * 1.2);
    else {
      const side = kz > 0.15 ? -1 : kz < -0.15 ? 1 : this.rng() < 0.5 ? -1 : 1;
      aim = side * (G - 0.6) * (this.rng() < (human ? 0.9 : 0.75) ? 1 : -0.3);
    }
    const err = (human ? 0.32 : this.L.shotErr) * (0.6 + power * 0.7);
    aim += (this.rng() + this.rng() - 1) * err;
    const dx = gx - b.x, dz = aim - b.z, d = hyp(dx, dz);
    const ang = Math.atan2(dz, dx);
    const sp = 15 + 17 * power;
    const t = d / sp;
    const h = 0.35 + power * 1.25 + (this.rng() - 0.5) * 0.5 * power;
    const vy = Math.max(0, (h - BR + 0.5 * GRAV * t * t) / t) * (d > 16 ? 0.85 : 1);
    p.face = ang;
    this.kick(p, Math.cos(ang) * sp, Math.min(vy, 9), Math.sin(ang) * sp, 'shot', power);
    this.stats.shots[p.team]++;
  }

  // ---------------------------------------------------------------- ball
  ballPhysics(dt) {
    const b = this.ball;
    const prevX = b.x;
    if (!this.air) { b.y = BR; b.vy = 0; }
    b.vy -= GRAV * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.y < BR) {
      b.y = BR;
      if (b.vy < -2.2) { b.vy = -b.vy * 0.45; this.emit({ k: 'bounce', v: -b.vy }); } else b.vy = 0;
    }
    const onGround = b.y <= BR + 0.01;
    const sp = hyp(b.vx, b.vz);
    if (sp > 0) {
      const drag = onGround ? Math.max(0, 1 - (0.75 * dt) - (1.6 * dt) / Math.max(sp, 0.1)) : 1 - 0.08 * dt;
      b.vx *= drag; b.vz *= drag;
    }
    // Sloped corners, as on a real table, roll a dead ball back into play.
    if (Math.abs(b.x) > L_ - 3.3 && Math.abs(b.z) > G + 1.2 && onGround) {
      b.vx -= Math.sign(b.x) * 7 * dt; b.vz -= Math.sign(b.z) * 5 * dt;
    }

    const inMouth = Math.abs(b.z) < G - BR * 0.4 && b.y < GH - BR * 0.3;
    if (b.inNet) {
      const s = b.inNet;
      const back = s * (L_ + ND - BR);
      if (b.x * s > L_ + ND - BR) { b.x = back; b.vx = -b.vx * 0.15; }
      if (Math.abs(b.z) > G - BR) { b.z = Math.sign(b.z) * (G - BR); b.vz = -b.vz * 0.2; }
      if (b.y > GH - BR) { b.y = GH - BR; b.vy = -Math.abs(b.vy) * 0.2; }
      if (b.x * s < L_ + BR) { b.x = s * (L_ + BR); b.vx = Math.abs(b.vx) * s * 0.2; }
      b.vx *= 1 - 3 * dt; b.vz *= 1 - 3 * dt;
      return;
    }
    // End walls (around the goal mouth) and goals.
    for (const s of [1, -1]) {
      if (b.x * s > L_ - BR) {
        if (inMouth) {
          if (b.x * s > L_ + BR && prevX * s <= L_ + BR + 0.6 && this.state === 'play') this.goal(s > 0 ? 0 : 1);
        } else if (prevX * s <= L_ - BR + 0.02 || Math.abs(b.z) >= G) {
          const hitBar = Math.abs(b.z) < G && b.y < GH + 0.5;
          b.x = s * (L_ - BR); b.vx = -Math.abs(b.vx) * 0.62 * s; b.vz *= 0.9;
          this.emit({ k: hitBar ? 'bar' : 'wall', v: Math.abs(b.vx) });
        }
      }
    }
    // Posts.
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const px = sx * L_, pz = sz * G, dx = b.x - px, dz = b.z - pz, d = hyp(dx, dz), min = BR + 0.09;
      if (d < min && b.y < GH + 0.1) {
        const nx = dx / d, nz = dz / d, vn = b.vx * nx + b.vz * nz;
        if (vn < 0) { b.vx -= 1.7 * vn * nx; b.vz -= 1.7 * vn * nz; this.emit({ k: 'post', v: -vn }); }
        b.x = px + nx * min; b.z = pz + nz * min;
      }
    }
    if (Math.abs(b.z) > W - BR) {
      b.z = Math.sign(b.z) * (W - BR); b.vz = -b.vz * 0.7;
      if (Math.abs(b.vz) > 1) this.emit({ k: 'wall', v: Math.abs(b.vz) });
    }
    if (this.state !== 'play') return;
    // A ball that has stopped where no figure can reach gets a nudge, like tilting the table.
    if (sp < 0.6 && onGround) {
      b.stallT += dt;
      if (b.stallT > 1.1) {
        b.stallT = 0;
        let best = null, bd = 1e9;
        for (const p of this.active) {
          const cx = clamp(b.x, p.zone.x0, p.zone.x1), cz = clamp(b.z, p.zone.z0, p.zone.z1), d = hyp(cx - b.x, cz - b.z);
          if (d < bd) { bd = d; best = { x: p.x, z: p.z }; }
        }
        if (best && bd > 0.3) {
          const dx = best.x - b.x, dz = best.z - b.z, d = hyp(dx, dz) || 1;
          b.vx += (dx / d) * 4; b.vz += (dz / d) * 4; this.emit({ k: 'tilt' });
        }
      }
    } else b.stallT = 0;
  }

  touches() {
    const b = this.ball;
    let best = null, bestD = 1e9;
    for (const p of this.active) {
      if (p.touchCd > 0 || p.stunT > 0) continue;
      const gk = p.role === 'gk';
      const diving = p.diveT > 0;
      const fastShot = b.lastTeam !== p.team && hyp(b.vx, b.vz) > 19;
      const reach = gk ? (diving ? 1.18 : p.downT > 0 ? 0.9 : 0.8) : (fastShot ? (this.air ? 0.6 : 0.4) : 0.82) + (p.kind === 'human' && !p.auto ? 0.08 : 0);
      const maxY = gk ? (diving ? 1.7 : 2.15) : 1.2;
      if (b.y > maxY) continue;
      const d = hyp(b.x - p.x, b.z - p.z);
      if (d < reach && d < bestD) { bestD = d; best = p; }
    }
    if (!best) return;
    const p = best, sp = hyp(b.vx, b.vz);
    const human = p.kind === 'human' && !p.auto;
    const L = this.L;
    if (p.role === 'gk') {
      const shot = b.lastTeam !== p.team && sp > 9;
      const pc = !shot ? 0.97 : sp < 19 ? 0.8 * (human ? 1 : L.catch) + 0.1 : 0.42 * (human ? 1 : L.catch);
      // A diving keeper at full stretch only gets fingertips to it most of the time.
      if (shot && p.diveT > 0 && this.rng() < 0.35 * (1.2 - (human ? 1 : L.catch))) return this.fingertip(p);
      if (this.rng() < pc) {
        this.give(p, true);
        if (shot) { this.stats.saves[p.team]++; this.emit({ k: 'save', p: p.i, v: sp }); } else this.emit({ k: 'trap', p: p.i });
      } else {
        const out = p.team === 0 ? 1 : -1;
        b.vx = out * Math.max(4, Math.abs(b.vx) * 0.45); b.vz = (this.rng() < 0.5 ? -1 : 1) * (5 + this.rng() * 5); b.vy = 3 + this.rng() * 3;
        b.lastTeam = p.team; p.touchCd = 0.4; b.target = -1;
        this.stats.saves[p.team]++;
        this.emit({ k: 'parry', p: p.i, v: sp });
      }
      return;
    }
    const mine = b.lastTeam === p.team;
    let pc = mine ? clamp(1.35 - sp / 30, 0.55, 0.98) : clamp(1.12 - sp / 21, 0.1, 0.9);
    if (b.target === p.i) pc = Math.max(pc, 0.92);
    pc *= human ? 1.18 : L.trap;
    if (this.rng() < pc) { this.give(p); return; }
    // Deflection off the figure.
    const dx = b.x - p.x, dz = b.z - p.z, d = hyp(dx, dz) || 1, nx = dx / d, nz = dz / d;
    const vn = b.vx * nx + b.vz * nz;
    if (vn < 0) { b.vx -= 1.6 * vn * nx; b.vz -= 1.6 * vn * nz; }
    b.vx *= 0.55; b.vz *= 0.55; b.vy = Math.max(b.vy, 1 + this.rng() * 2);
    b.x = p.x + nx * 0.85; b.z = p.z + nz * 0.85;
    b.lastTeam = p.team; b.target = -1; p.touchCd = 0.3;
    this.emit({ k: 'block', p: p.i, v: sp });
  }

  fingertip(p) {
    // Not enough to stop it: the ball carries on, a little slower and off line.
    const b = this.ball;
    b.vx *= 0.8; b.vz += (this.rng() - 0.5) * 3; p.touchCd = 0.5;
    this.emit({ k: 'tip', p: p.i });
  }

  goal(team) {
    const b = this.ball;
    this.score[team]++;
    b.inNet = team === 0 ? 1 : -1;
    const scorer = b.kickBy >= 0 && this.players[b.kickBy].team === team ? b.kickBy : -1;
    this.lastScorer = scorer;
    if (scorer >= 0) this.stats.goals[scorer] = (this.stats.goals[scorer] || 0) + 1;
    this.state = 'goal'; this.stateT = 0;
    this.kickoffTeam = 1 - team;
    for (const p of this.active) if (p.team === team) p.celebrate = 0.001;
    this.emit({ k: 'goal', team, p: scorer, own: scorer < 0 });
  }

  // ---------------------------------------------------------------- helpers
  inZone(p, x, z, pad = 0) { const r = p.zone; return x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad; }
  nearestOpp(p, x, z) {
    let m = 1e9;
    for (const q of this.active) if (q.team !== p.team) m = Math.min(m, hyp(q.x - x, q.z - z));
    return m;
  }
  nearestOppPlayer(p) {
    let best = null, m = 1e9;
    for (const q of this.active) if (q.team !== p.team) { const d = hyp(q.x - p.x, q.z - p.z); if (d < m) { m = d; best = q; } }
    return best;
  }
  // Smallest distance from an opponent to the segment (ends trimmed): how open a passing lane is.
  laneClear(x0, z0, x1, z1, team) {
    const dx = x1 - x0, dz = z1 - z0, len2 = dx * dx + dz * dz || 1;
    let m = 9;
    for (const q of this.active) {
      if (q.team === team) continue;
      let t = ((q.x - x0) * dx + (q.z - z0) * dz) / len2;
      if (t < 0.08 || t > 0.92) continue;
      const cx = x0 + dx * t, cz = z0 + dz * t;
      m = Math.min(m, hyp(q.x - cx, q.z - cz));
    }
    return m;
  }
  shotLaneOpen(p) {
    const dir = p.team === 0 ? 1 : -1;
    return this.laneClear(p.x, p.z, dir * L_, 0, p.team) > 0.9 || this.laneClear(p.x, p.z, dir * L_, G * 0.7, p.team) > 0.9 || this.laneClear(p.x, p.z, dir * L_, -G * 0.7, p.team) > 0.9;
  }
  goalThreat(team) {
    const b = this.ball;
    if (b.owner >= 0) return null;
    const goalX = team === 0 ? -L_ : L_;
    const vx = b.vx;
    if (Math.abs(vx) < 3 || Math.sign(vx) !== Math.sign(goalX)) return null;
    const t = (goalX - b.x) / vx;
    if (t < 0 || t > 1.4) return null;
    const z = b.z + b.vz * t;
    if (Math.abs(z) > G + 0.9) return null;
    return { t, z };
  }
  // Where along the ball's path I can meet it inside my patch, if anywhere.
  intercept(p) {
    const b = this.ball;
    let x = b.x, z = b.z, vx = b.vx, vz = b.vz;
    const sp = 6.6 * (this.isCpu(p) ? this.L.speed : 1);
    for (let t = 0; t <= 1.6; t += 0.08) {
      if (this.inZone(p, x, z, 0.5)) {
        const d = hyp(clamp(x, p.zone.x0, p.zone.x1) - p.x, clamp(z, p.zone.z0, p.zone.z1) - p.z);
        if (d / sp <= t + 0.12 || d < 0.9) return { x, z };
      }
      x += vx * 0.08; z += vz * 0.08; vx *= 0.93; vz *= 0.93;
      if (Math.abs(z) > W) { vz = -vz; z = Math.sign(z) * W; }
    }
    return null;
  }

  // ---------------------------------------------------------------- snapshots
  // Everything needed to draw the match, or to carry it on in another browser.
  snapshot(withEvents = true) {
    const r2 = (v) => Math.round(v * 100) / 100;
    const b = this.ball;
    return {
      t: r2(this.t), st: this.state, stT: r2(this.stateT), sc: this.score.slice(), tg: this.target, ko: this.kickoffTeam,
      lv: this.level, w: this.winner, ls: this.lastScorer,
      b: [r2(b.x), r2(b.y), r2(b.z), r2(b.vx), r2(b.vy), r2(b.vz), b.owner, b.target, b.kickBy, b.lastTeam, b.inNet],
      p: this.players.map((p) => p.kind === 'empty' ? 0 : [r2(p.x), r2(p.z), r2(p.vx), r2(p.vz), r2(p.face), r2(p.diveT * p.diveDir), r2(p.downT), r2(p.kickT), r2(p.charge), r2(p.stunT), p.celebrate > 0 ? 1 : 0, p.auto ? 1 : 0]),
      gs: this.stats.goals, sh: this.stats.shots, sv: this.stats.saves,
      ev: withEvents ? this.drainEvents() : [],
    };
  }

  restore(s) {
    this.t = s.t; this.state = s.st; this.stateT = s.stT; this.score = s.sc.slice(); this.target = s.tg; this.kickoffTeam = s.ko;
    this.winner = s.w ?? -1; this.lastScorer = s.ls ?? -1;
    const b = this.ball;
    [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.owner, b.target, b.kickBy, b.lastTeam, b.inNet] = s.b;
    s.p.forEach((a, i) => {
      if (!a) return;
      const p = this.players[i];
      [p.x, p.z, p.vx, p.vz, p.face] = a;
      p.diveT = Math.abs(a[5]); p.diveDir = Math.sign(a[5]); p.downT = a[6]; p.kickT = a[7]; p.charge = a[8]; p.stunT = a[9]; p.celebrate = a[10] ? 0.5 : 0;
    });
    if (s.gs) this.stats.goals = { ...s.gs };
    if (s.sh) this.stats.shots = s.sh.slice();
    if (s.sv) this.stats.saves = s.sv.slice();
  }
}
const L_ = L;
