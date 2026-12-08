import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// The test runner preloads every pack (tests/packs.ts), so this runs in a fresh process
// that starts without them, as the browser does.
const script = `
import { evaluate } from "./src/core/run.ts";
import { compileProgram } from "./src/score/compile.ts";
import { compileWithPacks } from "./src/score/load-packs.ts";
import { samplePacks } from "./src/score/packs.ts";
const compile = (part) => () =>
  compileProgram(evaluate("export default song({ bars: 1 }, { a: " + part + " });"));
const out = {};
out.bundled = compile('sound("bd sd").variant(1)')().needs ?? [];
const gm = compile('note("c4").sound("gm_epiano1")')();
out.gm = gm.needs;
out.gmAssets = Object.keys(gm.score.assets ?? {});
out.bank = compile('sound("bd").bank("tr909")')().needs;
out.loadedBefore = Object.keys(samplePacks());
const loaded = await compileWithPacks(compile('note("c4").sound("gm_epiano1")'));
out.after = loaded.needs ?? [];
out.afterAssets = Object.keys(loaded.score.assets ?? {});
out.loadedAfter = Object.keys(samplePacks());
console.log(JSON.stringify(out));
`;

test("pack indexes load only when a song needs them, then the song compiles with them", () => {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.trim().split("\n").at(-1)!);
  assert.deepEqual(out.bundled, [], "bundled sounds need no pack");
  assert.deepEqual(out.gm, ["fluid"]);
  assert.deepEqual(out.gmAssets, [], "unloaded gm_* plays as a sine for now");
  assert.ok(out.bank.includes("machines"));
  assert.deepEqual(out.loadedBefore, []);
  assert.deepEqual(out.after, []);
  assert.ok(out.afterAssets.some((id: string) => id.startsWith("gm/")));
  assert.deepEqual(out.loadedAfter, ["fluid"]);
});
