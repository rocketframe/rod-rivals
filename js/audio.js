// Sound, made on the fly with Web Audio (no files). Starts after the first click or key, as browsers require.
let ctx = null, master = null, crowd = null, crowdGain = null, noiseBuf = null;
let muted = false;
try { muted = localStorage.getItem('rodrivals.muted') === '1'; } catch {}

export function unlock() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  // The bar: a low murmur that swells on chances and goals.
  crowd = ctx.createBufferSource(); crowd.buffer = noiseBuf; crowd.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420; f.Q.value = 0.6;
  crowdGain = ctx.createGain(); crowdGain.gain.value = 0.05;
  crowd.connect(f); f.connect(crowdGain); crowdGain.connect(master); crowd.start();
}

export function isMuted() { return muted; }
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('rodrivals.muted', m ? '1' : '0'); } catch {}
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
}

function env(g, t, a, peak, dec) {
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
}
function tone(freq, dur, vol, type = 'sine', slide = 0) {
  if (!ctx) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  env(g, t, 0.004, vol, dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
function noise(dur, vol, freq, q = 1, type = 'bandpass') {
  if (!ctx) return;
  const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
  env(g, t, 0.003, vol, dur); s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
function swell(level, hold) {
  if (!crowdGain) return;
  const t = ctx.currentTime;
  crowdGain.gain.cancelScheduledValues(t);
  crowdGain.gain.setTargetAtTime(level, t, 0.08);
  crowdGain.gain.setTargetAtTime(0.05, t + hold, 0.8);
}

export function play(e) {
  if (!ctx || muted) return;
  switch (e.k) {
    case 'kick': {
      const p = e.power ?? 0.5;
      tone(e.kind === 'shot' ? 70 : 95, 0.12 + p * 0.08, 0.35 + p * 0.35, 'sine', 0.5);
      noise(0.05, 0.25 + p * 0.3, 2400, 0.8);
      if (e.kind === 'shot') swell(0.16 + p * 0.1, 0.4);
      break;
    }
    case 'trap': tone(120, 0.08, 0.18, 'sine', 0.6); noise(0.03, 0.1, 1500); break;
    case 'block': tone(140, 0.1, 0.3, 'triangle', 0.5); noise(0.06, 0.25, 900, 1.2); break;
    case 'wall': noise(0.08, Math.min(0.6, 0.1 + (e.v || 5) / 25), 650, 3); tone(210, 0.07, 0.12, 'triangle', 0.7); break;
    case 'bounce': noise(0.04, Math.min(0.2, (e.v || 2) / 30), 500, 2); break;
    case 'post': case 'bar': tone(1320, 0.5, 0.25, 'sine', 0.98); tone(1980, 0.35, 0.12, 'sine'); swell(0.25, 0.5); break;
    case 'save': case 'parry': tone(90, 0.12, 0.35, 'sine', 0.5); noise(0.12, 0.3, 700, 0.7); swell(0.22, 0.6); break;
    case 'tip': noise(0.05, 0.2, 1200); break;
    case 'dive': noise(0.18, 0.12, 400, 0.5, 'lowpass'); break;
    case 'tackle': tone(110, 0.1, 0.3, 'square', 0.4); noise(0.08, 0.3, 1200, 0.8); break;
    case 'whiff': noise(0.12, 0.08, 2200, 0.7); break;
    case 'tilt': noise(0.15, 0.12, 300, 1); break;
    case 'whistle': whistle(); break;
    case 'goal': {
      // Ball in the net, then the bar erupts.
      noise(0.5, 0.35, 500, 0.6, 'lowpass');
      swell(0.6, 1.8);
      setTimeout(() => { tone(523, 0.18, 0.12, 'triangle'); setTimeout(() => tone(659, 0.18, 0.12, 'triangle'), 110); setTimeout(() => tone(784, 0.4, 0.14, 'triangle'), 220); }, 150);
      setTimeout(() => clack(), 900);
      break;
    }
    case 'over': swell(0.7, 3); setTimeout(() => whistle(true), 50); break;
    case 'ui': tone(660, 0.05, 0.08, 'triangle'); break;
  }
}

function whistle(long) {
  if (!ctx) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
  o.type = 'sine'; o.frequency.value = 2900; lfo.frequency.value = 38; lg.gain.value = 120;
  lfo.connect(lg); lg.connect(o.frequency);
  const d = long ? 0.9 : 0.35;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.02); g.gain.setValueAtTime(0.09, t + d); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.08);
  o.connect(g); g.connect(master); o.start(t); lfo.start(t); o.stop(t + d + 0.1); lfo.stop(t + d + 0.1);
}
function clack() { tone(1800, 0.05, 0.15, 'square', 0.5); setTimeout(() => tone(1600, 0.05, 0.12, 'square', 0.5), 70); }
