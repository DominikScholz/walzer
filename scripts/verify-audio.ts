// Renders every example (one loop plus its tail) natively and through WASM and checks that
// both agree and that the result is finite, audible, unclipped and free of DC; then checks
// sample-accurate scheduling, determinism and a looping Score v2 fixture.
//   npm run verify:audio [-- example-id …]
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  compileCode,
  nodePrepared,
  sampleDir,
  skippedText,
} from "./program.ts";
import { renderWasmScore } from "../src/backends/wasm-runtime.ts";
import { exportTail } from "../src/backends/timing.ts";
import type { Prepared } from "../src/backends/assets.ts";
import type { CompileResult } from "../src/score/compile.ts";

await mkdir("artifacts", { recursive: true });
const module = await WebAssembly.compile(
  await readFile("public/engine/music-engine.wasm"),
);
const reports: Record<string, unknown>[] = [];
/** Errors of examples that still use names the pattern language dropped. */
const V1_ONLY =
  /\b(highpass|humanize|sweep|backwards|prob|synth|veltrack|keytrack|filterEnv|weight|rest|preDelay)\b/;
const selection = process.argv.slice(2);
const examples = (await readdir("examples").catch(() => [] as string[]))
  .filter((f) => f.endsWith(".music.js"))
  .sort();
for (const id of selection)
  assert.ok(examples.includes(`${id}.music.js`), `Unknown example: ${id}`);

/** Interleaved 16-bit stereo of a WAV the native renderer wrote. */
async function readNative(path: string) {
  const bytes = await readFile(path);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames = (bytes.length - 44) / 4;
  return {
    frames,
    at: (i: number, ch: number) =>
      view.getInt16(44 + (i * 2 + ch) * 2, true) / 32767,
  };
}

async function compare(
  id: string,
  compiled: CompileResult,
  prepared: Prepared,
  loops: number,
) {
  const tail = exportTail(prepared.score);
  const json = `artifacts/${id}.score.json`,
    wav = `artifacts/${id}.wav`;
  await writeFile(json, JSON.stringify(prepared.score));
  const dir = await sampleDir(prepared, compiled, `artifacts/samples/${id}`);
  const started = performance.now();
  const native = spawnSync(
    "target/release/music-render",
    [
      json,
      wav,
      "48000",
      "0.7",
      dir,
      "--loops",
      String(loops),
      "--tail",
      String(tail),
    ],
    { encoding: "utf8" },
  );
  assert.equal(native.status, 0, `${id}: ${native.stderr}`);
  const nativeMs = performance.now() - started,
    wasmStart = performance.now();
  const channels = await renderWasmScore(
    new TextEncoder().encode(JSON.stringify(prepared.score)),
    module,
    { samples: prepared.samples, intensity: 0.7, loops, tail },
  );
  const wasmMs = performance.now() - wasmStart;
  const { frames, at } = await readNative(wav);
  assert.equal(channels[0]!.length, frames, `${id}: render lengths differ`);
  let peak = 0,
    energy = 0,
    error = 0,
    maxError = 0,
    dc = 0;
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) {
      const x = channels[ch]![i]!,
        n = at(i, ch);
      assert.ok(Number.isFinite(x), `${id}: non-finite sample`);
      peak = Math.max(peak, Math.abs(x));
      energy += x * x;
      dc += x;
      const difference = Math.abs(x - n);
      error += difference * difference;
      maxError = Math.max(maxError, difference);
    }
  const rms = Math.sqrt(energy / (frames * 2)),
    rmsDifference = Math.sqrt(error / (frames * 2));
  return {
    id,
    seconds: frames / 48000,
    peak,
    rms,
    dc: dc / (frames * 2),
    rmsDifference,
    maxError,
    nativeMs: Math.round(nativeMs),
    wasmMs: Math.round(wasmMs),
  };
}

