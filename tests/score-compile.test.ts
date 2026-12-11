// The score compiler (src/score/compile.ts) and sample registry (src/score/samples.ts):
// song length, seconds and gates, buses and their changes, ducking, pitch, sample
// resolution, default omission and limits. Every score is checked with validateScore.

import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/core/run.ts";
import {
  CompileError,
  compileProgram,
  registryCoverage,
  SampleRegistry,
  validateScore,
  type CompileResult,
  type EventV2,
} from "../src/score/index.ts";
import { DIRT_LICENSE, MACHINES_LICENSE } from "../src/score/samples.ts";

function compile(code: string): CompileResult {
  const result = compileProgram(evaluate(code));
  assert.deepEqual(validateScore(result.score), [], "invalid score");
  return result;
}
/** A song of one bar at 120 bpm (two seconds) with the given tracks. */
const song = (tracks: string, options = "bars: 1", head = "") =>
  `${head}export default song({ ${options} }, { ${tracks} });`;
/** One track `a`. */
const one = (part: string, options?: string, head?: string) =>
  compile(song(`a: ${part}`, options, head));
const events = (part: string, options?: string, head?: string) =>
  one(part, options, head).score.events;
const sample = (e: EventV2) => ("sample" in e.src ? e.src.sample : undefined);
const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

// ---- song length --------------------------------------------------------------------------

test("song length: the bars of song(), eight by default", () => {
  assert.equal(one(`sound("bd sd")`, "").score.bars, 8);
  assert.equal(one(`sound("bd sd")`, "bars: 3").score.bars, 3);
  assert.equal(one(`sound("<bd sd hh>")`, "bars: 3").score.events.length, 3);
  // Nothing about a part changes the length: a slow part is cut, a short one repeats.
  assert.equal(one(`sound("bd sd").slow(4)`, "bars: 2").score.events.length, 1);
  assert.equal(one(`sound("bd")`, "bars: 5").score.events.length, 5);
  // A slowed choice sounds once: the round that picks the other note does not reach
  // back to the first bar.
  assert.equal(
    events('note("[c4/2|d4/2]").sound("sine")', "bars: 2").filter(
      (e) => e.t === 0,
    ).length,
    1,
  );
  // The second half of a two-bar note lies past a one-bar song: it is not played.
  assert.deepEqual(
    events('note("c4").slow(2).ply(2).sound("sine")').map((e) => e.t),
    [0],
  );
  const program = evaluate(song(`a: sound("bd")`, "bars: 3"));
  assert.equal(compileProgram(program, { bars: 2 }).score.bars, 2);
});

test("song settings: title, seed, polyphony and master reach the score", () => {
  const { score } = one(
    `sound("bd")`,
    `title: "Small hours", seed: 7, polyphony: 12, master: { gain: 0.8, limiter: "hard" }`,
  );
  assert.equal(score.title, "Small hours");
  assert.equal(score.seed, 7);
  assert.equal(score.maxPolyphony, 12);
  assert.deepEqual(score.master, {
    gain: 0.8,
    dc: 5,
    limiter: "hard",
    ceiling: 0,
  });
  const plain = one(`sound("bd")`).score;
  assert.equal(plain.title, undefined);
  assert.equal(plain.seed, 1);
  assert.deepEqual(plain.master, {
    gain: 1,
    dc: 5,
    limiter: "soft",
    ceiling: 0,
  });
});

// ---- time -------------------------------------------------------------------------------

test("onsets and gates are in seconds", () => {
  const ev = events(`note("c [e g]").sound("sine")`);
  assert.deepEqual(
    ev.map((e) => [e.t, e.d]),
    [
      [0, 1],
      [1, 0.5],
      [1.5, 0.5],
    ],
  );
  const score = one(`sound("bd*4")`, "bpm: 480, bars: 1").score;
  assert.equal(score.seconds, 0.5);
  assert.equal(score.bpm, 480);
  assert.deepEqual(
    score.events.map((e) => e.t),
    [0, 0.125, 0.25, 0.375],
  );
});

test("gate multiplies the length of a note", () => {
  const [a] = events(`note("c d").sound("sine").gate(.5)`);
  assert.equal(a!.d, 0.5);
  const [b] = events(`note("c d").sound("sine").gate(2)`);
  assert.equal(b!.d, 2);
  const [c, d] = events(`note("c d").sound("sine").gate("<.25 1> 1")`);
  assert.equal(c!.d, 0.25);
  assert.equal(d!.d, 1);
});

