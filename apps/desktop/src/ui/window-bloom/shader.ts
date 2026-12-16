import { LOOK_INDEX } from './constants';
import { COLOR, GARDEN_ROOT, PART } from './geometry';
import { UNIFORM_STRUCT } from './uniforms';

// World space: the viewer stands at +z looking toward -z. The garden is lit by soft daylight
// from the upper left front, against a clean near-white backdrop.

/** Camera distance in front of the garden's z = 0 plane, in units. Larger flattens perspective. */
const CAMERA_Z = 6;
/** Half of the view's shorter side, in units, measured at z = 0. */
const VIEW_HALF = 1.75;
/** World height the camera centres on. */
const CENTER_Y = -0.15;
// WEB PORT: framing for screens wider than the phone this was made for. The original fits
// the shorter side to VIEW_HALF, which on a landscape screen crops everything below the
// flower heads (the grass is out of view) and leaves the garden a narrow column in the
// middle. Instead, the view keeps the ground line on its bottom edge and is never less
// than WIDE_HALF_Y tall, so grass, stems and the tallest flowers all show; and each plant
// is moved sideways (by its vertex's spread, see geometry.ts) to space the garden out over
// SPREAD_FILL of the width. On a phone (width / height up to VIEW_HALF / WIDE_HALF_Y) it
// frames exactly as before.
/** Aspect (width / height) of the phone frame the ground line was planted for. */
const PHONE_ASPECT = 0.46;
/** The depth whose ground line meets the bottom edge: the front grass row. */
const GROUND_Z = 0.38;
/** The ground line's height at GROUND_Z: the bottom edge of the phone frame there. */
const GROUND_Y = CENTER_Y - ((CAMERA_Z - GROUND_Z) * (VIEW_HALF / CAMERA_Z)) / PHONE_ASPECT;
/** Half the view's height at z = 0 on a wide screen, in units. */
const WIDE_HALF_Y = 3.0;
/** Share of a wide view's width the spread-out flowers reach across. */
const SPREAD_FILL = 0.8;
/** How fast the wind gusts and the flowers rock. 1 = slow and calm; higher is livelier. */
const WIND_PACE = 2.2;
/** Radians a flower tips at full sway. Stems are about 6 units long. */
const BEND = 0.16;
const ROOTS = `vec3f(${GARDEN_ROOT.map((c) => c.toFixed(3)).join(', ')})`;
/** Texels per side of the key light's shadow map. */
export const SHADOW_SIZE = 1024;
/** Half the width of the shadow map, in units, centred on the flower cluster. */
const SHADOW_RADIUS = 3.4;
/** Shadow map depth offset that stops petals shadowing themselves through their own pleats. */
const SHADOW_BIAS = 0.004;
/** Texels between shadow taps. Wider spreads soften shadow edges further. */
const SHADOW_SPREAD = 3;
/**
 * Texels between the shadow gathers, set so their filter spreads exactly as wide (same
 * variance) as a 5×5 grid of single taps SHADOW_SPREAD apart: the old filter's softness.
 */
const GATHER_SPREAD = Math.sqrt((6 * SHADOW_SPREAD * SHADOW_SPREAD - 0.75) / 2);
/** Light left in a full shadow, 0–1. Daylight scatters, so shadows stay soft and lifted. */
const SHADOW_FLOOR = 0.62;
/** The final colour grade. exposure: overall brightness. contrast: 0 flat, 1 a strong S-curve. saturation: 1 unchanged. */
const GRADE = { exposure: 1.06, contrast: 0.3, saturation: 1.1 };
/**
 * World z of the frosted-glass plane in glass mode: it sits just in front of the front
 * flowers' faces (z ≈ 0.9), so they press against it and read sharp; everything else
 * sits behind it and softens with distance.
 */
const GLASS_Z = 0.92;
/** Distance behind the glass of the garden's farthest flowers, measured from the mesh (~2.0). They take the full maxBlur. */
const FAR_DISTANCE = 2.0;
/** Depth right behind the glass that takes no blur at all: a flower touching the pane is never a perfectly flat plane, so its whole face needs room to stay clear. */
const CLEAR_DEPTH = 0.035;
/** World z flowers flatten onto when the wind pushes them into the pane, a touch past GLASS_Z like the grass's press. */
const PRESS_Z = 0.935;
/** Depth over which that press eases in, so contact is a soft landing, not a hard wall. */
const PRESS_SOFT = 0.05;
/** How steeply blur rises once a surface leaves the clear zone. Higher = soft sooner. */
const BLUR_RISE = 4.0;
/** Share of the depth range over which blur eases in past the clear zone. It was 0.03, so a petal lifting off the pane went from sharp to clearly blurred in a blink; wider, it softens gradually. */
const BLUR_EASE_IN = 0.1;
/** The glass pass's own grade, applied after its gamma step: bright and gentle, so the garden's colours survive the milk. */
const GLASS_GRADE = { exposure: 1.04, contrast: 0.28, saturation: 1.04 };
/** Points across one square of the glass's woven grid. */
const CELL_SIZE = 6.0;
/** Points the relief shifts the view behind it at full texture. */
const BUMP_REFRACTION = 3.0;
/** Points across one soft patch of sheen on the glass. */
const SHEEN_SIZE = 260;
/** Linear RGB the sky is multiplied by where far stems, leaves and grass fade into it: a dim grey-green, so they recede as shadow, not white. */
const GREENERY_FADE = [0.42, 0.48, 0.45] as const;
/** Brightest greenery may be, as a fraction of the sky behind it, so stems and grass always read darker than their backdrop. */
const GREENERY_CEILING = 0.7;
/** The sky behind the glass at a screen row, linear: the glass colour low down, where the haze sits, giving way to the sky-top colour high up (both from the config, so a preset recolours the whole gradient). Shared by the glass backdrop and the milk far plants fade into, so they fade into the same colour that's behind them. */
const SKY_FN = /* wgsl */ `
fn skyAt(y: f32) -> vec3f {
  // Blended in display colour, then made linear: blending in linear light pulled the
  // whole gradient toward white, and the sky never reached full strength even at the
  // top, so the pane read milky however clear the glass settings were.
  let t = pow(clamp(1.0 - y / U.viewport.y, 0.0, 1.0), 1.1);
  return toLinear(mix(U.glassColor.rgb, U.skyTopColor.rgb, t));
}

// Integer hash and value noise for the backdrop, named apart from each shader's own.
fn bgHash(p: vec2f) -> f32 {
  let q = vec2u(vec2i(floor(p)) + vec2i(65536));
  var h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16u; h *= 2246822519u; h ^= h >> 13u; h *= 3266489917u; h ^= h >> 16u;
  return f32(h) / 4294967295.0;
}

fn bgNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let k = f * f * (3.0 - 2.0 * f);
  return mix(mix(bgHash(i), bgHash(i + vec2f(1.0, 0.0)), k.x),
    mix(bgHash(i + vec2f(0.0, 1.0)), bgHash(i + vec2f(1.0, 1.0)), k.x), k.y);
}

// What's behind the glass at a pixel, linear. With foliage 0 it's the sky gradient alone.
// With foliage, a calm, deep tone rises from the bottom of the frame into the sky, like
// greenery far behind frosted glass: no texture, no shapes, no motion, so it never pulls
// the eye. Only one very wide, still swell keeps the edge from reading as a ruler-straight
// gradient. The corners sit a touch darker, so the pale flowers in the middle glow.
fn backdropAt(pos: vec2f) -> vec3f {
  if (u32(U.look + 0.5) == ${LOOK_INDEX.paper}u) { return paperAt(pos); }
  let sky = skyAt(pos.y);
  let amount = clamp(U.foliage, 0.0, 1.0);
  if (amount <= 0.0) { return sky; }
  let uv = pos / U.viewport.xy;
  let swell = (bgNoise(vec2f(pos.x / U.viewport.y * 1.4, 3.0)) - 0.5) * 0.18;
  let rise = smoothstep(0.2 + swell, 0.95, uv.y);
  let deep = toLinear(U.foliageColor.rgb);
  var color = mix(sky, deep, rise * amount);
  let d = uv - vec2f(0.5, 0.48);
  let vignette = 1.0 - 0.35 * amount * smoothstep(0.15, 0.75, dot(d, d) * 2.2);
  return color * vignette;
}

// Paper, linear: the background colour with a little tooth, a few fibres, faint clouding,
// and a gentle falloff toward the edges. Measured in points, so it keeps its grain at any
// resolution. The pressed scene's backdrop, and the print's paper.
fn paperAt(pos: vec2f) -> vec3f {
  let base = toLinear(U.backgroundColor.rgb);
  let p = pos / max(U.viewport.z, 0.5);
  let f1 = bgNoise(vec2f(p.x * 0.9, p.y * 0.06) + vec2f(13.0, 0.0));
  let f2 = bgNoise(vec2f(p.x * 0.07 + p.y * 0.05, p.y * 0.8) + vec2f(71.0, 5.0));
  let fibre = 0.5 * (smoothstep(0.62, 0.9, f1) + smoothstep(0.65, 0.92, f2));
  let tooth = bgNoise(p * 0.55) * 0.6 + bgNoise(p * 1.7 + vec2f(31.0, 9.0)) * 0.4;
  let cloud = bgNoise(p * 0.006 + vec2f(3.0, 0.0));
  var c = base * (0.965 + 0.05 * tooth + 0.035 * cloud) * (1.0 - 0.035 * fibre) + vec3f(0.006) * fibre;
  let uv = pos / U.viewport.xy - vec2f(0.5);
  c *= 1.0 - 0.12 * smoothstep(0.25, 0.8, length(uv * vec2f(1.0, 1.15)));
  return c;
}

// The frost itself, linear: what's behind the glass, lifted only slightly toward white,
// so far plants dissolve into the scene's own sky and green rather than into white.
fn milkAt(pos: vec2f) -> vec3f {
  let back = backdropAt(pos);
  return back + (vec3f(0.95, 0.96, 0.95) - back) * 0.15;
}

// How much of something at this distance behind the glass is veiled by frost, 0–0.8.
// Rises fast just past the pane and keeps rising, so every step back reads as one more
// layer of milk; touching the pane it's none.
fn veilAt(distance: f32) -> f32 {
  let d = max(distance - ${(CLEAR_DEPTH * 0.5).toFixed(3)}, 0.0);
  return (1.0 - exp(-d * 1.5)) * 0.8 * clamp(U.veil, 0.0, 1.0);
}
`;

const COMMON = /* wgsl */ `
${UNIFORM_STRUCT}
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler;
const TAU = 6.2831853;

// Colours arrive as sRGB hex; lighting and blending happen in linear light.
fn toLinear(c: vec3f) -> vec3f {
  return pow(c, vec3f(2.2));
}

// Black and white, by U.monochrome (0 colour, 1 fully mono). Weighted like black-and-white
// film through a yellow-orange filter — reds and greens count more, blue less — so the
// blue sky drops to a mid grey and the white flowers stand out against it; plain
// luminance turned pale petals and pale sky into one flat grey. An S-curve on top
// restores the contrast colour used to provide.
fn mono(c: vec3f) -> vec3f {
  let y = clamp(dot(c, vec3f(0.55, 0.4, 0.05)), 0.0, 1.0);
  // The scene is high-key, so contrast comes from deepening the mid-tones (the sky,
  // the haze, the leaves) while near-whites stay white, rather than an S-curve about
  // mid grey, which only lifted the pale sky further.
  let deep = pow(y, 1.6);
  let toned = mix(deep, deep * deep * (3.0 - 2.0 * deep), 0.25);
  return mix(c, vec3f(toned), clamp(U.monochrome, 0.0, 1.0));
}
${SKY_FN}
`;

