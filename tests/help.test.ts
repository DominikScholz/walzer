// The editor's help tables (src/ui/help/): every function and control has help, and strings are explained by where they are used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as library from "../src/pattern/index.ts";
import "../src/pattern/evaluate.ts";
import { CONTROLS, controlNames } from "../src/pattern/controls.ts";
import { INTERNAL, IGNORED } from "../src/ui/help/functions.ts";
import {
  CONTROL_HELP,
  FUNCTIONS,
  bankOptions,
  completions,
  controlHelp,
  documentOptIns,
  functionHelp,
  nameHelp,
  patternGrid,
  soundOptions,
  tokenLines,
  valueLines,
} from "../src/ui/help/index.ts";

test("every export of the pattern library has help or is listed as internal", () => {
  const missing = Object.keys(library).filter(
    (name) => !INTERNAL.has(name) && !functionHelp(name) && !controlHelp(name),
  );
  assert.deepEqual(missing, []);
  // INTERNAL lists only real exports.
  for (const name of INTERNAL) assert.ok(name in library, name);
});

test("every control and alias has help, and no row is a stray", () => {
  for (const name of controlNames) assert.ok(controlHelp(name), name);
  for (const row of CONTROL_HELP)
    assert.ok(
      CONTROLS.has(row.name) || row.name in library,
      `${row.name} is no control`,
    );
  const names = CONTROL_HELP.map((r) => r.name);
  assert.equal(new Set(names).size, names.length, "duplicate control rows");
});

test("every function row is a real function, method or REPL call", () => {
  const proto = library.Pattern.prototype as unknown as Record<string, unknown>;
  const repl = new Set(
    "song setcps setCps setcpm setCpm samples soundAlias aliasBank all each hush register setMaxPolyphony setGainCurve".split(
      " ",
    ),
  );
  for (const f of FUNCTIONS) {
    assert.ok(f.info.length > 10 && f.info.endsWith("."), f.name);
    for (const name of [f.name, ...f.aliases])
      assert.ok(
        name in library || name in proto || repl.has(name),
        `${name} is not in the library`,
      );
  }
  const names = FUNCTIONS.flatMap((f) => [f.name, ...f.aliases]);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  // hush is both a song-level call and a pattern method.
  assert.deepEqual(twice, ["hush"]);
  for (const name of IGNORED) assert.ok(nameHelp(name), name);
});

test("every function in the language reference that the library has gets help", () => {
  const doc = readFileSync("docs/API.md", "utf8");
  const names = new Set<string>();
  for (const line of doc.split("\n")) {
    const first = /^\| ([^|]+)\|(?: ([^|]*)\|)?/.exec(line);
    if (!first) continue;
    for (const cell of [first[1], first[2] ?? ""])
      for (const m of cell.matchAll(/`([A-Za-z_$][\w$]*)`/g)) names.add(m[1]!);
  }
  const proto = library.Pattern.prototype as unknown as Record<string, unknown>;
  const missing = [...names].filter(
    (n) => (n in library || n in proto) && !nameHelp(n) && !INTERNAL.has(n),
  );
  assert.deepEqual(missing, []);
});

test("names explain themselves with their signature and aliases", () => {
  assert.deepEqual(nameHelp("fast", { member: true }), [
    ".fast(factor)  Plays faster: factor cycles of the pattern in one; a pattern factor changes the speed over time.",
    "Also written density.",
  ]);
  assert.match(
    nameHelp("lpf", { member: true })![0]!,
    /^\.lpf\(Hz\)  Low-pass/,
  );
  assert.match(nameHelp("lpf")![1]!, /^Same as cutoff \(also lp, ctf\)\.$/);
  assert.match(nameHelp("seq")![0]!, /^seq\(a, b, …\)  /);
  assert.match(nameHelp("sine")![0]!, /^sine  /);
  assert.match(nameHelp("pianoroll", { member: true })![0]!, /ignored/);
  assert.equal(nameHelp("nope"), undefined);
});

