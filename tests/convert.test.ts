// The two styles of a song (src/pattern/convert.ts): labels, and a plain
// JavaScript module that imports walzerjs. Every example must convert both ways without
// changing a character of the original, and play the same in both styles: in the editor's
// evaluator and as a real ES module importing the library.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluate } from "../src/pattern/evaluate.ts";
import {
  ConvertError,
  codeStyle,
  toLabels,
  toModule,
} from "../src/pattern/convert.ts";
import { compileProgram, type ScoreV2 } from "../src/score/index.ts";
import { s, song, note, setcpm, all, type Program } from "../src/index.ts";

const LIBRARY = resolve("src/index.ts");
const examples = readdirSync("examples").filter((f) => f.endsWith(".music.js"));

/** A score with its tracks and their events keyed by name: as a plain ES module the lanes follow song(). */
function byTrack(score: ScoreV2) {
  const names = score.tracks.map((t) => t.name);
  const events: Record<string, unknown[]> = {};
  for (const event of score.events)
    (events[names[event.track]!] ??= []).push({ ...event, track: 0 });
  const tracks = Object.fromEntries(score.tracks.map((t) => [t.name, t]));
  const sort = (o: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(o).sort(([a], [b]) => a.localeCompare(b)),
    );
  return { ...score, tracks: sort(tracks), events: sort(events) };
}

const scoreOf = (program: Program) => byTrack(compileProgram(program).score);

/** Imports module-style code as a real ES module, with walzer resolved to this checkout. */
async function run(code: string): Promise<Program> {
  const dir = mkdtempSync(join(tmpdir(), "walzer-module-"));
  const file = join(dir, "song.mjs");
  writeFileSync(file, code);
  return (await import(pathToFileURL(file).href)).default as Program;
}

for (const file of examples) {
  test(`${file}: module and labels style play the same and convert back exactly`, async () => {
    const source = readFileSync(`examples/${file}`, "utf8");
    assert.equal(codeStyle(source), "module");
    assert.match(source, /^import \{[^}]*\bsong\b[^}]*\} from "walzerjs";$/m);
    assert.match(source, /^export default song\(/m);
    const labels = toLabels(source);
    assert.equal(codeStyle(labels), "labels");
    assert.equal(toModule(labels), source);
    assert.equal(toModule(source), source, "already a module");

    const expected = scoreOf(evaluate(labels));
    assert.deepEqual(scoreOf(evaluate(source)), expected, "in the editor");
    const program = await run(toModule(labels, { from: LIBRARY }));
    assert.deepEqual(scoreOf(program), expected, "as an ES module");
  });
}

test("in the editor both styles show the lanes in the same order, the order of the code", () => {
  const lanes = (code: string) => evaluate(code).tracks.map((t) => t.name);
  for (const file of examples) {
    const source = readFileSync(`examples/${file}`, "utf8");
    assert.deepEqual(lanes(source), lanes(toLabels(source)), file);
  }
});

test("intensity becomes song() groups and back", () => {
  const source = `kick: s("bd*4");
lead: note("c4 e4").intensity(0.5);
pad: note("c3").intensity(0.25);
hats: s("hh*8").intensity(0.5);
song({ bars: 4 });
`;
  const module = toModule(source);
  assert.match(
    module,
    /export default song\(\{ bars: 4 \}, \{ kick, 0\.25: \{ pad \}, 0\.5: \{ lead, hats \} \}\);/,
  );
  assert.equal(toLabels(module), source);
  const tracks = (code: string) =>
    Object.fromEntries(
      evaluate(code).tracks.map((t) => [
        t.name,
        compileProgram({ ...evaluate(code), tracks: [t] }).score.tracks[0]!
          .intensity ?? 0,
      ]),
    );
  assert.deepEqual(tracks(module), tracks(source));
});

test("unnamed, muted and clashing labels keep their names", () => {
  const source = `const piano = "c4 e4";
$: s("bd*2");
$: s("hh*4");
_$: s("cp");
_snare: s("~ sd");
note: note(piano);
`;
  const module = toModule(source);
  assert.match(module, /const \$1 = s\("bd\*2"\);/);
  assert.match(module, /const _\$1 = s\("cp"\);/);
  assert.match(module, /const noteTrack = note\(piano\);/);
  assert.match(
    module,
    /song\(\{\}, \{ \$1, \$2, _\$1, _snare, note: noteTrack \}\)/,
  );
  assert.equal(toLabels(module), source);
  const names = (code: string) => evaluate(code).tracks.map((t) => t.name);
  assert.deepEqual(names(module), ["$1", "$2", "note"]);
  assert.deepEqual(names(source), names(module));
});

