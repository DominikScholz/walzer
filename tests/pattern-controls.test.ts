// Controls in the new pattern engine: aliases, colon values, value maps, and the Walzer
// additions on top of the reference's set (sound, intensity, during, gate, duck, reverb, delay).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDuring,
  canonicalControl,
  controlNames,
  density,
  eventLength,
  fast,
  gate,
  inDuring,
  lpf,
  midiToFreq,
  midiToNoteName,
  mini,
  n,
  note,
  noteToMidi,
  parseDuring,
  s,
  sound,
  type Pattern,
} from "../src/pattern/index.ts";

/** The values of the haps in cycles [begin, end). */
const values = (pat: Pattern, begin = 0, end = 1) =>
  pat.queryArc(begin, end).map((h) => h.value);

test("every control resolves its aliases to the key the reference writes", () => {
  assert.equal(canonicalControl("lpf"), "cutoff");
  assert.equal(canonicalControl("ctf"), "cutoff");
  assert.equal(canonicalControl("sz"), "roomsize");
  assert.equal(canonicalControl("legato"), "clip");
  assert.equal(canonicalControl("vel"), "velocity");
  assert.equal(canonicalControl("sound"), "s");
  assert.equal(canonicalControl("nonsense"), undefined);
  assert.ok(controlNames.length > 350);
  assert.deepEqual(values(s("x").lpf(300).hpf(200).dict("lefthand")), [
    { s: "x", cutoff: 300, hcutoff: 200, dictionary: "lefthand" },
  ]);
});

test("sound() is an alias of s(), as a function and as a method", () => {
  assert.deepEqual(values(sound("bd sd")), [{ s: "bd" }, { s: "sd" }]);
  assert.deepEqual(values(note("c4").sound("piano")), [
    { note: "c4", s: "piano" },
  ]);
  assert.deepEqual(values(mini("bd sd").sound()), [{ s: "bd" }, { s: "sd" }]);
});

test("colon values split into the controls the reference splits them into", () => {
  assert.deepEqual(values(s("bd:3:0.7")), [{ s: "bd", n: 3, gain: 0.7 }]);
  assert.deepEqual(values(lpf("300:10")), [{ cutoff: 300, resonance: 10 }]);
  assert.deepEqual(values(s("x").vowel("a:e")), [
    { s: "x", vowel: ["a", "e"] },
  ]);
  // room("level:size") writes roomsize, so a later sz() or room() wins either way.
  assert.deepEqual(values(s("x").room(".3:4").sz(0.5)), [
    { s: "x", room: 0.3, roomsize: 0.5 },
  ]);
  assert.deepEqual(values(s("x").sz(0.5).room(".3:4")), [
    { s: "x", roomsize: 4, room: 0.3 },
  ]);
});

test("a later call overwrites an earlier one, and plain values stay under value", () => {
  assert.deepEqual(values(s("x").lpf(100).distort(2).lpf(800)), [
    { s: "x", cutoff: 800, distort: 2 },
  ]);
  assert.deepEqual(values(mini("a b").lpf(300)), [
    { value: "a", cutoff: 300 },
    { value: "b", cutoff: 300 },
  ]);
  assert.deepEqual(values(lpf(300, s("bd"))), [{ s: "bd", cutoff: 300 }]);
});

test("density is the crackle control as a method and fast() as a function", () => {
  assert.deepEqual(values(s("crackle").density(0.1)), [
    { s: "crackle", density: 0.1 },
  ]);
  assert.deepEqual(values(density(2, "a")), values(fast(2, "a")));
});

test("note names convert to MIDI with the reference's octave convention", () => {
  assert.equal(noteToMidi("c"), 48);
  assert.equal(noteToMidi("c3"), 48);
  assert.equal(noteToMidi("c4"), 60);
  assert.equal(noteToMidi("a4"), 69);
  assert.equal(noteToMidi("Eb2"), 39);
  assert.equal(noteToMidi("c#-1"), 1);
  assert.equal(noteToMidi("cs4"), 61);
  assert.equal(noteToMidi("ef4"), 63);
  assert.equal(noteToMidi(62.5), 62.5);
  assert.equal(noteToMidi("64"), 64);
  assert.throws(() => noteToMidi("h2"), /not a note/);
  assert.equal(midiToNoteName(61), "Db4");
  assert.equal(midiToNoteName(61, true), "C#4");
  assert.equal(midiToFreq(69), 440);
  // Note names stay names in the event; the compiler converts them.
  assert.deepEqual(values(note("c4 Eb2")), [{ note: "c4" }, { note: "Eb2" }]);
});

test("intensity() stores the threshold on every event and checks its range", () => {
  assert.deepEqual(values(s("pad").intensity(0.5)), [
    { s: "pad", intensity: 0.5 },
  ]);
  assert.throws(() => s("pad").intensity(1.5), /between 0 and 1/);
});

