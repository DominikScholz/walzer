// Parts (src/core/part.ts): what the starters and every method do to the notes of a
// track, bar by bar, before the score compiler sees them.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chord,
  degree,
  note,
  rand,
  saw,
  seq,
  sound,
  stack,
} from "../src/core/language.ts";
import {
  Part,
  barWindows,
  expand,
  partWindows,
  type PartNote,
} from "../src/core/part.ts";
import { invertVoicing } from "../src/core/theory.ts";

const round = (x: number) => Math.round(x * 1e6) / 1e6;
const notes = (part: Part, bars = 1, seed = 1, loop = true) =>
  expand(part, { bars, seed, loop });
/** [start, length, pitch or sound] of every note. */
const brief = (part: Part, bars = 1) =>
  notes(part, bars).map((n) => [
    round(n.start),
    round(n.length),
    n.values.note ?? n.values.sound,
  ]);
const pitches = (part: Part, bars = 1) =>
  notes(part, bars).map((n) => n.values.note);
const starts = (part: Part, bars = 1, seed = 1, loop = true) =>
  notes(part, bars, seed, loop).map((n) => round(n.start));
const values = (list: PartNote[], key: string) =>
  list.map((n) => n.values[key]);

test("the four starters: pitches, sounds, scale degrees, chords", () => {
  assert.deepEqual(brief(note("c3 e3 [g3 c4]")), [
    [0, round(1 / 3), 48],
    [round(1 / 3), round(1 / 3), 52],
    [round(2 / 3), round(1 / 6), 55],
    [round(5 / 6), round(1 / 6), 60],
  ]);
  assert.deepEqual(pitches(note("60 61.5 c")), [60, 61.5, 48]);
  assert.deepEqual(pitches(note(72)), [72]);
  assert.deepEqual(brief(sound("kick ~ snare ~")), [
    [0, 0.25, "kick"],
    [0.5, 0.25, "snare"],
  ]);
  assert.deepEqual(pitches(degree("0 2 4")), [60, 64, 67]);
  assert.deepEqual(pitches(degree(7)), [72]);
  assert.deepEqual(pitches(chord("C")), [48, 52, 55]);
  // A part of sounds has no pitch; a part of notes no sound.
  assert.equal(notes(sound("bd"))[0]!.values.note, undefined);
  assert.equal(notes(note("c"))[0]!.values.sound, undefined);
  assert.throws(() => notes(note("c h")), /"h" is not a note/);
  assert.throws(() => notes(degree("0 x")), /degree\(\) takes whole numbers/);
  assert.throws(() => notes(chord("Cfoo")), /Unknown chord "Cfoo"/);
  assert.throws(
    () => sound({} as unknown as string),
    /sound\(\) takes a notation string/,
  );
});

test("a sound's variant: name:2 in the string, or .variant()", () => {
  const [a, b] = notes(sound("hh:3 hh"));
  assert.deepEqual([a!.values.sound, a!.values.variant], ["hh", 3]);
  assert.deepEqual([b!.values.sound, b!.values.variant], ["hh", undefined]);
  assert.deepEqual(
    values(notes(sound("hh*2").variant("1 4")), "variant"),
    [1, 4],
  );
  // What the string says wins over the method.
  assert.equal(notes(sound("hh:2").variant(5))[0]!.values.variant, 2);
  assert.throws(() => notes(sound("hh:x")), /"name" or "name:2"/);
  assert.throws(() => notes(sound("hh:1:2")), /"name" or "name:2"/);
});

test(".sound() names what a part of notes plays, and may change by bar", () => {
  assert.deepEqual(values(notes(note("c e").sound("sawtooth")), "sound"), [
    "sawtooth",
    "sawtooth",
  ]);
  assert.deepEqual(
    values(notes(note("c").sound("<sine square>"), 2), "sound"),
    ["sine", "square"],
  );
  // On a part of sounds it replaces the written one.
  assert.deepEqual(values(notes(sound("bd sd").sound("cp")), "sound"), [
    "cp",
    "cp",
  ]);
});

test(".fast() and .slow() change how many rounds fit a bar", () => {
  assert.deepEqual(brief(note("c d").fast(2)), [
    [0, 0.25, 48],
    [0.25, 0.25, 50],
    [0.5, 0.25, 48],
    [0.75, 0.25, 50],
  ]);
  assert.deepEqual(brief(note("c d").slow(2), 2), [
    [0, 1, 48],
    [1, 1, 50],
  ]);
  assert.deepEqual(starts(note("<c d>").fast(2), 1), [0, 0.5]);
  assert.deepEqual(brief(note("c d").fast(2).slow(2)), [
    [0, 0.5, 48],
    [0.5, 0.5, 50],
  ]);
  assert.throws(() => note("c").fast(0), /fast\(\) must be between/);
  assert.throws(() => note("c").slow(1000), /slow\(\) must be between/);
});

