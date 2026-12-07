// The library fetches bundled samples from Walzer's repository at AUDIO_REVISION. That
// commit must hold every file the index names, with the same bytes (the URL never changes
// what it serves, so caches may keep it). After changing samples: push, then
// `node scripts/pin-audio.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import bundled from "../src/score/packs/bundled.json" with { type: "json" };
import { AUDIO_REVISION, AUDIO_URL } from "../src/backends/audio-url.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, { maxBuffer: 1 << 28 });

test("the pinned commit holds every bundled sample, byte for byte", (t) => {
  assert.match(AUDIO_REVISION, /^[0-9a-f]{40}$/);
  assert.ok(AUDIO_URL.endsWith(`/${AUDIO_REVISION}/public/audio/`));
  try {
    git("cat-file", "-e", `${AUDIO_REVISION}^{commit}`);
  } catch {
    return t.skip("pinned commit not in this clone (shallow checkout)");
  }
  const assets = bundled.assets as Record<
    string,
    { file: string; hash?: string }
  >;
  const stale: string[] = [];
  for (const { file, hash } of Object.values(assets)) {
    let bytes: Buffer;
    try {
      bytes = git("show", `${AUDIO_REVISION}:public/audio/${file}`);
    } catch {
      stale.push(`${file} (missing)`);
      continue;
    }
    const sum = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    if (sum !== hash) stale.push(`${file} (changed)`);
  }
  assert.deepEqual(
    stale,
    [],
    "push the samples, then run node scripts/pin-audio.mjs",
  );
});
