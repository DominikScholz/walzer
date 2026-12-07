// Tests of the seeded random module (src/pattern/seeded.ts), written with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  permutationAt,
  randAt,
  randsAt,
  rampNoiseAt,
  smoothNoiseAt,
} from "../src/pattern/seeded.ts";

/** 16-bin chi-square statistic of values in [0, 1). */
function chi16(xs: number[]): number {
  const bins = new Array<number>(16).fill(0);
  for (const x of xs) {
    const b = Math.floor(x * 16);
    bins[b] = (bins[b] ?? 0) + 1;
  }
  const e = xs.length / 16;
  return bins.reduce((acc, o) => acc + ((o - e) * (o - e)) / e, 0);
}

const mean = (xs: number[]): number =>
  xs.reduce((a, b) => a + b, 0) / xs.length;

/** Pearson correlation of two equal-length series. */
function corr(xs: number[], ys: number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxy / Math.sqrt(sxx * syy);
}

// df = 15; p = 0.001 critical value is about 37.7.
const CHI_MAX = 37.7;

function assertUniform(xs: number[], label: string): void {
  for (const x of xs) assert.ok(x >= 0 && x < 1, `${label}: range ${x}`);
  assert.ok(Math.abs(mean(xs) - 0.5) < 0.005, `${label}: mean`);
  const c = chi16(xs);
  assert.ok(c < CHI_MAX, `${label}: chi-square ${c}`);
}

/** Next representable double above (or below, for dir -1) x. */
function nudge(x: number, dir: number): number {
  if (x === 0) return dir * Number.MIN_VALUE;
  const f = new Float64Array([x]);
  const u = new BigInt64Array(f.buffer);
  const bits = u[0] ?? 0n;
  u[0] = bits + (x >= 0 === dir > 0 ? 1n : -1n);
  return f[0] ?? x;
}

test("range, defaults and invalid inputs", () => {
  assert.equal(randAt(1.5), randAt(1.5, 0));
  assert.equal(randAt(NaN), 0);
  assert.equal(randAt(Infinity, 3), 0);
  assert.deepEqual(randsAt(1, 0), []);
  assert.deepEqual(randsAt(1, NaN), []);
  assert.deepEqual(permutationAt(1, -2), []);
  assert.deepEqual(permutationAt(1, Infinity), []);
  assert.equal(smoothNoiseAt(NaN), 0);
  assert.equal(rampNoiseAt(-Infinity), 0);
  assert.equal(randAt(2.5, 7.9), randAt(2.5, 7));
  assert.equal(randAt(2.5, -7.9), randAt(2.5, -7));
  for (const s of [-1, 2 ** 40, -(2 ** 52), Number.MAX_SAFE_INTEGER]) {
    const v = randAt(3.25, s);
    assert.ok(v >= 0 && v < 1);
  }
  assert.notEqual(randAt(1, 2 ** 32), randAt(1, 0));
  assert.notEqual(randAt(1, -1), randAt(1, 2 ** 32 - 1));
});

test("same instant along different arithmetic paths", () => {
  const pairs: [number, number][] = [
    [3 / 8, 0.1 * 3.75],
    [17 / 3, (1 / 3) * 17],
    [1024.25, 1000 + 24 + 0.1 + 0.15],
    [0.3, 0.1 + 0.2],
    [1e6 + 1 / 3, (3e6 + 1) / 3],
    [-7 / 5, -1.4],
    [2, 3 * (2 / 3)],
    [1, 0.1 * 10],
  ];
  for (const [a, b] of pairs) assert.equal(randAt(a), randAt(b), `${a}`);
  for (const t of [0, 1, 5 / 7, 123456.125, -2, 999999 + 1 / 12]) {
    for (const s of [0, 9]) {
      const v = randAt(t, s);
      let up = t;
      let down = t;
      for (let i = 0; i < 8; i++) {
        up = nudge(up, 1);
        down = nudge(down, -1);
        assert.equal(randAt(up, s), v, `up ${t}`);
        assert.equal(randAt(down, s), v, `down ${t}`);
      }
    }
  }
});

test("musically distinct times stay distinct", () => {
  for (const base of [0, 1e6, -5000]) {
    const seen = new Set<number>();
    for (let k = 0; k < 2000; k++) seen.add(randAt(base + k / 2000));
    assert.ok(seen.size >= 1999, `1/2000 grid at ${base}`);
    const thirds = new Set<number>();
    for (let k = 0; k < 2100; k++) thirds.add(randAt(base + k / 2100));
    assert.ok(thirds.size >= 2099, `1/2100 grid at ${base}`);
  }
});

