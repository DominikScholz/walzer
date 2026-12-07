// The code runner (src/pattern/evaluate.ts): labels and muting, the last expression,
// tempo, samples() sources, song(), ignored visuals, string locations,
// top-level await and error positions.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EvaluationError,
  evaluate,
  transpile,
  type Program,
} from "../src/pattern/evaluate.ts";
import { literalText, type Pattern } from "../src/pattern/index.ts";

const names = (p: Program) => p.tracks.map((t) => t.name);
const values = (pat: Pattern, begin = 0, end = 1) =>
  pat.queryArc(begin, end).map((h) => h.value);
const track = (p: Program, name: string) => {
  const found = p.tracks.find((t) => t.name === name);
  assert.ok(found, `no track ${name}`);
  return found.pattern;
};

// ---- labels and tracks ---------------------------------------------------------------

test("$: lines become numbered tracks, named labels keep their name", () => {
  const p = evaluate(`$: s("bd sd")
hats: s("hh*4")
$: note("c e")`);
  assert.deepEqual(names(p), ["$1", "hats", "$2"]);
  assert.deepEqual(values(track(p, "$1")), [{ s: "bd" }, { s: "sd" }]);
  assert.equal(values(track(p, "hats")).length, 4);
});

test("a leading underscore mutes a track", () => {
  const p = evaluate(`_$: s("bd")
$: s("hh")
_lead: note("c")
bass: note("c2")`);
  assert.deepEqual(names(p), ["$1", "bass"]);
});

test("a label body may continue over several lines", () => {
  const p = evaluate(`lead: note("c d")
  .s("square")
  .lpf(800)`);
  assert.deepEqual(values(track(p, "lead")), [
    { note: "c", s: "square", cutoff: 800 },
    { note: "d", s: "square", cutoff: 800 },
  ]);
});

test("a later track with the same name replaces the earlier one", () => {
  const p = evaluate(`kick: s("bd")\nkick: s("bd*2")`);
  assert.deepEqual(names(p), ["kick"]);
  assert.equal(values(track(p, "kick")).length, 2);
});

test(".p(name) and .play() name tracks too", () => {
  const p = evaluate(
    `s("bd").p("drums")\nnote("c").play()\ns("hh").p("_muted")`,
  );
  assert.deepEqual(names(p), ["drums", "$1"]);
});

test("without labels the last pattern expression plays", () => {
  const p = evaluate(`const a = s("bd")\ns("hh")\na.fast(2)`);
  assert.deepEqual(names(p), ["main"]);
  assert.equal(values(track(p, "main")).length, 2);
  // A non-pattern statement after it does not hide it.
  const q = evaluate(`note("c e g")\nsetcps(1)`);
  assert.equal(values(track(q, "main")).length, 3);
});

test("no pattern at all gives a warning, not an error", () => {
  const p = evaluate(`const x = 1`);
  assert.equal(p.tracks.length, 0);
  assert.match(p.warnings.join(), /Nothing to play/);
});

test("hush() drops the tracks defined before it", () => {
  const p = evaluate(`$: s("bd")\nhush()\n$: s("hh")`);
  assert.deepEqual(names(p), ["$2"]);
});

test("all() and each() transform every track", () => {
  const p = evaluate(`$: s("bd")\n$: s("hh")\nall(x => x.fast(2))`);
  for (const t of p.tracks) assert.equal(values(t.pattern).length, 2);
  const q = evaluate(`each(x => x.gain(.5))\n$: s("bd")`);
  assert.deepEqual(values(q.tracks[0]!.pattern), [{ s: "bd", gain: 0.5 }]);
});

// ---- tempo ---------------------------------------------------------------------------

test("default tempo is 0.5 cps; setcps and setcpm change it", () => {
  assert.equal(evaluate(`s("bd")`).cps, 0.5);
  assert.equal(evaluate(`setcps(1)\ns("bd")`).cps, 1);
  assert.equal(evaluate(`setCps(.75)\ns("bd")`).cps, 0.75);
  assert.equal(evaluate(`setcpm(120/4)\ns("bd")`).cps, 0.5);
  assert.equal(evaluate(`setCpm(90)\ns("bd")`).cps, 1.5);
  assert.throws(() => evaluate(`setcps(0)`), EvaluationError);
});