test(".late() and .early() move the notes; a loop wraps them, a one-shot drops them", () => {
  assert.deepEqual(starts(note("c d").late(0.25)), [0.25, 0.75]);
  assert.deepEqual(starts(note("c d").early(0.25)), [0.25, 0.75]);
  assert.deepEqual(starts(note("c d").late(0.75)), [0.25, 0.75]);
  assert.deepEqual(starts(note("c d").early(0.25), 1, 1, false), [0.25]);
  assert.deepEqual(starts(note("c d").late(0.75), 1, 1, false), [0.75]);
  assert.deepEqual(starts(note("c").late(1), 3), [0, 1, 2]);
  assert.throws(() => note("c").late(Infinity), /late\(\) must be between/);
  // A note moved to a hair before the loop's end starts the loop.
  const hair = note("c4").late(1 - 5e-8);
  assert.deepEqual(starts(hair), [0]);
  assert.deepEqual(starts(hair.during("0-1")), [0]);
  // It counts as the first bar for .every(), not as one past the last.
  assert.deepEqual(
    pitches(
      hair.every(2, (p) => p.add(12)),
      2,
    ),
    [60, 72],
  );
});

test(".swing() delays the second half of each slice of the bar", () => {
  const eighths = sound("hh*8");
  assert.deepEqual(
    starts(eighths.swing(0.5)),
    [0, 0.1875, 0.25, 0.4375, 0.5, 0.6875, 0.75, 0.9375],
  );
  // Two slices: the second half of each half bar.
  assert.deepEqual(starts(sound("hh*4").swing(0.5, 2)), [0, 0.375, 0.5, 0.875]);
  // A full swing lands on the next slice; the last one wraps in a loop.
  assert.deepEqual(starts(sound("hh*4").swing(1, 2)), [0, 0, 0.5, 0.5]);
  assert.deepEqual(starts(eighths.swing(0)), starts(eighths));
  assert.throws(() => eighths.swing(2), /swing\(\) must be between 0 and 1/);
  assert.throws(() => eighths.swing(0.5, 0), /1 to 64 parts/);
});

test(".during() keeps a part to its bars", () => {
  assert.deepEqual(starts(sound("bd").during("2-4"), 6), [2, 3]);
  assert.deepEqual(starts(sound("bd").during("0-1 4-6"), 6), [0, 4, 5]);
  assert.deepEqual(starts(sound("bd*2").during("1.5-2.5"), 4), [1.5, 2]);
  assert.deepEqual(
    starts(
      sound("bd").during([
        [0, 1],
        [3, 4],
      ]),
      4,
    ),
    [0, 3],
  );
  // The last call wins.
  assert.deepEqual(starts(sound("bd").during("0-1").during("2-3"), 4), [2]);
  // A note moved by .late() is kept by where it ends up.
  assert.deepEqual(starts(sound("bd").late(0.5).during("1-2"), 4), [1.5]);
  // Layers keep their own bars.
  assert.deepEqual(
    brief(stack(sound("bd").during("0-1"), sound("sd").during("1-2")), 2),
    [
      [0, 1, "bd"],
      [1, 1, "sd"],
    ],
  );
});

test("bar windows are read, merged and checked", () => {
  assert.deepEqual(barWindows("0-4 6-8"), [
    [0, 4],
    [6, 8],
  ]);
  assert.deepEqual(barWindows("6-8, 0-4"), [
    [0, 4],
    [6, 8],
  ]);
  assert.deepEqual(barWindows("0-2 2-4 3-5"), [[0, 5]]);
  assert.deepEqual(barWindows(".5-1.5"), [[0.5, 1.5]]);
  assert.throws(() => barWindows("4-2"), /0 <= start < end; got 4-2/);
  assert.throws(() => barWindows("2-2"), /0 <= start < end/);
  assert.throws(() => barWindows("a-b"), /look like "0-4 6-8"/);
  assert.throws(() => barWindows(""), /at least one window/);
  assert.throws(
    () =>
      barWindows(
        Array.from({ length: 33 }, (_, i) => `${i * 2}-${i * 2 + 1}`).join(" "),
      ),
    /at most 32 windows/,
  );
  assert.throws(
    () => barWindows(3 as unknown as string),
    /takes windows such as/,
  );
  assert.deepEqual(partWindows(sound("bd").during("0-2")), [[0, 2]]);
  assert.equal(partWindows(sound("bd")), undefined);
  assert.equal(
    partWindows(stack(sound("bd").during("0-2"), sound("sd").during("1-2"))),
    undefined,
  );
});

test(".struct() takes the rhythm from a string", () => {
  assert.deepEqual(brief(note("c e").struct("x ~ x x")), [
    [0, 0.25, 48],
    [0.5, 0.25, 52],
    [0.75, 0.25, 52],
  ]);
  // Notes that sound together all follow the rhythm.
  assert.deepEqual(brief(note("[c, g]").struct("x x")), [
    [0, 0.5, 48],
    [0, 0.5, 55],
    [0.5, 0.5, 48],
    [0.5, 0.5, 55],
  ]);
  assert.deepEqual(starts(sound("bd").struct("x(3,8)")), [0, 0.375, 0.75]);
  assert.deepEqual(starts(sound("bd").struct("1 0 1 f")), [0, 0.5]);
  // Nothing plays where the part rests.
  assert.deepEqual(starts(sound("bd ~").struct("x*4")), [0, 0.25]);
  assert.deepEqual(
    starts(sound("bd").struct(seq("x", "~", "x", "~"))),
    [0, 0.5],
  );
});

