// The tempo loopAt reads. The other sampling functions are covered by the golden fixtures.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getPatternCps,
  loopAt,
  s,
  setPatternCps,
  type Pattern,
} from "../src/pattern/index.ts";

const events = (pat: Pattern, begin = 0, end = 1) =>
  pat
    .queryArc(begin, end)
    .sort((a, b) => a.part.begin.compare(b.part.begin))
    .map((h) => `${h.whole!.begin}-${h.whole!.end}:${JSON.stringify(h.value)}`);

test("loopAt reads the tempo set with setPatternCps", () => {
  assert.equal(getPatternCps(), 0.5);
  assert.deepEqual(events(loopAt(2, s("a")), 0, 2), [
    '0-2:{"s":"a","speed":0.25,"unit":"c"}',
  ]);
  setPatternCps(1);
  try {
    assert.deepEqual(events(s("a").loopAt(2), 0, 2), [
      '0-2:{"s":"a","speed":0.5,"unit":"c"}',
    ]);
  } finally {
    setPatternCps(0.5);
  }
  assert.throws(() => setPatternCps(0), /positive/);
});
