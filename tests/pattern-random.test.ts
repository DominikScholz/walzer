// Randomness: `rand` and everything built on it are pure functions of time and stream
// (src/pattern/seeded.ts). Walzer's numbers differ from the reference's; these tests check
// determinism, independence of streams and the statistical shape (the recorded goldens
// check the structure of random expressions; tests/pattern-seeded.test.ts the module).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Fraction,
  Pattern,
  chooseInWith,
  degrade,
  irand,
  mini,
  perlin,
  pure,
  rand,
  rand2,
  randomSignal,
  sine,
  saw,
  randAtTime,
  withFrozenRandom,
} from "../src/pattern/index.ts";
import { smoothNoiseAt } from "../src/pattern/seeded.ts";

const count = (p: Pattern, cycles = 100) => p.queryArc(0, cycles).length;
const valuesOf = (p: Pattern, begin: number, end: number) =>
  p.queryArc(begin, end).map((h) => h.value);

test("rand is a pure function of time", () => {
  const a = valuesOf(rand.segment(16), 0, 4);
  const b = valuesOf(rand.segment(16), 0, 4);
  assert.deepEqual(a, b);
  assert.equal(randAtTime(new Fraction(1, 3)), randAtTime(new Fraction(2, 6)));
  assert.notEqual(
    randAtTime(new Fraction(1, 3)),
    randAtTime(new Fraction(1, 3), 1),
  );
  // Querying a later window alone gives the same numbers as part of a longer query.
  assert.deepEqual(valuesOf(rand.segment(16), 2, 3), a.slice(32, 48));
  assert.ok(a.every((x) => x >= 0 && x < 1));
  assert.ok(new Set(a).size > 60, "values vary");
});

test("rand is roughly uniform and seeds are independent", () => {
  const xs = valuesOf(rand.segment(100), 0, 100) as number[];
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  assert.ok(Math.abs(mean - 0.5) < 0.02, `mean ${mean}`);
  const buckets = Array(10).fill(0);
  for (const x of xs) buckets[Math.floor(x * 10)]++;
  for (const b of buckets) assert.ok(Math.abs(b - 1000) < 150, `bucket ${b}`);
  const ys = valuesOf(randomSignal(1).segment(100), 0, 100) as number[];
  const same = xs.filter((x, i) => x === ys[i]).length;
  assert.ok(same < 5, "seeded noise differs");
  const bi = valuesOf(rand2.segment(50), 0, 10) as number[];
  assert.ok(bi.every((x) => x >= -1 && x < 1) && bi.some((x) => x < 0));
});

test('"?" removes about half of the events, reproducibly', () => {
  const p = mini("a*8?");
  const kept = count(p);
  assert.ok(Math.abs(kept - 400) < 50, `kept ${kept} of 800`);
  assert.deepEqual(
    p.queryArc(0, 10).map((h) => h.whole!.begin.toString()),
    mini("a*8?")
      .queryArc(0, 10)
      .map((h) => h.whole!.begin.toString()),
  );
  const light = count(mini("a*8?0.25"));
  assert.ok(Math.abs(light - 600) < 50, `kept ${light} of 800 at 0.25`);
  // Every "?" draws its own numbers.
  const first = mini("[a?, b?]*8").queryArc(0, 20);
  const as = new Set(
    first.filter((h) => h.value === "a").map((h) => h.whole!.begin.toString()),
  );
  const bs = new Set(
    first.filter((h) => h.value === "b").map((h) => h.whole!.begin.toString()),
  );
  assert.notDeepEqual([...as], [...bs]);
});

test("rand differs from cycle to cycle and freezes for period detection", () => {
  const cycle = (c: number) => valuesOf(rand.segment(16), c, c + 1) as number[];
  const first = cycle(0);
  for (let c = 1; c < 32; c++) assert.notDeepEqual(cycle(c), first);
  // Any query window gives the same value for the same event.
  assert.deepEqual(
    valuesOf(rand.segment(16), 100.25, 100.5),
    cycle(100).slice(4, 8),
  );
  // withFrozenRandom: one value just below 1, at every time and on every stream.
  const frozen = withFrozenRandom(() => [
    ...valuesOf(rand.segment(4), 0, 2),
    ...valuesOf(randomSignal(3).segment(4), 5, 6),
  ]);
  assert.deepEqual(new Set(frozen), new Set([0.999]));
  assert.notDeepEqual(new Set(cycle(0)), new Set([0.999]));
});

