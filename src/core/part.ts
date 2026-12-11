// A part: what one track plays. `note("c3 e3 g3")`, `sound("kick ~ snare ~")`, `degree("0 2 4")`
// and `chord("<Dm7 G7>")` make one from a notation string; methods return a changed copy.
//
// A part is plain data: where its notes come from, a list of changes to their rhythm, and
// its settings. `expand()` turns it into the notes of a song, bar by bar:
//
// 1. The notation is laid out over the song's bars (src/core/notation.ts).
// 2. `.struct()`, `.arp()`, `.mask()`, `.ply()` and `.rev()` change the steps, in the order
//    they were written.
// 3. Every other setting is read at the moment each note starts: a number as it is, a
//    notation string for what it holds then (one round per bar), a signal for its value.
// 4. `.late()`, `.swing()` and `.during()` place the note; `.prob()` may leave it out.
//
// Settings always count song bars, whatever `.fast()` or `.slow()` do to the notes.

import { Notation } from "./builders.ts";
import { SOUND_METHODS, type SoundMethod } from "./controls.ts";
import {
  heldAt,
  isRest,
  NotationError,
  parseNotation,
  stepsBetween,
  type NotationNode,
} from "./notation.ts";
import { randAt, streamSeed } from "./seeded.ts";
import { Signal } from "./signal.ts";
import { rangeIn, sourceOf, type Source } from "./sites.ts";
import {
  invertVoicing,
  midi,
  parseChord,
  parseScale,
  scaleNote,
  voiceChord,
  VOICING_NAMES,
  type Chord,
  type VoicingMode,
  type VoicingName,
} from "./theory.ts";

/** What a setting takes: a number, a notation string, a signal, or a list of numbers. */
export type Value =
  number | string | boolean | Notation | Signal | readonly number[];

type Fixed = number | string | number[];
type Setting =
  | { kind: "fixed"; value: Fixed }
  | { kind: "notation"; source: Source; tree: NotationNode }
  | { kind: "signal"; signal: Signal };

type Mode = "note" | "sound" | "degree" | "chord";
type Op =
  | { op: "struct" | "arp" | "mask"; source: Source; tree: NotationNode }
  | { op: "ply"; times: number }
  | { op: "rev" };

/** A bar window [start, end) of `.during()`. */
export type BarWindow = readonly [number, number];

interface Leaf {
  mode: Mode;
  source: Source;
  tree: NotationNode;
  /** Rounds of the notation per bar. */
  speed: number;
  ops: readonly Op[];
  scale: string;
  voicing: { anchor: Setting; mode: VoicingMode; name: VoicingName } | null;
  /** Notes each chord is moved up along itself. */
  inversion: Setting | null;
  rootOctave: number | null;
  /** Added to the written values (degrees for `degree()`, semitones otherwise). */
  adds: readonly Setting[];
  /** Semitones added to the finished pitch. */
  transposes: readonly Setting[];
  /** Factors of the velocity. */
  accents: readonly Setting[];
  /** Bars the notes are moved by. */
  shift: number;
  swing: readonly [number, number] | null;
  /** Seconds added to the onset. */
  nudges: readonly Setting[];
  chance: number;
  windows: readonly BarWindow[] | null;
  /** Score parameters by name. */
  controls: Readonly<Record<string, Setting>>;
}

type Tree =
  | { leaf: Leaf }
  | { layers: readonly Tree[] }
  /** `other` instead of `base` in every `every`th bar. */
  | { every: number; base: Tree; other: Tree };

/** One note of a part, in song bars. `values` holds its score parameters. */
export interface PartNote {
  start: number;
  length: number;
  values: Record<string, unknown>;
  /** Ranges of the song's code that made it, for the editor. */
  sites: [number, number][];
}

export interface ExpandContext {
  bars: number;
  seed: number;
  /** A looping song wraps notes moved past its ends; a song that plays once drops them. */
  loop: boolean;
}

const SINGLE = /^[^\s\[\]<>,|*/@!?%()]+$/;
const NUMERIC = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?$/i;
const TIME = 1e-7;
const MAX_NOTES = 100_000;