test("nudge shifts the onset in seconds, wrapping at the loop", () => {
  const ev = events(`sound("bd sd").nudge("0.1 -1.2")`);
  close(ev[0]!.t, 0.1);
  close(ev[1]!.t, 1.8); // 1 - 1.2 wraps to 1.8
  // A song that plays once has no wrap: the note stays at its start or is dropped.
  const once = events(
    `sound("bd sd").nudge("-0.5 1.5")`,
    "bars: 1, loop: false",
  );
  assert.deepEqual(
    once.map((e) => e.t),
    [0],
  );
});

// ---- pitch ------------------------------------------------------------------------------

test("note names count octaves from c4 = 60; numbers are MIDI; degrees follow the scale", () => {
  const ev = events(`note("c4 a4 c eb2 61.5").sound("sine")`);
  assert.deepEqual(
    ev.map((e) => e.note),
    [60, 69, 48, 39, 61.5],
  );
  const degrees = events(
    `degree("0 2 -1").scale("C4:major").sound("triangle")`,
  );
  assert.deepEqual(
    degrees.map((e) => e.note),
    [60, 64, 59],
  );
  const [freq] = events(`sound("sawtooth").set({ freq: 440 })`);
  assert.equal(freq!.note, 69);
});

test("without a note a synth plays C2 and a sample its recorded pitch; a part without a sound is a triangle", () => {
  const [saw] = events(`sound("sawtooth")`);
  assert.equal(saw!.note, 36);
  const [plain] = events(`note("e3")`);
  assert.deepEqual(plain!.src, { wave: "triangle" });
  assert.equal(plain!.note, 52);
  // A sample plays at its recorded pitch, or against root C2 with a note.
  const [recorded] = events(`sound("bd")`);
  assert.equal(recorded!.note, undefined);
  assert.deepEqual(recorded!.src, { sample: "uzu/bd/0" });
  const [pitched] = events(`sound("bd").note("c3")`);
  assert.equal(pitched!.note, 48);
  assert.deepEqual(pitched!.src, { sample: "uzu/bd/0", root: 36 });
});

// ---- sources ------------------------------------------------------------------------------

test("sample variants: name:2 picks one, and the number wraps around the set", () => {
  const ids = events(`sound("hh:0 hh:1 hh:7 hh")`).map(sample);
  assert.deepEqual(ids, ["uzu/hh/0", "uzu/hh/1", "uzu/hh/2", "uzu/hh/0"]);
  const variants = events(`sound("hh*5").variant("1 7 -1 0.5 -2")`).map(sample);
  assert.deepEqual(variants, [
    "uzu/hh/1",
    "uzu/hh/2",
    "uzu/hh/4",
    "uzu/hh/1",
    "uzu/hh/3",
  ]);
  assert.throws(() => events(`sound("hh:1:2")`), /"name" or "name:2"/);
  // A sound needs a name before its variant, and a variant is a number.
  assert.throws(
    () => one('sound(":2")'),
    /Write a sound as "name" or "name:2"/,
  );
  assert.throws(
    () => one('sound("hh").variant("two")'),
    /\.variant\(\) takes a number for "variant", not "two"/,
  );
});

const MACHINES = "samples('github:geikha/tidal-drum-machines');\n";
const DIRT = "samples('github:tidalcycles/dirt-samples');\n";

test("banks resolve to the drum machines pack once loaded, with short names; missing sounds drop", () => {
  const r = one(`sound("bd sd").bank("RolandTR909")`, undefined, MACHINES);
  assert.deepEqual(r.score.events.map(sample), [
    "tdm/RolandTR909_bd/0",
    "tdm/RolandTR909_sd/0",
  ]);
  const source = r.sources["tdm/RolandTR909_bd/0"]!;
  assert.match(
    source.url!,
    /^https:\/\/raw\.githubusercontent\.com\/geikha\/tidal-drum-machines\/[0-9a-f]{40}\/machines\/RolandTR909\//,
  );
  assert.equal(source.license, MACHINES_LICENSE);
  assert.equal(r.needsOptIn, undefined);
  assert.deepEqual(
    events(`sound("bd").bank("tr909")`, undefined, MACHINES).map(sample),
    ["tdm/RolandTR909_bd/0"],
  );
  // The earlier home of the pack works too.
  assert.deepEqual(
    events(
      `sound("bd").bank("RolandTR909")`,
      undefined,
      `samples('github:ritchse/tidal-drum-machines');\n`,
    ).map(sample),
    ["tdm/RolandTR909_bd/0"],
  );
  const missing = one(
    `sound("bd nosuchsound").bank("RolandTR909")`,
    undefined,
    MACHINES,
  );
  assert.equal(missing.score.events.length, 1);
  assert.match(missing.warnings.join(), /no sound "RolandTR909_nosuchsound"/);
});

