// The meshes of the scenes in scenes.ts: underwater (reef), terrarium, winter and pressed.
// Built inside buildGarden (geometry.ts), which hands over its kit: the seeded random
// stream, a way to start a plant (its wind anchor and how it sways), the grid that turns
// a surface into triangles, and the garden's own flower builders.
//
// Made the way the garden is made, so the scenes sit beside it:
//   - Coordinates are the garden's: y up, +z toward the viewer, the glass at z 0.92, the
//     ground line at frameBottom(z). Everything is scaled about the root afterwards.
//   - Composed like the garden, for its portrait frame (heads within about ±1.6): tall
//     subjects up top, the largest low, the top left kept open. A few hero subjects lean
//     onto the pane (z ≈ 0.85–0.93) and read crisp; the rest sit back at negative z and
//     dissolve into the frost. Each plant spreads sideways with its head's x on a wide
//     screen (the plant's spread), exactly as the garden's flowers do.
//   - Ground cover (sea grass, moss, dried grass) is planted WIDE times as wide as the
//     frame at the same density, like the garden's grass bed, so a wide screen's bottom
//     edge is covered all the way across.
//   - Parts are siblings, not clones: every leaf, tentacle and tepal draws its own small
//     deviations, and margins buckle the way growing tissue does.
//   - Detail goes where it is seen: near the glass a part is finely tessellated; far
//     back, the grid's level of detail coarsens it.

import { gradientNoise, lerp, smoothstep } from './noise';
import {
  COLOR,
  GLASS_PRESS_Z,
  LILY_STYLES,
  PART,
  ROOTED,
  add,
  byU,
  cross,
  cubic,
  disc,
  flatPetal,
  frameBottom,
  grassBlade,
  leaf,
  line,
  normalize,
  orient,
  scale,
  sphereAt,
  sub,
  type FlatKind,
  type FlatSpec,
  type LilyStyle,
  type Placement,
  type Surface,
  type Vec3,
} from './geometry';

export type SceneKit = {
  rand: () => number;
  /** Starts a plant. Its curve's end is its wind anchor; give fixes how far all of it sways. Returns its owner index. */
  plant: (curve: (s: number) => Vec3, options?: { spread?: number; give?: number; leaves?: number; leafScale?: number }) => number;
  grid: (surface: Surface, part: number, cols: number, rows: number, place: Placement, owner: number) => void;
  flatFlower: (kind: FlatKind, place: Placement, owner: number) => void;
  lily: (style: LilyStyle, place: Placement, owner: number) => void;
  kinds: { cosmos: FlatKind; daisy: FlatKind; wild: FlatKind; breath: FlatKind };
  /** A flower head leaves keep out of. */
  addHead: (c: Vec3, r: number, f: Vec3) => void;
  /** The vertex list being built, for pressing a specimen flat. */
  vertices: number[];
};

const F = 14; // VERTEX_FLOATS, written out: geometry.ts imports this file.
/** Ground cover is planted this many frame-widths wide, like the garden's grass (GRASS_WIDTH). */
const WIDE = 4.8;
const UP: Vec3 = [0, 1, 0];
const at = (color: number, place: Partial<Placement> = {}): Placement => ({ ...ROOTED, color, ...place });

/** Kelp's parts, as its colour: a blade, sea grass, the stipe, a gas bladder. */
const KELP = { blade: 0, grass: 1, stipe: 2, bladder: 3 } as const;
/** Coral and anemone colours are a palette (0 accent, 1 blue-violet, 2 orange, 3 purple) plus 8 × the part: */
const CORAL = { tentacle: 0, column: 8, disc: 16 } as const;
/** Mushroom parts, as their colour. */
const CAP = { top: 0, gills: 1, stalk: 2 } as const;

export function buildScene(scene: 'reef' | 'terrarium' | 'winter' | 'pressed', kit: SceneKit) {
  if (scene === 'reef') reef(kit);
  else if (scene === 'terrarium') terrarium(kit);
  else if (scene === 'winter') winter(kit);
  else pressed(kit);
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

/** Keeps a point from passing through the glass: past the knee it eases onto the pane, as the garden's grass does. */
function pressOnGlass(p: Vec3): Vec3 {
  const soft = 0.14;
  const knee = GLASS_PRESS_Z - soft;
  return p[2] > knee ? [p[0], p[1], GLASS_PRESS_Z - soft * Math.exp(-(p[2] - knee) / soft)] : p;
}

/** A surface whose shade is remapped into [from, from + span]: so a part rides its plant's bend at the height it grows from. */
function shaded(surface: Surface, from: number, span: number): Surface {
  return (u, v) => {
    const s = surface(u, v);
    return { ...s, shade: from + span * s.shade };
  };
}

/** Two unit vectors across an axis. */
function across(axis: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const n1 = normalize(cross(axis, helper));
  return [n1, cross(axis, n1)];
}

/** A tube along a curve whose shade runs from shade0 at its start to shade1 at its end. */
function taperedTube(curve: (s: number) => Vec3, radius: (s: number) => number, shade0 = 0, shade1 = 1): Surface {
  const row = byU((u) => {
    const axis = normalize(sub(curve(Math.min(u + 0.01, 1)), curve(Math.max(u - 0.01, 0))));
    const [n1, n2] = across(axis);
    return { c: curve(u), n1, n2, r: radius(u) };
  });
  return (u, v) => {
    const { c, n1, n2, r } = row(u);
    const a = v * Math.PI * 2;
    return { p: pressOnGlass(add(c, add(scale(n1, r * Math.cos(a)), scale(n2, r * Math.sin(a))))), shade: lerp(shade0, shade1, u), across: v * 2 - 1 };
  };
}

/** An ellipsoid along `axis`, from base to base + axis × length. */
function seedHead(base: Vec3, axis: Vec3, length: number, radius: number): Surface {
  const [n1, n2] = across(axis);
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = radius * Math.sin(Math.PI * u) ** 0.75;
    return { p: pressOnGlass(add(base, add(scale(axis, length * u), add(scale(n1, r * Math.cos(a)), scale(n2, r * Math.sin(a)))))), shade: u, across: v * 2 - 1 };
  };
}

/** A lumpy ellipsoid: a rock, a pebble, a moss cushion, a snow bank. u runs bottom → top. */
function rock(centre: Vec3, radii: Vec3, seed: number, lumpy = 1): Surface {
  const noise = gradientNoise(seed);
  return (u, v) => {
    const el = (u - 0.5) * Math.PI;
    const a = v * Math.PI * 2;
    const d: Vec3 = [Math.cos(el) * Math.cos(a), Math.sin(el), Math.cos(el) * Math.sin(a)];
    // Noise of the direction itself, so the seam where v wraps never shows.
    const bump = 1 + lumpy * (0.16 * noise(d[0] * 1.6 + d[1] * 0.9, d[2] * 1.6 - d[1] * 0.7) + 0.05 * noise(d[0] * 5 + 7, d[2] * 5 + d[1] * 4) + 0.015 * noise(d[0] * 17, d[2] * 17 + d[1] * 13));
    return {
      p: pressOnGlass([centre[0] + d[0] * radii[0] * bump, centre[1] + d[1] * radii[1] * bump, centre[2] + d[2] * radii[2] * bump]),
      shade: u,
      across: v * 2 - 1,
      occlusion: lerp(0.5, 1, smoothstep(0.1, 0.65, u)),
    };
  };
}

