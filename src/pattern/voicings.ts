// Chord voicings for .voicing(): six voicing styles, built by rule from a chord's tones.
//
// There are no voicing tables. A chord quality (`m7`, `7b9`, `^9#11`, `h7`, `sus`, …) is
// read into chord tones (third, fifth, seventh or sixth, tensions), and each named style
// turns those tones into a short list of voicings with keyboard voice-leading rules:
//
// - `ireal` (default): four voices (root, third, seventh, the chord's own tensions; the
//   fifth or an implied ninth fill up a short chord, a triad doubles its root), every
//   inversion opened up as a drop-2 voicing (the second voice from the top an octave lower).
// - `ireal-ext`: five voices: the `ireal` tones plus one colour tone (usually the ninth),
//   in drop-2 voicings.
// - `lefthand`: rootless four-note left-hand voicings: third, fifth (or 11, 13), seventh and
//   ninth, stacked from the third ("A" form) and from the seventh ("B" form).
// - `triads`: the triad in close position: root position and both inversions.
// - `guidetones`: the third and seventh (the guide tones), either way up.
// - `legacy`: the `ireal` tones in close position, every inversion.
//
// A voicing is semitones above the root, lowest first; harmony.ts places it against the
// anchor. The list is ordered by its lowest note above the root, so a style whose voicings
// include the root starts with the root at the bottom (what `mode("root")` plays). Styles
// that need a seventh or sixth (`lefthand`, `guidetones`) voice other chords in root
// position.

/** The tones of a chord quality, in semitones above the root. */
export interface ChordSpelling {
  /** The third (3 or 4), or the suspended tone (2 or 5); absent in a power chord. */
  third?: number;
  /** The fifth (7, or 6 / 8 when altered); absent when the quality leaves it out (`alt`). */
  fifth?: number;
  /** The seventh (10, 11; 9 in a diminished seventh) or the sixth (9; 8 for `b6`). */
  seventh?: number;
  /** True when `seventh` is a sixth (`6`, `69`, `m6`, `-b6`). */
  sixth: boolean;
  /** True when the fifth is part of the chord's identity (`b5`, `#5`, `o`, `aug`, `h`). */
  alteredFifth: boolean;
  /** Tensions written in the symbol (13 = ♭9, 14 = 9, 15 = ♯9, 17 = 11, 18 = ♯11, 20, 21). */
  tensions: number[];
  /** Tensions implied by a higher number: the ninth of an 11 or 13 chord. */
  implied: number[];
}