test("without the opt-in, drum-machine banks and Dirt-Samples names stay unresolved; unknown sounds play a sine", () => {
  const banked = one(`sound("bd sd").bank("RolandTR909")`);
  assert.equal(banked.score.events.length, 0, "missing: events dropped");
  assert.deepEqual(banked.needsOptIn, ["machines"]);
  assert.ok(
    banked.warnings.includes(
      `Bank "RolandTR909" (RolandTR909_bd) is a bank of the drum machines pack. Add samples('github:geikha/tidal-drum-machines') to fetch it at runtime (no licence published; not for shipping). Until then its events are dropped.`,
    ),
    banked.warnings.join("\n"),
  );
  const dirt = one(`sound("arpy jvbass:2")`);
  assert.deepEqual(dirt.needsOptIn, ["dirt"]);
  assert.ok(
    dirt.warnings.includes(
      `"arpy" is a Dirt-Samples sound. Add samples('github:tidalcycles/dirt-samples') to fetch it at runtime (no overall licence; not for shipping). Until then it plays as a sine.`,
    ),
    dirt.warnings.join("\n"),
  );
  // Unknown behaviour: a sine, nothing fetched.
  assert.deepEqual(Object.keys(dirt.sources), []);
  assert.ok(dirt.score.events.every((e) => "wave" in e.src));
  // A full machine name without .bank() is gated the same way.
  assert.deepEqual(one(`sound("RolandTR909_bd")`).needsOptIn, ["machines"]);
  // Names the bundled kit has stay bundled; the opt-in is additive: even with
  // Dirt-Samples loaded, Walzer's own sounds win and the pack only adds what it alone has.
  const kit = one(`sound("bd sd hh")`);
  assert.equal(kit.needsOptIn, undefined);
  assert.ok(Object.values(kit.sources).every((s) => s.bundled));
  const opted = one(`sound("bd sd hh arpy")`, undefined, DIRT);
  assert.deepEqual(Object.keys(opted.sources).sort(), [
    "dirt/arpy/0",
    "uzu/bd/0",
    "uzu/hh/0",
    "uzu/sd/0",
  ]);
  // Plain typos are unknown, with no opt-in hint: they warn and play a sine at the note.
  const typo = one(`sound("nosuchsoundatall")`);
  assert.equal(typo.needsOptIn, undefined);
  assert.match(typo.warnings.join(), /Unknown sound "nosuchsoundatall"/);
  const unknown = one(`note("e4").sound("nosuchthing")`);
  assert.deepEqual(unknown.score.events[0]!.src, { wave: "sine" });
  assert.equal(unknown.score.events[0]!.note, 64);
  assert.match(unknown.warnings.join(), /Unknown sound "nosuchthing"/);
  // With Dirt-Samples loaded, a bank is still gated until the machines are loaded too.
  assert.deepEqual(
    one(`sound("bd").bank("RolandTR909")`, undefined, DIRT).needsOptIn,
    ["machines"],
  );
});

test("Walzer names, presets and General MIDI names map onto bundled sounds", () => {
  const ids = events(`sound("kick snare piano gm_piano")`).map(sample);
  assert.equal(ids[0], "sp-bd-haus");
  assert.equal(ids[1], "sp-sn-dolf");
  assert.match(ids[2]!, /^grand-/);
  assert.match(ids[3]!, /^font-/);
  const [bass] = events(`note("c2").sound("bass").lpf(400)`);
  assert.deepEqual(bass!.src, { wave: "sawtooth" });
  assert.equal(bass!.p!.lpf, 400);
  assert.equal(bass!.p!.decay, 0.22);
  const [keys] = events(`note("c4").sound("keys")`);
  assert.equal(keys!.p!.fmi, 1.2);
});