test("strings used as patterns are parsed with m() in plain JavaScript", async () => {
  const source = `bass: note("0 7".add("<c2 g1>"));
`;
  const module = toModule(source, { from: LIBRARY });
  assert.match(module, /note\(m\("0 7"\)\.add\("<c2 g1>"\)\)/);
  assert.match(module, /import \{ m, note, song \}/);
  assert.equal(toLabels(module, { from: LIBRARY }), source);
  assert.deepEqual(scoreOf(await run(module)), scoreOf(evaluate(source)));
});

test("module code written by hand converts to labels", () => {
  const module = `import { s, note, song } from "walzerjs";

const drums = s("bd sd");
const shared = note("c3 e3");
const bass = shared.fast(2);

export default song({ bars: 2 }, {
  drums,
  "Warm keys": shared.slow(2),
  0.5: { bass, extra: note("g4") },
});
`;
  assert.equal(
    toLabels(module),
    `drums: s("bd sd");
const shared = note("c3 e3");
bass: shared.fast(2).intensity(0.5);

shared.slow(2).p("Warm keys");
extra: note("g4").intensity(0.5);
song({ bars: 2 });
`,
  );
  const names = (code: string) =>
    evaluate(code)
      .tracks.map((t) => t.name)
      .sort();
  assert.deepEqual(names(toLabels(module)), names(module));
});

test("conversion explains what it cannot rewrite", () => {
  assert.throws(() => toModule('kick: s("bd"\n'), ConvertError);
  assert.throws(
    () => toLabels(`import x from "lodash";\nexport default song({}, {});`),
    /only import from walzerjs;/,
  );
  assert.throws(
    () => toLabels(`const t = {};\nexport default song({}, t);`),
    /as an object/,
  );
  assert.throws(
    () => evaluate(`import { pick } from "lodash";\n$: s("bd");`),
    /Line 1: Only walzerjs can be imported here, not "lodash"/,
  );
});

test("song() in plain JavaScript returns the program and starts afresh", () => {
  setcpm(90 / 4);
  all((x) => x.gain(0.5));
  const first = song(
    { bars: 2 },
    { kick: s("bd*2"), 0.5: { lead: note("c4") } },
  );
  assert.equal(first.cps, 0.375);
  assert.equal(first.cycles, 2);
  assert.deepEqual(
    first.tracks.map((t) => [t.name, t.intensity]),
    [
      ["kick", undefined],
      ["lead", 0.5],
    ],
  );
  const gains = compileProgram(first).score.events.map((e) => e.p?.gain);
  assert.ok(gains.every((g) => g === 0.5));

  // The next song does not inherit the tempo, all() or tracks of the last.
  const second = song({}, { hats: s("hh*4") });
  assert.equal(second.cps, 0.5);
  assert.deepEqual(
    second.tracks.map((t) => t.name),
    ["hats"],
  );
  assert.equal(compileProgram(second).score.events[0]!.p?.gain, undefined);

  assert.throws(() => song({ bpm: 5 }, {}), /Tempo/);
  assert.equal(song({}, { a: s("bd") }).tracks.length, 1, "an error resets");
});

test("code without labels converts its last pattern as main", async () => {
  const source = `setcpm(30);
note("c3 e3 g3").s("piano");
song({ bars: 2 });
`;
  const module = toModule(source, { from: LIBRARY });
  assert.match(module, /const main = note\("c3 e3 g3"\)\.s\("piano"\);/);
  assert.match(module, /export default song\(\{ bars: 2 \}, \{ main \}\);/);
  const expected = scoreOf(evaluate(source));
  assert.equal(evaluate(source).tracks[0]!.name, "main");
  assert.deepEqual(scoreOf(evaluate(toModule(source))), expected);
  assert.deepEqual(scoreOf(await run(module)), expected);
});

test("a packed score (the editor's JSON export) unpacks into its score and samples", async () => {
  const { prepared } = await import("./helpers-v2.ts");
  const { packedScore } = await import("../src/backends/assets.ts");
  const { unpack } = await import("../src/player.ts");
  const ready = await prepared(
    `kick: s("bd*2");\nkeys: note("c4").s("piano");`,
  );
  const { score, samples } = unpack(JSON.parse(packedScore(ready)));
  assert.deepEqual(
    Object.keys(samples).sort(),
    Object.keys(ready.samples).sort(),
  );
  assert.ok(Object.keys(samples).length > 0);
  for (const [id, pcm] of Object.entries(samples)) {
    assert.equal(pcm.data.length, ready.samples[id]!.data.length);
    assert.ok(Math.abs(pcm.data[100]! - ready.samples[id]!.data[100]!) < 1e-4);
    assert.equal("data" in score.assets![id]!, false);
  }
  assert.deepEqual(score.events, ready.score.events);
  assert.throws(() => unpack({ ...ready.score }), /not in the score/);
});
