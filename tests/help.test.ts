// The editor's help tables (src/ui/help/): everything a song can call has help, every
// row of help is a real name, and strings are explained by where they are used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as language from "../src/core/language.ts";
import { Notation } from "../src/core/builders.ts";
import { SOUND_METHODS } from "../src/core/controls.ts";
import { Part } from "../src/core/part.ts";
import { Signal } from "../src/core/signal.ts";
import {
  CONTROL_HELP,
  FUNCTIONS,
  bankOptions,
  completions,
  controlHelp,
  documentOptIns,
  functionHelp,
  hasGrid,
  nameHelp,
  notationGrid,
  soundOptions,
  tokenLines,
  valueLines,
} from "../src/ui/help/index.ts";

/** Methods of a class that a song is not meant to call. */
const INTERNAL = new Set([
  "constructor",
  "each",
  "op",
  "voiced",
  "at",
  "text",
  "toString",
]);
const methodsOf = (type: { prototype: object }) =>
  Object.getOwnPropertyNames(type.prototype).filter((n) => !INTERNAL.has(n));

test("everything a song can call has help: functions, signals and methods", () => {
  const names = Object.keys(language);
  assert.ok(names.length >= 19, "the language is found");
  assert.deepEqual(
    names.filter((name) => !functionHelp(name)),
    [],
  );
  for (const name of names) {
    const value = (language as Record<string, unknown>)[name];
    assert.equal(
      functionHelp(name)!.form,
      value instanceof Signal ? "value" : "global",
      name,
    );
  }
  // Every method of a part, a signal and built notation too.
  const part = methodsOf(Part);
  assert.ok(part.includes("during") && part.includes("lpf"), "methods found");
  for (const name of [...part, ...methodsOf(Signal), ...methodsOf(Notation)])
    assert.ok(functionHelp(name, true) ?? controlHelp(name), name);
  for (const name of SOUND_METHODS.keys()) assert.ok(controlHelp(name), name);
});

test("every row of help is a real name, written once", () => {
  const methods = new Set([
    ...methodsOf(Part),
    ...methodsOf(Signal),
    ...methodsOf(Notation),
  ]);
  for (const f of FUNCTIONS) {
    assert.ok(f.info.length > 10 && f.info.endsWith("."), f.name);
    assert.ok(
      f.form === "method" ? methods.has(f.name) : f.name in language,
      `${f.name} is not in the language`,
    );
  }
  for (const row of CONTROL_HELP) {
    assert.ok(row.info.length > 10 && row.info.endsWith("."), row.name);
    assert.ok(SOUND_METHODS.has(row.name), `${row.name} is no sound method`);
    // The arguments named are the parameters the method sets.
    const count = row.args.startsWith("[") ? 1 : row.args.split(",").length;
    assert.ok(
      count <= SOUND_METHODS.get(row.name)!.length,
      `${row.name}(${row.args})`,
    );
  }
  const rows = [
    ...FUNCTIONS.map((f) => `${f.name} ${f.form === "method"}`),
    ...CONTROL_HELP.map((c) => `${c.name} control`),
  ];
  assert.deepEqual(
    rows.filter((r, i) => rows.indexOf(r) !== i),
    [],
  );
});

test("the language reference names every function, method and signal", () => {
  const reference = readFileSync("docs/API.md", "utf8");
  // A name counts when it stands in code: `name`, `.name(`, `name(`.
  const named = (name: string) =>
    new RegExp("`[^`\\n]*(?<![\\w$])" + name + "(?![\\w$])[^`\\n]*`").test(
      reference,
    );
  assert.deepEqual(
    [
      ...FUNCTIONS.map((f) => f.name),
      ...CONTROL_HELP.map((c) => c.name),
    ].filter((name) => !named(name)),
    [],
  );
});

