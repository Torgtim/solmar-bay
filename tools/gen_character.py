#!/usr/bin/env python3
"""
Builds the SOLMAR BAY human body mesh from signed distance functions.

The body is sculpted from smooth-blended primitives (round cones and
ellipsoids), meshed with marching cubes, decimated, and skinned to a
21-bone skeleton with joint blend zones. Clothing is part of the same
surface (t-shirt with short sleeves, jeans, belt, sneakers), and each
vertex stores a "part" id so the game can recolour outfits per character.

Output: assets/models/human.json (+ human.bin)
Coordinate frame: metres, +Y up, character faces +Z, its left side is +X.
"""
import json
import os
import sys

import fast_simplification
import numpy as np
from skimage.measure import marching_cubes

OUT = sys.argv[1] if len(sys.argv) > 1 else "assets/models"
os.makedirs(OUT, exist_ok=True)
RES = 0.0045
BB_MIN = np.array([-0.80, -0.01, -0.23])
BB_MAX = np.array([0.80, 1.86, 0.30])
SHAPE = (np.ceil((BB_MAX - BB_MIN) / RES).astype(int) + 1)

PARTS = ["skin", "shirt", "pants", "shoes", "sole", "hair", "belt", "lips"]
P = {n: i for i, n in enumerate(PARTS)}
REGIONS = ["torso", "head", "neck", "arm_L", "arm_R", "hand_L", "hand_R", "leg_L", "leg_R", "foot_L", "foot_R"]
Rg = {n: i for i, n in enumerate(REGIONS)}

# ----------------------------------------------------------------------------- skeleton (A-pose)
def v(*a):
    return np.array(a, dtype=np.float64)


def arm_points(side):
    s = 1 if side == "L" else -1
    sh = v(0.185 * s, 1.445, -0.01)
    ang = np.radians(52)  # below horizontal
    d = v(np.cos(ang) * s, -np.sin(ang), 0.06)
    d /= np.linalg.norm(d)
    el = sh + d * 0.29
    d2 = v(np.cos(np.radians(56)) * s, -np.sin(np.radians(56)), 0.12)
    d2 /= np.linalg.norm(d2)
    wr = el + d2 * 0.255
    he = wr + d2 * 0.185
    return sh, el, wr, he, d, d2


J = {
    "hips": v(0, 0.98, 0.0),
    "spine": v(0, 1.09, 0.0),
    "chest": v(0, 1.28, 0.0),
    "neck": v(0, 1.50, -0.012),
    "head": v(0, 1.605, 0.0),
    "headTop": v(0, 1.80, 0.0),
}
for side, s in (("L", 1), ("R", -1)):
    sh, el, wr, he, _, _ = arm_points(side)
    J[f"{side}_clav"] = v(0.028 * s, 1.462, 0.012)
    J[f"{side}_shoulder"], J[f"{side}_elbow"], J[f"{side}_wrist"], J[f"{side}_handEnd"] = sh, el, wr, he
    J[f"{side}_hip"] = v(0.092 * s, 0.955, 0.0)
    J[f"{side}_knee"] = v(0.098 * s, 0.52, 0.018)
    J[f"{side}_ankle"] = v(0.103 * s, 0.088, -0.022)
    J[f"{side}_ball"] = v(0.108 * s, 0.028, 0.118)
    J[f"{side}_toe"] = v(0.11 * s, 0.022, 0.195)