const numeric = (text: string): number | string =>
  NUMERIC.test(text) ? Number(text) : text;

function parsed(value: string | Notation, what: string) {
  if (typeof value !== "string" && !(value instanceof Notation))
    throw new Error(
      `${what} takes a notation string ("a b c") or a builder such as seq(…).`,
    );
  const source = typeof value === "string" ? sourceOf(value) : value;
  try {
    return { source, tree: parseNotation(source.text) };
  } catch (error) {
    if (error instanceof NotationError) {
      const range = rangeIn(
        source,
        Math.min(error.at, source.text.length - 1),
        1,
      );
      if (range) error.offset = range[0];
    }
    throw error;
  }
}

function setting(value: unknown, what: string): Setting {
  if (value instanceof Signal) return { kind: "signal", signal: value };
  if (value instanceof Notation)
    return { kind: "notation", ...parsed(value, what) };
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(`${what} needs a finite number.`);
    return { kind: "fixed", value };
  }
  if (typeof value === "boolean")
    return { kind: "fixed", value: value ? 1 : 0 };
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) throw new Error(`${what} cannot be empty.`);
    // One plain word or number is a fixed value; anything more is notation.
    if (
      SINGLE.test(text) &&
      !isRest(text) &&
      text !== "_" &&
      !text.includes("..")
    )
      return { kind: "fixed", value: numeric(text) };
    return { kind: "notation", ...parsed(value, what) };
  }
  if (
    Array.isArray(value) &&
    value.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    return { kind: "fixed", value: [...value] };
  throw new Error(
    `${what} takes a number, a notation string, a signal or a list of numbers.`,
  );
}

/** A setting's value at `time` (bars); undefined where its notation rests. */
function read(s: Setting, time: number, seed: number): Fixed | undefined {
  if (s.kind === "fixed") return s.value;
  if (s.kind === "signal") {
    const value = s.signal.at(time, seed);
    return Number.isFinite(value) ? value : undefined;
  }
  const held = heldAt(s.tree, time, seed)[0];
  return held ? numeric(held.value) : undefined;
}

function readNumber(
  s: Setting,
  time: number,
  seed: number,
  what: string,
  asNote = false,
): number | undefined {
  const value = read(s, time, seed);
  if (value === undefined) return undefined;
  if (typeof value === "number") return value;
  if (asNote && typeof value === "string") return midi(value);
  throw new Error(`${what} needs numbers, not "${value}".`);
}

function bounded(value: number, min: number, max: number, what: string) {
  if (typeof value !== "number" || !(value >= min && value <= max))
    throw new RangeError(`${what} must be between ${min} and ${max}.`);
  return value;
}

/**
 * Parses `.during()` windows: `"0-4 6-8"` (spaces or commas between windows, fractions of
 * a bar allowed) or a list of [start, end] pairs. Windows that overlap or touch are
 * merged. At most 32.
 */
export function barWindows(
  windows: string | readonly (readonly [number, number])[],
): BarWindow[] {
  let list: [number, number][];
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
  } else if (Array.isArray(windows))
    list = windows.map(([b, e]) => [Number(b), Number(e)]);
  else throw new Error('during() takes windows such as "0-4 6-8".');
  if (!list.length) throw new Error("during() needs at least one window.");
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

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface Part extends Record<
  SoundMethod,
  (...values: Value[]) => Part
