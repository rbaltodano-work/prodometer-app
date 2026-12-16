import { gradientNoise, lerp, random, smoothstep } from './noise';
import { buildScene } from './sceneMeshes';

// A naturally growing botanical garden, built once as one mesh: y up, +z toward the viewer.
// Every flower is a parametric surface (or a tube along a curve) generated here in code — no
// textures, no image assets. Species are configurations of a few reusable generators: lily
// tepals, flat petals, discs, stamens, buds, leaves, grass blades and branching sprays.

export const PART = {
  petal: 0,
  filament: 1,
  anther: 2,
  pistil: 3,
  stigma: 4,
  stem: 5,
  bud: 6,
  leaf: 7,
  /** A daisy / cosmos centre: a shallow dome of tiny florets, granular in the shader. */
  disc: 8,
  /** The green sepals folded back under a flat flower. */
  calyx: 9,
  grass: 10,
  /** A kelp blade, sea grass, a tentacle: bends along its own length like grass, by its give. */
  kelp: 11,
  /** A berry: glossy, in the accent colour. */
  berry: 12,
  /** A mushroom: its cap (colour 0) or its gills and stalk (colour 1). */
  cap: 13,
  /** A rock or pebble (colour 0), a moss cushion (1), a snow bank (2). */
  stone: 14,
  /** Coral and anemones: their colour deepening or paling toward the tips; bends like kelp. */
  coral: 15,
  /** A succulent's thick leaf, with a waxy bloom and blushing tip. */
  succulent: 16,
} as const;

/**
 * Floats per vertex: position (3), normal (3), part, shade, across, occlusion, stem, give, colour.
 * The wind model and renderer read this layout.
 * give: how far the vertex sways with its stem: 0 at the root, about 1 at its flower.
 * stem: the stem's wind anchor — a coordinate of where its flower sits in the garden
 * (head x and z), NOT its creation index. Wind phase must come from position: derived
 * from the index, two neighbouring flowers could be half a cycle apart and sweep
 * through each other; from position, neighbours share nearly the same motion and the
 * gust travels across the garden like real wind.
 * spread (WEB PORT): the x of the plant this vertex belongs to, where its head sits; 0 for
 * grass. On a screen wider than a phone the shader moves each plant sideways by
 * spread × (factor − 1), so the flowers space out across the width without any of them
 * being stretched (see spreadFactor in shader.ts).
 */
export const VERTEX_FLOATS = 14;

/** Which species colour a part uses; the shader picks the colour from config. */
export const COLOR = {
  lily: 0,
  cosmos: 1,
  daisy: 2,
  wild: 3,
  breath: 4,
  pinkLily: 5,
  /** On stems, leaves and grass: dried, in the dry colour (stems: bark). */
  dry: 6,
  /** A snowdrop's outer tepals: white, faintly green-veined. In the daisy colour. */
  snowdropOuter: 7,
  /** A snowdrop's inner tepals: white with a green mark at the tip. */
  snowdropInner: 8,
  /** On a leaf: round and peltate, its veins radiating from the centre. */
  round: 9,
} as const;

export type Vec3 = [number, number, number];
/**
 * shade: 0 at a part's base, 1 at its tip (on a disc: 0 at its centre, 1 at its rim).
 * across: -1–1 edge to edge on a petal or leaf (on a disc: the angle around it, wrapped).
 * occlusion: 0 = fully shadowed, 1 = open.
 */
export type Sample = { p: Vec3; shade: number; across?: number; occlusion?: number };
export type Surface = (u: number, v: number) => Sample;

export type GardenMesh = { vertices: Float32Array; indices: Uint32Array };

/** Changes every random choice: petal shapes, waves, stamen angles, leaf placement. */
const SEED = 23;
/** Where every stem is gathered, below the view. Wind bends the garden about this point. */
export const GARDEN_ROOT: Vec3 = [0.3, -3.9, -0.6];
export const ROOT_Y = -3.9;
// The whole composition is shrunk by this much around its own root point before it is
// handed to the renderer: the garden was authored full-bleed (flowers cropped by every
// edge of the frame), and at 0.8 it sits inside the frame with the glass visible around
// it. Scaling around the root keeps the stems planted — the ground line does not move —
// and z is untouched, so what presses the glass still presses it exactly as before.
const SCENE_SCALE = 0.8;
// The visible bottom edge of the frame at a given depth, from the shader's projection:
// NDC y = (y - CENTRE_Y) * focal * aspect / (CAMERA_Z - z), with focal = CAMERA_Z /
// VIEW_HALF = 3.43 and aspect = width / height of the phone frame (~0.46). Solving
// NDC y = -1 gives the ground line. Grass and foreground foliage are planted on it, so
// they grow out of the bottom edge of the screen. (An earlier version of this helper
// dropped the aspect factor, put the "edge" mid-screen, and the grass hung in the sky.)
export const frameBottom = (z: number) => -0.15 - (6 - z) * (1.75 / 6) * (1 / 0.46);
const STEM_RADIUS = 0.019;
/** WEB PORT: how many phone-widths of grass are planted: x out to about ±6.6 once scaled,
 * as wide as the view gets on a 21:9 screen beside the sidebar (see framing in shader.ts). */
const GRASS_WIDTH = 4.8;

// ---------------------------------------------------------------------------
// Lily styles. A trumpet's six tepals run up a long narrow tube, flare at the mouth and curl
// back at the tip. A star lily opens wide and flat from a short throat, sweeping back hard.
// profile: the tepal midrib's tangent angle in degrees at v = 0, .15, .3, .45, .6, .75, .88, 1
// along its length, from the measured shape of a real Oriental lily: the basal half keeps
// rising out of the throat, the profile flattens near v = 0.6 and only the distal part rolls
// back, strongly — the tip tangent ends 90-110 degrees behind where it started. A single
// circular arc reads as a tulip; this table is what makes it a lily. Inner tepals are much
// wider than outer ones (about 55 mm against 32 mm on a 110 mm tepal). width: widest
// half-width. tube: half-width at the base. flare: where the width opens. curl: unused by
// the profile now, kept for the width/cross-section fades that still reference its span.
// cup: how far the tepals wrap around the axis near the base. reach / spread: its stamens.
// ---------------------------------------------------------------------------
export const LILY_STYLES = {
  trumpet: {
    inner: {
      length: 1,
      width: 0.255,
      profile: [84, 73, 58, 42, 24, 0, -32, -60],
      waves: 0.8,
      lift: 0.01,
    },
    outer: {
      length: 1.03,
      width: 0.215,
      profile: [83, 72, 56, 39, 19, -4, -36, -62],
      waves: 0.4,
      lift: 0,
    },
    tube: 0.05,
    flare: [0.32, 0.72],
    curl: 0.66,
    cup: 0.45,
    // Anthers sit just inside the trumpet's mouth, as on a real trumpet lily; at 0.78
    // they reached ~20% past the tepals and poked out of the flower.
    reach: 0.6,
    spread: 0.14,
  },
  star: {
    inner: {
      length: 1,
      width: 0.27,
      profile: [62, 48, 34, 20, 2, -28, -62, -95],
      waves: 1,
      lift: 0.012,
    },
    outer: {
      length: 1.04,
      width: 0.225,
      profile: [58, 43, 28, 12, -8, -40, -74, -105],
      waves: 0.5,
      lift: 0,
    },
    tube: 0.02,
    flare: [0.02, 0.5],
    curl: 0.42,
    cup: 0.14,
    reach: 0.4,
    spread: 0.42,
  },
} as const;
export type LilyStyle = (typeof LILY_STYLES)[keyof typeof LILY_STYLES];
type Whorl = LilyStyle['inner'] | LilyStyle['outer'];

/** Radius of the throat where the tepals start, in tepal lengths. */
const THROAT = 0.03;

