import { test } from "node:test";
import assert from "node:assert/strict";
import {
  loadWasmScore,
  type EngineExports,
} from "../src/backends/wasm-runtime.ts";
import { engineModule, prepared, songCode } from "./helpers-v2.ts";

const module = await engineModule();
const code = songCode(
  `lead: note("c4 e4 g4 <b4 d5>").sound("triangle").sustain(0.5).gain(0.3).delay(0.2, 0.25)`,
  "bars: 2",
);

async function engine() {
  const { exports } = await WebAssembly.instantiate(module, {});
  return exports as EngineExports;
}
const render = (
  e: EngineExports,
  handle: number,
  count: number,
  into: Float32Array,
  block = 128,
) => {
  for (let at = 0; at < count; at += block) {
    const ptr = e.music_render(handle, block);
    const data = new Float32Array(e.memory.buffer, ptr, block * 2);
    for (let i = 0; i < block * 2; i++) into[at * 2 + i]! += data[i]!;
  }
};

// The browser worklet's live hand-over at a cycle boundary, through the checked-in build.
test("WASM live hand-over at a cycle matches one continuous render across the wrap", async () => {
  const e = await engine();
  const { score, samples } = await prepared(code);
  assert.equal(score.cycles, 2);
  const json = new TextEncoder().encode(JSON.stringify(score));
  const sr = 16000,
    block = 128;
  const frames = Math.round(2 * score.seconds * sr); // two passes
  const reference = new Float32Array(frames * 2 + block * 2);
  const single = loadWasmScore(e, json, samples, sr);
  render(e, single, frames, reference);

  const mixed = new Float32Array(frames * 2 + block * 2);
  const old = loadWasmScore(e, json, samples, sr);
  const boundary = 3 * 2 * sr; // cycle 3 (the second cycle of the second pass)
  const head = Math.floor(boundary / block) * block;
  render(e, old, head, mixed);
  const live = loadWasmScore(e, json, {}, sr, old);
  // Mid-block boundary: the new engine is offset so its first note lands on the boundary.
  e.music_seek(live, head, boundary);
  e.music_cut(old, boundary);
  const rest = new Float32Array(frames * 2 + block * 2);
  render(e, old, frames - head, rest);
  render(e, live, frames - head, rest);
  for (let i = 0; i < (frames - head) * 2; i++)
    mixed[head * 2 + i]! += rest[i]!;

  let peak = 0,
    error = 0;
  for (let i = 0; i < frames * 2; i++) {
    peak = Math.max(peak, Math.abs(reference[i]!));
    error = Math.max(error, Math.abs(reference[i]! - mixed[i]!));
  }
  assert.ok(peak > 0.01, "reference is audible");
  // Only the soft output saturation is non-linear for the split engines.
  assert.ok(error < peak * 0.02, `error ${error} vs peak ${peak}`);
  for (const handle of [single, old, live]) e.music_destroy(handle);
});

test("a looping score keeps sounding past the wrap and reports position and pass", async () => {
  const e = await engine();
  const { score, samples } = await prepared(code);
  const sr = 8000;
  const handle = loadWasmScore(
    e,
    new TextEncoder().encode(JSON.stringify(score)),
    samples,
    sr,
  );
  assert.equal(e.music_looping(handle), 1);
  assert.equal(e.music_loop_seconds(handle), score.seconds);
  const loop = Math.round(score.seconds * sr);
  const out = new Float32Array((loop + 4000) * 2 + 256);
  render(e, handle, loop + 4000, out);
  assert.equal(e.music_loop_count(handle), 1);
  const rendered = Math.ceil((loop + 4000) / 128) * 128;
  assert.ok(Math.abs(e.music_position(handle) - (rendered - loop) / sr) < 1e-6);
  // The first note of the second pass sounds as the first did.
  const energy = (from: number, to: number) => {
    let sum = 0;
    for (let i = from * 2; i < to * 2; i++) sum += out[i]! ** 2;
    return sum;
  };
  assert.ok(energy(loop + 100, loop + 2000) > 0.5 * energy(100, 2000));
  e.music_destroy(handle);
});

test("a track trim in the WASM build scales the track at once, as a fader would", async () => {
  const e = await engine();
  const { score, samples } = await prepared(code);
  const json = new TextEncoder().encode(JSON.stringify(score));
  const sr = 16000,
    frames = Math.round(score.seconds * sr);
  const level = (trim: number) => {
    const handle = loadWasmScore(e, json, samples, sr);
    e.music_track_trim(handle, 0, trim);
    const out = new Float32Array(frames * 2 + 256);
    render(e, handle, frames, out);
    e.music_destroy(handle);
    return Math.sqrt(out.reduce((sum, v) => sum + v * v, 0) / out.length);
  };
  const full = level(1);
  assert.ok(full > 0.001, "the track is audible");
  assert.ok(Math.abs(level(0.5) / full - 0.5) < 0.02);
  assert.equal(level(0), 0);
});
