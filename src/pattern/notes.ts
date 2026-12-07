// Note names, MIDI numbers and spelled intervals, as the pattern language uses them.
//
// The reference's convention: a note name is a letter, any number of accidentals and an optional
// (possibly negative) octave; the octave defaults to 3, so `c` = `c3` = MIDI 48 and
// `c4` = 60. Sharps are written `#` (or `s`), flats `b` (or `f`).
//
// Spelled arithmetic works on (diatonic step, MIDI) pairs: a step counts letters from C0
// (`c0` is step 0, `d0` step 1, `c1` step 7), so `Eb3` and `D#3` share a MIDI number but
// not a step. Transposing by an interval adds both, which keeps the spelling that music
// theory expects (C + minor third = Eb, Db + major third = F, Fb + minor third = Abb).

const LETTERS = "CDEFGAB";
/** Semitones of the natural notes above C. */
const NATURAL = [0, 2, 4, 5, 7, 9, 11];

export interface Pitch {
  /** Diatonic step counted from C0 (the letter plus seven per octave). */
  step: number;
  /** MIDI number; fractional values are allowed for microtonal notes. */
  midi: number;
  /** False when the name had no octave (then the octave was taken as 3). */
  hasOctave: boolean;
}

const NOTE = /^([a-gA-G])([#bsf]*)(-?\d+)?$/;

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** True for strings such as `c`, `Eb3`, `f#-1`, `cs4`. */
export function isNoteName(value: unknown): value is string {
  return typeof value === "string" && NOTE.test(value);
}

/** Parses a note name; undefined when it is not one. */
export function parsePitch(name: string, defaultOctave = 3): Pitch | undefined {
  const m = NOTE.exec(name);
  if (!m) return undefined;
  const letter = LETTERS.indexOf(m[1]!.toUpperCase());
  let alt = 0;
  for (const c of m[2]!) alt += c === "#" || c === "s" ? 1 : -1;
  const octave = m[3] === undefined ? defaultOctave : Number(m[3]);
  return {
    step: letter + 7 * octave,
    midi: 12 * (octave + 1) + NATURAL[letter]! + alt,
    hasOctave: m[3] !== undefined,
  };
}

/**
 * The MIDI number of a note name (`c4` = 60, `a4` = 69, `c` = 48) or of a number or
 * numeric string. Throws for anything else.
 */
export function noteToMidi(value: unknown, defaultOctave = 3): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const pitch = parsePitch(value, defaultOctave);
    if (pitch) return pitch.midi;
    if (value.trim() !== "" && !Number.isNaN(Number(value)))
      return Number(value);
  }
  throw new TypeError(
    `${JSON.stringify(value)} is not a note. Use a name such as c4 or Eb3, or a MIDI number.`,
  );
}

/** Converts a MIDI number to frequency in hertz (a4 = 440 Hz). */
export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

const FLAT_NAMES = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "Gb",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
];
const SHARP_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

/** A note name for a MIDI number, spelled with flats (`Db4`) unless `sharps` is set. */
export function midiToNoteName(midi: number, sharps = false): string {
  const rounded = Math.round(midi);
  const names = sharps ? SHARP_NAMES : FLAT_NAMES;
  return `${names[mod(rounded, 12)]}${Math.floor(rounded / 12) - 1}`;
}

/** Writes a pitch as a name: upper-case letter, `#`/`b` accidentals, octave if known. */
export function pitchName(pitch: Pitch): string {
  const letter = mod(pitch.step, 7);
  const octave = Math.floor(pitch.step / 7);
  const natural = 12 * (octave + 1) + NATURAL[letter]!;
  const alt = Math.round(pitch.midi - natural);
  const accidentals = alt >= 0 ? "#".repeat(alt) : "b".repeat(-alt);
  return `${LETTERS[letter]}${accidentals}${pitch.hasOctave ? octave : ""}`;
}

export interface Interval {
  /** Diatonic steps (a third is 2, a descending second is −1). */
  steps: number;
  semitones: number;
}

const INTERVAL = /^(-?)(\d+)([PMmAd]+)$|^(-?)([PMmAd]+)(\d+)$/;

