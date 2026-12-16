export type WindowBloomConfig = {
  /** White Oriental lily tepals, any hex (#rgb or #rrggbb). */
  lilyColor: string;
  /** The open pink lily low in the scene. */
  pinkLilyColor: string;
  /** Cosmos petals: soft pink, whitening toward the centre. */
  cosmosColor: string;
  /** Daisy petals. */
  daisyColor: string;
  /** The small five-petal purple wildflowers. */
  wildColor: string;
  /** Baby's breath blossoms. */
  breathColor: string;
  /** Flower centres: the daisy and cosmos discs. */
  centerColor: string;
  /** The green-yellow throat flush in the lilies; also tints filaments and stigmas. */
  throatColor: string;
  /** Pollen-covered anthers. */
  stamenColor: string;
  /** Leaves. Stems are a deeper shade of this in the shader. */
  leafColor: string;
  /** Clean backdrop the garden stands against; distant stems fade into it slightly. */
  backgroundColor: string;
  /** The deep tone that rises from the bottom of the frame behind the glass (glass mode), like greenery far behind the pane. */
  foliageColor: string;
  /** How strongly that deep tone fills the lower backdrop, with softly darkened corners (glass mode). 0 = sky only, 1 = full. */
  foliage: number;
  /** Colour of the low sun (glass mode): the light slanting across the pane and the warmth it gives the flowers. */
  sunColor: string;
  /** Strength of the low sun from the upper left (glass mode): a warm glow and soft shaft across the pane, golden glints in the glass texture, and warm key light on the flowers. 0 = off. */
  sun: number;
  /** Soft, dappled shadows of leaves outside the window, falling through the sun and drifting slowly (glass mode). Only show where the sun does. 0–1. */
  leafShadow: number;
  /** The sky high in the frame (glass mode): the top of the gradient behind the glass, which fades down into `glassColor` low in the frame. */
  skyTopColor: string;
  /** Wind strength. 0 = still, 0.5 = the default breeze, 1 = windy; higher works too. The `wind` prop sets this on a friendlier scale. */
  sway: number;
  /** How fast the wind moves: 1 = normal, 0.5 = half as fast (a lazier breeze), 2 = twice as fast. Only the wind and leaf shadows; `speed` still scales everything. The `windSpeed` prop sets this. */
  windSpeed: number;
  /** The milky colour of the frosted glass (glass mode); what everything fades into with distance. */
  glassColor: string;
  /** Shape of the blur curve from the glass back (glass mode). 10 = blur grows evenly with distance; higher softens near flowers sooner; lower keeps them crisp and saves the blur for the back. */
  frost: number;
  /** Blur of the farthest flowers, in points (glass mode). Everything between the glass and them scales with it: double this, double the blur. */
  maxBlur: number;
  /** Blur, in points, of a flower touching the glass (glass mode). 0 = crystal clear; a few points = softly frosted. Fades out as the petal lifts off; nothing else is affected. */
  contactBlur: number;
  /** How fast colour fades into the glass with distance (glass mode). 0 = never, 1 = strongly. */
  haze: number;
  /** Strength of the etched-glass grain (glass mode). 0–1. */
  grain: number;
  /** Strength of the glass's fine woven grid texture (glass mode). 0–1. */
  texture: number;
  /** Strength of the soft light reflected across the glass (glass mode). 0–1. */
  shine: number;
  /** How brightly the glass grid catches the light everywhere on the pane (glass mode): the glints on each cushion edge and crest. Unlike `texture`, it doesn't bend the view behind. 1 = default; 2 = twice as bright. */
  sparkle: number;
  /** Strength of the light glowing behind the glass (glass mode). 0–1. */
  backlight: number;
  /** Strength of the shadows daylight casts through the garden (glass mode), 0–1. Plants near the glass throw dark, tight shadows; far ones faint, wide ones. */
  castShadow: number;
  /** Black and white. 0 = full colour, 1 = monochrome; in between fades the colour out. The `monochrome` prop sets this. */
  monochrome: number;
  /** Brightness of the plants themselves: 1 = as lit, lower dims every flower, leaf and stem without touching the sky or glass. */
  flowerBrightness: number;
  /** Opacity of the plants: 1 = solid, lower makes them see-through, so the sky and glass show through and they read softer. 0–1. */
  flowerOpacity: number;
  /** How much light the frosted glass scatters: far plants spread into a soft luminous glow across the pane, and bright blooms bleed light around them (glass mode). 0–1. */
  scatter: number;
  /** The milky frost veil (glass mode), 0–1: the further a plant sits behind the glass, the more it fades into the colour behind the glass, and the bare glass turns a little milky. Plants touching the pane stay crisp and full colour. 0 = off. */
  veil: number;
  /** How the scene is finished (glass mode): through frosted glass, through aquarium water, through a terrarium's damp glass, through a frozen winter window, as a two-ink risograph print, or pressed on paper under glass. */
  look: WindowBloomLook;
  /** A scene's own accent: anemone and coral, mushroom caps, winter berries; in a print, the first ink. */
  accentColor: string;
  /** A second accent: coral and tentacle tips, mushroom gills, what glows at night; in a print, the second ink. */
  accent2Color: string;
  /** Rocks, pebbles and snow banks. */
  stoneColor: string;
  /** Dried grass, seed heads and bark. */
  dryColor: string;
  /** Snow lying on every upward-facing surface, 0–1. */
  snow: number;
  /** Water look: rippling light on the plants and shafts of light from the surface, 0–1. */
  caustics: number;
  /** Light of its own at night: coral and anemone tips, glowing mushrooms, fireflies, 0–1. */
  glow: number;
  /** Where the sun stands: 0 = upper left (as tuned), 0.5 = high in the middle, 1 = upper right. Moves its glow, its light on the plants and the shadows. */
  sunShift: number;
  /** Things drifting in front of the scene, 0–1: falling snow (winter), specks in the water (water look). */
  particles: number;
  /** Terrarium look: drops of condensation on the inside of the glass, and the mist between them, 0–1. */
  condensation: number;
  /** Winter look: ice crystals growing in from the edges of the pane, 0–1. */
  frostEdge: number;
};

