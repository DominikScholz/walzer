// Dirt-Samples and the drum machines pack are opt-in (src/score/opt-in.ts). Pasted code that
// names their sounds gets the line that loads the pack (src/ui/opt-in.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/core/run.ts";
import { jsSampleSpecs } from "../src/score/sample-specs.ts";
import { compileProgram } from "../src/score/index.ts";
import {
  isUnverifiedSource,
  optInLine,
  optInsOf,
} from "../src/score/opt-in.ts";
import { describeSound, findBank, soundCatalog } from "../src/score/samples.ts";
import { registerSampleMaps, samplePacks } from "../src/score/packs.ts";
import { applyOptIn, optInEdits } from "../src/ui/opt-in.ts";

const DIRT_LINE =
  "samples('github:tidalcycles/dirt-samples'); // no overall licence (some folders have their own terms): fetched at runtime, do not ship";
const MACHINES_LINE =
  "samples('github:geikha/tidal-drum-machines'); // no licence published: fetched at runtime, do not ship";

const compile = (code: string) => compileProgram(evaluate(code));
/** A one-bar song with these tracks. */
const song = (tracks: string) =>
  `export default song({ bars: 1 }, { ${tracks} });`;

/** What the editor does after a paste: compile, add the lines, compile again. */
function paste(code: string) {
  const first = compile(code);
  const edits = optInEdits(code, first.needsOptIn ?? []);
  const text = applyOptIn(code, edits);
  return { text, edits, result: compile(text) };
}

const ids = (result: { sources: Record<string, unknown> }) =>
  Object.keys(result.sources).sort();

test("the lines the editor adds", () => {
  assert.equal(optInLine("dirt"), DIRT_LINE);
  assert.equal(optInLine("machines"), MACHINES_LINE);
});

test("without an import the line goes on top, once, and the sounds then resolve", () => {
  const code = song(
    `a: sound("arpy*4").note("c e g b"), b: sound("bd sd").bank("RolandTR909")`,
  );
  const { text, edits, result } = paste(code);
  assert.equal(edits.length, 1, "one change");
  assert.equal(text, `${DIRT_LINE}\n${MACHINES_LINE}\n${code}`);
  assert.equal(result.needsOptIn, undefined);
  assert.ok(ids(result).some((id) => id.startsWith("dirt/arpy/")));
  assert.ok(ids(result).some((id) => id.startsWith("tdm/RolandTR909_")));
  // Never twice: the compiled result needs nothing more.
  assert.deepEqual(paste(text).edits, []);
});

test("code that already loads the pack, or needs none, is left alone; only a missing pack is added", () => {
  assert.deepEqual(
    paste(
      `samples("github:tidalcycles/dirt-samples");\n${song(`a: sound("arpy")`)}`,
    ).edits,
    [],
  );
  assert.deepEqual(
    paste(
      `samples('github:ritchse/tidal-drum-machines');\n${song(`a: sound("bd").bank("tr909")`)}`,
    ).edits,
    [],
  );
  assert.deepEqual(paste(song(`a: sound("bd sd hh")`)).edits, []);
  const machines = `samples('github:geikha/tidal-drum-machines');\n${song(`a: sound("arpy"), b: sound("bd").bank("tr909")`)}`;
  assert.equal(paste(machines).text, `${DIRT_LINE}\n${machines}`);
});

test("the opt-in is additive: Walzer's own sounds keep their names, the packs add the rest", () => {
  const result = compile(
    `samples('github:tidalcycles/dirt-samples');\nsamples('github:geikha/tidal-drum-machines');\n${song(`a: sound("bd sd hh cp arpy sine"), b: sound("bd").bank("RolandTR909")`)}`,
  );
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(ids(result), [
    "dirt/arpy/0",
    "tdm/RolandTR909_bd/0",
    "uzu/bd/0",
    "uzu/cp/0",
    "uzu/hh/0",
    "uzu/sd/0",
  ]);
  // The song's own maps keep their precedence over everything.
  const own = compile(
    `samples('github:tidalcycles/dirt-samples');\nsamples({ bd: "https://x.test/bd.wav" });\n${song(`a: sound("bd")`)}`,
  );
  assert.deepEqual(ids(own), ["smp0/bd/0"]);
});

