import type { SongView as Score } from "./view.ts";
import { drumTracks } from "./drums.ts";

/**
 * Layered spectrum display, after the ridgelines of Unknown Pleasures, drawn
 * in isometric view: each layer is one spectrum curve; nearer layers are
 * filled with the card color so they hide the ones behind.
 * - Live: the newest spectrum is the front layer — a brighter line — and
 *   older ones step back into depth, scrolling.
 * - Idle: the loaded score as layers — pitch across, time into depth.
 * The waves run on past the square: behind it as older history (or the piece
 * looping, when idle) and at the sides as fading mirrored echoes.
 * Floor and axis labels live on the static canvas.
 */
const COLS = 64,
  ROWS = 16,
  IDLE_ROWS = 15,
  PUSH_MS = 80,
  LO = 30,
  HI = 16000;
// Scene: x across frequency/pitch [-1, 1], z into depth [0 front, 1 back], y up.
// DEPTH matches the width of 2, so the floor is square.
const DEPTH = 2,
  // Peak height in screen units; not foreshortened by the camera tilt.
  HEIGHT = 0.7,
  // Seen from the front-left corner; the tilt adapts to the card (see computeFit).
  YAW = Math.PI / 4,
  COS_YAW = Math.cos(YAW),
  SIN_YAW = Math.sin(YAW),
  TILT_MIN = 24,
  TILT_MAX = 55,
  // Layers and floor rows run on past the square as fading lines.
  TAIL = 0.9,
  // Layers ease down to the floor over this many points at each end, so they
  // meet their tails flat, like the ridgelines of the reference.
  EDGE = 4;
const edge = (c: number) => {
  const t = Math.min(1, Math.min(c, COLS - 1 - c) / EDGE);
  return t * t * (3 - 2 * t);
};
const INK = "#e8e9ec";
// Columns of echo beyond each side of the square (TAIL in column steps).
const EXT = Math.round(TAIL / (2 / (COLS - 1))),
  SPAN = COLS + 2 * EXT;
// History kept for the waves behind the square, in layers.
const HISTORY = ROWS * 6;
const ink = (alpha: number) => `rgb(232 233 236 / ${alpha.toFixed(3)})`;
const HZ_MARKS = [63, 250, 1000, 4000];
const PITCH_MARKS = ["C1", "C3", "C5"];

export interface VisualizerSource {
  analyser(): AnalyserNode | undefined;
  position(): number;
}

interface Fit {
  scale: number;
  ox: number;
  oy: number;
}

