// Harmony: scales, transposition, chord symbols, voicings and arpeggios.
//
// Harmony functions (see docs/API.md). Walzer's chord-symbol additions (slash
// chords, long quality names such as `maj7`, `dim`, `sus2`, and the `C3:m7` form) work
// alongside shorthand jazz symbols.
//
// Notes keep their names, as in the reference: `scale` and `transpose` spell their output
// (`Eb3`, `F#4`), voicings are written with flats (`Bb3`), and `n` with a voicing gives
// MIDI numbers. Voicings themselves are Walzer's own: built by rule from each chord's tones
// (voicings.ts); the placement against the anchor follows the reference's modes.

import {
  Hap,
  Pattern,
  TimeSpan,
  reify,
  type Context,
  type PatternLike,
} from "./pattern.ts";
import {
  midiToNoteName,
  noteToMidi,
  parseInterval,
  parsePitch,
  pitchName,
  transposeNote,
  transposePitch,
  type Interval,
  type Pitch,
} from "./notes.ts";
import { SCALE_DATA } from "./scales.ts";
import {
  parseQuality,
  rootPosition,
  styleVoicings,
  voicingDictionaries,
} from "./voicings.ts";
import { isControlMap, type ControlMap } from "./controls.ts";

const mod = (a: number, n: number) => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------
// Combining a pattern with a patterned argument

/**
 * For each event of `pat`, the argument's value at that event (structure from `pat`;
 * events are split where the argument changes, continuous arguments are sampled at the
 * onset). `f` returns the new value and context, or undefined to drop the event.
 */
function withArg<T, A, R>(
  pat: Pattern<T>,
  arg: PatternLike<A>,
  f: (
    value: T,
    a: A,
    context: Context,
  ) => { value: R; context?: Context } | undefined,
): Pattern<R> {
  const argPat = reify<A>(arg);
  return new Pattern<R>((state) => {
    const out: Hap<R>[] = [];
    for (const hap of pat.query(state)) {
      for (const a of argPat.query(state.setSpan(hap.wholeOrPart()))) {
        const part = hap.part.intersection(a.part);
        if (!part) continue;
        const context = hap.combineContext(a);
        const r = f(hap.value, a.value, context);
        if (r)
          out.push(new Hap(hap.whole, part, r.value, r.context ?? context));
      }
    }
    return out;
  }, pat.steps);
}

// ---------------------------------------------------------------------------------------
// Scales

export interface Scale {
  /** The scale name as written, with its root (`C:major`). */
  name: string;
  root: Pitch;
  intervals: Interval[];
}

const SCALES = new Map<string, Interval[]>();
for (const [name, aliases, intervals] of SCALE_DATA) {
  const parsed = intervals.split(" ").map((i) => parseInterval(i)!);
  for (const n of [name, ...aliases]) SCALES.set(n, parsed);
}

/** Every scale name and alias `scale()` accepts. */
export const scaleNames: readonly string[] = [...SCALES.keys()];

/**
 * Parses a scale name such as `C:major`, `F#4:minor:pentatonic`, `major` (root C3) or
 * `D minor`. Undefined for unknown scales or roots.
 */
export function getScale(name: unknown): Scale | undefined {
  const text = Array.isArray(name) ? name.join(":") : name;
  if (typeof text !== "string") return undefined;
  const words = text.trim().split(/[:\s]+/);
  const first = parsePitch(words[0] ?? "");
  const root = first ? first : parsePitch("C")!;
  const rest = (first ? words.slice(1) : words).join(" ").toLowerCase();
  const intervals = SCALES.get(rest);
  if (!intervals) return undefined;
  return { name: text, root: { ...root, hasOctave: true }, intervals };
}

/** The pitch of scale degree `degree` (rounded; wraps into octaves). */
export function scaleDegree(scale: Scale, degree: number): Pitch {
  const d = Math.round(degree);
  const n = scale.intervals.length;
  const octave = Math.floor(d / n);
  const pitch = transposePitch(scale.root, scale.intervals[mod(d, n)]!);
  return {
    step: pitch.step + 7 * octave,
    midi: pitch.midi + 12 * octave,
    hasOctave: true,
  };
}

