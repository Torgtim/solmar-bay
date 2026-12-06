// Quality presets, persistent settings and device detection.

export const QUALITY = {
  low: {
    label: 'Low', maxDpr: 1, post: false, bloom: false, ao: false, msaa: 0,
    shadows: false, shadowSize: 0, shadowRange: 0, viewDist: 300, propDist: 130,
    envSize: 64, maxCars: 10, physicalPaint: false, textureScale: 0.5, palmShadows: false, anisotropy: 2,
  },
  medium: {
    label: 'Medium', maxDpr: 1.35, post: true, bloom: true, ao: false, msaa: 2,
    shadows: true, shadowSize: 1024, shadowRange: 70, viewDist: 450, propDist: 190,
    envSize: 128, maxCars: 14, physicalPaint: true, textureScale: 0.5, palmShadows: true, anisotropy: 4,
  },
  high: {
    label: 'High', maxDpr: 1.75, post: true, bloom: true, ao: false, msaa: 4,
    shadows: true, shadowSize: 2048, shadowRange: 110, viewDist: 700, propDist: 270,
    envSize: 256, maxCars: 20, physicalPaint: true, textureScale: 1, palmShadows: true, anisotropy: 8,
  },
  ultra: {
    label: 'Ultra', maxDpr: 2, post: true, bloom: true, ao: true, msaa: 4,
    shadows: true, shadowSize: 4096, shadowRange: 150, viewDist: 950, propDist: 360,
    envSize: 256, maxCars: 26, physicalPaint: true, textureScale: 1, palmShadows: true, anisotropy: 16,
  },
};

export function detectDevice() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const ua = navigator.userAgent || '';
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const mobile = mobileUA || (coarse && touch && Math.min(screen.width, screen.height) < 900);
  // deviceMemory is only reported by Chromium browsers; iPhones are treated as capable
  const mem = navigator.deviceMemory;
  const lowEnd = mobile && mem !== undefined && mem <= 3;
  return { mobile, touch: touch && (mobile || coarse), lowEnd };
}

const KEY = 'solmarbay.settings.v1';

export class Settings {
  constructor(device) {
    this.defaults = {
      quality: device.lowEnd ? 'low' : device.mobile ? 'medium' : 'high',
      renderScale: 1,
      dynamicRes: true,
      fov: 70,
      mouseSens: 1,
      touchSens: 1.2,
      invertY: false,
      units: 'kmh',
      volume: 0.8,
      showFps: false,
      timeScale: 1,
    };
    this.values = { ...this.defaults };
    this.listeners = [];
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      Object.assign(this.values, saved);
    } catch (e) {
      /* storage blocked: keep defaults */
    }
    if (!QUALITY[this.values.quality]) this.values.quality = this.defaults.quality;
  }
  get(k) {
    return this.values[k];
  }
  set(k, v) {
    this.values[k] = v;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.values));
    } catch (e) {
      /* ignore */
    }
    for (const fn of this.listeners) fn(k, v);
  }
  onChange(fn) {
    this.listeners.push(fn);
  }
  get quality() {
    return QUALITY[this.values.quality];
  }
}