test("on-demand sources: FluidR3 soundfonts, VCSL, Dirt-Samples", () => {
  const r = one(
    `sound("gm_flute glockenspiel jvbass:2").note("c5")`,
    undefined,
    DIRT,
  );
  const [flute, glock, jv] = r.score.events;
  assert.match(sample(flute!)!, /^gm\/flute\/0\/\d+$/);
  assert.equal("sample" in flute!.src && flute!.src.gated, true);
  const fluteSource = r.sources[sample(flute!)!]!;
  assert.equal(fluteSource.format, "webaudiofont");
  assert.match(fluteSource.url!, /FluidR3_GM_sf2_file\.js$/);
  assert.match(fluteSource.license, /MIT/);
  assert.match(sample(glock!)!, /^vcsl\/glockenspiel\/\d+$/);
  assert.equal(r.sources[sample(glock!)!]!.license, "CC0-1.0");
  assert.ok("sample" in glock!.src && typeof glock!.src.root === "number");
  assert.equal(sample(jv!), "dirt/jvbass/2");
  assert.equal(r.sources["dirt/jvbass/2"]!.license, DIRT_LICENSE);
  // Assets loaded at runtime carry no PCM metadata; bundled ones do.
  assert.equal(r.score.assets![sample(jv!)!]!.frames, undefined);
  assert.ok(one(`sound("bd")`).score.assets!["uzu/bd/0"]!.frames! > 0);
});

test("the song's own sample maps come first; unknown packs resolve at runtime", () => {
  const own = one(
    `sound("bd:1")`,
    undefined,
    `samples({ bd: ['a.wav', 'b.wav'] }, 'https://x.org/');\n`,
  );
  assert.equal(sample(own.score.events[0]!), "smp0/bd/1");
  assert.equal(own.sources["smp0/bd/1"]!.url, "https://x.org/b.wav");
  const pitched = one(
    `note("f3").sound("keys")`,
    undefined,
    `samples({ keys: { c3: 'c.wav', g3: 'g.wav' } });\n`,
  );
  const [k] = pitched.score.events;
  assert.equal(pitched.sources[sample(k!)!]!.url, "g.wav");
  assert.ok("sample" in k!.src && k!.src.root === 55);
  const ext = one(
    `sound("thing:3 bd")`,
    undefined,
    `samples('github:someone/kit');\n`,
  );
  const [thing, bd] = ext.score.events;
  assert.equal(sample(thing!), "ext/thing/3");
  assert.deepEqual(ext.sources["ext/thing/3"]!.manifests, [
    "https://raw.githubusercontent.com/someone/kit/main/strudel.json",
  ]);
  assert.equal(sample(bd!), "uzu/bd/0");
  // An opt-in pack loaded with samples() only adds names: the bundled kit keeps bd.
  const dirt = one(`sound("bd arpy")`, undefined, DIRT);
  assert.deepEqual(dirt.score.events.map(sample), ["uzu/bd/0", "dirt/arpy/0"]);
});

test("gating: samples ring unless gate, loop or release is set", () => {
  const [ring, gated, released] = events(
    `stack(sound("oh"), sound("oh").gate(.5), sound("oh").release(.2))`,
  );
  assert.deepEqual(ring!.src, { sample: "uzu/oh/0" });
  assert.equal("sample" in gated!.src && gated!.src.gated, true);
  assert.equal("sample" in released!.src && released!.src.gated, true);
  const [looped] = events(`sound("oh").loop(1).loopBegin(.25).loopEnd(.5)`);
  assert.ok(
    "sample" in looped!.src &&
      looped!.src.gated &&
      looped!.src.loop![1]! > looped!.src.loop![0]!,
  );
  assert.equal(looped!.p?.loop, undefined);
});

test('speeds in bars (unit: "c") need the sample length: known when bundled, else deferred', () => {
  const bundled = one(`sound("oh").speed(1).set({ unit: "c" })`);
  const [e] = bundled.score.events;
  close(
    e!.p!.speed as number,
    bundled.score.assets!["uzu/oh/0"]!.frames! / 44100,
  );
  const remote = one(
    `sound("breaks165").speed(.25).set({ unit: "c" })`,
    undefined,
    DIRT,
  );
  assert.equal(remote.deferred.length, remote.score.events.length);
  assert.equal(remote.deferred[0]!.asset, "dirt/breaks165/0");
  assert.equal(remote.deferred[0]!.speed, 0.25);
});

// ---- settings -------------------------------------------------------------------------------

