// Controllers: keyboard (one or two people on one keyboard), gamepads and touch.
// Each controller gives { mx, mz, a, b, na, nb, nr }: a stick, two buttons held, and press/release counters
// (counters, so a quick tap is never lost between frames or network messages).
// Screen up is -z on the table.

const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

export const SCHEMES = {
  kb: { name: 'Keyboard', up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], a: ['KeyJ', 'KeyF', 'KeyZ'], b: ['KeyK', 'Space', 'KeyX', 'KeyG'],
    help: 'Move <kbd>WASD</kbd> or arrows · Pass <kbd>J</kbd> · Shoot <kbd>K</kbd> or <kbd>Space</kbd> (hold for power)' },
  kb1: { name: 'Keyboard left', up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], a: ['KeyF'], b: ['KeyG'],
    help: 'Move <kbd>WASD</kbd> · Pass <kbd>F</kbd> · Shoot <kbd>G</kbd>' },
  kb2: { name: 'Keyboard right', up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], a: ['Period', 'Numpad1'], b: ['Slash', 'Numpad2'],
    help: 'Move arrows · Pass <kbd>.</kbd> · Shoot <kbd>/</kbd>' },
};

const anyKey = (list) => list.some((k) => keys.has(k));

export const touch = { active: false, mx: 0, mz: 0, a: false, b: false };

export class Controller {
  constructor(kind) {
    this.kind = kind; // 'kb' | 'kb1' | 'kb2' | 'pad:<index>' | 'touch'
    this.state = { mx: 0, mz: 0, a: false, b: false, na: 0, nb: 0, nr: 0 };
  }
  get label() {
    if (this.kind.startsWith('pad:')) return 'Gamepad ' + (+this.kind.slice(4) + 1);
    if (this.kind === 'touch') return 'Touch';
    return SCHEMES[this.kind].name;
  }
  get help() {
    if (this.touchHelp) return 'Drag the left side to run · <b>Pass</b> · hold <b>Shoot</b> for power';
    if (this.kind.startsWith('pad:')) return 'Left stick · Pass <kbd>A</kbd> · Shoot <kbd>X</kbd>/<kbd>B</kbd>/<kbd>RT</kbd> (hold for power)';
    if (this.kind === 'touch') return 'Drag the left side to run · <b>Pass</b> and <b>Shoot</b> buttons (hold Shoot for power)';
    return SCHEMES[this.kind].help;
  }
  poll() {
    let mx = 0, mz = 0, a = false, b = false;
    if (SCHEMES[this.kind]) {
      const s = SCHEMES[this.kind];
      mx = (anyKey(s.right) ? 1 : 0) - (anyKey(s.left) ? 1 : 0);
      mz = (anyKey(s.down) ? 1 : 0) - (anyKey(s.up) ? 1 : 0);
      a = anyKey(s.a); b = anyKey(s.b);
      if (this.kind === 'kb' && touch.active) { mx = mx || touch.mx; mz = mz || touch.mz; a = a || touch.a; b = b || touch.b; }
    } else if (this.kind === 'touch') {
      mx = touch.mx; mz = touch.mz; a = touch.a; b = touch.b;
    } else {
      const pad = (navigator.getGamepads ? navigator.getGamepads() : [])[+this.kind.slice(4)];
      if (pad) {
        const dz = (v) => (Math.abs(v) < 0.18 ? 0 : v);
        mx = dz(pad.axes[0] || 0); mz = dz(pad.axes[1] || 0);
        const btn = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
        if (btn(14)) mx = -1; if (btn(15)) mx = 1; if (btn(12)) mz = -1; if (btn(13)) mz = 1;
        a = btn(0); b = btn(2) || btn(1) || btn(7) || btn(5);
      }
    }
    const m = Math.hypot(mx, mz); if (m > 1) { mx /= m; mz /= m; }
    const s = this.state;
    if (a && !s.a) s.na++;
    if (b && !s.b) s.nb++;
    if (!b && s.b) s.nr++;
    s.mx = mx; s.mz = mz; s.a = a; s.b = b;
    return s;
  }
}

// Which gamepads are connected, and whether a given one has a button down (to join from the menu).
export function padsPressing() {
  const out = [];
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.buttons.some((b) => b.pressed)) out.push(i);
  }
  return out;
}

export function keyDown(code) { return keys.has(code); }

// Virtual stick and buttons for phones and tablets.
export function setupTouch(root) {
  const stick = root.querySelector('#stick'), knob = root.querySelector('#knob');
  const bPass = root.querySelector('#tPass'), bShoot = root.querySelector('#tShoot');
  let sid = null, cx = 0, cy = 0;
  const R = 56;
  stick.addEventListener('pointerdown', (e) => {
    sid = e.pointerId; stick.setPointerCapture(sid);
    const r = stick.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
    move(e); touch.active = true;
  });
  const move = (e) => {
    if (e.pointerId !== sid) return;
    let dx = e.clientX - cx, dy = e.clientY - cy; const d = Math.hypot(dx, dy);
    if (d > R) { dx *= R / d; dy *= R / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    touch.mx = dx / R; touch.mz = dy / R;
  };
  stick.addEventListener('pointermove', move);
  const end = (e) => { if (e.pointerId !== sid) return; sid = null; touch.mx = touch.mz = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  const hold = (el, key) => {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); touch[key] = true; touch.active = true; el.classList.add('down'); el.setPointerCapture(e.pointerId); });
    const up = () => { touch[key] = false; el.classList.remove('down'); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  hold(bPass, 'a'); hold(bShoot, 'b');
}
