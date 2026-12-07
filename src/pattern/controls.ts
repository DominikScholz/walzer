// Controls: the named sound parameters an event carries (s, n, note, gain, lpf, room, …).
//
// Every control exists as a free function that makes a pattern of value maps
// (`s("bd sd")` → `{s: "bd"}`, `{s: "sd"}`) and as a Pattern method that adds the control
// to each event of an existing pattern (`.lpf("<500 1000>")`). The method takes its
// structure from the pattern it is called on: where the argument changes inside an event,
// the event is split into fragments (the reference's `set.in`). Called on plain values, the
// method keeps the value under `value` (`"a b".lpf(300)` → `{value: "a", cutoff: 300}`);
// called without an argument it turns the values themselves into the control
// (`"bd sd".s()`).
//
// Aliases resolve to one canonical key, the one the reference writes (`lpf` → `cutoff`), and a
// later call overwrites an earlier one. A value written with colons is split into several
// controls where the reference does so (`s("bd:3:.7")` → s, n, gain; `lpf("300:10")` → cutoff,
// resonance; `delay(".5:.25:.8")` → delay, delaytime, delayfeedback; `room(".5:2")` →
// room, roomsize); every other control keeps the parts as an array (`vowel("a:e")`).
//
// Controls follow Walzer's Score v2 voice and orbit model (see docs/API.md).
//
// Walzer additions on top of standard pattern controls (see the methods at the
// end of this file): `.intensity()`, `.during()`, `.gate()` (→ clip), `.duck(amount,
// release)`, `.reverb(send, options)` and the three-argument `.delay(mix, time, feedback)`.

import {
  Hap,
  Pattern,
  pure,
  pureValue,
  reify,
  type PatternLike,
} from "./pattern.ts";
import { literalText } from "./mini.ts";

/** The value of an event made by controls: canonical control name → value. */
export type ControlMap = Record<string, unknown>;

// ---------------------------------------------------------------------------------------
// The control table: canonical name, aliases, and the keys a colon-separated value splits
// into (space-separated strings, "" for none).

