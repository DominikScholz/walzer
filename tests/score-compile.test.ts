// The score compiler (src/score/compile.ts) and sample registry (src/score/samples.ts):
// loop length, seconds and gates, orbits and their changes, ducking, pitch, sample
// resolution, default omission and limits. Every score is checked with validateScore.

import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/pattern/evaluate.ts";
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
const events = (code: string) => compile(code).score.events;
const sample = (e: EventV2) => ("sample" in e.src ? e.src.sample : undefined);
const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

// ---- loop length -------------------------------------------------------------------------

test("loop length: the period of the tracks", () => {
  assert.equal(compile(`s("bd sd")`).score.cycles, 1);
  assert.equal(compile(`s("<bd sd hh>")`).score.cycles, 3);
  assert.equal(compile(`s("bd sd").slow(4)`).score.cycles, 4);
  assert.equal(compile(`$: s("<bd sd>")\n$: note("<c e g>")`).score.cycles, 6);
  assert.equal(compile(`s("bd").every(4, fast(2))`).score.cycles, 4);
  assert.equal(
    compile(`arrange([3, s("bd*2")], [2, s("hh*4")])`).score.cycles,
    5,
  );
  // A continuous signal sampled at onsets repeats with its own period.
  assert.equal(
    compile(`s("hh*8").lpf(sine.range(200, 900).slow(4))`).score.cycles,
    4,
  );
});

test("loop length: randomness repeats with the loop", () => {
  assert.equal(
    compile(`s("hh*8?").sometimes(x => x.speed(2))`).score.cycles,
    1,
  );
  assert.equal(compile(`s("<bd sd>").degradeBy(.5)`).score.cycles, 2);
  assert.equal(compile(`n(irand(8).segment(4)).s("hh")`).score.cycles, 1);
});

test("loop length: song bars win; no period means the 64-cycle cap with a warning", () => {
  const program = evaluate(`song({ bars: 3 }, { a: s("<bd sd>") })`);
  assert.equal(compileProgram(program).score.cycles, 3);
  const long = compile(`s("bd").slow(100)`);
  assert.equal(long.score.cycles, 64);
  assert.match(long.warnings.join(), /does not repeat within 64 cycles/);
  const lcm = compile(
    `$: s("<a b c d e f g>")\n$: s("<a b c d e f g h i j k>")`,
  );
  assert.equal(lcm.score.cycles, 64);
  assert.match(lcm.warnings.join(), /line up after 77 cycles/);
  // A period between half the cap and the cap is confirmed and kept.
  assert.equal(compile(`s("bd").slow(40)`).score.cycles, 40);
});

test("loop length: .during() windows extend the loop to hold them", () => {
  const r = compile(`$: s("bd")\n$: s("hh").during("4-6")`);
  assert.equal(r.score.cycles, 6);
  assert.deepEqual(
    r.score.events.filter((e) => e.track === 1).map((e) => e.t),
    [8, 10],
  );
});

// ---- time -------------------------------------------------------------------------------

test("onsets and gates are in seconds", () => {
  const ev = events(`setcps(0.5)\nnote("c [e g]").s("sine")`);
  assert.deepEqual(
    ev.map((e) => [e.t, e.d]),
    [
      [0, 1],
      [1, 0.5],
      [1.5, 0.5],
    ],
  );
  const score = compile(`setcps(2)\ns("bd*4")`).score;
  assert.equal(score.seconds, 0.5);
  assert.equal(score.cps, 2);
});

test("clip multiplies the gate, duration replaces the length (in cycles)", () => {
  const [a] = events(`note("c d").s("sine").clip(.5)`);
  assert.equal(a!.d, 0.5);
  const [b] = events(`note("c d").s("sine").duration(.25)`);
  assert.equal(b!.d, 0.5);
  const [c] = events(`note("c d").s("sine").duration(.25).clip(2)`);
  assert.equal(c!.d, 1);
});

test("nudge shifts the onset in seconds, wrapping at the loop", () => {
  const ev = events(`s("bd sd").nudge("0.1 -1.2")`);
  close(ev[0]!.t, 0.1);
  close(ev[1]!.t, 1.8 - 0); // 1 - 1.2 wraps to 1.8
});

// ---- pitch ------------------------------------------------------------------------------

