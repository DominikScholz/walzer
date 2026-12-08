// The hover help of a sound control as a small instrument: a drawing of what the control
// does (./control-graphs.ts) and sliders, handles and choices that rewrite its value in the
// code (./control-params.ts). The edit goes through the editor like typing, so it plays
// the way any edit does (at the next cycle while the song runs) and can be undone.

import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { DISTORTION_TYPES } from "../pattern/controls.ts";
import { argNodes } from "./chain.ts";
import {
  W,
  coarsePicture,
  crush,
  distort,
  duckPicture,
  echoPicture,
  envelopePicture,
  filterPicture,
  fmPicture,
  panPicture,
  pulsePicture,
  shape,
  shaperPicture,
  tailPicture,
  triode,
  drawable,
  wavePicture,
  wobblePicture,
  type FilterKind,
  type FilterValues,
  type Lock,
  type Picture,
} from "./control-graphs.ts";
import {
  controlCall,
  controlKeys,
  formatNumber,
  readParam,
  writeParam,
  type Reading,
} from "./control-params.ts";
import { CONTROL_HELP } from "./help/controls.ts";
import { miniTokens } from "./mini-tokens.ts";
import type { SourceChange } from "./source-edit.ts";

/* ---------- What a widget is made of ---------- */

/** How a slider maps to a value, and how the value reads. */
interface Scale {
  min: number;
  max: number;
  /** `log` for frequencies, `power` for times (fine near zero). */
  curve?: "log" | "power";
  decimals?: number;
  show?(value: number): string;
}
interface Knob {
  key: string;
  label: string;
  scale: Scale;
  /** The value that plays when the code does not set the control. */
  fallback: number | ((has: (key: string) => boolean) => number);
  /** The method added to the code when the control is not set yet. */
  insert?: string;
  /** Listed only when the code sets it. */
  optional?: boolean;
  /** Whether it is listed now (the pulse width only for a pulse wave). */
  show?(v: Values): boolean;
}
interface Choice {
  key: string;
  label: string;
  options: readonly string[];
  fallback: string;
  insert?: string;
  /** A choice kept somewhere else than in a control: the sound's name in a string. */
  own?: { read(): string | undefined; write(option: string): SourceChange[] };
}
/** The values the picture is drawn from: as written, else what plays by default. */
interface Values {
  num(key: string): number;
  /** The ends of a value that a signal sweeps (`sine.range(lo, hi)`). */
  sweep(key: string): [number, number] | undefined;
  word(key: string): string;
  has(key: string): boolean;
  /** Seconds per cycle of the playing song (2 while stopped). */
  cycle: number;
}
interface Widget {
  knobs: Knob[];
  choices?: Choice[];
  picture?(v: Values, lock: Lock): Picture;
}

const trim = (value: number, decimals: number) => formatNumber(value, decimals);
const seconds = (s: number) =>
  s < 1 ? `${trim(s * 1000, 1)} ms` : `${trim(s, 2)} s`;
const hertz = (f: number) =>
  f >= 1000 ? `${trim(f / 1000, 2)} kHz` : `${trim(f, f < 100 ? 2 : 0)} Hz`;
const decibels = (level: number) =>
  level > 0
    ? `${trim(level, 2)} · ${trim(20 * Math.log10(level), 1).replace("-", "−")} dB`
    : "0 · silent";

const TIME: Scale = {
  min: 0,
  max: 2,
  curve: "power",
  decimals: 3,
  show: seconds,
};
const UNIT: Scale = { min: 0, max: 1, decimals: 2 };
const HZ: Scale = {
  min: 20,
  max: 20000,
  curve: "log",
  decimals: 0,
  show: hertz,
};
const RATE: Scale = { min: 0, max: 20, decimals: 2, show: hertz };
const LEVEL: Scale = { min: 0, max: 1.5, decimals: 2, show: decibels };

/* ---------- The widgets ---------- */

function envelope(
  prefix: string,
  fallbacks: [
    Knob["fallback"],
    Knob["fallback"],
    Knob["fallback"],
    Knob["fallback"],
  ],
  options: { depth?: Knob; curved?(v: Values): boolean } = {},
): Widget {
  const keys = {
    attack: `${prefix}attack`,
    decay: `${prefix}decay`,
    sustain: `${prefix}sustain`,
    release: `${prefix}release`,
  };
  return {
    knobs: [
      {
        key: keys.attack,
        label: "Attack",
        scale: TIME,
        fallback: fallbacks[0],
      },
      { key: keys.decay, label: "Decay", scale: TIME, fallback: fallbacks[1] },
      {
        key: keys.sustain,
        label: "Sustain",
        scale: UNIT,
        fallback: fallbacks[2],
      },
      {
        key: keys.release,
        label: "Release",
        scale: TIME,
        fallback: fallbacks[3],
      },
      ...(options.depth ? [options.depth] : []),
    ],
    picture: (v, lock) =>
      envelopePicture(
        {
          attack: v.num(keys.attack),
          decay: v.num(keys.decay),
          sustain: v.num(keys.sustain),
          release: v.num(keys.release),
          curved: options.curved?.(v),
        },
        keys,
        lock,
      ),
  };
}