test("loopAt reads the tempo set before it", () => {
  const p = evaluate(`setcps(1)\ns("x").loopAt(2)`);
  const [v] = values(track(p, "main"), 0, 1) as { speed: number }[];
  assert.equal(v!.speed, 0.5);
});

// ---- samples() -----------------------------------------------------------------------

test("samples('github:user/repo') records the repository's sample map", () => {
  const p = evaluate(`samples('github:tidalcycles/dirt-samples')\ns("bd")`);
  assert.deepEqual(p.samples, [
    {
      kind: "github",
      spec: "github:tidalcycles/dirt-samples",
      user: "tidalcycles",
      repo: "dirt-samples",
      branch: "main",
      base: "https://raw.githubusercontent.com/tidalcycles/dirt-samples/main/",
      manifest:
        "https://raw.githubusercontent.com/tidalcycles/dirt-samples/main/strudel.json",
    },
  ]);
  const q = evaluate(`samples("github:someone/kit/dev")\ns("bd")`);
  const [source] = q.samples;
  assert.equal(source!.kind, "github");
  assert.equal(
    source!.kind === "github" && source.manifest,
    "https://raw.githubusercontent.com/someone/kit/dev/strudel.json",
  );
});

test("samples(url) records a sample map URL", () => {
  const p = evaluate(`samples('https://example.com/kit/strudel.json')`);
  assert.deepEqual(p.samples, [
    {
      kind: "url",
      manifest: "https://example.com/kit/strudel.json",
      base: "https://example.com/kit/",
    },
  ]);
  const q = evaluate(`samples('https://example.com/kit')`);
  assert.equal(
    q.samples[0]!.kind === "url" && q.samples[0]!.manifest,
    "https://example.com/kit/strudel.json",
  );
});

test("samples({...}, base) maps names to files, with pitches for note keys", () => {
  const p = evaluate(`samples({
  kick: 'bd.wav',
  hat: ['h1.wav', 'https://cdn.example.com/h2.wav'],
  keys: { c3: 'k-c3.wav', g3: ['k-g3.wav'] },
  _base: 'ignored',
}, 'https://example.com/s')`);
  assert.deepEqual(p.samples, [
    {
      kind: "map",
      base: "https://example.com/s/",
      sounds: {
        kick: [{ url: "https://example.com/s/bd.wav" }],
        hat: [
          { url: "https://example.com/s/h1.wav" },
          { url: "https://cdn.example.com/h2.wav" },
        ],
        keys: [
          { url: "https://example.com/s/k-c3.wav", note: 48 },
          { url: "https://example.com/s/k-g3.wav", note: 55 },
        ],
      },
    },
  ]);
  // A _base key and a github: base work too.
  const q = evaluate(`samples({ _base: 'github:me/drums', bd: 'bd/1.wav' })`);
  assert.equal(
    q.samples[0]!.kind === "map" && q.samples[0]!.sounds.bd![0]!.url,
    "https://raw.githubusercontent.com/me/drums/main/bd/1.wav",
  );
});

test("unsupported sample sources warn and are skipped", () => {
  const p = evaluate(`samples('shabda:dog')\ns("bd")`);
  assert.equal(p.samples.length, 0);
  assert.match(p.warnings.join(), /shabda:dog/);
});

test("soundAlias and aliasBank are recorded", () => {
  const p = evaluate(
    `soundAlias('RolandTR808_bd', 'kick')\naliasBank('RolandTR909', 'tr9')`,
  );
  assert.deepEqual(p.soundAliases, { kick: "RolandTR808_bd" });
  assert.deepEqual(p.bankAliases, { tr9: "RolandTR909" });
});

// ---- top-level await -------------------------------------------------------------------

test("top-level await works and stays synchronous", () => {
  const p = evaluate(`await samples('github:tidalcycles/dirt-samples')
const kit = await samples({ x: 'x.wav' })
$: s("bd")`);
  assert.equal(p.samples.length, 2);
  assert.deepEqual(names(p), ["$1"]);
  // await inside an async function is left alone.
  assert.doesNotThrow(() => evaluate(`const f = async () => await 1\ns("bd")`));
});

test("awaiting a real promise warns", () => {
  const p = evaluate(`await new Promise(() => {})\ns("bd")`);
  assert.match(p.warnings.join(), /await/);
});