test("note names use JavaScript-notation octaves; numbers are MIDI; freq becomes a note", () => {
  const ev = events(`note("c4 a4 c eb2 61.5").s("sine")`);
  assert.deepEqual(
    ev.map((e) => e.note),
    [60, 69, 48, 39, 61.5],
  );
  const [f] = events(`freq(440).s("sawtooth")`);
  assert.equal(f!.note, 69);
  const [g] = events(`n("0 2").scale("C4:major").s("triangle")`);
  assert.equal(g!.note, 60);
});

test("synths without a note play C2; bare n on a synth is ignored", () => {
  const ev = events(`s("sawtooth").n("<0 12>")`);
  assert.equal(ev[0]!.note, 36);
  const [t] = events(`n("3")`);
  assert.deepEqual(t!.src, { wave: "triangle" });
  assert.equal(t!.note, 36);
});

test("samples play at their recorded pitch, or against root C2 with a note", () => {
  const [plain] = events(`s("bd")`);
  assert.equal(plain!.note, undefined);
  assert.deepEqual(plain!.src, { sample: "uzu/bd/0" });
  const [pitched] = events(`s("bd").note("c3")`);
  assert.equal(pitched!.note, 48);
  assert.deepEqual(pitched!.src, { sample: "uzu/bd/0", root: 36 });
});

// ---- sources ------------------------------------------------------------------------------

test("sample variants wrap, count from the end and round", () => {
  const ids = events(`s("hh:0 hh:1 hh:7 hh:-1").n(0)`).map(sample);
  assert.deepEqual(ids, ["uzu/hh/0", "uzu/hh/0", "uzu/hh/0", "uzu/hh/0"]);
  const variants = events(`s("hh*5").n("1 7 -1 0.5 -2")`).map(sample);
  assert.deepEqual(variants, [
    "uzu/hh/1",
    "uzu/hh/2",
    "uzu/hh/4",
    "uzu/hh/1",
    "uzu/hh/3",
  ]);
});

const MACHINES = "samples('github:geikha/tidal-drum-machines')\n";
const DIRT = "samples('github:tidalcycles/dirt-samples')\n";

test("banks resolve to the drum machines pack once loaded, with short names; missing sounds drop", () => {
  const r = compile(`${MACHINES}s("bd sd").bank("RolandTR909")`);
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
  assert.deepEqual(events(`${MACHINES}s("bd").bank("tr909")`).map(sample), [
    "tdm/RolandTR909_bd/0",
  ]);
  // The earlier home of the pack works too.
  assert.deepEqual(
    events(
      `samples('github:ritchse/tidal-drum-machines')\ns("bd").bank("RolandTR909")`,
    ).map(sample),
    ["tdm/RolandTR909_bd/0"],
  );
  const missing = compile(`${MACHINES}s("bd nosuchsound").bank("RolandTR909")`);
  assert.equal(missing.score.events.length, 1);
  assert.match(missing.warnings.join(), /no sound "RolandTR909_nosuchsound"/);
});

test("without the opt-in, drum-machine banks and Dirt-Samples names stay unresolved", () => {
  const banked = compile(`s("bd sd").bank("RolandTR909")`);
  assert.equal(banked.score.events.length, 0, "missing: events dropped");
  assert.deepEqual(banked.needsOptIn, ["machines"]);
  assert.ok(
    banked.warnings.includes(
      `Bank "RolandTR909" (RolandTR909_bd) is a bank of the drum machines pack. Add samples('github:geikha/tidal-drum-machines') to fetch it at runtime (no licence published; not for shipping). Until then its events are dropped.`,
    ),
    banked.warnings.join("\n"),
  );
  const dirt = compile(`s("arpy jvbass:2")`);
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
  assert.deepEqual(compile(`s("RolandTR909_bd")`).needsOptIn, ["machines"]);
  // Names the bundled kit has stay bundled; the opt-in is additive: even with
  // Dirt-Samples loaded, Walzer's own sounds win and the pack only adds what it alone has.
  const kit = compile(`s("bd sd hh")`);
  assert.equal(kit.needsOptIn, undefined);
  assert.ok(Object.values(kit.sources).every((s) => s.bundled));
  const opted = compile(`${DIRT}s("bd sd hh arpy")`);
  assert.deepEqual(Object.keys(opted.sources).sort(), [
    "dirt/arpy/0",
    "uzu/bd/0",
    "uzu/hh/0",
    "uzu/sd/0",
  ]);
  // Plain typos are unknown, with no opt-in hint.
  const typo = compile(`s("nosuchsoundatall")`);
  assert.equal(typo.needsOptIn, undefined);
  assert.match(typo.warnings.join(), /Unknown sound "nosuchsoundatall"/);
  // With Dirt-Samples loaded, a bank is still gated until the machines are loaded too.
  assert.deepEqual(compile(`${DIRT}s("bd").bank("RolandTR909")`).needsOptIn, [
    "machines",
  ]);
});

