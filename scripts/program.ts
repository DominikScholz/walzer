// Node side of the pipeline for the CLI scripts: pattern code → Score v2 with the
// bundled samples it uses. On-demand samples (VCSL, soundfonts, Dirt-Samples, samples())
// load in the browser only; here their events are dropped with a warning.
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../src/pattern/evaluate.ts";
import { compileProgram, type CompileResult } from "../src/score/compile.ts";
import {
  AssetLoader,
  prepareScore,
  type Prepared,
} from "../src/backends/assets.ts";
import { decodeFlac } from "../src/backends/flac.ts";
import { loadSamplePacks } from "../src/score/load-packs.ts";

// The browser loads the sample-pack indexes when a song needs them; here, all up front.
await loadSamplePacks();

const root = fileURLToPath(new URL("..", import.meta.url));

export function compileCode(source: string): CompileResult {
  return compileProgram(evaluate(source));
}

const loader = new AssetLoader({
  bundledOnly: true,
  readBundled: async (path) => {
    const buffer = await readFile(join(root, "public", path));
    return buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
  },
});

/** The score with the PCM of its bundled samples; other samples' events are dropped. */
export async function nodePrepared(compiled: CompileResult): Promise<Prepared> {
  return prepareScore(compiled, await loader.load(compiled.sources));
}

/** A message about samples that were left out, or "". */
export function skippedText(prepared: Prepared): string {
  if (!prepared.missing.length) return "";
  return `skipped ${prepared.missing.length} on-demand sample(s) (${prepared.missing.slice(0, 4).join(", ")}${prepared.missing.length > 4 ? ", …" : ""}); they load in the browser`;
}

/** PCM16 WAV of 16-bit samples decoded to floats (x / 32768), exactly as they were. */
function pcm16Wav(
  data: Float32Array,
  right: Float32Array | undefined,
  rate: number,
) {
  const channels = right ? [data, right] : [data];
  const n = channels.length,
    bytes = data.length * n * 2;
  const out = Buffer.alloc(44 + bytes);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + bytes, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(n, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * n * 2, 28);
  out.writeUInt16LE(n * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < data.length; i++)
    for (let c = 0; c < n; c++)
      out.writeInt16LE(
        Math.max(-32768, Math.min(32767, Math.round(channels[c]![i]! * 32768))),
        44 + (i * n + c) * 2,
      );
  return out;
}

/**
 * A folder the native renderer reads samples from: `<dir>/<asset id>.wav` for every bundled
 * asset of the score: links to public/audio, or for FLAC files their PCM as WAV.
 */
export async function sampleDir(
  prepared: Prepared,
  compiled: CompileResult,
  dir: string,
): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  for (const id of Object.keys(prepared.score.assets ?? {})) {
    const source = compiled.sources[id];
    if (!source?.bundled || !source.url) continue;
    const target = join(dir, `${id}.wav`);
    await mkdir(dirname(target), { recursive: true });
    const file = resolve(root, "public", source.url);
    if (file.endsWith(".flac")) {
      const pcm = decodeFlac(await readFile(file));
      await writeFile(target, pcm16Wav(pcm.data, pcm.right, pcm.sampleRate));
    } else await symlink(file, target);
  }
  return dir;
}