> {}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Part {
  /** @internal */
  constructor(readonly tree: Tree) {}

  /** @internal A copy with every leaf changed. */
  each(change: (leaf: Leaf) => Leaf): Part {
    const walk = (tree: Tree): Tree =>
      "leaf" in tree
        ? { leaf: change(tree.leaf) }
        : "layers" in tree
          ? { layers: tree.layers.map(walk) }
          : {
              every: tree.every,
              base: walk(tree.base),
              other: walk(tree.other),
            };
    return new Part(walk(this.tree));
  }
  private op(op: Op): Part {
    return this.each((leaf) => ({ ...leaf, ops: [...leaf.ops, op] }));
  }

  // --- time ---------------------------------------------------------------------------

  /** Plays the notation `times` as fast: `.fast(2)` fits two rounds into a bar. */
  fast(times: number): Part {
    bounded(times, 1 / 256, 256, "fast()");
    return this.each((leaf) => ({ ...leaf, speed: leaf.speed * times }));
  }
  /** Stretches the notation: `.slow(2)` takes two bars for one round. */
  slow(times: number): Part {
    bounded(times, 1 / 256, 256, "slow()");
    return this.each((leaf) => ({ ...leaf, speed: leaf.speed / times }));
  }
  /** Moves every note `bars` later. */
  late(bars: number): Part {
    bounded(bars, -1024, 1024, "late()");
    return this.each((leaf) => ({ ...leaf, shift: leaf.shift + bars }));
  }
  /** Moves every note `bars` earlier. */
  early(bars: number): Part {
    return this.late(-bars);
  }
  /** Moves each note by seconds: a number, or a signal such as `rand.range(0, 0.01)`. */
  nudge(seconds: Value): Part {
    const s = setting(seconds, "nudge()");
    return this.each((leaf) => ({ ...leaf, nudges: [...leaf.nudges, s] }));
  }
  /**
   * Swing: the bar is cut into `slices` equal parts (4 by default, the beats), and a note
   * in the second half of a part is delayed by `amount` of that half.
   */
  swing(amount: number, slices = 4): Part {
    bounded(amount, 0, 1, "swing()");
    if (!Number.isInteger(slices) || slices < 1 || slices > 64)
      throw new RangeError("swing() cuts the bar into 1 to 64 parts.");
    return this.each((leaf) => ({ ...leaf, swing: [amount, slices] }));
  }
  /** Plays only in these bars: `.during("0-4 6-8")` (from zero, the end not included). */
  during(windows: string | readonly (readonly [number, number])[]): Part {
    const list = barWindows(windows);
    return this.each((leaf) => ({ ...leaf, windows: list }));
  }

  // --- rhythm -------------------------------------------------------------------------

  /** Takes the rhythm from `rhythm` ("x ~ x x"): each x plays what the part holds then. */
  struct(rhythm: string | Notation): Part {
    return this.op({ op: "struct", ...parsed(rhythm, "struct()") });
  }
  /**
   * Plays the notes the part holds at once one after the other: the numbers pick them,
   * 0 the first as written, and wrap around past the last.
   */
  arp(order: string | Notation): Part {
    return this.op({ op: "arp", ...parsed(order, "arp()") });
  }
  /** Keeps the notes that start where `mask` holds 1 (or x), one round per bar. */
  mask(mask: string | Notation): Part {
    return this.op({ op: "mask", ...parsed(mask, "mask()") });
  }
  /** Repeats every note `times` within its own length. */
  ply(times: number): Part {
    if (!Number.isInteger(times) || times < 1 || times > 64)
      throw new RangeError("ply() takes a whole number from 1 to 64.");
    return this.op({ op: "ply", times });
  }
  /** Plays every bar backwards. */
  rev(): Part {
    return this.op({ op: "rev" });
  }
  /** Keeps each note with this chance (0 to 1), decided by the song's seed. */
  prob(chance: number): Part {
    bounded(chance, 0, 1, "prob()");
    return this.each((leaf) => ({ ...leaf, chance: leaf.chance * chance }));
  }
  /** In every `bars`th bar, plays `change(part)` instead. */
  every(bars: number, change: (part: Part) => Part): Part {
    if (!Number.isInteger(bars) || bars < 1 || bars > 1024)
      throw new RangeError("every() takes a whole number of bars.");
    return new Part({
      every: bars,
      base: this.tree,
      other: changed(change, this, "every()").tree,
    });
  }
  /** Adds a copy, `bars` later and changed by `change`: `.off(1 / 8, (p) => p.add(7))`. */
  off(bars: number, change: (part: Part) => Part): Part {
    return new Part({
      layers: [this.tree, changed(change, this, "off()").late(bars).tree],
    });
  }
  /** Adds a changed copy on top: `.superimpose((p) => p.add(12))`. */
  superimpose(change: (part: Part) => Part): Part {
    return this.off(0, change);
  }

  // --- pitch --------------------------------------------------------------------------

  /**
   * Adds to the written values: semitones for `note()` and `chord()`, scale degrees for
   * `degree()`. A notation string changes it over time: `.add("<0 3 5>")`.
   */
  add(amount: Value): Part {
    const s = setting(amount, "add()");
    return this.each((leaf) => ({ ...leaf, adds: [...leaf.adds, s] }));
  }
  /** Moves the finished pitch by semitones. */
  transpose(semitones: Value): Part {
    const s = setting(semitones, "transpose()");
    return this.each((leaf) => ({
      ...leaf,
      transposes: [...leaf.transposes, s],
    }));
  }
  /** The scale the degrees of `degree()` count in: `.scale("C4:minor")`. */
  scale(key: string): Part {
    parseScale(key);
    return this.each((leaf) => ({ ...leaf, scale: key }));
  }
  /** Sets the pitch, for a part made with `sound()` or over the written notes: `.note("d2")`. */
  note(pitch: Value): Part {
    const s = setting(pitch, "note()");
    return this.each((leaf) => ({
      ...leaf,
      controls: { ...leaf.controls, note: s },
    }));
  }
  private voiced(change: Partial<NonNullable<Leaf["voicing"]>>): Part {
    return this.each((leaf) => {
      if (leaf.mode !== "chord") throw new Error("Voicings need chord().");
      return {
        ...leaf,
        voicing: {
          ...(leaf.voicing ?? {
            anchor: { kind: "fixed", value: "c5" },
            mode: "below",
            name: "full",
          }),
          ...change,
        },
      };
    });
  }
  /**
   * Voices the chords of `chord()` instead of playing them in root position: within two
   * octaves under an anchor note (c5), each as near the chord before as it goes. "full"
   * (the default) puts the root at the bottom and three voices or more over it;
   * "rootless", "drop2" and "close" are the other voicings.
   */
  voicing(name: VoicingName = "full"): Part {
    if (!VOICING_NAMES.includes(name))
      throw new Error(
        `voicing() takes ${VOICING_NAMES.map((n) => `"${n}"`).join(", ")}, or nothing for "full".`,
      );
    return this.voiced({ name });
  }
  /** The note a voicing stays next to: `.anchor("g4")`, or one per bar: `.anchor("<b4 d5>")`. */
  anchor(note: Value): Part {
    return this.voiced({ anchor: setting(note, "anchor()") });
  }
  /**
   * Where a voicing sits: its top "below" the anchor, its bottom "above" it, or its "root"
   * there (the chord in root position from the anchor up, whatever the voicing).
   */
  mode(mode: VoicingMode): Part {
    if (!["below", "above", "root"].includes(mode))
      throw new Error('mode() takes "below", "above" or "root".');
    return this.voiced({ mode });
  }
  /**
   * Moves each chord of `chord()` up along its own notes: `.inversion(1)` turns c e g into
   * e g c, `.inversion(-1)` into g c e. `"<0 1>"` gives one per bar.
   */
  inversion(steps: Value): Part {
    const inversion = setting(steps, "inversion()");
    return this.each((leaf) => {
      if (leaf.mode !== "chord") throw new Error("inversion() needs chord().");
      return { ...leaf, inversion };
    });
  }
  /** Plays only the bass note of each chord of `chord()`, in this octave. */
  rootNotes(octave = 2): Part {
    if (!Number.isInteger(octave) || octave < 0 || octave > 7)
      throw new RangeError("rootNotes() takes an octave from 0 to 7.");
    return this.each((leaf) => {
      if (leaf.mode !== "chord") throw new Error("rootNotes() needs chord().");
      return { ...leaf, rootOctave: octave };
    });
  }

  // --- dynamics and sound -------------------------------------------------------------

  /** Scales each note's velocity: `.accent("1 .6 .8 .6")`, `.accent(rand.range(0.8, 1))`. */
  accent(factor: Value): Part {
    const s = setting(factor, "accent()");
    return this.each((leaf) => ({ ...leaf, accents: [...leaf.accents, s] }));
  }
  /** Varies each note's velocity at random, by up to `amount` (0 to 1) below its value. */
  humanize(amount: number): Part {
    bounded(amount, 0, 1, "humanize()");
    return this.accent(
      new Signal((t, s) => 1 - amount * randAt(t, streamSeed(s, 0.731))),
    );
  }
  /**
   * Makes the part dip whenever the kick plays (or the track named `by`): `amount` is how
   * far (0 to 0.9), `release` how long it takes to come back, in seconds.
   */
  duck(amount = 0.4, release = 0.18, by = "kick"): Part {
    bounded(amount, 0, 0.9, "duck() amount");
    bounded(release, 0.02, 1.5, "duck() release");
    if (typeof by !== "string" || !by)
      throw new Error("duck() takes the name of a track.");
    return this.each((leaf) => ({
      ...leaf,
      controls: {
        ...leaf.controls,
        duckdepth: { kind: "fixed", value: amount },
        duckattack: { kind: "fixed", value: release },
        duckedby: { kind: "fixed", value: by },
      },
    }));
  }
  /** Sets score parameters by name: `.set({ squiz: 2, vowel: "a" })`. */
  set(parameters: Readonly<Record<string, Value>>): Part {
    if (
      !parameters ||
      typeof parameters !== "object" ||
      Array.isArray(parameters)
    )
      throw new Error("set() takes an object: .set({ name: value }).");
    const controls = Object.fromEntries(
      Object.entries(parameters).map(([key, value]) => [
        key,
        // The engine reads this one as written: an expression, not notation.
        key === "byteBeatExpression" && typeof value === "string"
          ? ({ kind: "fixed", value } satisfies Setting)
          : setting(value, `set({ ${key} })`),
      ]),
    );
    return this.each((leaf) => ({
      ...leaf,
      controls: { ...leaf.controls, ...controls },
    }));
  }
}