// u runs base → tip along the tepal, v edge → edge across it. The tepal climbs out of the
// throat, flares open and curls back at the tip, as its style sets. A furrow runs down its
// middle and its edges wave. angle: degrees around the flower.
function tepal(angle: number, spec: Whorl, style: LilyStyle, rand: () => number): Surface {
  const jitter = (amount: number) => (rand() * 2 - 1) * amount;
  const length = spec.length * (1 + jitter(0.04));
  const width = spec.width * (1 + jitter(0.06));
  const center = ((angle + jitter(5)) * Math.PI) / 180;
  const twist = jitter(0.25);
  // Per-tepal deviation from the shared profile: a small overall tilt plus extra roll at
  // the tip, so the six tepals are siblings, not clones (the step every procedural-flower
  // paper identifies as the realism step).
  const tiltShift = jitter(3);
  const tipShift = jitter(7);
  const table = spec.profile;
  const angleAt = (t: number) => {
    const f = Math.min(Math.max(t, 0), 1) * (table.length - 1);
    const i = Math.min(Math.floor(f), table.length - 2);
    const k = f - i;
    const p0 = table[Math.max(i - 1, 0)]!;
    const p1 = table[i]!;
    const p2 = table[i + 1]!;
    const p3 = table[Math.min(i + 2, table.length - 1)]!;
    const cr =
      0.5 *
      (2 * p1 +
        (-p0 + p2) * k +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k +
        (-p0 + 3 * p1 - 3 * p2 + p3) * k * k * k);
    return ((cr + tiltShift + tipShift * smoothstep(0.6, 1, t)) * Math.PI) / 180;
  };
  const profile = arc(length, angleAt);
  const waves = gradientNoise(Math.floor(rand() * 1e6));
  const ripplePhase = rand() * Math.PI * 2;
  const radial: Vec3 = [Math.cos(center), Math.sin(center), 0];
  const side: Vec3 = [-Math.sin(center), Math.cos(center), 0];

  // Everything that depends only on how far along the tepal (u) a sample is. Each vertex
  // samples the surface four times for its normal, three of them at the same u, so this is
  // worked out once per u and reused (see byU). The arithmetic is unchanged.
  const row = byU((u) => {
    const at = profile(u);
    // Narrow at the base, widest just past where it opens, then narrowing to a point.
    const tip = Math.max(1 - smoothstep(0.78, 1, u), 0.05) ** 0.75;
    const half = lerp(style.tube, width, smoothstep(style.flare[0] * 0.9, style.flare[1], u)) * tip;
    const amp = 0.03 * spec.waves * smoothstep(0.25, 0.95, u) * (0.4 + 0.6 * u);
    const normal: Vec3 = add(scale(radial, -Math.sin(at.angle)), [0, 0, Math.cos(at.angle)]);
    const spine = add(scale(radial, THROAT + at.out), [0, 0, spec.lift + at.up]);
    const ripple = (sidePhase: number) =>
      amp * Math.sin((Math.PI * 2 * u) / 0.125 + sidePhase) +
      0.3 * amp * Math.sin((Math.PI * 2 * u) / 0.048 + sidePhase * 1.7);
    const front = ripplePhase;
    const back = ripplePhase + 2.1;
    return {
      half,
      trumpetFade: 1 - smoothstep(style.flare[0] + 0.05, style.flare[1], u),
      rollFade: smoothstep(0.55, 1, u),
      marginFade: smoothstep(0.25, 0.7, u),
      rippleFront: ripple(front),
      rippleBack: ripple(back),
      wavesFront: waves(u * 6, 0),
      wavesBack: waves(u * 6, 9),
      normal,
      spine,
      occlusion: lerp(0.35, 1, smoothstep(0.05, 0.6, u)),
    };
  });

  return (u, v) => {
    const across = v * 2 - 1;
    const r = row(u);
    const half = r.half;
    const x = across * half;
    // Cross-section: a stiff woody keel down the back of the midrib and the nectary
    // channel down its front are one deformation of the sheet — the centre dips, so the
    // front shows a furrow and the back a ridge. The channel is deepest at the base
    // (it carries the nectar) and both fade toward the tip.
    const keel = -0.011 * Math.exp(-((across / 0.13) ** 2)) * (1 - 0.45 * u);
    const furrow = -0.016 * Math.exp(-((across / 0.1) ** 2)) * (1 - 0.65 * u);
    const centreDip = keel + furrow;
    // Near the base the tepal curls around the axis, so the six close into a round throat.
    const trumpet = style.cup * across * across * half * r.trumpetFade;
    const rollBack = -0.06 * across * across * half * r.rollFade;
    const margin = smoothstep(0.55, 1, Math.abs(across)) * r.marginFade;
    // Margin ripples, from the growth physics of the real flower: the edge grows more
    // than the midrib (strain ~0.2 at the base rising to ~0.5 at the tip), so it buckles
    // into coarse waves of wavelength ~1.5 cm — about 0.13 of the tepal's length,
    // tightening toward the tip — with a second, smaller generation riding on them.
    // Amplitude grows with the strain and lives only at the margins.
    const edgeMask = smoothstep(0.5, 1, Math.abs(across));
    const ripple = edgeMask * (across > 0 ? r.rippleFront : r.rippleBack);
    const wave = ripple + 0.012 * spec.waves * margin * (across > 0 ? r.wavesFront : r.wavesBack);
    // Propeller twist grows with the square of the length, as on the real tepal.
    const lift = centreDip + trumpet + rollBack + wave + twist * u * u * x;
    return {
      p: sheetPoint(r.spine, side, x, r.normal, lift),
      shade: u,
      across,
      occlusion: r.occlusion * (1 + centreDip * 6),
    };
  };
}

// ---------------------------------------------------------------------------
// Flat petals: cosmos, daisy rays, wildflower petals, baby's breath blossoms, calyx sepals.
// One generator, tuned per species. rise is shared with the tepal profile: degrees above the
// flower's plane at base / middle / tip (negative folds the petal back, for sepals).
// notch: depth of the bite taken out of the petal's tip at its centre (cosmos are notched).
// ruffle: how much its edges wave. baseR: where it leaves the flower's centre.
// ---------------------------------------------------------------------------
export type FlatSpec = {
  width: number;
  rise: readonly [number, number, number];
  cup: number;
  ruffle: number;
  notch: number;
  baseR: number;
  /** 0 = round and broad, 1 = long and pointed. */
  pointiness: number;
};

export function flatPetal(angle: number, spec: FlatSpec, rand: () => number): Surface {
  const jitter = (amount: number) => (rand() * 2 - 1) * amount;
  const center = ((angle + jitter(4)) * Math.PI) / 180;
  const width = spec.width * (1 + jitter(0.08));
  const rise = spec.rise.map((d) => ((d + jitter(4)) * Math.PI) / 180);
  const [rise0, rise1, rise2] = [rise[0]!, rise[1]!, rise[2]!];
  const profile = arc(1, (t) => {
    const open = (rise1 - rise0) * smoothstep(0.1, 0.55, t);
    const droop = (rise2 - rise1) * smoothstep(0.55, 1, t);
    return rise0 + open + droop;
  });
  const waves = gradientNoise(Math.floor(rand() * 1e6));
  const radial: Vec3 = [Math.cos(center), Math.sin(center), 0];
  const side: Vec3 = [-Math.sin(center), Math.cos(center), 0];
  const twist = jitter(0.18);

  // The u-only terms, once per row (see byU).
  const row = byU((u) => {
    const at = profile(u);
    // Width along the petal: pinched at the base, broad through the middle, and a rounded
    // parabolic end (vertical tangent at the tip) instead of the old sin() profile, which
    // forced every petal to a sharp point and read as paper stars. Pointiness tapers the
    // last third for species that do narrow, like daisy rays.
    const base = 0.3 + 0.7 * smoothstep(0, 0.22, u);
    const rounded = (1 - (2 * u - 1) ** 2) ** 0.38;
    const tipTaper = 1 - spec.pointiness * 0.5 * smoothstep(0.6, 1, u);
    return {
      at,
      notchFade: smoothstep(0.5, 1, u),
      half: width * base * rounded * tipTaper,
      marginFade: smoothstep(0.2, 0.65, u),
      wavesFront: waves(u * 5, 3),
      wavesBack: waves(u * 5, 11),
      normal: add(scale(radial, -Math.sin(at.angle)), [0, 0, Math.cos(at.angle)]),
      occlusion: lerp(0.45, 1, smoothstep(0.02, 0.35, u)),
    };
  });

  return (u, v) => {
    const across = v * 2 - 1;
    const r = row(u);
    const at = r.at;
    // The cosmos notch: the spine stops short at the petal's centre line near its tip.
    const bite = 1 - spec.notch * Math.exp(-((across / 0.24) ** 2)) * r.notchFade;
    const out = (spec.baseR + at.out * bite) * 1;
    const up = at.up * bite;
    const half = r.half;
    const x = across * half;
    const furrow = -0.018 * Math.exp(-((across / 0.16) ** 2)) * (1 - 0.5 * u);
    const cup = spec.cup * across * across * half;
    const margin = smoothstep(0.5, 1, Math.abs(across)) * r.marginFade;
    const wave = spec.ruffle * margin * (across > 0 ? r.wavesFront : r.wavesBack);
    const lift = furrow + cup + wave + twist * u * x;
    const spine = add(scale(radial, out), [0, 0, up]);
    return {
      p: sheetPoint(spine, side, x, r.normal, lift),
      shade: u,
      across,
      occlusion: r.occlusion,
    };
  };
}

/** A flower centre: a shallow dome. u is radial (0 centre → 1 rim), v wraps around it. */
export function disc(radius: number, dome: number): Surface {
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = u * radius;
    return {
      p: [r * Math.cos(a), r * Math.sin(a), dome * (1 - u * u) + 0.004 * Math.cos(a * 9) * (1 - u)],
      shade: u,
      across: v * 2 - 1,
      occlusion: lerp(0.8, 1, u),
    };
  };
}

/** A small sphere, for floret tips on a disc and unopened spray buds. */
export function sphereAt(centre: Vec3, r: number): Surface {
  return (u, v) => {
    const a = v * Math.PI * 2;
    const el = (u - 0.5) * Math.PI;
    return {
      p: add(centre, [
        r * Math.cos(el) * Math.cos(a),
        r * Math.cos(el) * Math.sin(a),
        r * Math.sin(el),
      ]),
      shade: u,
      across: v * 2 - 1,
      occlusion: 0.95,
    };
  };
}

// Six stamens rise from a lily's throat. Each filament bows outward in a soft arc and curves
// back up near its tip, with its own sideways sway, and carries an anther balanced crosswise.
function makeStamen(i: number, reach: number, spread: number, rand: () => number) {
  const angle = ((120 + i * 60 + (rand() - 0.5) * 16) * Math.PI) / 180;
  const radial: Vec3 = [Math.cos(angle), Math.sin(angle), 0];
  const side: Vec3 = [-Math.sin(angle), Math.cos(angle), 0];
  const pick = rand();
  const len = reach + 0.08 * pick;
  const own = random(Math.floor(pick * 1e9) + i);
  const bow = (0.06 + 0.06 * own()) * len;
  const sway = (own() - 0.5) * 0.12 * len;
  const curl = (0.05 + 0.05 * own()) * len;
  const p0: Vec3 = scale(radial, 0.01);
  const p1: Vec3 = add(scale(radial, 0.02 + bow), [0, 0, 0.38 * len]);
  const p2: Vec3 = add(add(scale(radial, 0.4 * spread * len + 1.4 * bow), scale(side, sway)), [
    0,
    0,
    0.72 * len,
  ]);
  const p3: Vec3 = add(add(scale(radial, spread * len + bow - curl), scale(side, 1.3 * sway)), [
    0,
    0,
    0.9 * len + curl,
  ]);
  const along = (s: number) => cubic(p0, p1, p2, p3, s);
  const tip = along(1);
  // The anther hangs off the filament tip crosswise and droops by its own amount —
  // versatile, attached at its middle, so no two sit at the same angle.
  const axis = normalize(
    add(side, [(own() - 0.5) * 0.5, (own() - 0.5) * 0.5, -(0.05 + 0.2 * own())]),
  );
  const [n1, n2] = frame(axis);
  const filament = tube(along, (s) => 0.008 * (1 - 0.35 * s));
  const anther: Surface = (u, v) => {
    const a = v * Math.PI * 2;
    const r = 0.0215 * Math.sin(Math.PI * u) ** 0.7;
    const groove = 1 - 0.25 * Math.abs(Math.cos(a)) ** 8;
    const offset = add(scale(n1, r * Math.cos(a) * groove), scale(n2, r * Math.sin(a) * 0.75));
    const sag = scale(normalize(cross(axis, side)), -0.006 * (2 * u - 1) ** 2);
    return { p: add(add(add(tip, scale(axis, (u - 0.5) * 0.155)), offset), sag), shade: u };
  };
  const shaded: Surface = (u, v) => ({ ...filament(u, v), shade: u });
  return { filament: shaded, anther };
}

