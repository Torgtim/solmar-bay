// Loading screen, start screen and the pause menu with all settings.

const TIPS = [
  'Tip: the handbrake (Space / B / HB) swings the back of the car round corners.',
  'Tip: sunsets over the bay look best from the causeway bridge.',
  'Tip: any parked car can be borrowed. Walk up to the driver door.',
  'Tip: lower the render scale in Graphics if your phone gets warm.',
  'Tip: press V (or CAM) to switch between chase and hood cameras.',
];

export class Menu {
  constructor(game) {
    this.game = game;
    this.loading = document.getElementById('loading');
    this.start = document.getElementById('start');
    this.pause = document.getElementById('pause');
    this.rotate = document.getElementById('rotate');
    this.bar = document.getElementById('load-bar');
    this.text = document.getElementById('load-text');
    document.getElementById('load-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  }

  progress(f, text) {
    this.bar.style.width = Math.round(f * 100) + '%';
    if (text) this.text.textContent = text;
  }

  error(msg) {
    this.text.textContent = msg;
    this.text.style.color = '#ff8a7a';
  }

  showStart(onPlay) {
    this.loading.classList.add('hidden');
    this.start.classList.remove('hidden');
    const btn = document.getElementById('start-btn');
    btn.focus();
    const go = (e) => {
      e.preventDefault();
      this.start.classList.add('hidden');
      onPlay();
    };
    btn.addEventListener('click', go, { once: true });
  }

  bindSettings() {
    const g = this.game;
    const s = g.settings;
    const $ = (id) => document.getElementById(id);
    const range = (id, key, fmt, apply) => {
      const el = $(id);
      const out = $(id + '-val');
      el.value = s.get(key);
      const show = () => out && (out.textContent = fmt(Number(el.value)));
      show();
      el.addEventListener('input', () => {
        s.set(key, Number(el.value));
        show();
        apply && apply(Number(el.value));
      });
    };
    const check = (id, key, apply) => {
      const el = $(id);
      el.checked = !!s.get(key);
      el.addEventListener('change', () => {
        s.set(key, el.checked);
        apply && apply(el.checked);
      });
    };
    const select = (id, key, apply, cast = (v) => v) => {
      const el = $(id);
      el.value = String(s.get(key));
      el.addEventListener('change', () => {
        s.set(key, cast(el.value));
        apply && apply(cast(el.value));
      });
    };
    range('set-scale', 'renderScale', (v) => Math.round(v * 100) + '%', () => g.renderer.resize());
    check('set-dynres', 'dynamicRes');
    range('set-fov', 'fov', (v) => v + '°');
    check('set-fps', 'showFps');
    range('set-mouse', 'mouseSens', (v) => v.toFixed(2));
    range('set-touch', 'touchSens', (v) => v.toFixed(2));
    check('set-invert', 'invertY');
    select('set-units', 'units');
    range('set-volume', 'volume', (v) => Math.round(v * 100) + '%', (v) => g.audio.setVolume(v));
    select('set-timescale', 'timeScale', (v) => (g.sky.scale = v), Number);
    g.sky.scale = s.get('timeScale');
    const q = $('set-quality');
    q.value = s.get('quality');
    q.addEventListener('change', () => {
      s.set('quality', q.value);
      g.hud.note('Restarting with the new graphics preset…', 1500);
      setTimeout(() => location.reload(), 600);
    });
    const time = $('set-time');
    const timeVal = $('set-time-val');
    time.addEventListener('input', () => {
      g.sky.setTime(Number(time.value));
      timeVal.textContent = g.sky.clockText;
    });
    this.syncTime = () => {
      time.value = g.sky.hours.toFixed(2);
      timeVal.textContent = g.sky.clockText;
    };
    $('resume-btn').addEventListener('click', () => g.resume());
    $('respawn-btn').addEventListener('click', () => {
      g.respawn();
      g.resume();
    });
    $('fullscreen-btn').addEventListener('click', () => g.toggleFullscreen());
    for (const b of this.pause.querySelectorAll('nav button')) {
      b.addEventListener('click', () => {
        for (const x of this.pause.querySelectorAll('nav button')) x.classList.toggle('active', x === b);
        for (const t of this.pause.querySelectorAll('.tab')) t.classList.toggle('hidden', t.dataset.tab !== b.dataset.tab);
      });
    }
  }

  openPause() {
    this.syncTime && this.syncTime();
    this.pause.classList.remove('hidden');
  }

  closePause() {
    this.pause.classList.add('hidden');
  }

  updateOrientation(touch) {
    const portrait = window.innerHeight > window.innerWidth * 1.05;
    this.rotate.classList.toggle('hidden', !(touch && portrait));
  }
}