test("uniform on the grids musicians use", () => {
  for (const d of [16, 8, 4, 3, 12]) {
    const xs: number[] = [];
    const cycles = Math.ceil(120000 / d);
    for (let c = 0; c < cycles; c++) {
      for (let k = 0; k < d; k++) xs.push(randAt(c + k / d));
    }
    assertUniform(xs, `k/${d}`);
  }
  const far: number[] = [];
  for (let k = 0; k < 120000; k++) far.push(randAt(1e6 + k / 16, 5));
  assertUniform(far, "large t");
  const neg: number[] = [];
  for (let k = 0; k < 120000; k++) neg.push(randAt(-k / 3, -2));
  assertUniform(neg, "negative t");
});

test("neighbouring times and seeds are uncorrelated", () => {
  const N = 100000;
  const a: number[] = [];
  const b: number[] = [];
  const c: number[] = [];
  const s1: number[] = [];
  const s2: number[] = [];
  for (let k = 0; k < N; k++) {
    const t = k / 16;
    a.push(randAt(t));
    b.push(randAt(t + 1 / 16));
    c.push(randAt(t + 1));
    s1.push(randAt(t, 1));
    s2.push(randAt(t, 2));
  }
  const lim = 0.015;
  assert.ok(Math.abs(corr(a, b)) < lim, "t vs t + 1/16");
  assert.ok(Math.abs(corr(a, c)) < lim, "t vs t + 1");
  assert.ok(Math.abs(corr(a, s1)) < lim, "seed 0 vs 1");
  assert.ok(Math.abs(corr(s1, s2)) < lim, "seed 1 vs 2");
});

test("integer times look random, no short period", () => {
  const xs: number[] = [];
  for (let i = 0; i < 10000; i++) xs.push(randAt(i));
  assert.ok(new Set(xs).size >= 9995, "distinct values");
  assert.ok(Math.abs(mean(xs.slice(0, 5000)) - 0.5) < 0.02, "first half");
  assert.ok(Math.abs(mean(xs.slice(5000)) - 0.5) < 0.02, "second half");
  assert.ok(chi16(xs) < CHI_MAX, "chi-square");
  for (let p = 1; p <= 5000; p++) {
    let same = 0;
    for (let i = 0; i + p < xs.length; i++) if (xs[i] === xs[i + p]) same++;
    assert.ok(same <= 1, `period ${p}`);
  }
  assert.ok(Math.abs(corr(xs.slice(1), xs.slice(0, -1))) < 0.04, "lag 1");
});

test("one cycle's 16 values do not repeat in the next", () => {
  for (let c = 0; c < 200; c++) {
    const here: number[] = [];
    const next: number[] = [];
    for (let k = 0; k < 16; k++) {
      here.push(randAt(c + k / 16));
      next.push(randAt(c + 1 + k / 16));
    }
    const shared = here.filter((x) => next.includes(x)).length;
    assert.equal(shared, 0, `cycle ${c}`);
  }
});

test("randsAt draws", () => {
  for (const t of [0, 0.25, 17 / 3, -3.5, 1e6]) {
    assert.equal(randsAt(t, 1, 4)[0], randAt(t, 4));
    assert.equal(randsAt(t, 3)[0], randAt(t));
    assert.equal(randsAt(t, 2.7).length, 2);
  }
  assert.deepEqual(randsAt(NaN, 2), [0, 0]);
  const cols: number[][] = [[], [], [], []];
  for (let k = 0; k < 100000; k++) {
    const r = randsAt(k / 8, 4, 3);
    r.forEach((v, i) => cols[i]?.push(v));
  }
  for (let i = 0; i < 4; i++) {
    assertUniform(cols[i] ?? [], `draw ${i}`);
    for (let j = i + 1; j < 4; j++) {
      const r = corr(cols[i] ?? [], cols[j] ?? []);
      assert.ok(Math.abs(r) < 0.015, `draws ${i},${j}: ${r}`);
    }
  }
});