/** The stamen reach PISTIL is modelled for; each style scales the pistil by its own reach over this. */
const PISTIL_REACH = 0.78;

// The pistil: a little longer than the stamens, lifting out of the throat with a gentle curve.
const PISTIL = (s: number) =>
  cubic([0, 0, 0], [0, -0.015, 0.35], [0.03, -0.06, 0.68], [0.06, -0.13, 0.92], s);

// ---------------------------------------------------------------------------
// The classic lily: the tepals, stamens and pistil every lily had before the white
// lily's redesign, kept exactly. The purple lilies are built from these, so the white
// lily's new shape never reaches them; and the white lily still draws its random
// numbers through these first (see lily() below), so the shared random sequence —
// and with it every purple lily, leaf and blade of grass — is unchanged.
// ---------------------------------------------------------------------------
const CLASSIC_STYLES = {
  trumpet: {
    inner: { length: 1, width: 0.21, rise: [84, 30, -26], waves: 0.8, lift: 0.01 },
    outer: { length: 1.03, width: 0.17, rise: [83, 24, -36], waves: 0.4, lift: 0 },
    tube: 0.05,
    flare: [0.32, 0.72],
    curl: 0.66,
    cup: 0.45,
    // Anthers sit just inside the trumpet's mouth, as on a real trumpet lily; at 0.78
    // they reached ~20% past the tepals and poked out of the flower.
    reach: 0.6,
    spread: 0.14,
  },
  star: {
    inner: { length: 1, width: 0.26, rise: [70, 22, -48], waves: 1, lift: 0.012 },
    outer: { length: 1.04, width: 0.2, rise: [66, 18, -58], waves: 0.5, lift: 0 },
    tube: 0.02,
    flare: [0.02, 0.5],
    curl: 0.42,
    cup: 0.14,
    reach: 0.4,
    spread: 0.42,
  },
} as const;
type ClassicStyle = (typeof CLASSIC_STYLES)[keyof typeof CLASSIC_STYLES];
type ClassicWhorl = ClassicStyle['inner'] | ClassicStyle['outer'];

function classicTepal(
  angle: number,
  spec: ClassicWhorl,
  style: ClassicStyle,
  rand: () => number,
): Surface {
  const jitter = (amount: number) => (rand() * 2 - 1) * amount;
  const length = spec.length * (1 + jitter(0.04));
  const width = spec.width * (1 + jitter(0.06));
  const center = ((angle + jitter(5)) * Math.PI) / 180;
  const twist = jitter(0.25);
  const rise = spec.rise.map((d) => ((d + jitter(5)) * Math.PI) / 180);
  const [rise0, rise1, rise2] = [rise[0]!, rise[1]!, rise[2]!];
  const profile = arc(length, (t) => {
    const flare = (rise1 - rise0) * smoothstep(style.flare[0], style.flare[1], t);
    const curl = (rise2 - rise1) * smoothstep(style.curl, 1, t);
    return rise0 + flare + curl;
  });
  const waves = gradientNoise(Math.floor(rand() * 1e6));
  const radial: Vec3 = [Math.cos(center), Math.sin(center), 0];
  const side: Vec3 = [-Math.sin(center), Math.cos(center), 0];

  // The u-only terms, once per row (see byU).
  const row = byU((u) => {
    const at = profile(u);
    // Narrow at the base, widest just past where it opens, then narrowing to a point.
    const tip = Math.max(1 - smoothstep(0.72, 1, u), 0.04) ** 0.75;
    return {
      half: lerp(style.tube, width, smoothstep(style.flare[0] * 0.9, style.flare[1], u)) * tip,
      furrowFade: smoothstep(0, 0.25, u),
      trumpetFade: 1 - smoothstep(style.flare[0] + 0.05, style.flare[1], u),
      rollFade: smoothstep(0.55, 1, u),
      marginFade: smoothstep(0.25, 0.7, u),
      wavesFront: waves(u * 6, 0),
      wavesBack: waves(u * 6, 9),
      normal: add(scale(radial, -Math.sin(at.angle)), [0, 0, Math.cos(at.angle)]),
      spine: add(scale(radial, THROAT + at.out), [0, 0, spec.lift + at.up]),
      occlusion: lerp(0.35, 1, smoothstep(0.05, 0.6, u)),
    };
  });

  return (u, v) => {
    const across = v * 2 - 1;
    const r = row(u);
    const half = r.half;
    const x = across * half;
    const furrow = -0.03 * Math.exp(-((across / 0.14) ** 2)) * r.furrowFade * (1 - 0.6 * u);
    // Near the base the tepal curls around the axis, so the six close into a round throat.
    const trumpet = style.cup * across * across * half * r.trumpetFade;
    const rollBack = -0.06 * across * across * half * r.rollFade;
    const margin = smoothstep(0.55, 1, Math.abs(across)) * r.marginFade;
    const wave = 0.05 * spec.waves * margin * (across > 0 ? r.wavesFront : r.wavesBack);
    const lift = furrow + trumpet + rollBack + wave + twist * u * x;
    return {
      p: sheetPoint(r.spine, side, x, r.normal, lift),
      shade: u,
      across,
      occlusion: r.occlusion * (1 + furrow * 6),
    };
  };
}

function classicStamen(i: number, reach: number, spread: number, rand: () => number) {
  const angle = ((120 + i * 60 + (rand() - 0.5) * 16) * Math.PI) / 180;
  const radial: Vec3 = [Math.cos(angle), Math.sin(angle), 0];
  const side: Vec3 = [-Math.sin(angle), Math.cos(angle), 0];
  const pick = rand();
  const len = reach + 0.08 * pick;
  const own = random(Math.floor(pick * 1e9) + i);
  const bow = (0.06 + 0.06 * own()) * len;
  const sway = (own() - 0.5) * 0.12 * len;
  const curl = (0.05 + 0.05 * own()) * len;
  const p0: Vec3 = scale(radial, 0.01);
  const p1: Vec3 = add(scale(radial, 0.02 + bow), [0, 0, 0.38 * len]);
  const p2: Vec3 = add(add(scale(radial, 0.4 * spread * len + 1.4 * bow), scale(side, sway)), [
    0,
    0,
    0.72 * len,
  ]);
  const p3: Vec3 = add(add(scale(radial, spread * len + bow - curl), scale(side, 1.3 * sway)), [
    0,
    0,
    0.9 * len + curl,
  ]);
  const along = (s: number) => cubic(p0, p1, p2, p3, s);
  const tip = along(1);
  const axis = normalize(add(side, [own() - 0.5, own() - 0.5, (rand() - 0.5) * 0.6]));
  const [n1, n2] = frame(axis);
  const filament = tube(along, (s) => 0.008 * (1 - 0.35 * s));
  const anther: Surface = (u, v) => {
    const a = v * Math.PI * 2;
    const r = 0.02 * Math.sin(Math.PI * u) ** 0.7;
    const groove = 1 - 0.25 * Math.abs(Math.cos(a)) ** 8;
    const offset = add(scale(n1, r * Math.cos(a) * groove), scale(n2, r * Math.sin(a) * 0.75));
    const sag = scale(normalize(cross(axis, side)), -0.012 * (2 * u - 1) ** 2);
    return { p: add(add(add(tip, scale(axis, (u - 0.5) * 0.11)), offset), sag), shade: u };
  };
  const shaded: Surface = (u, v) => ({ ...filament(u, v), shade: u });
  return { filament: shaded, anther };
}

const CLASSIC_PISTIL = (s: number) =>
  cubic([0, 0, 0], [0, -0.01, 0.35], [0.02, -0.04, 0.7], [0.04, -0.08, 0.85], s);

/**
 * The floral tube under a trumpet lily: where the six tepals are fused, a smooth
 * cylinder runs from the stem up into the flower, widening slightly as it goes. It is
 * drawn as petal tissue, so it takes the white lily's green-white base colour and
 * reads as the soft green trumpet stalk real lilies have. Local space: +z is the
 * flower's facing; the tube starts where the stem ends (z = 0) and the flower opens at
 * its top (z = length).
 */
function floralTube(length: number, bottom: number, top: number): Surface {
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = lerp(bottom, top, u ** 1.6);
    return {
      p: [r * Math.cos(a), r * Math.sin(a), u * length],
      // Base of the petal tissue: the shader's green tube flush covers all of it.
      shade: 0.02 + 0.06 * u,
      // At the edge of the across range, clear of the throat's nectary and speckles.
      across: 0.97,
      occlusion: lerp(0.7, 0.95, u),
    };
  };
}

function stigmaOn(pistil: (s: number) => Vec3): Surface {
  const tip = pistil(1);
  const axis = normalize(sub(tip, pistil(0.95)));
  const [n1, n2] = frame(axis);
  return (u, v) => {
    const a = v * Math.PI * 2;
    const r = 0.035 * Math.sin(Math.PI * u) ** 0.6 * (1 + 0.18 * Math.cos(3 * a));
    const offset = add(scale(n1, r * Math.cos(a)), scale(n2, r * Math.sin(a)));
    return { p: add(add(tip, scale(axis, (u - 0.3) * 0.05)), offset), shade: u };
  };
}