test("Walzer names, presets and the reference's names map onto bundled sounds", () => {
  const ids = events(`s("kick snare piano gm_piano")`).map(sample);
  assert.equal(ids[0], "sp-bd-haus");
  assert.equal(ids[1], "sp-sn-dolf");
  assert.match(ids[2]!, /^grand-/);
  assert.match(ids[3]!, /^font-/);
  const [bass] = events(`note("c2").s("bass").lpf(400)`);
  assert.deepEqual(bass!.src, { wave: "sawtooth" });
  assert.equal(bass!.p!.cutoff, 400);
  assert.equal(bass!.p!.decay, 0.22);
  const [keys] = events(`note("c4").s("keys")`);
  assert.equal(keys!.p!.fmi, 1.2);
});

test("on-demand sources: FluidR3 soundfonts, VCSL, Dirt-Samples", () => {
  const r = compile(`${DIRT}s("gm_flute glockenspiel jvbass:2").note("c5")`);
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
  assert.ok(compile(`s("bd")`).score.assets!["uzu/bd/0"]!.frames! > 0);
});

test("the program's own sample maps come first; unknown packs resolve at runtime", () => {
  const own = compile(
    `samples({ bd: ['a.wav', 'b.wav'] }, 'https://x.org/')\ns("bd:1")`,
  );
  assert.equal(sample(own.score.events[0]!), "smp0/bd/1");
  assert.equal(own.sources["smp0/bd/1"]!.url, "https://x.org/b.wav");
  const pitched = compile(
    `samples({ keys: { c3: 'c.wav', g3: 'g.wav' } })\nnote("f3").s("keys")`,
  );
  const [k] = pitched.score.events;
  assert.equal(pitched.sources[sample(k!)!]!.url, "g.wav");
  assert.ok("sample" in k!.src && k!.src.root === 55);
  const ext = compile(`samples('github:someone/kit')\ns("thing:3 bd")`);
  const [thing, bd] = ext.score.events;
  assert.equal(sample(thing!), "ext/thing/3");
  assert.deepEqual(ext.sources["ext/thing/3"]!.manifests, [
    "https://raw.githubusercontent.com/someone/kit/main/strudel.json",
  ]);
  assert.equal(sample(bd!), "uzu/bd/0");
  // An opt-in pack loaded with samples() only adds names: the bundled kit keeps bd.
  const dirt = compile(
    `samples('github:tidalcycles/dirt-samples')\ns("bd arpy")`,
  );
  assert.deepEqual(dirt.score.events.map(sample), ["uzu/bd/0", "dirt/arpy/0"]);
});

test("unknown sounds warn and play a sine at the note", () => {
  const r = compile(`note("e4").s("nosuchthing")`);
  assert.deepEqual(r.score.events[0]!.src, { wave: "sine" });
  assert.equal(r.score.events[0]!.note, 64);
  assert.match(r.warnings.join(), /Unknown sound "nosuchthing"/);
});

test("gating: samples ring unless clip, loop or release is set", () => {
  const [ring, clipped, released] = events(
    `stack(s("oh"), s("oh").clip(.5), s("oh").release(.2))`,
  );
  assert.deepEqual(ring!.src, { sample: "uzu/oh/0" });
  assert.equal("sample" in clipped!.src && clipped!.src.gated, true);
  assert.equal("sample" in released!.src && released!.src.gated, true);
  const [looped] = events(`s("oh").loop(1).loopBegin(.25).loopEnd(.5)`);
  assert.ok(
    "sample" in looped!.src &&
      looped!.src.gated &&
      looped!.src.loop![1]! > looped!.src.loop![0]!,
  );
  assert.equal(looped!.p?.loop, undefined);
});