test("rand draws are uniform on musical grids", () => {
  for (const n of [3, 4, 12, 16]) {
    const xs = valuesOf(rand.segment(n), 0, 6000 / n) as number[];
    const buckets = Array(10).fill(0);
    for (const x of xs) buckets[Math.floor(x * 10)]++;
    for (const b of buckets)
      assert.ok(Math.abs(b - 600) < 110, `segment(${n}) bucket ${b}`);
  }
});

test("degradeBy keeps r >= x; undegradeBy keeps r < 1 - x", () => {
  const p = mini("a*16");
  const removed = count(p.degradeBy(0.5));
  const kept = count(p.undegradeBy(0.5));
  // At 0.5 the two are complements.
  assert.equal(removed + kept, 1600);
  // undegradeBy(x) keeps about (1 - x) of the events, from the low end of rand.
  const light = count(p.undegradeBy(0.3));
  assert.ok(Math.abs(light - 1120) < 80, `undegradeBy(0.3) kept ${light}`);
  assert.ok(Math.abs(count(p.degradeBy(0.3)) - 1120) < 80);
  assert.ok(Math.abs(count(degrade(p)) - 800) < 80);
  assert.equal(count(p.degradeBy(0)), 1600);
  assert.equal(count(p.degradeBy(1)), 0);
  assert.equal(count(p.undegradeBy(1)), 0);
  assert.equal(count(p.undegradeBy(0)), 1600);
  // Patterned amounts.
  const mixed = p.degradeBy("<0 1>");
  assert.equal(count(mixed, 2), 16);
});

test('"|" picks one option per cycle, each about equally often', () => {
  const p = mini("a | b | c");
  const picks = valuesOf(p, 0, 300);
  assert.equal(picks.length, 300);
  for (const v of ["a", "b", "c"]) {
    const n = picks.filter((x) => x === v).length;
    assert.ok(Math.abs(n - 100) < 30, `${v} picked ${n} times`);
  }
  assert.deepEqual(valuesOf(p, 0, 20), valuesOf(mini("a | b | c"), 0, 20));
  // A chosen sequence plays whole.
  for (let c = 0; c < 20; c++) {
    const cycle = mini("[a b | c d e]")
      .queryArc(c, c + 1)
      .map((h) => h.value);
    assert.ok(
      JSON.stringify(cycle) === '["a","b"]' ||
        JSON.stringify(cycle) === '["c","d","e"]',
    );
  }
});

test("chooseInWith maps 0..1 onto the choices", () => {
  const p = chooseInWith(mini("0 0.5 0.99 1"), ["x", "y"]);
  assert.deepEqual(valuesOf(p, 0, 1), ["x", "y", "y", "y"]);
});

test("irand gives whole numbers below n; perlin moves smoothly", () => {
  const ints = valuesOf(irand(8).segment(64), 0, 10) as number[];
  assert.ok(ints.every((x) => Number.isInteger(x) && x >= 0 && x < 8));
  assert.equal(new Set(ints).size, 8);
  const patterned = valuesOf(irand("<2 100>").segment(32), 0, 2) as number[];
  assert.ok(patterned.slice(0, 32).every((x) => x < 2));
  assert.ok(patterned.slice(32).some((x) => x >= 2));
  const smooth = valuesOf(perlin.segment(100), 0, 4) as number[];
  assert.ok(smooth.every((x) => x >= 0 && x <= 1));
  for (let i = 1; i < smooth.length; i++) {
    assert.ok(Math.abs(smooth[i]! - smooth[i - 1]!) < 0.05, "no jumps");
  }
  // At whole cycles perlin sits on the smooth noise's random level.
  assert.equal(perlin.queryArc(3, 3.5)[0]!.value, smoothNoiseAt(3));
  assert.notEqual(smoothNoiseAt(3), smoothNoiseAt(4));
});

test("signals sample at the start of the query and support range", () => {
  assert.equal(saw.queryArc(0.25, 0.5)[0]!.value, 0.25);
  assert.equal(saw.queryArc(0.25, 0.5)[0]!.whole, undefined);
  assert.deepEqual(
    valuesOf(saw.range(10, 20).segment(4), 0, 1),
    [10, 12.5, 15, 17.5],
  );
  assert.deepEqual(
    valuesOf(sine.range(0, 2).segment(4), 0, 1).map((x) =>
      Math.round(x as number),
    ),
    [1, 2, 1, 0],
  );
  const xs = valuesOf(saw.rangex(20, 2000).segment(2), 0, 1) as number[];
  assert.ok(Math.abs(xs[0]! - 20) < 1e-9 && Math.abs(xs[1]! - 200) < 1e-9);
  assert.deepEqual(valuesOf(saw.range(0, "<1 10>").segment(2), 1, 2), [0, 5]);
  assert.deepEqual(valuesOf(pure(0).range2(0, 10), 0, 1), [5]);
});
