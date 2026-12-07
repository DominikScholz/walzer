// The function library beyond what the recorded goldens cover: curried free functions,
// the random permutations (randrun, shuffle), which are Walzer's own numbers, and a few
// argument forms.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Pattern,
  add,
  every,
  fast,
  hurry,
  jux,
  late,
  mini,
  off,
  permutation,
  pure,
  randrun,
  rev,
  segment,
  set,
  sometimesBy,
  superimpose,
  layer,
} from "../src/pattern/index.ts";

const values = (p: Pattern, begin = 0, end = 1) =>
  p
    .queryArc(begin, end)
    .filter((h) => h.hasOnset())
    .sort((a, b) => a.whole!.begin.compare(b.whole!.begin))
    .map((h) => h.value);

const same = (a: Pattern, b: Pattern, cycles = 4) =>
  assert.deepEqual(
    a.queryArc(0, cycles).map((h) => h.show()),
    b.queryArc(0, cycles).map((h) => h.show()),
  );

test("free functions called without the pattern return a function", () => {
  const f = fast(2);
  assert.equal(typeof f, "function");
  same(f(mini("a b")), mini("a b").fast(2));
  same(
    every(3, fast(2), "a b"),
    mini("a b").every(3, (x) => x.fast(2)),
  );
  same(
    mini("a b").every(3, fast(2)),
    mini("a b").every(3, (x) => x.fast(2)),
  );
  same(mini("a b").every(2, rev), every(2, rev, "a b"));
  same(mini("0 1").off(0.25, add(10)), off(0.25, add(10), "0 1"));
  same(
    mini("0 1").off(0.25, add(10)),
    off(0.25, (x) => x.add(10), "0 1"),
  );
  same(segment(4)(pure(1)), pure(1).segment(4));
  same(late(0.25, "a"), mini("a").late(0.25));
  same(sometimesBy(0.5, add(1))("0*8"), mini("0*8").sometimesBy(0.5, add(1)));
  // Curried functions compose as arguments of other library functions.
  same(
    mini("0 1").superimpose(fast(2), add(10)),
    superimpose(fast(2), add(10), "0 1"),
  );
  same(mini("0 1").layer(rev), layer(rev, "0 1"));
  same(hurry(2)("a b"), mini("a b").hurry(2));
  same(set(5)("0 1"), mini("0 1").set(5));
});

test("operators expose their structure variants as properties", () => {
  const p = mini("2 3");
  assert.equal(typeof p.add, "function");
  assert.deepEqual(values(p.add("10")), [12, 13]);
  assert.deepEqual(values(p.add.out("10 20 30")), [12, 22, 33]);
  assert.deepEqual(values(p.mul.mix("2 3 4")), [4, 6, 9, 12]);
  assert.deepEqual(values(p.set.squeeze("4 5")), [4, 5, 4, 5]);
  // Free operators work on any pattern-like value.
  assert.deepEqual(values(add(1, [1, 2, 3])), [2, 3, 4]);
});

test("control maps combine key by key", () => {
  const map = pure({ s: "bd", n: 1 });
  assert.deepEqual(values(map.add(pure({ n: 2, gain: 0.5 }))), [
    { s: "bd", n: 3, gain: 0.5 },
  ]);
  // A bare number cannot be added to a control map (left unchanged, as in the reference).
  assert.deepEqual(values(map.add(10)), [{ s: "bd", n: 1 }]);
  // jux needs maps; plain values give nothing.
  assert.equal(values(jux(rev, "a b")).length, 0);
  assert.deepEqual(values(jux(rev, map)), [
    { s: "bd", n: 1, pan: 0 },
    { s: "bd", n: 1, pan: 1 },
  ]);
});

test("randrun plays each number once per cycle, varying between cycles", () => {
  const seen = new Set<string>();
  for (let c = 0; c < 50; c++) {
    const run = values(randrun(5), c, c + 1) as number[];
    assert.deepEqual([...run].sort(), [0, 1, 2, 3, 4]);
    seen.add(run.join());
  }
  assert.ok(seen.size > 30, `only ${seen.size} different orders`);
  // Deterministic, and independent of how the time is queried.
  assert.deepEqual(
    values(randrun(5), 3, 4),
    values(randrun(5), 0, 8).slice(15, 20),
  );
  assert.deepEqual(permutation(7, 4), permutation(7, 4));
  // Each position is roughly uniform.
  const firsts = Array(4).fill(0);
  for (let c = 0; c < 400; c++) firsts[permutation(c, 4)[0]!]++;
  for (const n of firsts) assert.ok(Math.abs(n - 100) < 35, `first ${n}`);
});

test("shuffle plays every part once per cycle; scramble may repeat parts", () => {
  for (let c = 0; c < 20; c++) {
    const parts = values(mini("a b c d").shuffle(4), c, c + 1) as string[];
    assert.deepEqual([...parts].sort(), ["a", "b", "c", "d"]);
  }
  const repeats = Array.from({ length: 40 }, (_, c) =>
    values(mini("a b c d").scramble(4), c, c + 1),
  ).filter((parts) => new Set(parts).size < 4).length;
  assert.ok(repeats > 10, "scramble repeats parts");
  // Patterned counts: two halves (two events each) in cycle 0, four quarters in cycle 1.
  const halves = values(mini("a b c d").shuffle("<2 4>"), 0, 1).join(" ");
  assert.ok(halves === "a b c d" || halves === "c d a b", halves);
  assert.equal(values(mini("a b c d").shuffle("<2 4>"), 1, 2).length, 4);
});