/**
 * A giant-kelp blade: a short stalk off the stipe, then a long lance that floats upward,
 * its surface corrugated across (the ridges that stiffen a real blade), its margin finely
 * toothed and buckled into waves where it grows faster than the midline.
 */
function kelpBlade(root: Vec3, dir: Vec3, rise: Vec3, length: number, width: number, rand: () => number): Surface {
  const jitter = (k: number) => (rand() * 2 - 1) * k;
  const len = length * (1 + jitter(0.12));
  const wide = width * (1 + jitter(0.15));
  const face = normalize(cross(dir, rise));
  const side = normalize(cross(face, dir));
  const phase = rand() * Math.PI * 2;
  const ridges = 34 + jitter(6);
  const row = byU((u) => {
    // Floats up: the spine bends from its own direction toward the surface.
    const spine = add(root, add(scale(dir, len * u), scale(rise, len * 0.35 * u * u)));
    const stalk = smoothstep(0.03, 0.14, u);
    const half = wide * stalk * Math.sin(Math.PI * Math.min(u * 1.04, 1) ** 0.7) ** 0.85;
    return { spine, half, corrugate: 0.011 * Math.sin(u * len * ridges + phase) * stalk, buckle: smoothstep(0.2, 0.9, u) };
  });
  return (u, v) => {
    const s = v * 2 - 1;
    const r = row(u);
    const teeth = 1 + 0.05 * Math.max(Math.sin(u * len * 95 + phase), 0) * smoothstep(0.6, 1, Math.abs(s));
    const wave = 0.09 * wide * smoothstep(0.55, 1, Math.abs(s)) * r.buckle * Math.sin(u * len * 11 + (s > 0 ? phase : phase + 2));
    const lift = r.corrugate * (1 - 0.4 * Math.abs(s)) + wave + 0.18 * r.half * s * s;
    return { p: pressOnGlass(add(r.spine, add(scale(side, s * r.half * teeth), scale(face, lift)))), shade: u, across: s, occlusion: lerp(0.6, 1, u) };
  };
}

/** A fern pinna: a narrow leaflet along `dir`, lobed along both margins, cupped a little, drooping toward its tip. */
function pinna(root: Vec3, dir: Vec3, normal: Vec3, length: number, width: number, droop: number, lobes: number): Surface {
  const side = normalize(cross(normal, dir));
  return (u, v) => {
    const s = v * 2 - 1;
    const outline = Math.sin(Math.PI * Math.min(u * 1.06, 1) ** 0.62);
    const lobe = 0.62 + 0.38 * Math.abs(Math.sin(u * Math.PI * lobes)) ** 0.55 * smoothstep(0.05, 0.25, u) * (1 - smoothstep(0.75, 1, u));
    const half = width * outline * lobe;
    const spine = add(root, add(scale(dir, length * u), scale(normal, -droop * length * u * u)));
    return { p: pressOnGlass(add(spine, add(scale(side, s * half), scale(normal, 0.3 * half * s * s)))), shade: u, across: s };
  };
}

/**
 * A succulent's leaf, in its rosette's frame (z = the rosette's axis): plump, not a sheet.
 * Its cross-section is a lens, flatter on top than below; it is spoon-shaped, widest past
 * the middle, ending in a short point, and it rises off the plane by `rise` degrees.
 */
function plumpLeaf(angle: number, length: number, width: number, thick: number, rise: number, rand: () => number): Surface {
  const centre = ((angle + (rand() * 2 - 1) * 3) * Math.PI) / 180;
  const radial: Vec3 = [Math.cos(centre), Math.sin(centre), 0];
  const side: Vec3 = [-Math.sin(centre), Math.cos(centre), 0];
  const lift = ((rise + (rand() * 2 - 1) * 4) * Math.PI) / 180;
  const curl = ((rand() * 2 - 1) * 6 * Math.PI) / 180;
  const row = byU((u) => {
    const a = lift + curl * u - 0.25 * lift * u * u;
    const out: Vec3 = add(scale(radial, Math.cos(a)), [0, 0, Math.sin(a)]);
    const normal: Vec3 = add(scale(radial, -Math.sin(a)), [0, 0, Math.cos(a)]);
    // Integrated by hand: the angle changes slowly, so the spine is close to a straight lean.
    const spine = add(scale(radial, 0.03 * length), scale(out, length * u));
    const half = width * (0.38 + 0.62 * smoothstep(0, 0.6, u)) * Math.max(1 - smoothstep(0.72, 1, u) ** 1.4, 0.02);
    return { spine, half, normal, depth: thick * (1 - 0.55 * u) * Math.max(1 - smoothstep(0.85, 1, u), 0.15) };
  });
  return (u, v) => {
    const r = row(u);
    const a = v * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const up = s > 0 ? s * r.depth * 0.45 : s * r.depth;
    return { p: add(r.spine, add(scale(side, c * r.half), scale(r.normal, up))), shade: u, across: c, occlusion: lerp(0.45, 1, smoothstep(0.0, 0.5, u)) };
  };
}

/** A round, peltate leaf (a Chinese money plant's) in its own frame, z its face: slightly cupped, its rim gently waved. */
function roundLeaf(radius: number, cup: number, seed: number): Surface {
  const waves = gradientNoise(seed);
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = radius * u * (1 + 0.03 * waves(Math.cos(a) * 2, Math.sin(a) * 2) * u);
    const rim = 0.02 * radius * waves(Math.cos(a) * 3 + 9, Math.sin(a) * 3) * smoothstep(0.7, 1, u);
    return { p: [r * Math.cos(a), r * Math.sin(a), cup * u * u * radius + rim], shade: u, across: v * 2 - 1, occlusion: lerp(0.7, 1, u) };
  };
}

/** A mushroom cap in its own frame (z up): a dome, faintly umbonate, its margin curling under. */
function capTop(radius: number, height: number, seed: number): Surface {
  const noise = gradientNoise(seed);
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = radius * u * (1 + 0.025 * noise(Math.cos(a) * 2.5, Math.sin(a) * 2.5));
    const z = height * (1 - u * u) ** 0.65 + 0.06 * height * Math.exp(-u * u * 30) - height * 0.2 * smoothstep(0.8, 1, u);
    return { p: [r * Math.cos(a), r * Math.sin(a), z], shade: u, across: v * 2 - 1 };
  };
}

/** Under a cap: fine radial gills from the stalk to the margin. */
function gills(radius: number, height: number): Surface {
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = radius * (0.13 + 0.85 * u);
    const ridge = 0.035 * height * Math.abs(Math.sin(a * 46)) ** 0.5 * Math.sin(Math.PI * u);
    return { p: [r * Math.cos(a), r * Math.sin(a), height * (0.1 - 0.28 * u) - ridge], shade: u, across: v * 2 - 1, occlusion: 0.55 };
  };
}

// ---------------------------------------------------------------------------
// Plants
// ---------------------------------------------------------------------------

/**
 * A fern frond: a rachis that rises along `dir`, arches over and droops, a pair of lobed
 * pinnae at each step, longest a third of the way up and tapering to a pointed tip.
 */