test("unit('c') speeds need the sample length: known when bundled, else deferred", () => {
  const bundled = compile(`s("oh").speed(1).unit("c")`);
  const [e] = bundled.score.events;
  close(
    e!.p!.speed as number,
    bundled.score.assets!["uzu/oh/0"]!.frames! / 44100,
  );
  const remote = compile(`${DIRT}s("breaks165").loopAt(2)`);
  assert.equal(remote.deferred.length, remote.score.events.length);
  assert.equal(remote.deferred[0]!.asset, "dirt/breaks165/0");
  assert.equal(remote.deferred[0]!.speed, 0.25);
});

// ---- controls -------------------------------------------------------------------------------

test("defaults are left out of p; other values are written", () => {
  const [a, b] = events(`s("bd*2").gain("0.8 1").pan(".5")`);
  assert.equal(a!.p, undefined);
  assert.deepEqual(b!.p, { gain: 1 });
});

test("one envelope control fills in the rest by the reference's rules", () => {
  const [d] = events(`note("c").s("sine").decay(.2)`);
  assert.deepEqual(d!.p, {
    decay: 0.2,
    attack: 0.001,
    sustain: 0,
    release: 0.01,
  });
  const [a] = events(`note("c").s("sine").attack(.1)`);
  assert.deepEqual(a!.p, {
    attack: 0.1,
    decay: 0.001,
    sustain: 1,
    release: 0.01,
  });
  const [lp] = events(`note("c").s("sine").lpf(300).lpenv(2)`);
  assert.deepEqual(lp!.p, {
    cutoff: 300,
    lpenv: 2,
    lpattack: 0.005,
    lpdecay: 0.14,
    lpsustain: 0,
    lprelease: 0.01,
  });
  const [pe] = events(`note("c").s("sine").penv(12)`);
  assert.equal(pe!.p!.pattack, 0.2);
  assert.equal(pe!.p!.panchor, 1);
});

test("composites use the first value; unknown and ignored controls warn once", () => {
  const r = compile(`s("bd*2").crush("4:.5").rate(2).color("red")`);
  assert.equal(r.score.events[0]!.p!.crush, 4);
  assert.equal(r.warnings.filter((w) => w.includes("crush")).length, 1);
  assert.match(r.warnings.join(), /"rate" has no effect/);
  assert.ok(!r.warnings.join().includes("color"));
});

test("sync rates convert to hertz; delaysync to seconds", () => {
  const r = compile(
    `setcps(2)\nnote("c").s("sine").tremolosync(4).delay(.5).delaysync(.25)`,
  );
  assert.equal(r.score.events[0]!.p!.tremolo, 8);
  assert.equal(r.score.orbits[0]!.delaytime, 0.125);
});

test("setGainCurve is applied to every gain", () => {
  const [e] = events(`setGainCurve(x => x * x)\ns("bd").gain(.5)`);
  assert.equal(e!.p!.gain, 0.25);
});

// ---- orbits -----------------------------------------------------------------------------------

test("orbits are dense and keep their label", () => {
  const r = compile(`$: s("bd").orbit(3)\n$: s("hh")\n$: s("sd").orbit(7)`);
  assert.deepEqual(
    r.score.orbits.map((o) => o.label),
    [1, 3, 7],
  );
  const byTrack = Object.fromEntries(
    r.score.events.map((e) => [e.track, e.orbit ?? 0]),
  );
  assert.deepEqual(byTrack, { 0: 1, 1: 0, 2: 2 });
});

test("bus settings change only with events that send to the effect", () => {
  const r = compile(`s("a b c d").s("bd")
  .room("0.5 0 0.5 0.5").roomsize("2 9 4 4")`);
  const [orbit] = r.score.orbits;
  // Looping: the state at t = 0 is the state at the end of the loop.
  assert.equal(orbit!.roomsize, 4);
  // The event without a send (roomsize 9) changes nothing.
  assert.deepEqual(orbit!.changes, [
    { t: 0, roomsize: 2 },
    { t: 1, roomsize: 4 },
  ]);
});

test("one-shot scores start with the first value set", () => {
  const program = evaluate(
    `song({ loop: false, tail: 1 }, { x: s("bd*2").delay(.5).delaytime("0.3 0.6") })`,
  );
  const { score } = compileProgram(program);
  assert.equal(score.loop, false);
  assert.equal(score.tail, 1);
  assert.equal(score.orbits[0]!.delaytime, 0.3);
  assert.deepEqual(score.orbits[0]!.changes, [{ t: 1, delaytime: 0.6 }]);
});

