// Continuous patterns (signals): waveforms and deterministic noise.
//
// A signal has no structure of its own; it reports its value at the start of whatever
// span is queried. Use `.segment(n)` to sample it n times per cycle, or combine it with a
// discrete pattern to sample it at that pattern's events.
//
// Unipolar signals range from 0 to 1; the `2`-suffixed variants are bipolar (−1 to 1).
//
// Randomness is a pure function of time: the same time (and seed) always gives the same
// number, so patterns using `rand`, `?` or `|` replay identically. The numbers are
// Walzer's own (seeded.ts) and differ from the reference's.

import type { Fraction } from "./fraction.ts";
import {
  permutationAt,
  rampNoiseAt,
  randAt as seededRandAt,
  randsAt as seededRandsAt,
  smoothNoiseAt,
} from "./seeded.ts";
import {
  Pattern,
  fastcat,
  patternify,
  reify,
  setRandomSource,
  signal,
  type PatternLike,
} from "./pattern.ts";

const TAU = Math.PI * 2;

const bipolar = (pat: Pattern<number>): Pattern<number> =>
  pat.fmap((x) => x * 2 - 1);

/** The current time in cycles, as a number. */
export const time: Pattern<number> = signal((t) => t.valueOf());

/** Rises from 0 to 1 over each cycle. */
export const saw: Pattern<number> = signal((t) => t.cyclePos().valueOf());
export const saw2: Pattern<number> = bipolar(saw);

/** Falls from 1 to 0 over each cycle. */
export const isaw: Pattern<number> = signal((t) => 1 - t.cyclePos().valueOf());
export const isaw2: Pattern<number> = bipolar(isaw);

/** A sine wave from 0 to 1, starting in the middle and rising. */
export const sine: Pattern<number> = signal(
  (t) => (Math.sin(TAU * t.valueOf()) + 1) / 2,
);
export const sine2: Pattern<number> = signal((t) =>
  Math.sin(TAU * t.valueOf()),
);

/** A sine wave a quarter cycle ahead: starts at its peak. */
export const cosine: Pattern<number> = sine.early(0.25);
export const cosine2: Pattern<number> = sine2.early(0.25);

/** Rises during the first half of each cycle and falls during the second. */
export const tri: Pattern<number> = fastcat(saw, isaw);
export const tri2: Pattern<number> = fastcat(saw2, isaw2);

/** 0 for the first half of each cycle, 1 for the second. */
export const square: Pattern<number> = signal((t) =>
  Math.floor(t.cyclePos().valueOf() * 2),
);
export const square2: Pattern<number> = bipolar(square);

// ---- deterministic noise --------------------------------------------------------------
//
// Every random value comes from seeded.ts: a pure function of the time and a stream number
// (the seed), so the same time on the same stream always gives the same number and a random
// pattern repeats with its loop. The numbers are Walzer's own; they differ from the reference's.

/** While true, every random number is the same (see `withFrozenRandom`). */
let frozen = false;
/** The value random functions return while frozen: just below 1, so `?` and
 * `degradeBy` keep every event and choices take the last option. */
const FROZEN_VALUE = 0.999;

/**
 * Runs `f` with every random function returning the same value at all times. The score
 * compiler uses this to find a pattern's structural period: randomness then neither hides
 * the repetition of everything else nor drops the events that show it.
 */
export function withFrozenRandom<T>(f: () => T): T {
  const outer = frozen;
  frozen = true;
  try {
    return f();
  } finally {
    frozen = outer;
  }
}

/** The random number in [0, 1) for a time in cycles, on stream `seed`. */
export function randAt(t: number, seed = 0): number {
  return frozen ? FROZEN_VALUE : seededRandAt(t, seed);
}

/** `n` independent random numbers for one time: the first is `randAt(t, seed)`. */
export function randsAt(t: number, n: number, seed = 0): number[] {
  return frozen
    ? Array.from({ length: Math.max(0, Math.floor(n)) }, () => FROZEN_VALUE)
    : seededRandsAt(t, n, seed);
}

/** Smooth noise in [0, 1) at `x` (frozen like the rest). */
export function smoothNoise(x: number, seed = 0): number {
  return frozen ? FROZEN_VALUE : smoothNoiseAt(x, seed);
}

/** Sawtooth-shaped ramp noise in [0, 1) at `x`. */
export function rampNoise(x: number, seed = 0): number {
  return frozen ? FROZEN_VALUE : rampNoiseAt(x, seed);
}

/** A random order of 0 … n − 1 for a cycle (the identity while frozen). */
export function permutationFor(cycle: number, n: number, seed = 0): number[] {
  return frozen
    ? Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => i)
    : permutationAt(cycle, n, seed);
}

/** A uniform number in [0, 1) that depends only on the time and the stream. */
export function randAtTime(t: Fraction, seed = 0): number {
  return randAt(t.valueOf(), seed);
}

const randomSignals = new Map<number, Pattern<number>>();

/**
 * White noise in [0, 1) on stream `seed`. Every "?" and "|" in a mini-notation string
 * reads a stream of its own; `rand` is stream 0.
 */
export function randomSignal(seed = 0): Pattern<number> {
  let pat = randomSignals.get(seed);
  if (!pat) {
    pat = signal((t) => randAtTime(t, seed));
    randomSignals.set(seed, pat);
  }
  return pat;
}

setRandomSource(randomSignal);

/** Random numbers from 0 to 1 (continuous; sample with segment or a discrete pattern). */
export const rand: Pattern<number> = randomSignal(0);
export const rand2: Pattern<number> = bipolar(rand);

/** Random whole numbers from 0 to n − 1 (patternable n). */
export function irand(n: PatternLike<number>): Pattern<number> {
  return patternify([n], (count) => {
    const k = Number(count);
    return rand.fmap((x) => Math.floor(x * k));
  });
}

/**
 * Smooth noise: random values at whole numbers of `input`, eased in between. With the
 * default input (time) it drifts smoothly from one random value per cycle to the next.
 */
export function perlinWith(input: PatternLike<number>): Pattern<number> {
  return reify<number>(input).fmap((x) => smoothNoise(x));
}

/** Smooth random movement from 0 to 1. */
export const perlin: Pattern<number> = perlinWith(time);