function frond(kit: SceneKit, base: Vec3, dir: Vec3, up: Vec3, length: number, rise: number, owner: number, pairs = 16) {
  const h = normalize(dir);
  const lateral = normalize(cross(h, up));
  const curve = (s: number): Vec3 => add(base, add(scale(h, length * s * 0.85), scale(up, length * (rise * s - (rise + 0.35) * 0.9 * s * s))));
  kit.grid(taperedTube(curve, (s) => 0.012 * (1 - 0.65 * s)), PART.stem, 5, 18, ROOTED, owner);
  for (let i = 0; i < pairs; i++) {
    const s = 0.12 + (0.86 * i) / pairs;
    const p = curve(s);
    const t = normalize(sub(curve(Math.min(s + 0.01, 1)), curve(s - 0.01)));
    const face = normalize(cross(lateral, t));
    const size = length * 0.19 * (1 - s ** 1.7) * (0.6 + 0.4 * smoothstep(0, 0.32, s));
    for (const sign of [1, -1]) {
      const jitter = 1 + (kit.rand() - 0.5) * 0.12;
      const out = normalize(add(scale(lateral, sign), scale(t, 0.55 + (kit.rand() - 0.5) * 0.15)));
      kit.grid(pinna(p, out, face, size * jitter, size * 0.2, 0.22, 6 + Math.floor(kit.rand() * 3)), PART.leaf, 4, 10, ROOTED, owner);
    }
  }
}

/** A fiddlehead: a young frond still coiled, rising from the crown. */
function fiddlehead(kit: SceneKit, base: Vec3, height: number, facing: number, owner: number) {
  const out: Vec3 = [Math.cos(facing), 0, Math.sin(facing)];
  const top = add(base, [0, height, 0]);
  const curve = (s: number): Vec3 => {
    if (s < 0.6) return add(base, add([0, height * (s / 0.6), 0], scale(out, 0.08 * height * (s / 0.6) ** 2)));
    // The coil: a shrinking spiral over the top, toward the viewer's side.
    const k = (s - 0.6) / 0.4;
    const angle = k * Math.PI * 2.4;
    const r = height * 0.16 * (1 - 0.75 * k);
    return add(add(top, scale(out, 0.08 * height)), add(scale(out, r * Math.sin(angle)), [0, r * (Math.cos(angle) - 1), 0]));
  };
  kit.grid(taperedTube(curve, (s) => 0.016 * (1 - 0.55 * s)), PART.stem, 6, 30, ROOTED, owner);
}

/** A rosette succulent: plump leaves placed by the golden angle, each smaller and more upright toward the centre. */
function rosette(kit: SceneKit, base: Vec3, facing: Vec3, size: number, color: number, owner: number) {
  const count = 34;
  for (let k = 0; k < count; k++) {
    const f = k / count;
    const length = size * (1 - 0.72 * f ** 0.8);
    const place = at(color, { at: add(base, scale(facing, 0.05 * size * f)), axes: orient(facing, 0), size: 1 });
    kit.grid(plumpLeaf(k * 137.508, length, length * 0.34, length * 0.16, lerp(18, 78, f ** 0.75), kit.rand), PART.succulent, 10, 12, place, owner);
  }
}

/** A mushroom: a stalk swelling at its foot, a cap over it, gills under the cap. */
function mushroom(kit: SceneKit, base: Vec3, height: number, capR: number, lean: [number, number], owner: number) {
  const top: Vec3 = add(base, [lean[0] * height, height, lean[1] * height]);
  const bow: Vec3 = add(base, [lean[0] * height * 0.2 + 0.03, height * 0.5, lean[1] * height * 0.2]);
  const stalk = (s: number) => cubic(base, bow, bow, top, s);
  kit.grid(taperedTube(stalk, (s) => capR * (0.17 + 0.1 * (1 - smoothstep(0, 0.25, s)) + 0.02 * s)), PART.cap, 12, 14, at(CAP.stalk), owner);
  const place = at(CAP.top, { at: top, axes: orient(normalize([lean[0] * 1.5, 1, lean[1] * 1.5 + 0.12]), kit.rand() * 360) });
  const seed = Math.floor(kit.rand() * 1e6);
  kit.grid(capTop(capR, capR * 0.6, seed), PART.cap, 28, 14, place, owner);
  kit.grid(gills(capR, capR * 0.6), PART.cap, 92, 6, { ...place, color: CAP.gills }, owner);
}

/** Moss: a low cushion, short blades standing on it, and a few spore stalks rising above. */
function mossCushion(kit: SceneKit, centre: Vec3, radii: Vec3, blades: number, stalks: number) {
  const k = kit.plant(line(centre, add(centre, [0, radii[1], 0])), { spread: 0, give: 0 });
  kit.grid(rock(centre, radii, Math.floor(kit.rand() * 1e6), 0.6), PART.stone, 20, 12, at(1), k);
  const topAt = (): Vec3 => {
    const a = kit.rand() * Math.PI * 2;
    const r = Math.sqrt(kit.rand()) * 0.9;
    return [centre[0] + Math.cos(a) * r * radii[0], centre[1] + radii[1] * Math.sqrt(Math.max(1 - r * r, 0)) * 0.92, centre[2] + Math.sin(a) * r * radii[2]];
  };
  for (let i = 0; i < blades; i++) {
    const root = topAt();
    const blade = grassBlade(root, kit.rand() * Math.PI * 2, 0.08 + kit.rand() * 0.16, 0.01 + kit.rand() * 0.008, 0.3 + kit.rand() * 0.5, kit.rand() - 0.5, (kit.rand() - 0.5) * 0.3);
    kit.grid(blade, PART.grass, 2, 5, ROOTED, kit.plant(line(root, add(root, [0, 0.15, 0])), { spread: 0 }));
  }
  for (let i = 0; i < stalks; i++) {
    const root = topAt();
    const h = 0.25 + kit.rand() * 0.25;
    const tip: Vec3 = add(root, [(kit.rand() - 0.5) * 0.08, h, (kit.rand() - 0.5) * 0.05]);
    const owner = kit.plant(line(root, tip), { spread: 0 });
    kit.grid(taperedTube(line(root, tip), () => 0.0045), PART.stem, 3, 4, at(COLOR.dry), owner);
    kit.grid(seedHead(tip, normalize(sub(tip, root)), 0.05, 0.014), PART.berry, 6, 5, at(1), owner);
  }
}

/** Branching coral, or a sea fan when `flat`: tapering tubes forking toward rounded tips. */
function coralTree(kit: SceneKit, from: Vec3, dir: Vec3, len: number, radius: number, depth: number, maxDepth: number, color: number, owner: number, flat = false) {
  const bendDir = normalize(add(dir, [(kit.rand() - 0.5) * 0.5, 0.15, flat ? 0 : (kit.rand() - 0.5) * 0.4]));
  const end = add(from, scale(bendDir, len));
  const mid = add(from, scale(dir, len * 0.5));
  const shade0 = 1 - (depth + 1) / (maxDepth + 1);
  const shade1 = 1 - depth / (maxDepth + 1);
  kit.grid(taperedTube((s) => cubic(from, mid, mid, end, s), (s) => radius * lerp(1, 0.78, s), shade0, shade1), PART.coral, flat ? 4 : 7, 5, at(color), owner);
  if (depth === 0) {
    kit.grid(shaded(sphereAt(end, radius * 0.85), 1, 0), PART.coral, 6, 5, at(color), owner);
    return;
  }
  const kids = flat ? 2 + Math.floor(kit.rand() * 2) : 2 + (kit.rand() < 0.4 ? 1 : 0);
  for (let i = 0; i < kids; i++) {
    const spread = flat ? 0.9 : 0.75;
    const next = normalize(add(bendDir, [(kit.rand() - 0.5) * 2 * spread, 0.2 + kit.rand() * 0.3, flat ? (kit.rand() - 0.5) * 0.08 : (kit.rand() - 0.5) * 1.2]));
    coralTree(kit, end, next, len * (0.68 + 0.18 * kit.rand()), radius * 0.74, depth - 1, maxDepth, color, owner, flat);
  }
}