test(".arp() plays the notes that sound together one after the other", () => {
  assert.deepEqual(brief(chord("C").arp("0 1 2 1")), [
    [0, 0.25, 48],
    [0.25, 0.25, 52],
    [0.5, 0.25, 55],
    [0.75, 0.25, 52],
  ]);
  // The numbers wrap around, also below zero.
  assert.deepEqual(pitches(chord("C").arp("3 4 -1")), [48, 52, 55]);
  assert.deepEqual(pitches(chord("<C Am>").arp("0 2"), 2), [48, 55, 57, 64]);
  assert.deepEqual(pitches(note("[c, e, g, b]").arp("0..3")), [48, 52, 55, 59]);
  assert.throws(
    () => notes(chord("C").arp("0 x")),
    /arp\(\) picks with whole numbers, not "x"/,
  );
});

test(".mask(), .ply() and .rev()", () => {
  assert.deepEqual(starts(sound("hh*4").mask("1 0 1 1")), [0, 0.5, 0.75]);
  assert.deepEqual(starts(sound("hh*2").mask("<1 0>"), 2), [0, 0.5]);
  assert.deepEqual(starts(sound("hh*4").mask("x ~")), [0, 0.25]);
  assert.deepEqual(brief(note("c e").ply(2)), [
    [0, 0.25, 48],
    [0.25, 0.25, 48],
    [0.5, 0.25, 52],
    [0.75, 0.25, 52],
  ]);
  assert.throws(() => note("c").ply(0), /whole number from 1 to 64/);
  assert.deepEqual(brief(note("[c d] e").rev()), [
    [0, 0.5, 52],
    [0.5, 0.25, 50],
    [0.75, 0.25, 48],
  ]);
  // Each bar is turned around on its own.
  assert.deepEqual(pitches(note("<[c d] [e f]>").rev(), 2), [50, 48, 53, 52]);
  // Changes apply in the order written.
  assert.deepEqual(pitches(note("c d").ply(2).rev()), [50, 50, 48, 48]);
  assert.deepEqual(starts(sound("a b c d").rev().mask("1 0 0 0")), [0]);
  // .rev() keeps a note that rings past its bar, and one that takes several steps.
  assert.deepEqual(
    notes(note("c4").slow(2).rev(), 2, 1, false).map((n) => [
      n.start,
      n.length,
    ]),
    [[0, 2]],
  );
  assert.deepEqual(brief(note("c4 e4 g4@2").rev()), [
    [0, 0.5, 67],
    [0.5, 0.25, 64],
    [0.75, 0.25, 60],
  ]);
});

test(".prob() keeps notes by chance, fixed by the seed", () => {
  const sixteenths = sound("hh*16");
  assert.equal(notes(sixteenths.prob(1), 4).length, 64);
  assert.equal(notes(sixteenths.prob(0), 4).length, 0);
  const kept = notes(sixteenths.prob(0.5), 16).length;
  assert.ok(kept > 96 && kept < 160, `${kept} of 256 kept`);
  assert.deepEqual(
    starts(sixteenths.prob(0.5), 4, 3),
    starts(sixteenths.prob(0.5), 4, 3),
  );
  assert.notDeepEqual(
    starts(sixteenths.prob(0.5), 4, 3),
    starts(sixteenths.prob(0.5), 4, 4),
  );
  // Chances multiply.
  const less = notes(sixteenths.prob(0.5).prob(0.5), 16).length;
  assert.ok(less > 32 && less < 96, `${less} of 256 kept`);
  // Notes that start together stay or go together.
  for (let seed = 0; seed < 12; seed++)
    assert.ok(
      [0, 3].includes(notes(note("[c4, e4, g4]").prob(0.5), 1, seed).length),
      `seed ${seed}`,
    );
  assert.throws(() => sixteenths.prob(2), /prob\(\) must be between 0 and 1/);
});

test(".every(), .off() and .superimpose()", () => {
  const fill = sound("bd").every(4, (part) => part.sound("sd").ply(2));
  assert.deepEqual(
    brief(fill, 8).map(([start, , name]) => [start, name]),
    [
      [0, "bd"],
      [1, "bd"],
      [2, "bd"],
      [3, "sd"],
      [3.5, "sd"],
      [4, "bd"],
      [5, "bd"],
      [6, "bd"],
      [7, "sd"],
      [7.5, "sd"],
    ],
  );
  assert.deepEqual(
    values(
      notes(
        sound("bd").every(1, (p) => p.sound("cp")),
        2,
      ),
      "sound",
    ),
    ["cp", "cp"],
  );
  // .every() counts song bars, also for notes that were moved: the note that .late(1)
  // moves into the second bar is the changed one there.
  const second = sound("bd").every(2, (p) => p.sound("sd"));
  assert.deepEqual(values(notes(second, 2), "sound"), ["bd", "sd"]);
  assert.deepEqual(values(notes(second.late(1), 2), "sound"), ["bd", "sd"]);
  assert.throws(() => sound("bd").every(0, (p) => p), /whole number of bars/);
  assert.throws(
    () => sound("bd").every(2, 3 as never),
    /every\(\) needs a function/,
  );
  assert.throws(
    () => sound("bd").every(2, (() => 3) as never),
    /must return a part/,
  );
  assert.deepEqual(brief(note("c").off(0.25, (p) => p.add(7))), [
    [0, 1, 48],
    [0.25, 1, 55],
  ]);
  assert.deepEqual(brief(note("c e").superimpose((p) => p.add(12))), [
    [0, 0.5, 48],
    [0, 0.5, 60],
    [0.5, 0.5, 52],
    [0.5, 0.5, 64],
  ]);
});

