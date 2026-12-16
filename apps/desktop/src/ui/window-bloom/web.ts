// WEB PORT: draws Window Bloom on a plain <canvas> with the browser's own WebGPU, in place of
// window-bloom.tsx, use-window-bloom-gpu.ts and use-window-bloom-loop.ts, which are built on
// React Native, react-native-webgpu and Reanimated. Those three are left out; everything
// else in this folder is the original, apart from the changes marked in renderer.ts.
//
// The garden is drawn from the same pieces in the same order: build the pipelines once, the
// targets per canvas size, pack the uniforms, then draw a frame per animation frame. What
// the originals did differently and this does not: a config change blends in over
// `transition` (here the config is fixed for the canvas's life), and rendering runs on a
// Reanimated UI-thread worklet (here, requestAnimationFrame on the page).
//
// Frame rate: a frame is drawn on every animation frame, at the display's rate, and always
// at the screen's own sharpness (up to MAX_PIXEL_RATIO): the resolution never drops. Nothing
// heavy runs on the main thread: the mesh is built in a worker and shared (mesh.ts), the
// pipelines compile asynchronously, and a frame's own work there is about 0.2 ms of
// command encoding. The GPU's share is kept small by drawing at full resolution only what
// can be seen sharp through the glass (near.ts, renderer.ts). On a GPU too slow even for
// that, the work behind the glass is spread over two frames (pace.ts), never the resolution.
//
// Without WebGPU (an older webview, tests) nothing is drawn and nothing fails.

import { DEFAULTS, MAX_PIXEL_RATIO, PRESETS, STILL_TIME, type WindowBloomConfig, type WindowBloomPreset } from './constants';
import { loadGardenMesh } from './mesh';
import { nearDistance, nearIndices } from './near';
import { GpuTimer, WorkGovernor } from './pace';
import { createPipelines, createTargets, destroyPipelines, destroyTargets, drawFrame, writeUniforms, type Frame, type FramePart } from './renderer';
import { hexToRgba, packUniforms, UNIFORM_FLOATS } from './uniforms';

export interface WindowBloomOptions {
  /** View the garden through the frosted glass. Default true. */
  glass?: boolean;
  preset?: WindowBloomPreset;
  /** Playback rate. 1 = normal. */
  speed?: number;
  /** Fine tuning over the preset, field by field. */
  config?: Partial<WindowBloomConfig>;
}

/** Where the canvas lives: how big it should be, what to watch for that changing, and whether to hold still. */
export interface WindowBloomHost {
  /** The canvas's size in CSS pixels. */
  size(): { width: number; height: number };
  /** Elements whose size decides size(). */
  watch: Element[];
  /** True while nothing should be drawn: time stands still and the last frame stays. */
  paused(): boolean;
}

/** A longer gap than this (a hidden window, a pause) does not move time on. */
const MAX_STEP_MS = 250;
/** Gaps between animation frames longer than this are not the display's refresh. */
const MAX_INTERVAL_MS = 100;
/** Animation-frame gaps the display's refresh interval is judged from. */
const INTERVALS = 15;

/** The preset under the defaults, then the config over both: the order window-bloom.tsx uses. */
export function resolveConfig(options: WindowBloomOptions): WindowBloomConfig {
  return { ...DEFAULTS, ...(options.preset ? PRESETS[options.preset] : null), ...options.config };
}

/** Whether this browser offers WebGPU at all. */
export function supportsWindowBloom(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator && !!navigator.gpu;
}

/** The sharpest pixel ratio worth drawing at on this screen. */
const sharpest = () => Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);