export class Visualizer {
  private ctx: CanvasRenderingContext2D;
  private staticCtx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private ratio = 1;
  private fit: Fit = { scale: 1, ox: 0, oy: 0 };
  // Depth at which the field behind the square leaves the canvas.
  private far = 3;
  // sin(elevation): 0.58 is true isometric; larger looks more from above.
  private tilt = Math.sin((35.26 * Math.PI) / 180);
  private fill = "#121214";
  private landscape: Float32Array | undefined;
  private active = false;
  private visible = true;
  private frame = 0;
  private last = 0;
  private lastPush = 0;
  private analyserNode: AnalyserNode | undefined;
  private freq = new Uint8Array(0);
  private wave = new Float32Array(0);
  private bins = new Uint16Array(COLS + 1);
  private levels = new Float32Array(COLS);
  // Row 0 is the live front line; rows 1… are history, newest first.
  private rows = new Float32Array((HISTORY + 1) * COLS);
  private peakHold = 0;
  private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)");
  onLevel?: (peak: number, rms: number) => void;

  constructor(
    private canvas: HTMLCanvasElement,
    private staticCanvas: HTMLCanvasElement,
    private source: VisualizerSource,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.staticCtx = staticCanvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.schedule();
    }).observe(canvas);
    document.addEventListener("visibilitychange", () => this.schedule());
  }

  setScore(score: Score) {
    this.landscape = landscape(score);
    this.drawStatic();
    if (!this.active) this.drawIdle();
  }

  setActive(active: boolean) {
    this.active = active;
    if (!active) {
      this.levels.fill(0);
      this.rows.fill(0);
      this.peakHold = 0;
      this.analyserNode = undefined;
      this.onLevel?.(0, 0);
    }
    this.canvas.parentElement!.classList.toggle("is-live", active);
    this.drawStatic();
    if (active) this.drawLive(performance.now());
    else this.drawIdle();
    this.schedule();
  }

  private resize() {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    this.ratio = Math.min(2, devicePixelRatio || 1);
    this.width = Math.max(1, Math.floor(box.width));
    this.height = Math.max(1, Math.floor(box.height));
    for (const c of [this.canvas, this.staticCanvas]) {
      c.width = Math.floor(this.width * this.ratio);
      c.height = Math.floor(this.height * this.ratio);
    }
    // Layers are filled with the card color so nearer ones hide farther ones.
    this.fill =
      getComputedStyle(this.canvas.closest(".panel") ?? document.body)
        .backgroundColor || this.fill;
    this.fit = this.computeFit();
    this.far = this.farDepth();
    this.drawStatic();
    if (this.active) this.drawLive(performance.now());
    else this.drawIdle();
  }

  private schedule() {
    const run = this.active && this.visible && !document.hidden;
    if (run && !this.frame)
      this.frame = requestAnimationFrame((now) => this.tick(now));
    if (!run && this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  private tick(now: number) {
    this.frame = 0;
    try {
      // Full rate normally; ~20 fps with reduced motion.
      const interval = this.reduced.matches ? 50 : 15;
      if (now - this.last >= interval) {
        this.last = now;
        this.drawLive(now);
      }
    } finally {
      this.schedule();
    }
  }

  /* ---------- Projection ---------- */

  /** Orthographic view from the front-left corner, tilted by `this.tilt`. */
  private raw(x: number, y: number, z: number): [number, number] {
    const Z = (z - 0.5) * DEPTH,
      depth = -x * SIN_YAW + Z * COS_YAW;
    return [x * COS_YAW + Z * SIN_YAW, -y * HEIGHT - depth * this.tilt];
  }

  /**
   * Fits the square and its peaks to the card. The camera tilt adapts to the
   * card's shape: the steepest tilt that still fits when width is the limit,
   * so tall cards are filled from top to bottom and wide ones stay low and
   * dramatic.
   */
  private computeFit(): Fit {
    // Room for the header above, axis labels below and the meter on the right.
    const padLeft = 24,
      padRight = 66,
      padTop = 32,
      padBottom = 26,
      w = this.width - padLeft - padRight,
      h = this.height - padTop - padBottom;
    const bounds = () => {
      let x0 = Infinity,
        x1 = -Infinity,
        y0 = Infinity,
        y1 = -Infinity;
      for (const x of [-1, 1])
        for (const z of [0, 1])
          for (const y of [0, 0.75]) {
            const [px, py] = this.raw(x, y, z);
            x0 = Math.min(x0, px);
            x1 = Math.max(x1, px);
            y0 = Math.min(y0, py);
            y1 = Math.max(y1, py);
          }
      return { x0, x1, y0, y1 };
    };
    let box = bounds();
    for (let deg = TILT_MAX; deg >= TILT_MIN; deg--) {
      this.tilt = Math.sin((deg * Math.PI) / 180);
      box = bounds();
      if (h / (box.y1 - box.y0) >= w / (box.x1 - box.x0)) break;
    }
    const { x0, x1, y0, y1 } = box,
      scale = Math.max(1, Math.min(w / (x1 - x0), h / (y1 - y0)));
    return {
      scale,
      ox: padLeft + (w - (x1 - x0) * scale) / 2 - x0 * scale,
      oy: padTop + (h - (y1 - y0) * scale) / 2 - y0 * scale,
    };
  }

  /** The depth where a full-width row (tails included) has left the top or right of the canvas. */
  private farDepth() {
    for (let z = 1; z < 8; z += 0.05) {
      const [, low] = this.project(1 + TAIL, 0, z),
        [left] = this.project(-1 - TAIL, 0, z);
      if (low < 0 || left > this.width) return z;
    }
    return 8;
  }

  private project(x: number, y: number, z: number): [number, number] {
    const [px, py] = this.raw(x, y, z),
      { scale, ox, oy } = this.fit;
    return [ox + px * scale, oy + py * scale];
  }

  private font(size: number) {
    const mono =
      getComputedStyle(document.body).getPropertyValue("--mono") || "monospace";
    return `400 ${size}px ${mono}`;
  }

  /* ---------- Static layer: floor and axis ---------- */

  private drawStatic() {
    const ctx = this.staticCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.staticCanvas.width, this.staticCanvas.height);
    if (this.width < 80 || this.height < 80) return;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);

    // Floor: the base plane as a faint isometric grid.
    ctx.beginPath();
    const line = (a: [number, number], b: [number, number]) => {
      ctx.moveTo(...a);
      ctx.lineTo(...b);
    };
    for (let i = 0; i <= 8; i++) {
      const x = -1 + i / 4;
      line(this.project(x, 0, 0), this.project(x, 0, 1));
    }
    // Rows start one step back: the front edge carries the axis labels instead.
    for (let i = 1; i <= 8; i++) {
      const z = i / 8;
      line(this.project(-1, 0, z), this.project(1, 0, z));
    }
    ctx.strokeStyle = ink(0.06);
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let i = 0; i <= 8; i++) {
      const z = i / 8;
      for (const side of [-1, 1])
        if (i)
          this.tail(
            ctx,
            this.project(side, 0, z),
            this.project(side * (1 + TAIL), 0, z),
            0.05,
          );
      // …and the depth lines run on towards the back of the screen.
      const x = -1 + i / 4;
      this.tail(ctx, this.project(x, 0, 1), this.project(x, 0, this.far), 0.05);
    }

    // Axis along the front edge: frequency when live, pitch when idle.
    ctx.font = this.font(10);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const marks = this.active
      ? HZ_MARKS.map((f) => ({
          x: -1 + (Math.log(f / LO) / Math.log(HI / LO)) * 2,
          text: f >= 1000 ? `${f / 1000}K` : String(f),
        }))
      : PITCH_MARKS.map((text, i) => ({
          x: -1 + ((i * 24) / 72) * 2,
          text,
        }));
    for (const { x, text } of marks) {
      const [px, py] = this.project(Math.min(0.98, x), 0, 0);
      ctx.strokeStyle = ink(0.3);
      ctx.beginPath();
      ctx.moveTo(px, py + 3);
      ctx.lineTo(px, py + 8);
      ctx.stroke();
      ctx.fillStyle = ink(0.5);
      ctx.fillText(text, px, py + 11);
    }
  }

  /** A line from `a` to `b` that fades out towards `b`. */
  private tail(
    ctx: CanvasRenderingContext2D,
    a: [number, number],
    b: [number, number],
    alpha: number,
  ) {
    const gradient = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    gradient.addColorStop(0, ink(alpha));
    gradient.addColorStop(1, ink(0));
    ctx.strokeStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  }

  /* ---------- Ridgelines ---------- */

  /**
   * Draws layers back to front, from the far edge of the screen to the front.
   * Each is a smooth curve through its heights — mirrored, fading echoes past
   * the sides — filled down to the floor with the card color,
   * then stroked with a gradient that fades the echoes out. Layers behind the
   * square fade with distance.
   */
  private ridges(
    row: (r: number) => Float32Array,
    count: number,
    zOf: (r: number) => number,
  ) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.width < 80 || this.height < 80) return;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    ctx.lineJoin = ctx.lineCap = "round";
    const xs = new Float32Array(SPAN),
      ys = new Float32Array(SPAN),
      side = EXT / (SPAN - 1);
    for (let r = count - 1; r >= 0; r--) {
      const z = zOf(r);
      if (z > this.far || z < -0.0001) continue;
      const beyond = z > 1.0001,
        t = beyond ? (z - 1) / Math.max(0.001, this.far - 1) : 0,
        alpha = beyond ? 0.3 * (1 - t) ** 1.3 : r === 0 ? 1 : 0.92 - z * 0.62;
      if (alpha < 0.01) continue;
      const h = row(r);
      for (let i = 0; i < SPAN; i++) {
        const c = i - EXT,
          // Mirror past the sides, decaying away from the square.
          k = c < 0 ? -c : c > COLS - 1 ? 2 * (COLS - 1) - c : c,
          away = c < 0 ? -c : Math.max(0, c - (COLS - 1)),
          echo = away ? 0.6 * Math.exp(-away / 10) : 1,
          v = h[Math.max(0, Math.min(COLS - 1, k))] * edge(k) * echo;
        [xs[i], ys[i]] = this.project(-1 + (c / (COLS - 1)) * 2, v, z);
      }
      const curve = (from: number, to: number) => {
        const path = new Path2D();
        path.moveTo(xs[from], ys[from]);
        for (let i = from + 1; i < to; i++)
          path.quadraticCurveTo(
            xs[i],
            ys[i],
            (xs[i] + xs[i + 1]) / 2,
            (ys[i] + ys[i + 1]) / 2,
          );
        path.lineTo(xs[to], ys[to]);
        return path;
      };
      const toFloor = (path: Path2D, from: number, to: number) => {
        const area = new Path2D(path),
          [ex, ey] = this.project(-1 + ((to - EXT) / (COLS - 1)) * 2, 0, z),
          [sx, sy] = this.project(-1 + ((from - EXT) / (COLS - 1)) * 2, 0, z);
        // 1 px past the floor so neighboring faces overlap without a seam.
        area.lineTo(ex, ey + 1);
        area.lineTo(sx, sy + 1);
        area.closePath();
        return area;
      };
      const path = curve(0, SPAN - 1);
      ctx.fillStyle = this.fill;
      ctx.fill(toFloor(path, 0, SPAN - 1));

      const a = this.project(-1 - TAIL, 0, z),
        b = this.project(1 + TAIL, 0, z),
        gradient = ctx.createLinearGradient(a[0], a[1], b[0], b[1]),
        front = r === 0;
      const strength = front ? 1 : alpha;
      gradient.addColorStop(0, ink(0));
      gradient.addColorStop(side, ink(strength));
      gradient.addColorStop(1 - side, ink(strength));
      gradient.addColorStop(1, ink(0));

      if (front) {
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 2;
        ctx.stroke(path);
      } else {
        ctx.strokeStyle = gradient;
        ctx.lineWidth = beyond ? 1 : 1.15;
        ctx.stroke(path);
      }
    }
  }

  private drawIdle() {
    const land = this.landscape;
    if (!land) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    // Behind the square the piece starts over, as if it loops.
    const step = 1 / (IDLE_ROWS - 1);
    this.ridges(
      (r) =>
        land.subarray((r % IDLE_ROWS) * COLS, ((r % IDLE_ROWS) + 1) * COLS),
      Math.ceil(this.far / step) + 1,
      (r) => r * step,
    );
  }

  /* ---------- Live ---------- */

  private connect(analyser: AnalyserNode) {
    this.analyserNode = analyser;
    this.freq = new Uint8Array(analyser.frequencyBinCount);
    this.wave = new Float32Array(analyser.fftSize);
    const nyquist = analyser.context.sampleRate / 2,
      count = analyser.frequencyBinCount,
      hi = Math.min(HI, nyquist);
    for (let i = 0; i <= COLS; i++) {
      const f = LO * Math.pow(hi / LO, i / COLS);
      this.bins[i] = Math.min(
        count - 1,
        Math.max(1, Math.round((f / nyquist) * count)),
      );
    }
  }

  private drawLive(now: number) {
    const analyser = this.source.analyser();
    if (analyser && analyser !== this.analyserNode) this.connect(analyser);

    let peak = 0,
      sum = 0;
    if (analyser) {
      analyser.getByteFrequencyData(this.freq);
      analyser.getFloatTimeDomainData(this.wave);
      for (let i = 0; i < this.wave.length; i++) {
        const v = this.wave[i];
        sum += v * v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      for (let i = 0; i < COLS; i++) {
        let m = 0;
        for (
          let b = this.bins[i];
          b <= Math.max(this.bins[i], this.bins[i + 1] - 1);
          b++
        )
          if (this.freq[b] > m) m = this.freq[b];
        // Gentle tilt so highs read next to the bass; a curve for contrast.
        const v = Math.min(1, (m / 255) * (0.82 + (i / COLS) * 0.3)),
          target = v ** 1.5,
          prev = this.levels[i];
        this.levels[i] =
          target > prev ? prev + (target - prev) * 0.6 : prev * 0.88;
      }
    }
    const rms =
      this.wave.length && analyser ? Math.sqrt(sum / this.wave.length) : 0;
    this.peakHold = Math.max(peak, this.peakHold * 0.96);
    this.onLevel?.(this.peakHold, rms);

    const rows = this.rows;
    if (now - this.lastPush >= PUSH_MS) {
      this.lastPush = now;
      rows.copyWithin(2 * COLS, COLS, HISTORY * COLS);
      rows.set(this.levels, COLS);
    }
    rows.set(this.levels, 0);
    // rAF timestamps can trail performance.now(); keep the scroll fraction in range.
    const frac = Math.max(0, Math.min(1, (now - this.lastPush) / PUSH_MS)),
      dz = 1 / ROWS;
    this.ridges(
      (r) => rows.subarray(r * COLS, (r + 1) * COLS),
      Math.min(HISTORY + 1, Math.ceil(this.far / dz) + 2),
      (r) => (r ? (r - 1 + frac) * dz : 0),
    );
  }
}