test("names explain themselves with their signature", () => {
  assert.deepEqual(nameHelp("fast", { member: true }), [
    ".fast(times)  Plays the notation faster: .fast(2) fits two rounds into a bar. On a signal, that many rounds per bar.",
  ]);
  assert.match(
    nameHelp("lpf", { member: true })![0]!,
    /^\.lpf\(hz, resonance, envelope\)  Low-pass/,
  );
  assert.match(nameHelp("seq")![0]!, /^seq\(a, b, …\)  /);
  assert.match(nameHelp("sine")![0]!, /^sine  /);
  assert.match(nameHelp("rest")![0]!, /^rest  /);
  // `note(…)` starts a part; `.note(…)` sets the pitch of one.
  assert.match(nameHelp("note")![0]!, /^note\("c3 e3 \[g3 c4\]"\)  A part/);
  assert.match(
    nameHelp("note", { member: true })![0]!,
    /^\.note\("d2"\)  Sets/,
  );
  assert.match(
    nameHelp("sound", { member: true })![0]!,
    /^\.sound\("sawtooth"\)  The sound a part plays/,
  );
  assert.match(nameHelp("sound")![0]!, /^sound\("kick ~ snare ~"\)  A part/);
  assert.match(nameHelp("degree")![0]!, /^degree\("0 2 4"\)  A part of scale/);
  assert.match(nameHelp("variant", { member: true })![0]!, /^\.variant\(/);
  // No name of the language is a single letter.
  for (const name of [
    ...FUNCTIONS.map((f) => f.name),
    ...CONTROL_HELP.map((c) => c.name),
  ])
    assert.ok(name.length > 1, name);
  assert.match(nameHelp("weight")![0]!, /^weight\(item, n\)  /);
  assert.match(nameHelp("weight", { member: true })![0]!, /^\.weight\(n\)  /);
  assert.equal(nameHelp("nope"), undefined);
});

test("strings are explained by where they are used", () => {
  const sound = valueLines("bd:3", { use: "sound" });
  assert.match(sound[0]!, /^Sound "bd": sample bd:3 from uzu-drumkit\.$/);
  assert.ok(sound.some((l) => /Bundled with Walzer/.test(l)));
  assert.ok(sound.some((l) => /Unlicense/.test(l)));
  assert.match(
    valueLines("sawtooth", { use: "sound" }).join(" "),
    /sawtooth synth/,
  );
  // Dirt-Samples and drum machines: explained as opt-in until the document loads them.
  assert.match(
    valueLines("jvbass", { use: "sound" })[0]!,
    /^"jvbass" is a Dirt-Samples sound\. Add samples\('github:tidalcycles\/dirt-samples'\)/,
  );
  const dirt = new Set(["dirt"] as const);
  assert.match(
    valueLines("jvbass", { use: "sound", optIns: dirt }).join(" "),
    /^Sound "jvbass": sample jvbass:0 from Dirt-Samples\..*no verified license/,
  );
  assert.match(
    valueLines("gm_flute", { use: "sound" }).join(" "),
    /FluidR3.*Fetched when a track uses it/,
  );
  assert.match(valueLines("nope", { use: "sound" })[0]!, /not a sound/);
  assert.match(
    valueLines("bd", { use: "sound", chain: { bank: "RolandTR909" } })[0]!,
    /^Bank "RolandTR909" \(RolandTR909_bd\) is a bank of the drum machines pack\. Add samples\('github:geikha\/tidal-drum-machines'\)/,
  );
  const machines = new Set(["machines"] as const);
  assert.match(
    valueLines("bd", {
      use: "sound",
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
    "MIDI note 60: c4, 261.63 Hz.",
  );
  assert.equal(
    valueLines("b4", { use: "anchor" })[0],
    "Anchor: voicings stay next to this note. Note b4: MIDI 71, 493.88 Hz.",
  );
  assert.equal(
    valueLines("2", { use: "degree", chain: { scale: "C4:minor" } })[0],
    "Scale degree 2 of C4:minor: eb4 (MIDI 63). 0 is the root; 7 is an octave up.",
  );
  assert.match(valueLines("3", { use: "degree" })[0]!, /of C4:major: f4/);
  assert.match(
    valueLines("3", { use: "variant" })[0]!,
    /^variant 3: Which sample of a set plays/,
  );
  assert.match(
    valueLines("hh", { use: "sound", chain: { variant: 2 } })[0]!,
    /^Sound "hh": sample hh:2 /,
  );
  assert.deepEqual(valueLines("Am7", { use: "chord" }), [
    "Chord Am7: minor seventh, a3 c4 e4 g4 in root position.",
  ]);
  // A voicing is shown as the chord has it by itself: later chords follow the one before.
  assert.equal(
    valueLines("Am7", { use: "chord", chain: { voicing: true } })[1],
    "Voiced full below c5: a2 c4 e4 g4 by itself; after another chord, the voicing nearest to that one.",
  );
  assert.equal(
    valueLines("Am7", { use: "chord", chain: { voicing: "close" } })[1],
    "Voiced close below c5: e4 g4 a4 c5.",
  );
  assert.match(
    valueLines("Dm7", { use: "chord", chain: { voicing: "rootless" } })[1]!,
    /^Voiced rootless below c5: f3 a3 c4 e4 by itself/,
  );
  assert.equal(
    valueLines("Am7", {
      use: "chord",
      chain: { mode: "root", anchor: "c3" },
    })[1],
    "Voiced root c3: a3 c4 e4 g4.",
  );
  assert.equal(
    valueLines("C", { use: "chord", chain: { inversion: 1 } })[1],
    "Inversion 1: e3 g3 c4.",
  );
  assert.equal(
    valueLines("C", {
      use: "chord",
      chain: { voicing: "close", inversion: -1 },
    })[1],
    "Voiced close below c5: c4 e4 g4.",
  );
  assert.match(
    valueLines("rootless", { use: "voicing" })[0]!,
    /^Voicing rootless: four voices without the root/,
  );
  assert.deepEqual(valueLines("wide", { use: "voicing" }), [
    "Voicings are full, rootless, drop2, close.",
  ]);
  assert.match(
    valueLines("-1", { use: "inversion" })[0]!,
    /^Inversion -1: every note of the chord moves 1 of its own notes down/,
  );
  assert.match(
    valueLines("C4:minor", { use: "scale" })[0]!,
    /^Scale C4:minor: c4 d4 eb4 f4 g4 ab4 bb4\./,
  );
  assert.match(valueLines("x", { use: "struct" })[0]!, /a note starts here/);
  assert.match(valueLines("0", { use: "mask" })[0]!, /left out/);
  assert.match(
    valueLines("2-4", { use: "during" })[0]!,
    /bar 3 to the end of bar 4/,
  );
  // A sound method: the first argument with its unit, the others by the parameter they set.
  assert.match(valueLines("800", { use: "lpf" })[0]!, /^lpf 800 Hz: Low-pass/);
  assert.equal(
    valueLines("4", { use: "lpf", arg: 1 })[0],
    "4: sets resonance (lpf(hz, resonance, envelope)).",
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
  assert.match(valueLines("7", { use: "add" })[0]!, /added to the written/);
  assert.match(valueLines("2", { use: "arp" })[0]!, /^Note 2 of the ones/);
  assert.match(
    valueLines("0.01", { use: "nudge", arg: 0 })[0]!,
    /the seconds of nudge\(\)/,
  );
});

test("notation tokens are explained", () => {
  const at = (body: string, token: string, use = "sound") =>
    tokenLines(body, body.indexOf(token), { use })[0];
  assert.match(at("bd!3 sd", "!3")!, /3 times in all/);
  assert.match(at("bd ! sd", "!")!, /once more/);
  assert.match(at("bd _ sd", "_")!, /Holds the step/);
  assert.match(at("hh?0.2", "?")!, /probability 0\.2/);
  assert.match(at("hh?", "?")!, /half of the time/);
  assert.match(at("[bd | cp] sd", "|")!, /Random choice/);
  assert.match(
    at("bd(3,8,2)", "(")!,
    /3 hits .* over 8 steps, turned 2 steps later/,
  );
  assert.match(at("bd(<3 5>,8)", "8")!, /<3 5> hits/);
  assert.match(at("[0 2 4]%4", "%", "degree")!, /4 steps to the bar/);
  assert.match(at("0..3", "..", "degree")!, /from 0 to 3/);
  assert.match(at("c4@3 e4", "@3", "note")!, /3 units instead of 1\.$/);
  assert.match(at("<c4@3 e4>", "@3", "note")!, /3 bars/);
  assert.match(at("hh*2", "*")!, /plays 2 times within its step/);
  assert.match(at("bd/2", "/2")!, /one pass takes 2 steps/);
  for (const rest of ["~", "-", "."])
    assert.match(at(`bd ${rest} sd`, rest)!, /Rest/, rest);
  assert.match(at("<a b>", "<")!, /one step per bar/);
  assert.match(at("[a b]", "]")!, /Group/);
  assert.match(at("[a, b]", ",")!, /same time/);
  assert.match(at("bd sd", "sd")!, /^Sound "sd"/);
});

test("the step grid comes from the reader that plays the song", () => {
  const grid = notationGrid("bd [hh hh] sd hh", { use: "sound" });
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
  const rhythm = notationGrid("x(3,8)", { use: "struct" });
  assert.deepEqual(
    rhythm.rows[0]!.lanes[0]!.map((c) => c.from * 8),
    [0, 3, 6],
  );
  const alternation = notationGrid("<0 2> 4", {
    use: "degree",
    chain: { scale: "C4:major" },
  });
  assert.equal(alternation.period, 2);
  assert.deepEqual(
    alternation.rows.map((r) => r.lanes[0]!.map((c) => c.label)),
    [
      ["c4", "g4"],
      ["e4", "g4"],
    ],
  );
  assert.match(alternation.note!, /C4:major/);
  // Notes that sound together take a lane each.
  assert.equal(notationGrid("[c3, e3, g3] a3").rows[0]!.lanes.length, 3);
  // Steps longer than a bar make one timeline row.
  const slow = notationGrid("<a b>/2");
  assert.equal(slow.rows.length, 1);
  assert.equal(slow.rows[0]!.span, 4);
  // Three steps cycled four to the bar line up again after three bars.
  assert.equal(notationGrid("[a b c]%4").period, 3);
  assert.throws(() => notationGrid("bd [sd"), /"\]" is missing/);
  assert.equal(hasGrid({ use: "during" }), false);
  assert.equal(hasGrid({ use: "voicing" }), false);
  assert.equal(hasGrid({ use: "note" }), true);
});

test("completions cover functions, methods, sounds with their licence, and harmony", () => {
  const c = completions();
  const labels = (list: { label: string }[]) =>
    new Set(list.map((x) => x.label));
  const methods = labels(c.methods),
    globals = labels(c.globals);
  for (const name of [
    "fast",
    "lpf",
    "adsr",
    "during",
    "voicing",
    "gain",
    "range",
    "set",
    "bus",
  ])
    assert.ok(methods.has(name), name);
  for (const name of [
    "seq",
    "stack",
    "sound",
    "degree",
    "note",
    "sine",
    "song",
    "samples",
  ])
    assert.ok(globals.has(name), name);
  assert.ok(!globals.has("during"), ".during() is only a method");
  assert.equal(methods.size, c.methods.length, "no method is offered twice");
  assert.equal(globals.size, c.globals.length, "no function is offered twice");
  assert.equal(
    c.methods.find((m) => m.label === "lpf")!.detail,
    "(hz, resonance, envelope)",
  );
  // A signal is written without parentheses, a function with them.
  assert.equal(c.globals.find((m) => m.label === "sine")!.apply, "sine");
  assert.equal(c.globals.find((m) => m.label === "note")!.apply, "note(");
  assert.equal(c.methods.find((m) => m.label === "rev")!.apply, "rev()");
  const sounds = new Map(c.sounds.map((s) => [s.label, s.detail]));
  assert.match(sounds.get("bd")!, /uzu-drumkit · bundled/);
  assert.match(sounds.get("gm_flute")!, /on demand/);
  // Dirt-Samples names and drum-machine banks only in documents that load the packs.
  const none = new Set<never>();
  assert.ok(!labels(soundOptions(c, none)).has("jvbass"));
  assert.equal(bankOptions(c, none).length, 0);
  const song = `export default song({}, { a: sound("jvbass") });`;
  const dirtDoc = documentOptIns(
    `samples('github:tidalcycles/dirt-samples');\n${song}`,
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
    documentOptIns(`// samples('github:tidalcycles/dirt-samples');\n${song}`)
      .size,
    0,
  );
  const machineDoc = documentOptIns(
    `samples('github:geikha/tidal-drum-machines');\n${song}`,
  );
  assert.ok(labels(bankOptions(c, machineDoc)).has("RolandTR909"));
  assert.ok(labels(c.scales).has("minor"));
  assert.ok(labels(c.chords).has("m7"));
  assert.ok(labels(c.modes).has("above"));
  assert.deepEqual(
    c.voicings.map((v) => v.label),
    ["full", "rootless", "drop2", "close"],
  );
  assert.ok(labels(c.vowels).has("a"));

  // The catalogue gives zoned instruments the licence of the files they play.
  const catalogue = new Map(c.sounds.map((s) => [s.label, s]));
  for (const name of ["warmPad", "brassChord", "brassLead"]) {
    assert.match(
      catalogue.get(name)!.detail!,
      /^FluidR3 GM soundfont · bundled/,
      name,
    );
    assert.match(String(catalogue.get(name)!.info), /License: MIT/, name);
    assert.doesNotMatch(String(catalogue.get(name)!.info), /CC0/, name);
  }
  for (const name of ["piano", "grand", "vibraphone"]) {
    assert.match(catalogue.get(name)!.detail!, /^VCSL · bundled/, name);
    assert.match(
      String(catalogue.get(name)!.info),
      /License: CC0-1\.0\./,
      name,
    );
  }
});