test("pitch: .add(), .transpose(), .scale() and .note()", () => {
  assert.deepEqual(pitches(note("c e").add(12)), [60, 64]);
  assert.deepEqual(pitches(note("c").add("<0 3 5>"), 3), [48, 51, 53]);
  assert.deepEqual(pitches(note("c").add(2).add(3)), [53]);
  // A note name adds its MIDI number: a string of intervals over a root.
  assert.deepEqual(pitches(note("0 7").add("<c2 g1>"), 2), [36, 43, 31, 38]);
  // For degree() it adds scale degrees, before the scale is applied.
  assert.deepEqual(pitches(degree("0 2").add(1)), [62, 65]);
  assert.deepEqual(
    pitches(degree("0 1 2 7 -1").scale("A3:minor")),
    [57, 59, 60, 69, 55],
  );
  assert.deepEqual(pitches(degree("0 4").scale("C4:pentatonic")), [60, 69]);
  assert.deepEqual(pitches(degree("0").scale("C4:minor").transpose(12)), [72]);
  assert.deepEqual(pitches(degree("0").transpose("<0 -12>"), 2), [60, 48]);
  assert.throws(() => notes(degree("0").add(0.5)), /whole numbers/);
  assert.throws(() => degree("0").scale("C4:nope"), /Unknown scale "nope"/);
  assert.throws(() => degree("0").scale("H4:major"), /is not a note/);
  // .note() gives a part of sounds a pitch, and replaces the notes written.
  assert.deepEqual(pitches(sound("bd sd").note("c2")), [36, 36]);
  assert.deepEqual(
    pitches(sound("bd sd").note("<c2 d2> e2"), 2),
    [36, 40, 38, 40],
  );
  assert.deepEqual(pitches(note("c e").note("g")), [55, 55]);
  assert.deepEqual(pitches(sound("bd").note("c2").transpose(1)), [37]);
  // .add() adds to a pitch set with .note().
  assert.deepEqual(pitches(sound("sine").note("c2").add(12)), [48]);
  assert.deepEqual(pitches(note("c4").note("d4").add(12).sound("sine")), [74]);
});

test("chords: root position, voicings, anchors, modes and bass notes", () => {
  assert.deepEqual(pitches(chord("Am7")), [57, 60, 64, 67]);
  assert.deepEqual(pitches(chord("C3:m7")), [48, 51, 55, 58]);
  // A chord's notes start together and last the step.
  assert.deepEqual(brief(chord("<C Am>"), 2), [
    [0, 1, 48],
    [0, 1, 52],
    [0, 1, 55],
    [1, 1, 57],
    [1, 1, 60],
    [1, 1, 64],
  ]);
  // A slash bass sits under the chord.
  assert.deepEqual(pitches(chord("D/F#")), [42, 50, 54, 57]);
  // A voicing: the root between f2 and e3, the other notes up to the anchor, c5.
  assert.deepEqual(pitches(chord("Am7").voicing()), [45, 60, 64, 67]);
  assert.deepEqual(pitches(chord("C").voicing()), [48, 64, 67, 72]);
  assert.deepEqual(pitches(chord("Am7").voicing("full")), [45, 60, 64, 67]);
  // .anchor() and .mode() voice the chords too.
  assert.deepEqual(pitches(chord("C").anchor("c5")), [48, 64, 67, 72]);
  assert.deepEqual(pitches(chord("C").anchor("e5")), [48, 64, 67, 72]);
  assert.deepEqual(pitches(chord("C").mode("above")), [72, 76, 79, 84]);
  assert.deepEqual(
    pitches(chord("C").mode("above").anchor("c3")),
    [48, 64, 67, 72],
  );
  // "root" is root position from the anchor up, whatever the voicing.
  assert.deepEqual(
    pitches(chord("Am7").mode("root").anchor("c3")),
    [57, 60, 64, 67],
  );
  assert.deepEqual(
    pitches(chord("Am7").voicing("rootless").mode("root").anchor("c3")),
    [57, 60, 64, 67],
  );
  // "close" is every note once, right under or over the anchor.
  assert.deepEqual(pitches(chord("Am7").voicing("close")), [64, 67, 69, 72]);
  assert.deepEqual(
    pitches(chord("Am7").voicing("close").anchor("g4")),
    [57, 60, 64, 67],
  );
  assert.deepEqual(
    pitches(chord("C").voicing("close").anchor("<c5 e5>"), 2),
    [64, 67, 72, 67, 72, 76],
  );
  assert.deepEqual(
    pitches(chord("Am7").voicing("close").mode("above")),
    [72, 76, 79, 81],
  );
  assert.deepEqual(pitches(chord("Dm7").voicing("rootless")), [53, 57, 60, 64]);
  assert.deepEqual(pitches(chord("Cmaj7").voicing("drop2")), [48, 55, 59, 64]);
  assert.deepEqual(pitches(chord("<C Am D/F#>").rootNotes(), 3), [36, 45, 42]);
  assert.deepEqual(pitches(chord("C").rootNotes(4)), [60]);
  assert.deepEqual(pitches(chord("C").add(12)), [60, 64, 67]);
  assert.throws(() => note("c").voicing(), /Voicings need chord\(\)/);
  assert.throws(() => note("c").rootNotes(), /rootNotes\(\) needs chord\(\)/);
  assert.throws(() => chord("C").rootNotes(9), /octave from 0 to 7/);
  assert.throws(
    () => chord("C").mode("sideways" as never),
    /"below", "above" or "root"/,
  );
  assert.throws(
    () => chord("C").voicing("lush" as never),
    /voicing\(\) takes "full", "rootless", "drop2", "close"/,
  );
});