function changed(change: (part: Part) => Part, part: Part, what: string): Part {
  if (typeof change !== "function")
    throw new Error(`${what} needs a function, such as (p) => p.add(7).`);
  const result = change(part);
  if (!(result instanceof Part))
    throw new Error(`The function given to ${what} must return a part.`);
  return result;
}

const methods = Part.prototype as unknown as Record<string, unknown>;
for (const [name, keys] of SOUND_METHODS)
  methods[name] = function (this: Part, ...values: unknown[]) {
    if (!values.length) throw new Error(`${name}() needs a value.`);
    if (values.length > keys.length)
      throw new Error(
        keys.length === 1
          ? `${name}() takes one value.`
          : `${name}() takes at most ${keys.length} values: ${keys.join(", ")}.`,
      );
    const controls: Record<string, Setting> = {};
    values.forEach((value, i) => {
      if (value !== undefined) controls[keys[i]!] = setting(value, `${name}()`);
    });
    return this.each((leaf) => ({
      ...leaf,
      controls: { ...leaf.controls, ...controls },
    }));
  };

function make(mode: Mode, notation: unknown, name: string): Part {
  if (typeof notation === "number") notation = String(notation);
  const { source, tree } = parsed(notation as string | Notation, `${name}()`);
  return new Part({
    leaf: {
      mode,
      source,
      tree,
      speed: 1,
      ops: [],
      scale: "C4:major",
      voicing: null,
      inversion: null,
      rootOctave: null,
      adds: [],
      transposes: [],
      accents: [],
      shift: 0,
      swing: null,
      nudges: [],
      chance: 1,
      windows: null,
      controls: {},
    },
  });
}