const octaves = (v: number) => `${trim(v, 2)} oct`;
const filterEnvelope = (p: "lp" | "hp" | "bp") =>
  envelope(p, [0.005, 0.1, 0, 0.01], {
    depth: {
      key: `${p}env`,
      label: "Depth",
      scale: { min: -8, max: 8, decimals: 2, show: octaves },
      fallback: 0,
    },
  });

const FILTERS: Record<
  FilterKind,
  { hz: string; q: string; insert: [string, string] }
> = {
  lp: { hz: "cutoff", q: "resonance", insert: ["lpf", "lpq"] },
  hp: { hz: "hcutoff", q: "hresonance", insert: ["hpf", "hpq"] },
  bp: { hz: "bandf", q: "bandq", insert: ["bpf", "bpq"] },
};
function filter(focus: FilterKind): Widget {
  const own = FILTERS[focus];
  const decibel = (v: number) => `${trim(v, 1)} dB`;
  return {
    knobs: [
      {
        key: own.hz,
        label: "Cutoff",
        scale: HZ,
        fallback: 1000,
        insert: own.insert[0],
      },
      focus === "bp"
        ? {
            key: own.q,
            label: "Narrowness",
            scale: { min: 0.1, max: 30, curve: "log", decimals: 2 },
            fallback: 1,
            insert: own.insert[1],
          }
        : {
            key: own.q,
            label: "Resonance",
            scale: { min: 0, max: 30, decimals: 1, show: decibel },
            fallback: 1,
            insert: own.insert[1],
          },
    ],
    choices:
      focus === "lp"
        ? [
            {
              key: "ftype",
              label: "Slope",
              options: ["12db", "24db", "ladder"],
              fallback: "12db",
            },
          ]
        : [],
    picture(v) {
      const filters: Partial<Record<FilterKind, FilterValues>> = {};
      for (const kind of ["lp", "hp", "bp"] as const) {
        const { hz, q } = FILTERS[kind];
        if (kind !== focus && !v.has(hz)) continue;
        filters[kind] = {
          hz: v.num(hz),
          q: v.num(q),
          type: kind === "lp" ? v.word("ftype") : undefined,
          sweep: v.sweep(hz),
        };
      }
      return filterPicture(filters, focus, own);
    },
  };
}

const AMOUNT: Scale = { min: 0, max: 10, curve: "power", decimals: 2 };
/** `type` is set by the method itself for the shorthands (`.soft("2:.5")`). */
function distortion(type?: string): Widget {
  return {
    knobs: [
      { key: "distort", label: "Amount", scale: AMOUNT, fallback: 0 },
      {
        key: "distortvol",
        label: "Level",
        scale: LEVEL,
        fallback: 1,
        optional: true,
      },
    ],
    choices: type
      ? []
      : [
          {
            key: "distorttype",
            label: "Curve",
            options: ["scurve", ...DISTORTION_TYPES],
            fallback: "scurve",
          },
        ],
    picture: (v) =>
      shaperPicture((x) =>
        distort(type ?? v.word("distorttype"), v.num("distort"), x),
      ),
  };
}

const rate = (key: string): Knob => ({
  key,
  label: "Rate",
  scale: RATE,
  fallback: 0,
});
const semitones = (v: number) => `${trim(v, 2)} st`;