BONES = [  # name, parent, head joint, tail joint, blend zone at head (m)
    ("hips", None, "hips", "spine", 0.0),
    ("spine", "hips", "spine", "chest", 0.08),
    ("chest", "spine", "chest", "neck", 0.09),
    ("neck", "chest", "neck", "head", 0.04),
    ("head", "neck", "head", "headTop", 0.04),
]
for sd in ("L", "R"):
    BONES += [
        (f"{sd}_clav", "chest", f"{sd}_clav", f"{sd}_shoulder", 0.03),
        (f"{sd}_upperarm", f"{sd}_clav", f"{sd}_shoulder", f"{sd}_elbow", 0.06),
        (f"{sd}_forearm", f"{sd}_upperarm", f"{sd}_elbow", f"{sd}_wrist", 0.05),
        (f"{sd}_hand", f"{sd}_forearm", f"{sd}_wrist", f"{sd}_handEnd", 0.03),
        (f"{sd}_thigh", "hips", f"{sd}_hip", f"{sd}_knee", 0.08),
        (f"{sd}_shin", f"{sd}_thigh", f"{sd}_knee", f"{sd}_ankle", 0.06),
        (f"{sd}_foot", f"{sd}_shin", f"{sd}_ankle", f"{sd}_ball", 0.045),
        (f"{sd}_toe", f"{sd}_foot", f"{sd}_ball", f"{sd}_toe", 0.02),
    ]
BI = {b[0]: i for i, b in enumerate(BONES)}

REGION_BONES = {
    "torso": ["hips", "spine", "chest", "L_clav", "R_clav"],
    "head": ["head", "neck"],
    "neck": ["neck", "head", "chest"],
}
for sd in ("L", "R"):
    REGION_BONES[f"arm_{sd}"] = [f"{sd}_clav", f"{sd}_upperarm", f"{sd}_forearm", f"{sd}_hand"]
    REGION_BONES[f"hand_{sd}"] = [f"{sd}_forearm", f"{sd}_hand"]
    REGION_BONES[f"leg_{sd}"] = [f"{sd}_thigh", f"{sd}_shin", f"{sd}_foot"]
    REGION_BONES[f"foot_{sd}"] = [f"{sd}_shin", f"{sd}_foot", f"{sd}_toe"]

# ----------------------------------------------------------------------------- SDF machinery
field = np.full(SHAPE, 1.0, np.float32)
best = np.full(SHAPE, 1.0, np.float32)
part = np.zeros(SHAPE, np.uint8)
region = np.zeros(SHAPE, np.uint8)


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def sub_grid(lo, hi):
    i0 = np.clip(np.floor((lo - BB_MIN) / RES).astype(int), 0, SHAPE - 1)
    i1 = np.clip(np.ceil((hi - BB_MIN) / RES).astype(int) + 1, 1, SHAPE)
    axes = [BB_MIN[a] + np.arange(i0[a], i1[a]) * RES for a in range(3)]
    X, Y, Z = np.meshgrid(*axes, indexing="ij")
    return (slice(i0[0], i1[0]), slice(i0[1], i1[1]), slice(i0[2], i1[2])), np.stack([X, Y, Z], -1).astype(np.float32)


def sd_round_cone(Pt, a, b, r1, r2):
    ba = (b - a).astype(np.float32)
    l2 = float(ba @ ba)
    rr = r1 - r2
    a2 = l2 - rr * rr
    il2 = 1.0 / l2
    pa = Pt - a.astype(np.float32)
    y = pa @ ba
    z = y - l2
    x = pa * l2 - y[..., None] * ba
    x2 = np.sum(x * x, -1)
    y2 = y * y * l2
    z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    c1 = np.sign(z) * a2 * z2 > k
    c2 = np.sign(y) * a2 * y2 < k
    r = (np.sqrt(np.maximum(x2 * a2 * il2, 0)) + y * rr) * il2 - r1
    r = np.where(c2, np.sqrt(x2 + y2) * il2 - r1, r)
    r = np.where(c1, np.sqrt(x2 + z2) * il2 - r2, r)
    return r


def basis_from_y(d):
    """Rotation whose local +Y follows d (columns are local axes in world space)."""
    y = d / np.linalg.norm(d)
    ref = v(0, 0, 1) if abs(y[2]) < 0.9 else v(1, 0, 0)
    x = np.cross(y, ref)
    x /= np.linalg.norm(x)
    z = np.cross(x, y)
    return np.stack([x, y, z], 1)


def sd_ellipsoid(Pt, c, r, R=None):
    q = Pt - c.astype(np.float32)
    if R is not None:
        q = q @ R.astype(np.float32)
    r = np.asarray(r, np.float32)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)


PRIMS = []