// The bud: long and pointed, with three seams where its tepals will split.
function bud(base: Vec3, axis: Vec3, length: number): Surface {
  const [n1, n2] = frame(axis);
  return (u, v) => {
    const a = v * Math.PI * 2;
    const body = smoothstep(0, 0.35, u) ** 0.6 * (1 - u ** 2.2) ** 0.7;
    const seams = 1 + 0.07 * Math.cos(3 * a) - 0.03 * Math.abs(Math.sin(1.5 * a)) ** 12;
    const neck = STEM_RADIUS * 0.7;
    const r = (neck * (1 - u) + (0.16 * length - neck) * body) * seams;
    const center = add(base, scale(axis, u * length));
    return {
      p: add(center, add(scale(n1, r * Math.cos(a)), scale(n2, r * Math.sin(a)))),
      shade: u,
      occlusion: lerp(0.6, 1, u),
    };
  };
}

export type LeafSpec = {
  at: number;
  turn: number;
  length: number;
  rise?: number;
  forward?: number;
  width?: number;
  twist?: number;
  arch?: number;
};

// A long lance-shaped leaf. It climbs away from its stem and bows over in a smooth arc under
// its own weight, sweeping a little to one side. It is folded along its midrib into a shallow
// V, and twists slowly toward its long pointed tip.
export function leaf(stem: (s: number) => Vec3, spec: LeafSpec, rand: () => number): Surface {
  const root = stem(spec.at);
  const turn = ((spec.turn + (rand() - 0.5) * 20) * Math.PI) / 180;
  const rise = spec.rise ?? 0.55 + 0.5 * rand();
  const out = normalize([Math.cos(turn), rise, spec.forward ?? Math.sin(turn) * 0.7]);
  const acrossDir = normalize(cross(out, [0, 0, 1]));
  const lift = normalize(cross(acrossDir, out));
  const arch = spec.arch ?? 0.42 + 0.4 * rand();
  const sweep = (rand() - 0.5) * 0.4;
  const twist = spec.twist ?? (rand() - 0.5) * 1.6;
  const fold = 0.35 + 0.25 * rand();
  const width = spec.width ?? 0.07 + 0.025 * rand();
  return (u, v) => {
    const side = v * 2 - 1;
    const half = width * Math.sin(Math.PI * u ** 0.55) ** 1.1;
    const spine = add(
      root,
      add(
        scale(out, spec.length * u),
        add([0, -arch * spec.length * u * u, 0], scale(acrossDir, sweep * spec.length * u * u)),
      ),
    );
    const angle = twist * u;
    const wide = add(scale(acrossDir, Math.cos(angle)), scale(lift, Math.sin(angle)));
    const up = add(scale(lift, Math.cos(angle)), scale(acrossDir, -Math.sin(angle)));
    const cup = (fold + 0.25 * u) * half * Math.abs(side) ** 1.3;
    return {
      p: add(spine, add(scale(wide, side * half), scale(up, cup))),
      shade: u,
      across: side,
    };
  };
}

// A grass blade, shaped the way one grows: a narrow sheath at the base widening
// quickly into the lamina, then a long taper to a fine point; a shallow fold
// down the middle that relaxes toward the tip; a slow twist along its length;
// and a slight sideways drift of the spine, so no blade is a perfect symmetric
// arc. Tips that reach the glass are soft-clamped onto its plane (z 0.945),
// lying along the pane rather than poking through it.
export const GLASS_PRESS_Z = 0.945;
/** Furthest forward a spray's blossoms rest: on the glass (z 0.92), not through it, so the wind presses them flat and draws them off. */
const SPRAY_REST_Z = 0.93;
/** Clumps of grass rooted just behind the pane and leaning onto it. */
const PRESSED_GRASS_CLUMPS = 9;
export function grassBlade(
  root: Vec3,
  heading: number,
  length: number,
  width: number,
  bend: number,
  twist: number,
  drift: number,
): Surface {
  const dir: Vec3 = [Math.cos(heading), 0, Math.sin(heading)];
  const perp: Vec3 = [-dir[2], 0, dir[0]];
  const drop = 0.16 + 0.14 * Math.min(bend, 1.15);
  // Everything here but the position across the blade depends only on u: once per row (see byU).
  const row = byU((u) => {
    const spine = add(
      root,
      add(add(scale(dir, bend * length * u * u), scale(perp, drift * length * u * u)), [
        0,
        length * (u - drop * u * u * u),
        0,
      ]),
    );
    const tangent = normalize(
      add(add(scale(dir, 2 * bend * u), scale(perp, 2 * drift * u)), [0, 1 - 3 * drop * u * u, 0]),
    );
    const [n1, n2] = frame(tangent);
    // Width: sheath at the base, full by u ~ 0.2, then tapering over the upper
    // half into a pointed tip.
    const grow = lerp(0.35, 1, smoothstep(0, 0.2, u));
    const taper = Math.pow(Math.max(1 - Math.pow(Math.max(u - 0.45, 0) / 0.55, 1.8), 0), 0.75);
    const half = width * grow * taper;
    const a = twist * u;
    return {
      spine,
      half,
      foldBase: half * (0.5 - 0.28 * u),
      wide: add(scale(n1, Math.cos(a)), scale(n2, Math.sin(a))),
      up: add(scale(n2, Math.cos(a)), scale(n1, -Math.sin(a))),
      occlusion: lerp(0.5, 1, u ** 0.8),
    };
  });
  return (u, v) => {
    const side = v * 2 - 1;
    const { spine, half, foldBase, wide, up } = row(u);
    const fold = foldBase * Math.abs(side) ** 1.2;
    let p = add(spine, add(scale(wide, side * half), scale(up, fold)));
    {
      const soft = 0.14;
      const knee = GLASS_PRESS_Z - soft;
      if (p[2] > knee) p = [p[0], p[1], GLASS_PRESS_Z - soft * Math.exp(-(p[2] - knee) / soft)];
    }
    return {
      p,
      shade: u,
      across: side,
      occlusion: row(u).occlusion,
    };
  };
}

/** add(add(spine, scale(side, x)), scale(normal, lift)), written out: petals run it four times per vertex. */
function sheetPoint(spine: Vec3, side: Vec3, x: number, normal: Vec3, lift: number): Vec3 {
  return [
    spine[0] + side[0] * x + normal[0] * lift,
    spine[1] + side[1] * x + normal[1] * lift,
    spine[2] + side[2] * x + normal[2] * lift,
  ];
}

/**
 * Caches a function of u for its last two arguments. A grid samples each surface four times
 * per vertex (normalAt), alternating between two values of u, so surfaces work out their
 * u-only terms through this once per row instead of on every sample.
 */
export function byU<T>(compute: (u: number) => T): (u: number) => T {
  let u0 = Number.NaN;
  let u1 = Number.NaN;
  let r0: T | undefined;
  let r1: T | undefined;
  return (u) => {
    if (u === u0) return r0!;
    if (u === u1) return r1!;
    u1 = u0;
    r1 = r0;
    u0 = u;
    r0 = compute(u);
    return r0;
  };
}

/** A side profile whose angle (radians above flat) follows angleAt(t); walked once into a table. */
function arc(length: number, angleAt: (t: number) => number) {
  const steps = 128;
  const out = new Float32Array(steps + 1);
  const up = new Float32Array(steps + 1);
  for (let i = 1; i <= steps; i++) {
    const a = angleAt((i - 0.5) / steps);
    out[i] = out[i - 1]! + (Math.cos(a) * length) / steps;
    up[i] = up[i - 1]! + (Math.sin(a) * length) / steps;
  }
  return (t: number) => {
    const f = Math.min(Math.max(t, 0), 1) * steps;
    const i = Math.min(Math.floor(f), steps - 1);
    const k = f - i;
    return {
      out: lerp(out[i]!, out[i + 1]!, k),
      up: lerp(up[i]!, up[i + 1]!, k),
      angle: angleAt(t),
    };
  };
}

/** A tube along a curve. u runs along the curve, v around it. */
export function tube(curve: (s: number) => Vec3, radius: (s: number) => number): Surface {
  // The curve, its frame and radius depend only on u: once per row (see byU).
  const row = byU((u) => {
    const ahead = curve(Math.min(u + 0.01, 1));
    const behind = curve(Math.max(u - 0.01, 0));
    const [n1, n2] = frame(normalize(sub(ahead, behind)));
    return { c: curve(u), n1, n2, r: radius(u) };
  });
  return (u, v) => {
    const { c, n1, n2, r } = row(u);
    const a = v * Math.PI * 2;
    return { p: add(c, add(scale(n1, r * Math.cos(a)), scale(n2, r * Math.sin(a)))), shade: 1 - u };
  };
}

export const constant = (k: number) => () => k;

/**
 * Surface normal at (u, v), given the point `p` already sampled there. Along u (base to
 * tip, always smooth) a one-sided difference reuses `p`; across v it stays centred,
 * because petals and blades fold at their midrib and a centred difference averages the
 * two sides there. Three surface samples per normal instead of four, same result.
 */
function normalAt(surface: Surface, u: number, v: number, p: Vec3): Vec3 {
  // Written out without the vector helpers: this runs for every vertex of the garden, and
  // the arrays they allocate were most of the garden's build time on Hermes.
  const e = 1e-3;
  let ux: number, uy: number, uz: number;
  if (u + e <= 1) {
    const q = surface(u + e, v).p;
    ux = q[0] - p[0];
    uy = q[1] - p[1];
    uz = q[2] - p[2];
  } else {
    const q = surface(u - e, v).p;
    ux = p[0] - q[0];
    uy = p[1] - q[1];
    uz = p[2] - q[2];
  }
  const a = surface(u, Math.min(v + e, 1)).p;
  const b = surface(u, Math.max(v - e, 0)).p;
  const vx = a[0] - b[0];
  const vy = a[1] - b[1];
  const vz = a[2] - b[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 5e-13) return [0, 0, 1];
  const k = 1 / len;
  return [nx * k, ny * k, nz * k];
}

