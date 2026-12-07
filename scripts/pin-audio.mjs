// Points the library at the bundled samples as committed: writes the newest pushed commit
// that changed public/audio/ into src/backends/audio-url.ts. Run after pushing new or
// changed samples (tests/audio-url.test.ts fails until then):
//
//   git push && node scripts/pin-audio.mjs
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const revision = git(
  "log",
  "-1",
  "--format=%H",
  "origin/main",
  "--",
  "public/audio",
);
const local = git("log", "-1", "--format=%H", "HEAD", "--", "public/audio");
if (revision !== local)
  console.warn(
    `warning: public/audio changed in ${local.slice(0, 8)}, which is not on origin/main yet; pinned the pushed ${revision.slice(0, 8)}`,
  );
const path = "src/backends/audio-url.ts";
const text = await readFile(path, "utf8");
await writeFile(
  path,
  text.replace(
    /AUDIO_REVISION = "[0-9a-f]{40}"/,
    `AUDIO_REVISION = "${revision}"`,
  ),
);
console.log(`Samples pinned to ${revision}`);
