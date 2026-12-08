// The hover widgets of sound methods: reading and rewriting their values in the code
// (src/ui/control-params.ts) and the curves drawn for them (src/ui/control-graphs.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parser } from "@lezer/javascript";
import type { SyntaxNode } from "@lezer/common";
import {
  controlCall,
  controlKeys,
  formatNumber,
  methodFor,
  readParam,
  writeParam,
} from "../src/ui/control-params.ts";
import {
  bend,
  crush,
  distort,
  drawable,
  echoPicture,
  envelopePicture,
  filterGain,
  filterPicture,
  wavePicture,
} from "../src/ui/control-graphs.ts";
import { scaleFor } from "../src/ui/control-widgets.ts";
import { soundWave } from "../src/ui/help/index.ts";
import { evaluate } from "../src/core/run.ts";
import { compileProgram } from "../src/score/compile.ts";

/** The control call named by the first `needle` in `source`. */
function site(source: string, needle: string) {
  const code = {
    sliceDoc: (from: number, to: number) => source.slice(from, to),
  };
  const node = parser.parse(source).resolveInner(source.indexOf(needle) + 1, 1);
  const found = controlCall(code, node);
  assert.ok(found, `${needle} is a control call`);
  return { code, call: found.call as SyntaxNode, name: found.name };
}
const read = (source: string, needle: string, key: string) => {
  const { code, call } = site(source, needle);
  return readParam(code, call, key);
};
/** `source` after setting `key` from the call at `needle`. */
function write(
  source: string,
  needle: string,
  key: string,
  value: number | string,
  options = {},
) {
  const { code, call } = site(source, needle);
  return writeParam(code, call, key, value, options)
    .sort((a, b) => b.from - a.from)
    .reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), source);
}

const SONG = `const lead = note("c4 e4").sound("sawtooth").adsr(.01, .2, .5, .3).lpf(800).lpq(4).pan(sine.range(.2, .8)).gain("0.5 1");`;

test("settings are read from the chain: numbers, words, ranges and code", () => {
  assert.deepEqual(controlKeys("adsr"), [
    "attack",
    "decay",
    "sustain",
    "release",
  ]);
  assert.deepEqual(controlKeys("lpf"), ["cutoff", "resonance", "lpenv"]);
  assert.deepEqual(controlKeys("room"), ["room", "roomsize"]);
  assert.deepEqual(controlKeys("distort"), [
    "distort",
    "distortvol",
    "distorttype",
  ]);
  assert.deepEqual(controlKeys("gate"), ["clip"]);
  assert.equal(controlKeys("fast"), undefined);
  // The method whose first argument sets a parameter.
  assert.equal(methodFor("cutoff"), "lpf");
  assert.equal(methodFor("clip"), "gate");
  assert.equal(methodFor("orbit"), "bus");
  assert.equal(methodFor("roomsize"), "roomsize");

  const decay = read(SONG, "adsr", "decay");
  assert.equal(decay.kind, "number");
  assert.equal(decay.kind === "number" && decay.value, 0.2);
  assert.equal(
    decay.kind === "number" && SONG.slice(decay.from, decay.to),
    ".2",
  );
  // Other calls of the chain, from any of them.
  const cutoff = read(SONG, "adsr", "cutoff");
  assert.equal(cutoff.kind === "number" && cutoff.value, 800);
  const resonance = read(SONG, "lpf", "resonance");
  assert.equal(resonance.kind === "number" && resonance.value, 4);
  const second = read(`const x = note("c").lpf(800, 6);`, "lpf", "resonance");
  assert.equal(second.kind === "number" && second.value, 6);
  const pan = read(SONG, "lpf", "pan");
  assert.deepEqual(
    pan.kind === "range" && [pan.lo.value, pan.hi.value],
    [0.2, 0.8],
  );
  // A notation string is code; a setting the chain does not make is absent.
  assert.equal(read(SONG, "lpf", "gain").kind, "code");
  assert.equal(read(SONG, "lpf", "room").kind, "absent");
  // One word in a string.
  const curve = read(
    `const x = sound("bd").distort(3, .5, "hard");`,
    "distort",
    "distorttype",
  );
  assert.equal(curve.kind === "word" && curve.value, "hard");
  // Arithmetic is read, not rewritten.
  const sync = read(
    `const x = sound("bd").delay(.5).delaysync(3 / 16);`,
    "delay",
    "delaysync",
  );
  assert.deepEqual(sync, { kind: "code", text: "3 / 16", value: 0.1875 });
  // The value under the pointer names its call, also inside a signal's range.
  assert.equal(site(SONG, "800").name, "lpf");
  assert.equal(site(SONG, ".8)").name, "pan");
  assert.equal(site(`const x = sound("bd").duck(.4, .2);`, ".2)").name, "duck");
});