/** Two unit vectors perpendicular to `axis` and to each other. */
export function frame(axis: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const n1 = normalize(cross(axis, helper));
  return [n1, cross(axis, n1)];
}

/** Axes that turn a flower built facing +z to face `facing`, rolled by `roll` degrees about it. */
export function orient(facing: Vec3, roll: number): [Vec3, Vec3, Vec3] {
  const x0 = normalize(cross([0, 1, 0], facing));
  const y0 = cross(facing, x0);
  const a = (roll * Math.PI) / 180;
  const x = add(scale(x0, Math.cos(a)), scale(y0, Math.sin(a)));
  const y = add(scale(y0, Math.cos(a)), scale(x0, -Math.sin(a)));
  return [x, y, facing];
}

export const cubic = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, t: number): Vec3 =>
  [0, 1, 2].map((i) => {
    const k = 1 - t;
    return k * k * k * a[i]! + 3 * k * k * t * b[i]! + 3 * k * t * t * c[i]! + t * t * t * d[i]!;
  }) as Vec3;

export const line =
  (a: Vec3, b: Vec3) =>
  (s: number): Vec3 =>
    lerp3(a, b, s);
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function length(a: Vec3) {
  return Math.hypot(a[0], a[1], a[2]);
}
export function normalize(a: Vec3): Vec3 {
  return scale(a, 1 / (length(a) || 1));
}

// A stem: rises nearly straight from its root, then arcs over into the base of its flower,
// the way a lily stem bends under the flower's weight.
function stemCurve(root: Vec3, tip: Vec3, facing: Vec3) {
  const rise = tip[1] - root[1];
  const c1 = add(root, [0.05 * (tip[0] - root[0]), 0.6 * rise, 0]);
  const c2 = sub(tip, scale(facing, 0.6));
  return (s: number) => cubic(root, c1, c2, tip, s);
}

// Thicker at the root, thinning toward the flower.
const stemRadius = (s: number) => STEM_RADIUS * lerp(1.1, 0.7, s);

/** A flat-petalled species: how many petals, their shape, and its centre. */
export type FlatKind = {
  petals: number;
  petal: FlatSpec;
  discR: number;
  discDome: number;
  florets: number;
  sepals: boolean;
};

/** Where a part sits: its flower's position, turn, size and species colour. */
export type Placement = { at: Vec3; axes: [Vec3, Vec3, Vec3]; size: number; color: number };
export const ROOTED: Placement = {
  at: [0, 0, 0],
  axes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  size: 1,
  color: COLOR.lily,
};

/** Stem height, in units, that sways at the plain wind strength. Shorter stems bend more. */
const FULL_SWAY_HEIGHT = 6.5;
const SHORT_STEM_BOOST = 1.8;

/** The meshes: the original garden, its single-flower test scene, and the scenes in scenes.ts. */
export type GardenScene = 'garden' | 'hero' | 'reef' | 'terrarium' | 'winter' | 'pressed';

/** A flower head's keep-out slab from the most recent build (centre, radius, facing). */
export type HeadVolume = { c: Vec3; r: number; f: Vec3 };
let lastHeadVolumes: HeadVolume[] = [];
/** The head volumes the last buildGarden() placed against — for tests and tuning. */
export function headVolumes(): readonly HeadVolume[] {
  return lastHeadVolumes;
}

/** Closer than this, in units, a spray blossom counts as touching a flower: contact plus room for the wind. */
const TWIG_GAP = 0.03;

/**
 * Takes out every spray twig whose own stalk or blossom touches a flower head's actual
 * surface, together with everything growing from it — so no blossom grows through a
 * lily beside it. It runs on the finished mesh: nothing else is moved, shortened or
 * re-drawn, and the random sequence the garden is built from is untouched, so every
 * other flower, leaf and blade of grass is exactly as it was. (Sprays are grown from
 * random branching, with no idea where the flowers around them are.)
 */
function pruneTwigs(
  vertices: number[],
  indices: number[],
  heads: Array<[number, number]>,
  twigs: Array<{ start: number; own: number; end: number }>,
): GardenMesh {
  const F = VERTEX_FLOATS;
  const cell = TWIG_GAP;
  const cellSq = cell * cell;
  // A numeric key per grid cell: the garden spans far fewer than 2^10 cells on any axis,
  // so offset, the three cell coordinates pack into one integer without collisions.
  const key = (cx: number, cy: number, cz: number) =>
    (cx + 512) * 1048576 + (cy + 512) * 1024 + (cz + 512);
  const surface = new Map<number, number[]>();
  for (const [start, end] of heads) {
    for (let i = start; i < end; i += F) {
      const k = key(
        Math.floor(vertices[i]! / cell),
        Math.floor(vertices[i + 1]! / cell),
        Math.floor(vertices[i + 2]! / cell),
      );
      const list = surface.get(k);
      if (list) list.push(i);
      else surface.set(k, [i]);
    }
  }
  // Each head's bounding box, grown by the gap: a point outside all of them can't touch a
  // head, so most twig vertices skip the 27 grid lookups below.
  const boxes = heads.map(([start, end]) => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += F)
      for (let a = 0; a < 3; a++) {
        box[a] = Math.min(box[a]!, vertices[i + a]! - cell);
        box[a + 3] = Math.max(box[a + 3]!, vertices[i + a]! + cell);
      }
    return box;
  });
  const nearHead = (x: number, y: number, z: number) =>
    boxes.some(
      (b) => x >= b[0]! && y >= b[1]! && z >= b[2]! && x <= b[3]! && y <= b[4]! && z <= b[5]!,
    );
  const touches = (i: number) => {
    const x = vertices[i]!;
    const y = vertices[i + 1]!;
    const z = vertices[i + 2]!;
    if (!nearHead(x, y, z)) return false;
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = surface.get(key(cx + dx, cy + dy, cz + dz));
          if (!list) continue;
          for (const j of list) {
            const ex = x - vertices[j]!;
            const ey = y - vertices[j + 1]!;
            const ez = z - vertices[j + 2]!;
            if (ex * ex + ey * ey + ez * ez < cellSq) return true;
          }
        }
    return false;
  };
  const dropped = new Uint8Array(vertices.length / F);
  for (const twig of twigs) {
    if (dropped[twig.start / F]) continue;
    let hit = false;
    for (let i = twig.start; i < twig.own && !hit; i += F) hit = touches(i);
    if (hit) dropped.fill(1, twig.start / F, twig.end / F);
  }
  // Compact: keep the surviving vertices in order and renumber the triangles. A twig's
  // triangles only use its own vertices, so no kept triangle loses a corner.
  // Written straight into typed arrays: growing plain arrays of ~2 million numbers and
  // converting them afterwards took half a second on Hermes.
  const remap = new Int32Array(dropped.length);
  let next = 0;
  for (let v = 0; v < dropped.length; v++) remap[v] = dropped[v] ? -1 : next++;
  const kept = new Float32Array(next * F);
  for (let v = 0, o = 0; v < dropped.length; v++) {
    if (dropped[v]) continue;
    for (let k = 0, from = v * F; k < F; k++) kept[o++] = vertices[from + k]!;
  }
  const tris = new Uint32Array(indices.length);
  let count = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]!]!;
    const b = remap[indices[t + 1]!]!;
    const c = remap[indices[t + 2]!]!;
    if (a >= 0 && b >= 0 && c >= 0) {
      tris[count++] = a;
      tris[count++] = b;
      tris[count++] = c;
    }
  }
  return { vertices: kept, indices: tris.slice(0, count) };
}

/**
 * Detail kept for parts deep behind the glass, by their stem's distance behind it. Behind
 * frosted glass these are blurred by tens of points, so their finer tessellation never
 * reaches the screen; it only cost vertex work and sub-pixel triangles. `from` is units
 * behind the glass: at the demo's maxBlur of 30 even the first tier is blurred ~6 points.
 * Without glass
 * every part keeps full detail.
 */
const GLASS_LOD = [
  { from: 1.1, keep: 0.45 },
  { from: 0.6, keep: 0.6 },
  { from: 0.35, keep: 0.75 },
] as const;
/** World z of the glass plane, matching GLASS_Z in shader.ts. */
const LOD_GLASS_Z = 0.92;
/** Grid sides at or below this are already coarse (tubes, stamens) and are never reduced. */
const LOD_MIN_SIDE = 8;

/**
 * Builds the garden mesh. `glass`: the garden is seen through frosted glass, so far parts
 * are tessellated more coarsely (see GLASS_LOD).
 */