const TABLE = [
  // sound sources
  ["s", "sound", "s n gain"],
  ["n", "", ""],
  ["bank", "", ""],
  ["note", "", "note n"],
  ["freq", "", ""],
  ["octave", "", ""],
  ["midinote", "", ""],
  ["up", "", ""],
  ["unison", "", ""],
  ["detune", "det", ""],
  ["spread", "", ""],
  ["pw", "", "pw pwrate pwsweep"],
  ["pwrate", "pwr", ""],
  ["pwsweep", "pws", ""],
  ["noise", "", ""],
  ["density", "", ""],
  ["partials", "", ""],
  ["phases", "", ""],
  ["byteBeatExpression", "bbexpr bb", ""],
  ["byteBeatStartTime", "bbst", ""],
  ["source", "src", ""],
  // ZzFX
  ["zrand", "", ""],
  ["curve", "", ""],
  ["slide", "", ""],
  ["deltaSlide", "", ""],
  ["zmod", "", ""],
  ["zcrush", "", ""],
  ["zdelay", "", ""],
  ["pitchJump", "", ""],
  ["pitchJumpTime", "", ""],
  ["lfo", "repeatTime", ""],
  ["znoise", "", ""],
  ["zzfx", "", ""],
  // wavetables (newer reference releases)
  ["wt", "wavetablePosition", ""],
  ["wtphaserand", "wavetablePhaseRand", ""],
  ["warp", "wavetableWarp", ""],
  ["warpmode", "wavetableWarpMode", ""],
  ["wtenv", "", ""],
  ["warpenv", "", ""],
  ["wtattack", "wtatt", ""],
  ["wtdecay", "wtdec", ""],
  ["wtsustain", "wtsus", ""],
  ["wtrelease", "wtrel", ""],
  ["warpattack", "warpatt", ""],
  ["warpdecay", "warpdec", ""],
  ["warpsustain", "warpsus", ""],
  ["warprelease", "warprel", ""],
  ["wtrate", "", ""],
  ["wtsync", "", ""],
  ["wtdepth", "", ""],
  ["wtshape", "", ""],
  ["wtskew", "", ""],
  ["wtdc", "", ""],
  ["warprate", "", ""],
  ["warpsync", "", ""],
  ["warpdepth", "", ""],
  ["warpshape", "", ""],
  ["warpskew", "", ""],
  ["warpdc", "", ""],
  // amplitude and dynamics
  ["gain", "", ""],
  ["velocity", "vel", ""],
  ["postgain", "post", ""],
  ["amp", "", ""],
  ["attack", "att", ""],
  ["decay", "dec", ""],
  ["sustain", "sus", ""],
  ["release", "rel", ""],
  ["hold", "", ""],
  [
    "compressor",
    "",
    "compressor compressorRatio compressorKnee compressorAttack compressorRelease",
  ],
  ["compressorRatio", "", ""],
  ["compressorKnee", "", ""],
  ["compressorAttack", "", ""],
  ["compressorRelease", "", ""],
  ["transient", "", ""],
  ["overgain", "", ""],
  ["overshape", "", ""],
  ["busgain", "bgain", ""],
  ["bus", "", ""],
  // pitch and playback rate
  ["speed", "", ""],
  ["unit", "", ""],
  ["accelerate", "", ""],
  ["penv", "", ""],
  ["pattack", "patt", ""],
  ["pdecay", "pdec", ""],
  ["psustain", "psus", ""],
  ["prelease", "prel", ""],
  ["pcurve", "", ""],
  ["panchor", "", ""],
  ["vib", "vibrato v", "vib vibmod"],
  ["vibmod", "vmod", "vibmod vib"],
  ["stretch", "", ""],
  ["ctranspose", "", ""],
  ["mtranspose", "", ""],
  ["harmonic", "", ""],
  ["stepsPerOctave", "", ""],
  ["octaveR", "", ""],
  ["degree", "", ""],
  ["semitone", "", ""],
  // filters
  ["cutoff", "lpf lp ctf", "cutoff resonance lpenv"],
  ["resonance", "lpq", ""],
  ["hcutoff", "hpf hp", "hcutoff hresonance hpenv"],
  ["hresonance", "hpq", ""],
  ["bandf", "bpf bp", "bandf bandq bpenv"],
  ["bandq", "bpq", ""],
  ["ftype", "", ""],
  ["drive", "", ""],
  ["fanchor", "", ""],
  ["lpenv", "lpe", ""],
  ["lpattack", "lpa", ""],
  ["lpdecay", "lpd", ""],
  ["lpsustain", "lps", ""],
  ["lprelease", "lpr", ""],
  ["hpenv", "hpe", ""],
  ["hpattack", "hpa", ""],
  ["hpdecay", "hpd", ""],
  ["hpsustain", "hps", ""],
  ["hprelease", "hpr", ""],
  ["bpenv", "bpe", ""],
  ["bpattack", "bpa", ""],
  ["bpdecay", "bpd", ""],
  ["bpsustain", "bps", ""],
  ["bprelease", "bpr", ""],
  ["lprate", "", ""],
  ["lpsync", "", ""],
  ["lpdepth", "", ""],
  ["lpdepthfrequency", "lpdepthfreq", ""],
  ["lpshape", "", ""],
  ["lpskew", "", ""],
  ["lpdc", "", ""],
  ["hprate", "", ""],
  ["hpsync", "", ""],
  ["hpdepth", "", ""],
  ["hpdepthfrequency", "hpdepthfreq", ""],
  ["hpshape", "", ""],
  ["hpskew", "", ""],
  ["hpdc", "", ""],
  ["bprate", "", ""],
  ["bpsync", "", ""],
  ["bpdepth", "", ""],
  ["bpdepthfrequency", "bpdepthfreq", ""],
  ["bpshape", "", ""],
  ["bpskew", "", ""],
  ["bpdc", "", ""],
  ["vowel", "", ""],
  ["djf", "", ""],
  ["lbrick", "", ""],
  ["hbrick", "", ""],
  // waveshaping and distortion
  ["crush", "", ""],
  ["coarse", "", ""],
  ["shape", "", "shape shapevol"],
  ["distort", "dist", "distort distortvol distorttype"],
  ["distortvol", "distortion distvol", ""],
  ["distorttype", "disttype", ""],
  ["triode", "", ""],
  ["krush", "", ""],
  ["kcutoff", "", ""],
  ["squiz", "", ""],
  ["waveloss", "", ""],
  ["mode", "", "mode anchor"],
  ["octer", "", ""],
  ["octersub", "", ""],
  ["octersubsub", "", ""],
  // modulation
  [
    "phaserrate",
    "phaser ph phasr",
    "phaserrate phaserdepth phasercenter phasersweep",
  ],
  ["phaserdepth", "phd phasdp", ""],
  ["phasercenter", "phc", ""],
  ["phasersweep", "phs", ""],
  [
    "tremolo",
    "trem tremolorate tremr",
    "tremolo tremolodepth tremoloskew tremolophase",
  ],
  [
    "tremolosync",
    "tremsync",
    "tremolosync tremolodepth tremoloskew tremolophase",
  ],
  ["tremolodepth", "tremdepth tremdp", ""],
  ["tremoloskew", "tremskew", ""],
  ["tremolophase", "tremphase", ""],
  ["tremoloshape", "tremshape", ""],
  ["ring", "", ""],
  ["ringf", "", ""],
  ["ringdf", "", ""],
  ["fshift", "", ""],
  ["fshiftnote", "", ""],
  ["fshiftphase", "", ""],
  ["chorus", "", ""],
  ["leslie", "", ""],
  ["lrate", "", ""],
  ["lsize", "", ""],
  ["comb", "", ""],
  ["smear", "", ""],
  ["scram", "", ""],
  ["binshift", "", ""],
  ["real", "", ""],
  ["imag", "", ""],
  ["enhance", "", ""],
  ["freeze", "", ""],
  ["xsdelay", "", ""],
  ["tsdelay", "", ""],
  // FM
  ["fmi", "fm", "fmi fmh"],
  ["fmh", "", "fmh fmi"],
  ["fmattack", "fmatt", ""],
  ["fmdecay", "fmdec", ""],
  ["fmsustain", "fmsus", ""],
  ["fmrelease", "fmrel", ""],
  ["fmenv", "fme", ""],
  ["fmwave", "", ""],
  ["fmvelocity", "", ""],
  // sample playback
  ["begin", "", ""],
  ["end", "", ""],
  ["loop", "", ""],
  ["loopBegin", "loopb", ""],
  ["loopEnd", "loope", ""],
  ["cut", "", ""],
  ["clip", "legato", ""],
  ["duration", "dur", ""],
  // orbits, delay, reverb, ducking
  ["orbit", "o", ""],
  ["dry", "", ""],
  ["delay", "", "delay delaytime delayfeedback"],
  ["delaytime", "delayt dt", ""],
  ["delayfeedback", "delayfb dfb", ""],
  ["delaysync", "delays", ""],
  ["lock", "", ""],
  ["room", "", "room roomsize"],
  ["roomsize", "size sz rsize", ""],
  ["roomfade", "rfade", ""],
  ["roomlp", "rlp", ""],
  ["roomdim", "rdim", ""],
  ["roompredelay", "", ""],
  ["roomseed", "", ""],
  ["roomtype", "", ""],
  ["ir", "iresponse", "ir i"],
  ["irbegin", "", ""],
  ["irspeed", "", ""],
  ["duckorbit", "duck", ""],
  ["duckdepth", "", ""],
  ["duckattack", "duckatt datt", ""],
  ["duckonset", "duckons", ""],
  // pan and stereo
  ["pan", "", ""],
  ["panspan", "", ""],
  ["pansplay", "", ""],
  ["panwidth", "", ""],
  ["panorient", "", ""],
  ["channel", "", ""],
  ["channels", "ch", ""],
  // score and timing
  ["cps", "", ""],
  ["nudge", "", ""],
  // tonal controls (consumed by .voicing())
  ["chord", "", ""],
  ["dictionary", "dict", ""],
  ["anchor", "", ""],
  ["offset", "", ""],
  ["octaves", "", ""],
  // accepted and ignored: MIDI, visuals, SuperDirt internals
  ["midichan", "", ""],
  ["midicmd", "", ""],
  ["midiport", "", ""],
  ["midimap", "", ""],
  ["midibend", "", ""],
  ["miditouch", "", ""],
  ["ccn", "", ""],
  ["ccv", "", ""],
  ["ctlNum", "", ""],
  ["nrpnn", "", ""],
  ["nrpv", "", ""],
  ["progNum", "", ""],
  ["polyTouch", "", ""],
  ["sysexid", "", ""],
  ["sysexdata", "", ""],
  ["songPtr", "", ""],
  ["expression", "", ""],
  ["sustainpedal", "", ""],
  ["color", "", "color colour"],
  ["label", "", "label activeLabel"],
  ["activeLabel", "", ""],
  ["analyze", "", ""],
  ["fft", "", ""],
  ["uid", "", ""],
  ["val", "", ""],
  ["frameRate", "", ""],
  ["frames", "", ""],
  ["hours", "", ""],
  ["minutes", "", ""],
  ["seconds", "", ""],
  ["gate", "gat", ""],
  ["fadeTime", "fadeOutTime", ""],
  ["fadeInTime", "", ""],
  ["rate", "", ""],
  ["voice", "", ""],
  // Walzer
  ["intensity", "", ""],
] as const;