def add(sdf, lo, hi, k, prt, reg, mode="union"):
    PRIMS.append((sdf, prt, reg, mode))
    pad = k + 0.02
    sl, Pt = sub_grid(np.asarray(lo) - pad, np.asarray(hi) + pad)
    d = sdf(Pt).astype(np.float32)
    if mode == "union":
        field[sl] = smin(field[sl], d, k)
        b = best[sl]
        upd = d < b
        b[upd] = d[upd]
        p = part[sl]
        p[upd] = P[prt]
        rgv = region[sl]
        rgv[upd] = Rg[reg]
    elif mode == "subtract":
        field[sl] = -smin(-field[sl], d, k)  # smooth max(field, -sdf) == smooth subtraction
    elif mode == "paint":  # recolour surface inside the shape without changing geometry
        p = part[sl]
        p[d < 0] = P[prt]


def cone(a, b, r1, r2, k, prt, reg):
    a, b = np.asarray(a, float), np.asarray(b, float)
    lo = np.minimum(a, b) - max(r1, r2)
    hi = np.maximum(a, b) + max(r1, r2)
    add(lambda Pt: sd_round_cone(Pt, a, b, r1, r2), lo, hi, k, prt, reg)


def ell(c, r, k, prt, reg, R=None, mode="union"):
    c = np.asarray(c, float)
    m = max(r)
    add(lambda Pt: sd_ellipsoid(Pt, c, r, R), c - m, c + m, k, prt, reg, mode)