const ECHO: Widget = {
  knobs: [
    { key: "delay", label: "Send", scale: UNIT, fallback: 0 },
    {
      key: "delaytime",
      label: "Time",
      scale: TIME,
      fallback: 0.25,
      show: (v) => !v.has("delaysync"),
    },
    {
      key: "delaysync",
      label: "Time",
      scale: {
        min: 0,
        max: 1,
        decimals: 3,
        show: (v) => `${trim(v, 3)} cycle`,
      },
      fallback: 0,
      optional: true,
    },
    { key: "delayfeedback", label: "Feedback", scale: UNIT, fallback: 0.5 },
  ],
  picture: (v, lock) =>
    echoPicture(
      v.num("delay"),
      v.has("delaysync") ? v.num("delaysync") * v.cycle : v.num("delaytime"),
      v.num("delayfeedback"),
      lock,
    ),
};
const SPACE: Widget = {
  knobs: [
    { key: "room", label: "Send", scale: UNIT, fallback: 0 },
    {
      key: "roomsize",
      label: "Size",
      scale: {
        min: 0,
        max: 10,
        curve: "power",
        decimals: 2,
        show: (v) => `≈ ${seconds(v)}`,
      },
      fallback: 2,
      insert: "size",
    },
    {
      key: "roomfade",
      label: "Swell",
      scale: TIME,
      fallback: 0.1,
      optional: true,
    },
    {
      key: "roompredelay",
      label: "Pre-delay",
      scale: { ...TIME, max: 0.5 },
      fallback: 0,
      optional: true,
    },
    {
      key: "roomlp",
      label: "Bright",
      scale: HZ,
      fallback: 15000,
      optional: true,
    },
    {
      key: "roomdim",
      label: "Dims to",
      scale: HZ,
      fallback: 1000,
      optional: true,
    },
  ],
  picture: (v, lock) =>
    tailPicture(
      {
        // Without a send on this chain the tail is drawn at full level, to show its length.
        send: v.has("room") ? v.num("room") : 1,
        size: v.num("roomsize"),
        fade: v.num("roomfade"),
        predelay: v.num("roompredelay"),
      },
      lock,
    ),
};
const side = (pan: number) => {
  const off = Math.round(Math.abs(pan - 0.5) * 200);
  return off ? `${off}% ${pan < 0.5 ? "left" : "right"}` : "center";
};
const level = (key: string, scale: Scale, fallback: number): Widget => ({
  knobs: [{ key, label: "Level", scale, fallback }],
});

/** The widget each control opens, by canonical name; `name` is the method as written. */
const WIDGETS: Record<string, (name: string) => Widget> = {};
const register = (keys: string[], widget: (name: string) => Widget) => {
  for (const key of keys) WIDGETS[key] = widget;
};
const family = (prefix: string, depth?: string) => [
  ...["attack", "decay", "sustain", "release"].map((k) => prefix + k),
  ...(depth ? [depth] : []),
];

register(family(""), () => envelope("", [0.001, 0.05, 1, 0.01]));
for (const p of ["lp", "hp", "bp"] as const)
  register(family(p, `${p}env`), () => filterEnvelope(p));
