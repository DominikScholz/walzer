import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Fraction,
  fraction,
  fromDecimal,
  gcdFraction,
  lcmFraction,
} from "../src/pattern/fraction.ts";

const f = (n: number, d = 1) => new Fraction(n, d);

test("fractions are normalized with the sign in the numerator", () => {
  assert.deepEqual([f(2, 4).n, f(2, 4).d], [1, 2]);
  assert.deepEqual([f(3, -6).n, f(3, -6).d], [-1, 2]);
  assert.deepEqual([f(-3, -6).n, f(-3, -6).d], [1, 2]);
  assert.deepEqual([f(0, -5).n, f(0, -5).d], [0, 1]);
  assert.ok(Object.is(f(0, -5).n, 0), "no negative zero");
  assert.throws(() => f(1, 0), RangeError);
  assert.throws(() => f(0.5, 1), TypeError);
});

test("arithmetic is exact", () => {
  assert.equal(f(1, 3).add(f(1, 6)).toString(), "1/2");
  assert.equal(f(1, 3).sub(f(1, 2)).toString(), "-1/6");
  assert.equal(f(2, 3).mul(f(9, 4)).toString(), "3/2");
  assert.equal(f(2, 3).div(f(4, 9)).toString(), "3/2");
  assert.equal(f(-7, 2).mod(2).toString(), "1/2");
  assert.equal(f(7, 2).mod(f(3, 2)).toString(), "1/2");
  assert.equal(f(-1, 4).neg().toString(), "1/4");
  assert.equal(f(-1, 4).abs().toString(), "1/4");
  assert.equal(f(3, 4).inverse().toString(), "4/3");
  assert.throws(() => f(1).div(0), RangeError);
  // Ten thirds add up to exactly ten thirds.
  let sum = fraction(0);
  for (let i = 0; i < 30; i++) sum = sum.add(f(1, 3));
  assert.ok(sum.equals(10));
});

test("comparisons, min and max", () => {
  assert.ok(f(1, 3).lt(f(1, 2)));
  assert.ok(f(1, 2).lte(f(2, 4)));
  assert.ok(f(2, 3).gt(f(3, 5)));
  assert.ok(f(-1, 2).gte(-1));
  assert.equal(f(1, 3).compare(f(1, 3)), 0);
  assert.equal(f(1, 3).min(f(1, 4)).toString(), "1/4");
  assert.equal(f(1, 3).max(f(1, 4)).toString(), "1/3");
  // Large values whose cross products exceed 2^53 still compare correctly.
  const big = f(2 ** 52 - 1, 2 ** 40 + 1);
  assert.equal(big.compare(f(2 ** 52 - 3, 2 ** 40 + 1)), 1);
});

test("floor, ceil and cycle helpers", () => {
  assert.equal(f(7, 4).floor().toString(), "1");
  assert.equal(f(-1, 4).floor().toString(), "-1");
  assert.equal(f(7, 4).ceil().toString(), "2");
  assert.equal(f(2).ceil().toString(), "2");
  assert.equal(f(7, 4).sam().toString(), "1");
  assert.equal(f(7, 4).nextSam().toString(), "2");
  assert.equal(f(2).nextSam().toString(), "3");
  assert.equal(f(7, 4).cyclePos().toString(), "3/4");
  assert.equal(f(-1, 4).cyclePos().toString(), "3/4");
});

test("decimals become the closest simple fraction", () => {
  assert.equal(fraction(0.25).toString(), "1/4");
  assert.equal(fraction(-0.5).toString(), "-1/2");
  assert.equal(fraction(1.5).toString(), "3/2");
  assert.equal(fraction(0.3333333333).toString(), "1/3");
  assert.equal(fraction(0.1).toString(), "1/10");
  assert.equal(fraction(2 / 3).toString(), "2/3");
  assert.equal(fromDecimal(3.14159, 1e-3).toString(), "22/7");
  assert.equal(fraction("3/4").toString(), "3/4");
  assert.equal(fraction("0.125").toString(), "1/8");
  assert.equal(fraction(5n).toString(), "5");
  assert.throws(() => fraction(Number.NaN), RangeError);
  assert.throws(() => fraction("abc"), TypeError);
});

test("conversion to numbers and strings", () => {
  assert.equal(f(3, 4).valueOf(), 0.75);
  assert.equal(f(3, 4).toNumber(), 0.75);
  assert.equal(`${f(-3, 4)}`, "-3/4");
  assert.equal(JSON.stringify({ t: f(1, 8) }), '{"t":"1/8"}');
  assert.ok(f(1, 2).add(1).valueOf() === 1.5);
});

test("results beyond 2^53 throw instead of losing precision", () => {
  const huge = f(2 ** 52, 1);
  assert.throws(() => huge.mul(4), /Fraction overflow/);
  assert.throws(() => f(1, 2 ** 30).mul(f(1, 2 ** 30)), /Fraction overflow/);
  assert.throws(() => f(1, 2 ** 53), RangeError);
});

test("gcd and lcm of fractions", () => {
  assert.equal(gcdFraction(f(1, 2), f(1, 3)).toString(), "1/6");
  assert.equal(gcdFraction(f(3, 4), f(1, 2)).toString(), "1/4");
  assert.equal(lcmFraction(f(3), f(2)).toString(), "6");
  assert.equal(lcmFraction(f(3, 2), f(1)).toString(), "3");
  assert.equal(lcmFraction(f(5, 2), f(3, 2)).toString(), "15/2");
});