test("defaults are left out of p; other values are written, each argument under its parameter", () => {
  const [a, b] = events(`sound("bd*2").gain("0.8 1").pan(.5)`);
  assert.equal(a!.p, undefined);
  assert.deepEqual(b!.p, { gain: 1 });
  // Each argument of a method under the parameter it sets: numbers, words and lists.
  const [e] = events(
    `note("c").sound("sawtooth").adsr(.01, .2, .5, .3).lpf(800, 4).fm(2, 3).vib(5, .2)`,
  );
  assert.deepEqual(e!.p, {
    attack: 0.01,
    decay: 0.2,
    sustain: 0.5,
    release: 0.3,
    lpf: 800,
    lpq: 4,
    fmi: 2,
    fmh: 3,
    vib: 5,
    vibmod: 0.2,
  });
  const [d] = events(`sound("bd").distort(3, .5, "hard").transient([.5, -.4])`);
  assert.deepEqual(d!.p, {
    distort: 3,
    distortvol: 0.5,
    distorttype: "hard",
    transient: [0.5, -0.4],
  });
});

test("one envelope setting fills in the rest", () => {
  const [d] = events(`note("c").sound("sine").decay(.2)`);
  assert.deepEqual(d!.p, {
    decay: 0.2,
    attack: 0.001,
    sustain: 0,
    release: 0.01,
  });
  const [a] = events(`note("c").sound("sine").attack(.1)`);
  assert.deepEqual(a!.p, {
    attack: 0.1,
    decay: 0.001,
    sustain: 1,
    release: 0.01,
  });
  const [lp] = events(`note("c").sound("sine").lpf(300, undefined, 2)`);
  assert.deepEqual(lp!.p, {
    lpf: 300,
    lpenv: 2,
    lpattack: 0.005,
    lpdecay: 0.14,
    lpsustain: 0,
    lprelease: 0.01,
  });
  const [pe] = events(`note("c").sound("sine").penv(12)`);
  assert.equal(pe!.p!.pattack, 0.2);
  assert.equal(pe!.p!.panchor, 1);
});

test("set() reaches every score parameter; unknown ones warn once", () => {
  const r = one(`sound("bd*2").set({ squiz: 2, vowel: "a", rate: 2 })`);
  assert.deepEqual(r.score.events[0]!.p, { squiz: 2, vowel: "a" });
  assert.deepEqual(
    r.warnings.filter((w) => w.includes("rate")),
    ['"rate" is not a parameter of the score; it is ignored.'],
  );
  const listed = one(`sound("bd").gain([.5, .6])`);
  assert.equal(listed.score.events[0]!.p!.gain, 0.5);
  assert.match(listed.warnings.join(), /"gain" takes one value, not a list/);
  // By its name: also what a method of its own sets, and never by a one-letter name.
  const named = one(
    `note("c").set({ sound: "hh", variant: 2, squiz: 2, lpsync: 2 })`,
  );
  assert.deepEqual(named.warnings, []);
  assert.equal(named.score.events[0]!.p?.squiz, 2);
  for (const key of ["s", "n", "i", "nope"]) {
    const { warnings } = one(`sound("hh").set({ ${key}: 1 })`);
    assert.equal(warnings.length, 1, key);
    assert.match(warnings[0]!, new RegExp(`"${key}"`), key);
  }
  // A byte beat expression is kept as written.
  const expression = "t*(t>>8|t>>9)&46&t>>8";
  assert.equal(
    events(
      `note("c3").sound("bytebeat").set({ byteBeatExpression: "${expression}" })`,
    )[0]?.p?.byteBeatExpression,
    expression,
  );
});

test("sync rates are rounds per bar, in hertz; delaysync is bars, in seconds", () => {
  const r = one(
    `note("c").sound("sine").tremolosync(4).lpsync(2).delay(.5).delaysync(.25)`,
    "bpm: 480, bars: 1",
  );
  // A bar lasts half a second: four rounds a bar are 8 Hz.
  assert.equal(r.score.events[0]!.p!.tremolo, 8);
  assert.equal(r.score.events[0]!.p!.lprate, 4);
  assert.equal(r.score.buses[0]!.delaytime, 0.125);
});

// ---- buses ------------------------------------------------------------------------------------

test("buses are dense and keep their number; feedback and the number of reverbs are limited", () => {
  const r = compile(
    song(`a: sound("bd").bus(3), b: sound("hh"), c: sound("sd").bus(7)`),
  );
  assert.deepEqual(
    r.score.buses.map((o) => o.label),
    [1, 3, 7],
  );
  const byTrack = Object.fromEntries(
    r.score.events.map((e) => [e.track, e.bus ?? 0]),
  );
  assert.deepEqual(byTrack, { 0: 1, 1: 0, 2: 2 });
  // Delay feedback is capped at 0.98.
  assert.equal(
    one(`sound("bd").delay(.5, .25, 1.5)`).score.buses[0]!.delayfeedback,
    0.98,
  );
  // Too many distinct reverbs are refused.
  assert.throws(
    () => one(`sound("bd*20").room(.5, saw.range(.4, 8))`),
    CompileError,
  );
});

