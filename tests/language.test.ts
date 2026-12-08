// The rest of the language (src/core): notation builders, signals, the seeded random
// generator, notes, scales and chords, song(), samples() and the runner.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import * as language from "../src/core/language.ts";
import {
  cat,
  curve,
  euclid,
  note,
  perlin,
  rand,
  rest,
  samples,
  saw,
  seq,
  sine,
  song,
  sound,
  square,
  stack,
  tri,
  weight,
} from "../src/core/language.ts";
import { Notation } from "../src/core/builders.ts";
import { expand, Part } from "../src/core/part.ts";
import { EvaluationError, evaluate, isWalzerModule } from "../src/core/run.ts";
import { takeSamples } from "../src/core/samples.ts";
import {
  randAt,
  randsAt,
  smoothNoiseAt,
  streamSeed,
} from "../src/core/seeded.ts";
import { Signal } from "../src/core/signal.ts";
import {
  CHORDS,
  SCALES,
  SCALE_NAMES,
  VOICING_NAMES,
  invertVoicing,
  isNoteName,
  midi,
  midiOf,
  noteName,
  parseChord,
  parseScale,
  scaleNote,
  voiceChord,
} from "../src/core/theory.ts";
import { songCode } from "./helpers-v2.ts";

const round = (x: number) => Math.round(x * 1e6) / 1e6;
const pitches = (part: Part, bars = 1) =>
  expand(part, { bars, seed: 1, loop: true }).map((n) => n.values.note);

test("builders write notation: each is exactly the string it stands for", () => {
  assert.equal(String(seq(0, 2, 4)), "[0 2 4]");
  assert.equal(String(cat("c", "e")), "<c e>");
  assert.equal(String(stack("c3", "e3", "g3")), "[c3, e3, g3]");
  assert.equal(String(seq("a", rest, "b")), "[a ~ b]");
  assert.equal(String(seq("a", weight("b", 3))), "[a b@3]");
  assert.equal(String(seq("a").fast(2)), "[a]*2");
  assert.equal(String(cat(1, 2).slow(4)), "<1 2>/4");
  assert.equal(String(seq("a", "b").weight(2)), "[a b]@2");
  assert.equal(String(seq(1, 2).fast(2).weight(3)), "[1 2]*2@3");
  // An array is a sequence; a string of several steps becomes a group.
  assert.equal(String(seq([1, 2], 3)), "[[1 2] 3]");
  assert.equal(String(seq("a b", "c")), "[[a b] c]");
  assert.equal(String(seq("hh:3", "bd*2")), "[hh:3 [bd*2]]");
  assert.equal(String(cat(seq(0, 1), stack(2, 3))), "<[0 1] [2, 3]>");
  // euclid() is the string itself; among other items it becomes a group.
  assert.equal(euclid(3, 8), "x ~ ~ x ~ ~ x ~");
  // The third number turns the rhythm that many steps later.
  assert.equal(euclid(3, 8, 2), "x ~ x ~ ~ x ~ ~");
  assert.equal(euclid(2, 3), "x x ~");
  assert.equal(euclid(0, 2), "~ ~");
  assert.equal(String(seq(euclid(2, 3), "a")), "[[x x ~] a]");
  assert.ok(seq(1) instanceof Notation && rest instanceof Notation);
});

test("builders are read like the strings they stand for", () => {
  assert.deepEqual(
    pitches(note(seq(48, 50).fast(2))),
    pitches(note("[48 50]*2")),
  );
  assert.deepEqual(pitches(note(cat("c", "e")), 2), [48, 52]);
  assert.deepEqual(pitches(note(stack("c3", "e3", "g3"))), [48, 52, 55]);
  const roots = [36, 41];
  assert.deepEqual(
    pitches(note(cat(...roots.map((root) => seq(root, root + 7)))), 2),
    [36, 43, 41, 48],
  );
  const hits = (part: Part) =>
    expand(part, { bars: 1, seed: 1, loop: true }).map((n) => round(n.start));
  assert.deepEqual(hits(sound("bd").struct(euclid(3, 8))), [0, 0.375, 0.75]);
  assert.deepEqual(
    hits(sound("bd").struct(euclid(3, 8, 2))),
    hits(sound("bd(3,8,2)")),
  );
  assert.deepEqual(hits(sound("bd").struct(euclid(0, 4))), []);
});

test("builders refuse what is not notation", () => {
  assert.throws(() => seq(), /seq\(\) needs at least one item/);
  assert.throws(() => cat(), /cat\(\) needs at least one item/);
  assert.throws(() => seq(""), /items cannot be empty/);
  assert.throws(() => seq(NaN), /needs finite numbers/);
  assert.throws(() => seq({}), /numbers, strings, arrays or builders/);
  assert.throws(() => seq(1).fast(0), /fast\(\) needs a number above 0/);
  assert.throws(() => seq(1).slow(65), /at most 64/);
  assert.throws(() => weight("a", -1), /weight\(\) needs a number above 0/);
  assert.throws(
    () => seq(...Array.from({ length: 2049 }, () => 1)),
    /too many items/,
  );
  for (const [pulses, steps, rotation] of [
    [5, 4],
    [1, 0],
    [-1, 4],
    [1.5, 4],
    [1, 65],
    [1, 4, 0.5],
  ])
    assert.throws(
      () => euclid(pulses!, steps!, rotation),
      /whole numbers with 0 ≤ pulses ≤ steps ≤ 64/,
    );
});