test("delay feedback is capped at 0.98", () => {
  const r = compile(`s("bd").delay(.5).delayfeedback(1.5)`);
  assert.equal(r.score.orbits[0]!.delayfeedback, 0.98);
});

test("too many distinct reverbs are rejected", () => {
  assert.throws(
    () => compile(`s("bd*20").room(.5).roomsize(run(20).add(1).mul(.4))`),
    CompileError,
  );
});

// ---- ducking --------------------------------------------------------------------------------

test("Walzer .duck(): the ducked track gets its own orbit; kicks trigger it", () => {
  const r = compile(`kick: s("bd*2")
bass: note("c2*4").s("sawtooth").duck(0.3, 0.2)
hats: s("hh*4")`);
  const { score } = r;
  assert.deepEqual(
    score.orbits.map((o) => o.label),
    [1, "1:bass"],
  );
  const kicks = score.events.filter((e) => e.track === 0);
  for (const k of kicks)
    assert.deepEqual(k.p, {
      duckorbit: [1],
      duckdepth: [0.3],
      duckattack: [0.2],
      duckonset: [0.001],
    });
  for (const b of score.events.filter((e) => e.track === 1)) {
    assert.equal(b.orbit, 1);
    assert.equal(b.p, undefined);
  }
  for (const h of score.events.filter((e) => e.track === 2))
    assert.equal(h.p, undefined);
});

test("duckorbit targets are mapped to dense orbits", () => {
  const r = compile(
    `$: s("bd*2").duckorbit(2).duckdepth(.5)\n$: note("c2").s("sine").orbit(2)`,
  );
  const [k] = r.score.events.filter((e) => e.track === 0);
  assert.deepEqual(k!.p, {
    duckorbit: [1],
    duckdepth: [0.5],
    duckattack: [0.1],
    duckonset: [0.003],
  });
});

// ---- tracks, limits ----------------------------------------------------------------

test("intensity: song() groups and .intensity() become track thresholds", () => {
  const r = compileProgram(
    evaluate(
      `song({ bars: 2 }, { a: s("bd"), b: s("hh").intensity(.4), 0.7: { c: s("sd") } })`,
    ),
  );
  assert.deepEqual(r.score.tracks, [
    { name: "a" },
    { name: "b", intensity: 0.4 },
    { name: "c", intensity: 0.7 },
  ]);
});

test("limits: tracks, loop length", () => {
  const many = Array.from({ length: 33 }, (_, i) => `t${i}: s("bd")`).join(
    "\n",
  );
  assert.throws(() => compile(many), /at most 32 tracks/);
  assert.throws(
    () =>
      compileProgram(
        evaluate(`setcps(0.01)\nsong({ bars: 30 }, { a: s("bd") })`),
      ),
    /at most 2048 s/,
  );
});

test("source locations are kept per event", () => {
  const source = `$: s("bd sd")`;
  const r = compile(source);
  assert.deepEqual(
    r.locations.map((l) => source.slice(l![0]!.start, l![0]!.end)),
    ["bd", "sd"],
  );
});

test("old chord() songs are voiced when the chords have no notes", () => {
  const ev = events(`chord("<C Am>").s("sawtooth")`);
  assert.ok(ev.length >= 3);
  assert.ok(ev.every((e) => typeof e.note === "number"));
});

test("compiling is deterministic", () => {
  const code = `$: s("hh*8?").gain(rand)\n$: note("<c e g>").s("sine").room(.3)`;
  assert.equal(
    JSON.stringify(compile(code).score),
    JSON.stringify(compile(code).score),
  );
});

test("a 2000-event loop compiles quickly", () => {
  const code = `setcps(.5)
$: s("hh*16").gain(".4 .6").pan(sine)
$: note("c2 eb2 g2 bb2".fast(2)).s("sawtooth").lpf(sine.range(300,900)).decay(.2)
$: n("0 2 4 7").scale("C:minor").s("triangle").fast(2).room(.3)
song({ bars: 64 }, {})`;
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
  const { score } = compile(`s("bd sd")`);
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