/** The finishes a scene can have (WindowBloomConfig.look). */
export const LOOKS = ['glass', 'water', 'terrarium', 'winter', 'print', 'paper'] as const;
export type WindowBloomLook = (typeof LOOKS)[number];
/** Each look's number in the shader. */
export const LOOK_INDEX = Object.fromEntries(LOOKS.map((look, i) => [look, i])) as Record<WindowBloomLook, number>;

export const DEFAULTS = {
  lilyColor: '#f6f1e6',
  pinkLilyColor: '#858ae3',
  cosmosColor: '#f0a4bc',
  daisyColor: '#fdfdf7',
  wildColor: '#9985d8',
  breathColor: '#fbfbf5',
  centerColor: '#eaa915',
  throatColor: '#bcc96e',
  stamenColor: '#b26a24',
  leafColor: '#4a6e38',
  backgroundColor: '#eef6fc',
  skyTopColor: '#80b3f2',
  foliageColor: '#3e5a48',
  foliage: 0,
  sunColor: '#ffc46b',
  sun: 0,
  leafShadow: 0,
  sway: 0.5,
  windSpeed: 1,
  glassColor: '#e9f3fb',
  frost: 18,
  maxBlur: 56,
  contactBlur: 2.5,
  haze: 0.2,
  grain: 0.4,
  texture: 0.4,
  shine: 0.2,
  sparkle: 1,
  backlight: 0,
  castShadow: 0.6,
  monochrome: 0,
  flowerBrightness: 1,
  flowerOpacity: 1,
  scatter: 0.5,
  veil: 0,
  look: 'glass',
  accentColor: '#ff7a5c',
  accent2Color: '#ffd6e8',
  stoneColor: '#8b8478',
  dryColor: '#bba783',
  snow: 0,
  caustics: 0,
  glow: 0,
  sunShift: 0,
  particles: 0,
  condensation: 0,
  frostEdge: 0,
} as const satisfies WindowBloomConfig;