test("edits keep the code's style, add what the chain does not set, and change what the song plays", () => {
  assert.match(
    write(SONG, "adsr", "attack", 0.0537),
    /adsr\(\.054, \.2, \.5, \.3\)/,
  );
  assert.match(
    write(SONG, "adsr", "release", 1.5),
    /adsr\(\.01, \.2, \.5, 1\.5\)/,
  );
  assert.match(
    write(SONG, "lpf", "cutoff", 1234.5, { decimals: 0 }),
    /lpf\(1230\)/,
  );
  assert.match(
    write(SONG, "lpf", "resonance", 7.26, { decimals: 1 }),
    /lpq\(7\.3\)/,
  );
  assert.match(
    write(SONG, "lpf", "pan", 0.31, { end: "lo" }),
    /range\(\.31, \.8\)/,
  );
  assert.match(
    write(SONG, "lpf", "pan", 0.31, { end: "hi" }),
    /range\(\.2, \.31\)/,
  );
  // Code is left alone.
  assert.equal(write(SONG, "lpf", "gain", 0.3), SONG);
  // A new setting goes after the call under the pointer, in the chain's number style,
  // as the method that sets it.
  assert.match(
    write(SONG, "lpf", "roomsize", 0.5),
    /\.lpf\(800\)\.roomsize\(\.5\)\.lpq/,
  );
  assert.match(
    write(SONG, "lpf", "clip", 0.5),
    /\.lpf\(800\)\.gate\(\.5\)\.lpq/,
  );
  assert.match(
    write(SONG, "lpf", "ftype", "ladder"),
    /\.lpf\(800\)\.ftype\("ladder"\)/,
  );
  assert.match(
    write(
      `const x = sound("saw").ftype("12db").lpf(300);`,
      "lpf",
      "ftype",
      "24db",
    ),
    /ftype\("24db"\)\.lpf/,
  );
  // The next argument of the call under the pointer.
  assert.match(
    write(`const x = sound("saw").adsr(0.01, 0.2);`, "adsr", "sustain", 0.5),
    /adsr\(0\.01, 0\.2, 0\.5\)/,
  );
  assert.match(
    write(`const x = sound("saw").lpf(800);`, "lpf", "resonance", 4),
    /lpf\(800, 4\)/,
  );
  // An argument further on than the next one becomes a call of its own.
  assert.match(
    write(`const x = sound("saw").lpf(800);`, "lpf", "lpenv", 2),
    /lpf\(800\)\.lpenv\(2\)/,
  );
  // A setting without a method of its own is written as a later argument of the call,
  // with the defaults in between, and every edit still evaluates.
  const curve = write(
    `const x = sound("saw").distort(3);`,
    "distort",
    "distorttype",
    "fold",
  );
  assert.match(curve, /distort\(3, 1, "fold"\)/);
  assert.match(
    write(
      `const x = sound("saw").distort(3, .5);`,
      "distort",
      "distorttype",
      "hard",
    ),
    /distort\(3, \.5, "hard"\)/,
  );
  assert.match(
    write(curve, "distort", "distorttype", "diode"),
    /distort\(3, 1, "diode"\)/,
  );
  const [event] = compileProgram(
    evaluate(`${curve}\nexport default song({ bars: 1 }, { x });`),
  ).score.events;
  assert.equal(event?.p?.distorttype, "fold");
  assert.match(
    write(`const x = sound("saw").duck(0.4);`, "duck", "duck#1", 0.25),
    /duck\(0\.4, 0\.25\)/,
  );
  assert.match(
    write(`const x = sound("saw").duck(.4, .2);`, "duck", "duck#0", 0.6),
    /duck\(\.6, \.2\)/,
  );
  assert.equal(formatNumber(0.25, 3, true), ".25");
  assert.equal(formatNumber(-0.5, 2, true), "-.5");
  assert.equal(formatNumber(4199.6, 0), "4200");
  assert.equal(formatNumber(1e-9), "0");

  // An edited setting changes what the compiled song plays.
  const params = (source: string) =>
    compileProgram(evaluate(source)).score.events[0]!.p as Record<
      string,
      number
    >;
  const source = `export default song({ bars: 1 }, { lead: note("c4").sound("sawtooth").adsr(.01, .2, .5, .3).lpf(800) });`;
  assert.equal(params(source).cutoff, 800);
  const edited = write(
    write(source, "lpf", "cutoff", 2500),
    "adsr",
    "sustain",
    0.25,
  );
  assert.equal(params(edited).cutoff, 2500);
  assert.equal(params(edited).sustain, 0.25);
  // Added settings take effect as well.
  assert.equal(params(write(source, "lpf", "resonance", 12)).resonance, 12);
  assert.equal(params(write(source, "lpf", "hcutoff", 90)).hcutoff, 90);
});