function degreeOf(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    !Number.isNaN(Number(value))
  )
    return Number(value);
  return undefined;
}

/**
 * Turns scale degrees into note names: bare numbers become names, value maps have their
 * `n` replaced by `note`. Value maps without `n` are dropped, as in the reference; plain note
 * names are kept, so `scaleTranspose` can move them. The scale is remembered in the
 * event's context for `scaleTranspose`.
 */
export function scale<T>(
  name: PatternLike<string>,
  pat: PatternLike<T>,
): Pattern<unknown> {
  return withArg<T, string, unknown>(
    reify<T>(pat),
    name,
    (value, scaleName, context) => {
      const sc = getScale(scaleName);
      if (!sc) return undefined;
      const ctx = { ...context, scale: sc.name };
      if (isControlMap(value)) {
        const degree = degreeOf(value.n);
        if (degree === undefined) return undefined;
        const { n: _n, ...rest } = value;
        return {
          value: { ...rest, note: pitchName(scaleDegree(sc, degree)) },
          context: ctx,
        };
      }
      const degree = degreeOf(value);
      if (degree === undefined) return { value, context: ctx };
      return { value: pitchName(scaleDegree(sc, degree)), context: ctx };
    },
  );
}

/** Moves one note by scale steps; notes outside the scale keep their distance above. */
function stepNote(note: unknown, sc: Scale, steps: number): unknown {
  const n = sc.intervals.length;
  const midi = typeof note === "number" ? note : parsePitch(String(note))?.midi;
  if (midi === undefined || !Number.isFinite(midi)) return undefined;
  // The degree at or below the note.
  let degree = Math.floor((midi - sc.root.midi) / 12) * n;
  while (scaleDegree(sc, degree).midi > midi) degree--;
  while (scaleDegree(sc, degree + 1).midi <= midi) degree++;
  const offset = midi - scaleDegree(sc, degree).midi;
  const target = scaleDegree(sc, degree + Math.round(steps));
  if (typeof note === "number") return target.midi + offset;
  if (offset === 0) return pitchName(target);
  return midiToNoteName(target.midi + offset, true);
}

