import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate } from "../src/pattern/evaluate.ts";
import { compileProgram, validateScore } from "../src/score/index.ts";
import { isUnverifiedSource } from "../src/score/opt-in.ts";

const AGENT_DOCS = ["skills/walzer/SKILL.md", "public/llms.txt"];

function jsBlocks(file: string): { code: string; line: number }[] {
  const text = readFileSync(file, "utf8");
  const found: { code: string; line: number }[] = [];
  const fence = /^([ \t]*)```js\n([\s\S]*?)^\1```$/gm;
  for (const m of text.matchAll(fence))
    found.push({
      code: m[2]!,
      line: text.slice(0, m.index).split("\n").length,
    });
  return found;
}

test("skills/walzer/SKILL.md has valid Agent Skills frontmatter", () => {
  const text = readFileSync("skills/walzer/SKILL.md", "utf8");
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(match, "SKILL.md starts with YAML frontmatter");
  assert.match(match[1]!, /^name:\s*walzer$/m);
  assert.match(match[1]!, /^description:\s*\S+/m);
});

for (const file of AGENT_DOCS) {
  const songs = jsBlocks(file);
  test(`${file} has compilable song examples using only verified sounds`, () => {
    assert.ok(songs.length > 0, `${file} has at least one js example`);
    for (const { code, line } of songs) {
      const program = evaluate(code);
      const { score, sources, warnings } = compileProgram(program);
      assert.deepEqual(program.warnings, [], `${file}:${line} eval warnings`);
      assert.deepEqual(warnings, [], `${file}:${line} compile warnings`);
      assert.deepEqual(validateScore(score), [], `${file}:${line} valid score`);
      assert.ok(score.events.length > 0, `${file}:${line} plays notes`);
      for (const [id, src] of Object.entries(sources))
        assert.equal(
          isUnverifiedSource(src, id),
          false,
          `${file}:${line} uses unverified sound ${id}`,
        );
    }
  });
}