test("bus settings change only with notes that send to the effect, inside the song", () => {
  const r = one(`sound("bd*4").room("0.5 0 0.5 0.5", "2 9 4 4")`);
  const [bus] = r.score.buses;
  // Looping: the state at t = 0 is the state at the end of the loop.
  assert.equal(bus!.roomsize, 4);
  // The note without a send (room size 9) changes nothing.
  assert.deepEqual(bus!.changes, [
    { t: 0, roomsize: 2 },
    { t: 1, roomsize: 4 },
  ]);

  // A song that plays once starts with the first value set.
  const once = one(
    `sound("bd*2").delay(.5, "0.3 0.6")`,
    "bars: 1, loop: false, tail: 1",
  ).score;
  assert.equal(once.loop, false);
  assert.equal(once.tail, 1);
  assert.equal(once.buses[0]!.delaytime, 0.3);
  assert.deepEqual(once.buses[0]!.changes, [{ t: 1, delaytime: 0.6 }]);

  // A note nudged to a millionth of a second before the loop's end: its bus change stays
  // inside the loop too.
  const { score } = one(
    `note("c4*2").delay(.3, "0.2 0.3").nudge("0 0.9999998")`,
    "bpm: 120, bars: 1",
  );
  const changes = score.buses[0]!.changes ?? [];
  assert.ok(changes.length > 0);
  for (const change of changes)
    assert.ok(change.t < score.seconds, `${change.t}`);
  for (const event of score.events) assert.ok(event.t < score.seconds);
  // The validator holds bus changes to the same bound as the engine.
  const bad = structuredClone(score);
  bad.buses[0]!.changes![0]!.t = bad.seconds;
  assert.ok(validateScore(bad).some((e) => /changes\[0\]\.t/.test(e)));
});

test("each changes every track", () => {
  const r = compile(
    song(
      `a: sound("bd").room(.2), b: sound("hh").room(.4)`,
      "bars: 1, each: (track) => track.roomsize(5)",
    ),
  );
  assert.equal(r.score.buses[0]!.roomsize, 5);
  assert.throws(
    () => compile(song(`a: sound("bd")`, "each: 3")),
    /each must be a function/,
  );
  assert.throws(
    () => compile(song(`a: sound("bd")`, "each: () => 3")),
    /must return the track/,
  );
});

test("conflicting bus settings across distinct tracks warn; single-track changes and omitted settings do not", () => {
  const conflict = compile(
    song(
      `snare: sound("sd").room(0.3).roomsize(1.5), pad: note("c3").room(0.4).roomsize(3)`,
    ),
  );
  assert.equal(conflict.warnings.length, 1);
  assert.match(
    conflict.warnings[0]!,
    /Bus 1:.*"snare".*"pad".*"roomsize".*1\.5.*3.*\.bus\(\)/,
  );

  // Delay conflict deduplicates per bus and key across many events.
  const delayConflict = compile(
    song(`a: sound("bd*4").delay(0.3, 0.25), b: sound("hh*4").delay(0.2, 0.5)`),
  );
  assert.equal(delayConflict.warnings.length, 1);
  assert.match(delayConflict.warnings[0]!, /Bus 1:.*"a".*"b".*"delaytime"/);

  // One track varying its own roomsize over bars does not warn.
  const singleTrack = compile(
    song(`a: sound("bd*2").room(0.4, "<1.5 3>")`, "bars: 2"),
  );
  assert.deepEqual(singleTrack.warnings, []);

  // Track B omitting roomsize inherits track A's roomsize cleanly without warning.
  const inherited = compile(
    song(`a: sound("sd").room(0.3).roomsize(3), b: sound("hh").room(0.2)`),
  );
  assert.deepEqual(inherited.warnings, []);

  // Matching roomsize or separating buses does not warn.
  const separate = compile(
    song(
      `a: sound("sd").room(0.3).roomsize(1.5), b: note("c3").room(0.4).roomsize(3).bus(2)`,
    ),
  );
  assert.deepEqual(separate.warnings, []);
});

// ---- ducking --------------------------------------------------------------------------------