test("help describes overlapping names as the compiler resolves them", () => {
  for (const name of ["bd", "sd", "hh", "cp", "piano", "sine"])
    assert.notEqual(
      describeSound(name, {}, ["dirt"])?.availability,
      "runtime",
      name,
    );
  assert.equal(describeSound("arpy", {}, ["dirt"])?.availability, "runtime");
  // Every name Dirt-Samples also holds is listed as the registry resolves it after the
  // opt-in: as Walzer's own sound where Walzer has one, else as the pack's.
  const dirtNames = new Set(Object.keys(samplePacks().dirt!.sounds));
  const overlapping = soundCatalog().filter((e) => dirtNames.has(e.name));
  assert.ok(overlapping.some((e) => e.availability !== "runtime"));
  for (const entry of overlapping)
    assert.equal(
      describeSound(entry.name, {}, ["dirt"])?.availability,
      entry.availability,
      entry.name,
    );
  // Banks in the registry's forms: any case, or without the maker.
  assert.equal(findBank("tr909")?.name, "RolandTR909");
  assert.equal(findBank("rolandtr909")?.name, "RolandTR909");
  assert.equal(findBank("nonesuch"), undefined);
});

test("with an import: after the walzerjs import declaration, which gains samples", () => {
  const code = `import { song, sound } from "walzerjs";\n\nconst drums = sound("arpy*2");\nexport default song({}, { drums });\n`;
  const { text, result } = paste(code);
  assert.equal(
    text,
    `import { samples, song, sound } from "walzerjs";\n${DIRT_LINE}\n\nconst drums = sound("arpy*2");\nexport default song({}, { drums });\n`,
  );
  assert.equal(result.needsOptIn, undefined);
  const multiline = `import {\n  samples,\n  song,\n  sound,\n} from "walzerjs";\nexport default song({}, { d: sound("arpy") });`;
  assert.equal(
    paste(multiline).text,
    multiline.replace(
      `} from "walzerjs";\n`,
      `} from "walzerjs";\n${DIRT_LINE}\n`,
    ),
  );
  // An import and the song on one line: the line goes between them, not after the song.
  const oneLine = `import { song, sound } from "walzerjs"; export default song({}, { d: sound("arpy") });`;
  const pasted = paste(oneLine);
  assert.equal(
    pasted.text,
    `import { samples, song, sound } from "walzerjs";\n${DIRT_LINE}\nexport default song({}, { d: sound("arpy") });`,
  );
  assert.equal(pasted.result.needsOptIn, undefined);
  // A comment after the import stays on its line.
  assert.equal(
    applyOptIn(
      `import { sound } from "walzerjs"; // kit\nsound("arpy")`,
      optInEdits(`import { sound } from "walzerjs"; // kit\nsound("arpy")`, [
        "dirt",
      ]),
    ),
    `import { samples, sound } from "walzerjs"; // kit\n${DIRT_LINE}\nsound("arpy")`,
  );
});

test("an aliased samples and a namespace import are used as they are", () => {
  const aliased = `import { samples as load, sound } from "walzerjs";\nsound("arpy")`;
  assert.equal(
    applyOptIn(aliased, optInEdits(aliased, ["dirt"])),
    aliased.replace(
      `"walzerjs";\n`,
      `"walzerjs";\n${DIRT_LINE.replace("samples(", "load(")}\n`,
    ),
  );
  const namespace = `import * as w from "walzerjs";\nw.sound("arpy")`;
  assert.equal(
    applyOptIn(namespace, optInEdits(namespace, ["dirt"])),
    namespace.replace(
      `"walzerjs";\n`,
      `"walzerjs";\n${DIRT_LINE.replace("samples(", "w.samples(")}\n`,
    ),
  );
});

test("in JavaScript, samples() calls in comments and strings do not count", () => {
  assert.deepEqual(
    jsSampleSpecs(
      `// samples('github:a/one')\n/* samples("github:a/two") */\nconst t = "samples('github:a/three')";\nsamples('github:a/four')\nw.samples("github:a/five")`,
    ),
    ["github:a/four", "github:a/five"],
  );
  const commented = `// samples('github:tidalcycles/dirt-samples')\n${song(`a: sound("arpy")`)}`;
  assert.deepEqual(optInsOf(commented), new Set());
  // The compiler gates it, and a paste adds the real line.
  assert.deepEqual(compile(commented).needsOptIn, ["dirt"]);
  assert.equal(paste(commented).text, `${DIRT_LINE}\n${commented}`);
});

test("a name or bank the packs hold warns even when another sample map is loaded", () => {
  const code = `samples('github:yaxu/clean-breaks');\n${song(`a: sound("arpy bd"), b: sound("bd").bank("RolandTR909")`)}`;
  const before = compile(code);
  assert.deepEqual(before.needsOptIn, ["dirt", "machines"]);
  assert.deepEqual(ids(before), [
    "ext/RolandTR909_bd/0",
    "ext/arpy/0",
    "uzu/bd/0",
  ]);
  assert.match(before.warnings.join("\n"), /"arpy" is a Dirt-Samples sound/);
  assert.match(before.warnings.join("\n"), /Bank "RolandTR909"/);
  const { text, result } = paste(code);
  assert.equal(text, `${DIRT_LINE}\n${MACHINES_LINE}\n${code}`);
  assert.deepEqual(ids(result), [
    "dirt/arpy/0",
    "tdm/RolandTR909_bd/0",
    "uzu/bd/0",
  ]);
  assert.deepEqual(result.warnings, []);
});