# ----------------------------------------------------------------------------- sculpt
def build():
    # torso (shirt)
    ell(v(0, 0.97, 0), (0.152, 0.105, 0.108), 0.0, "pants", "torso")  # pelvis
    ell(v(0, 1.13, 0.006), (0.152, 0.13, 0.104), 0.05, "shirt", "torso")  # waist
    ell(v(0, 1.32, 0.004), (0.178, 0.15, 0.104), 0.05, "shirt", "torso")  # rib cage
    ell(v(0, 1.30, -0.025), (0.182, 0.165, 0.098), 0.04, "shirt", "torso")  # back / lats
    for s in (1, -1):
        ell(v(0.068 * s, 1.355, 0.05), (0.07, 0.042, 0.03), 0.04, "shirt", "torso")  # pecs
        cone(v(0.04 * s, 1.50, -0.025), v(0.172 * s, 1.455, -0.02), 0.055, 0.046, 0.04, "shirt", "torso")  # trapezius
    # belt
    add(lambda Pt: np.maximum(np.abs(sd_ellipsoid(Pt, v(0, 0.99, 0.002), (0.16, 0.5, 0.121))) - 0.009, np.abs(Pt[..., 1] - 0.99) - 0.021),
        v(-0.17, 0.96, -0.13), v(0.17, 1.02, 0.13), 0.004, "belt", "torso")
    # neck and head (skin)
    cone(v(0, 1.43, -0.012), v(0, 1.62, 0.0), 0.058, 0.051, 0.03, "skin", "neck")
    ell(v(0, 1.705, -0.008), (0.078, 0.101, 0.098), 0.035, "skin", "head")  # cranium
    ell(v(0, 1.64, 0.03), (0.064, 0.074, 0.074), 0.03, "skin", "head")  # jaw / face mass
    ell(v(0, 1.588, 0.058), (0.03, 0.024, 0.03), 0.02, "skin", "head")  # chin
    ell(v(0, 1.712, 0.078), (0.062, 0.013, 0.02), 0.015, "skin", "head")  # brow ridge
    cone(v(0, 1.692, 0.092), v(0, 1.652, 0.113), 0.0105, 0.0145, 0.012, "skin", "head")  # nose
    ell(v(0, 1.614, 0.08), (0.024, 0.0095, 0.011), 0.008, "lips", "head")  # lips
    for s in (1, -1):
        ell(v(0.046 * s, 1.664, 0.066), (0.026, 0.017, 0.02), 0.02, "skin", "head")  # cheekbone
        ell(v(0.0125 * s, 1.651, 0.104), (0.009, 0.0075, 0.009), 0.006, "skin", "head")  # nostril wing
        ell(v(0.077 * s, 1.672, -0.004), (0.012, 0.031, 0.02), 0.008, "skin", "head",
            R=basis_from_y(v(0.15 * s, 1, -0.25)))  # ear
        ell(v(0.032 * s, 1.684, 0.088), (0.017, 0.012, 0.014), 0.008, "skin", "head", mode="subtract")  # eye socket
    # hair: cap over the cranium, cut by a forehead plane
    hair_c = v(0, 1.71, -0.012)
    nplane = v(0, -0.5, 1.0)
    nplane /= np.linalg.norm(nplane)
    p0 = v(0, 1.738, 0.05)

    def hair(Pt):
        e = sd_ellipsoid(Pt, hair_c, (0.088, 0.112, 0.108))
        pl = (Pt - p0.astype(np.float32)) @ nplane.astype(np.float32)
        side = (Pt[..., 1] - 1.66) * -1.0  # nothing below the temples
        rough = 0.0015 * np.sin(Pt[..., 0] * 900) * np.sin(Pt[..., 2] * 700)
        return np.maximum(np.maximum(e, pl), side) + rough

    add(hair, hair_c - 0.12, hair_c + 0.12, 0.01, "hair", "head")

    for side, s in (("L", 1), ("R", -1)):
        sh, el, wr, he, d1, d2 = arm_points(side)
        # deltoid + arm (skin), short sleeve on top
        ell(sh + v(0.012 * s, -0.012, 0), (0.068, 0.078, 0.072), 0.04, "shirt", f"arm_{side}", R=basis_from_y(d1))
        cone(sh, el, 0.05, 0.04, 0.03, "skin", f"arm_{side}")
        ell(sh + d1 * 0.14 + v(0, 0, 0.012), (0.036, 0.075, 0.038), 0.025, "skin", f"arm_{side}", R=basis_from_y(d1))  # biceps
        cone(sh - d1 * 0.01, sh + d1 * 0.13, 0.064, 0.056, 0.015, "shirt", f"arm_{side}")  # sleeve
        cone(el, wr, 0.039, 0.027, 0.025, "skin", f"arm_{side}")
        ell(el + d2 * 0.07, (0.042, 0.08, 0.036), 0.025, "skin", f"arm_{side}", R=basis_from_y(d2))  # forearm muscles
        # hand: palm faces the thigh; thumb points forward
        Rh = basis_from_y(d2)
        ell(wr + d2 * 0.065, (0.024, 0.065, 0.044), 0.018, "skin", f"hand_{side}", R=Rh)  # palm (thin across x)
        ell(wr + d2 * 0.14, (0.019, 0.055, 0.04), 0.018, "skin", f"hand_{side}", R=basis_from_y(d2 + v(-0.25 * s, -0.1, 0)))  # fingers
        cone(wr + d2 * 0.03 + v(0, 0, 0.03), wr + d2 * 0.09 + v(-0.012 * s, 0, 0.05), 0.012, 0.0095, 0.01, "skin", f"hand_{side}")  # thumb
        # legs: glute, jeans
        hip, knee, ank, ball, toe = J[f"{side}_hip"], J[f"{side}_knee"], J[f"{side}_ankle"], J[f"{side}_ball"], J[f"{side}_toe"]
        ell(v(0.064 * s, 0.92, -0.052), (0.068, 0.08, 0.058), 0.04, "pants", f"leg_{side}")
        cone(hip + v(0.005 * s, 0.02, 0), knee, 0.092, 0.062, 0.04, "pants", f"leg_{side}")
        ell(hip + (knee - hip) * 0.4 + v(0, 0, 0.02), (0.07, 0.16, 0.07), 0.04, "pants", f"leg_{side}", R=basis_from_y(knee - hip))
        cone(knee, ank + v(0, 0.035, 0.0), 0.061, 0.054, 0.03, "pants", f"leg_{side}")
        cone(ank + v(0, 0.06, 0), ank + v(0, 0.02, 0), 0.04, 0.04, 0.0, "skin", f"foot_{side}")  # sock gap (hidden)
        # sneaker: flat sole, rounded toe
        heel = ank + v(0, -0.045, -0.045)

        def shoe(Pt, heel=heel, toe=toe):
            d = sd_round_cone(Pt, heel, toe + v(0, 0.012, -0.012), 0.047, 0.04)
            d = np.maximum(d, -(Pt[..., 1] - 0.0))
            d = np.maximum(d, Pt[..., 1] - (ank[1] + 0.03))
            return d

        add(shoe, np.minimum(heel, toe) - 0.06, np.maximum(heel, toe) + 0.06, 0.012, "shoes", f"foot_{side}")
        add(lambda Pt, h=heel, t=toe: np.maximum(sd_round_cone(Pt, h, t + v(0, 0.012, -0.012), 0.05, 0.043), Pt[..., 1] - 0.024),
            np.minimum(heel, toe) - 0.06, np.maximum(heel, toe) + 0.06, 0.0, "sole", f"foot_{side}", mode="paint")


