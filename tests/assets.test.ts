import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { decodeWav, wavBytes } from "../src/backends/assets.ts";
import { decodeFlac } from "../src/backends/flac.ts";

/** A bundled file's PCM: FLAC, or WAV for files not encoded yet. */
const decodeAudio = (bytes: ArrayBuffer) =>
  new TextDecoder().decode(new Uint8Array(bytes, 0, 4)) === "fLaC"
    ? decodeFlac(bytes)
    : decodeWav(bytes);

test("PCM16 decoding preserves opposite-phase stereo and drops an incomplete last frame", () => {
  const bytes = wavBytes(
    [new Float32Array([0, 0.5, -0.5]), new Float32Array([0, -0.5, 0.5])],
    44100,
    false,
  );
  const sample = decodeWav(bytes);
  assert.equal(sample.sampleRate, 44100);
  assert.ok(sample.data[1]! > 0.49);
  assert.ok(Math.abs(sample.right![1]! + sample.data[1]!) <= 1 / 32768);
  const bad = bytes.slice(0, -2),
    view = new DataView(bad);
  view.setUint32(4, bad.byteLength - 8, true);
  view.setUint32(40, bad.byteLength - 44, true);
  assert.equal(decodeWav(bad).data.length, 2);
});

test("PCM16 export dithers by at most one LSB and is deterministic", () => {
  const frames = new Float32Array(1000).fill(0.25);
  const a = decodeWav(wavBytes([frames], 44100));
  const b = decodeWav(wavBytes([frames], 44100));
  assert.deepEqual([...a.data], [...b.data]);
  assert.ok(a.data.every((v) => Math.abs(v * 32768 - 8192) <= 1));
  assert.ok(new Set(a.data).size > 1, "dither varies the rounded values");
  const silence = decodeWav(wavBytes([new Float32Array(1000)], 44100));
  assert.ok(silence.data.every((v) => Math.abs(v) <= 1 / 32768));
  assert.ok(
    silence.data.some((v) => v !== 0),
    "silence gains dither noise",
  );
});

test("bundled CC0 audio matches its provenance manifest", async () => {
  const entries = JSON.parse(
    await readFile("public/audio/CC0-SOURCES.json", "utf8"),
  );
  assert.equal(entries.length, 12);
  for (const entry of entries) {
    assert.equal(entry.license, "CC0-1.0");
    const data = await readFile(`public/audio/${entry.file}`);
    assert.equal(
      createHash("sha256").update(data).digest("hex"),
      entry.sha256,
      entry.file,
    );
    const decoded = decodeAudio(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    );
    assert.equal(decoded.data.length, entry.frames);
    assert.equal(decoded.right ? 2 : 1, entry.channels);
  }
});

test("the recorded instruments match their provenance manifest and cover the keyboard", async () => {
  const manifest = JSON.parse(
    await readFile("public/audio/VCSL-SOURCES.json", "utf8"),
  );
  const zones = JSON.parse(
    await readFile("scripts/data/vcsl-zones.json", "utf8"),
  );
  const { grand } = zones;
  assert.equal(manifest.length, 88);
  assert.equal(grand.length, 28);
  for (const entry of manifest) {
    assert.equal(entry.license, "CC0-1.0");
    const bytes = await readFile(`public/audio/${entry.asset}`);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      entry.assetSha256,
      entry.asset,
    );
    const data = decodeAudio(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    assert.ok(data.right, "stereo");
    assert.equal(data.data.length, entry.frames);
    assert.equal(
      zones[entry.id][entry.zone].sample,
      entry.asset.replace(/\.(wav|flac)$/, ""),
    );
  }
  // Every MIDI note finds exactly the zone the compiler would pick first.
  for (const [id, list] of Object.entries<
    { low: number; high: number; root: number }[]
  >(zones))
    for (let midi = 0; midi <= 127; midi++) {
      const zone = list.find((z) => midi >= z.low && midi <= z.high + 1);
      assert.ok(zone, `${id} MIDI ${midi}`);
      if (id === "grand" && midi >= 30 && midi <= 95)
        assert.ok(Math.abs(midi - zone.root) < 2.2, `MIDI ${midi}`);
      // Tuned percussion and harp: no note between two recordings is shifted far.
      const tuned = ["vibraphone", "harp", "marimba", "kalimba_tanzania"];
      if (
        tuned.includes(id) &&
        midi >= list[0]!.root &&
        midi <= list.at(-1)!.root
      )
        assert.ok(Math.abs(midi - zone.root) <= 3.6, `${id} MIDI ${midi}`);
    }
});

test("the vocal chops match their provenance manifest and their registered pitches", async () => {
  const bundled = JSON.parse(
    await readFile("src/score/packs/bundled.json", "utf8"),
  );
  const manifest = JSON.parse(
    await readFile("public/audio/VOX-SOURCES.json", "utf8"),
  );
  assert.equal(manifest.length, 4);
  for (const entry of manifest) {
    assert.equal(entry.license, "CC0-1.0");
    const bytes = await readFile(`public/audio/${entry.file}`);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      entry.sha256,
      entry.file,
    );
    const data = decodeAudio(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    assert.equal(data.data.length, entry.frames);
    // The sample registry plays each chop at the pitch it was recorded at.
    assert.equal(bundled.vox[entry.id]?.root, entry.root, entry.id);
  }
});

test("pinned instrument PCM and sustain loops stay consistent with their zone manifest", async () => {
  const manifest = JSON.parse(
    await readFile("public/audio/SOUNDFONT-SOURCES.json", "utf8"),
  );
  const zones = JSON.parse(
    await readFile("scripts/data/soundfont-zones.json", "utf8"),
  );
  assert.equal(manifest.length, 29);
  for (const asset of manifest) {
    const bytes = await readFile(`public/audio/${asset.asset}`);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      asset.assetSha256,
    );
    const data = decodeAudio(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    if (asset.zone === undefined) continue;
    const zone = zones[asset.id][asset.zone];
    assert.equal(zone.sample, asset.asset.replace(/\.(wav|flac)$/, ""));
    assert.equal(data.sampleRate, asset.sampleRate);
    assert.equal(data.data.length, asset.frames);
    assert.ok(zone.root >= 0 && zone.root <= 127);
    assert.ok(
      zone.loopEnd > zone.loopStart &&
        zone.loopEnd <= data.data.length / data.sampleRate,
    );
  }
});
