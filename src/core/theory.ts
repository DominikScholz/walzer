// Note names, scales and chords.

import { all as tonalScales } from "@tonaljs/scale-type";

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
    return { root: midi(root), intervals, bass: null };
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
  };
}

export type VoicingMode = "below" | "above" | "root";

/** Highest MIDI number of pitch class `pc` at or below `limit`. */
const below = (pc: number, limit: number) =>
  limit - ((((limit - pc) % 12) + 12) % 12);
/** Lowest MIDI number of pitch class `pc` at or above `limit`. */
const above = (pc: number, limit: number) =>
  limit + ((((pc - limit) % 12) + 12) % 12);

/**
 * The notes of a chord, lowest first.
 *
 * Without a voicing: root position from the chord's own root, a slash bass below it.
 * "below": close position with its top note at or below the anchor.
 * "above": close position with its bottom note at or above the anchor.
 * "root": the bass (the root, or the note after a slash) at or above the anchor, the
 * rest stacked over it.
 * "below" and "above" are the upper notes only: they leave a slash bass to the bass part,
 * so every part can share one progression.
 */
export function voiceChord(
  chord: Chord,
  voicing?: { anchor: number; mode: VoicingMode },
): number[] {
  const { root, intervals, bass } = chord;
  const classes = [...new Set(intervals.map((i) => (root + i) % 12))];
  if (!voicing) {
    const notes = intervals.map((i) => root + i);
    return bass === null ? notes : [below(bass, root - 1), ...notes];
  }
  const { anchor, mode } = voicing;
  if (mode === "root") {
    if (bass === null) {
      const low = above(root % 12, anchor);
      return intervals.map((i) => low + i);
    }
    const low = above(bass, anchor);
    return [
      low,
      ...classes
        .filter((pc) => pc !== bass)
        .map((pc) => above(pc, low + 1))
        .sort((a, b) => a - b),
    ];
  }
  return classes
    .map((pc) => (mode === "below" ? below(pc, anchor) : above(pc, anchor)))
    .sort((a, b) => a - b);
}