/** Moves notes along the scale set by an earlier `.scale()` (silent without one). */
export function scaleTranspose<T>(
  steps: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<unknown> {
  return withArg<T, number, unknown>(
    reify<T>(pat),
    steps,
    (value, amount, context) => {
      const sc = getScale(context.scale);
      const k = degreeOf(amount);
      if (!sc || k === undefined) return undefined;
      if (isControlMap(value)) {
        if (value.note === undefined) return undefined;
        const note = stepNote(value.note, sc, k);
        return note === undefined ? undefined : { value: { ...value, note } };
      }
      const note = stepNote(value, sc, k);
      return note === undefined ? undefined : { value: note };
    },
  );
}

/**
 * Transposes notes by semitones (a number) or an interval name (`"3m"`, `"-2M"`, `"8P"`).
 * Names stay names, spelled by the interval (`c4` + 1 → `Db4`); numbers stay numbers.
 * On value maps it moves `note`; maps without `note` are unchanged.
 */
export function transpose<T>(
  amount: PatternLike<number | string>,
  pat: PatternLike<T>,
): Pattern<unknown> {
  return withArg<T, number | string, unknown>(
    reify<T>(pat),
    amount,
    (value, a) => {
      if (isControlMap(value)) {
        if (value.note === undefined) return { value };
        const note = transposeNote(value.note, a);
        return note === undefined ? undefined : { value: { ...value, note } };
      }
      const note = transposeNote(value, a);
      return note === undefined ? undefined : { value: note };
    },
  );
}

// ---------------------------------------------------------------------------------------
// Chord symbols

/** Walzer chord qualities as semitones above the root (docs/API.md, "Chord symbols"). */
export const WALZER_QUALITIES: Readonly<Record<string, readonly number[]>> = {
  "": [0, 4, 7],
  M: [0, 4, 7],
  maj: [0, 4, 7],
  major: [0, 4, 7],
  m: [0, 3, 7],
  min: [0, 3, 7],
  minor: [0, 3, 7],
  "-": [0, 3, 7],
  "5": [0, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "69": [0, 4, 7, 9, 14],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  M7: [0, 4, 7, 11],
  "^7": [0, 4, 7, 11],
  "^": [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  "-7": [0, 3, 7, 10],
  mM7: [0, 3, 7, 11],
  dim: [0, 3, 6],
  o: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  o7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  h7: [0, 3, 6, 10],
  h: [0, 3, 6, 10],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  sus: [0, 5, 7],
  "7sus4": [0, 5, 7, 10],
  "7sus": [0, 5, 7, 10],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  "9": [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  M9: [0, 4, 7, 11, 14],
  "^9": [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  "-9": [0, 3, 7, 10, 14],
  "11": [0, 7, 10, 14, 17],
  m11: [0, 3, 7, 10, 14, 17],
  "13": [0, 4, 7, 10, 14, 21],
  "7b9": [0, 4, 7, 10, 13],
  "7#9": [0, 4, 7, 10, 15],
  "7#11": [0, 4, 7, 10, 18],
  "7b13": [0, 4, 7, 10, 20],
};

export interface ChordSymbol {
  /** The root as written (`F#`, `Bb`), upper-case letter. */
  root: string;
  /** Pitch class of the root. */
  rootPc: number;
  /** The quality symbol after the root (`m7`, `^7`, `` for major). */
  quality: string;
  /** Root octave, when written in Walzer's `C3:m7` form. */
  octave?: number;
  /** The bass note after a slash (`D/F#` → `F#`), if any. */
  bass?: { name: string; pc: number };
}

const ROOT = /^([A-Ga-g])([#b]*)/;

/** Parses a chord symbol: `C`, `Am7`, `F#^7`, `Bb-7b5`, `D/F#`, or Walzer's `C3:m7`. */
export function parseChordSymbol(value: unknown): ChordSymbol | undefined {
  const text = Array.isArray(value) ? value.join(":") : value;
  if (typeof text !== "string" || text === "") return undefined;
  const colon = text.indexOf(":");
  if (colon >= 0) {
    const pitch = parsePitch(text.slice(0, colon));
    const m = ROOT.exec(text);
    if (!pitch || !m) return undefined;
    return {
      root: m[1]!.toUpperCase() + m[2]!,
      rootPc: mod(pitch.midi, 12),
      quality: text.slice(colon + 1),
      octave: Math.floor(pitch.midi / 12) - 1,
    };
  }
  const [main, bassText] = text.split("/");
  const m = ROOT.exec(main!);
  if (!m) return undefined;
  const root = m[1]!.toUpperCase() + m[2]!;
  const chord: ChordSymbol = {
    root,
    rootPc: mod(parsePitch(root)!.midi, 12),
    quality: main!.slice(m[0].length),
  };
  if (bassText !== undefined) {
    const b = ROOT.exec(bassText);
    if (!b || b[0].length !== bassText.length) return undefined;
    const name = b[1]!.toUpperCase() + b[2]!;
    chord.bass = { name, pc: mod(parsePitch(name)!.midi, 12) };
  }
  return chord;
}

export { voicingDictionaries };

/**
 * The voicings for a chord quality in a voicing style (`ireal` by default), each as
 * semitones above the root, lowest note first; undefined for an unknown style or quality.
 * Styles are rules, not tables (voicings.ts): a style that does not fit the chord (the
 * guide tones of a triad) gives the chord in root position as its only voicing.
 */
export function chordVoicings(
  quality: string,
  dict = "ireal",
): number[][] | undefined {
  return styleVoicings(quality, dict);
}

export type VoicingMode = "below" | "above" | "duck" | "root";

export interface VoicingOptions {
  dictionary?: string;
  /** MIDI note the voicing is placed against (default 72, `c5`). */
  anchor?: number;
  mode?: VoicingMode;
  /** Steps through the style's voicings from the chosen one, an octave per round. */
  offset?: number;
}

/** Shift (a multiple of 12) placing `note` as high as possible at or below `limit`. */
const below = (note: number, limit: number) =>
  Math.floor((limit - note) / 12) * 12;
/** Shift (a multiple of 12) placing `note` as low as possible strictly above `limit`. */
const over = (note: number, limit: number) =>
  (Math.floor((limit - note) / 12) + 1) * 12;

/**
 * Voices a chord: the notes (MIDI, ascending) of one voicing from `voicings` for a root
 * pitch class:
 *
 * - `below` (default): each voicing is placed with its top note as high as possible at or
 *   below the anchor; the highest top wins, the earlier voicing on a tie.
 * - `above`: the same with the bottom note at or below the anchor (highest bottom wins).
 * - `root`: the first voicing (root at the bottom, where the style has one), its bottom
 *   note at or below the anchor.
 * - `duck`: like `below`, then notes equal to the anchor are left out.
 * - `offset k`: the k-th voicing after the chosen one, in the style's order, placed with
 *   its top (`below`, `duck`) or bottom (`above`, `root`) note as low as possible above
 *   the anchor; every full round through the voicings adds an octave (so `offset -1`
 *   is the previous voicing, an octave below that placement).
 */
export function voiceChord(
  voicings: readonly (readonly number[])[],
  rootPc: number,
  options: VoicingOptions = {},
): number[] {
  const anchor = options.anchor ?? 72;
  const mode = options.mode ?? "below";
  const byTop = mode === "below" || mode === "duck";
  const place = (v: readonly number[], shift: number) =>
    v.map((x) => rootPc + x + shift);
  const top = (v: readonly number[]) => rootPc + v[v.length - 1]!;
  const bottom = (v: readonly number[]) => rootPc + v[0]!;

  let chosen = 0;
  let notes: number[] | undefined;
  voicings.forEach((v, i) => {
    if (mode === "root" && i > 0) return;
    const placed = byTop
      ? place(v, below(top(v), anchor))
      : place(v, below(bottom(v), anchor));
    const key = byTop ? placed[placed.length - 1]! : placed[0]!;
    const best = notes && (byTop ? notes[notes.length - 1]! : notes[0]!);
    if (best === undefined || key > best) {
      notes = placed;
      chosen = i;
    }
  });
  if (!notes) return [];
  const count = voicings.length;
  const offset = Math.round(options.offset ?? 0);
  const rounds = Math.floor(offset / count);
  const step = mod(offset, count);
  if (step !== 0) {
    const v = voicings[(chosen + step) % count]!;
    notes = place(v, byTop ? over(top(v), anchor) : over(bottom(v), anchor));
  }
  let result = notes.map((x) => x + 12 * rounds);
  if (mode === "duck") result = result.filter((x) => x !== anchor);
  return result;
}

/** Pitch classes of a chord's tones. */
function chordClasses(quality: string, rootPc: number) {
  const spelling = parseQuality(quality);
  const tones = spelling ? rootPosition(spelling) : [];
  return [...new Set(tones.map((x) => mod(rootPc + x, 12)))];
}

/**
 * The notes of a chord symbol as voiced by `.voicing()`. Slash chords (Walzer): `below`,
 * `above` and `duck` voice the chord without its bass, leaving the bass to a bass part;
 * `root` puts the bass at or below the anchor and stacks the other chord tones above it.
 */
export function voiceChordSymbol(
  symbol: unknown,
  options: VoicingOptions = {},
): number[] | undefined {
  const chord = parseChordSymbol(symbol);
  if (!chord) return undefined;
  const voicings = chordVoicings(chord.quality, options.dictionary ?? "ireal");
  if (!voicings) return undefined;
  if (chord.bass && options.mode === "root") {
    const anchor = options.anchor ?? 72;
    const low = anchor - mod(anchor - chord.bass.pc, 12);
    const rest = chordClasses(chord.quality, chord.rootPc)
      .filter((pc) => pc !== chord.bass!.pc)
      .map((pc) => low + 1 + mod(pc - low - 1, 12))
      .sort((a, b) => a - b);
    return [low, ...rest];
  }
  return voiceChord(voicings, chord.rootPc, options);
}

const VOICING_KEYS = new Set([
  "chord",
  "dictionary",
  "anchor",
  "mode",
  "offset",
  "n",
  "octaves",
]);

const MODES = new Set(["below", "above", "duck", "root"]);

/**
 * Turns `chord` controls (with `dictionary`, `anchor`, `mode`, `offset`) into notes: one
 * event per voiced note, with the other controls kept. With `n`, picks single voices by
 * index instead (MIDI numbers; indices past the top continue an octave up, negative ones
 * go down). Unknown chords are silent.
 */
export function voicing<T>(pat: PatternLike<T>): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return new Pattern<ControlMap>((state) => {
    const out: Hap<ControlMap>[] = [];
    for (const hap of p.query(state)) {
      const v = hap.value;
      if (!isControlMap(v) || v.chord === undefined) continue;
      const mode =
        typeof v.mode === "string" && MODES.has(v.mode) ? v.mode : "below";
      let anchor = 72;
      if (v.anchor !== undefined) {
        try {
          anchor = noteToMidi(v.anchor);
        } catch {
          continue;
        }
      }
      const notes = voiceChordSymbol(v.chord, {
        dictionary: typeof v.dictionary === "string" ? v.dictionary : "ireal",
        anchor,
        mode: mode as VoicingMode,
        offset: typeof v.offset === "number" ? v.offset : 0,
      });
      if (!notes || notes.length === 0) continue;
      const rest: ControlMap = {};
      for (const [k, x] of Object.entries(v))
        if (!VOICING_KEYS.has(k)) rest[k] = x;
      if (v.n !== undefined) {
        const indices = Array.isArray(v.n) ? v.n : [v.n];
        for (const index of indices) {
          const i = Math.round(Number(index));
          if (!Number.isFinite(i)) continue;
          const note =
            notes[mod(i, notes.length)]! + 12 * Math.floor(i / notes.length);
          out.push(
            new Hap(hap.whole, hap.part, { note, ...rest }, hap.context),
          );
        }
        continue;
      }
      for (const note of notes)
        out.push(
          new Hap(
            hap.whole,
            hap.part,
            { note: midiToNoteName(note), ...rest },
            hap.context,
          ),
        );
    }
    return out;
  }, p.steps);
}

/**
 * Each chord's root note (Walzer: the bass of a slash chord) in the given octave, as a
 * note name; other controls are dropped, as in the reference.
 */
export function rootNotes<T>(
  octave: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  return withArg(reify<T>(pat), octave, (value, oct) => {
    const symbol = isControlMap(value) ? value.chord : value;
    const chord = parseChordSymbol(symbol);
    const o = degreeOf(oct);
    if (!chord || o === undefined || !Number.isInteger(o)) return undefined;
    return { value: { note: `${chord.bass?.name ?? chord.root}${o}` } };
  });
}

/** Root-position chord notes (MIDI) for a symbol, root in octave 3 unless written (`C2:m7`). */
export function chordNotes(symbol: string): number[] {
  const chord = parseChordSymbol(symbol);
  if (!chord) throw new Error(`Unknown chord "${symbol}".`);
  const spelling = parseQuality(chord.quality);
  const tones =
    WALZER_QUALITIES[chord.quality] ?? (spelling && rootPosition(spelling));
  if (!tones) throw new Error(`Unknown chord "${symbol}".`);
  const root = 12 * ((chord.octave ?? 3) + 1) + chord.rootPc;
  const notes = tones.map((i) => root + i);
  if (!chord.bass) return notes;
  const bass = root - 1 - mod(root - 1 - chord.bass.pc, 12);
  return [bass, ...notes];
}

// ---------------------------------------------------------------------------------------
// Arpeggios

/** Groups haps that share a whole (the notes of one chord), in query order. */
function chordsOf<T>(haps: Hap<T>[]): Hap<T>[][] {
  const groups = new Map<string, Hap<T>[]>();
  for (const hap of haps) {
    if (!hap.whole) continue;
    const key = `${hap.whole.begin} ${hap.whole.end} ${hap.part.begin} ${hap.part.end}`;
    const group = groups.get(key);
    if (group) group.push(hap);
    else groups.set(key, [hap]);
  }
  return [...groups.values()];
}

/**
 * Applies `f` to the stacked notes of each chord (haps sharing a whole) and plays the
 * hap (or value) it returns. The result has one event per cycle and chord.
 */
export function arpWith<T, U = T>(
  f: (haps: Hap<T>[]) => Hap<U> | U | undefined,
  pat: PatternLike<T>,
): Pattern<U> {
  const p = reify<T>(pat);
  return new Pattern<U>((state) => {
    const out: Hap<U>[] = [];
    for (const span of state.span.spanCycles()) {
      const cycle = span.begin.sam();
      const whole = new TimeSpan(cycle, cycle.add(1));
      for (const group of chordsOf(p.query(state.setSpan(span)))) {
        const picked = f(group);
        if (picked === undefined) continue;
        const hap =
          picked instanceof Hap
            ? (picked as Hap<U>)
            : new Hap(
                group[0]!.whole,
                group[0]!.part,
                picked as U,
                group[0]!.context,
              );
        out.push(new Hap(whole, hap.part, hap.value, hap.context));
      }
    }
    return out;
  });
}

/**
 * Plays the stacked notes of each chord by index (wrapping around the chord), with the
 * structure of the index pattern: `note("[c,e,g]").arp("0 1 2 1")`.
 */
export function arp<T>(
  indices: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  const index = reify<number>(indices);
  return new Pattern<T>((state) => {
    const out: Hap<T>[] = [];
    for (const outer of index.query(state)) {
      const i = outer.value;
      const inner = arpWith<T>(
        (haps) => haps[mod(Math.round(Number(i)), haps.length)],
        p,
      );
      for (const hap of inner.query(state.setSpan(outer.part))) {
        const part = outer.part.intersection(hap.part);
        if (!part) continue;
        out.push(
          new Hap(outer.whole, part, hap.value, hap.combineContext(outer)),
        );
      }
    }
    return out;
  });
}

// ---------------------------------------------------------------------------------------
// Pattern methods

declare module "./pattern.ts" {
  interface Pattern<T> {
    /** Scale degrees (bare numbers or `n`) to note names in a scale such as `"C:minor"`. */
    scale(name: PatternLike<string>): Pattern<any>;
    /** Moves notes by steps of the scale set with `.scale()`. */
    scaleTranspose(steps: PatternLike<number>): Pattern<any>;
    scaleTrans(steps: PatternLike<number>): Pattern<any>;
    strans(steps: PatternLike<number>): Pattern<any>;
    /** Transposes notes by semitones or an interval name (`"3m"`). */
    transpose(amount: PatternLike<number | string>): Pattern<any>;
    trans(amount: PatternLike<number | string>): Pattern<any>;
    /** Turns `chord` controls into voiced notes. */
    voicing(): Pattern<ControlMap>;
    /** Each chord's root (or slash bass) in an octave. */
    rootNotes(octave?: PatternLike<number>): Pattern<ControlMap>;
    /** Plays stacked notes by index. */
    arp(indices: PatternLike<number>): Pattern<T>;
    arpWith<U = T>(f: (haps: Hap<T>[]) => Hap<U> | U | undefined): Pattern<U>;
  }
}

const proto = Pattern.prototype as unknown as Record<string, unknown>;
proto.scale = function (this: Pattern, name: PatternLike<string>) {
  return scale(name, this);
};
proto.scaleTranspose =
  proto.scaleTrans =
  proto.strans =
    function (this: Pattern, steps: PatternLike<number>) {
      return scaleTranspose(steps, this);
    };
proto.transpose = proto.trans = function (
  this: Pattern,
  amount: PatternLike<number | string>,
) {
  return transpose(amount, this);
};
proto.voicing = function (this: Pattern) {
  return voicing(this);
};
proto.rootNotes = function (this: Pattern, octave: PatternLike<number> = 2) {
  return rootNotes(octave, this);
};
proto.arp = function (this: Pattern, indices: PatternLike<number>) {
  return arp(indices, this);
};
proto.arpWith = function (this: Pattern, f: (haps: Hap[]) => unknown) {
  return arpWith(f, this);
};
/** Free-function aliases with the reference's names. */
export const scaleTrans = scaleTranspose;
export const strans = scaleTranspose;
export const trans = transpose;
