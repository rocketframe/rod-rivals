// Rod Rivals: menus, the game loop, and (only when opened from a Rocketframe Hub room) online play.
import { Sim, buildRoster, POS, PER_TEAM, MAX_CPU, TEAM_NAMES, ROLE_NAMES } from './sim.js';
import { TableRenderer, PLAYER_COLORS } from './render.js';
import { Controller, padsPressing, setupTouch, keyDown } from './input.js';
import * as audio from './audio.js';

// Online play only starts from one of these hubs. The launch link decides which script this page imports,
// so any other origin is ignored. Local hubs (http://localhost, http://127.0.0.1) are for development.
const HUB_ORIGINS = ['https://game-hub.rocketframe.workers.dev', 'https://game-hub-staging.rocketframe.workers.dev'];
function hubLaunch() {
  try {
    const h = new URLSearchParams(location.hash.slice(1)).get('hub');
    if (!h) return null;
    const u = new URL(h);
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return HUB_ORIGINS.includes(u.origin) || local ? u.origin : null;
  } catch { return null; }
}

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const R = new TableRenderer(canvas);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
setupTouch(document);

// ---------------------------------------------------------------- settings (this device only)
const DEFAULTS = { level: 2, goals: 10, players: [{ ctrl: 'kb', team: 0, role: 'mid' }] };
let settings = DEFAULTS;
try { const s = JSON.parse(localStorage.getItem('rodrivals.settings') || 'null'); if (s && Array.isArray(s.players) && s.players.length) settings = { ...DEFAULTS, ...s, players: s.players.filter((p) => !String(p.ctrl).startsWith('pad:')) }; } catch {}
if (!settings.players.length) settings.players = DEFAULTS.players.slice();
const save = () => { try { localStorage.setItem('rodrivals.settings', JSON.stringify(settings)); } catch {} };

// ---------------------------------------------------------------- state
let mode = 'attract';      // attract | local | net
let sim = null;            // the simulation this browser runs (attract, local, or as the room's host)
let locals = [];           // [{ index, ctrl, color, label }]
let paused = false;
let acc = 0;
let view = null;
let net = null;            // online session (net.js), only when opened from a hub
let overShown = false;
let hintTimer = 0;
let lastScore = [0, 0];

function startAttract() {
  mode = 'attract';
  sim = new Sim({ roster: buildRoster([], MAX_CPU), target: 99, level: 3, seed: (Math.random() * 1e9) | 0 });
  locals = [];
  R.setRoster(sim.roster, []);
  R.setTarget(5);
}

// ---------------------------------------------------------------- single player / same-device play
function startLocal() {
  audio.unlock();
  const kbCount = settings.players.filter((p) => p.ctrl.startsWith('kb')).length;
  let kbSeen = 0;
  const humans = settings.players.map((p, k) => {
    let ctrl = p.ctrl;
    if (ctrl.startsWith('kb')) ctrl = kbCount > 1 ? (kbSeen++ === 0 ? 'kb1' : 'kb2') : 'kb';
    return { id: 'local' + k, team: p.team, role: p.role, name: settings.players.length > 1 ? 'P' + (k + 1) : 'You', ctrl };
  });
  const roster = buildRoster(humans, MAX_CPU);
  locals = humans.map((h, k) => ({ index: roster.findIndex((r) => r.id === h.id), ctrl: new Controller(h.ctrl), color: PLAYER_COLORS[k], label: h.name })).filter((l) => l.index >= 0);
  if (isTouch && locals.length === 1) locals[0].ctrl.touchHelp = true;
  sim = new Sim({ roster, target: settings.goals, level: settings.level, seed: (Math.random() * 1e9) | 0 });
  R.setRoster(roster, locals);
  R.setTarget(settings.goals);
  mode = 'local';
  beginMatchUi();
}

function beginMatchUi() {
  paused = false; overShown = false; acc = 0; lastScore = [0, 0];
  show(null);
  $('hud').hidden = false;
  $('touch').hidden = !(isTouch && locals.length === 1);
  const tgt = mode === 'net' ? net.target : settings.goals;
  $('target').textContent = 'First to ' + tgt;
  $('scoreA').textContent = '0'; $('scoreT').textContent = '0';
  showHint();
}

function showHint() {
  const h = $('hint');
  if (!locals.length) { h.style.opacity = 0; return; }
  const me = locals[0];
  const pos = POS[me.index];
  const where = `${TEAM_NAMES[pos.team]} · ${ROLE_NAMES[pos.role]}`;
  h.innerHTML = locals.length > 1 ? locals.map((l) => `<b style="color:${l.color}">${l.label}</b> ${l.ctrl.help}`).join(' &nbsp; ') : `<b>${where}</b> · ${me.ctrl.help}`;
  h.style.opacity = 1;
  hintTimer = 9;
}