type Words<S extends string> = S extends `${infer A} ${infer B}`
  ? A | Words<B>
  : S extends ""
    ? never
    : S;
type Row = (typeof TABLE)[number];

/** Every control name: canonical names and aliases. */
export type ControlName = Row[0] | Words<Row[1]>;

export interface ControlSpec {
  /** The key written into the event. */
  readonly name: string;
  readonly aliases: readonly string[];
  /** Keys a colon-separated value splits into; empty when the parts stay an array. */
  readonly split: readonly string[];
}

const words = (s: string) => (s === "" ? [] : s.split(" "));

/** Canonical control specs, keyed by canonical name. */
export const CONTROLS: ReadonlyMap<string, ControlSpec> = new Map(
  TABLE.map(([name, aliases, split]) => [
    name,
    { name, aliases: words(aliases), split: words(split) },
  ]),
);

/** Every control name or alias → its canonical spec. */
const BY_NAME = new Map<string, ControlSpec>();
for (const spec of CONTROLS.values()) {
  BY_NAME.set(spec.name, spec);
  for (const alias of spec.aliases) BY_NAME.set(alias, spec);
}

/** All control names and aliases. */
export const controlNames: readonly ControlName[] = [
  ...BY_NAME.keys(),
] as ControlName[];

/** The canonical key of a control name or alias (`lpf` → `cutoff`), if it is one. */
export function canonicalControl(name: string): string | undefined {
  return BY_NAME.get(name)?.name;
}