test("strings are explained by where they are used", () => {
  const sound = valueLines("bd:3", { use: "s" });
  assert.match(sound[0]!, /^Sound "bd": sample bd:3 from uzu-drumkit\.$/);
  assert.ok(sound.some((l) => /Bundled with Walzer/.test(l)));
  assert.ok(sound.some((l) => /Unlicense/.test(l)));
  assert.match(
    valueLines("sawtooth", { use: "sound" }).join(" "),
    /sawtooth synth/,
  );
  // Dirt-Samples and drum machines: explained as opt-in until the document loads them.
  assert.match(
    valueLines("jvbass", { use: "s" })[0]!,
    /^"jvbass" is a Dirt-Samples sound\. Add samples\('github:tidalcycles\/dirt-samples'\)/,
  );
  const dirt = new Set(["dirt"] as const);
  assert.match(
    valueLines("jvbass", { use: "s", optIns: dirt }).join(" "),
    /^Sound "jvbass": sample jvbass:0 from Dirt-Samples\..*no verified license/,
  );
  assert.match(
    valueLines("gm_flute", { use: "s" }).join(" "),
    /FluidR3.*Fetched when a track uses it/,
  );
  assert.match(valueLines("nope", { use: "s" })[0]!, /not a sound/);
  assert.match(
    valueLines("bd", { use: "s", chain: { bank: "RolandTR909" } })[0]!,
    /^Bank "RolandTR909" \(RolandTR909_bd\) is a bank of the drum machines pack\. Add samples\('github:geikha\/tidal-drum-machines'\)/,
  );
  const machines = new Set(["machines"] as const);
  assert.match(
    valueLines("bd", {
      use: "s",
      chain: { bank: "RolandTR909" },
      optIns: machines,
    })[0]!,
    /^Sound "bd": sample RolandTR909_bd:0 from the drum machines pack\.$/,
  );
  assert.equal(
    valueLines("a4", { use: "note" })[0],
    "Note a4: MIDI 69, 440.00 Hz.",
  );
  assert.equal(
    valueLines("60", { use: "note" })[0],
    "MIDI note 60: C4, 261.63 Hz.",
  );
  assert.match(
    valueLines("2", { use: "n", chain: { scale: "C:minor" } })[0]!,
    /Scale degree 2 of C:minor: Eb3/,
  );
  assert.match(
    valueLines("1", { use: "n", chain: { chord: true } })[0]!,
    /Chord note 1/,
  );
  assert.match(valueLines("3", { use: "n" })[0]!, /which sample/);
  const chord = valueLines("Am7", { use: "chord" });
  assert.match(chord[0]!, /A minor seventh, A3 C4 E4 G4 in root position/);
  assert.match(chord[1]!, /With \.voicing\(\) \(ireal, below c5\):/);
  assert.match(
    valueLines("C4:minor", { use: "scale" })[0]!,
    /C4 D4 Eb4 F4 G4 Ab4 Bb4/,
  );
  assert.match(valueLines("x", { use: "struct" })[0]!, /an event starts here/);
  assert.match(valueLines("0", { use: "mask" })[0]!, /silent/);
  assert.match(
    valueLines("2-4", { use: "during" })[0]!,
    /bar 3 to the end of bar 4/,
  );
  assert.match(
    valueLines("300:10", { use: "lpf" })[0]!,
    /cutoff 300, resonance 10/,
  );
  assert.match(
    valueLines("800", { use: "lpf" })[0]!,
    /^cutoff 800 Hz: Low-pass/,
  );
  assert.match(
    valueLines("RolandTR909", { use: "bank" })[0]!,
    /^Bank "RolandTR909" is a bank of the drum machines pack\. Add samples/,
  );
  assert.match(
    valueLines("RolandTR909", { use: "bank", optIns: machines })[0]!,
    /^Drum machine RolandTR909 \(drum machines pack\)/,
  );
  // The short and lower-case forms the registry accepts.
  assert.match(
    valueLines("tr909", { use: "bank" })[0]!,
    /^Bank "RolandTR909" is a bank of the drum machines pack\. Add samples/,
  );
  assert.match(
    valueLines("tr909", { use: "bank", optIns: machines })[0]!,
    /^Drum machine RolandTR909 \(drum machines pack\)/,
  );
  assert.match(
    valueLines("2", { use: "fast", arg: 0 })[0]!,
    /the factor of fast\(\)/,
  );
});

test("mini-notation tokens are explained in the new grammar", () => {
  const at = (body: string, token: string, use = "s") =>
    tokenLines(body, body.indexOf(token), { use })[0];
  assert.match(at("bd!3 sd", "!3")!, /3 times in all/);
  assert.match(at("bd ! sd", "!")!, /once more/);
  assert.match(at("bd _ sd", "_")!, /Holds the step/);
  assert.match(at("hh?0.2", "?")!, /probability 0\.2/);
  assert.match(at("[bd | cp] sd", "|")!, /Random choice/);
  assert.match(at("bd(3,8,2)", "(")!, /3 hits .* over 8 steps, rotated by 2/);
  assert.match(at("bd(<3 5>,8)", "8")!, /<3 5> hits/);
  assert.match(at("{0 2 4}%4", "{", "n")!, /4 steps per cycle/);
  assert.match(at("0 .. 3", "..", "n")!, /0 1 2 3/);
  assert.match(at("bd . sd sd", ".")!, /Separates groups/);
  assert.match(at("c4@3 e4", "@3", "note")!, /3 units/);
  assert.match(at("<c4@3 e4>", "@3", "note")!, /3 cycles/);
  assert.match(at("hh*<2 4>", "*")!, /Faster by a pattern: plays <2 4> times/);
  assert.match(at("bd/2", "/2")!, /one pass takes 2 steps/);
  assert.match(at("bd ~ sd -", "~")!, /Rest/);
  assert.match(at("bd ~ sd -", "-")!, /Rest/);
  assert.match(at("<a b>", "<")!, /one step per cycle/);
  assert.match(at("[a, b]", ",")!, /same time/);
});

