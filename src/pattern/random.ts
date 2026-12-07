// Random choices, permutations and noise. Everything derives from the seeded generator
// (seeded.ts, through signals.ts), a pure function of time, so random patterns replay
// identically.

import { fraction } from "./fraction.ts";
import {
  Pattern,
  chooseInWith,
  chooseWith,
  fastcat,
  patternify,
  reify,
  segment,
  silence,
  zoomSpan,
  type PatternLike,
} from "./pattern.ts";
import { permutationFor, rampNoise, rand, time } from "./signals.ts";
import { addMethods, define, toNumber, type Arg } from "./define.ts";
import { squeezeJoinWholes } from "./joins.ts";

declare module "./pattern.ts" {
  interface Pattern<T> {
    shuffle(n: Arg<number>): Pattern<T>;
    scramble(n: Arg<number>): Pattern<T>;
    /** This pattern's values (0…1) choose among the given values. */
    choose(...values: PatternLike<any>[]): Pattern<any>;
    /** Like choose, with a bipolar (−1…1) selector. */
    choose2(...values: PatternLike<any>[]): Pattern<any>;
  }
}

// ---------------------------------------------------------------------------------------
// Choosing values

/** Continuous: picks one of the values with `rand` (use with a structure). */
export function choose<T>(...values: PatternLike<T>[]): Pattern<T> {
  return chooseWith(rand, values);
}
export const chooseOut = choose;

addMethods(["choose"], (selector, ...values: PatternLike<unknown>[]) =>
  chooseWith(selector, values),
);
addMethods(["choose2"], (selector, ...values: PatternLike<unknown>[]) =>
  chooseWith(
    selector.fmap((x) => (Number(x) + 1) / 2),
    values,
  ),
);

/** Like choose, but the chosen pattern keeps its own structure. */
export function chooseIn<T>(...values: PatternLike<T>[]): Pattern<T> {
  return chooseInWith(rand, values);
}

/** The index chosen by `r` (0 ≤ r < 1) for the given weights. */
function weightedIndex(r: number, weights: number[], total: number): number {
  const target = r * total;
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i]!;
    if (target < sum) return i;
  }
  return weights.length - 1;
}

function weighted<T>(
  selector: Pattern<number>,
  pairs: readonly (readonly [PatternLike<T>, number])[],
  inner: boolean,
): Pattern<T> {
  if (pairs.length === 0) return silence;
  const pats = pairs.map(([p]) => reify<T>(p));
  const weights = pairs.map(([, w]) => toNumber(w, "wchoose"));
  const total = weights.reduce((a, b) => a + b, 0);
  const chosen = selector.fmap((r) => pats[weightedIndex(r, weights, total)]!);
  return inner ? chosen.innerJoin() : chosen.outerJoin();
}

/** Weighted `choose`: `wchoose([value, weight], …)`. */
export function wchoose<T>(
  ...pairs: (readonly [PatternLike<T>, number])[]
): Pattern<T> {
  return weighted(rand, pairs, false);
}

/** One pattern per cycle, chosen with `rand` at the cycle start (played at the real cycle). */
export function chooseCycles<T>(...pats: PatternLike<T>[]): Pattern<T> {
  if (pats.length === 0) return silence;
  return chooseInWith(segment(1, rand), pats);
}
export const randcat = chooseCycles;

/** Weighted per-cycle choice: `wchooseCycles([pattern, weight], …)`. */
export function wchooseCycles<T>(
  ...pairs: (readonly [PatternLike<T>, number])[]
): Pattern<T> {
  return weighted(segment(1, rand), pairs, true);
}
export const wrandcat = wchooseCycles;

// ---------------------------------------------------------------------------------------
// Permutations

/** A random permutation of 0 … n-1 for a cycle (an unbiased shuffle, seeded.ts). */
export function permutation(cycle: number, n: number): number[] {
  return permutationFor(cycle, n);
}

/** A random permutation of `0 … n-1` per cycle. */
export function randrun(n: Arg<number>): Pattern<number> {
  return patternify([n], (v) => {
    const k = Math.floor(toNumber(v, "randrun"));
    if (k <= 0) return silence;
    const result = new Pattern<number>((state) => {
      const order = permutation(state.span.begin.sam().n, k);
      return fastcat(...order).query(state);
    }).splitQueries();
    result.steps = fraction(k);
    return result;
  });
}

/** Plays part `i` (of n) of the pattern for each index event, squeezed into it. */
function partsBy<T>(
  pat: Pattern<T>,
  n: number,
  indices: Pattern<number>,
): Pattern<T> {
  return squeezeJoinWholes(
    indices.fmap((i) =>
      zoomSpan(pat, fraction(i).div(n), fraction(i + 1).div(n)),
    ),
  );
}

/** Each cycle plays the n parts in a random order, each part once. */
export const shuffle = define(["shuffle"], 1, (pat, n: Arg<number>) =>
  patternify([n], (v) => {
    const k = Math.floor(toNumber(v, "shuffle"));
    if (k <= 0) return silence;
    return partsBy(pat, k, randrun(k));
  }),
);

/** Each of the n slots plays a randomly chosen part (repeats allowed). */
export const scramble = define(["scramble"], 1, (pat, n: Arg<number>) =>
  patternify([n], (v) => {
    const k = Math.floor(toNumber(v, "scramble"));
    if (k <= 0) return silence;
    const indices = segment(
      k,
      rand.fmap((x) => Math.floor(x * k)),
    );
    return partsBy(pat, k, indices);
  }),
);

// ---------------------------------------------------------------------------------------
// Noise

/** `rand < 0.5` as booleans. */
export const brand: Pattern<boolean> = rand.fmap((x) => x < 0.5);

/** `rand < prob` as booleans. */
export function brandBy(prob: Arg<number>): Pattern<boolean> {
  return patternify([prob], (p) => {
    const x = toNumber(p, "brandBy");
    return rand.fmap((r) => r < x);
  });
}

/**
 * Ramp noise driven by `input`, sawtooth-shaped: within each unit it rises linearly from
 * one random level to a higher one, then jumps to the next unit's start.
 */
export function berlinWith(input: PatternLike<number>): Pattern<number> {
  return reify<number>(input).fmap((x) => rampNoise(x));
}

export const berlin: Pattern<number> = berlinWith(time);
