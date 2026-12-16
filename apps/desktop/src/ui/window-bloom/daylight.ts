// The garden's "Dynamic" weather: the sky follows this computer's clock. A day is a list of
// moments, each a set of sky and light settings (several are the garden's own presets);
// between two moments every setting blends, colours included, so the sky changes a
// little each minute. The sun crosses the pane from the upper left in the morning to the
// upper right in the evening; at night the moon stands back at the upper left. The swap
// happens in the dark, while neither is showing.
//
// Pure: no clock of its own. The caller passes the time of day.

import { DEFAULTS, PRESETS, type WindowBloomConfig } from './constants';

/** The settings a moment of the day may set: numbers and colours that can blend. */
type Moment = Partial<Record<keyof WindowBloomConfig, number | string>>;

const CLEAR = { ...PRESETS.clear, sun: 0.15, sunColor: '#fff1d0', leafShadow: 0.25, foliage: 0.3, foliageColor: '#6a9a5a' };

const NIGHT = { ...PRESETS.midnight, sunShift: 0.08 };
/** Darkness either side of the swap from moon to sun (or back): no light from either. */
const DARK = { ...PRESETS.midnight, sun: 0, leafShadow: 0 };

const DAWN = {
  skyTopColor: '#5f6fa8',
  glassColor: '#f0c4ae',
  backgroundColor: '#efc8b4',
  foliageColor: '#4a5e4c',
  foliage: 0.8,
  sunColor: '#ffb48a',
  sun: 0.7,
  leafShadow: 0.45,
  haze: 0.3,
  scatter: 0.5,
  castShadow: 0.3,
  flowerBrightness: 0.85,
  sway: 0.25,
  sunShift: 0.02,
};

const DUSK = {
  skyTopColor: '#22305e',
  glassColor: '#b77d8a',
  backgroundColor: '#a87686',
  foliageColor: '#2a3a34',
  foliage: 0.9,
  sunColor: '#ff8a5c',
  sun: 0.45,
  leafShadow: 0.3,
  haze: 0.3,
  scatter: 0.45,
  castShadow: 0.25,
  flowerBrightness: 0.7,
  sway: 0.25,
  sunShift: 1,
};

/** [hour of the day, settings]. Two moments at the same hour are an instant change. */
const DAY: ReadonlyArray<readonly [number, Moment]> = [
  [0, NIGHT],
  [4.5, NIGHT],
  [5.5, { ...DARK, sunShift: 0.08 }],
  [5.5, { ...DARK, sunShift: 0 }],
  [6.5, DAWN],
  [8.5, { ...CLEAR, sunShift: 0.15 }],
  [12.5, { ...PRESETS.sunny, sun: 0.2, sunColor: '#fff4dc', sunShift: 0.5 }],
  [16, { ...CLEAR, sunShift: 0.75 }],
  [18.5, { ...PRESETS.golden, sunShift: 0.92 }],
  [20, DUSK],
  [21, { ...DARK, sunShift: 1 }],
  [21, { ...DARK, sunShift: 0.08 }],
  [22, NIGHT],
  [24, NIGHT],
];

/** Hours since midnight, 0–24, of a time on this computer's clock. */
export function hourOf(date: Date): number {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

/** The sky and light at `hour` (0–24): the two moments around it, blended. */
export function daylight(hour: number): Partial<WindowBloomConfig> {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < DAY.length - 2 && DAY[i + 1]![0] <= h) i++;
  const [h0, a] = DAY[i]!;
  const [h1, b] = DAY[i + 1]!;
  const t = h1 > h0 ? (h - h0) / (h1 - h0) : 1;
  return blend(a, b, smooth(t));
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Every setting either moment has, blended by t; one only one of them has is taken from the defaults on the other side. */
function blend(a: Moment, b: Moment, t: number): Partial<WindowBloomConfig> {
  const out: Moment = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as Array<keyof WindowBloomConfig>);
  for (const key of keys) {
    const from = a[key] ?? DEFAULTS_FOR_BLEND[key];
    const to = b[key] ?? DEFAULTS_FOR_BLEND[key];
    if (typeof from === 'number' && typeof to === 'number') out[key] = from + (to - from) * t;
    else if (typeof from === 'string' && typeof to === 'string') out[key] = mixHex(from, to, t);
  }
  return out as Partial<WindowBloomConfig>;
}

const DEFAULTS_FOR_BLEND: Moment = DEFAULTS;

/** Two "#rrggbb" (or "#rgb") colours mixed in their sRGB values. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = rgb(a);
  const cb = rgb(b);
  return `#${ca.map((c, i) => Math.round(c + (cb[i]! - c) * t).toString(16).padStart(2, '0')).join('')}`;
}

function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = Number.parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
