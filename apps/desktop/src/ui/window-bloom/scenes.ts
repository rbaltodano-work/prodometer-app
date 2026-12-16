// The scenes Window Bloom can show, besides its original garden. Each one is a mesh (built by
// geometry.ts from the same generators: petals, leaves, tubes, blades) and a finish (the
// `look`, applied by shader.ts), in a daytime and a night-time version. The night version is
// for a dark page.
//
// Every scene but the print is seen through the garden's own textured pane, with its depth
// blur: what presses the glass is crisp, what stands back softens into the light.
//
//   - underwater: kelp, sea grass, anemones and coral behind the pane, with light
//     rippling down from the surface and specks drifting in the water.
//   - terrarium: moss, ferns, succulents and mushrooms in a glass case, condensation on the
//     inside of the glass; fireflies at night.
//   - winter: bare branches with berries, dried grass and snowdrops; snow on every
//     upward-facing surface, snow falling, ice growing in from the edges of the pane.
//   - print: the original garden printed as a two-ink risograph, halftone dots slightly out
//     of register on paper.
//   - pressed: flowers and leaves flattened and laid out on paper under glass, with the
//     shadows of leaves outside drifting across them.

import { PRESETS, type WindowBloomConfig } from './constants';
import type { GardenScene } from './geometry';

export const SCENES = ['garden', 'underwater', 'terrarium', 'winter', 'print', 'pressed'] as const;
export type WindowBloomScene = (typeof SCENES)[number];

type SceneSpec = {
  /** The mesh it is drawn from. */
  mesh: GardenScene;
  /** Its settings over the defaults, by day. */
  day: Partial<WindowBloomConfig>;
  /** Its settings over the defaults, at night (a dark page). */
  night: Partial<WindowBloomConfig>;
};

const UNDERWATER: Partial<WindowBloomConfig> = {
  look: 'water',
  skyTopColor: '#a6e6ee',
  glassColor: '#0c4a66',
  backgroundColor: '#1a6a85',
  foliageColor: '#5f8f86',
  foliage: 0.45,
  leafColor: '#8c7d2c',
  throatColor: '#b4b552',
  accentColor: '#ff7d5e',
  accent2Color: '#ffe0ec',
  cosmosColor: '#ffa04a',
  wildColor: '#a070dc',
  stoneColor: '#5d6e72',
  sunColor: '#e8fff6',
  sun: 0,
  caustics: 0.85,
  particles: 0.6,
  haze: 0.3,
  veil: 0.1,
  shine: 0.08,
  castShadow: 0.25,
  scatter: 0.55,
  backlight: 0.15,
  sway: 0.8,
  windSpeed: 0.4,
};

const TERRARIUM: Partial<WindowBloomConfig> = {
  look: 'terrarium',
  skyTopColor: '#ebe6d8',
  glassColor: '#cfc8b0',
  backgroundColor: '#d4cdb6',
  foliageColor: '#3b2d22',
  foliage: 0.9,
  leafColor: '#3f7a3a',
  throatColor: '#a8c45c',
  accentColor: '#9a5a36',
  accent2Color: '#eadcc0',
  daisyColor: '#6f9f8a',
  wildColor: '#5f8f4f',
  stoneColor: '#8b8478',
  sunColor: '#ffe2b0',
  sun: 0.35,
  condensation: 0.8,
  haze: 0.12,
  shine: 0.35,
  castShadow: 0.45,
  scatter: 0.3,
  sway: 0.12,
  windSpeed: 0.5,
};

const WINTER: Partial<WindowBloomConfig> = {
  look: 'winter',
  skyTopColor: '#8ea7c0',
  glassColor: '#e3e9ee',
  backgroundColor: '#dfe6ec',
  foliageColor: '#f2f6fa',
  foliage: 0.8,
  leafColor: '#4f6b4a',
  throatColor: '#7da05a',
  dryColor: '#bba783',
  daisyColor: '#fbfcfd',
  centerColor: '#8f7048',
  accentColor: '#b51f2b',
  stoneColor: '#eef3f7',
  sunColor: '#fff1d6',
  sun: 0.25,
  snow: 1,
  particles: 0.8,
  frostEdge: 0.7,
  haze: 0.12,
  veil: 0,
  castShadow: 0.3,
  scatter: 0.55,
  sway: 0.25,
};