/** Sounds by name, one per step: `sound("kick ~ snare ~")`; `"hh:3"` is variant 3 of a set. */
export const sound = (notation: string | Notation): Part =>
  make("sound", notation, "sound");
/** Pitches as note names (c4 is middle C) or MIDI numbers: `note("c3 e3 [g3 c4]")`. */
export const note = (notation: string | number | Notation): Part =>
  make("note", notation, "note");
/** Scale degrees, 0 the root: `degree("0 2 4").scale("C4:minor")`. */
export const degree = (notation: string | number | Notation): Part =>
  make("degree", notation, "degree");
/** Chord symbols: `chord("<Dm7 G7 Cmaj7>")`, or with the root's octave, `chord("C3:m7")`. */
export const chord = (notation: string | Notation): Part =>
  make("chord", notation, "chord");

/** Several parts as one: they play together in one track. */
export function layer(...parts: Part[]): Part {
  if (!parts.length) throw new Error("stack() needs at least one part.");
  for (const part of parts)
    if (!(part instanceof Part))
      throw new Error("stack() takes parts, or notation items, not both.");
  return new Part({ layers: parts.map((p) => p.tree) });
}

// ---------------------------------------------------------------------------------------
// Expansion

/** A step on its way to a note. */
interface Tone {
  start: number;
  length: number;
  pitch?: number;
  degree?: number;
  sound?: string;
  sites: [number, number][];
}