test(".duck(): the ducked track gets its own bus; kicks, or the track it names, trigger it", () => {
  const r = compile(
    song(`kick: sound("bd*2"),
  bass: note("c2*4").sound("sawtooth").duck(0.3, 0.2),
  hats: sound("hh*4")`),
  );
  const { score } = r;
  assert.deepEqual(
    score.buses.map((o) => o.label),
    [1, "1:bass"],
  );
  const kicks = score.events.filter((e) => e.track === 0);
  assert.equal(kicks.length, 2);
  for (const k of kicks)
    assert.deepEqual(k.p, {
      duckbus: [1],
      duckdepth: [0.3],
      duckattack: [0.2],
      duckonset: [0.001],
    });
  for (const b of score.events.filter((e) => e.track === 1)) {
    assert.equal(b.bus, 1);
    assert.equal(b.p, undefined);
  }
  for (const h of score.events.filter((e) => e.track === 2))
    assert.equal(h.p, undefined);

  // By another track: its notes trigger, the kick does not.
  const named = compile(
    song(`kick: sound("bd*2"),
  snare: sound("~ sd"),
  pad: note("c3").sound("sawtooth").duck(0.5, 0.3, "snare")`),
  ).score;
  const triggers = named.events.filter((e) => e.p?.duckbus);
  assert.deepEqual(
    triggers.map((e) => named.tracks[e.track]!.name),
    ["snare"],
  );
  assert.deepEqual(triggers[0]!.p!.duckdepth, [0.5]);
  assert.throws(() => events(`sound("bd").duck(2)`), /between 0 and 0.9/);

  // By a track the song does not have: a warning.
  const missing = compile(
    song(`kick: sound("bd*4"), bass: note("c2*4").duck(.5, .2, "kik")`),
  );
  assert.deepEqual(missing.warnings, [
    '.duck() of "bass" names the track "kik", which the song does not have; nothing ducks it.',
  ]);

  // Static .duck() does not warn.
  const staticDuck = compile(
    song(`kick: sound("bd*4"), bass: note("c2*4").duck(0.5, 0.2)`),
  );
  assert.deepEqual(staticDuck.warnings, []);

  // Time-varying duck settings warn once per track that only the first note's settings apply.
  const varyingEvery = compile(
    song(
      `kick: sound("bd*2"), bass: note("c2*2").duck(0.2, 0.2).every(2, (p) => p.duck(0.8, 0.2))`,
      "bars: 2",
    ),
  );
  assert.equal(varyingEvery.warnings.length, 1);
  assert.match(
    varyingEvery.warnings[0]!,
    /\.duck\(\) on track "bass".*first note/,
  );

  const varyingSet = compile(
    song(
      `kick: sound("bd*2"), bass: note("c2*2").set({ duckedby: "kick", duckdepth: "<0.2 0.8>" })`,
      "bars: 2",
    ),
  );
  assert.equal(varyingSet.warnings.length, 1);
  assert.match(
    varyingSet.warnings[0]!,
    /\.duck\(\) on track "bass".*first note/,
  );
});

test("duckbus targets are mapped to dense buses", () => {
  const r = compile(
    song(
      `a: sound("bd*2").set({ duckbus: 2, duckdepth: .5 }), b: note("c2").sound("sine").bus(2)`,
    ),
  );
  const [k] = r.score.events.filter((e) => e.track === 0);
  assert.deepEqual(k!.p, {
    duckbus: [1],
    duckdepth: [0.5],
    duckattack: [0.1],
    duckonset: [0.003],
  });
});

// ---- tracks, limits ----------------------------------------------------------------

test("intensity groups of song() become track thresholds, lowest first", () => {
  const r = compile(
    song(
      `0.7: { c: sound("sd") }, a: sound("bd"), 1: { d: sound("oh") }, 0.4: { b: sound("hh"), b2: sound("cp") }`,
      "bars: 2",
    ),
  );
  assert.deepEqual(r.score.tracks, [
    { name: "a" },
    { name: "b", intensity: 0.4 },
    { name: "b2", intensity: 0.4 },
    { name: "c", intensity: 0.7 },
    { name: "d", intensity: 1 },
  ]);
  // Every event belongs to its track, whatever the order written.
  const sounds = r.score.events.map((e) => [e.track, sample(e)]);
  assert.ok(sounds.some(([t, s]) => t === 3 && s === "uzu/sd/0"));
  assert.ok(sounds.some(([t, s]) => t === 0 && s === "uzu/bd/0"));
});

