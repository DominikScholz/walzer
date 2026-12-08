// What a control does to the sound, as a small drawing: the curve of an envelope, the
// frequency response of a filter, a wave before and after a shaper, the echoes of a delay.
// The math follows the engine (native/src/dsp), so the drawing is what plays. Pictures are
// plain data (SVG path strings in a W-wide box), built without a DOM.

export const W = 336;

export interface Handle {
  x: number;
  y: number;
  label: string;
  /** The control values for the handle dragged to (x, y), by key. */
  move(x: number, y: number): Record<string, number>;
}
export interface Picture {
  height: number;
  paths: { d: string; kind: "line" | "fill" | "ghost" | "guide" | "dash" }[];
  labels: { x: number; y: number; text: string; align?: "middle" | "end" }[];
  handles: Handle[];
}
/** Scales kept while a handle is dragged, so the picture does not rescale under the pointer. */
export type Lock = Record<string, number>;

type Point = [number, number];
const r = (n: number) => Math.round(n * 10) / 10;
const path = (points: Point[], close = false) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${r(x)} ${r(y)}`).join("") +
  (close ? "Z" : "");
const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));
const sample = (n: number, f: (u: number) => Point): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => f(i / n));

const LEFT = 4,
  RIGHT = W - 4;

/* ---------- Envelopes ---------- */

/** Progress along an envelope segment; exponential segments start fast (dsp/env.rs). */
export const bend = (x: number, curved: boolean) =>
  curved ? (1 - Math.exp(-5 * x)) / (1 - Math.exp(-5)) : x;

export interface EnvelopeValues {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  curved?: boolean;
}
export type EnvelopeKeys = Record<
  "attack" | "decay" | "sustain" | "release",
  string
>;

/**
 * Attack, decay and release share one time scale; how long the note is held depends on
 * the notation, so the sustain is a dashed stretch of fixed width.
 */
export function envelopePicture(
  v: EnvelopeValues,
  keys: EnvelopeKeys,
  lock: Lock = {},
): Picture {
  const height = 86,
    top = 9,
    base = height - 15,
    held = 64;
  const total = Math.max(v.attack + v.decay + v.release, 0.05);
  const scale = (lock.scale ??= (RIGHT - LEFT - held) / total);
  const y = (level: number) => base - clamp(level, 0, 1) * (base - top);
  const xa = LEFT + v.attack * scale,
    xd = xa + v.decay * scale,
    xh = xd + held,
    xr = xh + v.release * scale;
  const curved = !!v.curved;
  const segment = (x0: number, x1: number, from: number, to: number) =>
    curved
      ? sample(16, (u): Point => [
          x0 + (x1 - x0) * u,
          y(from + (to - from) * bend(u, true)),
        ])
      : ([
          [x0, y(from)],
          [x1, y(to)],
        ] as Point[]);
  const rise = [...segment(LEFT, xa, 0, 1), ...segment(xa, xd, 1, v.sustain)];
  const fall = segment(xh, xr, v.sustain, 0);
  const labels: Picture["labels"] = [];
  const name = (text: string, from: number, to: number) => {
    if (to - from >= 12)
      labels.push({ x: (from + to) / 2, y: height - 3, text, align: "middle" });
  };
  name("A", LEFT, xa);
  name("D", xa, xd);
  name("held", xd, xh);
  name("R", xh, xr);
  const time = (x: number) => Math.max(0, x / scale);
  return {
    height,
    paths: [
      { d: path([...rise, ...fall, [LEFT, base]], true), kind: "fill" },
      {
        d: path([
          [LEFT, base],
          [RIGHT, base],
        ]),
        kind: "guide",
      },
      ...[xa, xd, xh].map((x) => ({
        d: path([
          [x, top],
          [x, base],
        ]),
        kind: "guide" as const,
      })),
      { d: path(rise), kind: "line" },
      {
        d: path([
          [xd, y(v.sustain)],
          [xh, y(v.sustain)],
        ]),
        kind: "dash",
      },
      { d: path(fall), kind: "line" },
    ],
    labels,
    handles: [
      {
        x: xa,
        y: top,
        label: "Attack",
        move: (x) => ({ [keys.attack]: time(x - LEFT) }),
      },
      {
        x: xd,
        y: y(v.sustain),
        label: "Decay and sustain",
        move: (x, py) => ({
          [keys.decay]: time(x - xa),
          [keys.sustain]: clamp((base - py) / (base - top), 0, 1),
        }),
      },
      {
        x: xr,
        y: base,
        label: "Release",
        move: (x) => ({ [keys.release]: time(x - xh) }),
      },
    ],
  };
}

/* ---------- Filters ---------- */

export type FilterKind = "lp" | "hp" | "bp";
export interface FilterValues {
  hz: number;
  /** Resonance in dB for low- and high-pass; the Q of a band-pass. */
  q: number;
  /** The low-pass type: 12db, 24db or ladder. */
  type?: string;
  /** The ends of a cutoff that a signal sweeps. */
  sweep?: [number, number];
}

/** Gain in dB of one filter at `f` hertz (dsp/filter.rs, v2/voice.rs). */
export function filterGain(kind: FilterKind, v: FilterValues, f: number) {
  const w = f / Math.max(v.hz, 1);
  const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-6));
  if (kind === "lp" && v.type === "ladder") {
    // Four one-pole stages in a feedback loop: (1 + k/2) / ((1 + jw)^4 + k).
    const k = 3.95 * (1 - Math.exp(-Math.max(v.q, 0) / 8));
    let re = 1,
      im = 0;
    for (let i = 0; i < 4; i++) [re, im] = [re - im * w, im + re * w];
    return db((1 + 0.5 * k) / Math.hypot(re + k, im));
  }
  const q = kind === "bp" ? Math.max(v.q, 0.05) : 10 ** (v.q / 20);
  const bottom = Math.hypot(1 - w * w, w / q);
  const top = kind === "lp" ? 1 : kind === "hp" ? w * w : w / q;
  return db(top / bottom) * (kind === "lp" && v.type === "24db" ? 2 : 1);
}

const F_LO = 20,
  F_HI = 20000;

/** The response of the chain's filters together; the focused one can be dragged. */
export function filterPicture(
  filters: Partial<Record<FilterKind, FilterValues>>,
  focus: FilterKind,
  keys: { hz: string; q: string },
): Picture {
  const height = 96,
    top = 5,
    base = height - 15,
    dbTop = 24,
    dbBase = -36;
  const x = (f: number) =>
    LEFT + ((RIGHT - LEFT) * Math.log(f / F_LO)) / Math.log(F_HI / F_LO);
  const hz = (px: number) =>
    F_LO * (F_HI / F_LO) ** clamp((px - LEFT) / (RIGHT - LEFT), 0, 1);
  const y = (db: number) =>
    base -
    ((clamp(db, dbBase, dbTop) - dbBase) / (dbTop - dbBase)) * (base - top);
  const kinds = (Object.keys(filters) as FilterKind[]).filter(
    (k) => filters[k],
  );
  const total = (f: number, swept?: number) =>
    kinds.reduce((sum, kind) => {
      const v = filters[kind]!;
      return (
        sum +
        filterGain(
          kind,
          kind === focus && swept !== undefined ? { ...v, hz: swept } : v,
          f,
        )
      );
    }, 0);
  const curve = (swept?: number) =>
    sample(110, (u): Point => {
      const f = F_LO * (F_HI / F_LO) ** u;
      return [x(f), y(total(f, swept))];
    });
  const own = filters[focus];
  const line = curve(own?.sweep?.[1]);
  const paths: Picture["paths"] = [
    { d: path([...line, [RIGHT, base], [LEFT, base]], true), kind: "fill" },
    {
      d: path([
        [LEFT, y(0)],
        [RIGHT, y(0)],
      ]),
      kind: "guide",
    },
  ];
  const labels: Picture["labels"] = [];
  for (const [f, text] of [
    [100, "100"],
    [1000, "1k"],
    [10000, "10k"],
  ] as const) {
    paths.push({
      d: path([
        [x(f), top],
        [x(f), base],
      ]),
      kind: "guide",
    });
    labels.push({ x: x(f), y: height - 3, text, align: "middle" });
  }
  labels.push({ x: RIGHT, y: height - 3, text: "Hz", align: "end" });
  if (own?.sweep) paths.push({ d: path(curve(own.sweep[0])), kind: "ghost" });
  paths.push({ d: path(line), kind: "line" });
  const handles: Handle[] = [];
  if (own && !own.sweep) {
    // On a 12 dB filter the level at the cutoff is the resonance, so the handle sets both.
    const at = total(own.hz);
    const others = at - filterGain(focus, own, own.hz);
    const steep = own.type === "24db" ? 2 : 1;
    const resonant = focus !== "bp" && own.type !== "ladder";
    handles.push({
      x: x(clamp(own.hz, F_LO, F_HI)),
      y: y(at),
      label: resonant ? "Cutoff and resonance" : "Cutoff",
      move: (px, py) => ({
        [keys.hz]: hz(px),
        ...(resonant && {
          [keys.q]: clamp(
            (dbBase +
              ((base - py) / (base - top)) * (dbTop - dbBase) -
              others) /
              steep,
            0,
            50,
          ),
        }),
      }),
    });
  }
  return { height, paths, labels, handles };
}

/* ---------- Waves ---------- */

const WAVE_H = 70;
/** A wave across the box: `f(u)` in −1..1 for u in 0..1. */
function wave(f: (u: number) => number, n = 240): Point[] {
  const mid = WAVE_H / 2,
    amp = mid - 7;
  return sample(n, (u): Point => [
    LEFT + (RIGHT - LEFT) * u,
    mid - clamp(f(u), -1.15, 1.15) * amp,
  ]);
}
const axis = (): Picture["paths"][number] => ({
  d: path([
    [LEFT, WAVE_H / 2],
    [RIGHT, WAVE_H / 2],
  ]),
  kind: "guide",
});
const TAU = 2 * Math.PI;

/** A sine before (faint) and after a shaper. */
export function shaperPicture(shape: (x: number) => number): Picture {
  const sine = (u: number) => Math.sin(TAU * 1.5 * u);
  return {
    height: WAVE_H,
    paths: [
      axis(),
      { d: path(wave(sine)), kind: "ghost" },
      { d: path(wave((u) => shape(sine(u)))), kind: "line" },
    ],
    labels: [],
    handles: [],
  };
}

const fold = (x: number) => {
  const y = (x + 1) * 0.25;
  const f = y - Math.floor(y);
  return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
};
/** The distortion curves of dsp/fx.rs, by name. */
export function distort(type: string, amount: number, x: number): number {
  const g = 1 + amount;
  switch (type) {
    case "soft":
      return Math.tanh(g * x);
    case "hard":
      return clamp(g * x, -1, 1);
    case "cubic": {
      const z = clamp(g * x, -1, 1);
      return 1.5 * z - 0.5 * z * z * z;
    }
    case "diode": {
      const z = g * x;
      return z > 0 ? 1 - Math.exp(-z) : 0.25 * (Math.exp(z) - 1);
    }
    case "asym": {
      const bias = (0.3 * Math.min(amount, 3)) / 3;
      return Math.tanh(g * x + bias) - Math.tanh(bias);
    }
    case "fold":
      return fold(g * x);
    case "sinefold":
      return Math.sin(TAU * 0.25 * g * x);
    case "chebyshev": {
      const z = clamp(x, -1, 1);
      const rest = Math.cos((g * Math.PI) / 2);
      return 0.5 * Math.sign(z) * (Math.cos(g * Math.acos(Math.abs(z))) - rest);
    }
    default: {
      const k = Math.expm1(amount);
      return (x * (1 + k)) / (1 + k * Math.abs(x));
    }
  }
}
/** `shape`: louder as it grows. */
export function shape(amount: number, x: number) {
  const a = Math.min(amount, 0.999);
  const k = (2 * a) / (1 - a);
  return ((1 + k) * x) / (1 + k * Math.abs(x));
}
/** `crush` to a number of bits. */
export function crush(bits: number, x: number) {
  const half = Math.max(2 ** bits * 0.5, 0.5);
  return Math.round(x * half) / half;
}
export function triode(amount: number, x: number) {
  const g = 1 + 4 * amount;
  const y = x > 0 ? Math.tanh(g * x) : (g * x) / (1 + g * 0.5 * Math.abs(x));
  return y / Math.max(Math.sqrt(g), 1);
}

/** `coarse` holds every n-th sample: a sine drawn at 48 samples a cycle. */
export function coarsePicture(n: number): Picture {
  const per = 48,
    cycles = 1.5,
    hold = Math.max(1, Math.round(n));
  const sine = (u: number) => Math.sin(TAU * cycles * u);
  const held = (u: number) => {
    const index = Math.floor(u * per * cycles);
    return sine((index - (index % hold)) / (per * cycles));
  };
  return {
    height: WAVE_H,
    paths: [
      axis(),
      { d: path(wave(sine)), kind: "ghost" },
      { d: path(wave(held, 720)), kind: "line" },
    ],
    labels: [],
    handles: [],
  };
}

/** Two cycles of the pulse wave; a sweep shows the widths it moves between. */
export const pulsePicture = (pw: number, sweep: number) =>
  wavePicture("pulse", { pw, sweep });

/** Two cycles of a sine, frequency-modulated by amount `index` at ratio `harmonic`. */
export function fmPicture(index: number, harmonic: number): Picture {
  const plain = (u: number) => Math.sin(TAU * 2 * u);
  return {
    height: WAVE_H,
    paths: [
      axis(),
      { d: path(wave(plain)), kind: "ghost" },
      {
        d: path(
          wave(
            (u) =>
              Math.sin(TAU * 2 * u + index * Math.sin(TAU * 2 * harmonic * u)),
            480,
          ),
        ),
        kind: "line",
      },
    ],
    labels: [],
    handles: [],
  };
}

/** One second of an LFO: `rate` in hertz, `depth` as a share of full height. */
export function wobblePicture(rate: number, depth: number): Picture {
  const picture: Picture = {
    height: WAVE_H,
    paths: [
      axis(),
      {
        d: path(
          wave((u) => clamp(depth, 0, 1) * Math.sin(TAU * rate * u), 480),
        ),
        kind: "line",
      },
    ],
    labels: [{ x: RIGHT, y: WAVE_H - 2, text: "1 s", align: "end" }],
    handles: [],
  };
  return picture;
}

/* ---------- Time-based effects ---------- */

const TIME_H = 70;
function timeAxis(seconds: number): Pick<Picture, "paths" | "labels"> {
  const base = TIME_H - 14;
  const digits = seconds < 1 ? 2 : seconds < 10 ? 1 : 0;
  return {
    paths: [
      {
        d: path([
          [LEFT, base],
          [RIGHT, base],
        ]),
        kind: "guide",
      },
    ],
    labels: [
      { x: LEFT, y: TIME_H - 2, text: "0" },
      {
        x: RIGHT,
        y: TIME_H - 2,
        text: `${Number(seconds.toFixed(digits))} s`,
        align: "end",
      },
    ],
  };
}

/** The echoes of a delay: the dry note (faint), then each repeat `feedback` times quieter. */
export function echoPicture(
  send: number,
  time: number,
  feedback: number,
  lock: Lock = {},
): Picture {
  const top = 6,
    base = TIME_H - 14,
    width = 5;
  const seconds = (lock.seconds ??= Math.max(1, Math.min(8, time * 7)));
  const x = (t: number) => LEFT + ((RIGHT - LEFT - width) * t) / seconds;
  const bar = (t: number, level: number) =>
    path(
      [
        [x(t), base],
        [x(t), base - clamp(level, 0, 1) * (base - top)],
        [x(t) + width, base - clamp(level, 0, 1) * (base - top)],
        [x(t) + width, base],
      ],
      true,
    );
  const { paths, labels } = timeAxis(seconds);
  paths.push({ d: bar(0, 1), kind: "ghost" });
  let level = send,
    echoes = "";
  for (let k = 1; k < 64 && k * time <= seconds && level > 0.004; k++) {
    if (time <= 0) break;
    echoes += bar(k * time, level);
    level *= clamp(feedback, 0, 0.995);
  }
  if (echoes)
    paths.push({ d: echoes, kind: "fill" }, { d: echoes, kind: "line" });
  return { height: TIME_H, paths, labels, handles: [] };
}

/**
 * A reverb tail on a decibel scale: after the pre-delay it swells in over `fade` and
 * falls 60 dB in about `size` seconds; `send` sets how loud it starts.
 */
export function tailPicture(
  v: { send: number; size: number; fade: number; predelay: number },
  lock: Lock = {},
): Picture {
  const top = 6,
    base = TIME_H - 14;
  const seconds = (lock.seconds ??= Math.max(2, (v.size + v.predelay) * 1.15));
  const x = (t: number) => LEFT + (RIGHT - LEFT) * clamp(t / seconds, 0, 1);
  // 0 dB at the top, −60 dB at the baseline.
  const y = (db: number) => base - (clamp(db, -60, 0) / 60 + 1) * (base - top);
  const start = 20 * Math.log10(Math.max(v.send, 1e-3));
  const points = sample(120, (u): Point => {
    const t = u * Math.max(v.size, 0.01);
    const swell = v.fade > 0 ? Math.min(1, t / v.fade) : 1;
    return [
      x(v.predelay + t),
      y(
        start -
          (60 * t) / Math.max(v.size, 0.01) +
          20 * Math.log10(Math.max(swell, 1e-3)),
      ),
    ];
  });
  const { paths, labels } = timeAxis(seconds);
  paths.push(
    {
      d: path([
        [x(0), base],
        [x(0), top],
      ]),
      kind: "ghost",
    },
    { d: path([...points, [x(v.predelay), base]], true), kind: "fill" },
    { d: path(points), kind: "line" },
  );
  return { height: TIME_H, paths, labels, handles: [] };
}

/** The level of a ducked track around a kick: down by `amount`, back over `release`. */
export function duckPicture(
  amount: number,
  release: number,
  lock: Lock = {},
): Picture {
  const top = 8,
    base = TIME_H - 14;
  const seconds = (lock.seconds ??= Math.max(0.6, release * 2.2));
  const kick = seconds * 0.15;
  const x = (t: number) => LEFT + (RIGHT - LEFT) * clamp(t / seconds, 0, 1);
  const y = (level: number) => base - clamp(level, 0, 1) * (base - top);
  const low = 1 - clamp(amount, 0, 1);
  const points: Point[] = [
    [x(0), y(1)],
    [x(kick), y(1)],
    [x(kick), y(low)],
    [x(kick + release), y(1)],
    [RIGHT, y(1)],
  ];
  const { paths, labels } = timeAxis(seconds);
  paths.push(
    { d: path([...points, [RIGHT, base], [LEFT, base]], true), kind: "fill" },
    {
      d: path([
        [x(kick), top - 2],
        [x(kick), base],
      ]),
      kind: "guide",
    },
    { d: path(points), kind: "line" },
  );
  labels.push({ x: x(kick), y: TIME_H - 2, text: "kick", align: "middle" });
  return {
    height: TIME_H,
    paths,
    labels,
    handles: [
      {
        x: x(kick),
        y: y(low),
        label: "Amount",
        move: (_, py) => ({
          "duck#0": clamp(1 - (base - py) / (base - top), 0, 1),
        }),
      },
      {
        x: x(kick + release),
        y: y(1),
        label: "Release",
        move: (px) => ({
          "duck#1": Math.max(
            0,
            ((px - LEFT) / (RIGHT - LEFT)) * seconds - kick,
          ),
        }),
      },
    ],
  };
}

/** Where a sound sits between the speakers, and how loud each one plays it. */
export function panPicture(pan: number, sweep?: [number, number]): Picture {
  const height = 44,
    mid = 16,
    lo = LEFT + 18,
    hi = RIGHT - 18;
  const x = (p: number) => lo + (hi - lo) * clamp(p, 0, 1);
  const p = clamp(pan, 0, 1);
  const level = (gain: number, at: number, sign: number) => {
    const w = 14 * gain;
    return path(
      [
        [at, mid - 6],
        [at + sign * w, mid - 6],
        [at + sign * w, mid + 6],
        [at, mid + 6],
      ],
      true,
    );
  };
  const paths: Picture["paths"] = [
    {
      d: path([
        [lo, mid],
        [hi, mid],
      ]),
      kind: "guide",
    },
    {
      d: path([
        [x(0.5), mid - 5],
        [x(0.5), mid + 5],
      ]),
      kind: "guide",
    },
    // Equal power: both speakers at 0.71 in the center.
    ...[
      level(Math.cos((p * Math.PI) / 2), lo - 2, -1),
      level(Math.sin((p * Math.PI) / 2), hi + 2, 1),
    ].flatMap((d) => [
      { d, kind: "fill" as const },
      { d, kind: "ghost" as const },
    ]),
  ];
  if (sweep)
    paths.push({
      d: path([
        [x(sweep[0]), mid],
        [x(sweep[1]), mid],
      ]),
      kind: "line",
    });
  return {
    height,
    paths,
    labels: [
      { x: lo, y: height - 3, text: "left" },
      { x: x(0.5), y: height - 3, text: "center", align: "middle" },
      { x: hi, y: height - 3, text: "right", align: "end" },
    ],
    handles: sweep
      ? []
      : [
          {
            x: x(p),
            y: mid,
            label: "Pan",
            move: (px) => ({ pan: clamp((px - lo) / (hi - lo), 0, 1) }),
          },
        ],
  };
}

/* ---------- Oscillators ---------- */

/** Repeatable noise in −1..1, so a picture does not flicker when it is redrawn. */
function noise(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff) * 2 - 1;
  };
}
const fract = (x: number) => x - Math.floor(x);

export interface WaveOptions {
  /** `pw` and the depth of its wobble, for the pulse wave. */
  pw?: number;
  sweep?: number;
  /** Voices and their detune in semitones, for the supersaw. */
  unison?: number;
  detune?: number;
  /** Noise mixed into the oscillator, 0–1. */
  noise?: number;
}

/** One sample of an oscillator at `phase` (in cycles), by the engine's wave name. */
function oscillator(wave: string, options: WaveOptions) {
  const duty = clamp((1 - (options.pw ?? 0.5)) * 0.5, 0, 0.5);
  switch (wave) {
    case "sine":
    case "z_sine":
      return (p: number) => Math.sin(TAU * p);
    case "triangle":
      return (p: number) => 1 - 4 * Math.abs(fract(p + 0.25) - 0.5);
    case "sawtooth":
    case "z_sawtooth":
      return (p: number) => 2 * fract(p) - 1;
    case "square":
    case "z_square":
      return (p: number) => (fract(p) < 0.5 ? 1 : -1);
    case "pulse":
      // Without DC, as the engine plays it; a width of 0 is silent.
      return (p: number) =>
        duty <= 0
          ? 0
          : ((fract(p) < duty ? 1 : -1) + 1 - 2 * duty) /
            Math.max(2 - 2 * duty, 1);
    case "z_tan":
      return (p: number) => clamp(Math.tan(Math.PI * p), -1, 1);
    case "supersaw": {
      // Saws a little apart in pitch, each starting somewhere else in its cycle.
      const voices = clamp(Math.round(options.unison ?? 5), 1, 16);
      const detune = options.detune ?? 0.2;
      const saws = Array.from({ length: voices }, (_, i) => ({
        ratio: 2 ** ((voices > 1 ? (i / (voices - 1) - 0.5) * detune : 0) / 12),
        phase: voices > 1 ? fract(i * 0.618034) : 0,
      }));
      return (p: number) =>
        saws.reduce((sum, s) => sum + 2 * fract(p * s.ratio + s.phase) - 1, 0) /
        Math.sqrt(voices);
    }
  }
}

/** Whether `wavePicture` can draw the engine's wave of this name. */
export const drawable = (wave: string) =>
  !!oscillator(wave, {}) ||
  ["white", "pink", "brown", "crackle", "z_noise"].includes(wave);

/** A few cycles of a synth's wave, or a stretch of its noise. */
export function wavePicture(kind: string, options: WaveOptions = {}): Picture {
  const n = 720,
    cycles = kind === "supersaw" ? 4 : 2;
  const random = noise(0x9e3779b9);
  let values: number[];
  const osc = oscillator(kind, options);
  if (osc) {
    const hiss = clamp(options.noise ?? 0, 0, 1);
    values = Array.from(
      { length: n + 1 },
      (_, i) =>
        osc((i / n) * cycles) * (1 - hiss * 0.5) + hiss * 0.5 * random(),
    );
  } else if (kind === "crackle") {
    values = Array.from({ length: n + 1 }, () =>
      Math.abs(random()) > 0.97 ? random() : 0,
    );
  } else {
    // White noise as it is; brown is its running sum, pink lies between the two.
    const white = Array.from({ length: n + 1 }, random);
    let sum = 0,
      slow = 0;
    values = white.map((x) => {
      sum = clamp(sum + x * 0.09, -1, 1);
      slow += (x - slow) * 0.12;
      return kind === "brown"
        ? sum
        : kind === "pink"
          ? slow * 2.2 + x * 0.25
          : x;
    });
  }
  const at = (u: number) => values[Math.round(u * n)] ?? 0;
  const paths: Picture["paths"] = [axis()];
  if (kind === "pulse" && (options.sweep ?? 0) > 0)
    for (const end of [-0.5, 0.5]) {
      const ghost = oscillator("pulse", {
        pw: (options.pw ?? 0.5) + end * options.sweep!,
      })!;
      paths.push({
        d: path(wave((u) => ghost(u * cycles), n)),
        kind: "ghost",
      });
    }
  paths.push({ d: path(wave(at, n)), kind: "line" });
  return { height: WAVE_H, paths, labels: [], handles: [] };
}
