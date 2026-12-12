// WEB PORT: keeps the garden at the display's frame rate, at full resolution.
//
// The garden is always drawn at the screen's own sharpness. On a GPU too slow to draw all
// of it within a display frame, it spreads the work behind the frosted glass over two
// frames instead (renderer.ts FramePart): one draws the shadow map and the half-resolution
// scene, the next blurs it into the layers, and both draw the sharp layer at the glass and
// the glass itself. What is sharp moves every frame; the soft background, blurred by 14
// to 56 points, moves by a fraction of a point a frame and updates every other one.
//
// The budget is three quarters of a display frame (12.5 ms at 60 Hz, 5.2 ms at 144 Hz),
// leaving the rest to the page and the browser's compositor on the same GPU.
//
// GpuTimer measures each frame's GPU time: with timestamp queries where the device has
// them, otherwise from submit to onSubmittedWorkDone (which also counts queueing, so it
// reads high and errs toward spreading the work).

/** A frame's share of the display interval the garden may spend on the GPU. */
const BUDGET_SHARE = 0.75;
/** The display intervals the budget is figured from: 144 Hz to 60 Hz. Slower than 60 counts as 60. */
const FASTEST_MS = 1000 / 144;
const SLOWEST_MS = 1000 / 60;
/** Frames measured before a judgement, and frames ignored after a change (warm-up). */
const WINDOW = 30;
const SETTLE = 6;
/** A frame this far over budget, three in a row, spreads the work at once. */
const OVER = 1.25;
/** Spread frames go back to whole ones only when two of them (a whole frame's work at
 * most) fit within this share of the budget, and no sooner than this after a change, so
 * the garden never flips back and forth. */
const RETURN_BELOW = 0.85;
const RETURN_AFTER_MS = 3000;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/**
 * Chooses whether to spread the glass's work over two frames, from measured GPU times.
 * Pure: it is told the time, the display interval and each frame's cost.
 */
export class WorkGovernor {
  /** Whether frames are spread: alternate 'scene' and 'layers' instead of 'all'. */
  spread = false;
  private samples: number[] = [];
  private skip = SETTLE;
  private lastChange = -Infinity;

  /** The most the garden may spend on the GPU per frame, for a display that refreshes every `intervalMs`. */
  static budget(intervalMs: number): number {
    return BUDGET_SHARE * clamp(intervalMs, FASTEST_MS, SLOWEST_MS);
  }

  /** One frame's GPU time. Returns true when `spread` changed. */
  sample(gpuMs: number, intervalMs: number, now: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    const budget = WorkGovernor.budget(intervalMs);
    this.samples.push(gpuMs);
    if (!this.spread) {
      const recent = this.samples.slice(-3);
      if (recent.length === 3 && recent.every((ms) => ms > budget * OVER)) return this.change(true, now);
    }
    if (this.samples.length < WINDOW) return false;
    // Judge by a slow frame, not a typical one: the 90th percentile.
    const sorted = [...this.samples].sort((a, b) => a - b);
    const slow = sorted[Math.floor(sorted.length * 0.9)] ?? sorted[sorted.length - 1]!;
    this.samples = [];
    if (!this.spread && slow > budget) return this.change(true, now);
    // A whole frame costs at most two spread ones.
    if (this.spread && 2 * slow < budget * RETURN_BELOW && now - this.lastChange >= RETURN_AFTER_MS) {
      return this.change(false, now);
    }
    return false;
  }

  private change(spread: boolean, now: number): boolean {
    this.samples = [];
    this.skip = SETTLE;
    this.lastChange = now;
    this.spread = spread;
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
