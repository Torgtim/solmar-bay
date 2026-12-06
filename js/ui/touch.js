// On-screen controls for phones and tablets: a floating joystick on the left,
// drag-to-look on the right, and context buttons that change in cars.

function capture(el, id) {
  try {
    el.setPointerCapture(id);
  } catch (err) {
    /* pointer already gone (or synthetic): nothing to capture */
  }
}

export class TouchControls {
  constructor(root) {
    this.root = root;
    this.state = {
      stick: { x: 0, y: 0, active: false },
      look: { x: 0, y: 0 },
      buttons: {},
      edges: new Set(),
    };
    this.stickEl = root.querySelector('#stick');
    this.knob = root.querySelector('#stick-knob');
    this.enterBtn = root.querySelector('#tbtn-enter');
    this.footGroup = root.querySelector('.tbtn-group.foot');
    this.driveGroup = root.querySelector('.tbtn-group.drive');
    this.weaponGroup = root.querySelector('.tbtn-group.weapon');
    this.wpnBtn = root.querySelector('#tbtn-wpn');
    this.aimBtn = root.querySelector('[data-act="aim"]');
    this.stickId = null;
    this.lookIds = new Map();
    this.radius = 56;
    this.onFirstTouch = null;

    const zone = root.querySelector('#stick-zone');
    zone.addEventListener('pointerdown', (e) => this.stickDown(e));
    zone.addEventListener('pointermove', (e) => this.stickMove(e));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(ev, (e) => this.stickUp(e));

    const look = root.querySelector('#look-zone');
    look.addEventListener('pointerdown', (e) => {
      capture(look, e.pointerId);
      this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.first();
    });
    look.addEventListener('pointermove', (e) => {
      const p = this.lookIds.get(e.pointerId);
      if (!p) return;
      this.state.look.x += e.clientX - p.x;
      this.state.look.y += e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) look.addEventListener(ev, (e) => this.lookIds.delete(e.pointerId));

    for (const btn of root.querySelectorAll('.tbtn')) {
      const act = btn.dataset.act;
      const toggle = !!btn.dataset.toggle;
      let last = null;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        capture(btn, e.pointerId);
        last = { x: e.clientX, y: e.clientY };
        if (toggle) {
          this.state.buttons[act] = !this.state.buttons[act];
          btn.classList.toggle('toggled', this.state.buttons[act]);
          if (navigator.vibrate) navigator.vibrate(8);
          return;
        }
        this.state.buttons[act] = true;
        this.state.edges.add(act === 'gas' || act === 'brake' ? act + 'Down' : act);
        btn.classList.add('active');
        if (navigator.vibrate) navigator.vibrate(8);
        this.first();
      });
      // the fire button also steers the camera, so you can shoot and aim with one thumb
      if (act === 'fire') {
        btn.addEventListener('pointermove', (e) => {
          if (!last) return;
          this.state.look.x += e.clientX - last.x;
          this.state.look.y += e.clientY - last.y;
          last = { x: e.clientX, y: e.clientY };
        });
      }
      const up = () => {
        last = null;
        if (toggle) return;
        this.state.buttons[act] = false;
        btn.classList.remove('active');
      };
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, up);
    }
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  first() {
    if (this.onFirstTouch) this.onFirstTouch();
  }

  stickDown(e) {
    if (this.stickId !== null) return;
    this.stickId = e.pointerId;
    capture(e.target, e.pointerId);
    const m = this.radius + 12;
    this.ox = Math.max(m, Math.min(window.innerWidth - m, e.clientX));
    this.oy = Math.max(m, Math.min(window.innerHeight - m, e.clientY));
    this.stickEl.style.left = this.ox + 'px';
    this.stickEl.style.top = this.oy + 'px';
    this.stickEl.classList.remove('hidden');
    this.state.stick.active = true;
    this.stickMove(e);
    this.first();
  }

  stickMove(e) {
    if (e.pointerId !== this.stickId) return;
    let dx = e.clientX - this.ox;
    let dy = e.clientY - this.oy;
    const d = Math.hypot(dx, dy);
    if (d > this.radius) {
      dx *= this.radius / d;
      dy *= this.radius / d;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.state.stick.x = dx / this.radius;
    this.state.stick.y = -dy / this.radius;
  }

  stickUp(e) {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.state.stick.active = false;
    this.state.stick.x = this.state.stick.y = 0;
    this.knob.style.transform = '';
    this.stickEl.classList.add('hidden');
  }

  setDriving(on) {
    this.footGroup.classList.toggle('hidden', on);
    this.driveGroup.classList.toggle('hidden', !on);
  }

  /** Shows the weapon buttons; armed = a gun is drawn, owns = player has any gun. */
  setWeapons(armed, owns) {
    this.weaponGroup.classList.toggle('hidden', !armed);
    this.footGroup.classList.toggle('armed', armed);
    this.wpnBtn.classList.toggle('hidden', armed || !owns);
    if (!armed && this.state.buttons.aim) {
      this.state.buttons.aim = false;
      this.aimBtn.classList.remove('toggled');
    }
  }

  setCanEnter(on) {
    this.enterBtn.classList.toggle('hidden', !on);
  }

  show(on) {
    this.root.classList.toggle('hidden', !on);
  }
}