test("an impulse response from an opt-in pack needs the opt-in too", () => {
  const code = song(`a: sound("bd").room(0.5).set({ ir: "arpy" })`);
  const before = compile(code);
  assert.deepEqual(before.needsOptIn, ["dirt"]);
  assert.match(
    before.warnings.join("\n"),
    /Impulse response "arpy" is a Dirt-Samples sound\. Add samples\('github:tidalcycles\/dirt-samples'\)/,
  );
  const after = paste(code).result;
  assert.equal(after.needsOptIn, undefined);
  assert.ok(ids(after).includes("dirt/arpy/0"));
});

test("unverified sources: the opt-in packs, samples() URLs and older results", () => {
  const dirt = paste(song(`a: sound("arpy")`)).result.sources;
  assert.ok(Object.values(dirt).every((s) => isUnverifiedSource(s)));
  const own = compile(
    `samples({ x: "https://x.test/x.wav" });\n${song(`a: sound("x")`)}`,
  ).sources;
  assert.ok(Object.values(own).every((s) => isUnverifiedSource(s)));
  const kit = compile(song(`a: sound("bd sd gm_piano vibraphone")`)).sources;
  assert.ok(Object.entries(kit).every(([id, s]) => !isUnverifiedSource(s, id)));
  // What earlier builds wrote, asset ids and the packs' repository URLs.
  assert.ok(isUnverifiedSource({ license: "none (fetched at runtime)" }));
  assert.ok(isUnverifiedSource({ license: "MIT" }, "dirt/arpy/0"));
  assert.ok(isUnverifiedSource({ license: "MIT" }, "tdm/RolandTR909_bd/0"));
  assert.ok(isUnverifiedSource({ license: "MIT" }, "ext/x/0"));
  assert.ok(
    isUnverifiedSource({
      license: "MIT",
      url: "https://raw.githubusercontent.com/geikha/tidal-drum-machines/abc/x.wav",
    }),
  );
  assert.ok(!isUnverifiedSource({ license: "CC0-1.0" }, "vcsl/x/0"));
});

const BD = `"https://example.com/bd.wav"`;
const kick = (code: string) =>
  ids(compile(`${code};\n${song(`a: sound("bd")`)}`)).find((id) =>
    id.includes("/bd/"),
  );

test("overwrite defaults: a map replaces Walzer's bd, a pack without a permissive licence does not", () => {
  assert.equal(kick(`samples({ bd: ${BD} })`), "smp0/bd/0");
  assert.equal(kick(`samples('github:tidalcycles/dirt-samples')`), "uzu/bd/0");
});

test("the overwrite option flips both defaults", () => {
  assert.equal(
    kick(`samples({ bd: ${BD} }, { overwrite: false })`),
    "uzu/bd/0",
  );
  assert.equal(
    kick(`samples('github:tidalcycles/dirt-samples', { overwrite: true })`),
    "dirt/bd/0",
  );
});

test("a pack by address whose sample map has arrived replaces Walzer's bd", () => {
  const url = "https://example.com/kit/map.json";
  registerSampleMaps({
    [url]: { _base: "https://example.com/files/", bd: ["kick.wav"] },
  });
  const result = compile(`samples('${url}');\n${song(`a: sound("bd")`)}`);
  assert.equal(
    result.sources["smp0/bd/0"]?.url,
    "https://example.com/files/kick.wav",
  );
  assert.equal(result.needsMaps, undefined);
});

test("before its sample map arrives, or when it cannot be fetched, a pack by address fills gaps only", () => {
  const url = "https://example.com/other/map.json";
  const code = `samples('${url}');\n${song(`a: sound("bd zap")`)}`;
  const waiting = compile(code);
  assert.deepEqual(waiting.needsMaps, [url]);
  assert.deepEqual(ids(waiting), ["ext/zap/0", "uzu/bd/0"]);
  assert.ok(!waiting.warnings.some((w) => w.includes(url)));
  registerSampleMaps({ [url]: null });
  const failed = compile(code);
  assert.deepEqual(ids(failed), ["ext/zap/0", "uzu/bd/0"]);
  assert.ok(failed.warnings.some((w) => /could not be loaded/.test(w)));
});