/** Parses an interval name: `3m`, `5P`, `-2M`, `9M`, `4A`, or with the quality first (`M3`). */
export function parseInterval(name: string): Interval | undefined {
  const m = INTERVAL.exec(name.trim());
  if (!m) return undefined;
  const negative = (m[1] ?? m[4]) === "-";
  const number = Number(m[2] ?? m[6]);
  const quality = m[3] ?? m[5]!;
  if (number < 1) return undefined;
  const simple = (number - 1) % 7;
  const octaves = Math.floor((number - 1) / 7);
  const perfect = simple === 0 || simple === 3 || simple === 4;
  let offset: number;
  if (quality === "P") {
    if (!perfect) return undefined;
    offset = 0;
  } else if (quality === "M" || quality === "m") {
    if (perfect) return undefined;
    offset = quality === "M" ? 0 : -1;
  } else if (/^A+$/.test(quality)) {
    offset = quality.length;
  } else if (/^d+$/.test(quality)) {
    offset = -quality.length - (perfect ? 0 : 1);
  } else return undefined;
  const steps = simple + 7 * octaves;
  const semitones = NATURAL[simple]! + 12 * octaves + offset;
  return negative
    ? { steps: -steps, semitones: -semitones }
    : { steps, semitones };
}

/** Simple interval names by semitone count (a tritone is a diminished fifth). */
const BY_SEMITONES = [
  "1P",
  "2m",
  "2M",
  "3m",
  "3M",
  "4P",
  "5d",
  "5P",
  "6m",
  "6M",
  "7m",
  "7M",
];

/** The interval for a whole number of semitones: 1 → 2m, 6 → 5d, 13 → 9m, −2 → −2M. */
export function semitonesToInterval(semitones: number): Interval {
  const n = Math.abs(Math.round(semitones));
  const simple = parseInterval(BY_SEMITONES[n % 12]!)!;
  const octaves = Math.floor(n / 12);
  const steps = simple.steps + 7 * octaves;
  const total = simple.semitones + 12 * octaves;
  return semitones < 0
    ? { steps: -steps, semitones: -total }
    : { steps, semitones: total };
}

export function transposePitch(pitch: Pitch, interval: Interval): Pitch {
  return {
    step: pitch.step + interval.steps,
    midi: pitch.midi + interval.semitones,
    hasOctave: pitch.hasOctave,
  };
}

/**
 * Transposes a note name by an interval name or a number of semitones, spelled by the
 * interval and then simplified to one accidental (`c4` + `3m` = `Eb4`, `e4` + 2 = `F#4`,
 * `bb3` + `2m` = `B3`). Numbers are MIDI notes and stay numbers. Returns undefined when the input is not a note or the interval is invalid.
 */
export function transposeNote(
  note: unknown,
  amount: unknown,
): string | number | undefined {
  const interval =
    typeof amount === "number"
      ? semitonesToInterval(amount)
      : typeof amount === "string"
        ? (parseInterval(amount) ??
          (amount.trim() !== "" && !Number.isNaN(Number(amount))
            ? semitonesToInterval(Number(amount))
            : undefined))
        : undefined;
  if (!interval) return undefined;
  if (typeof note === "number") return note + interval.semitones;
  if (typeof note !== "string") return undefined;
  const pitch = parsePitch(note);
  if (!pitch) return undefined;
  return simplifyPitchName(transposePitch(pitch, interval));
}

/**
 * The pitch's name with at most one accidental, keeping its direction: `Cb4` → `B3`,
 * `F##4` → `G4`, `E#4` → `F4`, while `Db4` and `F#4` stay. This is how the reference's
 * `transpose` writes its results.
 */
export function simplifyPitchName(pitch: Pitch): string {
  const letter = mod(pitch.step, 7);
  const octave = Math.floor(pitch.step / 7);
  const alt = Math.round(pitch.midi - (12 * (octave + 1) + NATURAL[letter]!));
  if (alt === 0) return pitchName(pitch);
  const name = midiToNoteName(pitch.midi, alt > 0);
  return pitch.hasOctave ? name : name.replace(/-?\d+$/, "");
}