print("sculpting...", SHAPE, np.prod(SHAPE) / 1e6, "M voxels")
build()
print("marching cubes...")
verts, faces, _, _ = marching_cubes(field, 0.0, spacing=(RES, RES, RES))
verts = verts + BB_MIN
print("raw", len(verts), "verts", len(faces), "tris")


def label_at(pts):
    """Exact labelling: the primitive with the smallest raw distance owns the vertex."""
    pts32 = pts.astype(np.float32)
    best_d = np.full(len(pts), 9.0, np.float32)
    lab_p = np.zeros(len(pts), np.uint8)
    lab_r = np.zeros(len(pts), np.uint8)
    for sdf, prt, reg, mode in PRIMS:
        if mode != "union":
            continue
        d = sdf(pts32)
        upd = d < best_d
        best_d[upd] = d[upd]
        lab_p[upd] = P[prt]
        lab_r[upd] = Rg[reg]
    for sdf, prt, reg, mode in PRIMS:
        if mode == "paint":
            lab_p[sdf(pts32) < 0.002] = P[prt]
    # clean-up: smooth blends let skin leak onto the shirt (collar, shoulders)
    skin = lab_p == P["skin"]
    torso = lab_r == Rg["torso"]
    lab_p[skin & torso & (pts[:, 1] > 1.0)] = P["shirt"]
    neck = lab_r == Rg["neck"]
    lab_p[skin & neck & (pts[:, 1] < 1.452)] = P["shirt"]
    for side in ("L", "R"):
        sh, el, wr, he, d1, d2 = arm_points(side)
        arm = (lab_r == Rg[f"arm_{side}"]) & (lab_p == P["skin"])
        t = (pts - sh) @ d1
        lab_p[arm & (t < 0.128)] = P["shirt"]
    # small isolated islands: majority vote over each triangle's neighbours is done in export
    return lab_p, lab_r


def seg_param(pts, a, b):
    ab = b - a
    t = ((pts - a) @ ab) / (ab @ ab)
    c = a + np.clip(t, 0, 1)[:, None] * ab
    return np.linalg.norm(pts - c, axis=1), t


