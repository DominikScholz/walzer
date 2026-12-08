// The compiler leaves out controls that equal their defaults, so its idea of a default
// must match the engine's. These checks read the engine's control table and render through WASM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ORBIT_DEFAULTS, VOICE_DEFAULTS } from "../src/score/controls.ts";
import { DEFAULT_MASTER } from "../src/core/song.ts";
import { renderWasmScore } from "../src/backends/wasm-runtime.ts";
import { compile, engineModule, prepared } from "./helpers-v2.ts";

/** A one-bar song at 120 bpm with one track. */
const one = (part: string) =>
  `export default song({ bars: 1 }, { a: ${part} });`;

/** name → default of the engine's control table (native/src/v2/controls.rs). */
async function engineDefaults() {
  const text = await readFile("native/src/v2/controls.rs", "utf8");
  const out = new Map<string, number>();
  for (const m of text.matchAll(
    /^\s+\w+ "(\w+)" [\w()]+(?:\([\w:]+\))?, (-?[\d.]+|N), /gm,
  ))
    if (m[2] !== "N") out.set(m[1]!, Number(m[2]));
  return out;
}

test("every voice default the compiler leaves out is the engine's default", async () => {
  const engine = await engineDefaults();
  assert.ok(engine.size > 100, "the control table was read");
  for (const [name, value] of Object.entries(VOICE_DEFAULTS)) {
    if (typeof value !== "number") continue;
    assert.equal(engine.get(name), value, name);
  }
  // Shared engine/compiler defaults.
  assert.equal(engine.get("gain"), 0.8);
  assert.equal(engine.get("spread"), 0.6);
  assert.equal(engine.get("detune"), 0.2);
  assert.equal(engine.get("density"), 0.03);
  assert.equal(engine.get("resonance"), 1);
  assert.equal(engine.get("vibmod"), 0.5);
});

test("orbit defaults agree with the engine's", async () => {
  const score = await readFile("native/src/v2/score.rs", "utf8");
  assert.match(score, new RegExp(`delaytime: ${ORBIT_DEFAULTS.delaytime},`));
  assert.match(
    score,
    new RegExp(`delayfeedback: ${ORBIT_DEFAULTS.delayfeedback},`),
  );
});

/** Peak of each channel over a span of a one-pass render at 48 kHz. */
async function peaks(code: string, from = 0, to = 0.5) {
  const { score, samples } = await prepared(code);
  const [l, r] = await renderWasmScore(
    new TextEncoder().encode(JSON.stringify(score)),
    await engineModule(),
    { samples, loops: 1, tail: 0 },
  );
  const span = (x: Float32Array) =>
    x.subarray(Math.round(from * 48000), Math.round(to * 48000));
  const max = (x: Float32Array) =>
    span(x).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return [max(l!), max(r!)];
}

test("default levels: synths 0.3 × 0.8, centered at −3 dB", async () => {
  // Attack peak, then the default sustain of 0.6.
  const [attack] = await peaks(one(`note("a3").sound("sine")`), 0, 0.02);
  assert.ok(Math.abs(attack! - 0.3 * 0.8 * Math.SQRT1_2) < 0.005, `${attack}`);
  const [held] = await peaks(one(`note("a3").sound("sine")`), 0.5, 1);
  assert.ok(
    Math.abs(held! - 0.6 * 0.3 * 0.8 * Math.SQRT1_2) < 0.005,
    `${held}`,
  );
  // Any envelope control replaces the defaults: attack alone holds at full level.
  const [full] = await peaks(
    one(`note("a3").sound("sine").attack(0.01)`),
    0.5,
    1,
  );
  assert.ok(Math.abs(full! - 0.3 * 0.8 * Math.SQRT1_2) < 0.005, `${full}`);
  // The sawtooth is a peak-normalized band-limited wave: 1/1.179 of a naive one.
  const [saw] = await peaks(one(`note("a1").sound("sawtooth")`), 0.5, 1);
  assert.ok(
    Math.abs(saw! - (0.6 * 0.3 * 0.8 * Math.SQRT1_2) / 1.179) < 0.01,
    `${saw}`,
  );
});

test("samples play at their recorded level times gain 0.8; soundfonts at the synth level", async () => {
  const sample = compile(one(`sound("bd")`)).score.events[0]!;
  assert.equal(sample.p?.gain, undefined, "gain 0.8 is left out");
  const font = compile(one(`note("c4").sound("gm_piano")`)).score.events[0]!;
  assert.ok(Math.abs((font.p!.gain as number) - 0.24) < 1e-9);
});

test("the default master passes ordinary levels unchanged", async () => {
  assert.deepEqual(DEFAULT_MASTER, {
    gain: 1,
    dc: 5,
    limiter: "soft",
    ceiling: 0,
  });
  const { score } = compile(one(`sound("bd")`));
  assert.deepEqual(score.master, DEFAULT_MASTER);
});