/** The score as layers: pitch across, time into depth, note energy as height. */
function landscape(score: Score) {
  const grid = new Float32Array(IDLE_ROWS * COLS),
    drums = drumTracks(score),
    seconds = Math.max(0.001, score.seconds);
  const add = (row: number, center: number, sigma: number, amount: number) => {
    const reach = Math.ceil(sigma * 2.5);
    for (
      let c = Math.max(0, Math.floor(center - reach));
      c <= Math.min(COLS - 1, Math.ceil(center + reach));
      c++
    )
      grid[row * COLS + c] +=
        amount * Math.exp(-((c - center) ** 2) / (2 * sigma * sigma));
  };
  const row = (t: number) =>
    Math.max(0, Math.min(IDLE_ROWS - 1, Math.floor((t / seconds) * IDLE_ROWS)));
  for (const e of score.events) {
    const drum = drums.has(e.track),
      // MIDI 24–96 (C1–C7) across.
      center = drum
        ? 3
        : Math.max(0, Math.min(COLS - 1, ((e.midi - 24) / 72) * (COLS - 1))),
      amount = e.velocity * (drum ? 0.35 : 1);
    for (
      let r = row(e.time);
      r <= row(e.time + Math.max(e.duration, 0.05));
      r++
    )
      add(r, center, drum ? 3 : 1.6, amount);
  }
  let max = 0;
  for (const v of grid) max = Math.max(max, v);
  if (max > 0)
    for (let i = 0; i < grid.length; i++)
      grid[i] = Math.sqrt(grid[i] / max) * 0.7;
  return grid;
}