/** The notes of each bar, lowest first. */
const byBar = (part: Part, bars: number, loop = true) => {
  const all = notes(part, bars, 1, loop);
  return Array.from({ length: bars }, (_, bar) =>
    all
      .filter((n) => Math.floor(n.start + 1e-6) === bar)
      .map((n) => n.values.note as number)
      .sort((a, b) => a - b),
  );
};

test("voiced chords are full, sit between c3 and the anchor, and follow the chord before them, around the loop too", () => {
  const C3 = 48,
    C5 = 72;
  const progressions = [
    "Dm7 G7 Cmaj7",
    "Dm7 G7 Cmaj7 Am7",
    "Cm7 Abmaj7 Fm7 G7",
    "Em7 Cmaj7 Gmaj7 Dsus2",
    "C Am F G",
    "Fm Db Ab Eb",
    "Am7 D7 Gmaj7 Cmaj7 F#m7b5 B7 Em Em",
  ];
  for (const changes of progressions) {
    const bars = changes.split(" ").length;
    const close = byBar(chord(`<${changes}>`).voicing("close"), bars);
    const full = byBar(chord(`<${changes}>`).voicing(), bars);
    full.forEach((voicing, bar) => {
      const what = `${changes}: bar ${bar}`;
      // Four notes for every chord, a triad too.
      assert.equal(voicing.length, 4, what);
      assert.ok(voicing[0]! >= C3 - 7 && voicing.at(-1)! <= C5, what);
      // Never thinner than close position: as many notes or more, and wider.
      assert.ok(voicing.length >= close[bar]!.length, what);
      assert.ok(
        voicing.at(-1)! - voicing[0]! > close[bar]!.at(-1)! - close[bar]![0]!,
        what,
      );
      assert.ok(voicing.at(-1)! - voicing[0]! >= 10, what);
      // The top note moves a fourth at the most, also from the last bar back to the first.
      const next = full[(bar + 1) % bars]!;
      assert.ok(Math.abs(next.at(-1)! - voicing.at(-1)!) <= 5, what);
    });
    // On average the top note moves a minor third or less.
    const moves = full.map((voicing, bar) =>
      Math.abs(full[(bar + 1) % bars]!.at(-1)! - voicing.at(-1)!),
    );
    assert.ok(moves.reduce((sum, move) => sum + move, 0) / bars <= 3, changes);
  }
  assert.deepEqual(byBar(chord("<Dm7 G7 Cmaj7>").voicing(), 3), [
    [50, 60, 65, 69],
    [43, 59, 62, 65],
    [48, 59, 64, 67],
  ]);
  for (const name of ["rootless", "drop2"] as const)
    for (const voicing of byBar(chord("<Dm7 G7 Cmaj7>").voicing(name), 3)) {
      assert.equal(voicing.length, 4, name);
      assert.ok(voicing[0]! >= C3 && voicing.at(-1)! <= C5, name);
    }

  // A voicing follows the chord before it: the same chord is voiced by where it comes
  // from.
  const [, afterF] = byBar(chord("<F C>").voicing(), 2, false);
  const [, afterBb] = byBar(chord("<Bb C>").voicing(), 2, false);
  assert.deepEqual(afterF, [48, 55, 60, 64]);
  assert.deepEqual(afterBb, [48, 64, 67, 72]);
  // A song that plays once starts with the chord as it is by itself; a loop starts with
  // it as it follows the last chord.
  const changes = "<Am7 D7 Gmaj7 Cmaj7 F#m7b5 B7 Em Em>";
  const once = byBar(chord(changes).voicing(), 8, false);
  const looped = byBar(chord(changes).voicing(), 8);
  assert.deepEqual(once[0], [45, 60, 64, 67]);
  assert.notDeepEqual(looped[0], once[0]);
  const jump = (bars: number[][]) =>
    Math.abs(bars[0]!.at(-1)! - bars.at(-1)!.at(-1)!);
  assert.ok(jump(looped) < jump(once));
  // Several rounds of a loop are voiced alike.
  const rounds = byBar(chord("<Dm7 G7 Cmaj7 Am7>").voicing(), 8);
  assert.deepEqual(rounds.slice(4), rounds.slice(0, 4));
  // Chords that follow each other within a bar lead on as well, and a rest does not
  // break the line.
  const quick = notes(chord("Dm7 ~ G7 Cmaj7").voicing(), 1, 1, false);
  assert.deepEqual(
    quick.map((n) => n.values.note),
    [50, 60, 65, 69, 43, 59, 62, 65, 48, 59, 64, 67],
  );
  // Every part voices a progression the same way: a pad and an arpeggio agree.
  const pad = byBar(chord("<Dm7 G7>").voicing(), 2);
  const arp = byBar(chord("<Dm7 G7>").voicing().arp("0 1 2 3"), 2);
  assert.deepEqual(arp, pad);
  // The anchor moves the range bar by bar; .add() and .transpose() move the notes after.
  const [low, high] = byBar(chord("C").voicing().anchor("<c5 c6>"), 2);
  assert.ok(low!.at(-1)! <= 72 && high!.at(-1)! > 72 && high![0]! >= 60);
  assert.deepEqual(pitches(chord("C").voicing().add(12)), [60, 76, 79, 84]);
});