// ---- song() ----------------------------------------------------------------------------

test("song() sets the title, tempo, bars, seed, tail and master", () => {
  const p = evaluate(`const kick = s("bd*4")
song({ title: "Test", bpm: 120, bars: 8, seed: 7, tail: 2, loop: false,
  master: { gain: 0.5, limiter: "hard", compressor: { ratio: 4 } } }, { kick })`);
  assert.equal(p.title, "Test");
  assert.equal(p.cps, 0.5);
  assert.equal(p.cycles, 8);
  assert.equal(p.seed, 7);
  assert.equal(p.tail, 2);
  assert.equal(p.loop, false);
  assert.deepEqual(p.master, {
    gain: 0.5,
    dc: 5,
    limiter: "hard",
    ceiling: 0,
    compressor: {
      threshold: -3,
      ratio: 4,
      knee: 10,
      attack: 0.005,
      release: 0.05,
      makeup: 0,
    },
  });
  assert.deepEqual(names(p), ["kick"]);
});

test("song() intensity groups set thresholds, lowest first", () => {
  const p =
    evaluate(`const a = s("bd"), b = s("hh"), c = note("c"), d = note("e")
song({ bpm: 96 }, { a, 1: { d }, 0.5: { c }, 0.25: { b } })`);
  assert.deepEqual(names(p), ["a", "b", "c", "d"]);
  assert.deepEqual(
    p.tracks.map((t) => t.intensity),
    [undefined, 0.25, 0.5, 1],
  );
  assert.equal(p.cps, 96 / 240);
});

test("song() checks its arguments as v1 did", () => {
  assert.throws(
    () => evaluate(`song({}, { 2: { a: s("bd") } })`),
    /from 0 to 1/,
  );
  assert.throws(() => evaluate(`song({}, { 0.5: {} })`), /at least one/);
  assert.throws(
    () => evaluate(`const a = s("bd")\nsong({}, { a, 0.5: { a } })`),
    /more than once/,
  );
  assert.throws(() => evaluate(`song({}, {})\nsong({}, {})`), /one song/);
  assert.throws(() => evaluate(`song({ bpm: 5000 }, { a: s("bd") })`), /Tempo/);
});

test("labels and song() tracks combine", () => {
  const p = evaluate(`hats: s("hh*8")\nsong({ bars: 4 }, { kick: s("bd") })`);
  assert.deepEqual(names(p), ["hats", "kick"]);
});

test("visual, MIDI and OSC functions are accepted and change nothing", () => {
  const plain = evaluate(`note("c e").s("piano")`);
  const decorated = evaluate(`note("c e").s("piano")
  .pianoroll({ labels: 1 })._pianoroll().punchcard()._scope().spiral().pitchwheel()
  .midi().osc().log()`);
  assert.deepEqual(
    values(track(decorated, "main")),
    values(track(plain, "main")),
  );
  assert.doesNotThrow(() =>
    evaluate(`await initHydra()\nconst x = slider(0.3)\ns("bd").gain(x)`),
  );
  assert.deepEqual(
    values(track(evaluate(`s("bd").gain(slider(0.3, 0, 1))`), "main")),
    [{ s: "bd", gain: 0.3 }],
  );
});

test("setMaxPolyphony and setGainCurve are recorded", () => {
  const p = evaluate(`setMaxPolyphony(64)\nsetGainCurve(x => x * x)\ns("bd")`);
  assert.equal(p.maxPolyphony, 64);
  assert.equal(p.gainCurve?.(0.5), 0.25);
});

// ---- strings and locations ---------------------------------------------------------------

test("double-quoted strings carry absolute source offsets into haps", () => {
  const source = `setcps(1)\n$: s("bd sd").bank("RolandTR909")`;
  const p = evaluate(source);
  const haps = track(p, "$1").queryArc(0, 1);
  const bd = source.indexOf("bd sd");
  const bank = source.indexOf("RolandTR909");
  assert.deepEqual(haps[0]!.context.locations, [
    { start: bd, end: bd + 2 },
    { start: bank, end: bank + 11 },
  ]);
  assert.equal(
    source.slice(
      haps[1]!.context.locations![0]!.start,
      haps[1]!.context.locations![0]!.end,
    ),
    "sd",
  );
});