const TOKEN =
  /^(major|maj|minor|min|dim|aug|sus4|sus2|sus|add9|add2|alt|M|m|\^|-|o|h|\+|[b#](?:5|6|9|11|13)|69|13|11|9|7|6|5|2)/;

const ALTERATION: Readonly<Record<string, number>> = {
  b9: 13,
  "#9": 15,
  "#11": 18,
  b13: 20,
};

/**
 * Reads a chord quality (the part of a chord symbol after the root) into its tones.
 * Accepts the reference's (iReal-style) symbols (`^7`, `-7`, `o7`, `h7`, `7alt`, `-^9`, `13sus`, …) and
 * Walzer's long names (`maj7`, `min7`, `dim`, `sus4`, `mM7`, `madd9`, …). Unknown → undefined.
 */
export function parseQuality(quality: string): ChordSpelling | undefined {
  const s: ChordSpelling = {
    third: 4,
    fifth: 7,
    sixth: false,
    alteredFifth: false,
    tensions: [],
    implied: [],
  };
  let family: "major" | "minor" | "dim" | "half" | "aug" = "major";
  let majorSeventh = false;
  let marker = false;
  let number: string | undefined;
  let position = 0;
  let rest = quality;
  const sevenths = () => (family === "dim" ? 9 : majorSeventh ? 11 : 10);
  while (rest !== "") {
    const m = TOKEN.exec(rest);
    if (!m) return undefined;
    const token = m[1]!;
    rest = rest.slice(token.length);
    const first = position++ === 0;
    switch (token) {
      case "minor":
      case "min":
      case "m":
      case "-":
        if (!first) return undefined;
        family = "minor";
        s.third = 3;
        break;
      case "dim":
      case "o":
        if (!first) return undefined;
        family = "dim";
        s.third = 3;
        s.fifth = 6;
        s.alteredFifth = true;
        break;
      case "h":
        if (!first) return undefined;
        family = "half";
        s.third = 3;
        s.fifth = 6;
        s.seventh = 10;
        s.alteredFifth = true;
        break;
      case "aug":
      case "+":
        if (!first) return undefined;
        family = "aug";
        s.fifth = 8;
        s.alteredFifth = true;
        break;
      case "major":
      case "maj":
      case "M":
      case "^":
        if (marker || number || !(first || family === "minor"))
          return undefined;
        marker = true;
        majorSeventh = true;
        break;
      case "sus4":
      case "sus":
        s.third = 5;
        break;
      case "sus2":
        s.third = 2;
        break;
      case "add9":
      case "add2":
        s.tensions.push(14);
        break;
      case "alt":
        if (s.seventh === undefined) return undefined;
        s.fifth = undefined;
        s.alteredFifth = false;
        s.tensions.push(15, 20);
        break;
      case "b5":
        s.fifth = 6;
        s.alteredFifth = true;
        break;
      case "#5":
        s.fifth = 8;
        s.alteredFifth = true;
        break;
      case "b6":
        if (s.seventh === undefined) {
          s.seventh = 8;
          s.sixth = true;
        } else s.tensions.push(20);
        break;
      default:
        if (token in ALTERATION) {
          s.tensions.push(ALTERATION[token]!);
          break;
        }
        if (number !== undefined) {
          // A second number names one more tension (`^9#11` is read above; `7 9` is not).
          const extra = { "9": 14, "11": 17, "13": 21 }[token];
          if (extra === undefined) return undefined;
          s.tensions.push(extra);
          break;
        }
        number = token;
        if (!applyNumber(s, token, family, sevenths, majorSeventh))
          return undefined;
    }
  }
  // A bare major-seventh marker (`^`) is the major seventh chord; `M`, `maj`, `major`
  // alone are the major triad.
  if (marker && number === undefined) {
    if (quality === "^") s.seventh = 11;
    else if (family === "minor") return undefined;
  }
  return s;
}

function applyNumber(
  s: ChordSpelling,
  token: string,
  family: string,
  seventh: () => number,
  majorSeventh: boolean,
): boolean {
  switch (token) {
    case "5":
      if (family !== "major" || majorSeventh) return false;
      s.third = undefined;
      return true;
    case "2":
      if (family !== "major" || majorSeventh) return false;
      s.third = 2;
      return true;
    case "6":
    case "69":
      if (family === "dim" || family === "half" || majorSeventh) return false;
      s.seventh = 9;
      s.sixth = true;
      if (token === "69") s.tensions.push(14);
      return true;
    case "7":
      s.seventh = family === "half" ? 10 : seventh();
      return true;
    case "9":
      s.seventh = family === "half" ? 10 : seventh();
      s.tensions.push(14);
      return true;
    case "11":
      s.seventh = family === "half" ? 10 : seventh();
      s.implied.push(14);
      // In a dominant eleventh the eleventh replaces the third (a 9sus4 sound).
      if (family === "major" && !majorSeventh) s.third = 5;
      else s.tensions.push(17);
      return true;
    case "13":
      s.seventh = family === "half" ? 10 : seventh();
      s.implied.push(14);
      s.tensions.push(21);
      return true;
  }
  return false;
}

/** The chord's tones in root position, semitones above the root, ascending. */
export function rootPosition(s: ChordSpelling): number[] {
  const tones = [0, s.third, s.fifth, s.seventh, ...s.implied, ...s.tensions];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const t of tones) {
    if (t === undefined || seen.has(t % 12)) continue;
    seen.add(t % 12);
    out.push(t);
  }
  return out.sort((a, b) => a - b);
}

const pc = (x: number) => ((x % 12) + 12) % 12;

/** Distinct tones, first come first kept, at most `limit` (essential tones always kept). */
function chooseTones(
  s: ChordSpelling,
  count: number,
  colour: boolean,
): number[] {
  const essential: number[] = [0];
  if (s.third !== undefined) essential.push(s.third);
  const fillers: number[] = [];
  if (s.seventh !== undefined) {
    essential.push(s.seventh, ...s.tensions);
    if (s.fifth !== undefined)
      (s.alteredFifth ? essential : fillers).push(s.fifth);
  } else {
    if (s.fifth !== undefined) essential.push(s.fifth);
    essential.push(...s.tensions);
  }
  fillers.unshift(...s.implied);
  if (colour) fillers.push(...colourTones(s));
  const chosen: number[] = [];
  const add = (t: number) => {
    if (!chosen.some((c) => pc(c) === pc(t))) chosen.push(t);
  };
  essential.forEach(add);
  for (const t of fillers) if (chosen.length < count) add(t);
  // More than five tones of a chord do not fit one hand: leave the root to the bass.
  if (chosen.length > 5) chosen.shift();
  return chosen;
}

/** Tones that add colour to a chord without changing its function, best first. */
function colourTones(s: ChordSpelling): number[] {
  const has = (t: number) => s.tensions.some((x) => pc(x) === pc(t));
  if (s.third === undefined) return [];
  if (s.fifth === 6 && s.seventh === 10) return [17]; // half-diminished: the eleventh
  const alteredNinth = has(13) || has(15);
  if (s.seventh === 10 && s.third === 4 && alteredNinth)
    return has(20) ? [] : [21]; // altered dominant: the thirteenth
  return [14, s.seventh === 10 && s.third === 3 ? 17 : 21];
}

/** Each tone placed just above the one before it, starting from the first. */
function stack(tones: readonly number[]): number[] {
  const out: number[] = [];
  for (const t of tones) {
    const previous = out[out.length - 1];
    out.push(
      previous === undefined ? pc(t) : previous + 1 + pc(t - previous - 1),
    );
  }
  return out;
}

/** Every inversion of the tones in close position, doubled from the bottom up to `voices`. */
function inversions(tones: readonly number[], voices: number): number[][] {
  const order = [...tones].sort((a, b) => pc(a) - pc(b));
  return order.map((_, k) => {
    const v = stack([...order.slice(k), ...order.slice(0, k)]);
    const n = v.length;
    for (let i = 0; v.length < voices; i++)
      v.push(v[i % n]! + 12 * (1 + Math.floor(i / n)));
    return v;
  });
}

/**
 * Drop-2: the second voice from the top moves down an octave (unless that would double a
 * note already sounding, as in a power chord).
 */
function drop2(v: readonly number[]): number[] {
  if (v.length < 4) return [...v];
  const dropped = v[v.length - 2]! - 12;
  if (v.includes(dropped)) return [...v];
  return [...v.slice(0, -2), dropped, v[v.length - 1]!].sort((a, b) => a - b);
}

/** Puts each voicing's lowest note in the octave above the root, orders and dedupes. */
function ordered(voicings: number[][]): number[][] {
  const seen = new Set<string>();
  return voicings
    .map((v) => v.map((x) => x - 12 * Math.floor(v[0]! / 12)))
    .sort((a, b) => a[0]! - b[0]! || a[a.length - 1]! - b[b.length - 1]!)
    .filter((v) => {
      const key = v.join(" ");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Rootless left-hand tones: third, fifth (or 11, 13), seventh, ninth. */
function leftHandTones(
  s: ChordSpelling & { third: number; seventh: number },
): number[] {
  const find = (...ts: number[]) => s.tensions.find((t) => ts.includes(t));
  const fifth = find(21, 20, 18, 17) ?? s.fifth ?? 7;
  // A half-diminished chord keeps its root rather than the ninth.
  const ninth =
    find(13, 14, 15) ?? (s.fifth === 6 && s.seventh === 10 ? 0 : 14);
  const tones = [s.third, fifth, s.seventh, ninth];
  return tones.filter((t, i) => tones.findIndex((u) => pc(u) === pc(t)) === i);
}

type Style = (s: ChordSpelling) => number[][] | undefined;

const STYLES: Readonly<Record<string, Style>> = {
  ireal: (s) => ordered(inversions(chooseTones(s, 4, false), 4).map(drop2)),
  "ireal-ext": (s) =>
    ordered(inversions(chooseTones(s, 5, true), 5).map(drop2)),
  lefthand: (s) => {
    const { third, seventh } = s;
    if (seventh === undefined || third === undefined) return undefined;
    const tones = leftHandTones({ ...s, third, seventh });
    const from = (start: number) => {
      const rest = tones
        .filter((t) => t !== start)
        .sort((a, b) => pc(a - start) - pc(b - start));
      return stack([start, ...rest]);
    };
    return ordered([from(third), from(seventh)]);
  },
  triads: (s) => {
    // An altered dominant without a fifth takes its flat thirteenth (an augmented triad).
    const fifth = s.fifth ?? (s.tensions.includes(20) ? 8 : 7);
    const tones = [0, s.third, fifth].filter(
      (t): t is number => t !== undefined,
    );
    return ordered(inversions(tones, tones.length));
  },
  guidetones: (s) => {
    if (s.seventh === undefined || s.third === undefined) return undefined;
    return ordered([stack([s.third, s.seventh]), stack([s.seventh, s.third])]);
  },
  legacy: (s) => ordered(inversions(chooseTones(s, 4, false), 4)),
};

/** The names of the voicing styles (`ireal` is the default). */
export const voicingDictionaries: readonly string[] = Object.keys(STYLES);

/** One line on each voicing style, for the editor's help. */
export const VOICING_STYLE_HELP: Readonly<Record<string, string>> = {
  ireal:
    "four voices, root to seventh with the chord's tensions, in open drop-2 voicings",
  "ireal-ext":
    "five voices with an added colour tone (usually the ninth), in drop-2 voicings",
  lefthand:
    "rootless left-hand voicings of seventh and sixth chords: 3-5-7-9 or 7-9-3-5",
  triads: "the triad in close position: root position and both inversions",
  guidetones:
    "the third and seventh of seventh and sixth chords, either way up",
  legacy: "four voices in close position, every inversion",
};

/**
 * The voicings of a chord quality in a style, semitones above the root: undefined for an
 * unknown style or quality; a style that does not fit the chord gives its root position.
 */
export function styleVoicings(
  quality: string,
  style: string,
): number[][] | undefined {
  if (!Object.hasOwn(STYLES, style)) return undefined;
  const rule = STYLES[style]!;
  const spelling = parseQuality(quality);
  if (!spelling) return undefined;
  return rule(spelling) ?? [rootPosition(spelling)];
}

/** Chord qualities offered by the editor's completion (any parseable quality works). */
export const CHORD_SYMBOLS: readonly string[] = (
  " M ^ - m o + aug 2 5 6 69 7 9 11 13 ^7 M7 maj7 ^9 M9 maj9 ^13 M13 ^7#11 ^9#11 ^7#5 " +
  "-7 m7 min7 -6 m6 -69 -9 m9 -11 m11 -^7 m^7 mM7 -^9 m^9 -#5 -b6 madd9 -add9 " +
  "o7 dim dim7 h h7 h9 m7b5 -7b5 sus sus2 sus4 7sus 7sus4 9sus 13sus add9 " +
  "7b9 7#9 7#11 7b5 7#5 7b13 7alt 7b9b13 7b9#11 7#9#5 7b9#5 7#9b5 7b9b5 7#9#11 " +
  "9#11 9b5 9#5 13#11 13b9 13#9"
)
  .split(" ")
  .filter((q, i) => i === 0 || q !== "");