/**
 * Keys the reference writes that Walzer stores under another name: `room("l:s")` writes
 * `size` in the reference, while `.size()` writes `roomsize`; Walzer always writes `roomsize`
 * so the later call wins.
 */
const NORMALIZE: Record<string, string> = { size: "roomsize" };

const NUMERIC = /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?$/;

/** One part of a colon-separated value: numbers become numbers. */
function part(text: string): string | number {
  return NUMERIC.test(text) ? Number(text) : text;
}

/** The parts of a composite value, or undefined for a plain one. */
function parts(value: unknown): unknown[] | undefined {
  if (typeof value === "string" && value.includes(":"))
    return value.split(":").map(part);
  if (Array.isArray(value)) return value;
  return undefined;
}

/** Turns one value into the control map a control writes for it. */
export function controlValue(spec: ControlSpec, value: unknown): ControlMap {
  const pieces = parts(value);
  if (!pieces) return { [spec.name]: value };
  if (spec.split.length === 0) return { [spec.name]: pieces };
  const out: ControlMap = {};
  spec.split.forEach((key, i) => {
    if (i < pieces.length) out[NORMALIZE[key] ?? key] = pieces[i];
  });
  return out;
}

export function isControlMap(value: unknown): value is ControlMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Adds controls to a value: value maps are merged, other values are kept as `value`. */
export function mergeControls(
  value: unknown,
  controls: ControlMap,
): ControlMap {
  return isControlMap(value)
    ? { ...value, ...controls }
    : { value, ...controls };
}