export const SCENE_SHADER = /* wgsl */ `
${COMMON}
struct VertexIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) part: f32,
  @location(3) shade: f32,
  @location(4) across: f32,
  @location(5) occlusion: f32,
  @location(6) stem: f32,
  @location(7) give: f32,
  @location(8) color: f32,
  // WEB PORT: the plant's x, for spreading it out on wide screens.
  @location(9) spread: f32,
}

struct VertexOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) part: u32,
  @location(3) shade: f32,
  @location(4) across: f32,
  @location(5) occlusion: f32,
  @location(6) @interpolate(flat) color: u32,
  @location(7) seed: f32,
}

// 0–1: how hard the wind blows. Slow, uneven swells from a few unrelated sines, never periodic.
fn gust(t: f32) -> f32 {
  let n = 0.5 * sin(t * 0.21) + 0.3 * sin(t * 0.47 + 1.7) + 0.2 * sin(t * 0.83 + 4.1);
  return smoothstep(-0.9, 0.9, n);
}

// Each gust bends a stem back from the shared roots, and the flower rocks on it. The
// motion is one wind FIELD, sampled at the stem's anchor — a coordinate of where its
// flower sits (baked into the stem attribute by the geometry). Delay, rate and phase all
// vary smoothly with position, so two neighbouring flowers move almost together and a
// gust travels across the garden. They used to be derived from the stem's creation
// index instead: unrelated frequencies and phases per stem, so neighbours regularly
// swung in opposite directions and passed through each other. The gust shape, pace and
// amplitude are unchanged. Returns radians: x tips forward (+) or back (-), y sideways.
fn bend(field: f32, time: f32) -> vec2f {
  let t = time * ${WIND_PACE};
  let g = gust(t - field * 1.1);
  // One shared rocking rate for the whole garden: any per-stem rate difference, even a
  // smooth one, accumulates phase drift without bound until neighbours are opposite.
  // Only the phase and the gust delay vary with position — bounded offsets that never grow.
  let rate = 1.25;
  let phase = field * 1.4;
  let rock = (0.4 + 0.6 * g) * sin(t * rate + phase);
  let depth = 0.35 * rock - 0.6 * g + 0.2;
  // Sideways: the flowers rock left and right on their own slower beat, and the gusts
  // themselves come from a direction that drifts slowly, so the whole garden leans one
  // way for a while, then the other. It used to be scaled to a twelfth of the
  // back-and-forth, so the garden only ever tipped toward and away from the glass.
  let rockSide = (0.35 + 0.65 * g) * sin(t * rate * 0.71 + phase * 1.3);
  let lean = g * sin(t * 0.09 + field * 0.3);
  let side = 0.55 * rockSide + 0.45 * lean;
  return U.sway * ${BEND.toFixed(3)} * vec2f(depth, 0.8 * side);
}

fn windAt(v: VertexIn, t: f32) -> vec2f {
  return bend(v.stem, t) * v.give;
}

// Grass does not ride the flowers' root rotation — a blade rotated about the
// garden root moves like a stiff rod. Each blade bends along its own length:
// the root stays, displacement grows with the square of the height along the
// blade, and the blade tip drops a little as it bends so it never stretches.
// The motion is mostly FRONT TO BACK — a wave whose phase travels in z, so it
// rolls through the bed toward the glass — with a smaller sideways sway and a
// faint fast tremble at the very tip. Every blade takes its phase, speed and
// amplitude from a hash of its own anchor, so neighbours are close but never
// synchronised, and the whole thing stays calm: this is a still garden behind
// glass, not a windy field.
fn grassOffsetU(v: VertexIn, t: f32, uIn: f32) -> vec3f {
  let u = clamp(uIn, 0.0, 1.0);
  let w = u * u;
  let hash = fract(sin(v.stem * 127.1) * 43758.5453);
  let hash2 = fract(sin(v.stem * 311.7) * 12543.123);
  let speed = 0.82 + 0.36 * hash;
  let amp = 0.72 + 0.56 * hash2;
  let phase = v.stem * 3.1 + hash * 6.2831;
  let pace = t * ${WIND_PACE.toFixed(1)} * speed;
  let g = gust(pace * 0.85 - v.position.z * 0.9 - v.position.x * 0.25);
  let wave = sin(pace * 1.3 + phase - v.position.z * 1.9 - v.position.x * 0.35);
  let strength = U.sway * amp;
  var disp = vec3f(0.0);
  disp.z = (0.15 * g + 0.10 * wave) * strength * w;
  disp.x = (0.05 * g + 0.05 * sin(pace * 1.05 + phase * 1.3 - v.position.z * 1.4)) * strength * w;
  // Secondary motion: a faint tremble that lives only at the tip.
  disp.x += 0.02 * sin(t * 3.1 * speed + phase * 2.0 + u * 3.0) * strength * u * u * u;
  // Near the pane the forward push is damped (a pressed tip slides and lifts
  // rather than pushing through); backward is free.
  let press = smoothstep(0.70, 0.92, v.position.z);
  if (disp.z > 0.0) { disp.z *= 1.0 - 0.85 * press; }
  // Length preservation: the tip drops as it displaces.
  disp.y = -0.3 * length(disp.xz) * (0.4 + 0.6 * u);
  return disp;
}

fn grassOffset(v: VertexIn, t: f32) -> vec3f {
  return grassOffsetU(v, t, v.shade);
}

/** Parts that bend along their own length by their give (see place). */
fn bends(part: f32) -> bool {
  let p = u32(part);
  return p == ${PART.kelp}u || p == ${PART.coral}u;
}

// Turns p about the garden's roots: first forward or back, then sideways.
fn bent(p: vec3f, angle: vec2f) -> vec3f {
  let cx = cos(angle.x); let sx = sin(angle.x);
  let cz = cos(angle.y); let sz = sin(angle.y);
  let a = vec3f(p.x, cx * p.y - sx * p.z, sx * p.y + cx * p.z);
  return vec3f(cz * a.x - sz * a.y, sz * a.x + cz * a.y, a.z);
}

// Petals flutter a little on their own; leaves and grass tremble at their tips and edges.
fn flutter(v: VertexIn, t: f32) -> vec3f {
  let part = u32(v.part);
  if (part == ${PART.petal}u) {
    let phase = t * (2.1 + 0.3 * v.stem) + v.stem * 1.9 + v.position.x * 3.0 + v.position.y * 2.0;
    return v.normal * (U.sway * 0.016 * v.shade * v.shade * sin(phase));
  }
  if (part == ${PART.leaf}u) {
    let phase = t * 2.7 + v.stem * 2.2 + v.across * 1.5 + v.position.y * 1.5;
    return v.normal * (U.sway * 0.010 * v.shade * sin(phase));
  }
  return vec3f(0.0);
}

// t is playback time; the wind runs on its own clock, scaled by windSpeed.
// WEB PORT: the view for this canvas's shape: half width and half height at z = 0, the
// height it centres on, and how far plants are spread apart (1 = as authored).
fn framing() -> vec4f {
  let aspect = U.viewport.x / max(U.viewport.y, 1.0);
  let halfY = max(${VIEW_HALF.toFixed(3)} / aspect, ${WIDE_HALF_Y.toFixed(3)});
  let halfX = halfY * aspect;
  let centerY = ${GROUND_Y.toFixed(4)} + halfY * ${((CAMERA_Z - GROUND_Z) / CAMERA_Z).toFixed(4)};
  let spread = max(1.0, halfX / ${VIEW_HALF.toFixed(3)} * ${SPREAD_FILL.toFixed(3)});
  return vec4f(halfX, halfY, centerY, spread);
}

fn place(v: VertexIn, time: f32) -> vec3f {
  let t = time * max(U.windSpeed, 0.0);
  if (u32(v.part) == ${PART.grass}u) {
    return v.position + grassOffset(v, t);
  }
  // Kelp, sea grass, tentacles and coral bend along their own length like grass, as far as
  // their give says (0 = still), and spread with their plant.
  if (bends(v.part)) {
    var bentP = v.position + grassOffset(v, t) * v.give;
    bentP.x += v.spread * (framing().w - 1.0);
    return bentP;
  }
  let angle = windAt(v, t);
  var p = ${ROOTS} + bent(v.position - ${ROOTS}, angle) + flutter(v, t);
  // A flower the wind pushes forward meets the pane and spreads flat on it, rather than
  // passing through; as the gust eases it lifts off and softens into the frost.
  let knee = ${(PRESS_Z - PRESS_SOFT).toFixed(3)};
  if (p.z > knee) {
    p.z = ${PRESS_Z.toFixed(3)} - ${PRESS_SOFT.toFixed(3)} * exp(-(p.z - knee) / ${PRESS_SOFT.toFixed(3)});
  }
  // WEB PORT: the whole plant moves sideways together, so nothing is stretched.
  p.x += v.spread * (framing().w - 1.0);
  return p;
}

// The key light: soft daylight from the upper left front. Points toward the light.
// sunShift moves it across: from the upper left (0, as tuned), over the top, to the upper right (1).
fn keyLight() -> vec3f {
  let side = 1.0 - 2.0 * clamp(U.sunShift, 0.0, 1.0);
  return normalize(vec3f(-0.38 * side, 0.72 + 0.25 * (1.0 - abs(side)), 0.58));
}

// Position in the key light's view, centred on the cluster: x, y across the beam, z toward it.
fn lightSpace(p: vec3f) -> vec3f {
  let key = keyLight();
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), key));
  let up = cross(key, right);
  let d = p - vec3f(0.0, -0.2, -0.7);
  // WEB PORT: grown with the spread, so the spread-out garden stays inside the map.
  return vec3f(dot(d, right), dot(d, up), dot(d, key)) / (${SHADOW_RADIUS.toFixed(3)} * framing().w);
}

/** Shadow pass: the garden as the key light sees it, depth only. */
@vertex
fn shadow(v: VertexIn) -> @builtin(position) vec4f {
  let l = lightSpace(place(v, U.time));
  return vec4f(l.xy, 0.5 - 0.5 * l.z, 1.0);
}

@vertex
fn vs(v: VertexIn) -> VertexOut {
  let t = U.time;
  let world = place(v, t);
  let fromCamera = ${CAMERA_Z} - world.z;
  // WEB PORT: framed by framing() rather than by the shorter side alone.
  let view = framing();
  var out: VertexOut;
  out.clip = vec4f(
    world.x * ${CAMERA_Z}.0 / view.x,
    (world.y - view.z) * ${CAMERA_Z}.0 / view.y,
    (fromCamera - 0.1) / 20.0 * fromCamera,
    fromCamera,
  );
  out.world = world;
  if (u32(v.part) == ${PART.grass}u) {
    // Tilt the normal by the local slope of the bend so light moves along the
    // blade as it waves.
    let e = 0.06;
    let slope =
      (grassOffsetU(v, t, v.shade + e) - grassOffsetU(v, t, v.shade - e)) / (2.0 * e);
    out.normal = bent(v.normal, vec2f(slope.y * 0.14, -slope.x * 0.14));
  } else if (bends(v.part)) {
    let e = 0.06;
    let slope =
      (grassOffsetU(v, t, v.shade + e) - grassOffsetU(v, t, v.shade - e)) / (2.0 * e) * v.give;
    out.normal = bent(v.normal, vec2f(slope.y * 0.14, -slope.x * 0.14));
  } else {
    out.normal = bent(v.normal, windAt(v, t));
  }
  out.color = u32(v.color);
  out.part = u32(v.part);
  out.seed = v.stem;
  out.shade = v.shade;
  out.across = v.across;
  out.occlusion = v.occlusion;
  return out;
}

fn hash21(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

// Smooth value noise, roughly 0–1.
fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let k = f * f * (3.0 - 2.0 * f);
  let h = vec4f(
    hash21(i), hash21(i + vec2f(1.0, 0.0)), hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)),
  );
  return mix(mix(h.x, h.y, k.x), mix(h.z, h.w, k.x), k.y);
}

struct Material {
  albedo: vec3f,
  /** How much light soaks into and through the surface. Petals are waxy and thick. */
  translucency: f32,
  /** Strength of the waxy highlight. */
  specular: f32,
  /** Soft glow at grazing angles: pollen on anthers, a bloom on buds. */
  sheen: f32,
  /** How far light wraps around the surface, per unit of translucency. */
  wrap: f32,
}

fn petalTint(color: u32) -> vec3f {
  switch color {
    case ${COLOR.cosmos}u: { return toLinear(U.cosmosColor.rgb); }
    case ${COLOR.daisy}u: { return toLinear(U.daisyColor.rgb); }
    case ${COLOR.wild}u: { return toLinear(U.wildColor.rgb); }
    case ${COLOR.breath}u: { return toLinear(U.breathColor.rgb); }
    case ${COLOR.pinkLily}u: { return toLinear(U.pinkLilyColor.rgb); }
    case ${COLOR.snowdropOuter}u, ${COLOR.snowdropInner}u: { return toLinear(U.daisyColor.rgb); }
    default: { return toLinear(U.lilyColor.rgb); }
  }
}

// Petal colour: a species gradient over a shared vein and mottle structure. shade runs
// base → tip, across runs edge → edge (0 at the midrib).
fn petal(shade: f32, across: f32, tint: u32) -> Material {
  var color = petalTint(tint);
  let throat = toLinear(U.throatColor.rgb);
  // Fine parallel veins running the petal's length.
  let veinWave = across * 40.0 + 0.6 * sin(shade * 5.0);
  let vein = pow(abs(cos(veinWave)), 26.0);
  // Soft mottling, so no petal is one flat colour.
  let mottle = valueNoise(vec2f(across * 4.0, shade * 7.0));
  if (tint == ${COLOR.lily}u) {
    // White Oriental lily, the spotted type in the reference photo (a true 'Casa Blanca'
    // is spotless; this flower is not). The throat is six narrow nectary furrows, one
    // down each tepal's centre — kept small and deep, so from the front they merge into
    // a little green star instead of a painted yellow disc.
    // The floral tube and the very base of each tepal are green-white all the way
    // across, so the tube under the flower reads as a soft green cylinder into the stem.
    color = mix(color, throat, 0.6 * (1.0 - smoothstep(0.02, 0.15, shade)));
    let nectary = exp(-pow(across / 0.16, 2.0)) * (1.0 - smoothstep(0.10, 0.30, shade));
    color = mix(color, throat, 0.75 * nectary);
    // A pale green-yellow ray washes up the midrib, narrowing as it fades by mid-length.
    let ray = exp(-pow(across / 0.30, 2.0)) * (1.0 - smoothstep(0.25, 0.55, shade));
    color = mix(color, throat, 0.26 * ray);
    // Papillae: raised pink-maroon speckles, elongated along the veins, gathered in the
    // basal half either side of the midrib and thinning as they leave the throat. The
    // noise cells are stretched along the petal's length, so the spots are too.
    let speckleMask =
      (1.0 - smoothstep(0.12, 0.52, shade)) *
      smoothstep(0.02, 0.10, abs(across)) *
      (1.0 - smoothstep(0.55, 0.95, abs(across)));
    let speckles = step(0.86, valueNoise(vec2f(across * 20.0, shade * 9.0)));
    color = mix(color, vec3f(0.36, 0.08, 0.13), speckles * speckleMask * 0.8);
    color *= 1.0 - 0.04 * vein;
  } else if (tint == ${COLOR.pinkLily}u) {
    // Blush deepens toward the edges and tip; faint speckles gather near the throat.
    color = mix(color * 0.94, color * 1.05, shade);
    color *= 1.0 - 0.10 * vein * shade;
    let speckle = step(0.93, valueNoise(vec2f(across * 16.0, shade * 16.0))) * (1.0 - smoothstep(0.1, 0.55, shade));
    color = mix(color, color * vec3f(0.82, 0.62, 0.66), speckle * 0.7);
  } else if (tint == ${COLOR.cosmos}u) {
    // Cosmos: almost white at the centre, full pink only past the middle, deeper at the tip.
    color = mix(vec3f(0.99), color, smoothstep(0.06, 0.45, shade));
    color *= 1.0 - 0.06 * smoothstep(0.7, 1.0, shade);
    color *= 1.0 - 0.09 * vein * shade;
  } else if (tint == ${COLOR.daisy}u) {
    color *= 0.965 + 0.035 * shade;
    color *= 1.0 - 0.035 * vein;
  } else if (tint == ${COLOR.snowdropOuter}u) {
    // Snowdrop outer tepal: pure white, faint green veins, green-white where it leaves the ovary.
    color = mix(color, throat, 0.35 * (1.0 - smoothstep(0.0, 0.18, shade)));
    color *= 1.0 - 0.05 * vein;
  } else if (tint == ${COLOR.snowdropInner}u) {
    // Inner tepal: the green inverted-V mark at its tip, either side of the notch.
    let mark = smoothstep(0.62, 0.78, shade) * (1.0 - smoothstep(0.93, 1.0, shade)) *
      smoothstep(0.05, 0.25, abs(across)) * (1.0 - smoothstep(0.75, 0.95, abs(across)));
    color = mix(color, toLinear(U.leafColor.rgb) * 1.2, 0.85 * mark);
    color = mix(color, throat, 0.3 * (1.0 - smoothstep(0.0, 0.25, shade)));
    color *= 1.0 - 0.06 * vein;
  } else if (tint == ${COLOR.wild}u) {
    // Purple wildflower: a pale heart around its centre, veins a deeper purple.
    color = mix(vec3f(0.96, 0.94, 0.99), color, smoothstep(0.04, 0.42, shade));
    color *= 1.0 - 0.12 * vein;
  } else {
    // Baby's breath: white, greening slightly at the cup.
    color = mix(color, throat, 0.25 * (1.0 - smoothstep(0.0, 0.35, shade)));
    color *= 1.0 - 0.03 * vein;
  }
  color *= 0.965 + 0.07 * mottle;
  // Thickness across the petal: the midrib spine is nearly opaque, the margins are
  // translucent membranes. Translucency follows it, so backlight glows at the edges
  // first and the midrib last — the order the eye checks in a real backlit petal.
  if (tint != ${COLOR.lily}u) { return Material(color, 0.55, 0.32, 0.18, 0.5); }
  let thickness = mix(0.45, 1.0, clamp(1.0 - pow(abs(across), 2.2), 0.06, 1.0));
  return Material(color, 0.78 * (1.15 - 0.7 * thickness), 0.32, 0.20, 0.65);
}

fn material(part: u32, shade: f32, across: f32, tint: u32, seed: f32) -> Material {
  // Greenery marked dry (dried grass, seed heads, bark) takes the dry colour.
  let green = select(toLinear(U.leafColor.rgb), toLinear(U.dryColor.rgb), tint == ${COLOR.dry}u);
  let throat = toLinear(U.throatColor.rgb);
  switch part {
    case ${PART.petal}u: { return petal(shade, across, tint); }
    case ${PART.filament}u, ${PART.pistil}u: {
      return Material(mix(throat, vec3f(1.0), 0.4), 0.35, 0.3, 0.1, 0.5);
    }
    case ${PART.anther}u: {
      // The white lily's ripe pollen is matte and granular, never a smooth plastic bean.
      var pollen = 1.0;
      if (tint == ${COLOR.lily}u) { pollen = 0.88 + 0.24 * valueNoise(vec2f(across * 6.0, shade * 26.0)); }
      return Material(toLinear(U.stamenColor.rgb) * pollen, 0.0, 0.05, 0.4, 0.5);
    }
    case ${PART.stigma}u: { return Material(throat * 0.85, 0.2, 0.5, 0.1, 0.5); }
    case ${PART.disc}u: {
      // A dome of tiny florets: each cell of the (radial, angular) grid hashes to its own
      // brightness, so the centre reads granular instead of smooth.
      var base = toLinear(U.centerColor.rgb);
      if (tint == ${COLOR.breath}u) { base = mix(throat, vec3f(1.0), 0.55); }
      if (tint == ${COLOR.wild}u) { base = mix(base, throat, 0.35); }
      let cell = vec2f(floor(shade * 7.0), floor((across * 0.5 + 0.5) * 28.0));
      let grain = 0.82 + 0.34 * hash21(cell);
      let rim = 1.0 - 0.28 * smoothstep(0.82, 1.0, shade);
      return Material(base * grain * rim, 0.1, 0.08, 0.15, 0.5);
    }
    case ${PART.bud}u: {
      // Green at the base, paling into its petal colour toward the tip.
      let tip = petalTint(tint);
      return Material(mix(green * 1.55, tip, 0.2 + 0.6 * shade), 0.3, 0.38, 0.25, 0.5);
    }
    case ${PART.leaf}u: {
      if (tint == ${COLOR.round}u) {
        // A round, peltate leaf: veins radiating from where the petiole meets it, a pale dot there.
        let ray = smoothstep(0.92, 1.0, cos(across * 3.14159 * 9.0)) * smoothstep(0.08, 0.3, shade) * (1.0 - smoothstep(0.75, 1.0, shade));
        var round = green * (1.05 - 0.15 * shade);
        round = mix(round, green * 1.5, 0.35 * ray + 0.5 * (1.0 - smoothstep(0.0, 0.08, shade)));
        round *= 0.95 + 0.1 * valueNoise(vec2f(across * 3.0, shade * 4.0));
        return Material(round, 0.25, 0.55, 0.12, 0.5);
      }
      // A pale midrib, fine secondary veins running diagonally off it, and broad tonal drift.
      let rib = exp(-pow(across / 0.07, 2.0));
      var color = green * (0.78 + 0.3 * smoothstep(0.0, 0.5, shade));
      color = mix(color, green * 1.5, 0.5 * rib);
      let secondary = smoothstep(0.965, 1.0, sin(shade * 120.0 - abs(across) * 46.0));
      color *= 1.0 - 0.055 * secondary * (1.0 - rib);
      color *= 0.94 + 0.12 * valueNoise(vec2f(across * 2.5, shade * 3.5));
      return Material(color, 0.25, 0.5, 0.12, 0.5);
    }
    case ${PART.grass}u: {
      // Soft natural greens, nothing neon: deeper and cooler inside the clump,
      // the leaf green through the body, a little pale yellow-green at the tip.
      // Each blade's tint and translucency vary subtly with its own hash, so
      // the bed is many close greens, not one flat colour.
      let hash = fract(sin(seed * 127.1) * 43758.5453);
      var color = mix(
        green * 0.72,
        mix(green * 1.06, throat * 0.9, 0.18),
        smoothstep(0.03, 0.9, shade),
      );
      color *= mix(vec3f(0.94, 1.0, 0.92), vec3f(1.05, 1.03, 0.96), hash);
      // A pale midrib and delicate lengthwise veins, kept faint.
      let rib = exp(-pow(across / 0.16, 2.0));
      color *= 1.0 + 0.15 * rib * (1.0 - 0.5 * shade);
      color *= 0.98 + 0.04 * sin(across * 22.0 + hash * 7.0);
      // A few blades catch a delicate highlight along one edge.
      color *= 1.0 + 0.12 * pow(abs(across), 6.0) * step(0.72, hash);
      // Subtle light transmission, varying blade to blade; gloss kept low.
      return Material(color, 0.24 + 0.16 * hash, 0.22, 0.12, 0.55);
    }
    case ${PART.calyx}u: {
      return Material(green * 1.08 * (0.85 + 0.3 * shade), 0.2, 0.4, 0.1, 0.5);
    }
    case ${PART.kelp}u: {
      // Kelp (colour 0): olive gold, paler and more translucent toward the tip, its surface
      // finely mottled. Sea grass (colour 1): greener.
      // Kelp: olive gold, paler and more translucent toward the surface; blades (colour 0)
      // with a darker midline and fine mottling, the stipe (2) a deeper brown, gas
      // bladders (3) glossy and golden. Sea grass (1): greener, with fine parallel veins.
      let kelp = toLinear(U.leafColor.rgb);
      if (tint == 1u) {
        var grass = mix(kelp, throat, 0.6) * (0.7 + 0.4 * smoothstep(0.0, 0.85, shade));
        grass *= 0.97 + 0.03 * sin(across * 26.0);
        return Material(grass, 0.45, 0.25, 0.12, 0.55);
      }
      if (tint == 2u) { return Material(kelp * vec3f(0.62, 0.55, 0.45), 0.2, 0.25, 0.1, 0.5); }
      if (tint == 3u) { return Material(kelp * vec3f(1.15, 1.02, 0.7), 0.5, 0.75, 0.3, 0.6); }
      var color = kelp * (0.7 + 0.42 * smoothstep(0.0, 1.0, shade));
      color *= 1.0 - 0.16 * exp(-pow(across / 0.1, 2.0));
      color *= 0.88 + 0.24 * valueNoise(vec2f(across * 4.0 + seed * 3.0, shade * 60.0));
      return Material(color, 0.7, 0.35, 0.15, 0.65);
    }
    case ${PART.berry}u: {
      // Glossy, with the dark dried calyx at its blossom end.
      let calyx = 1.0 - 0.75 * smoothstep(0.9, 0.97, shade);
      return Material(toLinear(U.accentColor.rgb) * (0.85 + 0.15 * shade) * calyx, 0.25, 1.0, 0.2, 0.4);
    }
    case ${PART.cap}u: {
      // Gills and stalk (colour 1): pale, finely ribbed. The cap: deeper at the crown,
      // lighter toward the rim, faintly speckled.
      // Gills (colour 1): pale, shadowed deep between them. Stalk (2): pale, finely fibrous.
      // Cap (0): darkest at the crown, paling to the margin, with fine radial streaks.
      let pale = toLinear(U.accent2Color.rgb);
      if (tint == 1u) {
        let gill = 0.7 + 0.3 * pow(abs(sin(across * 3.14159 * 46.0)), 0.5);
        return Material(pale * gill * 0.85, 0.3, 0.05, 0.1, 0.5);
      }
      if (tint == 2u) {
        let fibre = 0.9 + 0.1 * valueNoise(vec2f(across * 40.0, shade * 6.0));
        return Material(pale * fibre * (0.8 + 0.2 * shade), 0.35, 0.12, 0.25, 0.5);
      }
      let cap = toLinear(U.accentColor.rgb);
      var color = mix(cap * 0.62, mix(cap, pale, 0.35), smoothstep(0.05, 0.95, shade));
      color *= 0.93 + 0.1 * valueNoise(vec2f(across * 60.0, shade * 3.0));
      return Material(color, 0.25, 0.45, 0.2, 0.5);
    }
    case ${PART.stone}u: {
      let grit = valueNoise(vec2f(across * 9.0, shade * 7.0)) * 0.6 + valueNoise(vec2f(across * 31.0, shade * 23.0)) * 0.4;
      if (tint == 1u) {
        // A moss cushion: dense, deep green, lighter where the tips catch the light.
        let moss = toLinear(U.leafColor.rgb) * (0.5 + 0.4 * grit);
        return Material(mix(moss, throat * 0.6, 0.3 * grit), 0.1, 0.05, 0.4, 0.5);
      }
      if (tint == 2u) {
        // A snow bank: bright, softly translucent.
        return Material(toLinear(U.stoneColor.rgb) * (0.94 + 0.06 * grit), 0.35, 0.25, 0.25, 0.8);
      }
      return Material(toLinear(U.stoneColor.rgb) * (0.65 + 0.5 * grit), 0.0, 0.12, 0.05, 0.4);
    }
    case ${PART.coral}u: {
      // Coral and anemones, by colour: accent, blue-violet, orange, purple; each paling
      // toward its tips into the second accent.
      // The colour is a palette plus 8 × the part (sceneMeshes.ts CORAL): tentacles and
      // branches, an anemone's column, its oral disc.
      let palette = tint % 8u;
      let role = tint / 8u;
      var base = toLinear(U.accentColor.rgb);
      if (palette == 1u) { base = toLinear(U.pinkLilyColor.rgb); }
      if (palette == 2u) { base = toLinear(U.cosmosColor.rgb); }
      if (palette == 3u) { base = toLinear(U.wildColor.rgb); }
      let pale = toLinear(U.accent2Color.rgb);
      if (role == 1u) {
        // Column: vertical stripes, deeper toward the foot.
        let stripe = 0.82 + 0.18 * sin(across * 3.14159 * 16.0);
        return Material(base * stripe * (0.6 + 0.4 * smoothstep(0.0, 0.2, shade)), 0.3, 0.35, 0.2, 0.5);
      }
      if (role == 2u) {
        // Oral disc: radiating lines, a pale ring, the mouth dark in the middle.
        let ray = 0.75 + 0.25 * sin(across * 3.14159 * 24.0);
        let r = (shade - 0.2) / 0.08;
        var discColor = mix(base * 0.5, mix(base, pale, 0.45) * ray, smoothstep(0.1, 0.35, r));
        return Material(discColor, 0.4, 0.4, 0.2, 0.5);
      }
      // Tentacles and branches: translucent, paling toward the tip, the tip itself a pale bead.
      var color = mix(base * 0.8, mix(base, pale, 0.5), smoothstep(0.45, 0.95, shade));
      color = mix(color, pale, smoothstep(0.93, 0.99, shade));
      return Material(color, 0.65, 0.35, 0.3, 0.65);
    }
    case ${PART.succulent}u: {
      // A succulent's leaf: its colour, a waxy bloom (sheen), blushing at the tip.
      // A succulent's leaf: paler toward its base, blushing at the tip and along the edges,
      // under a powdery bloom that softens its highlight into a sheen.
      let base = petalTint(tint);
      var color = mix(base * 0.62, base * 0.85, smoothstep(0.0, 0.6, shade));
      let edge = smoothstep(0.75, 1.0, abs(across));
      color = mix(color, toLinear(U.accentColor.rgb) * 0.85, 0.55 * max(smoothstep(0.82, 1.0, shade), edge * 0.5));
      return Material(color, 0.3, 0.12, 0.15, 0.55);
    }
    default: {
      // Bark: the dry colour, darkened and rougher.
      if (tint == ${COLOR.dry}u) {
        // Bark: rough, with pale lenticels dotted along it.
        let bark = 0.8 + 0.2 * valueNoise(vec2f(shade * 60.0, across * 4.0));
        let lenticel = step(0.9, valueNoise(vec2f(shade * 140.0, across * 9.0)));
        return Material(green * vec3f(0.26, 0.22, 0.2) * bark * (1.0 + 0.6 * lenticel), 0.05, 0.12, 0.15, 0.5);
      }
      // Stems: a deeper green, faintly striped along their length.
      let stripe = 0.95 + 0.05 * valueNoise(vec2f(shade * 22.0, 0.0));
      return Material(green * 0.98 * stripe, 0.12, 0.22, 0.2, 0.5);
    }
  }
}

// Fitted ACES filmic curve: rolls off highlights instead of clipping them to flat colour.
fn filmic(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

fn grade(x: vec3f) -> vec3f {
  let curved = filmic(x * ${GRADE.exposure.toFixed(3)});
  let mixed = mix(vec3f(dot(curved, vec3f(0.333))), curved, ${GRADE.saturation.toFixed(3)});
  return mix(mixed, smoothstep(vec3f(0.0), vec3f(1.0), mixed), ${GRADE.contrast.toFixed(3)} * 0.35);
}

// Soft daylight: a wrapped key from the upper left front (light soaks a little way around
// waxy petals), a dim fill from the right, gentle ambient skylight, and light glowing
// through thin parts from behind. The key is shadow-mapped, so petals and leaves shade
// each other — the depth cue the first version lacked, which left it looking flat.

// How much key light reaches a point: SHADOW_FLOOR where another part blocks it, 1 in the
// open. Compared by hand: comparison samplers are missing on some Metal targets, such as
// the iOS simulator (the rule in the README). textureGather with a plain sampler reads the
// four depths around a point in one fetch, so a 3×3 grid of gathers tests 36 depths in 9
// fetches; the old 5×5 grid of single loads tested 25 in 25. The gathers sit GATHER_SPREAD
// texels apart, so the filter keeps the old one's width and softness.
fn keyLit(world: vec3f) -> f32 {
  let l = lightSpace(world);
  let uv = vec2f(0.5 + 0.5 * l.x, 0.5 - 0.5 * l.y);
  let depth = 0.5 - 0.5 * l.z - ${SHADOW_BIAS};
  if (any(abs(l) > vec3f(1.0))) { return 1.0; }
  let spread = ${GATHER_SPREAD.toFixed(3)} / ${SHADOW_SIZE}.0;
  var lit = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let depths = textureGather(shadowMap, shadowSampler, uv + vec2f(f32(x), f32(y)) * spread);
      lit += dot(select(vec4f(0.0), vec4f(1.0), vec4f(depth) < depths), vec4f(1.0));
    }
  }
  return mix(${SHADOW_FLOOR.toFixed(2)}, 1.0, lit / 36.0);
}

fn light(m: Material, n: vec3f, view: vec3f, occlusion: f32, lit: f32) -> vec3f {
  let key = keyLight();
  let fill = normalize(vec3f(0.65, -0.1, 0.5));
  let back = normalize(vec3f(0.2, 0.35, -0.9));
  let soak = m.wrap * m.translucency;
  let wrapped = max((dot(n, key) + soak) / (1.0 + soak), 0.0);
  // Ambient is hemisphere-shaped (sky above, bounce below) and kept low, so modelling
  // comes from the key and its shadows instead of a flat wash.
  let hemi = 0.16 + 0.08 * n.y;
  let diffuse = m.albedo * (1.4 * wrapped * lit + 0.24 * max(dot(n, fill), 0.0) + hemi);
  let through = m.albedo * m.translucency * (0.85 * max(-dot(n, key), 0.0) + 0.45 * max(-dot(n, back), 0.0)) * (0.3 + 0.7 * lit);
  let half = normalize(key + view);
  let gloss = m.specular * lit * (1.05 * pow(max(dot(n, half), 0.0), 60.0) + 0.07 * pow(max(dot(n, half), 0.0), 6.0));
  let grazing = pow(1.0 - max(dot(n, view), 0.0), 4.0);
  let sheen = mix(vec3f(1.0), m.albedo, 0.5) * grazing * m.sheen;
  let shade = pow(occlusion, 1.4);
  // Low sun: the key light (and what shines through petals from it) turns golden; the
  // shade keeps the cool sky light, which is what makes golden hour read.
  let warm = mix(vec3f(1.0), toLinear(U.sunColor.rgb) * 1.25, clamp(U.sun, 0.0, 1.0) * 0.55);
  let keyPart = m.albedo * 1.4 * wrapped * lit + vec3f(gloss);
  return (diffuse - m.albedo * 1.4 * wrapped * lit + keyPart * warm + sheen) * shade + through * warm * occlusion;
}

// The throat of a flower is dark: the petals wrap around it and block the daylight,
// so very little reaches the bottom of the cup — more so on a lily's deep trumpet than
// on a flat daisy. Petals darken toward their base, and the stamens and pistil toward
// where they rise from it. Without this the throat lit as brightly as the petal tips,
// and behind the glass it read as a pale, milky hole in the middle of the flower.
fn cupShade(part: u32, shade: f32, tint: u32) -> f32 {
  let lily = tint == ${COLOR.lily}u || tint == ${COLOR.pinkLily}u;
  let depth = select(0.25, 0.78, lily);
  switch part {
    case ${PART.petal}u: {
      // Wide enough to survive the glass's blur: a small dark core blurs away into the
      // bright petals around it.
      let inCup = 1.0 - smoothstep(0.0, select(0.25, 0.5, lily), shade);
      return 1.0 - depth * pow(inCup, 1.6);
    }
    case ${PART.filament}u, ${PART.pistil}u: {
      // In the shade of the cup along most of their length, darkest where they rise;
      // only the tips reach out into the light. Their blur is what glowed white.
      let low = 1.0 - smoothstep(0.0, 0.8, shade);
      return (1.0 - depth * low) * select(1.0, 0.55, lily);
    }
    default: { return 1.0; }
  }
}

// What a scene adds on top of the lighting: snow lying on whatever faces up, light rippling
// down through water, and at night the glow of coral tips and mushrooms.
fn extras(color: vec3f, part: u32, tint: u32, n: vec3f, world: vec3f, shade: f32, seed: f32, lit: f32) -> vec3f {
  var c = color;
  if (U.snow > 0.0) {
    let lying = smoothstep(0.2, 0.6, n.y + 0.2 * (valueNoise(world.xz * 9.0 + world.y * 3.0) - 0.5));
    let snow = vec3f(0.93, 0.96, 1.0) * (0.42 + 0.95 * max(dot(n, keyLight()), 0.0) * lit + 0.15 * n.y);
    c = mix(c, snow, lying * clamp(U.snow, 0.0, 1.0));
  }
  if (U.caustics > 0.0) {
    let t = U.time * 0.6;
    let q = world.xz * 2.2 + vec2f(world.y * 0.35, world.y * 0.2);
    let a = valueNoise(q + vec2f(t * 0.5, t * 0.3));
    let b = valueNoise(q * 1.37 + vec2f(-t * 0.37, t * 0.45) + vec2f(7.3, 1.1));
    let veins = pow(1.0 - min(abs(a - b) * 5.0, 1.0), 4.0);
    let facing = clamp(n.y * 0.7 + 0.3, 0.0, 1.0);
    // Stronger nearer the surface.
    let near = smoothstep(-4.0, 3.0, world.y);
    c += toLinear(U.sunColor.rgb) * veins * facing * U.caustics * (0.25 + 0.6 * near) * (0.4 + 0.6 * lit);
  }
  if (U.glow > 0.0) {
    let glowColor = toLinear(U.accent2Color.rgb);
    if (part == ${PART.coral}u) {
      let pulse = 0.65 + 0.35 * sin(U.time * 1.3 + seed * 5.0 + world.y * 2.0);
      c += glowColor * smoothstep(0.55, 1.0, shade) * pulse * U.glow * 1.6;
    }
    if (part == ${PART.cap}u) {
      c += glowColor * U.glow * select(0.3, 0.75, tint == 1u) * (0.85 + 0.15 * sin(U.time * 0.7 + seed));
    }
  }
  return c;
}

@fragment
fn fs(in: VertexOut, @builtin(front_facing) facing: bool) -> @location(0) vec4f {
  let n = normalize(select(-in.normal, in.normal, facing));
  let view = normalize(vec3f(0.0, 0.0, ${CAMERA_Z}) - in.world);
  let m = material(in.part, in.shade, in.across, in.color, in.seed);
  let lit = keyLit(in.world);
  var color = light(m, n, view, in.occlusion, lit) * cupShade(in.part, in.shade, in.color);
  color = extras(color, in.part, in.color, n, in.world, in.shade, in.seed, lit);
  // A petal's back is a different material to its front: greyer, greener, a touch
  // darker. The recurve shows both sides in one flower, so a pure-white back reads CG.
  if (!facing && in.part == ${PART.petal}u && in.color == ${COLOR.lily}u) {
    color = mix(color, color * vec3f(0.84, 0.94, 0.82), 0.55);
  }
  // Depth cue: far stems soften a touch into the backdrop, near ones stay full colour.
  let fog = 1.0 - exp(-max(-in.world.z - 0.9, 0.0) * 0.10);
  color = mix(color, toLinear(U.backgroundColor.rgb) * 0.92, fog * 0.45);
  // Without glass, opacity fades the plants into the backdrop behind them.
  color = mix(toLinear(U.backgroundColor.rgb), color, clamp(U.flowerOpacity, 0.0, 1.0));
  return vec4f(mono(grade(color) * U.flowerBrightness), 1.0);
}

// The garden seen through frosted glass: the same lighting as fs, but the colour stays
// linear (tonemapped only) and every pixel also writes how far behind the glass it sits.
// The glass pass below then blurs by that distance and applies the final grade — the
// scene and the glass pass share this contract.
struct GlassOut {
  @location(0) color: vec4f,
  @location(1) distance: f32,
}

@fragment
fn fsGlass(in: VertexOut, @builtin(front_facing) facing: bool) -> GlassOut {
  let n = normalize(select(-in.normal, in.normal, facing));
  let view = normalize(vec3f(0.0, 0.0, ${CAMERA_Z}) - in.world);
  let m = material(in.part, in.shade, in.across, in.color, in.seed);
  let lit = keyLit(in.world);
  var color = light(m, n, view, in.occlusion, lit) * cupShade(in.part, in.shade, in.color);
  color = extras(color, in.part, in.color, n, in.world, in.shade, in.seed, lit);
  // A petal's back is a different material to its front: greyer, greener, a touch
  // darker. The recurve shows both sides in one flower, so a pure-white back reads CG.
  if (!facing && in.part == ${PART.petal}u && in.color == ${COLOR.lily}u) {
    color = mix(color, color * vec3f(0.84, 0.94, 0.82), 0.55);
  }
  let fog = 1.0 - exp(-max(-in.world.z - 0.9, 0.0) * 0.10);
  // Far plants fade toward the sky actually behind them, not a flat near-white: with a
  // big blur they spread across the blue top of the frame, and a white fade there read
  // as milk over the glass.
  // in.clip arrives in the fragment stage as the pixel position.
  // Greenery fades into shadow instead: thin far stems and grass faded to the pale sky
  // read as white lines; dimmed, they read as soft grey-green silhouettes behind frost.
  let greenery = in.part == ${PART.stem}u || in.part == ${PART.leaf}u ||
    in.part == ${PART.grass}u || in.part == ${PART.calyx}u || in.part == ${PART.kelp}u ||
    (in.part == ${PART.stone}u && in.color != 2u);
  let tint = select(vec3f(1.0), vec3f(${GREENERY_FADE.join(', ')}), greenery);
  let sky = backdropAt(in.clip.xy) * tint;
  color = mix(color, sky * 0.95, fog * 0.45);
  // Plain distance behind the glass. contactBlur is applied in the glass pass, only
  // to what touches the pane; it used to be added here to every surface, which pushed
  // the whole garden back and made touching flowers jump from sharp to blurred.
  let distance = max(${GLASS_Z.toFixed(2)} - in.world.z, 0.0);
  let milk = 1.0 - exp(-distance * U.haze);
  color = mix(color, sky, milk);
  color = mix(color, milkAt(in.clip.xy) * tint, veilAt(distance));
  // Light through thin blades lifted far ones past the sky behind; set back from the
  // glass, greenery never outshines it. Blades near the pane keep their own bright green.
  if (greenery) {
    let ceiling = min(color, backdropAt(in.clip.xy) * ${GREENERY_CEILING.toFixed(2)});
    let setBack = smoothstep(${(CLEAR_DEPTH * 2).toFixed(3)}, ${(CLEAR_DEPTH * 8).toFixed(3)}, distance);
    color = mix(color, ceiling, setBack);
  }
  // flowerBrightness dims after the tone curve: white petals are lit past white, and
  // the curve squeezed any dimming before it straight back to white.
  return GlassOut(vec4f(filmic(color * ${GRADE.exposure.toFixed(3)}) * U.flowerBrightness, 1.0), distance);
}
`;

