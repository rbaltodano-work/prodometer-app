// WEB PORT: keeps the garden at the display's frame rate whatever the window's size.
//
// Every pass but the shadow map costs in proportion to the pixels drawn, and the frosted
// glass softens the garden anyway, so the garden is drawn at whatever resolution its GPU
// time allows and the canvas is scaled up to fill its box. The shader scales its blur,
// grain and refraction by the pixel ratio it is given, so the look stays the same size on
// screen; only the sharpness changes.
//
// The budget is three quarters of a display frame (12.5 ms at 60 Hz, 5.2 ms at 144 Hz),
// leaving the rest to the page itself and the browser's compositor on the same GPU. The
// garden is never drawn coarser than MIN_RATIO: past that point a softer frame rate is
// the better trade than a blurrier garden.
//
// GpuTimer measures each frame's GPU time: with timestamp queries where the device has
// them, otherwise from submit to onSubmittedWorkDone (which also counts queueing, so it
// reads high and errs toward a lower resolution).

/** The smallest pixel ratio the garden is drawn at: three drawn pixels to every four CSS
 * pixels. Coarser than this the petals and the glass grain visibly smear. */
export const MIN_RATIO = 0.75;
/** Ratios are rounded to this step, so small swings in timing never rebuild the targets. */
const RATIO_STEP = 1 / 32;
/** A frame's share of the display interval the garden may spend on the GPU. */
const BUDGET_SHARE = 0.75;
/** The display intervals the budget is figured from: 144 Hz to 60 Hz. Slower than 60 counts as 60. */
const FASTEST_MS = 1000 / 144;
const SLOWEST_MS = 1000 / 60;
/** Pixels drawn before anything is measured: about 10 ms on a current integrated GPU. */
export const START_PIXELS = 2_500_000;
/** Frames measured before a judgement, and frames ignored after a change (warm-up). */
const WINDOW = 20;
const SETTLE = 4;
/** A frame this far over budget, three in a row, steps down at once. */
const OVER = 1.25;
/** Aim under the budget by this much, so a frame near it does not tip over. */
const MARGIN = 0.9;
/** Going up is slower than going down: at most this much at a time, this often, and only
 * when slow frames use less than this share of the budget, so noise in the timings does
 * not make the sharpness pulse. */
const MAX_RISE = 1.25;
const RISE_EVERY_MS = 1500;
const RISE_BELOW = 0.7;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
const quantize = (ratio: number) => Math.max(RATIO_STEP, Math.floor(ratio / RATIO_STEP) * RATIO_STEP);

/** The pixel ratio for a first frame: as sharp as `maxRatio` allows within START_PIXELS. */
export function startRatio(cssWidth: number, cssHeight: number, maxRatio: number): number {
  const area = Math.max(cssWidth * cssHeight, 1);
  return quantize(clamp(Math.sqrt(START_PIXELS / area), MIN_RATIO, maxRatio));
}

/**
 * Chooses the pixel ratio from measured GPU times. Pure: it is told the time, the display
 * interval and each frame's cost, and answers with the ratio to draw at.
 */
export class ResolutionGovernor {
  ratio: number;
  private maxRatio: number;
  private samples: number[] = [];
  private skip = SETTLE;
  private lastChange = -Infinity;

  constructor(ratio: number, maxRatio: number) {
    this.maxRatio = maxRatio;
    this.ratio = clamp(ratio, MIN_RATIO, maxRatio);
  }

  /** The most the garden may spend on the GPU per frame, for a display that refreshes every `intervalMs`. */
  static budget(intervalMs: number): number {
    return BUDGET_SHARE * clamp(intervalMs, FASTEST_MS, SLOWEST_MS);
  }

  /** The sharpest ratio allowed changed (the window moved to another screen). */
  setMaxRatio(maxRatio: number) {
    this.maxRatio = maxRatio;
    if (this.ratio > maxRatio) this.change(maxRatio, -Infinity);
  }