for (const file of examples.filter(
  (f) => !selection.length || selection.includes(f.replace(".music.js", "")),
)) {
  const id = file.replace(".music.js", "");
  let compiled: CompileResult;
  try {
    compiled = compileCode(await readFile(`examples/${file}`, "utf8"));
  } catch (error) {
    // Examples still written in Walzer's v1 API are being rewritten; any other error fails.
    const text = error instanceof Error ? error.message : String(error);
    if (!V1_ONLY.test(text)) throw error;
    console.warn(`${id}: skipped, still uses the v1 API (${text})`);
    reports.push({ id, skipped: text });
    continue;
  }
  const prepared = await nodePrepared(compiled);
  const skipped = skippedText(prepared);
  const report = await compare(id, compiled, prepared, 1);
  // Songs built only from on-demand samples are (partly) silent here; they are still
  // compared, but not required to be audible.
  if (!skipped) assert.ok(report.rms > 0.005, `${id}: silent render`);
  else console.warn(`${id}: ${skipped}`);
  assert.ok(report.peak < 0.99, `${id}: clipping (peak ${report.peak})`);
  assert.ok(Math.abs(report.dc) < 0.01, `${id}: excessive DC offset`);
  assert.ok(
    report.rmsDifference < 0.002,
    `${id}: native/WASM differ: ${report.rmsDifference}`,
  );
  reports.push(report);
  console.log(JSON.stringify(report));
}

if (!selection.length) {
  // A looping Score v2 fixture, two passes, through the native renderer and WASM.
  const fixture = "tests/fixtures/score-v2-loop.json",
    wav = "artifacts/score-v2-loop.wav";
  const native = spawnSync(
    "target/release/music-render",
    [fixture, wav, "48000", "0.7", "--loops", "2"],
    { encoding: "utf8" },
  );
  assert.equal(native.status, 0, native.stderr);
  const channels = await renderWasmScore(await readFile(fixture), module, {
    loops: 2,
  });
  const { frames, at } = await readNative(wav);
  assert.equal(channels[0]!.length, frames, "v2 render lengths differ");
  let energy = 0,
    error = 0,
    peak = 0;
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) {
      const x = channels[ch]![i]!;
      assert.ok(Number.isFinite(x));
      energy += x * x;
      peak = Math.max(peak, Math.abs(x));
      error += (x - at(i, ch)) ** 2;
    }
  const rms = Math.sqrt(energy / (frames * 2)),
    rmsDifference = Math.sqrt(error / (frames * 2));
  assert.ok(rms > 0.005, "score-v2-loop: silent render");
  assert.ok(peak < 0.99, "score-v2-loop: clipping");
  assert.ok(
    rmsDifference < 0.002,
    `score-v2-loop: native/WASM differ: ${rmsDifference}`,
  );
  const report = {
    id: "score-v2-loop",
    seconds: frames / 48000,
    peak,
    rms,
    rmsDifference,
  };
  reports.push(report);
  console.log(JSON.stringify(report));
}

// Scheduling: at 0.5 cps a quarter of a cycle is 0.5 s = 24000 frames; nothing may sound
// before it, and the note must start right there.
const onsetCode = `setcps(0.5)\n$: note("~ c4 ~ ~").s("sine").release(0.01)`;
const onsetCompiled = compileCode(onsetCode);
const onsetPrepared = await nodePrepared(onsetCompiled);
const render = () =>
  renderWasmScore(
    new TextEncoder().encode(JSON.stringify(onsetPrepared.score)),
    module,
    { samples: onsetPrepared.samples, loops: 1, tail: 0 },
  );
const onset = await render();
assert.ok(
  onset[0]!.slice(0, 24000).every((x) => x === 0),
  "Sound arrived before its scheduled sample.",
);
assert.ok(
  onset[0]!.slice(24000, 24100).some((x) => Math.abs(x) > 0.0001),
  "Scheduled note did not sound.",
);
assert.deepEqual(
  onset,
  await render(),
  "Repeated renders must be deterministic.",
);

// Native and WASM agree on a song that loops twice through its wrap.
const loopCode = `setcps(0.5)
$: s("bd ~ sd ~, hh*4").room(0.3)
$: note("<c3 eb3>").s("sawtooth").lpf(800).release(0.8).delay(0.4)`;
const loopCompiled = compileCode(loopCode);
const loopReport = await compare(
  "inline-loop",
  loopCompiled,
  await nodePrepared(loopCompiled),
  2,
);
assert.ok(loopReport.rms > 0.005, "inline-loop: silent render");
assert.ok(
  loopReport.rmsDifference < 0.002,
  `inline-loop: native/WASM differ: ${loopReport.rmsDifference}`,
);
reports.push(loopReport);
console.log(JSON.stringify(loopReport));

await writeFile(
  `artifacts/audio-report${selection.length ? "-" + selection.join("-") : ""}.json`,
  JSON.stringify({ reports, onset: "passed", determinism: "passed" }, null, 2),
);
console.log(
  "Audio verification passed: finite, audible, unclipped, scheduled, deterministic, native/WASM agreement.",
);
