#!/usr/bin/env python3
"""
Procedural PBR texture generator for SOLMAR BAY.

Everything here is generated from noise and simple shapes, so the output is
original work with no third-party assets. Run:

    python3 tools/gen_textures.py assets/textures

Conventions
- Albedo is authored directly in sRGB.
- Normal maps are OpenGL style (+Y = up in texture space), as three.js expects.
- ORM maps pack ambient occlusion (R), roughness (G) and metalness (B),
  matching the glTF convention that three.js uses for aoMap/roughnessMap/metalnessMap.
- Facade textures cover 12 x 12 m (4 bays of 3 m, 4 floors of 3 m unless noted).
- Emissive masks for facades are white where a window could be lit; the shader
  decides per window whether it is on.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

OUT = sys.argv[1] if len(sys.argv) > 1 else "assets/textures"
os.makedirs(OUT, exist_ok=True)
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf"
FONT_SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"


# --------------------------------------------------------------------------- noise helpers
def spectral(n, beta=2.0, seed=0, fmin=1.0, fmax=None, aniso=(1.0, 1.0), m=None):
    """Tileable fractal noise via FFT filtering. Returns ~N(0,1) array (m x n)."""
    m = m or n
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((m, n))
    F = np.fft.fft2(w)
    fy = np.fft.fftfreq(m)[:, None] * m * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * n * aniso[0]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1.0
    amp = 1.0 / np.power(f, beta / 2.0)
    amp[f < fmin] = 0
    if fmax:
        amp[f > fmax] = 0
    r = np.real(np.fft.ifft2(F * amp))
    r -= r.mean()
    r /= r.std() + 1e-9
    return r


def worley(n, count, seed, m=None):
    """Tileable cellular noise: returns F1, F2 distances (pixels) and nearest id."""
    m = m or n
    rng = np.random.default_rng(seed)
    pts = rng.random((count, 2)) * [n, m]
    tree = cKDTree(pts, boxsize=[n, m])
    yy, xx = np.mgrid[0:m, 0:n]
    q = np.stack([(xx.ravel() + 0.5) % n, (yy.ravel() + 0.5) % m], 1)
    d, idx = tree.query(q, k=2)
    return d[:, 0].reshape(m, n), d[:, 1].reshape(m, n), idx[:, 0].reshape(m, n)


def normal_map(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    nx, ny, nz = -dx, dy, np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.stack([nx / ln, ny / ln, nz / ln], -1)
    return ((n * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8)


def to8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def save(name, arr, q=88, lossless=False):
    if arr.dtype != np.uint8:
        arr = to8(arr)
    img = Image.fromarray(arr)
    path = os.path.join(OUT, name + ".webp")
    img.save(path, "WEBP", quality=q, lossless=lossless, method=6)
    print(f"  {name}.webp  {img.size}  {os.path.getsize(path) // 1024} KB")


def save_orm(name, ao, rough, metal, q=90):
    save(name, np.stack([ao, rough, metal], -1), q)


# --------------------------------------------------------------------------- ground materials
def asphalt(n=1024):
    print("asphalt")
    base = spectral(n, 2.4, 11, fmin=1)
    mid = spectral(n, 1.4, 12, fmin=6)
    fine = spectral(n, 0.2, 13, fmin=80)
    grain_hi = spectral(n, 0.0, 14, fmin=200)
    grain_lo = spectral(n, 0.0, 15, fmin=200)
    v = 0.355 + 0.028 * base + 0.018 * mid + 0.03 * fine
    light = np.clip((grain_hi - 1.7) * 2.0, 0, 1)  # pale aggregate
    dark = np.clip((grain_lo - 1.9) * 2.0, 0, 1)
    v += 0.16 * light - 0.09 * dark
    # cracks only in some regions
    F1, F2, _ = worley(n, 70, 16)
    crack_line = np.clip(1 - (F2 - F1) / 3.0, 0, 1) ** 2
    crack_mask = np.clip((spectral(n, 2.5, 17, fmin=1) - 0.6) * 1.5, 0, 1)
    crack = crack_line * crack_mask
    v *= 1 - 0.55 * crack
    # oil / tar stains
    stain = np.clip((spectral(n, 2.8, 18, fmin=2) - 1.2) * 0.8, 0, 1)
    v *= 1 - 0.18 * stain
    rgb = np.stack([v * 0.99, v * 1.0, v * 1.03], -1)
    save("asphalt_albedo", rgb)
    h = 0.6 * fine + 1.2 * light - 0.6 * dark - 4.0 * crack + 0.15 * mid
    save("asphalt_normal", normal_map(gaussian_filter(h, 0.6), 0.9), q=90)
    rough = 0.9 - 0.12 * light + 0.04 * crack - 0.25 * stain
    ao = 1 - 0.5 * crack
    save_orm("asphalt_orm", ao, rough, np.zeros_like(v))


def concrete_sidewalk(n=1024):
    """3 x 3 m: 2 x 2 slabs of 1.5 m with tooled joints."""
    print("sidewalk")
    yy, xx = np.mgrid[0:n, 0:n] / n * 3.0
    sx = np.minimum(xx % 1.5, 1.5 - xx % 1.5)
    sy = np.minimum(yy % 1.5, 1.5 - yy % 1.5)
    d = np.minimum(sx, sy)
    joint = np.clip(1 - d / 0.012, 0, 1)
    chamfer = np.clip(1 - d / 0.03, 0, 1)
    slab_id = (xx // 1.5).astype(int) + 2 * (yy // 1.5).astype(int)
    tone = np.array([0.0, 0.025, -0.02, 0.012])[slab_id]
    base = spectral(n, 2.2, 21, fmin=1)
    fine = spectral(n, 0.6, 22, fmin=40)
    pits = np.clip((spectral(n, 0.0, 23, fmin=200) - 2.2) * 2, 0, 1)
    stains = np.clip((spectral(n, 3.0, 24, fmin=2) - 0.9) * 0.7, 0, 1)
    gum = np.clip((spectral(n, 0.0, 25, fmin=120) - 3.1) * 3, 0, 1)
    v = 0.70 + tone + 0.03 * base + 0.02 * fine - 0.06 * pits - 0.13 * stains - 0.25 * gum
    v *= 1 - 0.45 * joint
    rgb = np.stack([v * 1.0, v * 0.99, v * 0.965], -1)
    save("sidewalk_albedo", rgb)
    h = 0.35 * fine - 1.2 * pits - 5.0 * joint - 1.5 * chamfer + 0.3 * gum
    save("sidewalk_normal", normal_map(gaussian_filter(h, 0.7), 0.8), q=90)
    save_orm("sidewalk_orm", 1 - 0.5 * joint, 0.86 + 0.06 * stains - 0.1 * gum, np.zeros_like(v))


def pavers(n=1024):
    """2 x 2 m running-bond clay pavers in warm promenade tones."""
    print("pavers")
    yy, xx = np.mgrid[0:n, 0:n] / n * 2.0
    bw, bh = 0.2, 0.1
    row = (yy // bh).astype(int)
    xo = xx + (row % 2) * bw * 0.5
    col = (xo // bw).astype(int)
    lx = xo % bw
    ly = yy % bh
    d = np.minimum.reduce([lx, bw - lx, ly, bh - ly])
    joint = np.clip(1 - d / 0.006, 0, 1)
    bevel = np.clip(1 - d / 0.012, 0, 1)
    rng = np.random.default_rng(31)
    palette = np.array([[0.78, 0.55, 0.45], [0.84, 0.66, 0.52], [0.72, 0.47, 0.40], [0.86, 0.74, 0.60], [0.80, 0.60, 0.50]])
    ids = (col * 7919 + row * 104729) % 10007
    pick = rng.integers(0, len(palette), 10007)[ids]
    shade = rng.normal(0, 0.03, 10007)[ids]
    rgb = palette[pick] * (1 + shade[..., None])
    noise = spectral(n, 1.0, 32, fmin=30)[..., None]
    dirt = np.clip(spectral(n, 2.6, 33, fmin=1) * 0.5, -1, 1)[..., None]
    rgb = rgb * (1 + 0.04 * noise) * (1 - 0.08 * dirt)
    sand = np.array([0.70, 0.64, 0.55])
    rgb = rgb * (1 - joint[..., None]) + sand * joint[..., None] * 0.8
    save("pavers_albedo", rgb)
    h = 0.3 * noise[..., 0] - 3.0 * joint - 1.0 * bevel
    save("pavers_normal", normal_map(gaussian_filter(h, 0.7), 1.0), q=90)
    save_orm("pavers_orm", 1 - 0.4 * joint, 0.82 + 0.08 * joint, np.zeros((n, n)))


def sand(n=1024):
    """4 x 4 m dry beach sand with wind ripples."""
    print("sand")
    yy, xx = np.mgrid[0:n, 0:n] / n
    warp = spectral(n, 2.6, 41, fmin=1) * 0.035
    rip = np.sin((yy * 18 + xx * 3 + warp * 6) * 2 * np.pi)  # 18 ripples per tile (~22 cm)
    rip = np.sign(rip) * np.abs(rip) ** 0.7
    ripple_mask = np.clip(spectral(n, 2.0, 42, fmin=1) * 0.5 + 0.6, 0, 1)
    grain = spectral(n, 0.0, 43, fmin=200)
    base = spectral(n, 2.0, 44, fmin=1)
    shells = np.clip((spectral(n, 0.0, 45, fmin=150) - 3.2) * 3, 0, 1)
    debris = np.clip((spectral(n, 0.0, 46, fmin=150) - 3.4) * 3, 0, 1)
    v = 1 + 0.035 * base + 0.03 * grain + 0.025 * rip * ripple_mask
    rgb = np.stack([0.88 * v, 0.80 * v, 0.66 * v], -1)
    rgb = rgb * (1 - shells[..., None]) + np.array([0.97, 0.95, 0.9]) * shells[..., None]
    rgb = rgb * (1 - debris[..., None] * 0.7) + np.array([0.35, 0.3, 0.2]) * debris[..., None] * 0.7
    save("sand_albedo", rgb)
    h = 1.6 * rip * ripple_mask + 0.35 * grain + 0.8 * shells
    save("sand_normal", normal_map(gaussian_filter(h, 0.8), 0.7), q=90)


def grass(n=1024):
    """4 x 4 m lawn (St. Augustine style broad blades)."""
    print("grass")
    blades = spectral(n, 0.8, 51, fmin=40, aniso=(1.0, 0.18))
    blades2 = spectral(n, 0.8, 52, fmin=40, aniso=(0.25, 1.0))
    base = spectral(n, 2.4, 53, fmin=1)
    dry = np.clip((spectral(n, 2.8, 54, fmin=1) - 0.7) * 0.8, 0, 1)
    b = 0.6 * blades + 0.4 * blades2
    g = np.stack([0.24 + 0.05 * b, 0.40 + 0.07 * b, 0.14 + 0.03 * b], -1)
    g *= (1 + 0.08 * base)[..., None]
    dryc = np.array([0.55, 0.52, 0.30])
    g = g * (1 - dry[..., None] * 0.6) + dryc * dry[..., None] * 0.6
    save("grass_albedo", g)
    save("grass_normal", normal_map(gaussian_filter(b, 0.6), 1.6), q=90)


def roof(n=1024):
    """6 x 6 m membrane roof with seams and dirt."""
    print("roof")
    yy, xx = np.mgrid[0:n, 0:n] / n * 6.0
    seam = np.clip(1 - np.abs((xx % 1.0) - 0.5) / 0.01, 0, 1) * 0 + np.clip(1 - np.minimum(xx % 1.0, 1 - xx % 1.0) / 0.012, 0, 1)
    dirt = np.clip(spectral(n, 2.6, 61, fmin=1) * 0.4 + 0.2, 0, 1)
    fine = spectral(n, 0.4, 62, fmin=60)
    v = 0.74 - 0.12 * dirt + 0.015 * fine - 0.06 * seam
    save("roof_albedo", np.stack([v, v * 0.99, v * 0.96], -1))
    save("roof_normal", normal_map(gaussian_filter(0.3 * fine + 2 * seam, 0.8), 0.8), q=90)


# --------------------------------------------------------------------------- facade canvas
class Facade:
    """Paints PBR facade layers in metre coordinates (y measured from the bottom)."""

    def __init__(self, wpx, hpx, wm, hm, wall_rgb, seed):
        self.w, self.h, self.wm, self.hm = wpx, hpx, wm, hm
        self.px, self.py = wpx / wm, hpx / hm
        self.rng = np.random.default_rng(seed)
        noise = spectral(wpx, 1.6, seed, fmin=4, m=hpx) if wpx == hpx else spectral(wpx, 1.6, seed, fmin=4, m=hpx)
        fine = spectral(wpx, 0.3, seed + 1, fmin=80, m=hpx)
        self.A = np.ones((hpx, wpx, 3)) * np.array(wall_rgb) * (1 + 0.025 * noise + 0.02 * fine)[..., None]
        self.H = 0.25 * fine + 0.1 * noise
        self.R = np.full((hpx, wpx), 0.9)
        self.M = np.zeros((hpx, wpx))
        self.O = np.ones((hpx, wpx))
        self.E = np.zeros((hpx, wpx))

    def sl(self, x0, y0, x1, y1):
        c0, c1 = int(round(x0 * self.px)), int(round(x1 * self.px))
        r0, r1 = int(round((self.hm - y1) * self.py)), int(round((self.hm - y0) * self.py))
        return slice(max(r0, 0), min(r1, self.h)), slice(max(c0, 0), min(c1, self.w))

    def rect(self, x0, y0, x1, y1, A=None, H=None, R=None, M=None, E=None, Amul=None, Hadd=None, O=None):
        s = self.sl(x0, y0, x1, y1)
        if A is not None:
            self.A[s] = A
        if Amul is not None:
            self.A[s] *= Amul
        if H is not None:
            self.H[s] = H
        if Hadd is not None:
            self.H[s] += Hadd
        if R is not None:
            self.R[s] = R
        if M is not None:
            self.M[s] = M
        if E is not None:
            self.E[s] = E
        if O is not None:
            self.O[s] *= O

    def vgrad(self, x0, y0, x1, y1, top, bottom):
        """Multiply albedo by a vertical gradient (used for shadows / streaks)."""
        s = self.sl(x0, y0, x1, y1)
        n = s[0].stop - s[0].start
        if n <= 0:
            return
        g = np.linspace(top, bottom, n)[:, None, None]
        self.A[s] *= g
        self.O[s] *= g[..., 0]

    def streaks(self, x0, x1, ytop, length, strength):
        """Rain streaks running down from a sill."""
        s = self.sl(x0, ytop - length, x1, ytop)
        hh, ww = s[0].stop - s[0].start, s[1].stop - s[1].start
        if hh <= 1 or ww <= 1:
            return
        cols = np.clip(self.rng.normal(0.5, 0.35, ww), 0, 1)
        cols = gaussian_filter(cols, 1.5)
        fall = np.linspace(1, 0, hh)[:, None] ** 1.5
        self.A[s] *= (1 - strength * fall * cols[None, :])[..., None]

    def glass(self, x0, y0, x1, y1, tint=(0.08, 0.11, 0.14), interior=True, rough=0.05, metal=0.0):
        s = self.sl(x0, y0, x1, y1)
        hh, ww = s[0].stop - s[0].start, s[1].stop - s[1].start
        g = np.ones((hh, ww, 3)) * np.array(tint)
        if interior:
            kind = self.rng.random()
            if kind < 0.3:  # blinds
                lines = (np.arange(hh) % 6 < 3)[:, None, None]
                col = np.array([0.55, 0.52, 0.46]) * self.rng.uniform(0.7, 1.1)
                cover = self.rng.uniform(0.35, 1.0)
                mask = (np.arange(hh) < hh * cover)[:, None, None]
                g = np.where(mask & lines, g * 0.4 + col * 0.35, g)
            elif kind < 0.55:  # curtains at the sides
                col = self.rng.choice([[0.6, 0.55, 0.45], [0.5, 0.3, 0.3], [0.3, 0.4, 0.5], [0.6, 0.6, 0.6]])
                cw = int(ww * self.rng.uniform(0.15, 0.35))
                fold = (0.8 + 0.2 * np.sin(np.arange(cw) * 0.9))[None, :, None]
                g[:, :cw] = g[:, :cw] * 0.4 + np.array(col) * 0.38 * fold
                g[:, ww - cw:] = g[:, ww - cw:] * 0.4 + np.array(col) * 0.38 * fold[:, ::-1]
            else:  # dark room with a faint ceiling glow
                g *= np.linspace(1.15, 0.85, hh)[:, None, None]
        self.A[s] = g
        self.H[s] = -1.0
        self.R[s] = rough
        self.M[s] = metal
        self.E[s] = 1.0

    def frame(self, x0, y0, x1, y1, w, rgb, depth=0.4, rough=0.45, metal=0.2):
        for a, b, c, d in ((x0, y0, x1, y0 + w), (x0, y1 - w, x1, y1), (x0, y0, x0 + w, y1), (x1 - w, y0, x1, y1)):
            self.rect(a, b, c, d, A=rgb, H=depth, R=rough, M=metal, E=0)

    def save(self, name, nstrength=2.0, wrap=True):
        H = gaussian_filter(self.H, 0.8, mode="wrap" if wrap else "nearest")
        save(name + "_albedo", self.A)
        save(name + "_normal", normal_map(H, nstrength), q=90)
        save_orm(name + "_orm", self.O, self.R, self.M)
        save(name + "_emit", np.repeat(gaussian_filter(self.E, 0.5)[..., None], 3, -1), q=80)


def facade_deco():
    """Art Deco hotel: white stucco (tinted per building), eyebrow sun shades, steel windows."""
    print("facade_deco")
    f = Facade(1024, 1024, 12, 12, (0.93, 0.92, 0.885), 101)
    for fl in range(4):
        y = fl * 3
        f.rect(0, y + 2.96, 12, y + 3.0, Amul=0.92, Hadd=-0.3)  # floor score line
        for b in range(4):
            x = b * 3
            wx0, wx1, wy0, wy1 = x + 0.7, x + 2.3, y + 0.85, y + 2.4
            f.streaks(wx0 + 0.1, wx1 - 0.1, wy0 - 0.08, f.rng.uniform(0.4, 1.4), f.rng.uniform(0.04, 0.12))
            f.rect(wx0 - 0.12, wy0 - 0.12, wx1 + 0.12, wy0 - 0.02, A=(0.95, 0.95, 0.93), H=0.6, R=0.7)  # sill
            f.glass(wx0, wy0, wx1, wy1)
            f.frame(wx0, wy0, wx1, wy1, 0.06, (0.86, 0.86, 0.84))
            f.rect((wx0 + wx1) / 2 - 0.025, wy0, (wx0 + wx1) / 2 + 0.025, wy1, A=(0.86, 0.86, 0.84), H=0.3, R=0.45, M=0.2, E=0)
            f.rect(wx0, wy0 + 1.05, wx1, wy0 + 1.1, A=(0.86, 0.86, 0.84), H=0.3, R=0.45, M=0.2, E=0)
            # eyebrow shade + its shadow
            f.rect(wx0 - 0.25, wy1 + 0.12, wx1 + 0.25, wy1 + 0.3, A=(0.97, 0.97, 0.95), H=1.6, R=0.8)
            f.vgrad(wx0 - 0.25, wy1 - 0.2, wx1 + 0.25, wy1 + 0.12, 0.72, 1.0)
        # vertical deco fluting at bay edges
        for b in range(5):
            xx = b * 3
            for k in (-0.12, 0.0, 0.12):
                f.rect(xx + k - 0.015, y + 0.1, xx + k + 0.015, y + 2.9, Amul=0.95, Hadd=-0.5)
    f.save("facade_deco", 2.2)


def facade_glass():
    """Curtain-wall office tower: 4 bays x 3 floors of 4 m."""
    print("facade_glass")
    f = Facade(1024, 1024, 12, 12, (0.12, 0.15, 0.17), 201)
    f.R[:] = 0.2
    f.M[:] = 0.6
    for fl in range(3):
        y = fl * 4
        # spandrel (opaque back-painted glass)
        f.rect(0, y, 12, y + 0.95, A=(0.07, 0.09, 0.1), H=0.0, R=0.12, M=0.75, E=0)
        for p in range(8):
            x = p * 1.5
            tilt = f.rng.normal(0, 0.35)
            tint = np.array([0.045, 0.085, 0.10]) * f.rng.uniform(0.85, 1.15)
            f.glass(x, y + 0.95, x + 1.5, y + 4.0, tint=tuple(tint), interior=f.rng.random() < 0.5, rough=0.03, metal=0.7)
            s = f.sl(x, y + 0.95, x + 1.5, y + 4.0)
            f.H[s] = -0.5 + tilt * np.linspace(-1, 1, s[1].stop - s[1].start)[None, :]
        for p in range(9):
            w = 0.05 if p % 2 else 0.08
            f.rect(p * 1.5 - w / 2, y, p * 1.5 + w / 2, y + 4.0, A=(0.55, 0.57, 0.58), H=1.0, R=0.35, M=0.9, E=0)
        for yy in (y, y + 0.95, y + 4.0):
            f.rect(0, yy - 0.035, 12, yy + 0.035, A=(0.55, 0.57, 0.58), H=1.0, R=0.35, M=0.9, E=0)
    f.save("facade_glass", 1.2)


def facade_apartment():
    """Modern condo: sliding doors, slab edges and glass balcony rails."""
    print("facade_apartment")
    f = Facade(1024, 1024, 12, 12, (0.86, 0.85, 0.82), 301)
    for fl in range(4):
        y = fl * 3
        f.rect(0, y, 12, y + 0.28, A=(0.96, 0.96, 0.95), H=1.4, R=0.75)  # slab edge
        f.vgrad(0, y - 0.25, 12, y, 0.8, 1.0)
        for b in range(4):
            x = b * 3
            f.glass(x + 0.35, y + 0.28, x + 2.65, y + 2.65)
            f.frame(x + 0.35, y + 0.28, x + 2.65, y + 2.65, 0.05, (0.25, 0.26, 0.27), rough=0.4, metal=0.6)
            f.rect(x + 1.48, y + 0.28, x + 1.52, y + 2.65, A=(0.25, 0.26, 0.27), H=0.3, R=0.4, M=0.6, E=0)
            # glass railing: tint what is behind it and add a top rail
            s = f.sl(x + 0.05, y + 0.28, x + 2.95, y + 1.25)
            f.A[s] = f.A[s] * 0.75 + np.array([0.55, 0.68, 0.72]) * 0.25
            f.R[s] = np.minimum(f.R[s], 0.12)
            f.rect(x + 0.05, y + 1.2, x + 2.95, y + 1.27, A=(0.7, 0.72, 0.74), H=1.6, R=0.3, M=0.9, E=0)
            f.rect(x - 0.06, y + 0.28, x + 0.06, y + 2.8, A=(0.9, 0.9, 0.88), H=1.2, R=0.8, E=0)  # divider
    f.save("facade_apartment", 2.0)


def facade_office():
    """Concrete ribbon-window office block."""
    print("facade_office")
    f = Facade(1024, 1024, 12, 12, (0.74, 0.72, 0.68), 401)
    for fl in range(4):
        y = fl * 3
        f.glass(0, y + 1.05, 12, y + 2.75, tint=(0.07, 0.1, 0.12), interior=False, rough=0.04, metal=0.4)
        for p in range(9):
            f.rect(p * 1.5 - 0.03, y + 1.05, p * 1.5 + 0.03, y + 2.75, A=(0.3, 0.31, 0.32), H=0.5, R=0.4, M=0.7, E=0)
        f.rect(0, y + 1.0, 12, y + 1.05, A=(0.3, 0.31, 0.32), H=0.5, R=0.4, M=0.7, E=0)
        f.rect(0, y + 2.75, 12, y + 2.8, A=(0.3, 0.31, 0.32), H=0.5, R=0.4, M=0.7, E=0)
        f.vgrad(0, y + 2.8, 12, y + 3.0, 0.82, 1.0)
        for b in range(8):
            f.streaks(b * 1.5 + 0.1, b * 1.5 + 1.4, y + 1.0, f.rng.uniform(0.3, 0.9), 0.08)
    f.save("facade_office", 1.6)


def facade_med():
    """Mediterranean revival: arched windows, green louvered shutters, iron balconettes."""
    print("facade_med")
    f = Facade(1024, 1024, 12, 12, (0.93, 0.84, 0.70), 501)
    rough = spectral(1024, 1.0, 502, fmin=30)
    f.H += 0.6 * rough
    for fl in range(4):
        y = fl * 3
        for b in range(4):
            x = b * 3
            wx0, wx1, wy0, wy1 = x + 0.95, x + 2.05, y + 0.7, y + 2.3
            f.streaks(wx0, wx1, wy0 - 0.05, f.rng.uniform(0.3, 1.0), 0.1)
            f.glass(wx0, wy0, wx1, wy1)
            # arch: paint a semicircle of glass above
            cx, r = (wx0 + wx1) / 2, (wx1 - wx0) / 2
            s = f.sl(wx0, wy1, wx1, wy1 + r)
            hh, ww = s[0].stop - s[0].start, s[1].stop - s[1].start
            yy, xx = np.mgrid[0:hh, 0:ww]
            xm = wx0 + (xx + 0.5) / f.px - cx
            ym = (hh - yy - 0.5) / f.py
            inside = (xm ** 2 + ym ** 2) < (r - 0.06) ** 2
            ring = ((xm ** 2 + ym ** 2) < r ** 2) & ~inside
            sub = f.A[s]
            sub[inside] = np.array([0.08, 0.11, 0.14])
            sub[ring] = np.array([0.95, 0.93, 0.88])
            f.H[s][inside] = -1
            f.R[s][inside] = 0.05
            f.E[s][inside] = 1
            f.frame(wx0, wy0, wx1, wy1, 0.06, (0.95, 0.93, 0.88))
            # shutters
            for sx0 in (wx0 - 0.55, wx1 + 0.02):
                f.rect(sx0, wy0, sx0 + 0.53, wy1, A=(0.16, 0.33, 0.27), H=0.8, R=0.6)
                for k in range(int((wy1 - wy0) / 0.06)):
                    f.rect(sx0 + 0.04, wy0 + k * 0.06, sx0 + 0.49, wy0 + k * 0.06 + 0.02, Amul=0.7, Hadd=-0.4)
            if fl % 2 == 1:  # wrought iron balconette
                f.rect(wx0 - 0.15, wy0 - 0.08, wx1 + 0.15, wy0, A=(0.9, 0.88, 0.8), H=1.5)
                for k in range(12):
                    xx0 = wx0 - 0.1 + k * (wx1 - wx0 + 0.2) / 11
                    f.rect(xx0 - 0.012, wy0, xx0 + 0.012, wy0 + 0.75, A=(0.06, 0.06, 0.06), H=1.6, R=0.5, M=0.6, E=0)
                f.rect(wx0 - 0.15, wy0 + 0.72, wx1 + 0.15, wy0 + 0.78, A=(0.06, 0.06, 0.06), H=1.6, R=0.5, M=0.6, E=0)
        f.rect(0, y + 2.9, 12, y + 3.0, A=(0.96, 0.93, 0.86), H=0.9)  # cornice band
        f.vgrad(0, y + 2.7, 12, y + 2.9, 0.85, 1.0)
    f.save("facade_med", 2.4)


def storefront():
    """Ground floor shops: 24 m x 4.5 m, six 4 m bays with sign boards."""
    print("storefront")
    names = ["CAFE CUBANO", "SURF SHOP", "PHARMACY", "PIZZA", "BOUTIQUE", "GELATO"]
    sign_cols = [(0.55, 0.12, 0.10), (0.05, 0.28, 0.42), (0.12, 0.40, 0.22), (0.85, 0.45, 0.08), (0.08, 0.08, 0.09), (0.78, 0.35, 0.55)]
    f = Facade(2048, 384, 24, 4.5, (0.82, 0.80, 0.76), 601)
    f.rect(0, 0, 24, 0.5, A=(0.16, 0.16, 0.17), H=0.6, R=0.3)  # granite kick plate
    img = Image.new("RGB", (2048, 384))
    for b in range(6):
        x = b * 4
        shutter = b == 4
        if shutter:
            f.rect(x + 0.2, 0.5, x + 3.8, 3.4, A=(0.62, 0.63, 0.64), H=0.2, R=0.45, M=0.8)
            for k in range(int(2.9 / 0.08)):
                f.rect(x + 0.2, 0.5 + k * 0.08, x + 3.8, 0.5 + k * 0.08 + 0.02, Amul=0.75, Hadd=-0.6)
        else:
            f.glass(x + 0.2, 0.5, x + 3.8, 3.4, tint=(0.18, 0.17, 0.15), interior=False, rough=0.04)
            s = f.sl(x + 0.2, 0.5, x + 3.8, 3.4)
            hh, ww = s[0].stop - s[0].start, s[1].stop - s[1].start
            interior = np.ones((hh, ww, 3)) * 0.22
            for k in range(3):  # shelves with goods
                ry = int(hh * (0.3 + 0.22 * k))
                interior[ry:ry + 4] = 0.45
                for gx in range(4, ww - 8, 9):
                    c = f.rng.random(3) * 0.5 + 0.2
                    gh = f.rng.integers(10, 22)
                    interior[max(ry - gh, 0):ry, gx:gx + 7] = c
            interior[: int(hh * 0.12)] = 0.6  # ceiling lights
            interior = gaussian_filter(interior, (1.2, 1.2, 0))
            f.A[s] = f.A[s] * 0.35 + interior * 0.65
            if b % 3 == 1:  # door
                f.rect(x + 2.6, 0.0, x + 3.6, 2.4, A=(0.12, 0.12, 0.13), H=-1.0, R=0.05, E=1)
                f.frame(x + 2.6, 0.0, x + 3.6, 2.4, 0.06, (0.2, 0.2, 0.22), rough=0.35, metal=0.8)
            f.frame(x + 0.2, 0.5, x + 3.8, 3.4, 0.07, (0.2, 0.2, 0.22), rough=0.35, metal=0.8)
        f.rect(x + 0.1, 3.5, x + 3.9, 4.3, A=sign_cols[b], H=1.0, R=0.4, E=0.0)
        f.rect(x - 0.1, 0.0, x + 0.1, 4.5, A=(0.78, 0.76, 0.72), H=1.2, E=0)  # pier
    # sign lettering (bright, also emissive so it glows at night)
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(FONT_BOLD, 38)
    for b in range(6):
        cx = int((b * 4 + 2) * f.px)
        cy = int((4.5 - 3.9) * f.py)
        draw.text((cx, cy), names[b], font=font, fill=(255, 255, 255), anchor="mm")
    letters = np.asarray(img)[..., 0] / 255.0
    f.A = f.A * (1 - letters[..., None]) + np.array([0.98, 0.96, 0.9]) * letters[..., None]
    f.E = np.maximum(f.E, letters * 1.0)
    f.H += letters * 0.6
    f.save("storefront", 1.6)


# --------------------------------------------------------------------------- vegetation
def palm_bark(w=256, h=1024):
    """Trunk: 1 tile = 2 m of height, wraps around the trunk once."""
    print("palm_bark")
    yy, xx = np.mgrid[0:h, 0:w]
    ring_period = h / 24.0
    warp = spectral(w, 2.0, 701, fmin=1, m=h) * 3.0
    phase = ((yy + warp) % ring_period) / ring_period
    ring = np.exp(-((phase - 0.5) ** 2) / 0.02)
    cross = np.abs(np.sin((xx / w * 18 + yy / ring_period * 0.5) * np.pi))
    fibre = spectral(w, 0.4, 702, fmin=20, m=h, aniso=(1, 0.2))
    v = 0.55 - 0.2 * ring + 0.04 * fibre - 0.05 * cross * ring
    rgb = np.stack([v * 0.95, v * 0.86, v * 0.72], -1)
    save("palm_bark_albedo", rgb)
    save("palm_bark_normal", normal_map(gaussian_filter(-2.5 * ring + 0.6 * fibre, 1.0), 1.4), q=90)


def palm_frond(w=512, h=1024):
    """RGBA frond: rib along v (u = 0.5), leaflets angled toward the tip."""
    print("palm_frond")
    S = 2
    W, H = w * S, h * S
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(801)
    cx = W / 2
    n = 46
    for i in range(n):
        t = 0.06 + 0.92 * i / n  # along rib (0 = base at bottom of image)
        y0 = H * (1 - t)
        L = W * 0.48 * np.sin(np.pi * min(t * 1.08, 1.0)) ** 0.6 * rng.uniform(0.85, 1.05)
        for side in (-1, 1):
            ang = np.radians(rng.uniform(28, 42))
            x1 = cx + side * L * np.cos(ang)
            y1 = y0 - L * np.sin(ang) * 0.75
            wid = W * 0.016 * (1.1 - 0.5 * t)
            g = rng.uniform(0.75, 1.1)
            base_col = np.array([70, 112, 38]) * g
            tip_col = np.array([128, 140, 60]) * g
            col = base_col * (1 - t * 0.5) + tip_col * t * 0.5
            pts = [(cx, y0 - wid), (cx, y0 + wid), (x1, y1)]
            d.polygon(pts, fill=tuple(int(c) for c in col) + (255,))
            if rng.random() < 0.15:  # torn / brown tip
                d.line([(cx + side * L * 0.75 * np.cos(ang), y0 - L * 0.75 * np.sin(ang) * 0.75), (x1, y1)], fill=(120, 100, 50, 255), width=int(wid))
    d.line([(cx, H), (cx, H * 0.02)], fill=(150, 140, 70, 255), width=int(W * 0.022))
    img = img.resize((w, h), Image.LANCZOS)
    arr = np.asarray(img).astype(np.float32) / 255.0
    path = os.path.join(OUT, "palm_frond.png")
    Image.fromarray(to8(arr)).save(path, optimize=True)
    print(f"  palm_frond.png {os.path.getsize(path) // 1024} KB")


def hedge(n=512):
    print("hedge")
    rng = np.random.default_rng(901)
    hgt = np.zeros((n, n))
    col = np.ones((n, n, 3)) * np.array([0.05, 0.1, 0.035])
    yy, xx = np.mgrid[0:n, 0:n]
    for _ in range(3200):
        cx, cy = rng.random(2) * n
        r = rng.uniform(5, 11)
        dx = (xx - cx + n / 2) % n - n / 2
        dy = (yy - cy + n / 2) % n - n / 2
        ang = rng.uniform(0, np.pi)
        u = dx * np.cos(ang) + dy * np.sin(ang)
        v = -dx * np.sin(ang) + dy * np.cos(ang)
        dd = (u / r) ** 2 + (v / (r * 0.5)) ** 2
        m = dd < 1
        z = rng.uniform(0, 1) + (1 - dd) * 0.6
        upd = m & (z > hgt)
        hgt[upd] = z[upd]
        g = rng.uniform(0.7, 1.2)
        col[upd] = np.array([0.16, 0.30, 0.10]) * g
    col = col * (0.55 + 0.45 * hgt[..., None])
    save("hedge_albedo", col)
    save("hedge_normal", normal_map(gaussian_filter(hgt, 1.0), 3.0), q=90)


# --------------------------------------------------------------------------- misc
def water_normal(n=512):
    print("water_normal")
    a = spectral(n, 3.0, 1001, fmin=2, aniso=(1.0, 0.6))
    b = spectral(n, 2.2, 1002, fmin=6, aniso=(0.7, 1.0))
    h = a * 1.0 + b * 0.5
    save("water_normal", normal_map(h, 1.6), q=92)


def macro_noise(n=256):
    print("macro_noise")
    a = spectral(n, 2.2, 1101, fmin=1)
    b = spectral(n, 1.2, 1102, fmin=4)
    c = spectral(n, 2.6, 1103, fmin=1)
    rgb = np.stack([np.clip(a * 0.18 + 0.5, 0, 1), np.clip(b * 0.18 + 0.5, 0, 1), np.clip(c * 0.18 + 0.5, 0, 1)], -1)
    save("macro_noise", rgb, q=92)


if __name__ == "__main__":
    asphalt()
    concrete_sidewalk()
    pavers()
    sand()
    grass()
    roof()
    facade_deco()
    facade_glass()
    facade_apartment()
    facade_office()
    facade_med()
    storefront()
    palm_bark()
    palm_frond()
    hedge()
    water_normal()
    macro_noise()
    print("done")
