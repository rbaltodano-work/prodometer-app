import { LOOK_INDEX, type WindowBloomConfig } from './constants';

type Field = readonly [name: string, floats: 1 | 4];

// One list drives the WGSL struct, the byte offsets and the packing. vec4 fields first keeps
// WGSL's 16-byte alignment without padding.
const FIELDS = [
  ['lilyColor', 4],
  ['pinkLilyColor', 4],
  ['cosmosColor', 4],
  ['daisyColor', 4],
  ['wildColor', 4],
  ['breathColor', 4],
  ['centerColor', 4],
  ['throatColor', 4],
  ['stamenColor', 4],
  ['leafColor', 4],
  ['backgroundColor', 4],
  ['glassColor', 4],
  ['skyTopColor', 4],
  ['foliageColor', 4],
  ['sunColor', 4],
  ['accentColor', 4],
  ['accent2Color', 4],
  ['stoneColor', 4],
  ['dryColor', 4],
  ['viewport', 4],
  ['time', 1],
  ['sway', 1],
  ['windSpeed', 1],
  ['frost', 1],
  ['maxBlur', 1],
  ['contactBlur', 1],
  ['haze', 1],
  ['grain', 1],
  ['texture', 1],
  ['shine', 1],
  ['backlight', 1],
  ['castShadow', 1],
  ['scatter', 1],
  ['monochrome', 1],
  ['flowerBrightness', 1],
  ['flowerOpacity', 1],
  ['foliage', 1],
  ['sun', 1],
  ['leafShadow', 1],
  ['veil', 1],
  ['sparkle', 1],
  ['look', 1],
  ['snow', 1],
  ['caustics', 1],
  ['glow', 1],
  ['sunShift', 1],
  ['particles', 1],
  ['condensation', 1],
  ['frostEdge', 1],
] as const satisfies readonly Field[];

type FieldName = (typeof FIELDS)[number][0];

const OFFSETS = {} as Record<FieldName, number>;
let cursor = 0;
for (const [name, floats] of FIELDS) {
  OFFSETS[name] = cursor;
  cursor += floats;
}

/** Floats in the uniform buffer, rounded up to WGSL's 16-byte struct size. */
export const UNIFORM_FLOATS = Math.ceil(cursor / 4) * 4;

/** Byte offset of `time`, the only field written every frame. */
export const TIME_OFFSET_BYTES = OFFSETS.time * 4;

export const UNIFORM_STRUCT = `struct Uniforms {\n${FIELDS.map(
  ([name, floats]) => `  ${name}: ${floats === 4 ? 'vec4f' : 'f32'},`,
).join('\n')}\n}`;

export type Viewport = { width: number; height: number; pixelRatio: number };

/** Writes everything except `time`, which drawFrame owns. */
export function packUniforms(out: Float32Array, config: WindowBloomConfig, viewport: Viewport) {
  out.set(hexToRgba(config.lilyColor), OFFSETS.lilyColor);
  out.set(hexToRgba(config.pinkLilyColor), OFFSETS.pinkLilyColor);
  out.set(hexToRgba(config.cosmosColor), OFFSETS.cosmosColor);
  out.set(hexToRgba(config.daisyColor), OFFSETS.daisyColor);
  out.set(hexToRgba(config.wildColor), OFFSETS.wildColor);
  out.set(hexToRgba(config.breathColor), OFFSETS.breathColor);
  out.set(hexToRgba(config.centerColor), OFFSETS.centerColor);
  out.set(hexToRgba(config.throatColor), OFFSETS.throatColor);
  out.set(hexToRgba(config.stamenColor), OFFSETS.stamenColor);
  out.set(hexToRgba(config.leafColor), OFFSETS.leafColor);
  out.set(hexToRgba(config.backgroundColor), OFFSETS.backgroundColor);
  out.set(hexToRgba(config.glassColor), OFFSETS.glassColor);
  out.set(hexToRgba(config.skyTopColor), OFFSETS.skyTopColor);
  out.set(hexToRgba(config.foliageColor), OFFSETS.foliageColor);
  out.set(hexToRgba(config.sunColor), OFFSETS.sunColor);
  out.set(hexToRgba(config.accentColor), OFFSETS.accentColor);
  out.set(hexToRgba(config.accent2Color), OFFSETS.accent2Color);
  out.set(hexToRgba(config.stoneColor), OFFSETS.stoneColor);
  out.set(hexToRgba(config.dryColor), OFFSETS.dryColor);
  out.set([viewport.width, viewport.height, viewport.pixelRatio, 0], OFFSETS.viewport);
  out[OFFSETS.sway] = config.sway;
  out[OFFSETS.windSpeed] = config.windSpeed;
  out[OFFSETS.frost] = config.frost;
  out[OFFSETS.maxBlur] = config.maxBlur;
  out[OFFSETS.contactBlur] = config.contactBlur;
  out[OFFSETS.haze] = config.haze;
  out[OFFSETS.grain] = config.grain;
  out[OFFSETS.texture] = config.texture;
  out[OFFSETS.shine] = config.shine;
  out[OFFSETS.backlight] = config.backlight;
  out[OFFSETS.castShadow] = config.castShadow;
  out[OFFSETS.scatter] = config.scatter;
  out[OFFSETS.monochrome] = config.monochrome;
  out[OFFSETS.flowerBrightness] = config.flowerBrightness;
  out[OFFSETS.flowerOpacity] = config.flowerOpacity;
  out[OFFSETS.foliage] = config.foliage;
  out[OFFSETS.sun] = config.sun;
  out[OFFSETS.leafShadow] = config.leafShadow;
  out[OFFSETS.veil] = config.veil;
  out[OFFSETS.sparkle] = config.sparkle;
  out[OFFSETS.look] = LOOK_INDEX[config.look];
  out[OFFSETS.snow] = config.snow;
  out[OFFSETS.caustics] = config.caustics;
  out[OFFSETS.glow] = config.glow;
  out[OFFSETS.sunShift] = config.sunShift;
  out[OFFSETS.particles] = config.particles;
  out[OFFSETS.condensation] = config.condensation;
  out[OFFSETS.frostEdge] = config.frostEdge;
}

export function hexToRgba(hex: string): [number, number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) throw new Error(`[WindowBloom] Not a hex colour: ${hex}`);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}