register(family("p", "penv"), () =>
  envelope(
    "p",
    [
      // A lone attack scoops up into the note; a decay falls back to it.
      (has) => (has("pdecay") || has("psustain") || has("prelease") ? 0 : 0.2),
      0,
      (has) => (has("pdecay") ? 0 : 1),
      0,
    ],
    {
      depth: {
        key: "penv",
        label: "Depth",
        scale: { min: -24, max: 24, decimals: 1, show: semitones },
        fallback: 0,
      },
      curved: (v) => v.num("pcurve") >= 0.5,
    },
  ),
);
register(family("fm"), () =>
  envelope("fm", [0, 0, 1, 0], { curved: (v) => v.word("fmenv") !== "lin" }),
);
register(["cutoff", "resonance", "ftype"], () => filter("lp"));
register(["hcutoff", "hresonance"], () => filter("hp"));
register(["bandf", "bandq"], () => filter("bp"));
register(["distort", "distortvol", "distorttype"], (name) =>
  distortion(
    (DISTORTION_TYPES as readonly string[]).includes(name) ? name : undefined,
  ),
);
register(["shape"], () => ({
  knobs: [
    {
      key: "shape",
      label: "Amount",
      scale: { min: 0, max: 0.99, decimals: 2 },
      fallback: 0,
    },
  ],
  picture: (v) => shaperPicture((x) => shape(v.num("shape"), x)),
}));
register(["triode"], () => ({
  knobs: [
    {
      key: "triode",
      label: "Amount",
      scale: { min: 0, max: 4, decimals: 2 },
      fallback: 0,
    },
  ],
  picture: (v) => shaperPicture((x) => triode(v.num("triode"), x)),
}));
register(["crush"], () => ({
  knobs: [
    {
      key: "crush",
      label: "Bits",
      scale: { min: 1, max: 16, decimals: 1 },
      fallback: 16,
    },
  ],
  picture: (v) => shaperPicture((x) => crush(v.num("crush"), x)),
}));
register(["coarse"], () => ({
  knobs: [
    {
      key: "coarse",
      label: "Keeps every",
      scale: {
        min: 1,
        max: 32,
        decimals: 0,
        show: (v) => `${trim(v, 0)}. sample`,
      },
      fallback: 1,
    },
  ],
  picture: (v) => coarsePicture(v.num("coarse")),
}));
register(["pw", "pwsweep", "pwrate"], () => ({
  knobs: [
    { key: "pw", label: "Width", scale: UNIT, fallback: 0.5 },
    { key: "pwsweep", label: "Wobble", scale: UNIT, fallback: 0 },
    rate("pwrate"),
  ],
  picture: (v) =>
    pulsePicture(v.num("pw"), v.num("pwrate") > 0 ? v.num("pwsweep") : 0),
}));
register(["fmi", "fmh"], () => ({
  knobs: [
    {
      key: "fmi",
      label: "Amount",
      scale: { min: 0, max: 16, curve: "power", decimals: 2 },
      fallback: 0,
      insert: "fm",
    },
    {
      key: "fmh",
      label: "Ratio",
      scale: { min: 0, max: 8, decimals: 2 },
      fallback: 1,
    },
  ],
  picture: (v) => fmPicture(v.num("fmi"), v.num("fmh")),
}));
register(["vib", "vibmod"], () => ({
  knobs: [
    rate("vib"),
    {
      key: "vibmod",
      label: "Depth",
      scale: { min: 0, max: 2, decimals: 2, show: semitones },
      fallback: 0.5,
    },
  ],
  picture: (v) => wobblePicture(v.num("vib"), v.num("vibmod") / 2),
}));
register(["tremolo", "tremolodepth"], () => ({
  knobs: [
    rate("tremolo"),
    { key: "tremolodepth", label: "Depth", scale: UNIT, fallback: 1 },
  ],
  picture: (v) => wobblePicture(v.num("tremolo"), v.num("tremolodepth")),
}));
register(["phaserrate", "phaserdepth"], () => ({
  knobs: [
    rate("phaserrate"),
    { key: "phaserdepth", label: "Depth", scale: UNIT, fallback: 0.75 },
  ],
  picture: (v) => wobblePicture(v.num("phaserrate"), v.num("phaserdepth")),
}));
register(["delay", "delaytime", "delayfeedback", "delaysync"], () => ECHO);
register(
  ["room", "roomsize", "roomfade", "roompredelay", "roomlp", "roomdim"],
  () => SPACE,
);
register(["pan"], () => ({
  knobs: [
    {
      key: "pan",
      label: "Position",
      scale: { ...UNIT, show: side },
      fallback: 0.5,
    },
  ],
  picture: (v) => panPicture(v.num("pan"), v.sweep("pan")),
}));
register(["gain"], () => level("gain", LEVEL, 0.8));
register(["postgain"], () => level("postgain", LEVEL, 1));
register(["velocity"], () => level("velocity", { ...LEVEL, max: 1 }, 1));

const DUCK: Widget = {
  knobs: [
    { key: "duck#0", label: "Amount", scale: UNIT, fallback: 0.4 },
    {
      key: "duck#1",
      label: "Release",
      scale: { ...TIME, max: 1 },
      fallback: 0.18,
    },
  ],
  picture: (v, lock) => duckPicture(v.num("duck#0"), v.num("duck#1"), lock),
};

/* ---------- Any other numeric control: one slider ---------- */

const helpOf = new Map(CONTROL_HELP.map((c) => [c.name, c]));
/** Controls whose number is a choice or an address, not an amount. */
const NOT_AMOUNTS = new Set([
  "orbit",
  "bus",
  "cut",
  "n",
  "channel",
  "duckorbit",
]);
const ADAPTIVE =
  /^(cycles|ratio|factor|voices|number|≥ 0|≥ 1|≥ −4|dB|depth|offset|semitones|octaves|±|steps|meters|radians)$/;
/** The next of 1, 2, 5, 10, 20, … at or above x. */
function nice(x: number) {
  const power = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 5, 10].map((m) => m * power).find((n) => n >= x - 1e-9)!;
}
/** A slider range from the value column of the help table ("0–1", "Hz", "seconds", …). */
export function scaleFor(spec: string, value: number): Scale | undefined {
  const range = /(−?)(\d+(?:\.\d+)?)–(−?)(\d+(?:\.\d+)?)/.exec(spec);
  if (range) {
    const min = Number(range[2]) * (range[1] ? -1 : 1),
      max = Number(range[4]) * (range[3] ? -1 : 1);
    return { min, max, decimals: max - min <= 4 ? 2 : max - min <= 40 ? 1 : 0 };
  }
  if (spec === "Hz") return value > 40 ? HZ : RATE;
  if (spec === "seconds") return TIME;
  if (!ADAPTIVE.test(spec)) return;
  const reach = nice(Math.max(1, Math.abs(value) * 2));
  const whole = spec === "voices" || spec === "≥ 1";
  return {
    min: whole ? 1 : value < 0 || spec === "±" ? -reach : 0,
    max: whole ? Math.max(8, reach) : reach,
    decimals: spec === "voices" ? 0 : 2,
  };
}
function generic(key: string, reading: Reading): Widget | undefined {
  const help = helpOf.get(key);
  if (!help || NOT_AMOUNTS.has(key)) return;
  if (reading.kind !== "number" && reading.kind !== "range") return;
  const value = reading.kind === "number" ? reading.value : reading.hi.value;
  const scale = scaleFor(help.value, value);
  return scale && { knobs: [{ key, label: key, scale, fallback: value }] };
}