/**
 * Sets the controls of `right` on each event of `left`, with the structure of `left`:
 * events are split where `right` changes; continuous values are sampled at the onset.
 */
export function setControls(
  left: Pattern<unknown>,
  right: Pattern<ControlMap>,
): Pattern<ControlMap> {
  return left
    .fmap((v) => (c: ControlMap) => mergeControls(v, c))
    .appLeft(right);
}

function specOf(name: string): ControlSpec {
  const spec = BY_NAME.get(name);
  if (!spec) throw new Error(`Unknown control "${name}".`);
  return spec;
}

/** A pattern of control maps for one control: `control("lpf", "200 400")`. */
/** Controls whose value is a list (one value per partial, …): an array is that list. */
const listControls = new Set(["partials", "phases", "zzfx"]);

export function control(
  name: string,
  value: PatternLike<unknown>,
): Pattern<ControlMap> {
  const spec = specOf(name);
  const pattern =
    Array.isArray(value) && listControls.has(spec.name)
      ? pure(value)
      : reify(value);
  return pattern.fmap((v) => controlValue(spec, v));
}

/** Applies a control to a pattern (the method form). */
export function applyControl(
  name: string,
  pat: Pattern<unknown>,
  args: unknown[],
): Pattern<ControlMap> {
  const spec = specOf(name);
  if (args.length === 0 || args[0] === undefined)
    return pat.fmap((v) => (isControlMap(v) ? v : controlValue(spec, v)));
  return setControls(pat, control(name, args[0] as PatternLike<unknown>));
}

export type ControlFunction = (
  value: PatternLike<unknown>,
  pat?: PatternLike<unknown>,
) => Pattern<ControlMap>;

export type ControlMethod = (
  value?: PatternLike<unknown>,
) => Pattern<ControlMap>;

function makeFunction(name: string): ControlFunction {
  // As with every library function, a pattern given last is the one being changed:
  // `lpf(300, s("bd"))` equals `s("bd").lpf(300)`.
  return (value, pat) =>
    pat === undefined
      ? control(name, value)
      : applyControl(name, reify(pat), [value]);
}

/** Free functions for all controls, by name. */
export const controlFunctions = Object.fromEntries(
  [...BY_NAME.keys()].map((name) => [name, makeFunction(name)]),
) as { [K in ControlName]: ControlFunction };

// ---------------------------------------------------------------------------------------
// Composite controls: shorthands that set several controls at once.

export const COMPOSITES = {
  adsr: ["attack", "decay", "sustain", "release"],
  ad: ["attack", "decay"],
  ar: ["attack", "release"],
  ds: ["decay", "sustain"],
} as const;

function compositeValue(keys: readonly string[], value: unknown): ControlMap {
  const pieces = parts(value) ?? [value];
  const out: ControlMap = {};
  keys.forEach((key, i) => {
    if (i < pieces.length) out[key] = pieces[i];
  });
  return out;
}

function makeComposite(keys: readonly string[]) {
  return (value: PatternLike<unknown>, pat?: PatternLike<unknown>) => {
    const controls = reify(value).fmap((v) => compositeValue(keys, v));
    return pat === undefined ? controls : setControls(reify(pat), controls);
  };
}

/** `adsr(".01:.1:.5:.2")` sets attack, decay, sustain and release. */
export const adsr = makeComposite(COMPOSITES.adsr);
/** `ad("a:d")` sets attack and decay. */
export const ad = makeComposite(COMPOSITES.ad);
/** `ar("a:r")` sets attack and release. */
export const ar = makeComposite(COMPOSITES.ar);
/** `ds("d:s")` sets decay and sustain (as in the reference 1.2.3; newer docs use `ds` for delaysync). */
export const ds = makeComposite(COMPOSITES.ds);

export const DISTORTION_TYPES = [
  "soft",
  "hard",
  "cubic",
  "diode",
  "asym",
  "fold",
  "sinefold",
  "chebyshev",
] as const;

function makeDistortion(type: string) {
  return (value: PatternLike<unknown>, pat?: PatternLike<unknown>) => {
    const controls = reify(value).fmap((v) => ({
      ...compositeValue(["distort", "distortvol"], v),
      distorttype: type,
    }));
    return pat === undefined ? controls : setControls(reify(pat), controls);
  };
}