test("signals: the four shapes, one round per bar", () => {
  const at = (signal: Signal, bars: number[]) =>
    bars.map((bar) => round(signal.at(bar)));
  assert.deepEqual(at(saw, [0, 0.25, 0.5, 1, 1.75]), [0, 0.25, 0.5, 0, 0.75]);
  assert.deepEqual(at(sine, [0, 0.25, 0.5, 0.75]), [0.5, 1, 0.5, 0]);
  assert.deepEqual(at(tri, [0, 0.25, 0.5, 0.75, 1]), [0, 0.5, 1, 0.5, 0]);
  assert.deepEqual(at(square, [0, 0.49, 0.5, 0.99, 1]), [0, 0, 1, 1, 0]);
  // Before the song starts they go on the same way.
  assert.deepEqual(at(saw, [-0.25]), [0.75]);
});

test("signals: range, exp, slow, fast, shift and map return new signals", () => {
  assert.equal(saw.range(200, 1000).at(0.5), 600);
  assert.equal(saw.range(1, -1).at(0.25), 0.5);
  assert.equal(round(saw.exp(100, 1600).at(0.5)), 400);
  assert.equal(saw.slow(4).at(2), 0.5);
  assert.equal(saw.fast(2).at(0.75), 0.5);
  assert.equal(saw.shift(0.25).at(0.5), 0.25);
  assert.equal(saw.shift(-0.25).at(0.5), 0.75);
  assert.equal(saw.map((v) => v * v).at(0.5), 0.25);
  assert.equal(saw.slow(2).range(0, 10).map(Math.round).at(1.1), 6);
  assert.equal(saw.at(0.5), 0.5, "the signal itself is unchanged");
  assert.throws(() => saw.slow(0), /slow\(\) needs a number above 0/);
  assert.throws(() => saw.fast(-1), /fast\(\) needs a number above 0/);
  assert.throws(() => saw.shift(NaN), /shift\(\) needs a number/);
  assert.throws(() => saw.range(0, "x" as never), /range\(\) needs a number/);
  assert.throws(() => saw.exp(0, 100), /two numbers above 0/);
  assert.throws(() => saw.map(3 as never), /map\(\) needs a function/);
});

test("signals: curve() eases through its points, one per bar, and holds its ends", () => {
  const fade = curve([0, 1, 0.5]);
  assert.deepEqual(
    [-1, 0, 0.5, 1, 1.5, 2, 9].map((bar) => round(fade.at(bar))),
    [0, 0, 0.5, 1, 0.75, 0.5, 0.5],
  );
  const early = fade.at(0.1);
  assert.ok(early > 0 && early < 0.1, "it starts gently");
  assert.equal(round(curve([0, 8]).slow(4).at(2)), 4);
  assert.throws(() => curve([1]), /2 to 1024 numbers/);
  assert.throws(() => curve([1, NaN]), /2 to 1024 numbers/);
  assert.throws(() => curve("0 1" as never), /2 to 1024 numbers/);
});

test("random signals: between 0 and 1, spread evenly, fixed by seed and stream", () => {
  const draws = Array.from({ length: 4000 }, (_, i) => rand.at(i / 16, 7));
  assert.ok(draws.every((v) => v >= 0 && v < 1));
  const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
  assert.ok(Math.abs(mean - 0.5) < 0.03, `mean ${mean}`);
  const tenths = Array.from({ length: 10 }, () => 0);
  for (const v of draws) tenths[Math.floor(v * 10)]!++;
  assert.ok(
    tenths.every((count) => count > 300 && count < 500),
    `tenths ${tenths}`,
  );
  // Neighbouring moments are unrelated.
  let rises = 0;
  for (let i = 1; i < draws.length; i++) if (draws[i]! > draws[i - 1]!) rises++;
  assert.ok(Math.abs(rises / draws.length - 0.5) < 0.05, `rises ${rises}`);
  assert.equal(rand.at(3.25, 7), rand.at(3.25, 7));
  assert.notEqual(rand.at(3.25, 7), rand.at(3.25, 8));
  assert.notEqual(rand.at(3.25, 7), rand.at(3.5, 7));
  assert.notEqual(rand.seed(1).at(3.25, 7), rand.seed(2).at(3.25, 7));
  assert.equal(rand.seed(1).at(3.25, 7), rand.seed(1).at(3.25, 7));
  const ranged = rand.range(0.3, 0.7).at(1.5, 2);
  assert.ok(ranged >= 0.3 && ranged < 0.7);
});

test("perlin moves smoothly between a new level every bar", () => {
  const steps = Array.from({ length: 801 }, (_, i) => perlin.at(i / 100, 5));
  assert.ok(steps.every((v) => v >= 0 && v <= 1));
  let largest = 0;
  for (let i = 1; i < steps.length; i++)
    largest = Math.max(largest, Math.abs(steps[i]! - steps[i - 1]!));
  assert.ok(largest < 0.03, `largest step ${largest}`);
  const levels = new Set(
    Array.from({ length: 8 }, (_, bar) => perlin.at(bar, 5)),
  );
  assert.equal(levels.size, 8);
  assert.equal(perlin.at(2.5, 5), perlin.at(2.5, 5));
  assert.notEqual(perlin.at(2.5, 5), perlin.at(2.5, 6));
});

test("the seeded generator is a pure function of time and seed", () => {
  assert.equal(randAt(1.5, 3), randAt(1.5, 3));
  assert.notEqual(randAt(1.5, 3), randAt(1.5, 4));
  const several = randsAt(1.5, 4, 3);
  assert.equal(several.length, 4);
  assert.equal(new Set(several).size, 4);
  assert.deepEqual(several, randsAt(1.5, 4, 3));
  assert.ok(several.every((v) => v >= 0 && v < 1));
  assert.deepEqual(randsAt(1.5, 0, 3), []);
  assert.equal(streamSeed(3, 1), streamSeed(3, 1));
  assert.notEqual(streamSeed(3, 1), streamSeed(3, 2));
  assert.notEqual(streamSeed(3, 1), streamSeed(4, 1));
  assert.ok(Number.isInteger(streamSeed(3, 1)) && streamSeed(3, 1) >= 0);
  assert.equal(smoothNoiseAt(2.25, 9), smoothNoiseAt(2.25, 9));
  // At whole numbers the noise is the level itself; halfway, between its neighbours.
  const [a, b, mid] = [
    smoothNoiseAt(2, 9),
    smoothNoiseAt(3, 9),
    smoothNoiseAt(2.5, 9),
  ];
  assert.ok(mid >= Math.min(a, b) && mid <= Math.max(a, b));
});