// ---------------------------------------------------------------- views for the renderer
function viewFromSim(s) {
  const b = s.ball;
  return {
    st: s.state, stT: s.stateT, sc: s.score, tg: s.target, t: s.t,
    b: { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, owner: b.owner },
    p: s.players.map((p) => p.kind === 'empty' ? null : { x: p.x, z: p.z, vx: p.vx, vz: p.vz, face: p.face, dive: p.diveT * p.diveDir, down: p.downT, kick: p.kickT, charge: p.charge, stun: p.stunT, cel: p.celebrate > 0, auto: p.auto }),
  };
}

// ---------------------------------------------------------------- events -> sound, effects, banners
let bannerT = 0;
function banner(big, small, color, minor) {
  const el = $('banner');
  el.querySelector('.big').textContent = big;
  el.querySelector('.big').style.color = color || 'var(--chalk)';
  el.querySelector('.small').textContent = small || '';
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  el.classList.toggle('minor', !!minor);
  el.style.opacity = 1;
  bannerT = minor ? 1.1 : 2.6;
}
function nameOf(i, roster) {
  const l = locals.find((x) => x.index === i);
  if (l) return locals.length > 1 ? l.label : 'You';
  const r = roster[i];
  if (r && r.kind === 'human') return r.name || 'Player';
  return `${TEAM_NAMES[POS[i].team]} ${ROLE_NAMES[POS[i].role].toLowerCase()}`;
}
function handleEvents(evs, v, roster, quiet) {
  for (const e of evs) {
    R.event(e, v);
    if (quiet) continue;
    audio.play(e);
    if (e.k === 'goal') {
      const col = e.team === 0 ? 'var(--amber)' : 'var(--teal)';
      let small;
      if (e.p >= 0) { const n = nameOf(e.p, roster); small = n === 'You' ? 'You scored!' : `${n} scores for ${TEAM_NAMES[e.team]}`; }
      else small = `Own goal · ${TEAM_NAMES[e.team]}`;
      banner('Goal!', small, col);
    } else if ((e.k === 'save' || e.k === 'parry') && e.v > 15) banner('Save!', nameOf(e.p, roster), 'var(--chalk)', true);
    else if (e.k === 'post') banner('Post!', '', 'var(--chalk)', true);
    else if (e.k === 'bar') banner('Off the bar!', '', 'var(--chalk)', true);
    else if (e.k === 'tackle' && locals.some((l) => l.index === e.p)) banner('Won it!', '', 'var(--chalk)', true);
  }
}

// ---------------------------------------------------------------- HUD
function updateHud(v, dt) {
  for (const [t, id] of [[0, 'scoreA'], [1, 'scoreT']]) {
    if (v.sc[t] !== lastScore[t]) {
      const el = $(id); el.textContent = v.sc[t];
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
    }
  }
  lastScore = v.sc.slice();
  const secs = Math.floor(v.t || 0);
  $('clock').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').style.opacity = 0; }
  if (v.st === 'kickoff' && v.stT < 0.05 && bannerT <= 0) {
    const team = sim ? sim.kickoffTeam : net?.lastSnap?.ko;
    if (team != null) banner('Kick-off', `${TEAM_NAMES[team]} start`, team === 0 ? 'var(--amber)' : 'var(--teal)', true);
  }
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) $('hint').style.opacity = 0; }
  if (v.st === 'over' && v.stT > 1.6 && !overShown) showOver(v);
}

function showOver(v) {
  overShown = true;
  const w = v.sc[0] > v.sc[1] ? 0 : 1;
  const mine = locals.length ? POS[locals[0].index].team : -1;
  $('overLabel').textContent = 'Full time';
  $('overTitle').textContent = locals.length === 1 ? (mine === w ? 'You win!' : 'You lose') : `${TEAM_NAMES[w]} win`;
  $('overTitle').style.color = w === 0 ? 'var(--amber)' : 'var(--teal)';
  $('overA').textContent = v.sc[0]; $('overT').textContent = v.sc[1];
  const stats = net && !net.isHost ? net.lastSnap : sim && { sh: sim.stats.shots, sv: sim.stats.saves, gs: sim.stats.goals };
  let html = '<div class="h"></div><div class="h" style="color:var(--amber)">Amber</div><div class="h" style="color:var(--teal)">Teal</div>';
  if (stats) {
    html += `<div>Shots</div><div>${stats.sh[0]}</div><div>${stats.sh[1]}</div>`;
    html += `<div>Saves</div><div>${stats.sv[0]}</div><div>${stats.sv[1]}</div>`;
    for (const l of locals) {
      const g = (stats.gs && stats.gs[l.index]) || 0;
      html += `<div>${locals.length > 1 ? l.label : 'Your'} goals</div><div>${POS[l.index].team === 0 ? g : ''}</div><div>${POS[l.index].team === 1 ? g : ''}</div>`;
    }
  }
  $('overStats').innerHTML = html;
  if (mode === 'net') {
    $('again').textContent = 'Back to hub';
    $('toMenu').hidden = true;
    $('overNote').textContent = net.resultNote || 'Sending the result to the hub…';
  } else {
    $('again').textContent = 'Play again';
    $('toMenu').hidden = false;
    $('overNote').textContent = '';
  }
  show('over');
}