/** Distortion shorthands (newer reference releases): `soft("2:.5")` = distort 2, volume .5, type soft. */
export const distortions = Object.fromEntries(
  DISTORTION_TYPES.map((t) => [t, makeDistortion(t)]),
) as Record<
  (typeof DISTORTION_TYPES)[number],
  ReturnType<typeof makeDistortion>
>;

// ---------------------------------------------------------------------------------------
// Walzer additions

/** A bar window [begin, end) of `.during()`. */
export type DuringWindow = readonly [number, number];

/**
 * Parses `.during()` windows: `"0-4 6-8"` (whitespace or commas between windows,
 * fractional bars allowed), merging windows that overlap or touch. At most 32.
 */
export function parseDuring(
  windows: string | readonly (readonly [number, number])[] | Pattern<unknown>,
): DuringWindow[] {
  let list: [number, number][];
  const text = literalText(windows);
  if (text !== undefined) windows = text;
  if (windows instanceof Pattern) {
    // A string the editor already turned into mini-notation: its steps are the windows.
    windows = windows
      .queryArc(0, 1)
      .map((hap) => String(hap.value))
      .join(" ");
  }
  if (typeof windows === "string") {
    const items = windows.split(/[\s,]+/).filter((w) => w !== "");
    list = items.map((item) => {
      const m = /^(\d+(?:\.\d+)?|\.\d+)-(\d+(?:\.\d+)?|\.\d+)$/.exec(item);
      if (!m)
        throw new Error(
          `during() windows look like "0-4 6-8" (start-end in bars); got "${item}".`,
        );
      return [Number(m[1]), Number(m[2])];
    });
  } else list = windows.map(([b, e]) => [b, e]);
  if (list.length === 0) throw new Error("during() needs at least one window.");
  if (list.length > 32) throw new Error("during() takes at most 32 windows.");
  for (const [b, e] of list)
    if (!(Number.isFinite(b) && Number.isFinite(e) && b >= 0 && e > b))
      throw new Error(`during() windows need 0 <= start < end; got ${b}-${e}.`);
  list.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [b, e] of list) {
    const last = merged[merged.length - 1];
    if (last && b <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([b, e]);
  }
  return merged;
}

/** True when bar position `t` lies in one of the windows (end-exclusive). */
export function inDuring(windows: readonly DuringWindow[], t: number): boolean {
  return windows.some(([b, e]) => t >= b && t < e);
}

/**
 * Applies the windows stored by `.during()`: keeps events whose onset (in song bars, one
 * bar per cycle) lies inside the windows. With `loopBars`, positions wrap at the song
 * loop. Events without `during` are kept. The score compiler calls this after all other
 * transforms, so windows always count song bars, whatever `.fast()`/`.slow()` did.
 */
export function applyDuring<T>(pat: Pattern<T>, loopBars?: number): Pattern<T> {
  return pat.filterHaps((hap) => {
    const value = hap.value as unknown;
    if (!isControlMap(value) || value.during === undefined) return true;
    const begin = hap.wholeOrPart().begin.valueOf();
    const t =
      loopBars && loopBars > 0
        ? ((begin % loopBars) + loopBars) % loopBars
        : begin;
    return inDuring(value.during as DuringWindow[], t);
  });
}

function checkRange(
  name: string,
  value: unknown,
  min: number,
  max: number,
): void {
  if (typeof value === "number" && !(value >= min && value <= max))
    throw new RangeError(
      `${name} must be between ${min} and ${max}; got ${value}.`,
    );
}

/** Options of Walzer's `.reverb(send, options)`. */
export interface ReverbOptions {
  /** Decay length in seconds (→ `roomsize`). */
  size?: PatternLike<number>;
  /** Low-pass of the wet path in Hz (→ `roomlp`). */
  lowpass?: PatternLike<number>;
  /** `"convolution"` (the generated decaying-noise impulse) or `"algorithmic"`. */
  mode?: "convolution" | "algorithmic";
  /** Delay before the tail in seconds (→ `roompredelay`). */
  predelay?: PatternLike<number>;
  /** Seed of the generated impulse (→ `roomseed`). */
  seed?: PatternLike<number>;
  /** Fade-in of the generated tail in seconds (→ `roomfade`). */
  fade?: PatternLike<number>;
  /** Low-pass the tail reaches at −60 dB in Hz (→ `roomdim`). */
  dim?: PatternLike<number>;
}