export function buildGarden(scene: GardenScene = 'garden', glass: boolean = false): GardenMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const rand = random(SEED);
  // spread (WEB PORT): the plant's x for spreading it on wide screens; its head's x unless given.
  // give (new scenes): a fixed give for every vertex of the plant, in place of one by height.
  const stems: Array<{ curve: (s: number) => Vec3; leaves: number; leafScale: number; spread?: number; give?: number }> = [];

  // How far a vertex at height y sways with its stem. Built once per grid: the stem's
  // ends are fixed, so only y changes from vertex to vertex.
  const giveFor = (owner: number) => {
    const root = stems[owner]!.curve(0)[1];
    const top = stems[owner]!.curve(1)[1];
    const span = top - root || 1;
    const boost = Math.min(Math.max(FULL_SWAY_HEIGHT / span, 1), SHORT_STEM_BOOST);
    return (y: number) => Math.min(Math.max((y - root) / span, 0), 1) ** 2 * boost;
  };

  const grid = (
    surface: Surface,
    part: number,
    cols: number,
    rows: number,
    place: Placement,
    owner: number,
  ) => {
    // The wind anchor for this stem: where its head sits, so the shader's wind field is
    // sampled by position. Constant per stem, so the stem still moves as one piece.
    const headTop = stems[owner]!.curve(1);
    const anchor = headTop[0] * 0.9 + headTop[2] * 0.5;
    const spread = stems[owner]!.spread ?? headTop[0];
    const fixed = stems[owner]!.give;
    const give = fixed === undefined ? giveFor(owner) : constant(fixed);
    if (glass) {
      const behind = LOD_GLASS_Z - headTop[2];
      const keep = GLASS_LOD.find((tier) => behind >= tier.from)?.keep ?? 1;
      const reduce = (n: number) =>
        n <= LOD_MIN_SIDE ? n : Math.max(LOD_MIN_SIDE, Math.round(n * keep));
      cols = reduce(cols);
      rows = reduce(rows);
    }
    const base = vertices.length / VERTEX_FLOATS;
    const [ax, ay, az] = place.axes;
    const origin = place.at;
    const size = place.size;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const u = j / rows;
        const v = i / cols;
        const s = surface(u, v);
        // rotate(), scale() and add(), written out: see normalAt.
        const px = s.p[0] * size;
        const py = s.p[1] * size;
        const pz = s.p[2] * size;
        const x = ax[0] * px + ay[0] * py + az[0] * pz + origin[0];
        const y = ax[1] * px + ay[1] * py + az[1] * pz + origin[1];
        const z = ax[2] * px + ay[2] * py + az[2] * pz + origin[2];
        const n = normalAt(surface, u, v, s.p);
        vertices.push(
          x,
          y,
          z,
          ax[0] * n[0] + ay[0] * n[1] + az[0] * n[2],
          ax[1] * n[0] + ay[1] * n[1] + az[1] * n[2],
          ax[2] * n[0] + ay[2] * n[1] + az[2] * n[2],
          part,
          s.shade,
          s.across ?? 0,
          s.occlusion ?? 1,
          anchor,
          give(y),
          place.color,
          spread,
        );
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = base + j * (cols + 1) + i;
        const b = a + cols + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };

  // --- The hero system: one lily, fully modelled. ---------------------------
  // White lilies wear the redesigned shape; the purple ones keep the classic lily.
  // A white lily first draws the classic lily's random numbers from the shared stream
  // (building nothing from them) and then shapes itself from a stream of its own, so
  // its redesign, however many random numbers it needs, never shifts anything else.
  let whiteLilies = 0;
  const lily = (style: LilyStyle, place: Placement, owner: number) => {
    const classic = style === LILY_STYLES.star ? CLASSIC_STYLES.star : CLASSIC_STYLES.trumpet;
    const detail = Math.min(1, 0.3 + place.size);
    const fine = place.size > 0.4;
    if (place.color === COLOR.pinkLily) {
      const cols = Math.max(8, Math.round(18 * detail));
      const rows = Math.max(14, Math.round(34 * detail));
      for (let i = 0; i < 6; i++) {
        const whorl = i % 2 === 1 ? classic.inner : classic.outer;
        grid(classicTepal(90 + i * 60, whorl, classic, rand), PART.petal, cols, rows, place, owner);
      }
      for (let i = 0; i < 6; i++) {
        const stamen = classicStamen(i, classic.reach, classic.spread, rand);
        grid(stamen.filament, PART.filament, fine ? 6 : 4, fine ? 24 : 10, place, owner);
        grid(stamen.anther, PART.anther, fine ? 10 : 6, fine ? 8 : 4, place, owner);
      }
      const pistil = (s: number) => scale(CLASSIC_PISTIL(s), classic.reach / PISTIL_REACH);
      grid(tube(pistil, constant(0.013)), PART.pistil, fine ? 8 : 4, fine ? 24 : 10, place, owner);
      grid(stigmaOn(pistil), PART.stigma, fine ? 16 : 8, fine ? 8 : 4, place, owner);
      return;
    }
    for (let i = 0; i < 6; i++)
      classicTepal(90 + i * 60, i % 2 === 1 ? classic.inner : classic.outer, classic, rand);
    for (let i = 0; i < 6; i++) classicStamen(i, classic.reach, classic.spread, rand);
    const own = random(SEED * 4099 + ++whiteLilies);
    const cols = Math.max(10, Math.round(20 * detail));
    const rows = Math.max(16, Math.round(44 * detail));
    // A trumpet lily opens at the top of its floral tube. The flower stays exactly where
    // the composition put it — its depth decides how sharp it reads through the glass —
    // and the tube grows back from it along the stem, covering the stem's last stretch.
    const tubeLength = style === LILY_STYLES.trumpet ? 0.3 : 0;
    if (tubeLength > 0) {
      const tubeBase: Placement = {
        ...place,
        at: add(place.at, scale(place.axes[2], -tubeLength * place.size)),
      };
      grid(floralTube(tubeLength, 0.034, 0.075), PART.petal, 18, 12, tubeBase, owner);
    }
    const bloom = place;
    for (let i = 0; i < 6; i++) {
      const whorl = i % 2 === 1 ? style.inner : style.outer;
      grid(tepal(90 + i * 60, whorl, style, own), PART.petal, cols, rows, bloom, owner);
    }
    for (let i = 0; i < 6; i++) {
      const stamen = makeStamen(i, style.reach, style.spread, own);
      grid(stamen.filament, PART.filament, fine ? 6 : 4, fine ? 24 : 10, bloom, owner);
      grid(stamen.anther, PART.anther, fine ? 10 : 6, fine ? 8 : 4, bloom, owner);
    }
    const pistil = (s: number) => scale(PISTIL(s), style.reach / PISTIL_REACH);
    grid(tube(pistil, constant(0.0115)), PART.pistil, fine ? 8 : 4, fine ? 24 : 10, bloom, owner);
    grid(stigmaOn(pistil), PART.stigma, fine ? 16 : 8, fine ? 8 : 4, bloom, owner);
  };

  // --- Flat-petalled species on the same system. ----------------------------
  const flatFlower = (kind: FlatKind, place: Placement, owner: number) => {
    // Spray blossoms are a few millimetres on screen: they get a coarse mesh and a single
    // sphere for a centre, because the shader's grain carries them at that size.
    const tiny = place.size < 0.3;
    const detail = Math.min(1, 0.35 + place.size);
    const cols = tiny ? 5 : Math.max(6, Math.round(13 * detail));
    const rows = tiny ? 7 : Math.max(8, Math.round(18 * detail));
    if (kind.sepals && !tiny) {
      const back: Placement = {
        ...place,
        at: add(place.at, scale(place.axes[2], -0.03 * place.size)),
      };
      const sepalSpec: FlatSpec = {
        width: kind.discR * 0.55,
        rise: [-25, -75, -115],
        cup: 0.3,
        ruffle: 0.004,
        notch: 0,
        baseR: kind.discR * 0.4,
        pointiness: 0.9,
      };
      for (let i = 0; i < 6; i++) {
        grid(flatPetal(i * 60 + 30, sepalSpec, rand), PART.calyx, 6, 10, back, owner);
      }
    }
    for (let i = 0; i < kind.petals; i++) {
      const angle = (i * 360) / kind.petals + rand() * 6;
      grid(flatPetal(angle, kind.petal, rand), PART.petal, cols, rows, place, owner);
    }
    if (tiny) {
      grid(sphereAt([0, 0, kind.discDome * 0.6], kind.discR * 0.85), PART.disc, 8, 6, place, owner);
      return;
    }
    grid(disc(kind.discR, kind.discDome), PART.disc, 20, 8, place, owner);
    // Tiny floret tips standing on the dome, so the centre reads granular up close.
    for (let i = 0; i < kind.florets; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * kind.discR * 0.82;
      const c: Vec3 = [
        r * Math.cos(a),
        r * Math.sin(a),
        kind.discDome * (1 - (r / kind.discR) ** 2) + 0.012,
      ];
      grid(sphereAt(c, 0.02 + 0.012 * rand()), PART.disc, 6, 5, place, owner);
    }
  };

  const COSMOS: FlatKind = {
    petals: 8,
    petal: {
      width: 0.44,
      rise: [30, 8, -6],
      cup: 0.38,
      ruffle: 0.01,
      notch: 0.07,
      baseR: 0.08,
      pointiness: 0.05,
    },
    discR: 0.15,
    discDome: 0.07,
    florets: 14,
    sepals: true,
  };
  const DAISY: FlatKind = {
    petals: 15,
    petal: {
      width: 0.13,
      rise: [28, 6, -14],
      cup: 0.22,
      ruffle: 0.005,
      notch: 0,
      baseR: 0.12,
      pointiness: 0.3,
    },
    discR: 0.17,
    discDome: 0.085,
    florets: 16,
    sepals: true,
  };
  const WILD: FlatKind = {
    petals: 5,
    petal: {
      width: 0.4,
      rise: [36, 14, -4],
      cup: 0.4,
      ruffle: 0.008,
      notch: 0,
      baseR: 0.06,
      pointiness: 0.1,
    },
    discR: 0.1,
    discDome: 0.05,
    florets: 6,
    sepals: false,
  };
  const BREATH: FlatKind = {
    petals: 5,
    petal: {
      width: 0.42,
      rise: [44, 20, 2],
      cup: 0.5,
      ruffle: 0.004,
      notch: 0,
      baseR: 0.05,
      pointiness: 0.1,
    },
    discR: 0.07,
    discDome: 0.03,
    florets: 0,
    sepals: false,
  };

  // --- Stemmed flowers -------------------------------------------------------
  const rootFor = (head: Vec3): Vec3 => [
    head[0] * 0.55 + (rand() - 0.5) * 0.5,
    ROOT_Y,
    head[2] - 0.3,
  ];

  const addStem = (head: Vec3, facing: Vec3, thin: number, leaves: number, leafScale: number) => {
    const k = stems.length;
    const curve = stemCurve(rootFor(head), head, facing);
    stems.push({ curve, leaves, leafScale });
    grid(
      tube(curve, (s) => stemRadius(s) * thin),
      PART.stem,
      7,
      40,
      ROOTED,
      k,
    );
    return k;
  };

  // Every flower head, as a keep-out SLAB: its centre, its radius, and the way it
  // faces. A leaf may pass BEHIND a flower — that reads as natural layering — but it
  // may not enter the slab in front of and around the face, which is what poking
  // through a flower actually is. Leaves are tested against these before they are
  // added (below) and turned, shortened, or dropped if they would enter.
  const heads: Array<{ c: Vec3; r: number; f: Vec3 }> = [];
  // Where each flower head's surface sits in the vertex list, and each spray twig's,
  // so twigs whose blossoms grow into a flower can be taken out once the garden is
  // built (see pruneTwigs at the end).
  const headRanges: Array<[number, number]> = [];
  const twigRanges: Array<{ start: number; own: number; end: number }> = [];

  const lilyAt = (
    head: Vec3,
    facing: Vec3,
    roll: number,
    size: number,
    color: number,
    style: LilyStyle,
    leaves: number,
  ) => {
    const f = normalize(facing);
    const k = addStem(head, f, lerp(0.7, 1, size), leaves, lerp(0.6, 1, size));
    heads.push({ c: head, r: size * 1.02, f });
    const start = vertices.length;
    lily(style, { at: head, axes: orient(f, roll), size, color }, k);
    headRanges.push([start, vertices.length]);
  };

  const flatAt = (
    kind: FlatKind,
    head: Vec3,
    facing: Vec3,
    roll: number,
    size: number,
    color: number,
    leaves: number,
  ) => {
    const f = normalize(facing);
    const k = addStem(head, f, 0.55, leaves, 0.55);
    heads.push({ c: head, r: size * 1.05, f });
    const start = vertices.length;
    flatFlower(kind, { at: head, axes: orient(f, roll), size, color }, k);
    headRanges.push([start, vertices.length]);
  };

  const budAt = (base: Vec3, axisIn: Vec3, len: number, leaves: number) => {
    const axis = normalize(axisIn);
    const k = stems.length;
    const curve = stemCurve(rootFor(base), base, axis);
    stems.push({ curve, leaves, leafScale: 0.9 });
    heads.push({ c: add(base, scale(axis, len * 0.55)), r: len * 0.5, f: axis });
    grid(tube(curve, stemRadius), PART.stem, 7, 36, ROOTED, k);
    const start = vertices.length;
    grid(bud(base, axis, len), PART.bud, 24, 26, { ...ROOTED, color: COLOR.lily }, k);
    headRanges.push([start, vertices.length]);
  };

  // --- Branching sprays: baby's breath and wildflower clusters ---------------
  const branch = (
    from: Vec3,
    dir: Vec3,
    len: number,
    depth: number,
    owner: number,
    tip: (at: Vec3, dir: Vec3) => void,
  ) => {
    const end = add(from, scale(dir, len));
    const range = { start: vertices.length, own: 0, end: 0 };
    twigRanges.push(range);
    grid(tube(line(from, end), constant(0.006)), PART.stem, 4, 6, ROOTED, owner);
    if (depth === 0) {
      tip(end, dir);
      range.own = range.end = vertices.length;
      return;
    }
    range.own = vertices.length;
    const kids = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < kids; i++) {
      const next = normalize(
        add(dir, [(rand() - 0.5) * 0.9, (rand() - 0.35) * 0.7, (rand() - 0.5) * 0.7]),
      );
      branch(end, next, len * (0.62 + 0.25 * rand()), depth - 1, owner, tip);
    }
    range.end = vertices.length;
  };

  const sprayAt = (
    centre: Vec3,
    kind: FlatKind,
    color: number,
    size: number,
    branches: number,
    budShare: number,
  ) => {
    const k = stems.length;
    const curve = stemCurve(rootFor(centre), centre, normalize([0, 0.5, 0.6]));
    stems.push({ curve, leaves: 3, leafScale: 0.5 });
    heads.push({ c: centre, r: size * 1.6, f: normalize([0, 0.3, 1]) });
    const sprayStart = vertices.length;
    grid(
      tube(curve, (s) => stemRadius(s) * 0.5),
      PART.stem,
      6,
      32,
      ROOTED,
      k,
    );
    for (let i = 0; i < branches; i++) {
      const dir = normalize([
        (rand() - 0.5) * 1.5,
        0.55 + rand() * 0.6,
        (rand() - 0.5) * 0.9 + 0.25,
      ]);
      branch(centre, dir, 0.34 + 0.22 * rand(), 2, k, (at, out) => {
        if (rand() < budShare) {
          grid(
            sphereAt([0, 0, 0], size * 0.16),
            PART.bud,
            7,
            6,
            { at, axes: ROOTED.axes, size: 1, color },
            k,
          );
        } else {
          const facing = normalize(add(out, [0, 0.3, 0.65]));
          flatFlower(
            kind,
            { at, axes: orient(facing, rand() * 60), size: size * (0.8 + 0.45 * rand()), color },
            k,
          );
        }
      });
    }
    restBehindGlass(sprayStart, centre[2]);
  };

  // Twigs leaning toward the viewer could carry a blossom straight through the pane,
  // where it read sharp whatever the wind did. Squash the spray's depth in front of its
  // centre so its frontmost point rests just behind the glass: the wind then presses
  // it on and draws it off again. Linear in z, so every twig stays joined.
  const restBehindGlass = (start: number, centreZ: number) => {
    const F = VERTEX_FLOATS;
    let front = -Infinity;
    for (let i = start; i < vertices.length; i += F) front = Math.max(front, vertices[i + 2]!);
    if (front <= SPRAY_REST_Z || front <= centreZ) return;
    const squash = (SPRAY_REST_Z - centreZ) / (front - centreZ);
    for (let i = start; i < vertices.length; i += F) {
      const z = vertices[i + 2]!;
      if (z > centreZ) vertices[i + 2] = centreZ + (z - centreZ) * squash;
    }
  };

  if (scene === 'hero') {
    // One hero lily, large and three-quarter turned, with a bud and its own foliage —
    // the single-flower validation scene from the brief, at /hero.
    lilyAt([0.1, 0.55, -0.35], [0.32, 0.18, 0.93], 18, 1.65, COLOR.lily, LILY_STYLES.trumpet, 6);
    budAt([0.95, 1.35, -0.8], [0.2, 1, 0.15], 0.8, 4);
    flatAt(COSMOS, [-1.05, -0.75, -0.6], [-0.35, 0.05, 0.94], 12, 0.8, COLOR.cosmos, 3);
  } else if (scene === 'garden') {
    // ===========================================================================
    // Composition. Portrait garden: tall flowers up top, medium through the middle,
    // the largest low; small flowers and sprays fill the gaps; the top-left stays
    // open. A few heads sit past the frame edges (x beyond ±1.55, y beyond the top).
    // Heads with z ≳ 0.25 lean toward the viewer on purpose: in glass mode they (or
    // their front blossoms, for sprays) press against the glass and read sharp, while
    // the heads left at negative z stay deep and dissolve into the pane.
    // ===========================================================================
    // Tall, upper section
    lilyAt([-0.55, 2.15, 0.5], [-0.35, 0.35, 0.87], 14, 1.0, COLOR.lily, LILY_STYLES.trumpet, 7);
    lilyAt([0.55, 1.95, 0.35], [0.4, 0.42, 0.8], 30, 0.85, COLOR.lily, LILY_STYLES.trumpet, 6);
    budAt([0.68, 2.5, -0.85], [0.15, 1, 0.15], 0.72, 6);
    sprayAt([1.1, 2.55, 0.3], BREATH, COLOR.breath, 0.13, 6, 0.35);

    // Middle band
    lilyAt([-1.08, 0.78, 0.45], [-0.55, -0.02, 0.83], 40, 1.05, COLOR.lily, LILY_STYLES.trumpet, 7);
    lilyAt([0.98, 0.95, 0.3], [0.45, 0.15, 0.88], 22, 0.95, COLOR.lily, LILY_STYLES.star, 6);
    // A lily with purple wildflowers around it, where a pink cosmos used to sit.
    lilyAt([-0.68, -0.12, 0.5], [-0.3, 0.12, 0.95], 20, 0.8, COLOR.lily, LILY_STYLES.trumpet, 4);
    sprayAt([-0.08, 0.3, 0.05], WILD, COLOR.wild, 0.2, 4, 0);
    flatAt(DAISY, [0.08, 1.32, 0.55], [0.05, 0.3, 0.95], 0, 0.42, COLOR.daisy, 2);
    flatAt(COSMOS, [1.3, 0.08, -1.05], [0.5, 0.1, 0.85], 48, 0.45, COLOR.cosmos, 2);
    lilyAt(
      [-1.3, -0.55, -0.95],
      [-0.6, 0.05, 0.78],
      18,
      0.6,
      COLOR.pinkLily,
      LILY_STYLES.trumpet,
      5,
    );
    sprayAt([1.38, 1.72, 0.3], WILD, COLOR.wild, 0.22, 5, 0);
    sprayAt([-1.52, 0.18, 0.25], BREATH, COLOR.breath, 0.12, 5, 0.3);

    // Lower section: the largest flowers, forward
    lilyAt([0.74, -1.38, 0.24], [0.35, -0.05, 0.93], 25, 1.18, COLOR.pinkLily, LILY_STYLES.star, 7);
    // Same pairing low on the left: a pink lily with purple wildflowers, no cosmos.
    lilyAt([-1.0, -1.95, 0.42], [-0.4, -0.15, 0.9], 33, 0.85, COLOR.pinkLily, LILY_STYLES.star, 4);
    sprayAt([-0.42, -2.28, 0.18], WILD, COLOR.wild, 0.18, 4, 0);
    flatAt(DAISY, [0.98, -2.08, -0.3], [0.3, -0.1, 0.95], 15, 0.48, COLOR.daisy, 2);
    flatAt(DAISY, [-1.5, -1.18, -0.85], [-0.55, 0, 0.83], 0, 0.36, COLOR.daisy, 2);
    budAt([1.48, -1.15, -0.6], [0.35, 0.9, 0.25], 0.6, 4);
    budAt([-1.38, 1.58, -1.05], [-0.2, 1, 0.12], 0.55, 5);
    sprayAt([0.22, -0.68, 0.25], WILD, COLOR.wild, 0.2, 4, 0);
    sprayAt([-0.5, -1.55, 0.3], WILD, COLOR.wild, 0.19, 4, 0);
    sprayAt([-0.12, -1.8, -1.25], BREATH, COLOR.breath, 0.11, 5, 0.35);
  } else {
    // The scenes in scenes.ts, from the same generators (sceneMeshes.ts).
    buildScene(scene, {
      rand,
      plant: (curve, options = {}) => {
        stems.push({ curve, leaves: options.leaves ?? 0, leafScale: options.leafScale ?? 1, spread: options.spread, give: options.give });
        return stems.length - 1;
      },
      grid,
      flatFlower,
      lily,
      kinds: { cosmos: COSMOS, daisy: DAISY, wild: WILD, breath: BREATH },
      addHead: (c, r, f) => heads.push({ c, r, f }),
      vertices,
    });
  }

  // Does a leaf surface enter any flower head's face slab? Sampled densely across
  // the blade, tip included — one point inside the slab rejects the placement.
  const leafHitsHead = (surface: Surface): boolean => {
    for (let ui = 0; ui <= 16; ui++) {
      const u = ui / 16;
      for (const v of [0, 0.25, 0.5, 0.75, 1]) {
        const p = surface(u, v).p;
        for (const h of heads) {
          const rel: Vec3 = [p[0] - h.c[0], p[1] - h.c[1], p[2] - h.c[2]];
          const along = rel[0] * h.f[0] + rel[1] * h.f[1] + rel[2] * h.f[2];
          if (along < -0.22 || along > 0.4) continue;
          const radial2 = rel[0] * rel[0] + rel[1] * rel[1] + rel[2] * rel[2] - along * along;
          const rr = h.r * 0.97;
          if (radial2 < rr * rr) return true;
        }
      }
    }
    return false;
  };

  // Leaves on every stem: golden-angle steps, longer low on the stem, shorter near the
  // head. Each leaf is kept out of every flower's face: if its blade would cross a
  // head, it is turned the other way, then shortened, then dropped if it still crosses.
  stems.forEach((stem, k) => {
    for (let i = 0; i < stem.leaves; i++) {
      const at = lerp(0.24, 0.8, (i + rand() * 0.6) / Math.max(stem.leaves, 1));
      const turn = k * 71 + i * 137.5;
      const len = lerp(1.05, 0.6, at) * (0.8 + 0.4 * rand()) * stem.leafScale;
      const width = (0.098 + 0.034 * rand()) * lerp(0.7, 1, stem.leafScale);
      // Try the natural placement first, then the other way, then progressively
      // shorter — a shorter leaf in a clear direction beats a dropped leaf, because
      // a stem stripped bare looks worse than a small leaf on it.
      const attempts = [
        { turn, length: len },
        { turn: turn + 140, length: len },
        { turn: turn + 280, length: len },
        { turn, length: len * 0.7 },
        { turn: turn + 140, length: len * 0.7 },
        { turn, length: len * 0.45 },
      ];
      let placed = false;
      for (const attempt of attempts) {
        const surface = leaf(stem.curve, { at, width, ...attempt }, rand);
        if (!leafHitsHead(surface)) {
          grid(surface, PART.leaf, 10, 28, ROOTED, k);
          placed = true;
          break;
        }
      }
      void placed;
    }
  });

  // The original garden's ground: broad leaves and the grass bed. The other scenes plant their own.
  if (scene === 'garden' || scene === 'hero') {
    // Broad foreground foliage along the bottom edge: based just below the frame's
    // bottom edge at their own depth, so the leaves grow out of the ground line.
    const foliage: Array<[Vec3, number, number]> = [
      [[-1.55, frameBottom(-0.1) - 0.04, -0.1], 55, 1.25],
      [[-0.85, frameBottom(0.15) - 0.04, 0.15], 80, 1.1],
      [[1.5, frameBottom(-0.05) - 0.04, -0.05], 125, 1.3],
      [[0.85, frameBottom(0.2) - 0.04, 0.2], 105, 1.05],
      [[0.05, frameBottom(-0.35) - 0.04, -0.35], 90, 0.95],
    ];
    for (const [base, turn, len] of foliage) {
      const k = stems.length;
      const curve = line(base, add(base, [0, 0.35, 0]));
      stems.push({ curve, leaves: 0, leafScale: 1 });
      grid(
        leaf(curve, { at: 1, turn, length: len, width: 0.15, rise: 0.75, arch: 0.3 }, rand),
        PART.leaf,
        12,
        30,
        ROOTED,
        k,
      );
    }

    // The ground bed: grass in loose CLUMPS across three depth layers — soft
    // background, overlapping middle, sharper foreground — rooted on the ground
    // line in front of the stem bases so every stem disappears into grass at the
    // bottom of the screen. Blades are mostly fine with occasional wider ones,
    // every one different in length, width, bend, twist and drift, plus short
    // young blades scattered between the clumps. Built last, after every flower,
    // so its random calls can never shift anything else. The count stays modest:
    // the aim is believable blades, not density.
    const plantBlade = (x: number, z: number, len: number) => {
      const root: Vec3 = [x, frameBottom(z) - 0.06, z];
      const k = stems.length;
      stems.push({ curve: line(root, add(root, [0, len, 0])), leaves: 0, leafScale: 1, spread: 0 });
      // Front blades lean a little toward the viewer; the rest point anywhere.
      const heading = z > 0.15 ? Math.PI / 2 + (rand() - 0.5) * 1.7 : (rand() - 0.5) * Math.PI * 1.5;
      // Mostly fine blades; roughly one in four is a wider leaf-like blade.
      const width = rand() < 0.26 ? 0.03 + rand() * 0.02 : 0.015 + rand() * 0.016;
      grid(
        grassBlade(
          root,
          heading,
          len,
          width,
          0.18 + rand() * 0.45,
          (rand() - 0.5) * 1.0,
          (rand() - 0.5) * 0.24,
        ),
        PART.grass,
        4,
        20,
        ROOTED,
        k,
      );
    };
    // Rows: [z centre, z spread, clumps, blades per clump, length range]
    const grassRows: Array<[number, number, number, number, [number, number]]> = [
      [-0.55, 0.18, 8, 5, [0.95, 1.85]], // background: ghosts that blend into the air
      [0.02, 0.16, 10, 6, [0.8, 1.8]], // middle: soft but readable, naturally overlapping
      [0.38, 0.12, 8, 6, [0.9, 1.9]], // foreground: sharpest, some reach the pane
    ];
    // WEB PORT: the grass is not spread with the flowers (it would thin out); it is planted
    // GRASS_WIDTH times as wide, at the same density, so a wide screen's bottom edge is grass
    // all the way across. On a phone the extra blades lie outside the frame.
    for (const [zC, zSpread, clumpsIn, perClump, [lenLo, lenHi]] of grassRows) {
      const clumps = Math.round(clumpsIn * GRASS_WIDTH);
      for (let c = 0; c < clumps; c++) {
        const cx = (-1.72 + (c / Math.max(clumps - 1, 1)) * 3.44) * GRASS_WIDTH + (rand() - 0.5) * 0.34;
        const cz = zC + (rand() - 0.5) * zSpread;
        const blades = perClump + Math.floor(rand() * 3) - 1;
        for (let b = 0; b < blades; b++) {
          const x = cx + (rand() + rand() - 1) * 0.1;
          const z = cz + (rand() + rand() - 1) * 0.08;
          plantBlade(x, z, lenLo + (lenHi - lenLo) * rand() ** 1.2);
        }
      }
    }
    // Short young blades between the clumps.
    for (let i = 0; i < Math.round(24 * GRASS_WIDTH); i++) {
      const z = -0.8 + rand() * 1.25;
      plantBlade((-1.75 + rand() * 3.5) * GRASS_WIDTH, z, 0.35 + rand() * 0.45);
    }
    // Blades rooted just behind the pane, leaning onto it, so long stretches lie
    // pressed flat and crisp on the glass rather than only the odd tip. Last, so
    // nothing above shifts.
    const pressedClumps = Math.round(PRESSED_GRASS_CLUMPS * GRASS_WIDTH);
    for (let c = 0; c < pressedClumps; c++) {
      const cx = (-1.6 + (c / (pressedClumps - 1)) * 3.2) * GRASS_WIDTH + (rand() - 0.5) * 0.4;
      const blades = 2 + Math.floor(rand() * 3);
      for (let b = 0; b < blades; b++) {
        const x = cx + (rand() + rand() - 1) * 0.12;
        const z = 0.66 + rand() * 0.12;
        plantBlade(x, z, 0.55 + rand() * 0.75);
      }
    }
  }

  lastHeadVolumes = heads;
  const mesh = pruneTwigs(vertices, indices, headRanges, twigRanges);
  const F = VERTEX_FLOATS;
  for (let i = 0; i < mesh.vertices.length; i += F) {
    mesh.vertices[i] = mesh.vertices[i]! * SCENE_SCALE;
    mesh.vertices[i + 1] = ROOT_Y + (mesh.vertices[i + 1]! - ROOT_Y) * SCENE_SCALE;
    mesh.vertices[i + 13] = mesh.vertices[i + 13]! * SCENE_SCALE;
  }
  for (const h of heads) {
    h.c = [h.c[0] * SCENE_SCALE, ROOT_Y + (h.c[1] - ROOT_Y) * SCENE_SCALE, h.c[2]];
    h.r *= SCENE_SCALE;
  }
  return mesh;
}
