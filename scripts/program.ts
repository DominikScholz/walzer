// Node side of the pipeline for the CLI scripts: a song's code → Score v2 with the
// samples it uses. By default only bundled samples load, so the scripts need no network;
// `fetch` also downloads on-demand samples (VCSL, Dirt-Samples, samples()) in the formats
// decoded here (WAV, FLAC). Events whose sample did not load are dropped; `missingText`
// says which and why.
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../src/core/run.ts";
import { compileProgram, type CompileResult } from "../src/score/compile.ts";
import {
  AssetLoader,
  prepareScore,
  type Prepared,
} from "../src/backends/assets.ts";
import { isUnverifiedSource } from "../src/score/opt-in.ts";
import { decodeFlac } from "../src/backends/flac.ts";
import { loadSamplePacks } from "../src/score/load-packs.ts";

// The browser loads the sample-pack indexes when a song needs them; here, all up front.
await loadSamplePacks();

const root = fileURLToPath(new URL("..", import.meta.url));

export function compileCode(source: string): CompileResult {
  return compileProgram(evaluate(source));
}

const readBundled = async (path: string) => {
  const buffer = await readFile(join(root, "public", path));
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
};
const bundledLoader = new AssetLoader({ bundledOnly: true, readBundled });
// No decoder: soundfont zones (MP3) and other compressed files fail with a reason.
const fetchingLoader = new AssetLoader({ readBundled });

/**
 * The score with the PCM of its bundled samples, and with `fetch` of the on-demand ones
 * too; the events of samples that did not load are dropped.
 */
export async function nodePrepared(
  compiled: CompileResult,
  { fetch = false } = {},
): Promise<Prepared> {
  const loader = fetch ? fetchingLoader : bundledLoader;
  return prepareScore(compiled, await loader.load(compiled.sources));
}

const shortList = (names: string[]) => {
  const unique = [...new Set(names)];
  return unique.slice(0, 4).join(", ") + (unique.length > 4 ? ", …" : "");
};

/**
 * Why some of the song's notes are missing from a render, sentence by sentence, or [] when
 * every sample loaded. Names the option that would load them, when one would.
 */
export function missingText(
  prepared: Prepared,
  compiled: CompileResult,
  fetched: boolean,
): string[] {
  const soundfonts: string[] = [],
    remote: string[] = [],
    other: string[] = [];
  for (const [id, reason] of Object.entries(prepared.failed)) {
    const source = compiled.sources[id];
    const name = compiled.score.assets?.[id]?.name ?? id;
    if (source?.format === "webaudiofont") soundfonts.push(name);
    else if (!fetched && source && !source.bundled) remote.push(name);
    else other.push(`${name} (${reason})`);
  }
  const out: string[] = [];
  if (remote.length)
    out.push(
      `${remote.length} on-demand sample(s) are not bundled (${shortList(remote)}); add --fetch-samples to download them.`,
    );
  if (soundfonts.length)
    out.push(
      `${soundfonts.length} soundfont sample(s) (${shortList(soundfonts)}) are MP3 files, which only the browser decodes, so --fetch-samples does not help; play the song in the editor or use a bundled sound.`,
    );
  if (other.length)
    out.push(
      `${other.length} sample(s) could not be loaded: ${shortList(other)}.`,
    );
  return out;
}

/** A note for renders whose audio includes sources without a verified licence, or "". */
export function unverifiedText(prepared: Prepared): string {
  const names = Object.entries(prepared.score.assets ?? {})
    .filter(([id, asset]) =>
      isUnverifiedSource({ license: asset.license ?? "" }, id),
    )
    .map(([, asset]) => asset.name ?? "");
  if (!names.length) return "";
  return `the render contains audio without a verified licence (${shortList(names)}): do not share or ship it`;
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
 * A folder the native renderer reads samples from: `<dir>/<asset id>.wav` for every asset of
 * the score: links to public/audio, for FLAC files their PCM as WAV, and for downloaded
 * samples (`--fetch-samples`) their PCM as 16-bit WAV, the format the renderer reads.
 */
export async function sampleDir(
  prepared: Prepared,
  compiled: CompileResult,
  dir: string,
): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  for (const id of Object.keys(prepared.score.assets ?? {})) {
    const source = compiled.sources[id];
    const target = join(dir, `${id}.wav`);
    await mkdir(dirname(target), { recursive: true });
    if (!source?.bundled || !source.url) {
      const pcm = prepared.samples[id];
      if (pcm)
        await writeFile(target, pcm16Wav(pcm.data, pcm.right, pcm.sampleRate));
      continue;
    }
    const file = resolve(root, "public", source.url);
    if (file.endsWith(".flac")) {
      const pcm = decodeFlac(await readFile(file));
      await writeFile(target, pcm16Wav(pcm.data, pcm.right, pcm.sampleRate));
    } else await symlink(file, target);
  }
  return dir;
}