/**
 * An anemone: a striped column flaring at its top, the oral disc, and three rings of
 * tapering tentacles that curl outward and up, each a little different, swaying in the current.
 */
function anemone(kit: SceneKit, base: Vec3, size: number, palette: number, spread: number) {
  const top = add(base, [0, 0.16 * size, 0]);
  const k = kit.plant(line(base, add(top, [0, 0.3 * size, 0])), { spread, give: 0.9 });
  kit.grid(taperedTube(line(base, top), (s) => size * (0.115 + 0.02 * s + 0.035 * smoothstep(0.6, 1, s)), 0, 0.2), PART.coral, 18, 6, at(palette + CORAL.column), k);
  const discAxes = orient(normalize([0, 1, 0.25]), 0);
  kit.grid(shaded(disc(0.165 * size, 0.012 * size), 0.2, 0.08), PART.coral, 36, 5, at(palette + CORAL.disc, { at: top, axes: discAxes }), k);
  const rings: Array<[number, number, number]> = [
    [40, 0.155, 0.44],
    [30, 0.115, 0.38],
    [18, 0.07, 0.3],
  ];
  for (const [count, ringR, length] of rings) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (kit.rand() - 0.5) * 0.18;
      const outward: Vec3 = [Math.cos(a), 0, Math.sin(a)];
      const start = add(top, add(scale(outward, ringR * size), [0, 0.01 * size, 0]));
      const L = length * size * (0.82 + 0.36 * kit.rand());
      const lift = 0.5 + 0.5 * kit.rand();
      const c1 = add(start, add(scale(outward, L * 0.25), [0, L * 0.45 * lift, 0]));
      const c2 = add(start, add(scale(outward, L * 0.6), [0, L * 0.7 * lift, 0]));
      const end = add(start, add(scale(outward, L * (0.8 + 0.2 * kit.rand())), [0, L * (0.35 + 0.35 * lift), 0]));
      kit.grid(taperedTube((s) => cubic(start, c1, c2, end, s), (s) => size * (0.026 * (1 - 0.72 * s ** 0.8) + 0.004 * smoothstep(0.88, 1, s)), 0.3, 1), PART.coral, 6, 12, at(palette + CORAL.tentacle), k);
    }
  }
}

/** A kelp plant: its stipe rising from the holdfast, blades on alternate sides each with a gas bladder at its base. */
function kelpPlant(kit: SceneKit, root: Vec3, height: number, lean: [number, number], spread: number, give: number) {
  const { rand } = kit;
  const wobble = rand() * Math.PI * 2;
  const stipe = (s: number): Vec3 => [root[0] + lean[0] * height * s * s + 0.04 * height * s * Math.sin(s * 5 + wobble), root[1] + height * s, root[2] + lean[1] * height * s * s];
  const k = kit.plant(stipe, { spread, give });
  kit.grid(taperedTube(stipe, (s) => 0.02 * (1 - 0.5 * s)), PART.kelp, 6, 48, at(KELP.stipe), k);
  // Blades on alternate sides, all streaming the same way in the current and floating up.
  const current: Vec3 = normalize([0.8, 0, 0.25]);
  const blades = Math.round(height * 1.9);
  for (let i = 0; i < blades; i++) {
    const s = 0.08 + (0.9 * (i + rand() * 0.5)) / blades;
    const p = stipe(s);
    const t = normalize(sub(stipe(Math.min(s + 0.01, 1)), stipe(s - 0.01)));
    const sideAngle = (i % 2 === 0 ? 0.4 : Math.PI - 0.4) + (rand() - 0.5) * 0.9;
    const sideDir: Vec3 = [Math.cos(sideAngle), 0, Math.sin(sideAngle) * 0.6];
    // Long ribbons, mostly along the stipe: together they stream as one mass, not a ladder.
    const dir = normalize(add(add(scale(sideDir, 0.22), scale(current, 0.3)), scale(t, 1)));
    const length = lerp(2.4, 1.3, s) * (0.8 + 0.4 * rand());
    kit.grid(shaded(kelpBlade(add(p, scale(dir, 0.04)), dir, t, length, 0.065 + rand() * 0.03, rand), s, 0.12), PART.kelp, 7, 52, at(KELP.blade), k);
    kit.grid(shaded(seedHead(p, dir, 0.075, 0.026), s, 0), PART.kelp, 8, 6, at(KELP.bladder), k);
  }
}

/** A woody branch along a bowed curve, forking into twigs with buds at the nodes; berries on some tips. Bark is a stem in the dry colour. */
function woodBranch(kit: SceneKit, from: Vec3, to: Vec3, radius: number, depth: number, owner: number, berryChance: number) {
  const { rand } = kit;
  const d = sub(to, from);
  const len = Math.hypot(d[0], d[1], d[2]);
  const jitter = (k: number): Vec3 => [(rand() - 0.5) * k * len, (rand() - 0.5) * k * len, (rand() - 0.5) * k * len * 0.4];
  const c1 = add(add(from, scale(d, 0.33)), jitter(0.16));
  const c2 = add(add(from, scale(d, 0.66)), jitter(0.16));
  const curve = (s: number) => cubic(from, c1, c2, to, s);
  kit.grid(taperedTube(curve, (s) => radius * lerp(1, 0.62, s)), PART.stem, depth > 2 ? 10 : 6, depth > 2 ? 20 : 8, at(COLOR.dry), owner);
  const dir = normalize(d);
  if (depth === 0) {
    // A terminal bud, then (on some twigs) a cluster of berries on short stalks.
    kit.grid(seedHead(to, dir, 0.05, radius * 1.3), PART.stem, 6, 5, at(COLOR.dry), owner);
    if (rand() < berryChance) {
      const berries = 3 + Math.floor(rand() * 5);
      for (let i = 0; i < berries; i++) {
        const r = 0.038 + rand() * 0.018;
        const stalk: Vec3 = [(rand() - 0.5) * 0.12, -0.02 - rand() * 0.09, (rand() - 0.3) * 0.08];
        const c = add(to, stalk);
        kit.grid(taperedTube(line(to, c), () => 0.004), PART.stem, 3, 3, at(COLOR.dry), owner);
        kit.grid(sphereAt(add(c, scale(normalize(stalk), r * 0.8)), r), PART.berry, 12, 10, at(0), owner);
      }
    }
    return;
  }
  const kids = 2 + (rand() < 0.5 ? 1 : 0);
  for (let i = 0; i < kids; i++) {
    const s = 0.35 + 0.6 * ((i + rand() * 0.7) / kids);
    const start = curve(s);
    const sign = i % 2 === 0 ? 1 : -1;
    const angle = sign * (0.35 + rand() * 0.45);
    // Turned about the view axis, mostly: branches spread in the plane of the pane.
    const turned: Vec3 = [dir[0] * Math.cos(angle) - dir[1] * Math.sin(angle), dir[0] * Math.sin(angle) + dir[1] * Math.cos(angle) + 0.15, dir[2] + (rand() - 0.5) * 0.5];
    const childLen = len * (0.42 + 0.22 * rand());
    // A bud sits in the crook of each fork.
    kit.grid(seedHead(start, normalize(add(turned, dir)), 0.04, radius * 0.5), PART.stem, 5, 4, at(COLOR.dry), owner);
    woodBranch(kit, start, add(start, scale(normalize(turned), childLen)), radius * lerp(1, 0.62, s) * 0.68, depth - 1, owner, berryChance);
  }
  // Carry on past the last fork, so the branch ends in a twig rather than a stump.
  const tip = add(to, scale(normalize(add(dir, [0, 0.1, 0])), len * 0.35));
  woodBranch(kit, to, tip, radius * 0.6, depth - 1, owner, berryChance);
}