test("curves follow the engine", () => {
  // A 12 dB low-pass: its resonance (dB) at the cutoff, 12 dB per octave above it.
  const lp = { hz: 1000, q: 6, type: "12db" };
  assert.ok(Math.abs(filterGain("lp", lp, 1000) - 6) < 1e-6);
  assert.ok(Math.abs(filterGain("lp", lp, 50)) < 0.1);
  const slope = filterGain("lp", lp, 8000) - filterGain("lp", lp, 16000);
  assert.ok(Math.abs(slope - 12) < 0.3, String(slope));
  assert.ok(
    Math.abs(filterGain("lp", { ...lp, type: "24db" }, 1000) - 12) < 1e-6,
  );
  assert.ok(filterGain("hp", { hz: 1000, q: 1 }, 100) < -30);
  assert.ok(Math.abs(filterGain("bp", { hz: 1000, q: 4 }, 1000)) < 1e-6);
  assert.ok(filterGain("lp", { hz: 1000, q: 1, type: "ladder" }, 16000) < -60);
  // Envelope segments end where the engine's do; curved ones start fast.
  assert.equal(bend(1, true), 1);
  assert.ok(bend(0.2, true) > 0.5);
  assert.equal(crush(1, 0.4), 0);
  assert.equal(distort("hard", 3, 0.5), 1);
  assert.equal(distort("scurve", 0, 0.3), 0.3);

  // Handles map the pointer back to control values on the scale the picture was drawn at.
  const keys = {
    attack: "attack",
    decay: "decay",
    sustain: "sustain",
    release: "release",
  };
  const lock = {};
  const env = envelopePicture(
    { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 },
    keys,
    lock,
  );
  const [attack, corner, release] = env.handles;
  assert.ok(Math.abs(attack!.move(attack!.x, attack!.y).attack! - 0.1) < 1e-6);
  const moved = corner!.move(corner!.x, corner!.y);
  assert.ok(
    Math.abs(moved.decay! - 0.2) < 1e-6 &&
      Math.abs(moved.sustain! - 0.5) < 1e-6,
  );
  assert.ok(Math.abs(release!.move(release!.x, 0).release! - 0.3) < 1e-6);
  // While a handle is held the scale stays, so a longer attack is further right.
  const longer = envelopePicture(
    { attack: 0.4, decay: 0.2, sustain: 0.5, release: 0.3 },
    keys,
    lock,
  );
  assert.ok(longer.handles[0]!.x > attack!.x * 3);

  const picture = filterPicture({ lp }, "lp", { hz: "cutoff", q: "resonance" });
  const [handle] = picture.handles;
  const at = handle!.move(handle!.x, handle!.y);
  assert.ok(
    Math.abs(at.cutoff! - 1000) < 1 && Math.abs(at.resonance! - 6) < 0.01,
  );
  // A swept cutoff has no handle: its ends are the sliders.
  assert.equal(
    filterPicture({ lp: { ...lp, sweep: [200, 2000] } }, "lp", {
      hz: "cutoff",
      q: "resonance",
    }).handles.length,
    0,
  );
  // Echoes: one bar per repeat until the window ends (1.75 s here).
  const echo = echoPicture(0.5, 0.25, 0.5).paths.find(
    (p) => p.kind === "line",
  )!;
  assert.equal(echo.d.split("M").length - 1, 7);
});

test("slider ranges come from the help table's value column", () => {
  assert.deepEqual(scaleFor("0–1", 0.3), { min: 0, max: 1, decimals: 2 });
  assert.deepEqual(scaleFor("−1–1", 0), { min: -1, max: 1, decimals: 2 });
  assert.equal(scaleFor("Hz", 800)?.curve, "log");
  assert.equal(scaleFor("Hz", 4)?.max, 20);
  assert.deepEqual(scaleFor("semitones", 0.17), {
    min: 0,
    max: 1,
    decimals: 2,
  });
  assert.equal(scaleFor("semitones", -7)?.min, -20);
  assert.equal(scaleFor("voices", 4)?.decimals, 0);
  assert.equal(scaleFor('"bd sd"', 1), undefined);
  assert.equal(scaleFor("0 or 1", 1), undefined);
});

test("synth sounds have a wave to draw; samples and drum models do not", () => {
  assert.deepEqual(soundWave("saw"), { wave: "sawtooth", preset: false });
  assert.equal(soundWave("pulse")?.wave, "pulse");
  assert.equal(soundWave("bd"), undefined);
  for (const wave of ["sine", "triangle", "square", "sawtooth", "pulse"])
    assert.ok(drawable(wave), wave);
  for (const wave of ["supersaw", "white", "pink", "brown", "crackle"])
    assert.ok(drawable(wave), wave);
  assert.ok(!drawable("bytebeat") && !drawable("user"));
  // Drawn the same every time (the noise is seeded), with a faint pair for a pulse's wobble.
  assert.deepEqual(wavePicture("brown"), wavePicture("brown"));
  const kinds = (wave: string, options = {}) =>
    wavePicture(wave, options).paths.map((p) => p.kind);
  assert.deepEqual(kinds("sawtooth"), ["guide", "line"]);
  assert.deepEqual(kinds("pulse", { pw: 0.3, sweep: 0.2 }), [
    "guide",
    "ghost",
    "ghost",
    "line",
  ]);
});