function show(id) {
  for (const s of ['menu', 'pause', 'over', 'netScreen']) $(s).hidden = s !== id;
}

// ---------------------------------------------------------------- menu
function renderMenu() {
  const list = $('players');
  list.innerHTML = '';
  const kbCount = settings.players.filter((p) => p.ctrl.startsWith('kb')).length;
  let kbSeen = 0;
  settings.players.forEach((p, k) => {
    const row = document.createElement('div');
    row.className = 'prow';
    let kind = p.ctrl;
    if (kind.startsWith('kb')) kind = kbCount > 1 ? (kbSeen++ === 0 ? 'kb1' : 'kb2') : 'kb';
    const c = new Controller(isTouch && kind === 'kb' && kbCount === 1 ? 'touch' : kind);
    row.innerHTML = `<span class="dot" style="background:${PLAYER_COLORS[k]}"></span>
      <div class="who"><b>${settings.players.length > 1 ? 'P' + (k + 1) + ' · ' : ''}${isTouch && kind === 'kb' ? 'You' : c.label}</b><span>${c.help.replace(/<[^>]+>/g, '')}</span></div>
      <select aria-label="Team" id="team${k}"><option value="0">Amber</option><option value="1">Teal</option></select>
      <select aria-label="Position" class="pos" id="role${k}"><option value="gk">Keeper</option><option value="def">Defence</option><option value="mid">Midfield</option><option value="fwd">Attack</option></select>
      ${k > 0 ? `<button class="x" type="button" aria-label="Remove player" data-k="${k}">×</button>` : '<span></span>'}`;
    list.appendChild(row);
    row.querySelector('#team' + k).value = String(p.team);
    row.querySelector('#role' + k).value = p.role;
    row.querySelector('#team' + k).onchange = (e) => { p.team = +e.target.value; save(); };
    row.querySelector('#role' + k).onchange = (e) => { p.role = e.target.value; save(); };
    const x = row.querySelector('.x'); if (x) x.onclick = () => { settings.players.splice(k, 1); save(); renderMenu(); };
  });
  $('addKb').hidden = kbCount > 1 || settings.players.length >= 4;
  for (const [id, key] of [['level', 'level'], ['goals', 'goals']]) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(+b.dataset.v === settings[key]));
  }
}
$('addKb').onclick = () => { settings.players.push({ ctrl: 'kb', team: 1, role: 'mid' }); save(); renderMenu(); };
for (const id of ['level', 'goals']) $(id).addEventListener('click', (e) => { const v = e.target.dataset?.v; if (!v) return; settings[id] = +v; save(); renderMenu(); audio.unlock(); audio.play({ k: 'ui' }); });
$('start').onclick = () => startLocal();
const heldPads = new Set();
function menuPads() {
  const pressing = padsPressing();
  for (const i of pressing) {
    if (heldPads.has(i)) continue;
    heldPads.add(i);
    const kind = 'pad:' + i;
    if (!settings.players.some((p) => p.ctrl === kind) && settings.players.length < 4) {
      settings.players.push({ ctrl: kind, team: settings.players.length % 2, role: 'mid' });
      renderMenu();
    } else if (settings.players.some((p) => p.ctrl === kind) && pressing.length) {
      // Start button (9) on a joined pad starts the match.
      const pad = navigator.getGamepads()[i];
      if (pad && pad.buttons[9]?.pressed) startLocal();
    }
  }
  for (const i of [...heldPads]) if (!pressing.includes(i)) heldPads.delete(i);
}