def skin_weights(pts, regs):
    n = len(pts)
    idx = np.zeros((n, 4), np.int32)
    wts = np.zeros((n, 4), np.float32)
    bone_lookup = {b[0]: b for b in BONES}
    for rname, ri in Rg.items():
        m = regs == ri
        if not m.any():
            continue
        cand = REGION_BONES[rname]
        q = pts[m]
        dists, params = [], []
        for bn in cand:
            _, _, hj, tj, _ = bone_lookup[bn]
            d, t = seg_param(q, J[hj], J[tj])
            dists.append(d)
            params.append(t)
        dists = np.stack(dists, 1)
        params = np.stack(params, 1)
        nearest = np.argmin(dists, 1)
        out_i = np.zeros((len(q), 4), np.int32)
        out_w = np.zeros((len(q), 4), np.float32)
        for k, bn in enumerate(cand):
            sel = nearest == k
            if not sel.any():
                continue
            name, parent, hj, tj, zone = bone_lookup[bn]
            L = np.linalg.norm(J[tj] - J[hj])
            s = params[sel, k] * L  # metres from the joint
            w_self = np.ones(sel.sum(), np.float32)
            w_par = np.zeros(sel.sum(), np.float32)
            if parent is not None and zone > 0:
                w_self = np.clip(0.5 + 0.5 * s / zone, 0, 1)
                w_par = 1 - w_self
            # blend into a child bone near the tail when that child is also a candidate
            children = [b[0] for b in BONES if b[1] == bn and b[0] in cand]
            w_child = np.zeros(sel.sum(), np.float32)
            child = None
            if children:
                child = children[0]
                czone = bone_lookup[child][4]
                if czone > 0:
                    sc = s - L
                    w_child = np.clip(0.5 + 0.5 * sc / czone, 0, 1)
                    w_self = w_self * (1 - w_child)
                    w_par = w_par * (1 - w_child)
            out_i[sel, 0] = BI[bn]
            out_w[sel, 0] = w_self
            out_i[sel, 1] = BI[parent] if parent else BI[bn]
            out_w[sel, 1] = w_par
            if child:
                out_i[sel, 2] = BI[child]
                out_w[sel, 2] = w_child
        s = out_w.sum(1, keepdims=True)
        out_w /= np.maximum(s, 1e-6)
        idx[m] = out_i
        wts[m] = out_w
    return idx, wts


def smooth_labels(parts, faces, iters=2):
    n = len(parts)
    for _ in range(iters):
        votes = np.zeros((n, len(PARTS)), np.int32)
        for k in range(3):
            for j in range(3):
                np.add.at(votes, (faces[:, k], parts[faces[:, j]]), 1)
        best = votes.argmax(1).astype(np.uint8)
        own = votes[np.arange(n), parts]
        flip = votes.max(1) >= own * 2  # only flip clear minorities
        parts = np.where(flip, best, parts).astype(np.uint8)
    return parts


def export(verts, faces, name):
    parts, regs = label_at(verts)
    parts = smooth_labels(parts, faces)
    sk_i, sk_w = skin_weights(verts, regs)
    w8 = np.round(sk_w * 255).astype(np.int32)
    w8[:, 0] += 255 - w8.sum(1)
    blobs = [
        ("position", verts.astype(np.float32).tobytes()),
        ("part", parts.astype(np.uint8).tobytes()),
        ("skinIndex", sk_i.astype(np.uint8).tobytes()),
        ("skinWeight", np.clip(w8, 0, 255).astype(np.uint8).tobytes()),
        ("index", faces.astype(np.uint16 if len(verts) < 65535 else np.uint32).tobytes()),
    ]
    offsets, data = {}, bytearray()
    for key, b in blobs:
        while len(data) % 4:
            data.append(0)
        offsets[key] = [len(data), len(b)]
        data += b
    with open(os.path.join(OUT, name + ".bin"), "wb") as fh:
        fh.write(data)
    return offsets, len(verts), len(faces), ("uint16" if len(verts) < 65535 else "uint32")


meta = {
    "parts": PARTS,
    "bones": [{"name": b[0], "parent": b[1], "head": J[b[2]].round(5).tolist(), "tail": J[b[3]].round(5).tolist()} for b in BONES],
    "eyes": [[0.032, 1.684, 0.08], [-0.032, 1.684, 0.08]],
    "lods": {},
}
for name, tris in (("human_lod0", 22000), ("human_lod1", 5000)):
    red = 1 - tris / len(faces)
    pv, pf = fast_simplification.simplify(verts.astype(np.float32), faces.astype(np.int32), target_reduction=red)
    off, nv, nf, itype = export(pv, pf, name)
    meta["lods"][name] = {"file": name + ".bin", "offsets": off, "vertices": nv, "triangles": nf, "indexType": itype}
    print(name, nv, "verts", nf, "tris")

with open(os.path.join(OUT, "human.json"), "w") as fh:
    json.dump(meta, fh, indent=1)
print("written")