const truthy = (value: string) => !["0", "false", "f"].includes(value);

/**
 * Looks up the tones that sound at a time, in the order they were written. The tones are
 * sorted into the bars they reach, so a lookup reads one bar and not the whole song.
 */
function sounding(tones: readonly Tone[]): (time: number) => Tone[] {
  const bars = new Map<number, Tone[]>();
  for (const tone of tones) {
    const last = Math.floor(tone.start + tone.length);
    for (let bar = Math.floor(tone.start); bar <= last; bar++) {
      const list = bars.get(bar);
      if (list) list.push(tone);
      else bars.set(bar, [tone]);
    }
  }
  return (time) =>
    (bars.get(Math.floor(time + TIME)) ?? []).filter(
      (t) => t.start <= time + TIME && time + TIME < t.start + t.length,
    );
}

function leafNotes(leaf: Leaf, ctx: ExpandContext): PartNote[] {
  const { bars, seed } = ctx;
  const site = (source: Source, at: number, length: number) => {
    const range = rangeIn(source, at, length);
    return range ? [range] : [];
  };

  // 1. The notation, laid out over the song.
  let tones: Tone[] = [];
  const steps = stepsBetween(leaf.tree, 0, bars * leaf.speed, seed);
  const { voicing } = leaf;
  /**
   * The voicing of a chord that starts at `start`, as near `before` (the voicing of the
   * chord before) as it goes.
   */
  const voice = (symbol: Chord, start: number, before?: number[]) =>
    voiceChord(symbol, {
      anchor: readNumber(voicing!.anchor, start, seed, "anchor()", true) ?? 72,
      mode: voicing!.mode,
      name: voicing!.name,
      previous: before,
    });
  let voicedBefore: number[] | undefined;
  // The first chord of a loop follows its last: one round ahead finds what it comes from.
  if (leaf.mode === "chord" && voicing && leaf.rootOctave === null && ctx.loop)
    try {
      for (const step of steps)
        voicedBefore = voice(
          parseChord(step.value),
          step.start / leaf.speed,
          voicedBefore,
        );
    } catch {
      // The step that cannot be read is reported below, with its place.
      voicedBefore = undefined;
    }
  for (const step of steps) {
    const start = step.start / leaf.speed;
    const length = step.length / leaf.speed;
    const sites = site(leaf.source, step.at, step.value.length);
    // A step that cannot be read says where it is written.
    const reading = <T>(read: () => T): T => {
      try {
        return read();
      } catch (error) {
        const bad = new NotationError(
          error instanceof Error ? error.message : String(error),
          step.at,
        );
        bad.offset = sites[0]?.[0];
        throw bad;
      }
    };
    if (leaf.mode === "sound")
      tones.push({ start, length, sound: step.value, sites });
    else if (leaf.mode === "note")
      tones.push({
        start,
        length,
        pitch: reading(() => midi(step.value)),
        sites,
      });
    else if (leaf.mode === "degree") {
      const degree = reading(() => {
        const n = Number(step.value);
        if (!Number.isInteger(n))
          throw new Error(`degree() takes whole numbers, not "${step.value}".`);
        return n;
      });
      tones.push({ start, length, degree, sites });
    } else {
      const symbol = reading(() => parseChord(step.value));
      let pitches: number[];
      if (leaf.rootOctave !== null)
        pitches = [
          12 * (leaf.rootOctave + 1) + (symbol.bass ?? symbol.root % 12),
        ];
      else if (voicing)
        pitches = voicedBefore = voice(symbol, start, voicedBefore);
      else pitches = voiceChord(symbol);
      if (leaf.inversion && leaf.rootOctave === null) {
        const by = readNumber(leaf.inversion, start, seed, "inversion()") ?? 0;
        if (!Number.isInteger(by) || Math.abs(by) > 24)
          throw new Error("inversion() takes whole numbers from -24 to 24.");
        pitches = invertVoicing(pitches, by);
      }
      for (const pitch of pitches) tones.push({ start, length, pitch, sites });
    }
  }

  // 2. Changes to the steps, in the order written.
  for (const op of leaf.ops) {
    if (op.op === "ply")
      tones = tones
        .flatMap((t) =>
          Array.from({ length: op.times }, (_, i) => ({
            ...t,
            start: t.start + (i * t.length) / op.times,
            length: t.length / op.times,
          })),
        )
        // A note longer than the song has repeats past its end: they are not played.
        .filter((t) => t.start < bars - TIME);
    else if (op.op === "rev")
      tones = tones
        .map((t) => {
          const bar = Math.floor(t.start + TIME);
          // A note that rings past its bar starts the bar when played backwards.
          return {
            ...t,
            start: Math.max(bar, 2 * bar + 1 - t.start - t.length),
          };
        })
        .sort((a, b) => a.start - b.start);
    else if (op.op === "mask")
      tones = tones.filter((t) => {
        const held = heldAt(op.tree, t.start, seed)[0];
        return held !== undefined && truthy(held.value);
      });
    else {
      const next: Tone[] = [];
      const at = sounding(tones);
      for (const step of stepsBetween(op.tree, 0, bars, seed)) {
        const held = at(step.start);
        const sites = site(op.source, step.at, step.value.length);
        const place = (t: Tone): Tone => ({
          ...t,
          start: step.start,
          length: step.length,
          sites: [...t.sites, ...sites],
        });
        if (op.op === "struct") {
          if (truthy(step.value)) next.push(...held.map(place));
        } else if (held.length) {
          const index = Number(step.value);
          if (!Number.isInteger(index)) {
            const bad = new NotationError(
              `arp() picks with whole numbers, not "${step.value}".`,
              step.at,
            );
            bad.offset = sites[0]?.[0];
            throw bad;
          }
          next.push(
            place(held[((index % held.length) + held.length) % held.length]!),
          );
        }
      }
      tones = next;
    }
    if (tones.length > MAX_NOTES)
      throw new Error("The part has more than 100,000 notes.");
  }

  // 3. and 4. Settings at each note's start, then its place.
  const notes: PartNote[] = [];
  const chanceSeed = streamSeed(seed, 0.917);
  const sum = (settings: readonly Setting[], time: number, what: string) =>
    settings.reduce(
      (total, s) => total + (readNumber(s, time, seed, what, true) ?? 0),
      0,
    );
  for (const tone of tones) {
    const time = tone.start;
    if (leaf.chance < 1 && randAt(time, chanceSeed) >= leaf.chance) continue;

    let start = time + leaf.shift;
    if (leaf.swing) {
      const [amount, slices] = leaf.swing;
      const position = time * slices;
      if (position - Math.floor(position + TIME) >= 0.5 - TIME)
        start += amount / (2 * slices);
    }
    if (start < -TIME || start >= bars - TIME) {
      if (!ctx.loop) continue;
      start = ((start % bars) + bars) % bars;
      // A hair before the end is the start of the loop.
      if (bars - start < TIME) start = 0;
    }
    if (start < 0) start = 0;
    if (
      leaf.windows &&
      !leaf.windows.some(([b, e]) => start >= b - TIME && start < e - TIME)
    )
      continue;

    const values: Record<string, unknown> = {};
    for (const [key, s] of Object.entries(leaf.controls)) {
      const value = read(s, time, seed);
      if (value !== undefined) values[key] = value;
    }
    if (tone.sound !== undefined && values.sound === undefined)
      values.sound = tone.sound;
    if (typeof values.sound === "string" && values.sound.includes(":")) {
      const [name = "", variant = "", ...rest] = values.sound.split(":");
      if (!name || rest.length || !/^\d+$/.test(variant))
        throw new Error(
          `Write a sound as "name" or "name:2" (a variant of a set), not "${values.sound}".`,
        );
      values.sound = name;
      values.variant = Number(variant);
    }
    let pitch = tone.pitch;
    // `.note()` sets the pitch, also over the one written in note(); .add() still adds.
    if (values.note !== undefined)
      pitch =
        midi(values.note as string | number) + sum(leaf.adds, time, "add()");
    else if (tone.degree !== undefined) {
      const degree = tone.degree + sum(leaf.adds, time, "add()");
      if (!Number.isInteger(degree))
        throw new Error("Scale degrees are whole numbers.");
      pitch = scaleNote(degree, leaf.scale);
    } else if (pitch !== undefined) pitch += sum(leaf.adds, time, "add()");
    if (pitch !== undefined)
      values.note = pitch + sum(leaf.transposes, time, "transpose()");
    else delete values.note;
    if (leaf.accents.length) {
      let velocity = typeof values.velocity === "number" ? values.velocity : 1;
      for (const accent of leaf.accents)
        velocity *= readNumber(accent, time, seed, "accent()") ?? 1;
      values.velocity = velocity;
    }
    if (leaf.nudges.length) {
      let seconds = typeof values.nudge === "number" ? values.nudge : 0;
      for (const nudge of leaf.nudges)
        seconds += readNumber(nudge, time, seed, "nudge()") ?? 0;
      if (seconds) values.nudge = seconds;
      else delete values.nudge;
    }
    notes.push({ start, length: tone.length, values, sites: tone.sites });
  }
  return notes;
}