/** Walzer's `.duck(amount, release)`; the reference's `.duck(orbit)` takes an orbit number. */
function isWalzerDuck(view: EditorView, call: SyntaxNode) {
  const args = argNodes(call.getChild("ArgList"));
  if (args.length !== 1) return true;
  const reading = readParam(view.state, call, "duck#0");
  return reading.kind === "number" && reading.value > 0 && reading.value < 1;
}

function widgetFor(view: EditorView, name: string, call: SyntaxNode) {
  if (name === "duck") return isWalzerDuck(view, call) ? DUCK : undefined;
  const key = controlKeys(name)?.[0];
  if (!key) return;
  return WIDGETS[key]?.(name) ?? generic(key, readParam(view.state, call, key));
}

/* ---------- The widget in the tooltip ---------- */

const STEPS = 1000;
const toUnit = (s: Scale, value: number) => {
  const v = Math.min(s.max, Math.max(s.min, value));
  if (s.curve === "log") return Math.log(v / s.min) / Math.log(s.max / s.min);
  const u = (v - s.min) / (s.max - s.min);
  return s.curve === "power" ? Math.cbrt(u) : u;
};
const fromUnit = (s: Scale, u: number) =>
  s.curve === "log"
    ? s.min * (s.max / s.min) ** u
    : s.min + (s.max - s.min) * (s.curve === "power" ? u ** 3 : u);

const SVG = "http://www.w3.org/2000/svg";
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export interface ControlWidget {
  dom: HTMLElement;
  /** Whether the value under the pointer is one the widget edits (not a pattern). */
  plain: boolean;
  update(update: ViewUpdate): void;
}

/** Where a widget's controls are: the call whose chain they are read from and written to. */
interface Site {
  /** The call now (it is found again after every edit); undefined when there is none. */
  find(): SyntaxNode | undefined;
  /** Follows an edit of the code. */
  map(update: ViewUpdate): void;
  /** Whether what the widget is about is gone from the code (default: the call is). */
  lost?(): boolean;
}

/** A call, kept track of by where its name starts. */
function callSite(view: EditorView, name: string, call: SyntaxNode): Site {
  const callee = call.firstChild!;
  let anchor = (callee.getChild("PropertyName") ?? callee).from;
  return {
    find() {
      const found = controlCall(
        view.state,
        syntaxTree(view.state).resolveInner(anchor, 1),
      );
      return found?.name === name ? found.call : undefined;
    },
    map(update) {
      anchor = update.changes.mapPos(anchor, 1);
    },
  };
}

/**
 * The widget for the control that `node` names or is a value of, if it has one.
 * `cycle` gives the seconds per cycle of the playing song.
 */
export function controlWidget(
  view: EditorView,
  node: SyntaxNode,
  cycle: () => number | undefined,
): ControlWidget | undefined {
  const found = controlCall(view.state, node);
  if (!found) return;
  const widget = widgetFor(view, found.name, found.call);
  if (!widget) return;
  const mounted = mount(
    view,
    widget,
    callSite(view, found.name, found.call),
    cycle,
  );
  const kind = mounted.kind(controlKeys(found.name)?.[0] ?? "duck#0");
  // A lone slider has nothing to offer for a value it cannot write.
  if (!widget.picture && (kind === "code" || kind === "word")) return;
  return { dom: mounted.dom, plain: kind !== "code", update: mounted.update };
}

const OSCILLATORS = [
  "sine",
  "triangle",
  "square",
  "sawtooth",
  "pulse",
  "supersaw",
];
const NOISES = ["white", "pink", "brown"];

/**
 * The widget for a synth sound in a pattern string (`s("<sawtooth pulse>")`): its wave,
 * a choice of the waves it could be instead, and the controls that shape that wave.
 * `waveOf` names the engine's wave behind a sound name; `pos` is where the pointer is.
 */
