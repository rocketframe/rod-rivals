// Online play through a Rocketframe Hub room (relay engine). Loaded only when the page was opened from an
// allowed hub with #hub=...; single player never touches this file.
//
// The room's host runs the match (the same simulation as single player) and streams snapshots about
// 20 times a second. Everyone else sends their stick and buttons to the host and draws the snapshots.
// The host also saves the match as the room's shared state every few seconds, so a player who reloads,
// or a new host taking over after the old one left, carries on from there.
import { Sim, buildRoster, PER_TEAM, MAX_CPU } from './sim.js';

const SNAP_MS = 50;       // 20 snapshots a second
const SAVE_MS = 3000;     // shared state for rejoining
const INPUT_MS = 50;      // at most 20 input messages a second
const BUFFER_MS = 110;    // how far behind the newest snapshot clients draw, to smooth out jitter
const TEAM_OPT = { amber: 0, teal: 1 };

export class NetSession {
  constructor(Hub, app) {
    this.app = app;
    this.hub = Hub.fromLaunch();
    if (!this.hub) throw new Error('no launch');
    this.me = this.hub.user?.id;
    this.room = this.hub.joinRoom(this.hub.launch.room);
    this.started = false; this.isHost = false; this.sim = null; this.roster = null; this.target = 10;
    this.snaps = []; this.lastSnap = null; this.pending = [];
    this.inputs = {}; this.hostEvents = [];
    this.sendT = 0; this.saveT = 0; this.autoT = 0; this.lastSentInput = null; this.lastInputAt = 0;
    this.reported = false; this.resultNote = '';
    this.lastSavedState = null;

    const r = this.room;
    r.on('fail', () => app.screen('This room link no longer works. You can still play on this device.', { solo: true }));
    r.on('removed', (m) => app.screen(m.why === 'kicked' ? 'The host removed you from this room.' : 'You have left this room.'));
    r.on('closed', () => { if (!this.reported) app.screen('The room has closed.'); });
    r.on('open', () => app.status(''));
    r.on('close', () => { if (this.started) app.status('Reconnecting…'); });
    r.on('room', () => this.onRoom());
    r.on('game', (m) => this.onGame(m));
    r.on('result', (m) => {
      const res = m.result || {};
      this.resultNote = res.valid ? 'Result recorded on the hub.' : 'This match did not count on the hub' + (res.reason ? ` (${res.reason}).` : '.');
      app.resultNote(this.resultNote);
    });
  }

  // The hub can hand the host role to someone else if the host leaves for good.
  onRoom() {
    const rr = this.room.room;
    if (!rr) return;
    if (!this.started && rr.phase !== 'playing') {
      this.app.screen(rr.phase === 'done' ? 'This match is over. Go back to the hub to see the result or play again.' : 'The match has not started yet. Go back to the hub and press Start there.');
      return;
    }
    if (this.started && !this.isHost && rr.hostId === this.me && this.roster) this.takeOver();
  }

  onGame(m) {
    switch (m.k) {
      case 'start':
        this.started = true; this.players = m.players; this.opts = m.opts || {}; this.seed = m.seed;
        this.target = +this.opts.goals || 10;
        if (m.host === this.me) this.beginHost(null);
        else this.app.screen('Waiting for the host to set up the table…');
        break;
      case 'resume':
        this.started = true; this.players = m.players; this.opts = m.opts || {}; this.seed = m.seed;
        this.target = +this.opts.goals || 10;
        if (m.host === this.me) this.beginHost(m.s && m.s.roster ? m.s : null);
        else if (m.s && m.s.roster) this.applyState(m.s);
        else this.app.screen('Waiting for the host to set up the table…');
        break;
      case 'state':
        if (!this.isHost) this.applyState(m.s);
        break;
      case 'msg': {
        const d = m.d || {};
        if (d.k === 'snap' && !this.isHost) this.onSnap(d.s);
        else if (d.k === 'in' && this.isHost && d.i) this.inputs[m.from] = d.i;
        break;
      }
      case 'left':
        if (this.isHost) { const i = this.indexOf(m.pid); if (i >= 0) this.sim.setAuto(i, true); }
        break;
    }
  }

  indexOf(id) { return this.roster ? this.roster.findIndex((r) => r.kind === 'human' && r.id === id) : -1; }
  canPause() { return this.isHost && this.roster && this.roster.filter((r) => r.kind === 'human').length === 1; }

  // ---------------------------------------------------------------- host
  beginHost(saved) {
    let roster;
    if (saved) roster = saved.roster;
    else {
      const members = this.room.room?.players || [];
      const humans = (this.players || []).map((id) => {
        const p = members.find((x) => x.id === id) || {};
        const o = p.opts || {};
        return { id, name: p.name || 'Player', team: TEAM_OPT[o.team] ?? null, role: o.position && o.position !== 'auto' ? o.position : null };
      });
      const ai = this.opts.ai == null ? MAX_CPU : +this.opts.ai;
      roster = buildRoster(humans, ai);
    }
    const sim = new Sim({ roster, target: this.target, level: +this.opts.aiLevel || 2, seed: (this.seed ^ Date.now()) >>> 0 });
    if (saved && saved.snap) sim.restore(saved.snap);
    this.startAsHost(sim, roster);
  }

  takeOver() {
    // The old host left: carry on from the last thing they sent.
    const snap = this.lastSnap;
    const sim = new Sim({ roster: this.roster, target: this.target, level: +this.opts?.aiLevel || 2, seed: Date.now() >>> 0 });
    if (snap) sim.restore(snap);
    this.startAsHost(sim, this.roster);
  }