/** Starts drawing the garden on `canvas`. Returns a function that stops it and frees the GPU. */
export function startWindowBloom(canvas: HTMLCanvasElement, host: WindowBloomHost, options: WindowBloomOptions = {}): () => void {
  let stopped = false;
  let release = () => undefined as void;
  const stop = () => {
    stopped = true;
    release();
  };
  if (!supportsWindowBloom() || typeof ResizeObserver === 'undefined') return stop;

  const glass = options.glass ?? true;
  // Started first: the mesh builds in its worker while the GPU is set up.
  const mesh = loadGardenMesh('garden', glass);

  void (async () => {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter || stopped) return;
    // Clip distances let the full-resolution pass skip what is too far behind the glass to
    // be sharp (renderer.ts); without them it is left empty in the shader instead.
    // Timestamps measure each frame's GPU time for the work governor (pace.ts).
    const wanted: GPUFeatureName[] = ['clip-distances', 'timestamp-query'];
    const device = await adapter.requestDevice({ requiredFeatures: wanted.filter((name) => adapter.features.has(name)) });
    if (stopped) {
      device.destroy();
      return;
    }
    const context = canvas.getContext('webgpu');
    if (!context) {
      device.destroy();
      return;
    }
    const onError = (event: GPUUncapturedErrorEvent) => console.error(`[WindowBloom] WebGPU error: ${event.error.message}`);
    device.addEventListener('uncapturederror', onError);
    void device.lost.then((info) => {
      if (!stopped && info.reason !== 'destroyed') console.error(`[WindowBloom] WebGPU device lost: ${info.message}`);
    });
    // Until the pipelines are ready, stopping only has the device to free.
    release = () => {
      device.removeEventListener('uncapturederror', onError);
      device.destroy();
    };

    const format = navigator.gpu.getPreferredCanvasFormat();
    const config = resolveConfig(options);
    const garden = await mesh;
    if (stopped) return;
    const near = glass ? { indices: nearIndices(garden, config), distance: nearDistance(config) } : undefined;
    const pipelines = await createPipelines(device, format, 'garden', glass, garden, near);
    if (stopped) {
      destroyPipelines(pipelines);
      return;
    }
    context.configure({ device, format, alphaMode: 'opaque' });
    const speed = Math.max(options.speed ?? 1, 0);
    const packed = new Float32Array(UNIFORM_FLOATS);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    const governor = new WorkGovernor();
    const timer = new GpuTimer(device);
    const intervals: number[] = [];
    let frame: Frame | null = null;
    let seconds = reduce?.matches ? STILL_TIME : 0;
    let lastTick = 0;
    let request = 0;
    /** Which half of the work the next spread frame does. */
    let half: FramePart = 'scene';

    /** The display's refresh interval: the median of recent animation-frame gaps. */
    function refreshMs(): number {
      if (intervals.length === 0) return 1000 / 60;
      const sorted = [...intervals].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)]!;
    }

    /** New targets when the canvas's pixel size changes; the uniforms carry the viewport. */
    function fit(): Frame {
      const css = host.size();
      const ratio = sharpest();
      const width = Math.max(1, Math.round(css.width * ratio));
      const height = Math.max(1, Math.round(css.height * ratio));
      if (frame && frame.viewport.width === width && frame.viewport.height === height) return frame;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${css.width}px`;
      canvas.style.height = `${css.height}px`;
      if (frame) destroyTargets(frame.targets);
      const [r, g, b, a] = hexToRgba(config.backgroundColor);
      const next: Frame = {
        device,
        context: context!,
        pipelines,
        targets: createTargets(device, pipelines, width, height),
        // The ratio actually drawn at, so blur and grain keep their size on screen.
        viewport: { width, height, pixelRatio: css.width > 0 ? width / css.width : ratio },
        glass,
        clearColor: { r, g, b, a },
        time: new Float32Array(1),
      };
      frame = next;
      packUniforms(packed, config, next.viewport);
      writeUniforms(next, Array.from(packed));
      return next;
    }

    /** A whole frame: what a still frame, or one after a resize or pause, draws. */
    const draw = () => drawFrame(fit(), seconds);

    const measured = (gpuMs: number) => {
      if (!stopped) governor.sample(gpuMs, refreshMs(), performance.now());
    };

    function tick(now: number) {
      request = requestAnimationFrame(tick);
      const gap = lastTick ? now - lastTick : 0;
      lastTick = now;
      if (host.paused()) return;
      if (gap > 0 && gap < MAX_INTERVAL_MS) {
        intervals.push(gap);
        if (intervals.length > INTERVALS) intervals.shift();
      }
      seconds += (Math.min(gap, MAX_STEP_MS) / 1000) * speed;
      let part: FramePart = 'all';
      if (governor.spread) {
        part = half;
        half = half === 'scene' ? 'layers' : 'scene';
      }
      timer.begin();
      drawFrame(fit(), seconds, part);
      timer.end(measured);
    }

    function start() {
      cancelAnimationFrame(request);
      lastTick = 0;
      if (reduce?.matches) {
        seconds = STILL_TIME;
        draw();
      } else {
        request = requestAnimationFrame(tick);
      }
    }

    // A still frame needs redrawing when the size changes; a running one catches up by itself.
    const resize = new ResizeObserver(() => {
      if (reduce?.matches || host.paused()) draw();
    });
    for (const element of host.watch) resize.observe(element);
    reduce?.addEventListener('change', start);
    start();

    release = () => {
      cancelAnimationFrame(request);
      resize.disconnect();
      reduce?.removeEventListener('change', start);
      device.removeEventListener('uncapturederror', onError);
      timer.destroy();
      if (frame) destroyTargets(frame.targets);
      destroyPipelines(pipelines);
      context.unconfigure();
      device.destroy();
    };
  })().catch((error: unknown) => {
    if (!stopped) console.error(`[WindowBloom] Could not start: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  });

  return stop;
}