const REVERB_OPTIONS: Record<string, string> = {
  size: "roomsize",
  lowpass: "roomlp",
  predelay: "roompredelay",
  seed: "roomseed",
  fade: "roomfade",
  dim: "roomdim",
};

/** The value of a pattern that holds one value per cycle (a tagged string literal). */
function constantOf(pat: Pattern<unknown>): unknown {
  const pure = pureValue(pat);
  if (pure) return pure.value;
  const haps = pat.queryArc(0, 1);
  return haps.length === 1 ? haps[0]!.value : pat;
}

function reverb(
  pat: Pattern<unknown>,
  send: PatternLike<unknown>,
  options: ReverbOptions = {},
): Pattern<ControlMap> {
  checkRange("reverb send", send, 0, 4);
  let out = applyControl("room", pat, [send]);
  for (const [key, option] of Object.entries(options)) {
    // A string option may arrive as mini-notation; a single value is read back.
    const value = option instanceof Pattern ? constantOf(option) : option;
    if (value === undefined) continue;
    if (key === "mode") {
      if (value !== "convolution" && value !== "algorithmic")
        throw new Error(
          `reverb mode is "convolution" or "algorithmic"; got ${JSON.stringify(value)}.`,
        );
      out = applyControl("roomtype", out, [
        value === "convolution" ? "generated" : "algorithmic",
      ]);
      continue;
    }
    const target = REVERB_OPTIONS[key];
    if (!target)
      throw new Error(
        `Unknown reverb option "${key}". Use size, lowpass, mode, predelay, seed, fade or dim.`,
      );
    if (key === "size") checkRange("reverb size", value, 0.1, 10);
    if (key === "lowpass") checkRange("reverb lowpass", value, 30, 20000);
    out = applyControl(target, out, [value]);
  }
  return out;
}

/** True when `.duck()` was called in Walzer's form: (amount, release) or a level 0 < x < 1. */
function isWalzerDuck(args: unknown[]): boolean {
  if (args.length === 0 || args.length >= 2) return true;
  const [x] = args;
  return typeof x === "number" && x > 0 && x < 1;
}

// ---------------------------------------------------------------------------------------
// Pattern methods (declaration merging plus prototype assignment)

type ControlMethods = {
  [
    K in Exclude<ControlName, "density" | "duck" | "delay" | "gate">
  ]: ControlMethod;
};

declare module "./pattern.ts" {
  interface Pattern<T> extends ControlMethods {
    /** Sets attack, decay, sustain and release from `"a:d:s:r"`. */
    adsr(value: PatternLike<unknown>): Pattern<ControlMap>;
    ad(value: PatternLike<unknown>): Pattern<ControlMap>;
    ar(value: PatternLike<unknown>): Pattern<ControlMap>;
    ds(value: PatternLike<unknown>): Pattern<ControlMap>;
    soft(value: PatternLike<unknown>): Pattern<ControlMap>;
    hard(value: PatternLike<unknown>): Pattern<ControlMap>;
    cubic(value: PatternLike<unknown>): Pattern<ControlMap>;
    diode(value: PatternLike<unknown>): Pattern<ControlMap>;
    asym(value: PatternLike<unknown>): Pattern<ControlMap>;
    fold(value: PatternLike<unknown>): Pattern<ControlMap>;
    sinefold(value: PatternLike<unknown>): Pattern<ControlMap>;
    chebyshev(value: PatternLike<unknown>): Pattern<ControlMap>;
    /**
     * Reference: the orbit(s) this event ducks (alias of `duckorbit`). Walzer:
     * `.duck(amount = 0.4, release = 0.18)` makes this track dip when the kick plays.
     */
    duck(
      amountOrOrbit?: PatternLike<unknown>,
      release?: number,
    ): Pattern<ControlMap>;
    /** Delay send (as in the reference), or Walzer's `.delay(mix, time, feedback = 0.3)`. */
    delay(
      mix: PatternLike<unknown>,
      time?: PatternLike<unknown>,
      feedback?: PatternLike<unknown>,
    ): Pattern<ControlMap>;
    /** Walzer: note length as a multiple of its slot; the same as `.clip()`. */
    gate(factor: PatternLike<unknown>): Pattern<ControlMap>;
    /** Walzer: reverb send with options (size, lowpass, mode, …). */
    reverb(
      send: PatternLike<unknown>,
      options?: ReverbOptions,
    ): Pattern<ControlMap>;
    /** Walzer: plays this track only in bar windows such as `"0-4 6-8"`. */
    during(
      windows:
        string | readonly (readonly [number, number])[] | Pattern<unknown>,
    ): Pattern<ControlMap>;
  }
}