test(".inversion() moves a chord along its own notes", () => {
  assert.deepEqual(pitches(chord("C").inversion(1)), [52, 55, 60]);
  assert.deepEqual(pitches(chord("C").inversion(2)), [55, 60, 64]);
  assert.deepEqual(pitches(chord("C").inversion(-1)), [43, 48, 52]);
  assert.deepEqual(pitches(chord("C").inversion(0)), [48, 52, 55]);
  assert.deepEqual(
    pitches(chord("C").inversion("<0 1>"), 2),
    [48, 52, 55, 52, 55, 60],
  );
  // On a voicing every voice takes the next note of the chord, and the chords before
  // and after stay where they are.
  assert.deepEqual(
    pitches(chord("C").voicing("close").inversion(1)),
    [67, 72, 76],
  );
  assert.deepEqual(
    pitches(chord("C").voicing().inversion(1)),
    [52, 67, 72, 76],
  );
  const plain = byBar(chord("<Dm7 G7 Cmaj7>").voicing(), 3);
  const turned = byBar(
    chord("<Dm7 G7 Cmaj7>").voicing().inversion("<0 1 0>"),
    3,
  );
  assert.deepEqual([turned[0], turned[2]], [plain[0], plain[2]]);
  assert.notDeepEqual(turned[1], plain[1]);
  // The function under it moves every voice along the chord.
  assert.deepEqual(invertVoicing([60, 64, 67], 1), [64, 67, 72]);
  assert.deepEqual(invertVoicing([60, 64, 67], 2), [67, 72, 76]);
  assert.deepEqual(invertVoicing([60, 64, 67], -1), [55, 60, 64]);
  assert.deepEqual(invertVoicing([60, 64, 67], 0), [60, 64, 67]);
  assert.deepEqual(invertVoicing([48, 59, 64, 67], 1), [52, 60, 67, 71]);
  assert.deepEqual(invertVoicing([], 2), []);
  // The bass notes of .rootNotes() are not inverted.
  assert.deepEqual(pitches(chord("C").rootNotes().inversion(1)), [36]);
  assert.throws(() => note("c").inversion(1), /inversion\(\) needs chord\(\)/);
  assert.throws(
    () => notes(chord("C").inversion(0.5)),
    /inversion\(\) takes whole numbers/,
  );
  assert.throws(
    () => notes(chord("C").inversion(99)),
    /inversion\(\) takes whole numbers from -24 to 24/,
  );
});

test("dynamics: .accent() and .humanize() scale the velocity", () => {
  assert.deepEqual(
    values(notes(sound("hh*4").accent("1 .5")), "velocity"),
    [1, 1, 0.5, 0.5],
  );
  assert.deepEqual(
    values(notes(sound("hh*2").velocity(0.8).accent(0.5)), "velocity"),
    [0.4, 0.4],
  );
  assert.deepEqual(
    values(notes(sound("hh*2").accent(0.5).accent("1 .5")), "velocity"),
    [0.5, 0.25],
  );
  const human = values(notes(sound("hh*16").humanize(0.2), 4), "velocity");
  assert.ok(human.every((v) => (v as number) > 0.8 && (v as number) <= 1));
  assert.ok(new Set(human).size > 32, "every note gets its own");
  assert.equal(notes(sound("hh"))[0]!.values.velocity, undefined);
  assert.throws(() => sound("hh").humanize(2), /must be between 0 and 1/);
});