/** Weather / season moods for the world behind the glass, set with the `preset` prop. */
export type WindowBloomPreset = 'clear' | 'golden' | 'sunny' | 'autumn' | 'rainy' | 'midnight';

/**
 * Each preset is only the sky and the light that comes through it: the top and bottom
 * of the gradient behind the glass (`skyTopColor` fading down into `glassColor`, with
 * `backgroundColor` tracking the low sky), plus the atmosphere settings that sell the
 * weather — haze, backlight, shine, cast shadows, scatter. The flowers keep their
 * colours (rainy only dims them a touch, the way overcast light does). `config`
 * still wins over a preset, field by field.
 */
export const PRESETS = {
  /** The current look, exactly as tuned: clear blue sky over whitish haze. The default. */
  clear: {},
  /** Golden hour through a garden window: a hazy blue-grey sky, soft green below, a low warm sun slanting in from the upper left with soft leaf shadows drifting through it, and a slow, light breeze. */
  golden: {
    skyTopColor: '#7aa3c8',
    glassColor: '#c4cfb8',
    backgroundColor: '#c4cfb8',
    foliageColor: '#5a8449',
    foliage: 1,
    sunColor: '#ffab3d',
    sun: 1,
    leafShadow: 0.6,
    sway: 0.3,
    haze: 0.18,
    backlight: 0.1,
    shine: 0.05,
    castShadow: 0.35,
    scatter: 0.35,
  },
  /** A bright sunny day: a deeper, more saturated blue up top, warm light pooling low, stronger sun shadows and glow, less haze. */
  sunny: {
    skyTopColor: '#2e7cd6',
    glassColor: '#f3ecd4',
    backgroundColor: '#f8f1dc',
    haze: 0.1,
    backlight: 0.35,
    shine: 0.35,
    castShadow: 0.8,
    scatter: 0.4,
  },
  /** An autumn day: a warm milky-cream sky — soft sand up top fading into warm ivory — with heavy haze and scattered light, so the whole pane feels like diffuse late-afternoon glow through frosted glass. Barely saturated; never orange. */
  autumn: {
    skyTopColor: '#d3ba8f',
    glassColor: '#eae0c8',
    backgroundColor: '#eee5d0',
    haze: 0.5,
    backlight: 0.35,
    shine: 0.2,
    castShadow: 0.3,
    scatter: 0.7,
  },
  /** A rainy day: a deep slate sky over a grey horizon, heavy haze, no sun — flat, dim light (the plants themselves sit a little darker), faint shadows, more light scattered in the wet glass. */
  rainy: {
    skyTopColor: '#3d556b',
    glassColor: '#8fa2ab',
    backgroundColor: '#9fb0b8',
    haze: 0.55,
    backlight: 0,
    shine: 0.1,
    castShadow: 0.15,
    scatter: 0.6,
    flowerBrightness: 0.9,
  },
  /** Midnight: a deep navy sky over dark greenery, a cool moon glowing through the frost from the upper left with faint leaf shadows in its light, the flowers dimmed to moonlit silhouettes, and a calm breeze. No warm glows. */
  midnight: {
    skyTopColor: '#0a1328',
    glassColor: '#1c2840',
    backgroundColor: '#18223a',
    foliageColor: '#0c1714',
    foliage: 0.7,
    sunColor: '#9fb8e8',
    sun: 0.45,
    leafShadow: 0.35,
    sway: 0.25,
    windSpeed: 0.7,
    haze: 0.3,
    backlight: 0,
    shine: 0.04,
    sparkle: 0.5,
    castShadow: 0.3,
    scatter: 0.3,
    flowerBrightness: 0.45,
  },
} as const satisfies Record<WindowBloomPreset, Partial<WindowBloomConfig>>;

export const PROP_DEFAULTS = {
  speed: 1,
  paused: false,
  transition: 1,
} as const;

/** Highest pixel ratio the canvas renders at; finer detail than this is lost in the soft light. */
export const MAX_PIXEL_RATIO = 2;

/** Seconds into the wind shown under Reduce Motion; the garden sits near its resting pose. */
export const STILL_TIME = 0;
