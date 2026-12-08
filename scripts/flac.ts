// Stores the bundled samples as FLAC: lossless, about a third of the size of PCM16 WAV.
// Run after any importer that writes WAV files into public/audio, then regenerate the
// index (`node scripts/sample-packs.mjs bundled`):
//
//   npx tsx scripts/flac.ts
//
// Each WAV is encoded with ffmpeg, decoded again with Walzer's own decoder and compared
// sample by sample; only an exact match replaces the WAV. The provenance manifests
// (public/audio/*-SOURCES.json) then name the FLAC file and its hash.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { decodeWav } from "../src/backends/assets.ts";
import { decodeFlac } from "../src/backends/flac.ts";

const DIR = "public/audio";
const bytesOf = (b: Buffer) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const same = (a: Float32Array, b: Float32Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

let before = 0,
  after = 0,
  count = 0;
for (const file of (await readdir(DIR)).filter((f) => f.endsWith(".wav"))) {
  const wav = `${DIR}/${file}`,
    flac = wav.replace(/\.wav$/, ".flac");
  const encoded = spawnSync(
    "ffmpeg",
    [
      ...["-loglevel", "error", "-y", "-i", wav],
      ...[
        "-map_metadata",
        "-1",
        "-fflags",
        "+bitexact",
        "-flags:a",
        "+bitexact",
      ],
      ...["-c:a", "flac", "-compression_level", "12", flac],
    ],
    { encoding: "utf8" },
  );
  if (encoded.status !== 0)
    throw new Error(`ffmpeg: ${file}: ${encoded.stderr}`);
  const pcm = decodeWav(bytesOf(await readFile(wav)));
  const back = decodeFlac(await readFile(flac));
  if (
    pcm.sampleRate !== back.sampleRate ||
    !same(pcm.data, back.data) ||
    !!pcm.right !== !!back.right ||
    (pcm.right && !same(pcm.right, back.right!))
  ) {
    await rm(flac);
    throw new Error(`${file}: the FLAC does not decode to the same samples`);
  }
  before += (await readFile(wav)).length;
  after += (await readFile(flac)).length;
  count++;
  await rm(wav);
}

// The manifests name each file (`file` or `asset`) with its hash (`sha256`, `assetSha256`).
for (const name of (await readdir(DIR)).filter((f) =>
  f.endsWith("-SOURCES.json"),
)) {
  const path = `${DIR}/${name}`;
  const entries = JSON.parse(await readFile(path, "utf8")) as Record<
    string,
    unknown
  >[];
  let changed = false;
  for (const entry of entries)
    for (const [key, hash] of [
      ["file", "sha256"],
      ["asset", "assetSha256"],
    ] as const) {
      const value = entry[key];
      if (typeof value !== "string" || !value.endsWith(".wav")) continue;
      const renamed = value.replace(/\.wav$/, ".flac");
      if (!existsSync(`${DIR}/${renamed}`)) continue;
      entry[key] = renamed;
      if (hash in entry)
        entry[hash] = createHash("sha256")
          .update(await readFile(`${DIR}/${renamed}`))
          .digest("hex");
      changed = true;
    }
  if (changed) await writeFile(path, JSON.stringify(entries, null, 2) + "\n");
}

if (count)
  console.log(
    `${count} files: ${(before / 1e6).toFixed(1)} MB of WAV → ${(after / 1e6).toFixed(1)} MB of FLAC`,
  );
else console.log("No WAV files to encode.");
