// Note names, scales and chords.

import { all as tonalScales } from "@tonaljs/scale-type";
import { get as tonalVoicing, invert as tonalInvert } from "@tonaljs/voicing";

const LETTERS: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};
const NOTE = /^([a-gA-G])([#b]*)(-?\d+)?$/;
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** True for note names such as `c`, `Eb3`, `f#-1`. */
export const isNoteName = (value: unknown): value is string =>
  typeof value === "string" && NOTE.test(value);

/**
 * The MIDI number of a note name or a number. `c4` is middle C (60); a name without an
 * octave is in octave 3 (`c` = 48). Sharps are `#`, flats `b`. Undefined for anything else.
 */
export function midiOf(value: string | number): number | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (NUMBER.test(value)) return Number(value);
  const m = NOTE.exec(value);
  if (!m) return undefined;
  let midi = LETTERS[m[1]!.toLowerCase()]!;
  for (const accidental of m[2]!) midi += accidental === "#" ? 1 : -1;
  return midi + 12 * (Number(m[3] ?? 3) + 1);
}

/** Like `midiOf`, but throws for something that is neither a note name nor a number. */
export function midi(value: string | number): number {
  const found = midiOf(value);
  if (found === undefined)
    throw new Error(
      `"${value}" is not a note. Write a name such as c4 or eb3, or a MIDI number.`,
    );
  return found;
}

const NAMES = ["c", "c#", "d", "eb", "e", "f", "f#", "g", "ab", "a", "bb", "b"];

/** The name of a MIDI number: 60 is `c4`, 61 `c#4`. */
export function noteName(midiNumber: number): string {
  const rounded = Math.round(midiNumber);
  const pitch = ((rounded % 12) + 12) % 12;
  return `${NAMES[pitch]}${Math.floor(rounded / 12) - 1}`;
}

/** The steps of a set of pitch classes written as twelve bits: "101011010101" is major. */
const stepsOf = (chroma: string) =>
  [...chroma].flatMap((bit, step) => (bit === "1" ? [step] : []));

/** "harmonic minor" as one word: harmonicMinor. */
const oneWord = (name: string) =>
  name.replace(/[ -]+(\w)/g, (_, letter: string) => letter.toUpperCase());

/**
 * The names of the scales: the dictionary of Tonal (`@tonaljs/scale-type`, MIT), such as
 * "major", "dorian", "harmonic minor" and "minor pentatonic".
 */
export const SCALE_NAMES: readonly string[] = tonalScales().map(
  (scale) => scale.name,
);

/**
 * Scales, as semitones above the root, by every name they go by: Tonal's names and
 * aliases ("minor" and "aeolian"), each also as one word (`harmonicMinor`).
 */
export const SCALES: Readonly<Record<string, readonly number[]>> = (() => {
  // No prototype: "constructor" is not a scale.
  const table = Object.create(null) as Record<string, readonly number[]>;
  for (const scale of tonalScales()) {
    const steps = stepsOf(scale.chroma);
    for (const name of [scale.name, ...scale.aliases]) {
      table[name] ??= steps;
      table[oneWord(name)] ??= steps;
    }
  }
  return table;
})();

/** A scale written as `"C4:minor"`: its root as a MIDI number and its steps. */
export function parseScale(key: string): {
  root: number;
  steps: readonly number[];
} {
  const [root = "", name = "major"] = String(key).split(":");
  const steps = SCALES[name] ?? SCALES[name.trim().toLowerCase()];
  if (!steps)
    throw new Error(
      `Unknown scale "${name}". Scales are named as in docs/API.md: major, minor, dorian, harmonic minor, minor pentatonic and ${SCALE_NAMES.length - 5} more.`,
    );
  return { root: midi(root), steps };
}

/** The MIDI number of a scale degree: 0 is the root, 7 its octave in a seven-note scale. */
export function scaleNote(degree: number, key: string): number {
  const { root, steps } = parseScale(key);
  if (!Number.isInteger(degree))
    throw new Error("Scale degrees are whole numbers.");
  const size = steps.length;
  return (
    root +
    12 * Math.floor(degree / size) +
    steps[((degree % size) + size) % size]!
  );
}

/** Chord qualities, as semitones above the root. */
export const CHORDS: Readonly<Record<string, readonly number[]>> = {
  "": [0, 4, 7],
  major: [0, 4, 7],
  maj: [0, 4, 7],
  M: [0, 4, 7],
  minor: [0, 3, 7],
  min: [0, 3, 7],
  m: [0, 3, 7],
  "5": [0, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "69": [0, 4, 7, 9, 14],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  M7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  mM7: [0, 3, 7, 11],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  sus: [0, 5, 7],
  "7sus4": [0, 5, 7, 10],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  "9": [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  "11": [0, 7, 10, 14, 17],
  m11: [0, 3, 7, 10, 14, 17],
  "13": [0, 4, 7, 10, 14, 21],
  "7b9": [0, 4, 7, 10, 13],
  "7#9": [0, 4, 7, 10, 15],
  "7#11": [0, 4, 7, 10, 18],
  "7b13": [0, 4, 7, 10, 20],
};

export interface Chord {
  /** MIDI number of the root. A chord symbol has no octave of its own: its root is in octave 3. */
  root: number;
  /** Semitones above the root. */
  intervals: readonly number[];
  /** Pitch class of the note after a slash (`D/F#`), or null. */
  bass: number | null;
  /** The quality as written: `m7` in `Bbm7`, `` in `G`. */
  quality: string;
}

const pitchClass = (letter: string, accidentals: string) => {
  let pc = LETTERS[letter.toLowerCase()]!;
  for (const accidental of accidentals) pc += accidental === "#" ? 1 : -1;
  return ((pc % 12) + 12) % 12;
};

/**
 * A chord symbol (`G`, `Bm7`, `D/F#`), or a root with its octave, a colon and the quality
 * (`C3:m7`).
 */
export function parseChord(symbol: string): Chord {
  if (symbol.includes(":")) {
    const [root = "", quality = ""] = symbol.split(":");
    const intervals = CHORDS[quality];
    if (!intervals) throw new Error(`Unknown chord quality "${quality}".`);
    return { root: midi(root), intervals, bass: null, quality };
  }
  const m = /^([A-G])([#b]*)([^/]*)(?:\/([A-G])([#b]*))?$/.exec(symbol);
  const intervals = m ? CHORDS[m[3]!] : undefined;
  if (!m || !intervals)
    throw new Error(
      `Unknown chord "${symbol}". Write a symbol such as G, Bm7 or D/F#, or C3:m7 with an octave.`,
    );
  return {
    root: 48 + pitchClass(m[1]!, m[2]!),
    intervals,
    bass: m[4] ? pitchClass(m[4], m[5] ?? "") : null,
    quality: m[3]!,
  };
}

export type VoicingMode = "below" | "above" | "root";

/**
 * How `.voicing()` spreads the notes of a chord:
 *
 * - "full": the root at the bottom and three voices over it, more for a chord of five or
 *   six notes.
 * - "rootless": four voices without the root, with the ninth or thirteenth that suits the
 *   chord, as a pianist plays over a bass player.
 * - "drop2": four voices in close position with the second from the top an octave lower.
 * - "close": every note of the chord once, as near together as they go.
 */
export const VOICING_NAMES = ["full", "rootless", "drop2", "close"] as const;
export type VoicingName = (typeof VOICING_NAMES)[number];

export interface Voicing {
  /** The note the voicing stays next to, as a MIDI number. */
  anchor: number;
  mode: VoicingMode;
  /** "full" when left out. */
  name?: VoicingName;
  /** The voicing of the chord before: this one moves as little as possible from it. */
  previous?: readonly number[];
}

/** Highest MIDI number of pitch class `pc` at or below `limit`. */
const below = (pc: number, limit: number) =>
  limit - ((((limit - pc) % 12) + 12) % 12);
/** Lowest MIDI number of pitch class `pc` at or above `limit`. */
const above = (pc: number, limit: number) =>
  limit + ((((pc - limit) % 12) + 12) % 12);

/** Close position: every pitch class once, under or over the anchor. */
function closePosition(chord: Chord, anchor: number, mode: VoicingMode) {
  const classes = [
    ...new Set(chord.intervals.map((i) => (chord.root + i) % 12)),
  ];
  return classes
    .map((pc) => (mode === "below" ? below(pc, anchor) : above(pc, anchor)))
    .sort((a, b) => a - b);
}

const TONAL_NAMES = "C Db D Eb E F F# G Ab A Bb B".split(" ");
/** A MIDI number as Tonal writes a note: 61 is `Db4`. */
const tonalNote = (midiNumber: number) =>
  `${TONAL_NAMES[((midiNumber % 12) + 12) % 12]}${Math.floor(midiNumber / 12) - 1}`;

/** `c3` and `c6`: a voicing reaches past them only when its anchor is nearer than an octave. */
const FLOOR = 48;
const CEILING = 84;

/**
 * Where the notes of a voicing may be: two octaves under the anchor ("below") or over it
 * ("above"), but not into the mud under c3 or over c6, and an octave at the least.
 */
function reach(anchor: number, mode: VoicingMode): [low: number, high: number] {
  return mode === "below"
    ? [Math.max(anchor - 24, Math.min(anchor - 12, FLOOR)), anchor]
    : [anchor, Math.min(anchor + 24, Math.max(anchor + 12, CEILING))];
}

/**
 * The options Tonal's `Voicing.get` (`@tonaljs/voicing`, MIT) is asked with; the first
 * that gives a voicing wins. `size` is how many different notes the chord has.
 */
function tonalOptions(
  name: VoicingName,
  low: number,
  high: number,
  size: number,
  under: number,
) {
  const range = (from: number, to: number): [string, string] => [
    tonalNote(from),
    tonalNote(to),
  ];
  if (name === "rootless")
    return [
      {
        template: "rootless",
        voices: 4,
        range: range(Math.min(low + 2, high - 12), high),
      },
    ];
  if (name === "drop2")
    return [{ spacing: "drop2" as const, voices: 4, range: range(low, high) }];
  // The root alone underneath, as a pianist's left hand plays it (`BASS_UNDER`), and the
  // other notes from a fifth over the bottom of the range to the top: three voices over the
  // root, and one for every note the chord has beyond four. Fewer where there is no room.
  const options = [];
  for (let voices = Math.max(3, size - 1); voices >= 2; voices--)
    options.push({
      bass: "root" as const,
      bassRange: range(low - under, low - under + 11),
      voices,
      range: range(Math.min(low + 7, high - 12), high),
    });
  return options;
}

/**
 * How far under the range the root of a "full" voicing may lie: with the range from c3,
 * roots from f2 to e3. A root higher than that sits right under the other notes, and the
 * chord is no wider than in root position.
 */
const BASS_UNDER = 7;

const voiced = new Map<string, readonly number[]>();

/** A chord voiced by Tonal; empty when Tonal has no voicing for it there. */
function tonalNotes(chord: Chord, voicing: Voicing & { name: VoicingName }) {
  const { name, mode, previous } = voicing;
  const anchor = Math.round(voicing.anchor);
  const rootClass = ((chord.root % 12) + 12) % 12;
  const symbol = `${TONAL_NAMES[rootClass]}${chord.quality}`;
  const key = `${name} ${mode} ${anchor} ${symbol} ${previous?.join(",") ?? ""}`;
  const known = voiced.get(key);
  if (known) return [...known];

  const [low, high] = reach(anchor, mode);
  const classes = new Set(chord.intervals.map((i) => (rootClass + i) % 12));
  // What a voicing without the root must keep: every note but the root and the fifth.
  const kept = chord.intervals
    .filter((i) => i % 12 !== 0 && i % 12 !== 7)
    .map((i) => (rootClass + i) % 12);
  const led = previous?.length ? { previous: previous.map(tonalNote) } : {};
  let notes: number[] = [];
  // Under an anchor only: over one, the bottom note stays at or above it.
  const under = name === "full" && mode === "below" ? BASS_UNDER : 0;
  for (const options of tonalOptions(name, low, high, classes.size, under)) {
    let found: number[];
    try {
      found = tonalVoicing(symbol, { ...options, ...led }).map(midi);
    } catch {
      // A symbol or a note Tonal and Walzer do not write alike: no voicing from Tonal.
      found = [];
    }
    // Tonal may read a symbol differently. Only the notes Walzer names for the chord
    // count; a rootless voicing adds a ninth or a thirteenth, and must not swap the
    // notes the symbol asks for (the #9 of C7#9) for others.
    const fits =
      found.every((note) => note >= low - under && note <= high) &&
      (name === "rootless"
        ? kept.every((pc) => found.some((note) => note % 12 === pc))
        : found.every((note) => classes.has(note % 12)));
    if (found.length >= 2 && fits) {
      notes = found.sort((a, b) => a - b);
      break;
    }
  }
  if (voiced.size > 4096) voiced.clear();
  voiced.set(key, notes);
  return [...notes];
}

/**
 * The notes of a chord, lowest first.
 *
 * Without a voicing: root position from the chord's own root, a slash bass below it.
 * "below": the voicing's top note at or below the anchor.
 * "above": its bottom note at or above the anchor.
 * "root": the bass (the root, or the note after a slash) at or above the anchor, the
 * rest stacked over it.
 * "below" and "above" take their notes from Tonal's voicings (`VOICING_NAMES`), within two
 * octaves of the anchor (`reach`) and as near the voicing before as they go. A chord Tonal
 * has no voicing for is voiced "full", and failing that in close position. They are the
 * upper notes only: they leave a slash bass to the bass part, so every part can share one
 * progression.
 */
export function voiceChord(chord: Chord, voicing?: Voicing): number[] {
  const { root, intervals, bass } = chord;
  if (!voicing) {
    const notes = intervals.map((i) => root + i);
    return bass === null ? notes : [below(bass, root - 1), ...notes];
  }
  const { anchor, mode, name = "full" } = voicing;
  if (mode === "root") {
    if (bass === null) {
      const low = above(root % 12, anchor);
      return intervals.map((i) => low + i);
    }
    const low = above(bass, anchor);
    return [
      low,
      ...[...new Set(intervals.map((i) => (root + i) % 12))]
        .filter((pc) => pc !== bass)
        .map((pc) => above(pc, low + 1))
        .sort((a, b) => a - b),
    ];
  }
  for (const tried of new Set<VoicingName>([name, "full"])) {
    if (tried === "close") break;
    const notes = tonalNotes(chord, { ...voicing, name: tried });
    if (notes.length) return notes;
  }
  return closePosition(chord, anchor, mode);
}

/**
 * A voicing moved `steps` notes up along its own chord (down for a negative number): each
 * voice goes to the next note of the chord, so `1` turns c e g into e g c. Tonal's
 * `Voicing.invert`.
 */
export function invertVoicing(notes: readonly number[], steps: number) {
  if (!steps || !notes.length) return [...notes];
  const moved = tonalInvert(notes.map(tonalNote), steps).map(midi);
  return moved.length === notes.length ? moved : [...notes];
}