/**
 * A snowdrop: a stalk arching over, a green ovary, three spoon-shaped outer tepals cupped
 * into a bell and three short inner ones with their green mark, and two strap leaves.
 */
function snowdrop(kit: SceneKit, root: Vec3, height: number, lean: number, spread: number) {
  const { rand } = kit;
  const head: Vec3 = add(root, [lean * 0.22, height, 0.06]);
  const arch: Vec3 = add(head, [lean * 0.12, 0.12, 0.02]);
  const curve = (s: number) => cubic(root, add(root, [0, height * 0.7, 0]), arch, head, s);
  const k = kit.plant(curve, { spread });
  kit.grid(taperedTube(curve, (s) => 0.012 * lerp(1, 0.6, s)), PART.stem, 6, 22, ROOTED, k);
  const facing = normalize([lean * 0.35, -1, 0.4]);
  const size = 0.36 * (0.9 + 0.2 * rand());
  const place = at(COLOR.snowdropOuter, { at: head, axes: orient(facing, rand() * 60), size });
  kit.grid(sphereAt([0, 0, -0.06], 0.055), PART.bud, 10, 8, { ...place, color: COLOR.lily }, k);
  const outer: FlatSpec = { width: 0.46, rise: [66, 76, 70], cup: 0.85, ruffle: 0.003, notch: 0, baseR: 0.035, pointiness: 0.15 };
  const inner: FlatSpec = { width: 0.5, rise: [82, 88, 84], cup: 0.9, ruffle: 0, notch: 0.12, baseR: 0.025, pointiness: 0.05 };
  for (let i = 0; i < 3; i++) kit.grid(flatPetal(i * 120, outer, rand), PART.petal, 10, 14, place, k);
  for (let i = 0; i < 3; i++) kit.grid(flatPetal(i * 120 + 60, inner, rand), PART.petal, 8, 10, { ...place, color: COLOR.snowdropInner, size: size * 0.55 }, k);
  for (const turn of [70 + rand() * 20, 100 + rand() * 20]) {
    kit.grid(leaf(curve, { at: 0.03, turn, length: height * 0.8, width: 0.045, rise: 2.4, arch: 0.25, twist: 0.4 }, rand), PART.leaf, 6, 18, ROOTED, k);
  }
}

/** A seed stalk: a thin culm with alternate spikelets up its last third, like wild oats. */
function seedStalk(kit: SceneKit, root: Vec3, height: number, lean: number, spread: number) {
  const { rand } = kit;
  const tip: Vec3 = add(root, [lean, height, (rand() - 0.5) * 0.2]);
  const mid: Vec3 = add(root, [lean * 0.15, height * 0.6, 0]);
  const curve = (s: number) => cubic(root, mid, mid, tip, s);
  const k = kit.plant(curve, { spread });
  kit.grid(taperedTube(curve, (s) => 0.0085 * (1 - 0.4 * s)), PART.stem, 4, 16, at(COLOR.dry), k);
  const spikelets = 9 + Math.floor(rand() * 5);
  for (let i = 0; i < spikelets; i++) {
    const s = 0.68 + (0.32 * i) / spikelets;
    const p = curve(s);
    const t = normalize(sub(curve(Math.min(s + 0.01, 1)), curve(s - 0.01)));
    const sideways: Vec3 = i % 2 === 0 ? [1, 0, 0.2] : [-1, 0, 0.2];
    const dir = normalize(add(t, scale(sideways, 0.55)));
    kit.grid(seedHead(p, dir, 0.075 + 0.03 * rand(), 0.017), PART.disc, 6, 6, at(COLOR.dry), k);
  }
}

// ---------------------------------------------------------------------------
// Underwater
// ---------------------------------------------------------------------------