export function soundWidget(
  view: EditorView,
  node: SyntaxNode,
  pos: number,
  waveOf: (name: string) => { wave: string; preset: boolean } | undefined,
  cycle: () => number | undefined,
): ControlWidget | undefined {
  // The sound is kept track of by where its name starts in the string.
  let at = -1;
  const token = (near: number) => {
    const string = syntaxTree(view.state).resolveInner(near, 1);
    if (string.name !== "String") return;
    const body = view.state.sliceDoc(string.from + 1, string.to - 1);
    const offset = near - string.from - 1;
    const found = miniTokens(body).find(
      (t) => t.type === "atom" && offset >= t.from && offset < t.to,
    );
    if (!found) return;
    const name = found.text.split(":")[0]!;
    const sound = waveOf(name);
    return sound && drawable(sound.wave)
      ? { from: string.from + 1 + found.from, name, ...sound }
      : undefined;
  };
  const first = token(Math.max(node.from + 1, Math.min(pos, node.to - 2)));
  if (!first) return;
  at = first.from;
  const options = first.preset
    ? []
    : OSCILLATORS.includes(first.wave)
      ? OSCILLATORS
      : NOISES.includes(first.wave)
        ? NOISES
        : [];
  const is = (wave: string) => (v: Values) => v.word("sound") === wave;
  const widget: Widget = {
    knobs: [
      {
        key: "pw",
        label: "Width",
        scale: UNIT,
        fallback: 0.5,
        show: is("pulse"),
      },
      {
        key: "pwsweep",
        label: "Wobble",
        scale: UNIT,
        fallback: 0,
        show: is("pulse"),
      },
      { ...rate("pwrate"), show: is("pulse") },
      {
        key: "unison",
        label: "Voices",
        scale: { min: 1, max: 16, decimals: 0 },
        fallback: 5,
        show: is("supersaw"),
      },
      {
        key: "detune",
        label: "Detune",
        scale: { min: 0, max: 1, decimals: 2, show: semitones },
        fallback: 0.2,
        show: is("supersaw"),
      },
      {
        key: "noise",
        label: "Noise",
        scale: UNIT,
        fallback: 0,
        optional: true,
      },
    ],
    choices: options.length
      ? [
          {
            key: "sound",
            label: "Wave",
            options,
            fallback: first.wave,
            own: {
              read: () => token(at)?.wave,
              write(option) {
                const now = token(at);
                return now && now.wave !== option
                  ? [
                      {
                        from: now.from,
                        to: now.from + now.name.length,
                        insert: option,
                      },
                    ]
                  : [];
              },
            },
          },
        ]
      : [],
    picture: (v) =>
      wavePicture(token(at)?.wave ?? first.wave, {
        pw: v.num("pw"),
        sweep: v.num("pwrate") > 0 ? v.num("pwsweep") : 0,
        unison: v.num("unison"),
        detune: v.num("detune"),
        noise: v.num("noise"),
      }),
  };
  // The controls are those of the s("…") call the string is written in, if it is in one.
  const found = controlCall(view.state, node);
  const chain =
    found && controlKeys(found.name)?.[0] === "s"
      ? callSite(view, found.name, found.call)
      : undefined;
  const mounted = mount(
    view,
    widget,
    {
      find: () => chain?.find(),
      map(update) {
        chain?.map(update);
        at = update.changes.mapPos(at, 1);
      },
      lost: () => !token(at),
    },
    cycle,
  );
  return { dom: mounted.dom, plain: false, update: mounted.update };
}