  /**
   * One frame's GPU time, drawn at the current ratio. Returns true when the ratio changed
   * and the targets must be rebuilt.
   */
  sample(gpuMs: number, intervalMs: number, now: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    const budget = ResolutionGovernor.budget(intervalMs);
    this.samples.push(gpuMs);
    // Three frames in a row well over budget: step down now, by what they need.
    const recent = this.samples.slice(-3);
    if (recent.length === 3 && recent.every((ms) => ms > budget * OVER)) {
      return this.change(this.fit(Math.min(...recent), budget), now);
    }
    if (this.samples.length < WINDOW) return false;
    // Judge by a slow frame, not a typical one: the 90th percentile.
    const sorted = [...this.samples].sort((a, b) => a - b);
    const slow = sorted[Math.floor(sorted.length * 0.9)] ?? sorted[sorted.length - 1]!;
    this.samples = [];
    const next = this.fit(slow, budget);
    if (next < this.ratio) return this.change(next, now);
    if (next > this.ratio && slow < budget * RISE_BELOW && now - this.lastChange >= RISE_EVERY_MS) {
      return this.change(Math.min(next, this.ratio * MAX_RISE), now);
    }
    return false;
  }

  /** The ratio at which a frame that took `ms` would take MARGIN of the budget. Cost goes with pixels, the ratio squared. */
  private fit(ms: number, budget: number): number {
    if (!(ms > 0)) return this.maxRatio;
    return this.ratio * Math.sqrt((budget * MARGIN) / ms);
  }

  private change(ratio: number, now: number): boolean {
    const next = quantize(clamp(ratio, MIN_RATIO, this.maxRatio));
    this.samples = [];
    this.skip = SETTLE;
    if (next === this.ratio) return false;
    this.ratio = next;
    this.lastChange = now;
    return true;
  }
}

/** Measures frames' GPU time. Call begin() before a frame's work is submitted and end() after. */
export class GpuTimer {
  private readonly device: GPUDevice;
  private readonly timestamps: boolean;
  private free: { querySet: GPUQuerySet; resolve: GPUBuffer; read: GPUBuffer }[] = [];
  private all: { querySet: GPUQuerySet; resolve: GPUBuffer; read: GPUBuffer }[] = [];
  private current: { querySet: GPUQuerySet; resolve: GPUBuffer; read: GPUBuffer } | null = null;
  private waiting = false;
  private startedAt = 0;
  private destroyed = false;

  constructor(device: GPUDevice) {
    this.device = device;
    this.timestamps = device.features.has('timestamp-query');
    if (this.timestamps) {
      // Three frames in flight at most; a frame with none free goes unmeasured.
      for (let i = 0; i < 3; i++) {
        const slot = {
          querySet: device.createQuerySet({ type: 'timestamp', count: 2 }),
          resolve: device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
          read: device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
        };
        this.free.push(slot);
        this.all.push(slot);
      }
    }
  }

  begin() {
    if (this.timestamps) {
      this.current = this.free.pop() ?? null;
      if (!this.current) return;
      const encoder = this.device.createCommandEncoder();
      encoder.beginComputePass({ timestampWrites: { querySet: this.current.querySet, beginningOfPassWriteIndex: 0 } }).end();
      this.device.queue.submit([encoder.finish()]);
    } else {
      this.startedAt = performance.now();
    }
  }

  /** Reports the frame's GPU time in milliseconds to `done`, a frame or two later. */
  end(done: (gpuMs: number) => void) {
    if (this.timestamps) {
      const slot = this.current;
      this.current = null;
      if (!slot) return;
      const encoder = this.device.createCommandEncoder();
      encoder.beginComputePass({ timestampWrites: { querySet: slot.querySet, endOfPassWriteIndex: 1 } }).end();
      encoder.resolveQuerySet(slot.querySet, 0, 2, slot.resolve, 0);
      encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, 16);
      this.device.queue.submit([encoder.finish()]);
      slot.read.mapAsync(GPUMapMode.READ).then(
        () => {
          if (this.destroyed) return;
          const [start, end] = new BigUint64Array(slot.read.getMappedRange());
          slot.read.unmap();
          this.free.push(slot);
          if (start !== undefined && end !== undefined && end > start) done(Number(end - start) / 1e6);
        },
        () => undefined, // The device went away.
      );
    } else if (!this.waiting) {
      // One measurement in flight at a time.
      this.waiting = true;
      const startedAt = this.startedAt;
      this.device.queue.onSubmittedWorkDone().then(
        () => {
          this.waiting = false;
          if (!this.destroyed) done(performance.now() - startedAt);
        },
        () => undefined,
      );
    }
  }

  destroy() {
    this.destroyed = true;
    for (const slot of this.all) {
      slot.querySet.destroy();
      slot.resolve.destroy();
      slot.read.destroy();
    }
  }
}