test("settings: a number, a notation string, a signal or a list, read at the note's place in the rhythm", () => {
  const cut = (part: Part, bars = 1) => values(notes(part, bars), "lpf");
  assert.deepEqual(cut(sound("hh*2").lpf(800)), [800, 800]);
  assert.deepEqual(cut(sound("hh*2").lpf("800")), [800, 800]);
  assert.deepEqual(cut(sound("hh*4").lpf("300 600")), [300, 300, 600, 600]);
  assert.deepEqual(cut(sound("hh").lpf("<300 600>"), 3), [300, 600, 300]);
  assert.deepEqual(
    cut(sound("hh*4").lpf("<300 600> 900"), 2),
    [300, 300, 900, 900, 600, 600, 900, 900],
  );
  assert.deepEqual(
    cut(sound("hh*4").lpf(saw.range(0, 400))),
    [0, 100, 200, 300],
  );
  assert.deepEqual(
    values(notes(sound("hh*4").pan(saw)), "pan"),
    [0, 0.25, 0.5, 0.75],
  );
  assert.deepEqual(cut(sound("hh*2").lpf(seq(1, 2))), [1, 2]);
  // Where the string rests, the setting is left out.
  assert.deepEqual(cut(sound("hh*2").lpf("300 ~")), [300, undefined]);
  // A word stays a word; true and false are 1 and 0.
  assert.equal(notes(sound("hh").vowel("a"))[0]!.values.vowel, "a");
  assert.equal(notes(sound("hh").loop(true as never))[0]!.values.loop, 1);
  assert.deepEqual(
    notes(sound("hh").partials([1, 0.5]))[0]!.values.partials,
    [1, 0.5],
  );
  // The last call wins.
  assert.deepEqual(cut(sound("hh").lpf(300).lpf(900)), [900]);
  // A random signal gives every note its own value, the same for the same seed.
  const random = (seed: number) =>
    values(notes(sound("hh*8").pan(rand), 1, seed), "pan");
  assert.equal(new Set(random(1)).size, 8);
  assert.deepEqual(random(1), random(1));
  assert.notDeepEqual(random(1), random(2));
  // Notes that start together read the same random number.
  const pans = values(notes(note("[c4, e4, g4]").pan(rand)), "pan");
  assert.equal(new Set(pans).size, 1);

  // A setting counts song bars, whatever .fast() does to the notes.
  assert.deepEqual(
    values(notes(sound("hh*2").fast(2).gain("<.2 .4>"), 2), "gain"),
    [0.2, 0.2, 0.2, 0.2, 0.4, 0.4, 0.4, 0.4],
  );
  // It is read at a note's place in the rhythm, before the note is moved: .late() moves
  // the notes with the values they read, and a loop wraps them.
  const late = notes(sound("bd*2").gain("0.2 0.6").late(0.5));
  assert.deepEqual(
    late.map((n) => [n.start, n.values.gain]),
    [
      [0, 0.6],
      [0.5, 0.2],
    ],
  );
  // A note pulled just ahead of the bar keeps the value of its beat.
  const early = notes(sound("bd*2").gain("0.2 0.6").early(0.01));
  assert.deepEqual(values(early, "gain"), [0.6, 0.2]);
  // Swing delays a note; it does not change what the note reads.
  const swung = notes(sound("hh*8").gain("1 0 1 0 1 0 1 0").swing(0.5, 4));
  assert.deepEqual(values(swung, "gain"), [1, 0, 1, 0, 1, 0, 1, 0]);
  // An anchor is read where its chord starts, for every note arpeggiated from it.
  const arp = notes(chord("C").voicing().anchor("c4 c5").arp("0 0"));
  assert.equal(arp[0]!.values.note, arp[1]!.values.note);
  // A nudge of 0 is left out; nested nudges add up.
  assert.deepEqual(values(notes(sound("hh*2").nudge("0.01 0")), "nudge"), [
    0.01,
    undefined,
  ]);
  assert.deepEqual(
    values(notes(sound("hh*2").nudge("0.01 ~").nudge("0 0.02")), "nudge"),
    [0.01, 0.02],
  );
  assert.deepEqual(
    values(notes(sound("hh").nudge(0.01).nudge(0.02)), "nudge"),
    [0.03],
  );
  assert.deepEqual(
    values(notes(sound("hh").nudge(0.02).nudge(-0.01)), "nudge"),
    [0.01],
  );
  assert.deepEqual(
    values(notes(sound("hh").nudge(0.01).nudge(-0.01)), "nudge"),
    [undefined],
  );
  assert.deepEqual(
    values(notes(sound("hh").set({ nudge: 0.01 }).nudge(0.02)), "nudge"),
    [0.03],
  );
  const stacked = notes(
    stack(sound("bd*2").nudge(0.003), sound("sd*2").nudge(0.009)).nudge(
      rand.range(0, 0.01),
    ),
  );
  for (let i = 0; i < stacked.length; i += 2)
    assert.ok(
      Math.abs(
        (stacked[i + 1]!.values.nudge as number) -
          (stacked[i]!.values.nudge as number) -
          0.006,
      ) < 1e-12,
    );

  assert.throws(() => sound("hh").gain(), /gain\(\) needs a value/);
  assert.throws(() => sound("hh").gain(NaN), /gain\(\) needs a finite number/);
  assert.throws(() => sound("hh").gain(""), /gain\(\) cannot be empty/);
  assert.throws(
    () => sound("hh").gain({} as never),
    /takes a number, a notation string, a signal or a list of numbers/,
  );
  assert.throws(() => sound("hh").gain("1 [2"), /"\]" is missing/);
  assert.throws(
    () => notes(sound("hh").nudge("a")),
    /nudge\(\) needs numbers, not "a"/,
  );
  assert.throws(
    () => notes(sound("hh").nudge("a").nudge(0.01)),
    /nudge\(\) needs numbers, not "a"/,
  );
});