const PRINT: Partial<WindowBloomConfig> = {
  look: 'print',
  backgroundColor: '#f2ecdf',
  accentColor: '#ff4fa3',
  accent2Color: '#2f5fb3',
  maxBlur: 14,
  haze: 0.05,
  texture: 0,
  grain: 0,
  shine: 0,
  sparkle: 0,
  scatter: 0.15,
  castShadow: 0.35,
};

const PRESSED: Partial<WindowBloomConfig> = {
  look: 'paper',
  backgroundColor: '#efe6d2',
  glassColor: '#efe6d2',
  skyTopColor: '#efe6d2',
  lilyColor: '#efe3cf',
  pinkLilyColor: '#b48bb5',
  cosmosColor: '#d98a9a',
  daisyColor: '#f3ead2',
  wildColor: '#8c6fb0',
  breathColor: '#f2ead8',
  centerColor: '#c08a2e',
  leafColor: '#6b7a45',
  throatColor: '#b3a35a',
  stamenColor: '#9b5a2a',
  dryColor: '#a88c5a',
  sunColor: '#ffd9a0',
  sun: 0.5,
  leafShadow: 0.75,
  texture: 0.25,
  grain: 0.35,
  shine: 0.12,
  sparkle: 0,
  castShadow: 0.7,
  contactBlur: 0,
  maxBlur: 10,
  haze: 0,
  veil: 0,
  scatter: 0,
  sway: 0.25,
};

export const SCENE_SPECS: Record<WindowBloomScene, SceneSpec> = {
  garden: { mesh: 'garden', day: {}, night: PRESETS.midnight },
  underwater: {
    mesh: 'reef',
    day: UNDERWATER,
    night: {
      ...UNDERWATER,
      skyTopColor: '#0f3a56',
      glassColor: '#020b16',
      backgroundColor: '#041726',
      foliageColor: '#0a1a1c',
      foliage: 0.4,
      accent2Color: '#7ff5ff',
      caustics: 0.15,
      glow: 1,
      particles: 0.5,
      flowerBrightness: 0.35,
      backlight: 0,
    },
  },
  terrarium: {
    mesh: 'terrarium',
    day: TERRARIUM,
    night: {
      ...TERRARIUM,
      skyTopColor: '#161c26',
      glassColor: '#0a0e12',
      backgroundColor: '#0d1116',
      foliageColor: '#07090a',
      accent2Color: '#b8ff9c',
      sunColor: '#9fb8e8',
      sun: 0.25,
      glow: 1,
      condensation: 0.6,
      shine: 0.15,
      flowerBrightness: 0.4,
    },
  },
  winter: {
    mesh: 'winter',
    day: WINTER,
    night: {
      ...WINTER,
      skyTopColor: '#0c1428',
      glassColor: '#2a3550',
      backgroundColor: '#233050',
      foliageColor: '#8d9bb8',
      sunColor: '#a9c0f0',
      sun: 0.4,
      particles: 0.6,
      flowerBrightness: 0.55,
      scatter: 0.4,
    },
  },
  print: {
    mesh: 'garden',
    day: PRINT,
    night: { ...PRESETS.midnight, ...PRINT, backgroundColor: '#1b1a24', accentColor: '#ff6fb5', accent2Color: '#5ac8e8', flowerBrightness: 0.8 },
  },
  pressed: {
    mesh: 'pressed',
    day: PRESSED,
    night: { ...PRESSED, backgroundColor: '#1d1c1f', glassColor: '#1d1c1f', skyTopColor: '#1d1c1f', sunColor: '#a9bde8', sun: 0.25, leafShadow: 0.5, flowerBrightness: 0.85 },
  },
};