const proto = Pattern.prototype as unknown as Record<string, unknown>;

for (const name of BY_NAME.keys()) {
  if (name === "duck" || name === "delay" || name === "gate") continue;
  // `density` is fast() as a free function, but the reference's method is the crackle control.
  proto[name] = function (this: Pattern<unknown>, ...args: unknown[]) {
    return applyControl(name, this, args);
  };
}

for (const [name, keys] of Object.entries(COMPOSITES)) {
  const f = makeComposite(keys);
  proto[name] = function (this: Pattern<unknown>, value: PatternLike<unknown>) {
    return f(value, this);
  };
}

for (const [name, f] of Object.entries(distortions)) {
  proto[name] = function (this: Pattern<unknown>, value: PatternLike<unknown>) {
    return f(value, this);
  };
}

proto.duck = function (this: Pattern<unknown>, ...args: unknown[]) {
  if (!isWalzerDuck(args)) return applyControl("duckorbit", this, args);
  const [amount = 0.4, release = 0.18] = args;
  checkRange("duck amount", amount, 0, 0.9);
  checkRange("duck release", release, 0.02, 1.5);
  return setControls(
    this,
    reify({ duckdepth: amount, duckattack: release, duckedby: "kick" }),
  );
};

proto.delay = function (this: Pattern<unknown>, ...args: unknown[]) {
  if (args.length <= 1) return applyControl("delay", this, args);
  const [mix, time, feedback = 0.3] = args;
  let out = applyControl("delay", this, [mix]);
  out = applyControl("delaytime", out, [time]);
  return applyControl("delayfeedback", out, [feedback]);
};

proto.gate = function (this: Pattern<unknown>, factor: PatternLike<unknown>) {
  checkRange("gate", factor, 0.01, 4);
  return applyControl("clip", this, [factor]);
};

proto.reverb = function (
  this: Pattern<unknown>,
  send: PatternLike<unknown>,
  options?: ReverbOptions,
) {
  return reverb(this, send, options);
};

proto.intensity = function (
  this: Pattern<unknown>,
  level: PatternLike<unknown>,
) {
  checkRange("intensity", level, 0, 1);
  return applyControl("intensity", this, [level]);
};

proto.during = function (
  this: Pattern<unknown>,
  windows: string | readonly (readonly [number, number])[] | Pattern<unknown>,
) {
  const parsed = parseDuring(windows);
  return this.fmap((v) => mergeControls(v, { during: parsed }));
};

// ---------------------------------------------------------------------------------------
// Free-function forms of the Walzer additions that differ from the table

/** `gate(x)` is Walzer's name for `clip(x)`. */
export function gate(
  factor: PatternLike<unknown>,
  pat?: PatternLike<unknown>,
): Pattern<ControlMap> {
  return pat === undefined ? control("clip", factor) : reify(pat).gate(factor);
}

// ---------------------------------------------------------------------------------------
// Event length

/**
 * The sounding length of an event in cycles: `duration` replaces the event length,
 * `clip` (alias `legato`) multiplies it.
 */
export function eventLength(hap: Hap<unknown>): number {
  const value = hap.value;
  const base = hap.wholeOrPart().duration.valueOf();
  if (!isControlMap(value)) return base;
  const duration = typeof value.duration === "number" ? value.duration : base;
  const clip = typeof value.clip === "number" ? value.clip : 1;
  return duration * clip;
}
