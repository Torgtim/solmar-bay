// Unified input: keyboard + mouse (pointer lock), gamepads and touch controls
// are merged into one set of actions the game reads every frame.
import { clamp } from '../utils.js';

const KEYMAP = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'sprint', ShiftRight: 'sprint', ControlLeft: 'walk', AltLeft: 'walk', Space: 'space',
  KeyF: 'interact', KeyE: 'interact', Enter: 'interact', KeyH: 'horn', KeyV: 'camera', KeyC: 'lookBack', KeyR: 'reset',
  Escape: 'pause', KeyP: 'pause', KeyQ: 'nextWeapon', KeyX: 'reload',
  Digit1: 'weapon0', Digit2: 'weapon1', Digit3: 'weapon2', Digit4: 'weapon3', Digit5: 'weapon4',
};
const DEAD = 0.16;
const dz = (v) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.held = new Set();
    this.edges = new Set();
    this.look = { x: 0, y: 0 };
    this.wheel = 0;
    this.move = { x: 0, y: 0 };
    this.throttle = 0;
    this.brake = 0;
    this.steer = 0;
    this.handbrake = false;
    this.sprint = false;
    this.walk = false;
    this.horn = false;
    this.lookBack = false;
    this.analog = false;
    this.mode = 'kbm';
    this.touch = null;
    this.enabled = false; // game is running (not in menus)
    this.locked = false;
    this.gpPrev = [];
    this.onModeChange = null;
    this.mouse = { fire: false, aim: false };
    this.fire = false;
    this.aim = false;

    window.addEventListener('keydown', (e) => {
      const a = KEYMAP[e.code];
      if (!a) return;
      if (this.enabled || a === 'pause') e.preventDefault();
      if (!this.held.has(a)) {
        this.edges.add(a === 'space' ? 'jump' : a);
        if (a === 'reset') this.edges.add('reload'); // R reloads on foot, resets the car while driving
      }
      this.held.add(a);
      this.setMode('kbm');
    });
    window.addEventListener('keyup', (e) => {
      const a = KEYMAP[e.code];
      if (a) this.held.delete(a);
    });
    window.addEventListener('blur', () => {
      this.held.clear();
      this.mouse.fire = this.mouse.aim = false;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      const s = 0.0021 * this.settings.get('mouseSens');
      this.look.x += e.movementX * s;
      this.look.y += e.movementY * s;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.pointerType === 'touch') return;
      if (this.enabled && !this.locked && this.mode !== 'touch') {
        this.requestLock();
        return;
      }
      if (e.button === 0) this.mouse.fire = true;
      if (e.button === 2) this.mouse.aim = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.fire = false;
      if (e.button === 2) this.mouse.aim = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => {
      if (this.enabled) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (was && !this.locked && this.enabled && this.onUnlock) this.onUnlock();
    });
    window.addEventListener('gamepadconnected', () => this.setMode('gamepad'));
  }

  requestLock() {
    if (this.canvas.requestPointerLock && this.mode !== 'touch') {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) {
        p.catch(() => {
          // some browsers reject unadjustedMovement; retry plain and ignore failures
          try {
            const q = this.canvas.requestPointerLock();
            if (q && q.catch) q.catch(() => {});
          } catch (err) {
            /* ignore */
          }
        });
      }
    }
  }

  setMode(m) {
    if (this.mode === m) return;
    this.mode = m;
    this.onModeChange && this.onModeChange(m);
  }

  pressed(a) {
    return this.edges.has(a);
  }

  consumeLook() {
    const l = { x: this.look.x, y: this.look.y };
    this.look.x = this.look.y = 0;
    return l;
  }

  update(dt) {
    const h = this.held;
    let mx = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0);
    let my = (h.has('up') ? 1 : 0) - (h.has('down') ? 1 : 0);
    let throttle = h.has('up') ? 1 : 0;
    let brake = h.has('down') ? 1 : 0;
    let steer = mx;
    let handbrake = h.has('space');
    let sprint = h.has('sprint');
    let walk = h.has('walk');
    let horn = h.has('horn');
    let lookBack = h.has('lookBack');
    let analog = false;
    let fire = this.locked && this.mouse.fire;
    let aim = this.locked && this.mouse.aim;

    // gamepad (standard mapping)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && Array.from(pads).find((p) => p && p.connected && p.mapping === 'standard');
    if (gp) {
      const b = gp.buttons.map((x) => x.value > 0.5);
      const lx = dz(gp.axes[0]);
      const ly = dz(gp.axes[1]);
      const rx = dz(gp.axes[2]);
      const ry = dz(gp.axes[3]);
      const rt = gp.buttons[7]?.value || 0;
      const lt = gp.buttons[6]?.value || 0;
      const active = Math.abs(lx) + Math.abs(ly) + Math.abs(rx) + Math.abs(ry) + rt + lt > 0.2 || b.some(Boolean);
      if (active) this.setMode('gamepad');
      if (this.mode === 'gamepad') {
        if (Math.abs(lx) + Math.abs(ly) > 0) {
          mx = lx;
          my = -ly;
          analog = true;
        }
        steer = Math.abs(lx) > 0 ? lx : steer;
        throttle = Math.max(throttle, rt);
        brake = Math.max(brake, lt);
        const s = 2.8 * dt * this.settings.get('mouseSens');
        this.look.x += Math.sign(rx) * rx * rx * s;
        this.look.y += Math.sign(ry) * ry * ry * s * 0.7;
        handbrake = handbrake || b[1];
        sprint = sprint || b[2];
        horn = horn || b[10];
        lookBack = lookBack || b[11];
        const edge = (i, name) => {
          if (b[i] && !this.gpPrev[i]) this.edges.add(name);
        };
        edge(0, 'jump');
        edge(3, 'interact');
        edge(8, 'camera');
        edge(5, 'camera');
        edge(9, 'pause');
        edge(12, 'reset');
        edge(4, 'nextWeapon');
        edge(1, 'reload');
        fire = fire || rt > 0.5;
        aim = aim || lt > 0.3;
      }
      this.gpPrev = b;
    }

    // touch
    const t = this.touch;
    if (t && this.mode === 'touch') {
      const st = t.state;
      if (st.stick.active) {
        mx = st.stick.x;
        my = st.stick.y;
        analog = true;
        steer = st.stick.x;
      }
      throttle = Math.max(throttle, st.buttons.gas ? 1 : 0);
      brake = Math.max(brake, st.buttons.brake ? 1 : 0);
      handbrake = handbrake || st.buttons.handbrake;
      sprint = sprint || st.buttons.sprint;
      horn = horn || st.buttons.horn;
      fire = fire || st.buttons.fire;
      aim = aim || st.buttons.aim;
      const s = 0.0048 * this.settings.get('touchSens');
      this.look.x += st.look.x * s;
      this.look.y += st.look.y * s;
      st.look.x = st.look.y = 0;
      for (const e of st.edges) this.edges.add(e);
      st.edges.clear();
    }

    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    this.move.x = mx;
    this.move.y = my;
    this.throttle = clamp(throttle, 0, 1);
    this.brake = clamp(brake, 0, 1);
    this.steer = clamp(steer, -1, 1);
    this.handbrake = handbrake;
    this.sprint = sprint;
    this.walk = walk;
    this.horn = horn;
    this.lookBack = lookBack;
    this.analog = analog;
    this.fire = fire;
    this.aim = aim;
  }

  endFrame() {
    this.edges.clear();
    this.wheel = 0;
  }
}