test("limits: tracks, song length", () => {
  const many = Array.from({ length: 33 }, (_, i) => `t${i}: sound("bd")`).join(
    ", ",
  );
  assert.throws(() => compile(song(many)), /at most 32 tracks/);
  assert.throws(
    () => compile(song(`a: sound("bd")`, "bpm: 20, bars: 200")),
    /at most 2048 s/,
  );
});

test("errors of a part name its track, and its line where a step cannot be read", () => {
  assert.throws(
    () => compile(song(`lead: degree("0 2").add(.5)`)),
    (error: unknown) =>
      error instanceof CompileError &&
      error.message === 'Track "lead": Scale degrees are whole numbers.',
  );
  // A step that cannot be read names its line as well.
  for (const [part, message] of [
    [`note("c4 zz")`, /^Line 3: Track "lead": .*zz/],
    [
      `degree("0 x").scale("C4:minor")`,
      /^Line 3: Track "lead": degree\(\) takes whole numbers, not "x"/,
    ],
    [`chord("C Xq")`, /^Line 3: Track "lead": .*Xq/],
  ] as const)
    assert.throws(
      () =>
        compile(
          `const kick = sound("bd");\n\nconst lead = ${part};\nexport default song({ bars: 1 }, { kick, lead });`,
        ),
      (error: unknown) =>
        error instanceof CompileError && message.test(error.message),
      part,
    );
  assert.throws(
    () => one('degree("0 0.5").sound("sine")'),
    /Line 1: .*whole numbers, not "0\.5"/,
  );
  assert.throws(
    () => one('chord("C").arp("0 bad").sound("sine")'),
    /Line 1: .*arp\(\) picks with whole numbers, not "bad"/,
  );
});

test("source locations are kept per event", () => {
  const source = song(`a: sound("bd sd").struct("x x")`);
  const r = compile(source);
  assert.deepEqual(
    r.locations.map((l) => l!.map((x) => source.slice(x.start, x.end))),
    [
      ["bd", "x"],
      ["sd", "x"],
    ],
  );
});

test("compiling is deterministic, and the seed changes what is random", () => {
  const code = (seed: number) =>
    song(
      `a: sound("hh*8?").gain(rand), b: note("<c e g>").sound("sine").room(.3)`,
      `bars: 4, seed: ${seed}`,
    );
  assert.equal(
    JSON.stringify(compile(code(1)).score),
    JSON.stringify(compile(code(1)).score),
  );
  assert.notEqual(
    JSON.stringify(compile(code(1)).score.events),
    JSON.stringify(compile(code(2)).score.events),
  );
});

test("a 2000-event song compiles quickly", () => {
  const code = song(
    `hats: sound("hh*16").gain(".4 .6").pan(sine),
  bass: note("c2 eb2 g2 bb2").fast(2).sound("sawtooth").lpf(sine.range(300, 900)).decay(.2),
  lead: degree("0 2 4 7").scale("C:minor").sound("triangle").fast(2).room(.3)`,
    "bars: 64",
  );
  const program = evaluate(code);
  compileProgram(program); // warm up
  const start = performance.now();
  const { score } = compileProgram(program);
  const ms = performance.now() - start;
  assert.ok(score.events.length >= 2000, `${score.events.length} events`);
  assert.ok(ms < 300, `${ms.toFixed(0)} ms`);
});

// ---- registry and validator -----------------------------------------------------------------------

test("registry coverage", () => {
  const c = registryCoverage();
  assert.equal(c.uzu, 15);
  assert.equal(c.gm, 128);
  assert.ok(c.dirt > 200);
  assert.ok(c.machines > 700);
  assert.ok(c.vcsl > 60);
  const registry = new SampleRegistry();
  assert.equal(registry.resolve("sawtooth").kind, "synth");
  assert.equal(registry.resolve("nope").kind, "unknown");
});

test("the validator rejects malformed scores", () => {
  const { score } = one(`sound("bd sd")`);
  assert.deepEqual(validateScore(score), []);
  const bad = structuredClone(score) as unknown as Record<string, unknown>;
  (bad.events as Record<string, unknown>[])[0]!.t = -1;
  (bad.events as Record<string, unknown>[])[1]!.src = { sample: "missing" };
  bad.seconds = 99;
  const errors = validateScore(bad);
  assert.ok(errors.some((e) => e.startsWith("events[0].t")));
  assert.ok(errors.some((e) => e.startsWith("events[1].src.sample")));
  assert.ok(errors.some((e) => e.startsWith("seconds")));
  assert.deepEqual(validateScore(null), ["score: not an object"]);
});