// ---------------------------------------------------------------- pause and end
function setPaused(p) {
  if (mode === 'attract') return;
  paused = p && (mode === 'local' || (net && net.canPause()));
  if (p) {
    $('pauseHelp').innerHTML = (net && !net.canPause() ? 'The match keeps going for the others while this is open.<br>' : '') + locals.map((l) => `<b style="color:${l.color}">${l.label}</b>: ${l.ctrl.help}`).join('<br>');
    $('quit').textContent = mode === 'net' ? 'Back to hub' : 'Leave match';
    show('pause');
  } else show(null);
}
$('btnPause').onclick = () => setPaused(true);
$('resume').onclick = () => setPaused(false);
$('quit').onclick = () => { if (mode === 'net') location.href = net.hub.returnUrl; else toMenu(); };
$('again').onclick = () => { if (mode === 'net') location.href = net.hub.returnUrl; else startLocal(); };
$('toMenu').onclick = () => toMenu();
function toMenu() { $('hud').hidden = true; $('touch').hidden = true; startAttract(); renderMenu(); show('menu'); }
window.addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.code === 'Escape' || e.code === 'KeyP') { if (!$('pause').hidden) setPaused(false); else if (mode !== 'attract' && $('over').hidden) setPaused(true); }
  if (e.code === 'KeyM') audio.setMuted(!audio.isMuted());
  if (e.code === 'Enter' && !$('menu').hidden && document.activeElement?.tagName !== 'SELECT') startLocal();
});
window.addEventListener('pointerdown', () => audio.unlock());
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'local' && $('over').hidden) setPaused(true); });

// ---------------------------------------------------------------- main loop
const STEP = 1 / 60;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!$('menu').hidden) menuPads();

  let runSim = sim && (mode === 'attract' || mode === 'local' || (mode === 'net' && net?.isHost));
  if (runSim && !paused) {
    const scale = sim.state === 'goal' && sim.stateT < 1.0 ? 0.35 : 1;
    acc += dt * scale;
    let n = 0;
    while (acc >= STEP && n++ < 6) {
      for (const l of locals) sim.setInput(l.index, l.ctrl.poll());
      if (mode === 'net') net.applyInputs(sim);
      sim.step(STEP);
      acc -= STEP;
    }
    if (acc > STEP) acc = 0;
    view = viewFromSim(sim);
    const evs = sim.drainEvents();
    handleEvents(evs, view, sim.roster, mode === 'attract');
    if (mode === 'net') net.hostTick(dt, evs);
    if (mode === 'attract' && sim.state === 'over') startAttract();
  } else if (mode === 'net' && net && !net.isHost) {
    for (const l of locals) net.sendInput(l.ctrl.poll());
    const v = net.view(now);
    if (v) view = v;
    const evs = net.takeEvents();
    if (view) handleEvents(evs, view, net.roster, false);
  } else if (sim && paused) {
    for (const l of locals) l.ctrl.poll();
  }
  if (view) {
    const me = locals[0] && view.p[locals[0].index];
    R.render(view, dt, { attract: mode === 'attract', focus: me ? me.x : null });
    if (mode !== 'attract') updateHud(view, dt);
  }
}

// ---------------------------------------------------------------- online (hub) mode
const app = {
  R, POS, PER_TEAM,
  startNet(roster, myIndex, hostSim, target) {
    mode = 'net';
    sim = hostSim;
    locals = myIndex >= 0 ? [{ index: myIndex, ctrl: new Controller('kb'), color: PLAYER_COLORS[0], label: 'You' }] : [];
    if (isTouch && locals.length) locals[0].ctrl.touchHelp = true;
    R.setRoster(roster, locals);
    R.setTarget(target);
    $('btnHub').hidden = false;
    beginMatchUi();
    if (hostSim) view = viewFromSim(hostSim);
  },
  hostSimChanged(s) { sim = s; },
  screen(msg, { solo = false } = {}) {
    $('hud').hidden = true;
    $('netMsg').textContent = msg;
    $('netSolo').hidden = !solo;
    show('netScreen');
  },
  status(text) { const el = $('netStatus'); el.hidden = !text; el.textContent = text || ''; },
  resultNote(text) { if (!$('over').hidden) $('overNote').textContent = text; },
  get mode() { return mode; },
};
$('btnHub').onclick = () => { if (net) location.href = net.hub.returnUrl; };
$('netBack').onclick = () => { if (net) location.href = net.hub.returnUrl; };
$('netSolo').onclick = () => { net = null; mode = 'attract'; $('btnHub').hidden = true; toMenu(); };

async function boot() {
  startAttract();
  view = viewFromSim(sim);
  requestAnimationFrame(frame);
  const origin = hubLaunch();
  if (!origin) { renderMenu(); show('menu'); return; }
  app.screen('Connecting to your room…');
  try {
    const [{ Hub }, { NetSession }] = await Promise.all([import(origin + '/v1/hub-client.js'), import('./net.js')]);
    net = new NetSession(Hub, app);
  } catch (e) {
    console.error(e);
    app.screen('Could not reach the hub. You can still play on this device.', { solo: true });
  }
}
// For automated play-tests only: read-only look at the running match.
Object.defineProperty(window, '__rr', { get: () => ({ sim, mode, view, net }) });
boot();
