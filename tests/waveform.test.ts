import { test } from "node:test";
import assert from "node:assert/strict";
import {
  renderWaveform,
  waveformSpan,
  waveformStem,
  WAVEFORM_SAMPLE_RATE,
} from "../src/backends/waveform.ts";
import {
  loadWasmScore,
  type EngineExports,
} from "../src/backends/wasm-runtime.ts";
import type { SampleData } from "../src/backends/assets.ts";
import type { ScoreV2 } from "../src/score/types.ts";
import { engineModule, prepared, songCode } from "./helpers-v2.ts";

const module = await engineModule();

/** Interleaved PCM of `frames` frames after skipping `skip`, at the waveform rate. */
async function pcm(score: ScoreV2, samples: Record<string, SampleData>) {
  const { exports } = await WebAssembly.instantiate(module, {});
  const e = exports as EngineExports;
  const sr = WAVEFORM_SAMPLE_RATE;
  const handle = loadWasmScore(
    e,
    new TextEncoder().encode(JSON.stringify(score)),
    samples,
    sr,
  );
  e.music_intensity(handle, 1);
  const { skip, frames } = waveformSpan(score, sr);
  const out = new Float32Array(frames * 2);
  for (let at = 0; at < skip;) {
    const n = Math.min(4096, skip - at);
    e.music_render(handle, n);
    at += n;
  }
  for (let at = 0; at < frames;) {
    const n = Math.min(4096, frames - at);
    const ptr = e.music_render(handle, n);
    out.set(new Float32Array(e.memory.buffer, ptr, n * 2), at * 2);
    at += n;
  }
  e.music_destroy(handle);
  return out;
}

test("waveform extrema match the rendered stem, a loop's second pass included", async () => {
  const { score, samples } = await prepared(
    songCode(
      `lead: note("~ c4 ~ ~").sound("sine").gate(0.4).release(0.05).delay(0.5, 0.25, 0.3)`,
    ),
  );
  const stem = waveformStem(score, 0);
  const bins = 100;
  const waveform = await renderWaveform(stem, samples, module, bins);
  const data = await pcm(stem, samples);
  const frames = data.length / 2;
  const min = new Float32Array(bins),
    max = new Float32Array(bins);
  for (let i = 0; i < frames; i++) {
    const bin = Math.floor((i * bins) / frames);
    min[bin] = Math.min(min[bin]!, data[i * 2]!, data[i * 2 + 1]!);
    max[bin] = Math.max(max[bin]!, data[i * 2]!, data[i * 2 + 1]!);
  }
  assert.deepEqual(waveform.min, min);
  assert.deepEqual(waveform.max, max);
  // The note starts at a quarter of the loop; the echoes of the last pass ring before it.
  assert.ok(
    max.slice(25, 40).some((x) => x > 0.01),
    "the note is drawn",
  );
  assert.ok(
    max.slice(0, 20).some((x) => x > 0.00001),
    "echoes wrap around",
  );
  assert.equal(
    waveformSpan(score, 1000).skip,
    2000,
    "steady state: second pass",
  );

  const quieter = structuredClone(stem);
  quieter.tracks[0]!.gain = 0.25;
  const quiet = await renderWaveform(quieter, samples, module, bins);
  assert.ok(
    Math.abs(quiet.peak / waveform.peak - 0.25) < 1e-3,
    "no lane normalization hides gain edits",
  );
});

test("a track's stem keeps the silent events that duck it and nothing else", async () => {
  const { score, samples } = await prepared(
    songCode(`lead: note("c3").sound("sine").sustain(1).duck(0.8, 0.15),
      kick: sound("bd*4"),
      other: note("g5*16").sound("square")`),
  );
  const stem = waveformStem(score, 0);
  const kicks = stem.events.filter((e) => e.track === 1);
  assert.equal(kicks.length, 4);
  assert.ok(kicks.every((e) => e.p?.postgain === 0));
  assert.equal(
    stem.events.some((e) => e.track === 2),
    false,
  );
  const ducked = await renderWaveform(stem, samples, module, 128);
  const free = await renderWaveform(
    { ...stem, events: stem.events.filter((e) => e.track === 0) },
    samples,
    module,
    128,
  );
  // Just after the second kick the lead is pulled down.
  const after = 32 + 2;
  assert.ok(ducked.max[after]! < free.max[after]! * 0.8, "kicks duck the lead");
});

test("opposite-phase sample channels remain visible and canceled renders stop", async () => {
  const { score } = await prepared(songCode(`a: sound("rim")`));
  const stem = waveformStem(score, 0);
  const id = Object.keys(stem.assets ?? {})[0]!;
  const left = [0, 0.7, -0.7, 0.5, -0.5, 0].flatMap((v) => Array(40).fill(v));
  const samples = {
    [id]: {
      sampleRate: 8000,
      data: Float32Array.from(left),
      right: Float32Array.from(left, (v) => -v),
    },
  };
  const custom: ScoreV2 = {
    ...stem,
    assets: {
      [id]: {
        ...stem.assets![id],
        sampleRate: 8000,
        frames: left.length,
        channels: 2,
      },
    },
  };
  const waveform = await renderWaveform(custom, samples, module, 64);
  assert.ok(waveform.peak > 0);
  assert.ok(waveform.min[0]! < 0 && waveform.max[0]! > 0);
  await assert.rejects(
    renderWaveform(
      custom,
      samples,
      module,
      64,
      WAVEFORM_SAMPLE_RATE,
      () => true,
    ),
    { name: "AbortError" },
  );
});