function reef(kit: SceneKit) {
  const { rand } = kit;
  // Tall kelp, up through the frame like the garden's tall lilies; the left one shorter, so
  // the top left stays open. The front kelp leans onto the glass: its blades lie on the pane.
  kelpPlant(kit, [-1.3, frameBottom(-0.9) - 0.2, -0.9], 5.2, [0.05, 0.02], -1.3, 2.4);
  kelpPlant(kit, [-0.25, frameBottom(-1.25) - 0.2, -1.25], 6.6, [0.04, 0.05], -0.25, 2.6);
  kelpPlant(kit, [0.75, frameBottom(-0.6) - 0.2, -0.6], 6.9, [-0.04, 0.08], 0.75, 2.2);
  kelpPlant(kit, [1.45, frameBottom(-1.1) - 0.2, -1.1], 6.2, [-0.06, 0.03], 1.45, 2.5);
  kelpPlant(kit, [-0.85, frameBottom(0.45) - 0.2, 0.45], 6.4, [0.06, 0.09], -0.85, 2.0);
  kelpPlant(kit, [1.15, frameBottom(0.35) - 0.2, 0.35], 5.6, [-0.05, 0.1], 1.15, 2.1);
  // A forest far behind, planted across the width; it dissolves into the water.
  for (let i = 0; i < 18; i++) {
    const x = (-1.7 + (i / 17) * 3.4) * WIDE * 0.75 + (rand() - 0.5) * 0.8;
    const z = -1.7 + rand() * 0.4;
    kelpPlant(kit, [x, frameBottom(z) - 0.2, z], 6 + rand() * 1.8, [(rand() - 0.5) * 0.1, 0.02], 0, 2.4);
  }

  // Rocks low in the frame; the anemones and coral grow on them.
  const rocks: Array<[number, number, number, number]> = [
    [-1.05, 0.15, 0.75, 0.55],
    [0.55, 0.45, 0.65, 0.5],
    [1.55, -0.35, 0.8, 0.6],
    [-0.3, -0.6, 0.9, 0.6],
  ];
  const tops: Array<[Vec3, number]> = [];
  for (const [x, z, rx, ry] of rocks) {
    const centre: Vec3 = [x, frameBottom(z) + ry * 0.5, z];
    const k = kit.plant(line(centre, add(centre, [0, ry, 0])), { spread: x, give: 0 });
    kit.grid(rock(centre, [rx, ry, rx * 0.55], Math.floor(rand() * 1e6)), PART.stone, 26, 18, at(0), k);
    tops.push([[x + (rand() - 0.5) * rx * 0.3, centre[1] + ry * 0.88, z + rx * 0.2], x]);
  }
  // The hero anemone sits right at the glass, its tentacles pressing the pane.
  anemone(kit, add(tops[1]![0], [0, 0, 0.25]), 1.5, 0, tops[1]![1]);
  anemone(kit, tops[0]![0], 1.2, 1, tops[0]![1]);
  anemone(kit, [-1.45, frameBottom(0.72) + 0.15, 0.72], 0.9, 0, -1.45);
  for (const [top, x] of [tops[2]!, tops[3]!]) {
    const k = kit.plant(line(top, add(top, [0, 0.9, 0])), { spread: x, give: 0 });
    coralTree(kit, top, normalize([(rand() - 0.5) * 0.3, 1, 0.1]), 0.36, 0.05, 3, 3, 2, k);
  }
  // Sea fans mid-way back, spread flat across the current.
  for (const [x, z, size] of [
    [0.25, -0.75, 1.35],
    [-1.55, -1.0, 1.1],
  ] as const) {
    const base: Vec3 = [x, frameBottom(z) + 0.35, z];
    const k = kit.plant(line(base, add(base, [0, size * 2, 0])), { spread: x, give: 0.25 });
    coralTree(kit, base, [0, 1, 0], size * 0.5, 0.032, 5, 5, 3, k, true);
  }

  // The sea grass bed: rows like the garden's grass, planted WIDE times as wide.
  const rows: Array<[number, number, number, [number, number]]> = [
    [-0.7, 0.2, 9, [0.9, 1.7]],
    [0.0, 0.2, 10, [0.8, 1.6]],
    [0.5, 0.15, 8, [0.7, 1.4]],
  ];
  for (const [zC, zSpread, clumpsIn, [lo, hi]] of rows) {
    const clumps = Math.round(clumpsIn * WIDE);
    for (let c = 0; c < clumps; c++) {
      const cx = (-1.72 + (c / Math.max(clumps - 1, 1)) * 3.44) * WIDE + (rand() - 0.5) * 0.34;
      const cz = zC + (rand() - 0.5) * zSpread;
      const blades = 3 + Math.floor(rand() * 4);
      for (let b = 0; b < blades; b++) {
        const z = cz + (rand() + rand() - 1) * 0.08;
        const root: Vec3 = [cx + (rand() + rand() - 1) * 0.12, frameBottom(z) - 0.06, z];
        const len = lo + (hi - lo) * rand() ** 1.2;
        const k = kit.plant(line(root, add(root, [0, len, 0])), { spread: 0, give: 0.9 + rand() * 0.6 });
        kit.grid(grassBlade(root, rand() * Math.PI * 2, len, 0.022 + rand() * 0.016, 0.12 + rand() * 0.3, (rand() - 0.5) * 1.2, (rand() - 0.5) * 0.2), PART.kelp, 4, 18, at(KELP.grass), k);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Terrarium
// ---------------------------------------------------------------------------

function terrarium(kit: SceneKit) {
  const { rand } = kit;
  const floor = (z: number) => frameBottom(z) + 0.85;
  // Tall ferns up top, like the garden's tall lilies: two clumps far back, arching high.
  const fernClump = (x: number, z: number, fronds: number, length: number, rise: number, toward = 0.25) => {
    const base: Vec3 = [x, floor(z) - 0.05, z];
    for (let i = 0; i < fronds; i++) {
      const heading = (i / fronds) * Math.PI * 2 + rand() * 0.5;
      const dir: Vec3 = [Math.cos(heading), 0, Math.sin(heading) * 0.8 + toward];
      const len = length * (0.75 + 0.35 * rand());
      const k = kit.plant(line(base, add(base, add(scale(normalize(dir), len * 0.6), [0, len * 0.55, 0]))), { spread: x });
      frond(kit, base, dir, UP, len, rise * (0.85 + 0.3 * rand()), k, 24);
    }
    for (let i = 0; i < 2; i++) fiddlehead(kit, add(base, [(rand() - 0.5) * 0.15, 0, (rand() - 0.2) * 0.12]), 0.35 + rand() * 0.25, rand() * Math.PI * 2, kit.plant(line(base, add(base, [0, 0.5, 0])), { spread: x }));
  };
  fernClump(0.95, -0.35, 9, 4.4, 2.7);
  fernClump(-0.2, -0.75, 8, 4.8, 2.9);
  // A Chinese money plant through the middle: round leaves held out on long petioles.
  {
    const x = -0.85;
    const z = 0.15;
    const base: Vec3 = [x, floor(z) - 0.05, z];
    const stemTop: Vec3 = add(base, [0.05, 1.9, 0.05]);
    const stem = line(base, stemTop);
    const k = kit.plant(stem, { spread: x });
    kit.grid(taperedTube(stem, (s) => 0.025 * (1 - 0.4 * s)), PART.stem, 7, 16, ROOTED, k);
    for (let i = 0; i < 11; i++) {
      const s = 0.25 + 0.75 * (i / 10);
      const node = stem(s);
      const a = i * 2.4;
      const out: Vec3 = normalize([Math.cos(a), 0.55 + 0.4 * rand(), Math.sin(a) * 0.7 + 0.2]);
      const petiole = 0.55 + 0.4 * rand() * (1 - s * 0.5);
      const leafAt = add(node, scale(out, petiole));
      const bend = add(add(node, scale(out, petiole * 0.6)), [0, 0.08, 0]);
      kit.grid(taperedTube((t) => cubic(node, bend, bend, leafAt, t), () => 0.009), PART.stem, 4, 10, ROOTED, k);
      const face = normalize(add(out, [0, 1.3, 0.5]));
      kit.grid(roundLeaf(0.24 + 0.1 * rand(), 0.25, Math.floor(rand() * 1e6)), PART.leaf, 28, 10, at(COLOR.round, { at: leafAt, axes: orient(face, rand() * 360) }), k);
    }
  }
  // The hero fern at the glass: its fronds arch toward the viewer and lie on the pane.
  fernClump(1.2, 0.4, 6, 2.6, 1.6, 0.9);
  // Succulents low and forward, one leaning onto the glass.
  for (const [x, z, size, color] of [
    [-0.25, 0.62, 0.75, COLOR.daisy],
    [1.55, 0.1, 0.6, COLOR.wild],
  ] as const) {
    const base: Vec3 = [x, floor(z) + 0.02, z];
    const k = kit.plant(line(base, add(base, [0, size, 0])), { spread: x, give: 0.12 });
    rosette(kit, base, normalize([0, 1, 0.45]), size, color, k);
  }
  // Mushrooms: a cluster just behind the glass, a pair further back.
  for (const [x, z, h, r] of [
    [0.45, 0.7, 1.2, 0.4],
    [0.78, 0.76, 0.8, 0.28],
    [0.2, 0.8, 0.55, 0.2],
    [-1.45, -0.1, 0.95, 0.32],
    [-1.2, -0.05, 0.6, 0.22],
  ] as const) {
    const base: Vec3 = [x, floor(z) - 0.05, z];
    const k = kit.plant(line(base, add(base, [0, h, 0])), { spread: x, give: 0.08 });
    mushroom(kit, base, h, r, [(rand() - 0.5) * 0.3, (rand() - 0.2) * 0.2], k);
  }
  // The floor: moss cushions planted WIDE across, back to front, and pebbles in front.
  const cushions = Math.round(5 * WIDE);
  for (let i = 0; i < cushions; i++) {
    const z = -0.9 + rand() * 1.5;
    const x = (-1.72 + (i / (cushions - 1)) * 3.44) * WIDE + (rand() - 0.5) * 0.4;
    const ry = 0.3 + rand() * 0.25;
    mossCushion(kit, [x, floor(z) - ry * 0.6, z], [0.65 + rand() * 0.45, ry, 0.4 + rand() * 0.25], 70, 6);
  }
  for (let i = 0; i < Math.round(8 * WIDE); i++) {
    const z = 0.5 + rand() * 0.3;
    const r = 0.06 + rand() * 0.11;
    const centre: Vec3 = [(-1.72 + rand() * 3.44) * WIDE, floor(z) - 0.2 + r * 0.4, z];
    const k = kit.plant(line(centre, add(centre, [0, r, 0])), { spread: 0, give: 0 });
    kit.grid(rock(centre, [r * 1.3, r * 0.7, r], Math.floor(rand() * 1e6)), PART.stone, 14, 10, at(0), k);
  }
}

// ---------------------------------------------------------------------------
// Winter
// ---------------------------------------------------------------------------

function winter(kit: SceneKit) {
  const { rand } = kit;
  // The hero: a berried twig reaching in from the right, pressed against the glass.
  {
    const from: Vec3 = [2.6, 2.6, 0.74];
    const k = kit.plant(line(from, [-0.2, 1.4, 0.86]), { spread: 1.2, give: 0.05 });
    woodBranch(kit, from, [-0.2, 1.4, 0.86], 0.07, 4, k, 0.8);
  }
  // Bare limbs further back crossing the upper frame, the left kept open.
  for (const [from, to, radius, x] of [
    [[2.6, 3.5, -0.2], [-0.5, 2.6, 0.0], 0.09, 1.0],
    [[2.4, 0.6, -0.7], [0.4, 2.6, -0.6], 0.1, 1.3],
    [[-2.6, 0.0, -0.9], [-1.0, 1.2, -0.8], 0.08, -1.6],
  ] as const) {
    const k = kit.plant(line(from as Vec3, to as Vec3), { spread: x, give: 0.05 });
    woodBranch(kit, from as Vec3, to as Vec3, radius, 4, k, 0.35);
  }
  // Seed stalks rising through the middle, like the garden's medium flowers.
  for (let i = 0; i < 9; i++) {
    const x = -1.4 + (i / 8) * 2.8 + (rand() - 0.5) * 0.3;
    const z = -0.3 + rand() * 0.8;
    seedStalk(kit, [x, frameBottom(z) - 0.05, z], 2.4 + rand() * 1.6, (rand() - 0.5) * 0.6, x);
  }
  // Snowdrops low and forward, the front ones nodding against the glass.
  for (const [cx, cz, count] of [
    [-0.85, 0.72, 5],
    [0.75, 0.6, 4],
    [-0.05, -0.2, 3],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const z = cz + (rand() - 0.5) * 0.12;
      const x = cx + (i - count / 2) * 0.17 + (rand() - 0.5) * 0.08;
      snowdrop(kit, [x, frameBottom(z) + 0.05, z], 1.0 + rand() * 0.45, i % 2 === 0 ? 1 : -1, x);
    }
  }
  // Snow banks along the bottom, WIDE across.
  for (let i = 0; i < Math.round(2.2 * WIDE); i++) {
    const z = 0.15 + rand() * 0.5;
    const ry = 0.25 + rand() * 0.2;
    const centre: Vec3 = [(-1.72 + (i / (2.2 * WIDE - 1)) * 3.44) * WIDE + (rand() - 0.5) * 0.4, frameBottom(z) + ry * 0.1, z];
    const k = kit.plant(line(centre, add(centre, [0, ry, 0])), { spread: 0, give: 0 });
    kit.grid(rock(centre, [1.0 + rand() * 0.5, ry, 0.45], Math.floor(rand() * 1e6), 0.35), PART.stone, 24, 10, at(2), k);
  }
  // Dried grass standing through the snow: the garden's grass rows, in the dry colour.
  const rows: Array<[number, number, number, number, [number, number]]> = [
    [-0.55, 0.18, 8, 5, [0.9, 1.8]],
    [0.02, 0.16, 10, 5, [0.8, 1.7]],
    [0.4, 0.12, 7, 4, [0.8, 1.6]],
  ];
  for (const [zC, zSpread, clumpsIn, perClump, [lo, hi]] of rows) {
    const clumps = Math.round(clumpsIn * WIDE);
    for (let c = 0; c < clumps; c++) {
      const cx = (-1.72 + (c / Math.max(clumps - 1, 1)) * 3.44) * WIDE + (rand() - 0.5) * 0.34;
      const cz = zC + (rand() - 0.5) * zSpread;
      const blades = perClump + Math.floor(rand() * 3) - 1;
      for (let b = 0; b < blades; b++) {
        const z = cz + (rand() + rand() - 1) * 0.08;
        const root: Vec3 = [cx + (rand() + rand() - 1) * 0.1, frameBottom(z) - 0.06, z];
        const len = lo + (hi - lo) * rand() ** 1.2;
        const k = kit.plant(line(root, add(root, [0, len, 0])), { spread: 0 });
        kit.grid(grassBlade(root, rand() * Math.PI * 2, len, 0.012 + rand() * 0.014, 0.25 + rand() * 0.55, (rand() - 0.5) * 1.2, (rand() - 0.5) * 0.24), PART.grass, 4, 20, at(COLOR.dry), k);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Pressed flowers
// ---------------------------------------------------------------------------

/** Depth of the paper's surface and the room between specimens, each pressed into its own thin layer. */
const PAPER_Z = 0.887;
const LAYER_STEP = 0.0021;
/** How much depth a specimen keeps once pressed, and how much its shading keeps of its relief. */
const PRESS_DEPTH = 0.05;
const PRESS_RELIEF = 0.15;

function pressed(kit: SceneKit) {
  const { rand, kinds } = kit;
  let layer = 0;
  // Each specimen is built facing the viewer, then pressed: its depth squashed into a layer
  // of its own just behind the glass, its normals turned toward the viewer.
  const press = (start: number) => {
    const v = kit.vertices;
    let sum = 0;
    let count = 0;
    for (let i = start; i < v.length; i += F) {
      sum += v[i + 2]!;
      count++;
    }
    const mid = count ? sum / count : 0;
    const z0 = PAPER_Z + layer++ * LAYER_STEP;
    for (let i = start; i < v.length; i += F) {
      v[i + 2] = z0 + (v[i + 2]! - mid) * PRESS_DEPTH;
      const nx = v[i + 3]! * PRESS_RELIEF;
      const ny = v[i + 4]! * PRESS_RELIEF;
      const nz = v[i + 5]!;
      const k = 1 / (Math.hypot(nx, ny, nz) || 1);
      v[i + 3] = nx * k;
      v[i + 4] = ny * k;
      v[i + 5] = nz * k;
    }
  };
  const specimen = (x: number, build: () => void) => {
    const start = kit.vertices.length;
    build();
    press(start);
    void x;
  };
  const toward: Vec3 = [0, 0, 1];

  /** A stem from its cut end up to the head, bowed to one side. */
  const stemTo = (head: Vec3, length: number, angle: number, bow: number) => {
    const a = ((angle - 90) * Math.PI) / 180;
    const end: Vec3 = add(head, [Math.cos(a) * length, Math.sin(a) * length, 0]);
    const side: Vec3 = [-Math.sin(a) * bow, Math.cos(a) * bow, 0];
    const c1 = add(add(end, scale(sub(head, end), 0.35)), side);
    const c2 = add(add(end, scale(sub(head, end), 0.7)), scale(side, 0.6));
    return (s: number) => cubic(end, c1, c2, head, s);
  };
  const leaves = (curve: (s: number) => Vec3, owner: number, count: number, size: number) => {
    for (let i = 0; i < count; i++) {
      const turn = i % 2 === 0 ? 20 + rand() * 30 : 130 + rand() * 30;
      kit.grid(leaf(curve, { at: 0.2 + (0.5 * i) / Math.max(count, 1), turn, length: size * (0.8 + 0.3 * rand()), width: 0.09 * size + 0.03, rise: 0.5, arch: 0.15, twist: 0.2 }, rand), PART.leaf, 8, 20, ROOTED, owner);
    }
  };
  const flower = (kind: FlatKind, color: number, head: Vec3, size: number, stem: number, angle: number, leafCount: number) =>
    specimen(head[0], () => {
      const curve = stemTo(head, stem, angle, 0.15 * stem * (rand() - 0.5));
      const k = kit.plant(curve, { spread: head[0], give: 0 });
      kit.grid(taperedTube(curve, (s) => 0.018 * lerp(1, 0.7, s)), PART.stem, 5, 20, ROOTED, k);
      leaves(curve, k, leafCount, 0.55);
      kit.flatFlower(kind, at(color, { at: head, axes: orient(toward, rand() * 360), size }), k);
    });
  const lilySpecimen = (head: Vec3, color: number, size: number, stem: number, angle: number) =>
    specimen(head[0], () => {
      const curve = stemTo(head, stem, angle, 0.1);
      const k = kit.plant(curve, { spread: head[0], give: 0 });
      kit.grid(taperedTube(curve, (s) => 0.02 * lerp(1, 0.75, s)), PART.stem, 5, 20, ROOTED, k);
      leaves(curve, k, 3, 0.7);
      kit.lily(LILY_STYLES.star, at(color, { at: head, axes: orient(normalize([0.1, 0.2, 1]), rand() * 360), size }), k);
    });
  const sprig = (kind: FlatKind, color: number, head: Vec3, size: number, stem: number, angle: number, forks: number) =>
    specimen(head[0], () => {
      const curve = stemTo(head, stem, angle, 0.1);
      const k = kit.plant(curve, { spread: head[0], give: 0 });
      kit.grid(taperedTube(curve, () => 0.009), PART.stem, 4, 14, ROOTED, k);
      const grow = (from: Vec3, a: number, len: number, depth: number) => {
        const rad = (a * Math.PI) / 180;
        const to: Vec3 = add(from, [Math.cos(rad) * len, Math.sin(rad) * len, 0]);
        kit.grid(taperedTube(line(from, to), () => 0.006), PART.stem, 3, 3, ROOTED, k);
        if (depth === 0) {
          kit.flatFlower(kind, at(color, { at: to, axes: orient(toward, rand() * 360), size: size * (0.8 + 0.4 * rand()) }), k);
          return;
        }
        for (let i = 0; i < 2; i++) grow(to, a + (i === 0 ? 1 : -1) * (20 + rand() * 25), len * 0.72, depth - 1);
      };
      grow(head, angle + 90, 0.32, forks);
    });
  const fern = (base: Vec3, angle: number, length: number) =>
    specimen(base[0], () => {
      const a = (angle * Math.PI) / 180;
      const dir: Vec3 = [Math.cos(a), Math.sin(a), 0];
      const k = kit.plant(line(base, add(base, scale(dir, length))), { spread: base[0], give: 0 });
      frond(kit, base, dir, toward, length, 0.3, k, 18);
    });
  const petal = (centre: Vec3, kind: FlatKind, color: number, size: number) =>
    specimen(centre[0], () => {
      const k = kit.plant(line(centre, add(centre, [0, 0.1, 0])), { spread: centre[0], give: 0 });
      kit.grid(flatPetal(rand() * 360, kind.petal, rand), PART.petal, 10, 14, at(color, { at: centre, axes: orient(toward, 0), size }), k);
    });
  const looseLeaf = (centre: Vec3, angle: number, size: number) =>
    specimen(centre[0], () => {
      const curve = line(centre, add(centre, [0, 0.05, 0]));
      const k = kit.plant(curve, { spread: centre[0], give: 0 });
      kit.grid(leaf(curve, { at: 0, turn: angle, length: size, width: 0.13, rise: 0, forward: 0, arch: 0.05, twist: 0 }, rand), PART.leaf, 10, 24, at(rand() < 0.5 ? COLOR.dry : 0), k);
    });
  const grassStem = (base: Vec3, height: number, lean: number) =>
    specimen(base[0], () => {
      const tip: Vec3 = add(base, [lean, height, 0]);
      const mid: Vec3 = add(base, [lean * 0.2, height * 0.6, 0]);
      const curve = (s: number) => cubic(base, mid, mid, tip, s);
      const k = kit.plant(curve, { spread: base[0], give: 0 });
      kit.grid(taperedTube(curve, () => 0.008), PART.stem, 4, 14, at(COLOR.dry), k);
      kit.grid(seedHead(tip, normalize(sub(tip, curve(0.95))), 0.3, 0.05), PART.disc, 10, 8, at(COLOR.dry), k);
    });

  // Laid out loosely in rows, the way specimens are mounted: the paper shows between them.
  fern([-2.3, 1.2, 0], 70, 1.7);
  flower(kinds.cosmos, COLOR.cosmos, [-1.15, 2.35, 0], 0.62, 1.5, -8, 2);
  sprig(kinds.wild, COLOR.wild, [0.2, 1.65, 0], 0.22, 1.2, 10, 2);
  flower(kinds.daisy, COLOR.daisy, [1.45, 2.4, 0], 0.5, 1.4, 6, 2);
  looseLeaf([2.35, 1.0, 0], 80, 1.0);

  lilySpecimen([-1.0, 0.05, 0], COLOR.pinkLily, 0.7, 1.4, -12);
  sprig(kinds.breath, COLOR.breath, [0.45, -0.1, 0], 0.13, 1.1, 4, 3);
  flower(kinds.cosmos, COLOR.cosmos, [1.75, -0.05, 0], 0.55, 1.3, 14, 2);
  petal([-2.25, -0.2, 0], kinds.cosmos, COLOR.cosmos, 0.5);
  petal([-2.0, -0.75, 0], kinds.cosmos, COLOR.cosmos, 0.45);

  flower(kinds.daisy, COLOR.daisy, [-1.85, -1.75, 0], 0.45, 1.1, -6, 1);
  fern([-0.65, -3.0, 0], 95, 1.6);
  flower(kinds.wild, COLOR.wild, [0.7, -1.65, 0], 0.4, 1.1, 8, 2);
  grassStem([1.45, -3.1, 0], 1.5, 0.35);
  grassStem([1.7, -3.1, 0], 1.25, 0.1);
  looseLeaf([2.3, -1.9, 0], 100, 0.8);
  petal([0.1, -2.6, 0], kinds.cosmos, COLOR.cosmos, 0.4);
  petal([-1.25, -2.75, 0], kinds.wild, COLOR.wild, 0.45);
}