test("methods with several arguments fill their parameters in order", () => {
  const first = (part: Part) => notes(part)[0]!.values;
  assert.deepEqual(first(note("c").adsr(0.01, 0.2, 0.5, 0.3)), {
    attack: 0.01,
    decay: 0.2,
    sustain: 0.5,
    release: 0.3,
    note: 48,
  });
  assert.deepEqual(first(sound("bd").room(0.3, 4)), {
    room: 0.3,
    roomsize: 4,
    sound: "bd",
  });
  // An argument left out, or undefined, is not set.
  assert.deepEqual(first(sound("bd").delay(0.5, undefined as never, 0.6)), {
    delay: 0.5,
    delayfeedback: 0.6,
    sound: "bd",
  });
  assert.deepEqual(first(sound("bd").gate(0.5).bus(3)), {
    gate: 0.5,
    bus: 3,
    sound: "bd",
  });
  assert.deepEqual(first(sound("bd").set({ squiz: 2, vowel: "a" })), {
    squiz: 2,
    vowel: "a",
    sound: "bd",
  });
  // .duck(): amount, release and the track that ducks, a kick's by default.
  const ducked = first(note("c").duck(0.3, 0.2, "snare"));
  assert.deepEqual(
    [ducked.duckdepth, ducked.duckattack, ducked.duckedby],
    [0.3, 0.2, "snare"],
  );
  const plain = first(note("c").duck());
  assert.deepEqual(
    [plain.duckdepth, plain.duckattack, plain.duckedby],
    [0.4, 0.18, "kick"],
  );
  assert.throws(() => note("c").duck(1), /amount must be between 0 and 0.9/);
  assert.throws(() => note("c").duck(0.4, 5), /release must be between/);
  assert.throws(() => note("c").duck(0.4, 0.2, ""), /name of a track/);
  assert.throws(
    () => sound("bd").adsr(1, 2, 3, 4, 5),
    /adsr\(\) takes at most 4 values: attack, decay, sustain, release/,
  );
  assert.throws(() => sound("bd").pan(0.2, 0.4), /pan\(\) takes one value/);
  assert.throws(() => sound("bd").gain(1, 2), /gain\(\) takes one value/);
  assert.throws(
    () => sound("bd").lpf(1, 2, 3, 4),
    /lpf\(\) takes at most 3 values: lpf, lpq, lpenv/,
  );
  assert.throws(() => sound("bd").set(3 as never), /set\(\) takes an object/);
  assert.throws(
    () => sound("bd").set({ squiz: {} as never }),
    /set\(\{ squiz \}\) takes a number/,
  );
});

test("stack() plays parts together, each with its own settings", () => {
  const both = stack(sound("bd*2").gain(0.9), note("c e g").sound("sine"));
  assert.deepEqual(
    brief(both).map(([start, , what]) => [start, what]),
    [
      [0, "bd"],
      [0, 48],
      [round(1 / 3), 52],
      [0.5, "bd"],
      [round(2 / 3), 55],
    ],
  );
  // A method on the stack reaches every part of it.
  assert.deepEqual(
    values(notes(both.pan(0.2)), "pan"),
    [0.2, 0.2, 0.2, 0.2, 0.2],
  );
  assert.deepEqual(starts(both.fast(2)).length, 10);
  // It applies to each part by itself: only the notes of one string are arpeggiated
  // together.
  assert.deepEqual(
    pitches(stack(note("c4"), note("e4")).arp("0 1")),
    [60, 64, 60, 64],
  );
  assert.deepEqual(pitches(note("[c4, e4]").arp("0 1")), [60, 64]);
  assert.throws(
    () => stack(sound("bd"), "x" as never),
    /takes parts, or notation items, not both/,
  );
  assert.throws(() => stack(), /needs at least one item/);
});

test("a part is never changed: every method returns a new one", () => {
  const base = note("c e");
  const louder = base.gain(0.9).fast(2).add(12);
  assert.ok(louder instanceof Part && louder !== base);
  assert.deepEqual(brief(base), [
    [0, 0.5, 48],
    [0.5, 0.5, 52],
  ]);
  assert.equal(notes(base)[0]!.values.gain, undefined);
  assert.equal(notes(louder).length, 4);
});

test("notes come out in time order; a part too large is refused", () => {
  const mixed = stack(sound("a b c d"), sound("x*3").late(0.1));
  const order = starts(mixed);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.throws(
    () => notes(sound("hh*64").fast(256), 8),
    /too many steps|100,000 notes/,
  );
});

test(".struct() and .arp() stay quick on a long song", () => {
  const begun = performance.now();
  assert.equal(notes(sound("hh*64").struct("x*64"), 128).length, 8192);
  assert.ok(performance.now() - begun < 1000);
  // A held note is found from every bar it rings in.
  assert.deepEqual(
    starts(note("c4").slow(4).struct("x ~ ~ ~"), 4),
    [0, 1, 2, 3],
  );
});