test("during() parses and merges bar windows", () => {
  assert.deepEqual(parseDuring("0-4 6-8"), [
    [0, 4],
    [6, 8],
  ]);
  assert.deepEqual(parseDuring("4-6, 0-4 5-7 0.5-1"), [[0, 7]]);
  assert.deepEqual(parseDuring(mini("0-4 6-8")), [
    [0, 4],
    [6, 8],
  ]);
  assert.throws(() => parseDuring("4"), /start-end/);
  assert.throws(() => parseDuring("4-2"), /start < end/);
  assert.throws(
    () => parseDuring(Array.from({ length: 33 }, (_, i) => [2 * i, 2 * i + 1])),
    /at most 32/,
  );
  assert.ok(inDuring(parseDuring("0-4"), 3.99));
  assert.ok(!inDuring(parseDuring("0-4"), 4));
});

test("during() keeps note starts in the windows, counted in song bars", () => {
  const part = s("kick*2").during("1-2 3-3.5");
  assert.deepEqual(
    values(part, 0, 1).map((v) => (v as { during: unknown }).during),
    [
      [
        [1, 2],
        [3, 3.5],
      ],
      [
        [1, 2],
        [3, 3.5],
      ],
    ],
  );
  const onsets = (pat: Pattern, end: number) =>
    applyDuring(pat)
      .queryArc(0, end)
      .filter((h) => h.hasOnset())
      .map((h) => h.whole!.begin.valueOf());
  assert.deepEqual(onsets(part, 4), [1, 1.5, 3]);
  // fast() after during() still counts song bars.
  assert.deepEqual(onsets(part.fast(2), 4), [1, 1.25, 1.5, 1.75, 3, 3.25]);
  // A later during() replaces the windows.
  assert.deepEqual(onsets(part.during("0-1"), 4), [0, 0.5]);
  // With the song loop, windows repeat every loop.
  assert.deepEqual(
    applyDuring(s("x").during("1-2"), 4)
      .queryArc(0, 8)
      .map((h) => h.whole!.begin.valueOf()),
    [1, 5],
  );
});

test("gate() is Walzer's name for clip()", () => {
  assert.deepEqual(values(note("c4").gate(0.5)), [{ note: "c4", clip: 0.5 }]);
  assert.deepEqual(values(gate(2)), [{ clip: 2 }]);
  assert.throws(() => note("c4").gate(9), /between 0.01 and 4/);
  const [hap] = note("c4 e4").gate(1.5).queryArc(0, 1);
  assert.equal(eventLength(hap!), 0.75);
  const [d] = s("x").dur(2).clip(0.5).queryArc(0, 1);
  assert.equal(eventLength(d!), 1);
});

test("duck(amount, release) marks a kick-ducked track; duck(orbit) is the reference's", () => {
  assert.deepEqual(values(s("bass").duck()), [
    { s: "bass", duckdepth: 0.4, duckattack: 0.18, duckedby: "kick" },
  ]);
  assert.deepEqual(values(s("bass").duck(0.6, 0.3)), [
    { s: "bass", duckdepth: 0.6, duckattack: 0.3, duckedby: "kick" },
  ]);
  assert.deepEqual(values(s("bd").duck(2)), [{ s: "bd", duckorbit: 2 }]);
  assert.deepEqual(values(s("bd").duck("1:2")), [
    { s: "bd", duckorbit: [1, 2] },
  ]);
  assert.throws(() => s("bass").duck(0.95, 0.2), /between 0 and 0.9/);
});

test("reverb(send, options) sets the room controls", () => {
  assert.deepEqual(
    values(
      s("pad").reverb(1.2, { size: 4, lowpass: 5000, mode: "convolution" }),
    ),
    [
      {
        s: "pad",
        room: 1.2,
        roomsize: 4,
        roomlp: 5000,
        roomtype: "generated",
      },
    ],
  );
  assert.deepEqual(values(s("pad").reverb(0.2)), [{ s: "pad", room: 0.2 }]);
  assert.throws(
    () => s("pad").reverb(0.2, { colour: 1 } as never),
    /Unknown reverb option/,
  );
  assert.throws(() => s("pad").reverb(9), /between 0 and 4/);
});

test("delay(x) is the reference's send; delay(mix, time, feedback) also sets the bus", () => {
  assert.deepEqual(values(s("x").delay(0.5)), [{ s: "x", delay: 0.5 }]);
  assert.deepEqual(values(s("x").delay(".5:.25:.8")), [
    { s: "x", delay: 0.5, delaytime: 0.25, delayfeedback: 0.8 },
  ]);
  assert.deepEqual(values(s("x").delay(0.4, 0.375)), [
    { s: "x", delay: 0.4, delaytime: 0.375, delayfeedback: 0.3 },
  ]);
  assert.deepEqual(values(s("x").delay(0.4, 0.25, 0.6)), [
    { s: "x", delay: 0.4, delaytime: 0.25, delayfeedback: 0.6 },
  ]);
});

test("velocity is a patterned control; n and s combine with structure from the left", () => {
  assert.deepEqual(values(s("x*2").velocity("1 .5")), [
    { s: "x", velocity: 1 },
    { s: "x", velocity: 0.5 },
  ]);
  assert.deepEqual(values(n("0 1").s("piano")), [
    { n: 0, s: "piano" },
    { n: 1, s: "piano" },
  ]);
});