test("smoothNoiseAt", () => {
  const xs: number[] = [];
  for (let k = 0; k < 400000; k++) {
    const x = k / 8 - 20000;
    const v = smoothNoiseAt(x, 2);
    assert.ok(v >= 0 && v < 1);
    xs.push(v);
  }
  assert.ok(Math.abs(mean(xs) - 0.5) < 0.01, "mean");
  const eps = 1e-9;
  for (let i = -50; i < 50; i++) {
    const v = smoothNoiseAt(i, 2);
    assert.ok(Math.abs(smoothNoiseAt(i - eps, 2) - v) < 1e-6, "left");
    assert.ok(Math.abs(smoothNoiseAt(i + eps, 2) - v) < 1e-6, "right");
    // Zero slope at integers: the fade has no corners there.
    const dl = (v - smoothNoiseAt(i - 1e-4, 2)) / 1e-4;
    const dr = (smoothNoiseAt(i + 1e-4, 2) - v) / 1e-4;
    assert.ok(Math.abs(dl) < 1e-3 && Math.abs(dr) < 1e-3, "flat");
    // Between two levels the curve stays between them.
    const w = smoothNoiseAt(i + 1, 2);
    const m = smoothNoiseAt(i + 0.37, 2);
    assert.ok(m >= Math.min(v, w) && m <= Math.max(v, w));
  }
  const ints: number[] = [];
  for (let i = 0; i < 100000; i++) ints.push(smoothNoiseAt(i));
  assertUniform(ints, "levels");
  assert.equal(smoothNoiseAt(5.5, 1), smoothNoiseAt(5.5, 1));
  assert.notEqual(smoothNoiseAt(5.5, 1), smoothNoiseAt(5.5, 2));
});

test("rampNoiseAt", () => {
  const xs: number[] = [];
  for (let i = -1000; i < 1000; i++) {
    let prev = -1;
    for (let k = 0; k < 16; k++) {
      const v = rampNoiseAt(i + k / 16, 6);
      assert.ok(v >= 0 && v < 1);
      assert.ok(v > prev, "rises inside the interval");
      prev = v;
      xs.push(v);
    }
    // Linear: midpoint is the average of the ends.
    const a = rampNoiseAt(i, 6);
    const b = rampNoiseAt(i + 0.5, 6);
    const c = rampNoiseAt(i + 1 - 1e-9, 6);
    assert.ok(Math.abs(b - (a + c) / 2) < 1e-6, "linear");
    assert.notEqual(rampNoiseAt(i + 1, 6), a, "new level each interval");
    assert.ok(Math.abs(rampNoiseAt(i + 1, 6) - c) > 0, "jump");
  }
  assert.ok(Math.abs(mean(xs) - 0.5) < 0.02, "mean");
  assert.equal(rampNoiseAt(3.3, 1), rampNoiseAt(3.3, 1));
  assert.notEqual(rampNoiseAt(3.3, 1), rampNoiseAt(3.3, 2));
});

test("permutationAt", () => {
  const valid = (p: number[], n: number): boolean =>
    p.length === n && [...p].sort((a, b) => a - b).every((v, i) => v === i);
  for (const n of [1, 2, 3, 5, 8, 13, 100]) {
    for (let c = -5; c < 20; c++) assert.ok(valid(permutationAt(c, n), n));
  }
  assert.deepEqual(permutationAt(7, 8, 1), permutationAt(7, 8, 1));
  assert.deepEqual(permutationAt(7.9, 8.5, 1.2), permutationAt(7, 8, 1));
  const orders = new Set<string>();
  for (let c = 0; c < 50; c++) orders.add(permutationAt(c, 8).join());
  assert.ok(orders.size >= 49, "cycles differ");
  const bySeed = new Set<string>();
  for (let s = 0; s < 50; s++) bySeed.add(permutationAt(3, 8, s).join());
  assert.ok(bySeed.size >= 49, "seeds differ");
  for (const n of [4, 8]) {
    const cycles = 48000;
    const counts = Array.from({ length: n }, () =>
      new Array<number>(n).fill(0),
    );
    for (let c = 0; c < cycles; c++) {
      permutationAt(c, n, 1).forEach((v, pos) => {
        const row = counts[v];
        if (row) row[pos] = (row[pos] ?? 0) + 1;
      });
    }
    const e = cycles / n;
    let chi = 0;
    for (const row of counts) {
      for (const o of row) chi += ((o - e) * (o - e)) / e;
    }
    // (n-1)^2 degrees of freedom: 9 for n=4, 49 for n=8 (p=0.001 limits).
    const max = n === 4 ? 27.9 : 85.4;
    assert.ok(chi < max, `n=${n} position chi-square ${chi}`);
    if (n === 4) {
      const perms = new Map<string, number>();
      for (let c = 0; c < cycles; c++) {
        const key = permutationAt(c, 4, 9).join();
        perms.set(key, (perms.get(key) ?? 0) + 1);
      }
      assert.equal(perms.size, 24, "all 24 orders occur");
    }
  }
});