test("notes: names and MIDI numbers", () => {
  assert.deepEqual(
    [
      "c4",
      "c",
      "a4",
      "eb3",
      "f#2",
      "Bb1",
      "c-1",
      "g9",
      "cb4",
      "e#4",
      "c##4",
    ].map(midiOf),
    [60, 48, 69, 51, 42, 34, 0, 127, 59, 65, 62],
  );
  assert.deepEqual(["60", "61.5", "-3", ".5"].map(midiOf), [60, 61.5, -3, 0.5]);
  assert.equal(midiOf(72), 72);
  for (const bad of ["h", "", "c4 ", "4c", "x3", "do"])
    assert.equal(midiOf(bad), undefined, `"${bad}"`);
  assert.equal(midiOf(Infinity), undefined);
  assert.equal(midi("a3"), 57);
  assert.throws(() => midi("h3"), /"h3" is not a note/);
  assert.ok(isNoteName("Eb3") && isNoteName("c") && isNoteName("f#-1"));
  assert.ok(!isNoteName("60") && !isNoteName("bd") && !isNoteName(60));
  assert.deepEqual([60, 61, 48, 70, 0, 59.6].map(noteName), [
    "c4",
    "c#4",
    "c3",
    "bb4",
    "c-1",
    "c4",
  ]);
  for (let n = 0; n < 128; n++) assert.equal(midiOf(noteName(n)), n);
});

test("scales: every table entry, degrees above and below the octave", () => {
  const major = [0, 2, 4, 5, 7, 9, 11];
  assert.deepEqual(SCALES.major, major);
  assert.deepEqual(SCALES.minor, [0, 2, 3, 5, 7, 8, 10]);
  for (const [name, steps] of Object.entries(SCALES)) {
    assert.ok(steps.length >= 5 && steps.length <= 12, name);
    assert.equal(steps[0], 0, name);
    assert.deepEqual(
      [...steps],
      [...steps].sort((a, b) => a - b),
      name,
    );
    assert.ok(
      steps.every((s) => Number.isInteger(s) && s >= 0 && s < 12),
      name,
    );
    assert.equal(new Set(steps).size, steps.length, name);
    // One octave up is the same scale, 12 semitones higher.
    for (let d = -steps.length; d < steps.length; d++)
      assert.equal(
        scaleNote(d + steps.length, `C4:${name}`),
        scaleNote(d, `C4:${name}`) + 12,
        `${name} degree ${d}`,
      );
  }
  assert.deepEqual(
    [-7, -1, 0, 1, 6, 7, 8, 14].map((d) => scaleNote(d, "C4:major")),
    [48, 59, 60, 62, 71, 72, 74, 84],
  );
  assert.deepEqual(parseScale("A3:minor"), { root: 57, steps: SCALES.minor });
  assert.equal(parseScale("Eb:dorian").root, 51);
  assert.deepEqual(parseScale("C4"), { root: 60, steps: SCALES.major });
  assert.throws(
    () => parseScale("C4:blorp"),
    /Unknown scale "blorp"\. Scales are named as in docs\/API\.md: major, minor, dorian, harmonic minor, minor pentatonic and 105 more\./,
  );
  assert.throws(() => parseScale("X4:major"), /is not a note/);
});