test("backtick strings without interpolation are mini-notation with locations", () => {
  const source = "note(`c e`)";
  const haps = track(evaluate(source), "main").queryArc(0, 1);
  assert.deepEqual(
    haps.map((h) =>
      source.slice(
        h.context.locations![0]!.start,
        h.context.locations![0]!.end,
      ),
    ),
    ["c", "e"],
  );
  // With interpolation the template stays a plain string (parsed without locations).
  const q = evaluate("const x = 'c'\nnote(`${x} e`)");
  assert.equal(values(track(q, "main")).length, 2);
});

test("single-quoted strings stay plain strings", () => {
  const p = evaluate(`const name = 'bd sd'\n$: s(name)`);
  // Plain strings are still parsed as mini-notation by s(), but without locations.
  assert.equal(
    track(p, "$1").queryArc(0, 1)[0]!.context.locations?.[0]?.start,
    0,
  );
});

test("string literals keep their text for functions that want plain strings", () => {
  const p = evaluate(
    `samples("github:a/b")\nsong({ title: "Quoted" }, { x: s("bd").during("0-2 3-4") })`,
  );
  assert.equal(p.title, "Quoted");
  assert.equal(p.samples[0]!.kind, "github");
  const [v] = values(track(p, "x")) as { during: number[][] }[];
  assert.deepEqual(v!.during, [
    [0, 2],
    [3, 4],
  ]);
  // In string contexts a literal reads as its text.
  const q = evaluate('const w = "1-2"\ns("bd").during(`0-1 ${w}`)');
  assert.deepEqual(
    (values(track(q, "main"))[0] as { during: unknown }).during,
    [[0, 2]],
  );
});

test("object keys and comments are not rewritten; a bare string plays", () => {
  const { code } = transpile(
    `const o = { "a b": 1 } // "c"\n/* "d" */ s("bd")`,
  );
  assert.match(code, /\{ "a b": 1 \}/);
  assert.match(code, /\/\/ "c"/);
  assert.match(code, /\/\* "d" \*\//);
  assert.match(code, /__walzer_str\("bd", \d+\)/);
  assert.deepEqual(values(track(evaluate(`"c e"`), "main")), ["c", "e"]);
});

test("transpiling keeps line numbers", () => {
  const source = `$: s("bd")\n\nlead: note("c")\n  .s("x")\nawait samples('a')`;
  assert.equal(
    transpile(source).code.split("\n").length,
    source.split("\n").length,
  );
});

test("literalText reads plain strings and tagged literals", () => {
  assert.equal(literalText("x"), "x");
  assert.equal(literalText(42), undefined);
});

// ---- errors ------------------------------------------------------------------------------

test("runtime errors report the line of the evaluated code", () => {
  try {
    evaluate(`$: s("bd")\n\nfoo()`);
    assert.fail("no error");
  } catch (error) {
    assert.ok(error instanceof EvaluationError);
    assert.equal(error.line, 3);
    assert.match(error.message, /^Line 3: foo is not defined/);
  }
});

test("syntax errors report their line", () => {
  try {
    evaluate(`$: s("bd")\nconst = 4`);
    assert.fail("no error");
  } catch (error) {
    assert.ok(error instanceof EvaluationError);
    assert.equal(error.line, 2);
  }
});

test("errors inside library calls point at the calling line", () => {
  try {
    evaluate(`s("bd")\n  .during("oops")`);
    assert.fail("no error");
  } catch (error) {
    assert.ok(error instanceof EvaluationError);
    assert.equal(error.line, 2);
    assert.match(error.message, /during\(\) windows/);
  }
});

test("over-long code is rejected", () => {
  assert.throws(
    () => evaluate("x".repeat(20), { maxLength: 10 }),
    /exceeds 10 characters/,
  );
});

test("list controls keep an array as one value", () => {
  const program = evaluate(`note("c3 e3").s("user").partials([1, 0.5, 0.3])`);
  const haps = program.tracks[0].pattern.queryArc(0, 1);
  assert.equal(haps.length, 2);
  for (const hap of haps)
    assert.deepEqual(
      (hap.value as { partials: number[] }).partials,
      [1, 0.5, 0.3],
    );
});