/** The bar a note belongs to for `every()`: where it starts. */
const barOf = (note: PartNote) => Math.floor(note.start + TIME);

function treeNotes(tree: Tree, ctx: ExpandContext): PartNote[] {
  if ("leaf" in tree) return leafNotes(tree.leaf, ctx);
  if ("layers" in tree) return tree.layers.flatMap((t) => treeNotes(t, ctx));
  const turn = (note: PartNote) => (barOf(note) + 1) % tree.every === 0;
  return [
    ...treeNotes(tree.base, ctx).filter((note) => !turn(note)),
    ...treeNotes(tree.other, ctx).filter(turn),
  ];
}

/** The notes a part plays in a song, in time order. */
export function expand(part: Part, ctx: ExpandContext): PartNote[] {
  const notes = treeNotes(part.tree, ctx);
  if (notes.length > MAX_NOTES)
    throw new Error("The part has more than 100,000 notes.");
  // A stable sort: notes that start together keep the order they were written in.
  return notes.sort((a, b) => a.start - b.start);
}

/** The bar windows a part plays in, when all its layers share them (for the timeline). */
export function partWindows(part: Part): readonly BarWindow[] | undefined {
  const all: (readonly BarWindow[] | null)[] = [];
  const walk = (tree: Tree) => {
    if ("leaf" in tree) all.push(tree.leaf.windows);
    else if ("layers" in tree) tree.layers.forEach(walk);
    else {
      walk(tree.base);
      walk(tree.other);
    }
  };
  walk(part.tree);
  const first = all[0];
  if (!first) return undefined;
  const key = JSON.stringify(first);
  return all.every((w) => JSON.stringify(w) === key) ? first : undefined;
}