test("scales: the whole of Tonal's dictionary, by name, alias and as one word", () => {
  assert.equal(SCALE_NAMES.length, 110);
  for (const name of SCALE_NAMES) assert.ok(SCALES[name], name);
  const steps = (key: string) => [...parseScale(key).steps];
  // The scales known by heart.
  assert.deepEqual(steps("C4:harmonic minor"), [0, 2, 3, 5, 7, 8, 11]);
  assert.deepEqual(steps("C4:melodic minor"), [0, 2, 3, 5, 7, 9, 11]);
  assert.deepEqual(steps("C4:major pentatonic"), [0, 2, 4, 7, 9]);
  assert.deepEqual(steps("C4:minor pentatonic"), [0, 3, 5, 7, 10]);
  assert.deepEqual(steps("C4:whole tone"), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(steps("C4:phrygian dominant"), [0, 1, 4, 5, 7, 8, 10]);
  assert.deepEqual(steps("C4:hungarian minor"), [0, 2, 3, 6, 7, 8, 11]);
  assert.deepEqual(steps("C4:hirajoshi"), [0, 2, 3, 7, 8]);
  assert.deepEqual(steps("C4:lydian #9"), [0, 3, 4, 6, 7, 9, 11]);
  // Other names for the same scale.
  for (const [alias, name] of [
    ["aeolian", "minor"],
    ["ionian", "major"],
    ["pentatonic", "major pentatonic"],
    ["blues", "minor blues"],
    ["spanish", "phrygian dominant"],
    ["dominant", "mixolydian"],
    // As one word, and in any case.
    ["harmonicMinor", "harmonic minor"],
    ["melodicMinor", "melodic minor"],
    ["minorPentatonic", "minor pentatonic"],
    ["wholeTone", "whole tone"],
    ["phrygianDominant", "phrygian dominant"],
    ["Harmonic Minor", "harmonic minor"],
    ["DORIAN", "dorian"],
  ] as const)
    assert.deepEqual(steps(`D3:${alias}`), steps(`D3:${name}`), alias);
  // Names of the language itself are not scales.
  for (const name of ["constructor", "toString", "__proto__", ""])
    assert.throws(() => parseScale(`C4:${name}`), /Unknown scale/, name);
  // In a song.
  assert.deepEqual(
    expand(language.degree("0 1 2 3 4").scale("A3:hirajoshi"), {
      bars: 1,
      seed: 1,
      loop: true,
    }).map((n) => n.values.note),
    [57, 59, 60, 64, 65],
  );
});

test("chords: every quality in the table is spelled from its root", () => {
  assert.deepEqual(CHORDS[""], [0, 4, 7]);
  assert.deepEqual(CHORDS.m, [0, 3, 7]);
  assert.deepEqual(CHORDS.maj7, [0, 4, 7, 11]);
  assert.deepEqual(CHORDS.m7, [0, 3, 7, 10]);
  assert.deepEqual(CHORDS["7"], [0, 4, 7, 10]);
  assert.deepEqual(CHORDS.dim, [0, 3, 6]);
  assert.deepEqual(CHORDS.sus4, [0, 5, 7]);
  for (const [quality, intervals] of Object.entries(CHORDS)) {
    assert.equal(intervals[0], 0, quality);
    assert.deepEqual(
      [...intervals],
      [...intervals].sort((a, b) => a - b),
      quality,
    );
    assert.equal(new Set(intervals).size, intervals.length, quality);
    assert.ok(intervals.length >= 2 && intervals.at(-1)! <= 24, quality);
    const parsed = parseChord(`F#${quality}`);
    assert.deepEqual(
      parsed,
      { root: 54, intervals, bass: null, quality },
      quality,
    );
    assert.deepEqual(parseChord(`F#2:${quality}`).root, 42, quality);
  }
  assert.deepEqual(parseChord("Bb"), {
    root: 58,
    intervals: CHORDS[""],
    bass: null,
    quality: "",
  });
  assert.deepEqual(parseChord("D/F#"), {
    root: 50,
    intervals: CHORDS[""],
    bass: 6,
    quality: "",
  });
  assert.equal(parseChord("Bbm7/Eb").quality, "m7");
  assert.equal(parseChord("C3:m7").quality, "m7");
  assert.deepEqual(parseChord("Am7/G").bass, 7);
  assert.throws(() => parseChord("H"), /Unknown chord "H"/);
  assert.throws(() => parseChord("c"), /Unknown chord "c"/);
  assert.throws(() => parseChord("Cwhat"), /Unknown chord "Cwhat"/);
  assert.throws(() => parseChord("C3:what"), /Unknown chord quality "what"/);
  assert.throws(() => parseChord("x3:m"), /is not a note/);
});

test("close voicings and the root mode keep every chord tone and sit where the anchor says", () => {
  const classes = (notes: number[]) =>
    [...new Set(notes.map((n) => n % 12))].sort();
  for (const symbol of ["C", "Am7", "F#maj7", "Bbm9", "G7", "Dsus4", "Edim"]) {
    const chord = parseChord(symbol);
    const tones = classes(chord.intervals.map((i) => chord.root + i));
    for (const anchor of [48, 55, 60, 67, 72]) {
      const low = voiceChord(chord, { anchor, mode: "below", name: "close" });
      assert.deepEqual(classes(low), tones, `${symbol} below ${anchor}`);
      assert.ok(
        low.at(-1)! <= anchor && low[0]! > anchor - 12,
        `${symbol} below ${anchor}`,
      );
      const high = voiceChord(chord, { anchor, mode: "above", name: "close" });
      assert.deepEqual(classes(high), tones, `${symbol} above ${anchor}`);
      assert.ok(
        high[0]! >= anchor && high.at(-1)! < anchor + 12,
        `${symbol} above ${anchor}`,
      );
      const rooted = voiceChord(chord, { anchor, mode: "root" });
      assert.equal(
        rooted[0]! % 12,
        chord.root % 12,
        `${symbol} root ${anchor}`,
      );
      assert.ok(rooted[0]! >= anchor && rooted[0]! < anchor + 12);
      assert.deepEqual(
        rooted.map((n) => n - rooted[0]!),
        [...chord.intervals],
      );
    }
  }
  assert.deepEqual(voiceChord(parseChord("C")), [48, 52, 55]);
  assert.deepEqual(voiceChord(parseChord("D/F#")), [42, 50, 54, 57]);
  // With a slash bass, "root" puts the bass lowest and the other tones over it.
  assert.deepEqual(
    voiceChord(parseChord("D/F#"), { anchor: 40, mode: "root" }),
    [42, 45, 50],
  );
  assert.deepEqual(
    voiceChord(parseChord("D/F#"), {
      anchor: 60,
      mode: "below",
      name: "close",
    }),
    [50, 54, 57],
  );
});

const C3 = 48,
  C5 = 72,
  C6 = 84;
const classesOf = (chord: ReturnType<typeof parseChord>) =>
  new Set(chord.intervals.map((i) => (chord.root + i) % 12));

test("a full voicing has the root at the bottom and three voices or more over it", () => {
  const spans: number[] = [];
  for (const quality of Object.keys(CHORDS))
    for (const root of ["C", "F#", "Bb"]) {
      const symbol = `${root}${quality}`;
      const chord = parseChord(symbol);
      const tones = classesOf(chord);
      const notes = voiceChord(chord, { anchor: C5, mode: "below" });
      assert.deepEqual(
        notes,
        [...notes].sort((a, b) => a - b),
        symbol,
      );
      assert.equal(new Set(notes).size, notes.length, symbol);
      // Four notes, or as many as a chord of five or six has: never fewer than close
      // position. Three where the two notes of a power chord have no room for a fourth.
      assert.ok(
        notes.length >= (tones.size > 2 ? Math.max(4, tones.size) : 3) &&
          notes.length <= Math.max(4, tones.size),
        `${symbol}: ${notes}`,
      );
      // Between f2 (the lowest root) and the anchor, c5, and a major sixth wide or more.
      assert.ok(
        notes[0]! >= C3 - 7 && notes.at(-1)! <= C5,
        `${symbol}: ${notes}`,
      );
      spans.push(notes.at(-1)! - notes[0]!);
      assert.ok(spans.at(-1)! >= 9, `${symbol}: ${notes}`);
      // The root alone between f2 and e3, the rest from g3 up.
      assert.equal(notes[0]! % 12, chord.root % 12, symbol);
      assert.ok(
        notes[0]! < C3 + 12 && notes[1]! >= C3 + 7,
        `${symbol}: ${notes}`,
      );
      // Only notes of the chord, the third (or what stands for it) and the seventh among them.
      for (const note of notes) assert.ok(tones.has(note % 12), symbol);
      for (const interval of chord.intervals)
        if ([2, 3, 4, 5, 10, 11].includes(interval))
          assert.ok(
            notes.some((n) => n % 12 === (chord.root + interval) % 12),
            `${symbol} keeps ${interval}`,
          );
    }
  // Wider than an octave on average: close position is narrower than one.
  assert.ok(spans.reduce((sum, span) => sum + span, 0) / spans.length > 12);
  assert.deepEqual(
    voiceChord(parseChord("Am7"), { anchor: C5, mode: "below" }),
    [45, 60, 64, 67],
  );
  assert.deepEqual(
    voiceChord(parseChord("C"), { anchor: C5, mode: "below", name: "full" }),
    [48, 64, 67, 72],
  );
  // A slash bass is left to the bass part.
  assert.deepEqual(
    voiceChord(parseChord("C/E"), { anchor: C5, mode: "below" }),
    [48, 64, 67, 72],
  );
});

test("voicings stay within two octaves of the anchor, out of the mud and the squeak", () => {
  const symbols = ["C", "Am7", "F#maj7", "Bbm9", "G7", "Dsus4", "Edim", "A13"];
  for (const name of ["full", "rootless", "drop2"] as const)
    for (const symbol of symbols) {
      const chord = parseChord(symbol);
      for (let anchor = 60; anchor <= 96; anchor++) {
        const what = `${name} ${symbol} at ${anchor}`;
        const low = voiceChord(chord, { anchor, mode: "below", name });
        assert.ok(low.length >= 3, what);
        assert.ok(low.at(-1)! <= anchor, `${what}: top ${low.at(-1)}`);
        assert.ok(
          // The root of a full voicing (also where another falls back to it) may lie a
          // fifth under the range.
          low[0]! >= Math.max(anchor - 24, C3) - 7,
          `${what}: bottom ${low[0]}`,
        );
        const high = voiceChord(chord, {
          anchor: anchor - 24,
          mode: "above",
          name,
        });
        assert.ok(high.length >= 3, what);
        assert.ok(high[0]! >= anchor - 24, `${what}: bottom ${high[0]}`);
        assert.ok(
          high.at(-1)! <= Math.min(anchor, Math.max(anchor - 12, C6)),
          `${what}: top ${high.at(-1)}`,
        );
      }
    }
  // An anchor under c4 leaves one octave: the chord is in close position there, as it
  // is wherever Tonal has no voicing for it.
  for (const name of ["full", "rootless", "drop2"] as const)
    assert.deepEqual(
      voiceChord(parseChord("Dm7"), { anchor: 36, mode: "below", name }),
      [26, 29, 33, 36],
      name,
    );
});

test("the named voicings: rootless, drop2 and close", () => {
  const voiced = (symbol: string, name: "rootless" | "drop2" | "close") =>
    voiceChord(parseChord(symbol), { anchor: C5, mode: "below", name });
  // Rootless: the third, fifth, seventh and ninth of a seventh chord, without its root.
  assert.deepEqual(voiced("Dm7", "rootless"), [53, 57, 60, 64]);
  for (const symbol of [
    "Dm7",
    "G7",
    "Cmaj7",
    "F#m7",
    "Bb7",
    "Ebmaj7",
    "Am9",
    "D13",
  ]) {
    const chord = parseChord(symbol);
    const notes = voiced(symbol, "rootless");
    assert.equal(notes.length, 4, symbol);
    assert.ok(
      notes[0]! >= C3 + 2 && notes.at(-1)! <= C5,
      `${symbol}: ${notes}`,
    );
    assert.ok(
      !notes.some((n) => n % 12 === chord.root % 12),
      `${symbol}: ${notes}`,
    );
    for (const interval of [3, 4, 10, 11])
      if (chord.intervals.includes(interval))
        assert.ok(
          notes.some((n) => n % 12 === (chord.root + interval) % 12),
          `${symbol} keeps ${interval}`,
        );
  }
  // The note a symbol names stays: where the rootless voicing would swap the #9 of C7#9
  // for another, the chord is voiced "full".
  assert.ok(voiced("C7#9", "rootless").some((n) => n % 12 === 3));
  assert.ok(voiced("C7#11", "rootless").some((n) => n % 12 === 6));
  // A triad has no rootless voicing: it gets four voices of its own notes.
  assert.deepEqual(
    voiced("C", "rootless").map((n) => n % 12),
    [0, 4, 7, 0],
  );
  // Drop 2: the second voice from the top of a close voicing, an octave lower.
  assert.deepEqual(voiced("Cmaj7", "drop2"), [48, 55, 59, 64]);
  for (const symbol of ["Dm7", "G7", "F#m7b5", "Bb6", "Ebmaj7"]) {
    const notes = voiced(symbol, "drop2");
    assert.equal(notes.length, 4, symbol);
    const span = notes.at(-1)! - notes[0]!;
    assert.ok(span > 12 && span < 24, `${symbol}: ${notes}`);
    for (const note of notes)
      assert.ok(classesOf(parseChord(symbol)).has(note % 12), symbol);
  }
  assert.deepEqual(voiced("Am7", "close"), [64, 67, 69, 72]);
  assert.deepEqual(VOICING_NAMES, ["full", "rootless", "drop2", "close"]);
});

test("a voicing moves as little as it can from the one before", () => {
  const lead = (symbols: string[], name?: "full" | "rootless" | "drop2") => {
    let previous: number[] | undefined;
    return symbols.map(
      (symbol) =>
        (previous = voiceChord(parseChord(symbol), {
          anchor: C5,
          mode: "below",
          name,
          previous,
        })),
    );
  };
  const top = (notes: number[]) => notes.at(-1)!;
  for (const name of ["full", "rootless", "drop2"] as const)
    for (const changes of [
      "Dm7 G7 Cmaj7 Am7",
      "Cm7 Abmaj7 Fm7 G7",
      "C Am F G",
      "Em7 Cmaj7 Gmaj7 Dsus2",
      "F#m7 B7 Emaj7 C#m7",
    ]) {
      const voicings = lead(changes.split(" "), name);
      for (let i = 1; i < voicings.length; i++) {
        const what = `${name} ${changes}: chord ${i}`;
        const led = voicings[i]!;
        assert.ok(led[0]! >= C3 - 7 && top(led) <= C5, what);
        // The top note moves a fourth at the most; by itself the chord may sit further off.
        assert.ok(Math.abs(top(led) - top(voicings[i - 1]!)) <= 5, what);
      }
    }
  // The same chord again keeps its voicing.
  const twice = lead(["Dm7", "Dm7"]);
  assert.deepEqual(twice[1], twice[0]);
  // Led from a high voicing and from a low one, a chord ends up near each.
  const chord = parseChord("G7");
  const after = (previous: number[]) =>
    voiceChord(chord, { anchor: C5, mode: "below", name: "drop2", previous });
  assert.ok(top(after([57, 64, 67, 72])) > top(after([50, 57, 60, 65])));
});

test("invertVoicing() moves every voice along the chord", () => {
  assert.deepEqual(invertVoicing([60, 64, 67], 1), [64, 67, 72]);
  assert.deepEqual(invertVoicing([60, 64, 67], 2), [67, 72, 76]);
  assert.deepEqual(invertVoicing([60, 64, 67], -1), [55, 60, 64]);
  assert.deepEqual(invertVoicing([60, 64, 67], 0), [60, 64, 67]);
  assert.deepEqual(invertVoicing([48, 59, 64, 67], 1), [52, 60, 67, 71]);
  assert.deepEqual(invertVoicing([], 2), []);
});

test("song(): defaults, settings and their limits", () => {
  const kick = sound("bd*4");
  const made = song({}, { kick });
  assert.deepEqual(
    [made.bpm, made.bars, made.title, made.seed, made.tail, made.loop],
    [120, 8, "", 1, 0, true],
  );
  assert.equal(made.master, undefined);
  assert.equal(made.maxPolyphony, undefined);
  assert.deepEqual(made.tracks, [{ name: "kick", part: kick }]);
  const set = song(
    {
      title: "Test",
      bpm: 90,
      bars: 2.5,
      seed: 7.9,
      tail: 2,
      loop: false,
      polyphony: 12.4,
      master: { gain: 0.5, compressor: { ratio: 4 } },
    },
    { kick },
  );
  assert.deepEqual(
    [
      set.title,
      set.bpm,
      set.bars,
      set.seed,
      set.tail,
      set.loop,
      set.maxPolyphony,
    ],
    ["Test", 90, 2.5, 7, 2, false, 12],
  );
  assert.equal(set.master?.gain, 0.5);
  assert.equal(set.master?.limiter, "soft");
  assert.equal(set.master?.compressor?.ratio, 4);
  assert.equal(set.master?.compressor?.threshold, -3);
  assert.equal(
    song({ master: { compressor: false } }, { kick }).master?.compressor,
    undefined,
  );
  const refused: [object, RegExp][] = [
    [{ bpm: 10 }, /bpm/],
    [{ bpm: 1000 }, /bpm/],
    [{ bpm: "120" }, /bpm/],
    [{ bars: 0 }, /bars/],
    [{ bars: 2000 }, /bars/],
    [{ seed: -1 }, /seed/],
    [{ tail: 16 }, /tail/],
    [{ polyphony: 0 }, /polyphony/],
    [{ title: 3 }, /title is text/],
    [{ title: "x".repeat(201) }, /title is text/],
    [{ master: 3 }, /Master settings must be an object/],
    [{ master: { limiter: "loud" } }, /"soft", "hard" or "none"/],
    [{ master: { gain: 5 } }, /Master gain/],
    [{ master: { ceiling: 1 } }, /Master ceiling/],
    [{ master: { compressor: 3 } }, /Compressor settings/],
    [{ master: { compressor: { ratio: 0 } } }, /Compressor ratio/],
    [{ each: 3 }, /each must be a function/],
    [{ each: () => 3 }, /must return the track/],
  ];
  for (const [options, message] of refused)
    assert.throws(
      () => song(options as never, { kick }),
      message,
      JSON.stringify(options),
    );
  assert.throws(() => song(3 as never, { kick }), /options must be an object/);
});

test("song(): an option it does not have is a mistake, not ignored", () => {
  const a = sound("bd");
  assert.throws(
    () => song({ cpm: 30 } as never, { a }),
    /takes the tempo as bpm \(beats per minute\), not "cpm"/,
  );
  assert.throws(
    () => song({ bmp: 100 } as never, { a }),
    /song\(\) has no option "bmp"\. Its options are title, bpm, bars/,
  );
  assert.throws(
    () => song({ master: { volume: 1 } } as never, { a }),
    /The master has no setting "volume"/,
  );
  // Every documented option is taken.
  const made = song(
    {
      title: "t",
      bpm: 100,
      bars: 2,
      seed: 3,
      loop: false,
      tail: 1,
      polyphony: 8,
      each: (track) => track.gain(0.5),
      master: {
        gain: 1,
        dc: 5,
        limiter: "soft",
        ceiling: 0,
        compressor: false,
      },
    },
    { a },
  );
  assert.deepEqual([made.bpm, made.bars, made.seed], [100, 2, 3]);
});

test("song(): tracks by name, intensity groups from the lowest up, each", () => {
  const [kick, bass, lead, pad] = [
    sound("bd"),
    note("c2"),
    note("c5"),
    note("c4"),
  ];
  const made = song({}, { 0.8: { lead }, kick, 0.25: { bass, pad } });
  assert.deepEqual(
    made.tracks.map((t) => [t.name, t.intensity]),
    [
      ["kick", undefined],
      ["bass", 0.25],
      ["pad", 0.25],
      ["lead", 0.8],
    ],
  );
  // Whole-number keys are groups too: JavaScript lists them first, the order still holds.
  assert.deepEqual(
    song({}, { kick, 1: { lead }, 0: { bass } }).tracks.map((t) => [
      t.name,
      t.intensity,
    ]),
    [
      ["kick", undefined],
      ["bass", 0],
      ["lead", 1],
    ],
  );
  const wet = song(
    { each: (track) => track.room(0.2) },
    { kick, 0.5: { bass } },
  );
  for (const track of wet.tracks)
    assert.equal(
      expand(track.part, { bars: 1, seed: 1, loop: true })[0]!.values.room,
      0.2,
      track.name,
    );
  const refused: [unknown, RegExp][] = [
    [{}, /at least one track/],
    [undefined, /Use song\(options, \{/],
    [[kick], /Use song\(options, \{/],
    [{ kick: "bd*4" }, /Track "kick" must be a part/],
    [{ kick: undefined }, /Track "kick" must be a part/],
    [{ kick, 0.5: { kick } }, /"kick" appears more than once/],
    [{ 0.5: {} }, /needs at least one track/],
    [{ 2: { kick } }, /Intensity group "2" must be a number from 0 to 1/],
    [{ loud: { kick } }, /Intensity group "loud"/],
    [
      { 0.5: { kick }, "0.50": { bass } },
      /Intensity 0.5 is written more than once/,
    ],
    [{ 0.5: { kick: 3 } }, /Track "kick" must be a part/],
    [{ ["x".repeat(61)]: kick }, /1 to 60 characters/],
    [{ " ": kick }, /1 to 60 characters/],
  ];
  for (const [tracks, message] of refused)
    assert.throws(() => song({}, tracks as never), message, String(message));
});

test("samples(): maps, addresses and repositories, taken by the next song", () => {
  takeSamples();
  samples(
    {
      thud: "thud.wav",
      hats: ["a.wav", "b.wav"],
      keys: { c3: "k3.wav", c4: "k4.wav" },
    },
    "https://example.com/sounds",
  );
  samples("https://example.com/kit/");
  samples("https://example.com/kit/map.json", { overwrite: false });
  samples("github:someone/kit");
  samples("github:someone/kit/dev");
  samples("ftp://nope");
  samples(undefined);
  const made = song({}, { a: sound("thud") });
  const [map, folder, file, repo, branch] = made.samples;
  assert.equal(made.samples.length, 5);
  assert.ok(map?.kind === "map");
  assert.equal(map.base, "https://example.com/sounds/");
  assert.deepEqual(map.sounds.thud, [
    { url: "https://example.com/sounds/thud.wav" },
  ]);
  assert.deepEqual(
    map.sounds.hats?.map((f) => f.url),
    ["https://example.com/sounds/a.wav", "https://example.com/sounds/b.wav"],
  );
  assert.deepEqual(
    map.sounds.keys?.map((f) => f.note),
    [48, 60],
  );
  assert.ok(folder?.kind === "url" && file?.kind === "url");
  assert.equal(folder.manifest, "https://example.com/kit/strudel.json");
  assert.equal(folder.base, "https://example.com/kit/");
  assert.equal(file.manifest, "https://example.com/kit/map.json");
  // What follows the path stays on the map's address and off the folder's.
  samples("https://example.com/kit/map.json?token=demo");
  samples("https://example.com/kit?token=demo");
  const [signed, signedFolder] = song({}, { a: sound("thud") }).samples;
  assert.ok(signed?.kind === "url" && signedFolder?.kind === "url");
  assert.equal(signed.manifest, "https://example.com/kit/map.json?token=demo");
  assert.equal(signed.base, "https://example.com/kit/");
  assert.equal(
    signedFolder.manifest,
    "https://example.com/kit/strudel.json?token=demo",
  );
  assert.equal(signedFolder.base, "https://example.com/kit/");
  assert.equal(file.overwrite, false);
  assert.equal(folder.overwrite, undefined);
  assert.ok(repo?.kind === "github" && branch?.kind === "github");
  assert.deepEqual(
    [repo.user, repo.repo, repo.branch],
    ["someone", "kit", "main"],
  );
  assert.equal(branch.branch, "dev");
  assert.equal(
    repo.manifest,
    "https://raw.githubusercontent.com/someone/kit/main/strudel.json",
  );
  assert.equal(made.warnings.length, 2);
  assert.match(
    made.warnings[0]!,
    /only github:user\/repo, URLs and sample maps/,
  );
  assert.match(made.warnings[1]!, /needs a source/);
  // The next song starts with none; one that fails keeps none for the song after it.
  assert.deepEqual(song({}, { a: sound("thud") }).samples, []);
  samples({ x: "x.wav" });
  assert.throws(() => song({ bpm: 0 }, { a: sound("x") }));
  assert.deepEqual(song({}, { a: sound("x") }).samples, []);
});

test("the runner: a song module as text, with or without its import line", () => {
  const withImport = `import { sound, song } from "walzerjs";\n\nconst kick = sound("bd*4");\nexport default song({ bpm: 100, bars: 2 }, { kick });\n`;
  const program = evaluate(withImport);
  assert.deepEqual([program.bpm, program.bars], [100, 2]);
  assert.deepEqual(
    program.tracks.map((t) => t.name),
    ["kick"],
  );
  assert.equal(program.source, withImport);
  const bare = evaluate(
    `const kick = sound("bd*4");\nexport default song({}, { kick });`,
  );
  assert.equal(bare.tracks.length, 1);
  // Named exports and its own names are fine, also over a built-in one.
  const own = evaluate(
    `export const rest = note("c");\nconst sine = 3;\nexport default song({ bars: sine }, { rest });`,
  );
  assert.equal(own.bars, 3);
  // Imports may rename what they take, as in any module.
  const renamed = evaluate(
    `import {\n  sound as drums,\n  song as make,\n  note,\n} from "walzerjs";\nimport * as walzer from "walzerjs";\nexport default make({ bars: 1 }, { a: drums("bd"), b: note("c"), c: walzer.sound("hh") });`,
  );
  assert.deepEqual(
    renamed.tracks.map((t) => t.name),
    ["a", "b", "c"],
  );
  // A comment between `export` and `default` is no obstacle.
  assert.equal(
    evaluate(
      `export /* the song */ default song({ bars: 2 }, { a: sound("bd") });`,
    ).bars,
    2,
  );
  assert.ok(isWalzerModule("walzerjs") && isWalzerModule("walzerjs/render"));
  assert.ok(!isWalzerModule("walzerjs2") && !isWalzerModule("./walzerjs"));
});

test("the runner reports errors with their line", () => {
  const fails = (code: string, message: RegExp, line?: number) =>
    assert.throws(
      () => evaluate(code),
      (error: unknown) => {
        assert.ok(error instanceof EvaluationError, String(error));
        assert.match(error.message, message);
        if (line !== undefined) assert.equal(error.line, line, error.message);
        return true;
      },
      code,
    );
  fails(`const kick = sound("bd*4");`, /The song is missing/);
  fails(
    songCode(`a: sound("bd")`) + "\n" + songCode(`a: sound("bd")`),
    /call song\(\) once/,
    2,
  );
  fails(
    `import fs from "node:fs";\n${songCode(`a: sound("bd")`)}`,
    /Only walzerjs can be imported here, not "node:fs"/,
    1,
  );
  fails(`\n\nexport default song({}, { a: sound("bd" });`, /./, 3);
  fails(
    `const a = 1;\nnope();\n${songCode(`a: sound("bd")`)}`,
    /nope is not defined/,
    2,
  );
  fails(
    `\nexport default song({}, { a: note("c [e") });`,
    /"\]" is missing/,
    2,
  );
  fails(`\n\nexport default song({ bpm: 5 }, { a: note("c") });`, /bpm/, 3);
  fails("x".repeat(100_001), /exceeds 100,000 characters/);
  assert.throws(
    () => evaluate("x".repeat(50), { maxLength: 10 }),
    /exceeds 10 characters/,
  );
  // A runtime error names its column in the source, whatever strings stand before it.
  for (const line of [
    `const x = "abcdefghijk"; nope();`,
    `const x = sound("bd"), y = \`a b\`; const z = "q";   nope();`,
    `  nope("a", "b");`,
  ])
    try {
      evaluate(`const first = 1;\n${line}`);
      assert.fail("no error");
    } catch (error) {
      assert.ok(error instanceof EvaluationError);
      assert.deepEqual(
        [error.line, error.column],
        [2, line.indexOf("nope") + 1],
        line,
      );
    }
  // A notation error points at the character, inside the string.
  const code = `export default song({}, { a: note("c3 e3 ]") });`;
  try {
    evaluate(code);
    assert.fail("no error");
  } catch (error) {
    assert.ok(error instanceof EvaluationError);
    assert.equal(error.offset, code.indexOf("]"));
    assert.equal(error.column, code.indexOf("]") + 1);
  }
});

test("a song cannot reach outside the language by accident", () => {
  // What a song sees are the language's names; nothing of the page or of Node.
  const program = evaluate(
    `const seen = [typeof song, typeof note, typeof sine, typeof rest].join();\nexport default song({ title: seen }, { a: note("c") });`,
  );
  assert.equal(program.title, "function,function,object,object");
  assert.throws(
    () => evaluate(`export default song({}, { a: s("bd") });`),
    /s is not defined/,
  );
  assert.throws(
    () => evaluate(`export default song({}, { a: n("0") });`),
    /n is not defined/,
  );
});

test("the language and the library: verbose names only", () => {
  assert.deepEqual(Object.keys(language).sort(), [
    "cat",
    "chord",
    "curve",
    "degree",
    "euclid",
    "note",
    "perlin",
    "rand",
    "rest",
    "samples",
    "saw",
    "seq",
    "sine",
    "song",
    "sound",
    "square",
    "stack",
    "tri",
    "weight",
  ]);
  for (const name of Object.keys(language))
    assert.equal(
      (library as Record<string, unknown>)[name],
      (language as Record<string, unknown>)[name],
      name,
    );
  for (const name of Object.keys(library))
    assert.ok(name.length > 1, `"${name}" is a one-letter name`);
  const methods = Object.getOwnPropertyNames(Part.prototype);
  assert.ok(methods.length > 60);
  for (const name of methods)
    assert.ok(name.length > 1, `.${name}() is a one-letter name`);
  for (const name of Object.getOwnPropertyNames(Signal.prototype))
    assert.ok(name.length > 1, `signal .${name}()`);
  for (const name of [
    "Part",
    "Signal",
    "Notation",
    "NotationError",
    "evaluate",
    "EvaluationError",
    "compileProgram",
    "validateScore",
    "CompileError",
    "Player",
    "play",
    "expand",
  ])
    assert.ok(name in library, name);
});