/** Builds a widget's picture and controls, and keeps them in step with the code. */
function mount(
  view: EditorView,
  widget: Widget,
  site: Site,
  cycle: () => number | undefined,
) {
  const find = site.find;
  const dom = el("div", "cw");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "cw-graph");
  svg.setAttribute("aria-hidden", "true");
  const drawn = document.createElementNS(SVG, "g");
  svg.append(drawn);
  if (widget.picture) dom.append(svg);
  const rows = el("div", "cw-knobs");
  dom.append(rows);

  // Scales stay as they are while a slider or handle is held.
  let lock: Lock = {},
    held = false,
    first = false;
  const begin = () => {
    held = true;
    first = true;
  };
  const end = () => {
    if (!held) return;
    held = false;
    lock = {};
    render();
  };
  const knobOf = new Map(widget.knobs.map((k) => [k.key, k]));
  const choiceOf = new Map(widget.choices?.map((c) => [c.key, c]));

  /** Writes values into the code: one undo step per drag. */
  function commit(values: Record<string, number | string>, at?: "lo" | "hi") {
    const call = find();
    const changes = Object.entries(values).flatMap(([key, value]) => {
      const own = choiceOf.get(key)?.own;
      if (own) return typeof value === "string" ? own.write(value) : [];
      if (!call) return [];
      const knob = knobOf.get(key);
      if (knob && typeof value === "number")
        value = Math.min(knob.scale.max, Math.max(knob.scale.min, value));
      return writeParam(view.state, call, key, value, {
        insert: (knob ?? choiceOf.get(key))?.insert,
        decimals: knob?.scale.decimals,
        end: at,
      });
    });
    if (!changes.length) return;
    view.dispatch({
      changes,
      annotations: first || !held ? isolateHistory.of("before") : undefined,
    });
    first = false;
  }

  let readings = new Map<string, Reading>();
  const has = (key: string) =>
    (readings.get(key)?.kind ?? "absent") !== "absent";
  const fallback = (key: string) => {
    const f = knobOf.get(key)?.fallback ?? 0;
    return typeof f === "function" ? f(has) : f;
  };
  const values: Values = {
    num(key) {
      const reading = readings.get(key);
      switch (reading?.kind) {
        case "number":
          return reading.value;
        case "range":
          return (reading.lo.value + reading.hi.value) / 2;
        case "code":
          return reading.value ?? fallback(key);
      }
      return fallback(key);
    },
    sweep(key) {
      const reading = readings.get(key);
      return reading?.kind === "range"
        ? [reading.lo.value, reading.hi.value]
        : undefined;
    },
    word(key) {
      const reading = readings.get(key);
      return reading?.kind === "word"
        ? reading.value
        : (choiceOf.get(key)?.fallback ?? "");
    },
    has,
    cycle: 2,
  };

  /** One slider row; `at` picks an end of a swept value. */
  function slider(knob: Knob, label: string, at?: "lo" | "hi") {
    const row = el("label", "cw-knob");
    const input = el("input", "cw-slider");
    input.type = "range";
    input.min = "0";
    input.max = String(STEPS);
    input.step = "1";
    input.dataset.control = `${knob.key} ${at ?? ""}`;
    const scale = { ...knob.scale };
    const output = el("output", "cw-value");
    row.append(el("span", "cw-name", label), input, output);
    input.addEventListener("pointerdown", (event) => {
      begin();
      // Keeps the drag (and with it the tooltip) alive outside the tooltip.
      input.setPointerCapture(event.pointerId);
    });
    input.addEventListener("pointerup", end);
    input.addEventListener("pointercancel", end);
    input.addEventListener("input", () =>
      commit({ [knob.key]: fromUnit(scale, Number(input.value) / STEPS) }, at),
    );
    return {
      row,
      set(value: number, unset: boolean) {
        // A value beyond the usual range widens the slider instead of being cut off.
        if (!held) {
          scale.max = Math.max(knob.scale.max, value);
          if (scale.curve !== "log")
            scale.min = Math.min(knob.scale.min, value);
        }
        if (document.activeElement !== input || !held)
          input.value = String(Math.round(toUnit(scale, value) * STEPS));
        output.textContent =
          knob.scale.show?.(value) ?? trim(value, knob.scale.decimals ?? 3);
        row.classList.toggle("cw-unset", unset);
        input.setAttribute("aria-valuetext", output.textContent);
      },
    };
  }

  let shape = "";
  let fill: (() => void)[] = [];
  /** Rebuilds the rows when what the code sets changes kind; otherwise only values move. */
  function layout() {
    // The control in use keeps the keyboard when the rows are rebuilt around it.
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && rows.contains(active)
        ? active.dataset.control
        : undefined;
    rows.replaceChildren();
    fill = [];
    for (const knob of chained ? widget.knobs : []) {
      const reading = readings.get(knob.key)!;
      if (knob.optional && reading.kind === "absent") continue;
      if (knob.show && !knob.show(values)) continue;
      if (reading.kind === "range") {
        const lo = slider(knob, `${knob.label} from`, "lo"),
          hi = slider(knob, `${knob.label} to`, "hi");
        rows.append(lo.row, hi.row);
        fill.push(() => {
          const now = readings.get(knob.key);
          if (now?.kind !== "range") return;
          lo.set(now.lo.value, false);
          hi.set(now.hi.value, false);
        });
      } else if (reading.kind === "code" || reading.kind === "word") {
        const row = el("div", "cw-knob cw-code");
        const code = el("code", "cw-source");
        row.append(el("span", "cw-name", knob.label), code);
        rows.append(row);
        fill.push(() => {
          const now = readings.get(knob.key);
          const text = now?.kind === "code" ? now.text : "";
          code.textContent = text.length > 34 ? `${text.slice(0, 33)}…` : text;
          code.title = "Set in the code";
        });
      } else {
        const one = slider(knob, knob.label);
        rows.append(one.row);
        fill.push(() => one.set(values.num(knob.key), !has(knob.key)));
      }
    }
    for (const choice of widget.choices ?? []) {
      const reading = readings.get(choice.key)!;
      if (reading.kind === "code" || reading.kind === "number") continue;
      const row = el("div", "cw-knob cw-choice");
      const group = el("div", "cw-options");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", choice.label);
      const buttons = choice.options.map((option) => {
        const button = el("button", "cw-option", option);
        button.type = "button";
        button.dataset.control = `${choice.key} ${option}`;
        button.addEventListener("click", () =>
          commit({ [choice.key]: option }),
        );
        group.append(button);
        return button;
      });
      row.append(el("span", "cw-name", choice.label), group);
      rows.append(row);
      fill.push(() =>
        buttons.forEach((button) =>
          button.setAttribute(
            "aria-pressed",
            String(button.textContent === values.word(choice.key)),
          ),
        ),
      );
    }
    if (focused !== undefined)
      for (const control of rows.querySelectorAll<HTMLElement>(
        "[data-control]",
      ))
        if (control.dataset.control === focused) control.focus();
  }

  // Handles are kept across redraws: the one being dragged holds the pointer.
  const handles: SVGCircleElement[] = [];
  let picture: Picture | undefined;
  function handle(index: number) {
    const circle = document.createElementNS(SVG, "circle");
    circle.setAttribute("class", "cw-handle");
    circle.setAttribute("r", "5");
    let move: Picture["handles"][number]["move"] | undefined;
    circle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      circle.setPointerCapture(event.pointerId);
      move = picture?.handles[index]?.move;
      begin();
    });
    circle.addEventListener("pointermove", (event) => {
      if (!move || !picture) return;
      const box = svg.getBoundingClientRect();
      commit(
        move(
          ((event.clientX - box.left) * W) / box.width,
          ((event.clientY - box.top) * picture.height) / box.height,
        ),
      );
    });
    const release = () => {
      move = undefined;
      end();
    };
    circle.addEventListener("pointerup", release);
    circle.addEventListener("pointercancel", release);
    svg.append(circle);
    return circle;
  }
  function draw() {
    if (!widget.picture) return;
    picture = widget.picture(values, lock);
    svg.setAttribute("viewBox", `0 0 ${W} ${picture.height}`);
    drawn.replaceChildren(
      ...picture.paths.map(({ d, kind }) => {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        path.setAttribute("class", `cw-${kind}`);
        return path;
      }),
      ...picture.labels.map(({ x, y, text, align }) => {
        const label = document.createElementNS(SVG, "text");
        label.setAttribute("x", String(x));
        label.setAttribute("y", String(y));
        if (align) label.setAttribute("text-anchor", align);
        label.setAttribute("class", "cw-label");
        label.textContent = text;
        return label;
      }),
    );
    picture.handles.forEach((h, i) => {
      const circle = (handles[i] ??= handle(i));
      // A handle moves the controls it can write; the others have no grip.
      const call = find();
      const usable =
        !!call &&
        Object.keys(h.move(h.x, h.y)).every((key) => {
          const kind = readings.get(key)?.kind;
          return kind === "number" || kind === "absent";
        });
      circle.style.display = usable ? "" : "none";
      circle.setAttribute("cx", String(h.x));
      circle.setAttribute("cy", String(h.y));
      circle.setAttribute("aria-label", h.label);
    });
    for (let i = picture.handles.length; i < handles.length; i++)
      handles[i]!.style.display = "none";
  }

  /** Whether there is a call whose chain the knobs read and write. */
  let chained = false;
  function render() {
    const call = find();
    const lost = site.lost ? site.lost() : !call;
    dom.classList.toggle("cw-lost", lost);
    if (lost) return;
    chained = !!call;
    const keys = [
      ...widget.knobs.map((k) => k.key),
      ...(widget.choices ?? []).map((c) => c.key),
      "pcurve",
      "fmenv",
    ];
    readings = new Map(
      keys.map((key): [string, Reading] => {
        const own = choiceOf.get(key)?.own;
        if (own) {
          const value = own.read();
          return [
            key,
            value === undefined
              ? { kind: "absent" }
              : { kind: "word", value, from: 0, to: 0 },
          ];
        }
        return [
          key,
          call ? readParam(view.state, call, key) : { kind: "absent" },
        ];
      }),
    );
    values.cycle = cycle() ?? 2;
    const next =
      keys.map((key) => readings.get(key)!.kind).join() +
      widget.knobs.map((k) => ((k.show?.(values) ?? true) ? 1 : 0)).join("") +
      chained;
    if (next !== shape && !held) {
      shape = next;
      layout();
    }
    for (const f of fill) f();
    draw();
  }
  render();

  return {
    dom,
    /** How the code sets `key` now: a number, a pattern, not at all, … */
    kind: (key: string) => readings.get(key)?.kind,
    update(update: ViewUpdate) {
      if (!update.docChanged) return;
      site.map(update);
      render();
    },
  };
}
