// Golden tests for mini-notation and the core functions. tests/fixtures/golden/*.json hold
// Walzer's own output for a corpus of expressions: mini.json the pattern strings alone, the
// other files the functions and controls that Walzer's songs, editor and docs use, by group.
// Each case is replayed and must give the recorded haps (part, whole and value, numbers to
// 1e-9). Random functions use Walzer's seeded generator, so their recordings are exact too.
//
// A change that alters a recording on purpose re-records that case; check the new haps by
// hand first.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { evaluateCase, hapKeys } from "./golden-helpers.ts";

interface Case {
  code: string;
  from: number;
  to: number;
  haps: string[];
}

/** Groups whose expressions use '…' for plain values, as the controls corpus was written. */
const PLAIN_QUOTES = new Set(["controls", "harmony", "sampling"]);

const dir = new URL("./fixtures/golden/", import.meta.url);
const groups = readdirSync(dir)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => ({
    group: file.replace(/\.json$/, ""),
    cases: JSON.parse(readFileSync(new URL(file, dir), "utf8")) as Case[],
  }));

test("the golden corpus is found", () => {
  const count = (group: string) =>
    groups.find((g) => g.group === group)?.cases.length ?? 0;
  assert.ok(count("mini") >= 150, "mini-notation cases");
  assert.ok(
    groups.reduce((sum, g) => sum + g.cases.length, 0) >= 800,
    "all cases",
  );
});

for (const { group, cases } of groups)
  test(`${group}: ${cases.length} expressions give their recorded haps`, () => {
    const wrong: string[] = [];
    for (const c of cases) {
      const actual = hapKeys(
        evaluateCase(c.code, PLAIN_QUOTES.has(group)).queryArc(c.from, c.to),
      );
      if (JSON.stringify(actual) !== JSON.stringify(c.haps))
        wrong.push(
          `${c.code} [${c.from}, ${c.to}]\n  got      ${actual.join("\n           ")}\n  recorded ${c.haps.join("\n           ")}`,
        );
    }
    assert.deepEqual(wrong, []);
  });