/** Depth layers the glass blurs separately: the first touches the glass, the last takes maxBlur. */
export const LAYERS = 5;
/** How much smaller each layer is drawn than the screen. Wider blurs lose nothing at low resolution. */
export const LAYER_SCALES = [1, 2, 4, 6, 8] as const;

/**
 * The frosted glass itself: the scene is split into
 * depth layers; each is blurred as a whole, colour and coverage together, with a Gaussian
 * as wide as the glass spreads light at that distance; then the layers are stacked back to
 * front over the glass colour. Shapes spread evenly in every direction, and near layers
 * cover far ones the way real light does.
 */
export const GLASS_SHADER = /* wgsl */ `
${UNIFORM_STRUCT}
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var sceneColor: texture_2d<f32>;
@group(0) @binding(2) var sceneDistance: texture_2d<f32>;
@group(0) @binding(3) var<uniform> P: Pass;
@group(0) @binding(4) var source: texture_2d<f32>;
@group(0) @binding(5) var bilinear: sampler;
@group(0) @binding(6) var layer1: texture_2d<f32>;
@group(0) @binding(7) var layer2: texture_2d<f32>;
@group(0) @binding(8) var layer3: texture_2d<f32>;
@group(0) @binding(9) var layer4: texture_2d<f32>;

const TAU = 6.2831853;

// Colours arrive as sRGB hex; lighting and blending happen in linear light.
fn toLinear(c: vec3f) -> vec3f {
  return pow(c, vec3f(2.2));
}

// Black and white, by U.monochrome (0 colour, 1 fully mono). Weighted like black-and-white
// film through a yellow-orange filter — reds and greens count more, blue less — so the
// blue sky drops to a mid grey and the white flowers stand out against it; plain
// luminance turned pale petals and pale sky into one flat grey. An S-curve on top
// restores the contrast colour used to provide.
fn mono(c: vec3f) -> vec3f {
  let y = clamp(dot(c, vec3f(0.55, 0.4, 0.05)), 0.0, 1.0);
  // The scene is high-key, so contrast comes from deepening the mid-tones (the sky,
  // the haze, the leaves) while near-whites stay white, rather than an S-curve about
  // mid grey, which only lifted the pale sky further.
  let deep = pow(y, 1.6);
  let toned = mix(deep, deep * deep * (3.0 - 2.0 * deep), 0.25);
  return mix(c, vec3f(toned), clamp(U.monochrome, 0.0, 1.0));
}
${SKY_FN}
// One layer pass: which layer, how much smaller than the screen, and the blur direction.
struct Pass {
  layer: f32,
  scale: f32,
  direction: vec2f,
}

const LAYERS = ${LAYERS}.0;

/** 1 with the sun at the upper left (as tuned), 0 overhead, -1 at the upper right: which way light slants. */
fn sunSide() -> f32 {
  return 1.0 - 2.0 * clamp(U.sunShift, 0.0, 1.0);
}

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// Integer hash of a pixel, 0–1. Stable on mobile GPUs, unlike fract(sin(...)).
fn hash(p: vec2f) -> f32 {
  let q = vec2u(p);
  var h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16u; h *= 2246822519u; h ^= h >> 13u; h *= 3266489917u; h ^= h >> 16u;
  return f32(h) / 4294967295.0;
}

// Blur at a distance behind the glass, as a share of maxBlur, 0–1: 0 at the glass, 1 at
// the farthest flowers (FAR_DISTANCE) and beyond. So maxBlur IS the blur of the deepest
// flowers, and everything in between scales with it — double maxBlur, double the blur.
// frost shapes the curve: 10 is even, higher softens near flowers sooner, lower keeps
// them crisp and saves the blur for the back.
// The first CLEAR_DEPTH stays unblurred, so petals pressed on the pane read clear.
// Past it, blur rises steeply and then levels off, the way frosted glass behaves: only
// what touches the pane is sharp, and a flower even a little way back is already
// clearly soft. (An S-curve here kept mid-distance flowers nearly sharp, which read
// as unnatural.) A ramp at the start eases blur in, so a petal lifting off softens gradually.
fn blurShare(distance: f32) -> f32 {
  let t = clamp((distance - ${CLEAR_DEPTH.toFixed(3)}) / ${(FAR_DISTANCE - CLEAR_DEPTH).toFixed(2)}, 0.0, 1.0);
  let quick = (1.0 - exp(-t * ${BLUR_RISE.toFixed(1)})) / ${(1 - Math.exp(-BLUR_RISE)).toFixed(4)};
  let ramp = smoothstep(0.0, ${BLUR_EASE_IN.toFixed(3)}, t);
  return pow(quick * ramp, 10.0 / max(U.frost, 0.5));
}

// Where something at this distance sits among the layers, 0 to LAYERS - 1. Away from
// the glass it follows the depth blur. Touching the glass it takes contactBlur points
// instead (0 = perfectly clear), fading out across the clear zone as the surface
// lifts off, where the depth blur takes over — so contactBlur only ever changes how
// flowers on the glass look.
fn layerAt(distance: f32) -> f32 {
  let depthBlur = blurShare(distance);
  let touching = 1.0 - smoothstep(0.0, ${CLEAR_DEPTH.toFixed(3)}, distance);
  let contactBlur = clamp(U.contactBlur / max(U.maxBlur, 0.001), 0.0, 1.0) * touching;
  return max(depthBlur, contactBlur) * (LAYERS - 1.0);
}

// How much of something at this distance belongs to a layer. Layer i blurs by
// i / (LAYERS - 1) of maxBlur; neighbouring layers share what falls between them, so
// blur grows smoothly with distance instead of in steps. The handover is eased: a
// straight crossfade left most surfaces half sharp, half blurred, which read as a
// ghosted double exposure. Eased weights still sum to 1 across neighbours.
fn share(layer: f32, distance: f32) -> f32 {
  let w = max(1.0 - abs(layerAt(distance) - layer), 0.0);
  return w * w * (3.0 - 2.0 * w);
}

// Gathers this layer's share of the scene into one small texel, averaging a grid over the
// screen pixels it covers so thin stems don't flicker. The grid is up to 4×4, but never finer
// than the pixels themselves: a half-size layer covers 2×2 pixels, and a 4×4 grid there read
// each of them four times for the same average.
@fragment
fn extract(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2i(U.viewport.xy) - 1;
  let n = i32(min(round(P.scale), 4.0));
  var sum = vec4f(0.0);
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      let px = vec2i((floor(pos.xy) + (vec2f(f32(x), f32(y)) + 0.5) / f32(n)) * P.scale);
      let clamped = clamp(px, vec2i(0), size);
      let color = textureLoad(sceneColor, clamped, 0);
      let distance = textureLoad(sceneDistance, clamped, 0).r / max(color.a, 0.0001);
      sum += color * share(P.layer, distance);
    }
  }
  return sum / f32(n * n);
}

// One direction of a Gaussian blur. Etched glass spreads light over a disk whose radius grows
// with distance; a Gaussian with sigma = radius / 2 matches its look without a hard rim.
@fragment
fn blur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(source));
  let radius = P.layer / (LAYERS - 1.0) * U.maxBlur * U.viewport.z;
  let sigma = max(radius * 0.5 / P.scale, 0.001);
  let uv = pos.xy / size;
  // Usual case (sigma up to 8 texels, which the layer scales keep the default blur at):
  // taps only out to 3 sigma, two neighbouring texels per bilinear fetch, placed between
  // them by their weights so the filtering hardware does the blend. The same Gaussian in
  // 1 + 3 sigma fetches instead of 49; at the default blur about half, at smaller blurs
  // a quarter or less. The uniform makes the branch the same for every pixel.
  let reach = ceil(3.0 * sigma);
  if (reach <= 24.0) {
    let texel = P.direction / size;
    let falloff = -0.5 / (sigma * sigma);
    var sum = textureSampleLevel(source, bilinear, uv, 0.0);
    var weight = 1.0;
    let pairs = i32(ceil(reach * 0.5));
    for (var k = 0; k < pairs; k++) {
      let x1 = f32(2 * k + 1);
      let x2 = x1 + 1.0;
      let w1 = exp(x1 * x1 * falloff);
      let w2 = exp(x2 * x2 * falloff);
      let w = w1 + w2;
      // A blur too narrow to reach the next texel: nothing more to add.
      if (w < 1e-6) { break; }
      let offset = texel * ((x1 * w1 + x2 * w2) / w);
      sum += (textureSampleLevel(source, bilinear, uv + offset, 0.0) +
        textureSampleLevel(source, bilinear, uv - offset, 0.0)) * w;
      weight += 2.0 * w;
    }
    return sum / weight;
  }
  // Very wide blurs: 49 taps spread to 3 sigma.
  let step = sigma / 8.0;
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var k = -24; k <= 24; k++) {
    let x = f32(k) * step;
    let w = exp(-x * x / (2.0 * sigma * sigma));
    sum += textureSampleLevel(source, bilinear, uv + P.direction * x / size, 0.0) * w;
    weight += w;
  }
  return sum / weight;
}

// Smooth value noise over a grid of integer cells, 0–1.
fn cellNoise(p: vec2f) -> f32 {
  let i = floor(p) + 4096.0;
  let f = fract(p);
  let k = f * f * (3.0 - 2.0 * f);
  let a = hash(i);
  let b = hash(i + vec2f(1.0, 0.0));
  let c = hash(i + vec2f(0.0, 1.0));
  let d = hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, k.x), mix(c, d, k.x), k.y);
}

// Slope of the glass's surface at a pixel. The glass is pressed with a fine woven grid, like
// microfibre cloth: each cell is a soft square cushion with a narrow groove around it. Cushions
// differ slightly in height, and the grid wavers a touch, as hand-pressed glass does.
fn reliefSlope(pos: vec2f) -> vec2f {
  let p = pos / (${CELL_SIZE.toFixed(2)} * U.viewport.z);
  let waver = vec2f(cellNoise(p * 0.07), cellNoise(p * 0.07 + vec2f(31.0, 7.0))) - 0.5;
  let q = p + waver * 0.5;
  let cell = floor(q) + 4096.0;
  let f = fract(q) * 2.0 - 1.0;
  // Each axis: a rounded pillow, domed across its whole face and falling more steeply
  // into the groove at its edge, so every cell catches light like a tiny lens.
  let a = vec2f(1.0) - 0.55 * f * f - 0.45 * pow(f, vec2f(4.0));
  let da = -1.1 * f - 1.8 * pow(f, vec2f(3.0));
  let height = 0.55 + 0.45 * hash(cell);
  return -height * 0.35 * vec2f(da.x * a.y, a.x * da.y);
}

// Light on the cushions: a bright edge on the side of each groove facing a soft light from the
// top left, a faint shadow on the other, and a small glint on each crest.
fn glint(slope: vec2f) -> f32 {
  let n = normalize(vec3f(-slope * 0.8, 1.0));
  let light = normalize(vec3f(-0.45, -0.55, 0.7));
  let facing = dot(n, light) - light.z;
  let crest = pow(max(dot(n, normalize(light + vec3f(0.0, 0.0, 1.0))), 0.0), 90.0);
  return 0.55 * facing + 0.45 * crest;
}

// Light from the room reflected in the glass, 0 to about 1: a wide, faint diagonal sheen with a
// brighter streak through it and a thin second streak beside it, fading toward both ends the way
// a reflected window does. Measured in view heights, so it keeps its shape at any size.
fn shine(pos: vec2f) -> f32 {
  let p = pos / U.viewport.y;
  let across = dot(p - vec2f(0.05, 0.1), normalize(vec2f(0.8, -0.6)));
  let along = dot(p, normalize(vec2f(0.6, 0.8)));
  let fade = smoothstep(-0.1, 0.35, along) * (1.0 - smoothstep(0.75, 1.25, along));
  let wide = 0.35 * exp(-pow(across / 0.32, 2.0));
  let streak = exp(-pow((across - 0.02) / 0.07, 2.0));
  let thin = 0.6 * exp(-pow((across - 0.19) / 0.018, 2.0));
  return (wide + streak + thin) * fade;
}

// The glow of the light behind the glass, 0–1: brightest a little below the middle of the view,
// falling away to the edges and furthest into the corners, like a cinematic vignette. Measured as
// a share of the view, so it frames any size the same way.
fn glowAt(pos: vec2f) -> f32 {
  let d = pos / U.viewport.xy - vec2f(0.52, 0.55);
  let core = exp(-dot(d, d) * 9.0);
  let falloff = exp(-dot(d, d) * 3.2);
  return 0.55 * core + 0.45 * falloff;
}

// Backlight: the glass is lit from behind, luminous in the middle and shadowed toward the edges,
// and the glow bleeds softly over whatever stands in front of it.
fn backlight(pos: vec2f, color: vec3f) -> vec3f {
  let glow = glowAt(pos);
  // Shadowed, slightly warm grey at the edges; a bright warm-white glow at the centre.
  let lit = color * mix(vec3f(0.62, 0.6, 0.57), vec3f(1.14, 1.12, 1.08), glow);
  let bleed = lit + (vec3f(1.0, 0.96, 0.88) - lit) * 0.55 * glow * glow * glow;
  return mix(color, bleed, U.backlight);
}

// Shadows cast through the garden by the daylight from the upper left, seen on the
// glass. Each depth layer casts its own: the layers are already blurred by distance,
// which is exactly a real shadow's penumbra, so a flower near the glass throws a dark,
// tight shadow just beside itself, and a plant far behind throws a faint, wide one
// further off. A shadow lands only on what is deeper than its caster (or on bare
// glass), so nothing ever darkens itself. Returns how much light is blocked, 0–1.
//
// (The old version read only the two farthest layers at one fixed offset, so the
// deepest, most blurred plants cast the darkest shadow — backwards — and it read as a
// grey-green ghost copy of the garden rather than a shadow.)
fn shadowFrom(layer: texture_2d<f32>, uv: vec2f, index: f32, here: f32) -> f32 {
  // Away from the sun in screen space (down and to the right as tuned), a little further for each layer back.
  let aspect = vec2f(U.viewport.y / U.viewport.x, 1.0);
  let reach = vec2f(0.55 * sunSide(), 0.85) * aspect * (0.006 + 0.011 * index);
  // Blurred layers spread coverage thin; lifting it keeps their shadows solid at the core.
  let caster = 1.0 - pow(1.0 - textureSampleLevel(layer, bilinear, uv - reach, 0.0).a, 2.0);
  // Near casters block more light; far ones let skylight fill in under them.
  let darkness = 1.2 - 0.15 * index;
  // Only what sits behind this caster receives its shadow.
  let receives = smoothstep(index - 0.2, index + 0.8, here);
  return clamp(caster * darkness * receives, 0.0, 1.0);
}

fn castShadowAt(uv: vec2f, px: vec2i, here: f32) -> f32 {
  // Flowers touching the glass: a crisp contact shadow from the sharp scene, softened
  // over four taps, so pressed petals visibly lift off what's behind them.
  let size = vec2i(U.viewport.xy) - 1;
  let step = vec2f(0.55 * sunSide(), 0.85) * 4.0 * U.viewport.z;
  var contact = 0.0;
  for (var k = 1; k <= 4; k++) {
    let at = clamp(px - vec2i(step * f32(k)), vec2i(0), size);
    let c = textureLoad(sceneColor, at, 0);
    let d = textureLoad(sceneDistance, at, 0).r / max(c.a, 0.0001);
    contact += c.a * max(1.0 - blurShare(d) * 4.0, 0.0) * 0.25;
  }
  contact = clamp(contact * 1.4, 0.0, 1.0) * smoothstep(0.3, 1.0, here);
  // Light left after every caster in turn: they stack the way real shadows do.
  var lit = 1.0 - contact;
  lit *= 1.0 - shadowFrom(layer1, uv, 1.0, here);
  lit *= 1.0 - shadowFrom(layer2, uv, 2.0, here);
  lit *= 1.0 - shadowFrom(layer3, uv, 3.0, here);
  lit *= 1.0 - shadowFrom(layer4, uv, 4.0, here);
  return 1.0 - lit;
}

// Luminous bleed around the bright parts of the scene, 0 to about 1: where the blurred
// scene is already bright, the light behind the glass halos outward into the milk
// instead of ending at the petal's edge. Gated by backlight — no light behind the
// glass, no halo.
fn haloAt(uv: vec2f) -> f32 {
  let src = textureSampleLevel(layer2, bilinear, uv, 0.0);
  let lum = dot(src.rgb, vec3f(0.3333));
  return smoothstep(0.35, 0.9, lum) * U.backlight;
}

// The final colour grade, on display colour: a touch more exposure, a gentler S-curve for
// contrast that keeps the highlights soft, and slightly less colour than before, so the
// frame reads more luminous without going flat.
fn grade(c: vec3f) -> vec3f {
  let lifted = c * ${GLASS_GRADE.exposure.toFixed(3)};
  let curved = mix(lifted, lifted * lifted * (3.0 - 2.0 * lifted), ${GLASS_GRADE.contrast.toFixed(3)});
  let grey = dot(curved, vec3f(0.299, 0.587, 0.114));
  return clamp(mix(vec3f(grey), curved, ${GLASS_GRADE.saturation.toFixed(3)}), vec3f(0.0), vec3f(1.0));
}

// Low golden sun from beyond the upper left of the pane, 0 to about 1.3: a wide warm
// glow off the corner and a soft shaft running down the left side, like sunlight
// slanting across frosted glass late in the day. Measured in view heights.
// sunShift moves it across the top, to beyond the upper right at 1.
fn sunAt(pos: vec2f) -> f32 {
  let p = pos / U.viewport.y;
  let shift = clamp(U.sunShift, 0.0, 1.0);
  let rel = p - vec2f(mix(-0.12, U.viewport.x / U.viewport.y + 0.12, shift), -0.03);
  let glow = exp(-dot(rel, rel) * 4.2);
  let dir = normalize(vec2f(0.32 * sunSide(), 1.0));
  let along = dot(rel, dir);
  let across = abs(rel.x * dir.y - rel.y * dir.x);
  let shaft = exp(-pow(across / 0.15, 2.0)) * smoothstep(-0.1, 0.15, along) * exp(-max(along, 0.0) * 0.9);
  return 0.75 * glow + 0.6 * shaft;
}

// Shadows of leaves outside the window, falling through the sun, 0 = none, 1 = full.
// Cast from well behind frosted glass, leaves arrive as soft, irregular patches of
// shade rather than crisp outlines: two layers of smooth noise, elongated along the
// slant of the light, that drift and shift very slowly like branches in a breeze.
fn fernShadow(pos: vec2f) -> f32 {
  let p = pos / U.viewport.y;
  let t = U.time * max(U.windSpeed, 0.0);
  // Stretch the patches along the light's slant, down and to the right.
  let along = normalize(vec2f(0.45 * sunSide(), 1.0));
  let q = vec2f(dot(p, along), p.x * along.y - p.y * along.x);
  let sway = vec2f(0.03 * sin(t * 0.31), 0.02 * sin(t * 0.47 + 1.3));
  let big = cellNoise((q + sway) * vec2f(3.2, 6.5));
  let small = cellNoise((q - sway * 1.6) * vec2f(7.0, 13.0) + vec2f(19.0, 7.0));
  let leaves = 0.65 * big + 0.35 * small;
  return smoothstep(0.52, 0.74, leaves);
}

fn over(top: vec4f, below: vec3f) -> vec3f {
  return top.rgb + below * (1.0 - top.a);
}

// ---- The scenes' finishes (scenes.ts) --------------------------------------

/** The scene at a pixel, as the plain stack of layers over the backdrop, without the glass's effects. */
fn stackAt(pos: vec2f) -> vec3f {
  let uv = pos / U.viewport.xy;
  var c = backdropAt(pos);
  c = over(textureSampleLevel(layer4, bilinear, uv, 0.0), c);
  c = over(textureSampleLevel(layer3, bilinear, uv, 0.0), c);
  c = over(textureSampleLevel(layer2, bilinear, uv, 0.0), c);
  c = over(textureSampleLevel(layer1, bilinear, uv, 0.0), c);
  let px = clamp(vec2i(pos), vec2i(0), vec2i(U.viewport.xy) - 1);
  let sharp = textureLoad(sceneColor, px, 0);
  let d = textureLoad(sceneDistance, px, 0).r / max(sharp.a, 0.0001);
  return over(sharp * share(0.0, d), c);
}

/** Coverage of a halftone screen at an angle, cell pixels between dots, for an ink density 0–1. */
fn halftone(pos: vec2f, angle: f32, cell: f32, density: f32) -> f32 {
  let c = cos(angle);
  let s = sin(angle);
  let p = vec2f(c * pos.x - s * pos.y, s * pos.x + c * pos.y) / cell;
  let f = fract(p) - vec2f(0.5);
  let r = sqrt(clamp(density, 0.0, 1.0)) * 0.72;
  return 1.0 - smoothstep(r - 1.0 / cell, r + 1.0 / cell, length(f));
}

// A two-ink risograph print. The blue drum carries the scene's darks (the sky's blue, the
// leaves, the shadows); the pink drum its warm colours (petal blush, stamens), a little out
// of register. Each ink is a halftone screen at its own angle; where they overlap they
// mix to violet; the ink lies a little patchy on the paper's tooth. On dark paper the
// inks are light, and carry the scene's lights instead. Returns display colour.
fn printed(pos: vec2f, color: vec3f) -> vec3f {
  let paper = paperAt(pos);
  let dark = dot(toLinear(U.backgroundColor.rgb), vec3f(0.3, 0.59, 0.11)) < 0.2;
  let shift = vec2f(1.6, -1.2) * U.viewport.z;
  let a = pow(clamp(color, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  let b = pow(clamp(stackAt(pos + shift), vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  let lumA = dot(a, vec3f(0.3, 0.59, 0.11));
  let lumB = dot(b, vec3f(0.3, 0.59, 0.11));
  let warm = max(b.r - 0.5 * (b.g + b.b), 0.5 * (b.r + b.b) - b.g);
  var blue = clamp((1.0 - lumA) * 1.3 - 0.14, 0.0, 1.0);
  var pink = clamp(warm * 3.2 + (1.0 - lumB) * 0.22 - 0.04, 0.0, 1.0);
  if (dark) {
    blue = clamp(lumA * 1.3 - 0.12, 0.0, 1.0);
    pink = clamp(warm * 2.4 + lumB * 0.25 - 0.05, 0.0, 1.0);
  }
  let cell = 4.5 * U.viewport.z;
  let tooth = 0.8 + 0.2 * cellNoise(pos / (2.5 * U.viewport.z));
  let blueCover = halftone(pos, 0.2618, cell, blue) * tooth;
  let pinkCover = halftone(pos + shift, 1.309, cell, pink) * tooth;
  let blueInk = toLinear(U.accent2Color.rgb);
  let pinkInk = toLinear(U.accentColor.rgb);
  var c = paper;
  if (dark) {
    c = vec3f(1.0) - (vec3f(1.0) - c) * (vec3f(1.0) - blueInk * blueCover * 0.85);
    c = vec3f(1.0) - (vec3f(1.0) - c) * (vec3f(1.0) - pinkInk * pinkCover * 0.85);
  } else {
    c *= mix(vec3f(1.0), blueInk, blueCover);
    c *= mix(vec3f(1.0), pinkInk, pinkCover * 0.95);
  }
  return pow(c, vec3f(1.0 / 2.2));
}

/**
 * One layer of things drifting in front of the scene, coverage 0–1: snowflakes, specks in
 * water, fireflies. A jittered grid of cells (pixels) moving at drift cells a second, each
 * cell holding one (or, past density, none) that wanders by wobble and is radius
 * pixels across, its edge soft (0 sharp, 1 all falloff).
 */
fn drifting(pos: vec2f, cell: f32, drift: vec2f, radius: f32, soft: f32, density: f32, wobble: f32, seed: f32) -> f32 {
  let t = U.time;
  let p = pos / cell - drift * t;
  let id = floor(p);
  let f = fract(p);
  var cover = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      // Wrapped, so the hash's cell numbers stay positive however long it has run.
      let cid = fract((id + o) / 2048.0) * 2048.0 + vec2f(4096.0 + seed * 131.0, 4096.0);
      if (hash(cid) > density) { continue; }
      let h2 = hash(cid + vec2f(17.0, 3.0));
      let h3 = hash(cid + vec2f(5.0, 29.0));
      let sway = vec2f(sin(t * (0.6 + h2) + h3 * TAU), cos(t * (0.5 + h3) + h2 * TAU)) * wobble;
      let centre = o + vec2f(0.1) + vec2f(h2, h3) * 0.8 + sway;
      let d = length(f - centre) * cell;
      let r = radius * (0.6 + 0.8 * hash(cid + vec2f(9.0, 41.0)));
      cover = max(cover, 1.0 - smoothstep(r * (1.0 - soft), r, d));
    }
  }
  return cover;
}

// Underwater: shafts of light fanning down from the surface, the surface itself shimmering
// at the top of the frame, and specks drifting slowly in the water.
fn underwater(pos: vec2f, color: vec3f) -> vec3f {
  let p = pos / U.viewport.y;
  let t = U.time;
  let origin = vec2f(U.viewport.x / U.viewport.y * 0.5 + 0.3 * sin(t * 0.05), -0.9);
  let d = p - origin;
  let angle = atan2(d.x, d.y);
  let n = cellNoise(vec2f(angle * 14.0 + t * 0.05 + 50.0, t * 0.12)) * 0.6 + cellNoise(vec2f(angle * 31.0 - t * 0.08 + 90.0, t * 0.2 + 9.0)) * 0.4;
  let rays = smoothstep(0.5, 0.95, n) * exp(-max(p.y, 0.0) * 1.6);
  let ripple = cellNoise(vec2f(p.x * 9.0 + t * 0.4 + 300.0, p.y * 30.0 - t * 0.6 + 300.0));
  let shimmer = (1.0 - smoothstep(0.0, 0.14, p.y)) * smoothstep(0.45, 0.85, ripple);
  let light = toLinear(U.sunColor.rgb);
  var c = color + light * (rays * 0.32 + shimmer * 0.35) * U.caustics;
  let amount = clamp(U.particles, 0.0, 1.0);
  if (amount > 0.0) {
    let z = U.viewport.z;
    let specks = drifting(pos, 32.0 * z, vec2f(0.01, -0.03), 1.1 * z, 0.5, 0.5 * amount, 0.3, 1.0) * 0.45 +
      drifting(pos, 90.0 * z, vec2f(-0.015, -0.02), 2.6 * z, 0.85, 0.4 * amount, 0.25, 2.0) * 0.3;
    c = mix(c, light * (0.25 + 0.5 * U.flowerBrightness), specks);
  }
  return c;
}

// Winter: snow falling past the window in three depths, near flakes large and soft.
fn snowfall(pos: vec2f, color: vec3f) -> vec3f {
  let amount = clamp(U.particles, 0.0, 1.0);
  let z = U.viewport.z;
  let far = drifting(pos, 36.0 * z, vec2f(0.06, -0.5), 1.4 * z, 0.4, 0.55 * amount, 0.15, 3.0);
  let mid = drifting(pos, 72.0 * z, vec2f(0.05, -0.45), 2.6 * z, 0.6, 0.5 * amount, 0.18, 4.0);
  let near = drifting(pos, 160.0 * z, vec2f(0.04, -0.42), 6.5 * z, 0.92, 0.35 * amount, 0.12, 5.0);
  let white = vec3f(0.95, 0.97, 1.0) * (0.45 + 0.55 * U.flowerBrightness);
  var c = mix(color, white, far * 0.7);
  c = mix(c, white, mid * 0.85);
  return mix(c, white, near * 0.6);
}

// Terrarium at night: fireflies wandering low in the case, each a bright core in a soft halo.
fn fireflies(pos: vec2f, color: vec3f) -> vec3f {
  let z = U.viewport.z;
  let drift = vec2f(0.02, -0.015);
  let halo = drifting(pos, 170.0 * z, drift, 16.0 * z, 1.0, 0.3, 0.35, 6.0);
  let core = drifting(pos, 170.0 * z, drift, 2.6 * z, 0.6, 0.3, 0.35, 6.0);
  let pulse = 0.55 + 0.45 * sin(U.time * 1.7 + pos.x * 0.013 + pos.y * 0.007);
  let low = smoothstep(0.15, 0.45, pos.y / U.viewport.y);
  return color + toLinear(U.accent2Color.rgb) * (halo * 0.22 + core * 1.3) * pulse * low * U.glow;
}

/** A drop of condensation at a pixel: how it bends the view (pixels), how much of the pixel it covers, its highlight, and its dark rim. */
struct Drop {
  lens: vec2f,
  inside: f32,
  light: f32,
  rim: f32,
}

// Drops on the inside of the glass, on a jittered grid. Each is a small lens: the view
// through it is pulled from the other side of its centre (a drop magnifies and flips
// what's behind it), with a highlight up and to the left and a dark rim opposite.
fn dropsAt(pos: vec2f) -> Drop {
  let cell = 34.0 * U.viewport.z;
  let p = pos / cell;
  let id = floor(p);
  let f = fract(p);
  var drop = Drop(vec2f(0.0), 0.0, 0.0, 0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let cid = id + o + vec2f(4096.0, 8192.0);
      if (hash(cid) > 0.45 * U.condensation + 0.04) { continue; }
      let centre = o + vec2f(0.2) + vec2f(hash(cid + vec2f(3.0, 7.0)), hash(cid + vec2f(11.0, 2.0))) * 0.6;
      let size = hash(cid + vec2f(23.0, 19.0));
      let r = 0.1 + 0.32 * size * size;
      let q = (f - centre) / vec2f(r, r * 1.12);
      let d2 = dot(q, q);
      if (d2 < 1.0) {
        let inside = 1.0 - smoothstep(0.82, 1.0, d2);
        if (inside > drop.inside) {
          let dir = q / max(sqrt(d2), 0.0001);
          drop = Drop(
            -q * r * cell * 0.9 * inside,
            inside,
            1.0 - smoothstep(0.0, 0.32, length(q - vec2f(-0.35, -0.42))),
            smoothstep(0.5, 1.0, d2) * (0.5 + 0.5 * dot(dir, vec2f(0.7071, 0.7071))),
          );
        }
      }
    }
  }
  return drop;
}

// Terrarium: the mist of tiny droplets between the big ones, thickest high on the glass,
// clears inside each drop; drops brighten what they hold and catch the light.
fn condensation(pos: vec2f, color: vec3f, blurred: vec3f, drop: Drop) -> vec3f {
  let y = pos.y / U.viewport.y;
  let patchy = 0.75 + 0.25 * cellNoise(pos / (120.0 * U.viewport.z) + vec2f(20.0, 20.0));
  let mist = U.condensation * (0.3 + 0.7 * (1.0 - smoothstep(0.1, 0.9, y))) * patchy * (1.0 - drop.inside);
  let level = clamp(dot(toLinear(U.skyTopColor.rgb), vec3f(0.33)) * 1.6, 0.2, 1.0);
  var c = mix(color, blurred * 0.92 + vec3f(0.85, 0.87, 0.86) * 0.14 * level, mist * 0.55);
  c *= 1.0 + 0.1 * drop.inside;
  c *= 1.0 - 0.35 * drop.rim * drop.inside;
  return c + vec3f(1.0, 0.98, 0.94) * drop.light * drop.inside * 0.7 * level;
}

/** Fine streaks along a direction: noise stretched far along it, as ice crystals grow in feathers. */
fn streaks(pos: vec2f, dir: vec2f, scale: f32, seed: f32) -> f32 {
  let q = vec2f(dot(pos, dir), dot(pos, vec2f(-dir.y, dir.x)));
  return cellNoise(q / vec2f(scale * 9.0, scale) + vec2f(seed, seed * 1.7));
}

// Winter: ice growing in from the edges of the pane, thickest in the corners: feathery
// crystals pointing inward, glinting, and through them the view blurred and pale.
fn iceAt(pos: vec2f, color: vec3f, blurred: vec3f) -> vec3f {
  let p = pos / U.viewport.y;
  let w = U.viewport.x / U.viewport.y;
  let toSide = min(p.x, w - p.x);
  let toEnd = min(p.y, 1.0 - p.y);
  let z = U.viewport.z;
  let n = cellNoise(pos / (70.0 * z)) * 0.6 + cellNoise(pos / (23.0 * z) + vec2f(40.0, 0.0)) * 0.4;
  let reach = 0.05 + 0.13 * U.frostEdge;
  let near = min(min(toSide, toEnd), (toSide + toEnd) * 0.55) + (n - 0.5) * 0.1;
  let edge = 1.0 - smoothstep(reach * 0.2, reach, near);
  // Crystals grow inward: their feathers run toward the middle of the pane.
  let inward = normalize(vec2f(w * 0.5, 0.5) - p + vec2f(0.0001));
  let side = vec2f(-inward.y, inward.x);
  let a = streaks(pos, normalize(inward + side * 0.6), 7.0 * z, 3.0);
  let b = streaks(pos, normalize(inward - side * 0.6), 5.0 * z, 9.0);
  let c = streaks(pos, inward, 12.0 * z, 17.0);
  let feathers = smoothstep(0.55, 0.85, max(max(a, b), c));
  let glitter = step(0.985, hash(floor(pos / max(z, 0.5)) + vec2f(4096.0, 4096.0)));
  let ice = edge * clamp(U.frostEdge, 0.0, 1.0);
  let level = clamp(dot(toLinear(U.glassColor.rgb), vec3f(0.33)) * 1.4, 0.25, 1.0);
  var out = mix(color, blurred * 0.8 + vec3f(0.8, 0.86, 0.93) * 0.22 * level, ice * 0.7);
  out += vec3f(0.88, 0.93, 1.0) * feathers * ice * 0.22 * level;
  return out + vec3f(1.0) * glitter * ice * 0.6 * level;
}

// Pressed flowers: a few foxing spots, the brown freckles old paper gathers.
fn aged(pos: vec2f, color: vec3f) -> vec3f {
  let z = U.viewport.z;
  let spots = smoothstep(0.8, 0.9, cellNoise(pos / (14.0 * z) + vec2f(70.0, 70.0))) * smoothstep(0.55, 0.8, cellNoise(pos / (90.0 * z) + vec2f(40.0, 40.0)));
  return color * mix(vec3f(1.0), vec3f(0.92, 0.84, 0.7), spots * 0.35);
}

// Stacks the glass, then the layers from farthest to nearest, then the sharp layer at the glass.
@fragment
fn composite(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // The relief bends what's behind it, so everything is read from a slightly shifted spot.
  let slope = reliefSlope(pos.xy);
  // How much this pixel is a flower touching the glass, read before any refraction.
  // A surface pressed on the pane sits at the relief itself, so the relief bends it
  // far less than what's behind, and the pane's sparkle and grain lie lighter on it.
  let here = clamp(vec2i(pos.xy), vec2i(0), vec2i(U.viewport.xy) - 1);
  let hereCover = textureLoad(sceneColor, here, 0).a;
  let hereDistance = textureLoad(sceneDistance, here, 0).r / max(hereCover, 0.0001);
  let pressed = (1.0 - smoothstep(${(CLEAR_DEPTH * 0.5).toFixed(3)}, ${(CLEAR_DEPTH * 1.8).toFixed(3)}, hereDistance)) * hereCover;
  var bent = pos.xy + slope * ${BUMP_REFRACTION.toFixed(2)} * U.viewport.z * U.texture * (1.0 - 0.7 * pressed);
  // Terrarium: drops of condensation lens what's behind them.
  var drop = Drop(vec2f(0.0), 0.0, 0.0, 0.0);
  if (U.condensation > 0.0) {
    drop = dropsAt(pos.xy);
    bent += drop.lens;
  }
  let uv = bent / U.viewport.xy;
  // The sky through the window: the glass colour low down, where the haze sits, giving
  // way to the sky-top colour high up — a gradient, not a flat tint.
  var color = backdropAt(pos.xy);
  // Bare glass is the frost at its deepest, so the veiled back plants melt into it.
  color = mix(color, milkAt(pos.xy), 0.25 * clamp(U.veil, 0.0, 1.0));
  // flowerOpacity: the layers hold premultiplied colour and coverage, so scaling them
  // makes the plants genuinely see-through — the sky and glass show through them.
  let opacity = clamp(U.flowerOpacity, 0.0, 1.0);
  let l4 = textureSampleLevel(layer4, bilinear, uv, 0.0) * opacity;
  let l3 = textureSampleLevel(layer3, bilinear, uv, 0.0) * opacity;
  let l2 = textureSampleLevel(layer2, bilinear, uv, 0.0) * opacity;
  let l1 = textureSampleLevel(layer1, bilinear, uv, 0.0) * opacity;
  color = over(l4, color);
  color = over(l3, color);
  color = over(l2, color);
  color = over(l1, color);
  let px = clamp(vec2i(bent), vec2i(0), vec2i(U.viewport.xy) - 1);
  let sharp = textureLoad(sceneColor, px, 0);
  let distance = textureLoad(sceneDistance, px, 0).r / max(sharp.a, 0.0001);
  let l0 = sharp * share(0.0, distance) * opacity;
  color = over(l0, color);
  // How deep this pixel sits, in layers (0 at the glass, 4 at the back, bare glass behind
  // everything), read from what's actually seen: each layer weighted by its blurred
  // coverage, front to back. Read from the sharp scene instead, a far stem blurred away
  // to nothing still cut its exact outline out of the shadows and glow around it, which
  // showed as crisp pale lines.
  var hidden = 1.0 - l0.a;
  var hereLayer = 0.0;
  hereLayer += hidden * l1.a * 1.0; hidden *= 1.0 - l1.a;
  hereLayer += hidden * l2.a * 2.0; hidden *= 1.0 - l2.a;
  hereLayer += hidden * l3.a * 3.0; hidden *= 1.0 - l3.a;
  hereLayer += hidden * l4.a * 4.0; hidden *= 1.0 - l4.a;
  hereLayer += hidden * ${LAYERS}.5;

  // Scattering. Frosted glass doesn't only blur: it spreads part of the light that
  // passes through it far wider than the blur itself, so plants deep behind the pane
  // dissolve into a soft luminous glow, colour bleeds onto the bare glass around
  // them, and bright blooms glow out into the milk. Read from the widest layer at a
  // ring of offsets, over the same sky, and blended in by depth: bare glass and far
  // plants take it fully, anything near the glass barely at all, so contact stays crisp.
  let reach = vec2f(0.035 * U.viewport.y / U.viewport.x, 0.035);
  var wide = textureSampleLevel(layer4, bilinear, uv, 0.0) * 0.2 * opacity;
  wide += textureSampleLevel(layer4, bilinear, uv + reach * vec2f(1.0, 0.0), 0.0) * 0.2 * opacity;
  wide += textureSampleLevel(layer4, bilinear, uv + reach * vec2f(-1.0, 0.0), 0.0) * 0.2 * opacity;
  wide += textureSampleLevel(layer4, bilinear, uv + reach * vec2f(0.0, 1.0), 0.0) * 0.2 * opacity;
  wide += textureSampleLevel(layer4, bilinear, uv + reach * vec2f(0.0, -1.0), 0.0) * 0.2 * opacity;
  // Over the scene itself, not half-mixed with the pale glass colour, which whitened the sky.
  let glow = over(wide, color);
  let depth = clamp(hereLayer / (LAYERS - 1.0), 0.0, 1.0);
  color = mix(color, glow, U.scatter * 0.45 * depth);
  // Bright blooms spill light into the glass around them, warm like daylight.
  let bright = smoothstep(0.45, 0.95, dot(glow, vec3f(0.3333)));
  color += vec3f(1.0, 0.97, 0.9) * (U.scatter * 0.12 * bright * (0.3 + 0.7 * depth));

  // The plant's shadow falls on the pane over everything behind it: a soft grey-green
  // darkening, strongest where the far leaves mass together.
  // Shade is lit by the blue sky, not the warm sun, so shadows are cool rather than
  // grey; and they never go fully dark, because daylight scatters into them.
  let shadow = castShadowAt(uv, px, hereLayer) * clamp(U.castShadow, 0.0, 1.0) * 0.9;
  color = mix(color, color * vec3f(0.42, 0.5, 0.64), shadow);

  // The scenes' own finishes (scenes.ts).
  let look = u32(U.look + 0.5);
  if (look == ${LOOK_INDEX.print}u) {
    return vec4f(mono(printed(pos.xy, color)), 1.0);
  }
  if (look == ${LOOK_INDEX.water}u) { color = underwater(pos.xy, color); }
  if (look == ${LOOK_INDEX.winter}u && U.particles > 0.0) { color = snowfall(pos.xy, color); }
  if (look == ${LOOK_INDEX.terrarium}u && U.glow > 0.0) { color = fireflies(pos.xy, color); }
  if (U.condensation > 0.0 || U.frostEdge > 0.0) {
    // What the ice and the mist show: the scene as the blurred layers carry it.
    let blurred = over(l2, over(l3, over(l4, backdropAt(pos.xy))));
    if (U.condensation > 0.0) { color = condensation(pos.xy, color, blurred, drop); }
    if (U.frostEdge > 0.0) { color = iceAt(pos.xy, color, blurred); }
  }
  if (look == ${LOOK_INDEX.paper}u) { color = aged(pos.xy, color); }

  let sheen = cellNoise(pos.xy / (${SHEEN_SIZE.toFixed(2)} * U.viewport.z)) - 0.5;
  // Inside the reflection the grid's edges catch more light and sparkle.
  let reflection = shine(pos.xy) * U.shine;
  let surface = U.texture * (1.0 - 0.5 * pressed);
  let sparkle = glint(slope) * 0.28 * U.sparkle * surface * (1.0 + 2.5 * reflection);
  color = max(color * (1.0 + 0.08 * sheen * surface) + vec3f(sparkle), vec3f(0.0));
  color = backlight(pos.xy, color);
  // The low sun: it lights the frost itself, so it lands on everything behind the pane
  // alike, screened over the scene; fern shadows outside cut it into soft fronds and
  // dim the scene a little where they fall. The relief catches it, so the pane's
  // texture glints gold in the light.
  let sunAmount = clamp(U.sun, 0.0, 1.0);
  if (sunAmount > 0.0) {
    let sunHere = sunAt(pos.xy);
    let fern = fernShadow(pos.xy) * clamp(U.leafShadow, 0.0, 1.0) * smoothstep(0.3, 0.75, sunHere);
    let sunLight = sunHere * sunAmount * (1.0 - 0.5 * fern);
    let gold = toLinear(U.sunColor.rgb);
    color = mix(color, color * vec3f(0.66, 0.68, 0.74), fern * sunAmount * 0.3 * smoothstep(0.15, 0.7, sunHere));
    // Sunlight through frost tints what's behind it gold and lifts it, rather than
    // laying a flat orange over the blue sky, which read as peach.
    let sunlitColor = color * gold * 1.6 + gold * 0.18;
    color = mix(color, sunlitColor, smoothstep(0.05, 0.9, sunLight));
    // Glare: the frost scatters the sun into a luminous bloom that adds light, warm
    // white at its core where it's strongest and gold toward its edges.
    let glare = sunLight * sunLight;
    let glareColor = mix(gold, vec3f(1.0, 0.96, 0.86), smoothstep(0.3, 1.0, sunLight));
    color += glareColor * glare * 0.75;
    // Each cushion of the glass catches the low sun on its own: the faces turned toward
    // it flare gold and their far edges fall into shadow, so in the light the pane reads
    // as glittering hammered glass rather than an even grid.
    let g = glint(slope);
    // Stronger than the texture alone: in direct sun the pane's relief jumps out.
    let catchLight = min(sunLight * 1.4, 1.0) * clamp(U.texture * 1.6, 0.0, 1.0);
    color *= 1.0 - 0.3 * max(-g, 0.0) * catchLight;
    // A bright pin of light on each crest: the sparkle that makes glass read as glass.
    let crest = pow(max(g, 0.0), 2.0);
    color += mix(gold, vec3f(1.0, 0.95, 0.85), 0.4) * max(g, 0.0) * catchLight * 2.2;
    color += vec3f(1.0, 0.97, 0.9) * crest * catchLight * smoothstep(0.35, 0.85, sunLight) * 3.0;
  }
  // And the light halos around the brightest blooms, bleeding into the milk.
  color += vec3f(1.0, 0.98, 0.92) * (haloAt(uv) * 0.3);

  // Glass away from the reflection sits a shade darker, so the reflected light reads even over
  // pale glass; the reflection then adds on top, like a screen blend.
  color *= 1.0 - 0.09 * U.shine * (1.0 - min(reflection / max(U.shine, 0.001), 1.0));
  // Warm, like sunlight.
  let sun = vec3f(1.0, 0.93, 0.78);
  color = color + (sun - color) * 0.3 * reflection;

  var out = grade(pow(color, vec3f(1.0 / 2.2)));
  out += (hash(pos.xy + vec2f(4096.0, 0.0)) - 0.5) * 0.03 * U.grain * (1.0 - 0.4 * pressed);
  return vec4f(mono(out), 1.0);
}
`;