test("the step grid comes from the pattern engine", () => {
  const grid = patternGrid("bd [hh hh] sd hh", { use: "s" });
  assert.equal(grid.period, 1);
  assert.deepEqual(
    grid.rows[0]!.lanes[0]!.map((c) => [c.label, c.from, c.to]),
    [
      ["bd", 0, 0.25],
      ["hh", 0.25, 0.375],
      ["hh", 0.375, 0.5],
      ["sd", 0.5, 0.75],
      ["hh", 0.75, 1],
    ],
  );
  const euclid = patternGrid("x(3,8)", { use: "struct" });
  assert.deepEqual(
    euclid.rows[0]!.lanes[0]!.map((c) => c.from * 8),
    [0, 3, 6],
  );
  const alternation = patternGrid("<0 2> 4", {
    use: "n",
    chain: { scale: "C:major" },
  });
  assert.equal(alternation.period, 2);
  assert.deepEqual(
    alternation.rows.map((r) => r.lanes[0]!.map((c) => c.label)),
    [
      ["C3", "G3"],
      ["E3", "G3"],
    ],
  );
  assert.match(alternation.note!, /C:major/);
  // Steps longer than a cycle make one timeline row.
  const slow = patternGrid("<a b>/2");
  assert.equal(slow.rows.length, 1);
  assert.equal(slow.rows[0]!.span, 4);
  assert.throws(() => patternGrid("bd [sd"), /Mini-notation error/);
});

test("completions cover functions, methods, controls, sounds and harmony", () => {
  const c = completions();
  const labels = (list: { label: string }[]) =>
    new Set(list.map((x) => x.label));
  const methods = labels(c.methods),
    globals = labels(c.globals);
  for (const name of [
    "fast",
    "lpf",
    "cutoff",
    "during",
    "p",
    "voicing",
    "gain",
  ])
    assert.ok(methods.has(name), name);
  for (const name of [
    "seq",
    "stack",
    "s",
    "note",
    "sine",
    "setcpm",
    "song",
    "samples",
  ])
    assert.ok(globals.has(name), name);
  assert.ok(!globals.has("p"), ".p() is only a method");
  assert.match(
    c.methods.find((m) => m.label === "lpf")!.detail!,
    /\(= cutoff\)/,
  );
  const sounds = new Map(c.sounds.map((s) => [s.label, s.detail]));
  assert.match(sounds.get("bd")!, /uzu-drumkit · bundled/);
  assert.match(sounds.get("gm_flute")!, /on demand/);
  // Dirt-Samples names and drum-machine banks only in documents that load the packs.
  const none = new Set<never>();
  assert.ok(!labels(soundOptions(c, none)).has("jvbass"));
  assert.equal(bankOptions(c, none).length, 0);
  const dirtDoc = documentOptIns(
    `samples('github:tidalcycles/dirt-samples')\n$: s("jvbass")`,
  );
  const dirtSounds = new Map(
    soundOptions(c, dirtDoc).map((s) => [s.label, s.detail]),
  );
  assert.match(
    dirtSounds.get("jvbass")!,
    /Dirt-Samples · runtime, no collection-wide license/,
  );
  // Walzer's own sounds keep winning after the opt-in, as in the compiler.
  assert.match(dirtSounds.get("bd")!, /uzu-drumkit · bundled/);
  assert.equal(bankOptions(c, dirtDoc).length, 0);
  // A commented-out call loads nothing.
  assert.equal(
    documentOptIns(
      `// samples('github:tidalcycles/dirt-samples')\n$: s("jvbass")`,
    ).size,
    0,
  );
  const machineDoc = documentOptIns(
    `samples('github:geikha/tidal-drum-machines')\n$: s("bd")`,
  );
  assert.ok(labels(bankOptions(c, machineDoc)).has("RolandTR909"));
  assert.ok(labels(c.scales).has("minor"));
  assert.ok(labels(c.chords).has("m7"));
  assert.ok(labels(c.dictionaries).has("lefthand"));
});

test("the catalogue gives zoned instruments the licence of the files they play", () => {
  const sounds = new Map(completions().sounds.map((s) => [s.label, s]));
  for (const name of ["warmPad", "brassChord", "brassLead"]) {
    assert.match(
      sounds.get(name)!.detail!,
      /^FluidR3 GM soundfont · bundled/,
      name,
    );
    assert.match(String(sounds.get(name)!.info), /License: MIT/, name);
    assert.doesNotMatch(String(sounds.get(name)!.info), /CC0/, name);
  }
  for (const name of ["piano", "grand", "vibraphone"]) {
    assert.match(sounds.get(name)!.detail!, /^VCSL · bundled/, name);
    assert.match(String(sounds.get(name)!.info), /License: CC0-1\.0\./, name);
  }
});