  startAsHost(sim, roster) {
    this.isHost = true; this.sim = sim; this.roster = roster;
    this.app.startNet(roster, this.indexOf(this.me), sim, this.target);
    this.saveState();
    this.updateAuto();
  }

  // Remote players' sticks and buttons, before each simulation step.
  applyInputs(sim) {
    for (const id in this.inputs) {
      const i = this.indexOf(id);
      if (i >= 0 && id !== this.me) sim.setInput(i, this.inputs[id]);
    }
  }

  hostTick(dt, events) {
    if (events.length) this.hostEvents.push(...events);
    const now = performance.now();
    if (now - this.sendT >= SNAP_MS) {
      this.sendT = now;
      const s = this.sim.snapshot(false);
      s.ev = this.hostEvents.splice(0, 40);
      this.room.sendGame({ k: 'send', d: { k: 'snap', s } });
    }
    const st = this.sim.state + this.sim.score.join(':');
    if (now - this.saveT >= SAVE_MS || st !== this.lastSavedState) this.saveState();
    if ((this.autoT += dt) > 1) { this.autoT = 0; this.updateAuto(); }
    if (this.sim.state === 'over') this.report(this.sim.score, this.sim.winner);
  }

  saveState() {
    this.saveT = performance.now();
    this.lastSavedState = this.sim.state + this.sim.score.join(':');
    this.room.sendGame({ k: 'state', s: { roster: this.roster, snap: this.sim.snapshot(false), target: this.target } });
  }

  // While a player is disconnected, the computer runs their figure.
  updateAuto() {
    const members = this.room.room?.players || [];
    this.roster.forEach((r, i) => {
      if (r.kind !== 'human' || r.id === this.me) return;
      const m = members.find((x) => x.id === r.id);
      this.sim.setAuto(i, !m || !m.connected);
    });
  }

  // ---------------------------------------------------------------- everyone else
  applyState(s) {
    if (!s || !s.roster) return;
    this.target = s.target || this.target;
    if (!this.roster || JSON.stringify(this.roster) !== JSON.stringify(s.roster)) {
      this.roster = s.roster;
      this.app.startNet(this.roster, this.indexOf(this.me), null, this.target);
    }
    if (s.snap && !this.snaps.length) this.onSnap({ ...s.snap, ev: [] });
  }

  onSnap(s) {
    if (!s || !this.roster) return;
    this.lastSnap = s;
    this.snaps.push({ at: performance.now(), s });
    if (this.snaps.length > 40) this.snaps.shift();
    if (s.ev && s.ev.length) this.pending.push(...s.ev);
    if (s.st === 'over') this.report(s.sc, s.w);
  }

  takeEvents() { return this.pending.splice(0); }

  sendInput(inp) {
    const now = performance.now();
    const q = { mx: Math.round(inp.mx * 10) / 10, mz: Math.round(inp.mz * 10) / 10, a: inp.a, b: inp.b, na: inp.na, nb: inp.nb, nr: inp.nr };
    const key = JSON.stringify(q);
    const changed = key !== this.lastSentInput;
    if ((changed && now - this.lastInputAt >= INPUT_MS) || now - this.lastInputAt > 400) {
      this.lastSentInput = key; this.lastInputAt = now;
      const host = this.room.room?.hostId;
      this.room.sendGame({ k: 'send', to: host || undefined, d: { k: 'in', i: q } });
    }
  }

  // Draw slightly in the past and blend between the two snapshots around that moment.
  view(now) {
    const sn = this.snaps;
    if (!sn.length) return null;
    const t = now - BUFFER_MS;
    let a = sn[0], b = sn[sn.length - 1];
    for (let i = sn.length - 1; i > 0; i--) if (sn[i - 1].at <= t) { a = sn[i - 1]; b = sn[i]; break; }
    const k = b.at > a.at ? Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))) : 1;
    return snapView(a.s, b.s, k);
  }

  // ---------------------------------------------------------------- result
  // Places count the computer players: the winning team's people are 1st, the others 2nd.
  // Score: goal difference for the player's team.
  report(score, winner) {
    if (this.reported || !this.roster) return;
    this.reported = true;
    const places = {}, scores = {};
    this.roster.forEach((r, i) => {
      if (r.kind !== 'human' || !(this.players || []).includes(r.id)) return;
      const team = i < PER_TEAM ? 0 : 1;
      places[r.id] = team === winner ? 1 : 2;
      scores[r.id] = score[team] - score[1 - team];
    });
    this.room.sendGame({ k: 'over', places, scores });
  }
}

const lerp = (a, b, k) => a + (b - a) * k;
function lerpAngle(a, b, k) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * k; }

function snapView(A, B, k) {
  const ba = A.b, bb = B.b;
  const jump = Math.hypot(bb[0] - ba[0], bb[2] - ba[2]) > 6; // a reset (kick-off), don't slide across the table
  const kk = jump ? 1 : k;
  return {
    st: B.st, stT: B.stT, sc: B.sc, tg: B.tg, t: lerp(A.t, B.t, k),
    b: { x: lerp(ba[0], bb[0], kk), y: lerp(ba[1], bb[1], kk), z: lerp(ba[2], bb[2], kk), vx: bb[3], vy: bb[4], vz: bb[5], owner: bb[6] },
    p: B.p.map((q, i) => {
      if (!q) return null;
      const o = A.p[i] || q;
      const pj = Math.hypot(q[0] - o[0], q[1] - o[1]) > 4 ? 1 : k;
      return { x: lerp(o[0], q[0], pj), z: lerp(o[1], q[1], pj), vx: q[2], vz: q[3], face: lerpAngle(o[4], q[4], pj), dive: q[5], down: q[6], kick: q[7], charge: q[8], stun: q[9], cel: !!q[10], auto: !!q[11] };
    }),
  };
}
