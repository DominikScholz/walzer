// Conditional transforms: apply a function on some cycles, some parts of a cycle or
// some (random) events.

import { Fraction, type FractionLike } from "./fraction.ts";
import {
  Pattern,
  fastcat,
  pure,
  degradeBy as degradeByCore,
  degradeByWith,
  mask,
  patternify,
  reify,
  slowcat,
  stack,
  undegradeBy as undegradeByCore,
  undegradeByWith,
  type PatternLike,
} from "./pattern.ts";
import { rand, randAt } from "./signals.ts";
import { invert } from "./structure.ts";
import { whenCycle } from "./time.ts";
import {
  addMethods,
  applyFn,
  curry,
  define,
  toFraction,
  toNumber,
  type Arg,
  type PatFn,
} from "./define.ts";

declare module "./pattern.ts" {
  interface Pattern<T> {
    firstOf(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    every(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    every(n: Arg<number>, offset: Arg<number>, fn: PatFn<T>): Pattern<T>;
    lastOf(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    when(bools: PatternLike<unknown>, fn: PatFn<T>): Pattern<T>;
    within(
      begin: Arg<FractionLike>,
      end: Arg<FractionLike>,
      fn: PatFn<T>,
    ): Pattern<T>;
    chunk(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    slowChunk(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    slowchunk(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkBack(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkback(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    fastChunk(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    fastchunk(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkInto(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkinto(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkBackInto(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    chunkbackinto(n: Arg<number>, fn: PatFn<T>): Pattern<T>;
    someCyclesBy(prob: Arg<number>, fn: PatFn<T>): Pattern<T>;
    someCycles(fn: PatFn<T>): Pattern<T>;
    sometimesBy(prob: Arg<number>, fn: PatFn<T>): Pattern<T>;
    sometimes(fn: PatFn<T>): Pattern<T>;
    often(fn: PatFn<T>): Pattern<T>;
    rarely(fn: PatFn<T>): Pattern<T>;
    almostNever(fn: PatFn<T>): Pattern<T>;
    almostAlways(fn: PatFn<T>): Pattern<T>;
    always(fn: PatFn<T>): Pattern<T>;
    never(fn: PatFn<T>): Pattern<T>;
    undegrade(): Pattern<T>;
  }
}

function asInt(value: unknown, name: string): number {
  return Math.floor(toNumber(value, name));
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------
// Cycle conditions

function everyImpl<T>(
  pat: Pattern<T>,
  n: Arg<number>,
  offset: Arg<number>,
  fn: PatFn<T>,
): Pattern<T> {
  return patternify([n, offset], (nv, ov) => {
    const k = asInt(nv, "every");
    if (k <= 0) return pat;
    const o = asInt(ov, "every");
    return whenCycle(pat, (c) => mod(c, k) === mod(o, k), fn);
  });
}

/** Applies `fn` on cycles where `cycle mod n == 0` (cycle 0 included). */
export const firstOf = define(
  ["firstOf"],
  2,
  (pat, n: Arg<number>, fn: PatFn) => everyImpl(pat, n, 0, fn),
);
export const every = firstOf;
addMethods(["every"], (pat, n: Arg<number>, a: unknown, b?: unknown) =>
  typeof a === "function"
    ? everyImpl(pat, n, 0, a as PatFn)
    : everyImpl(pat, n, a as Arg<number>, b as PatFn),
);

/** Applies `fn` on cycles where `cycle mod n == n - 1`. */
export const lastOf = define(["lastOf"], 2, (pat, n: Arg<number>, fn: PatFn) =>
  everyImpl(pat, n, -1, fn),
);

// ---------------------------------------------------------------------------------------
// Boolean conditions

/** Where `bools` is truthy plays `fn(pat)`, where it is falsy plays `pat` (both cut). */
export function whenImpl<T>(
  pat: Pattern<T>,
  bools: PatternLike<unknown>,
  fn: PatFn<T>,
): Pattern<T> {
  const b = reify(bools);
  return stack(mask(b, applyFn(fn, pat)), mask(invert(b), pat));
}

export const when = define(["when"], 2, whenImpl);

// ---------------------------------------------------------------------------------------
// Parts of cycles

function inRange(pos: Fraction, begin: Fraction, end: Fraction): boolean {
  return pos.gte(begin) && pos.lte(end);
}

/**
 * The reference's `within`: the events starting between `begin` and `end` (inclusive) of each
 * cycle go through `fn`; the others play unchanged.
 */
export const within = define(
  ["within"],
  3,
  (pat, begin: Arg<FractionLike>, end: Arg<FractionLike>, fn: PatFn) =>
    patternify([begin, end], (bv, ev) => {
      const b = toFraction(bv, "within");
      const e = toFraction(ev, "within");
      const inside = (hap: { wholeOrPart(): { begin: Fraction } }) =>
        inRange(hap.wholeOrPart().begin.cyclePos(), b, e);
      return stack(
        applyFn(fn, pat.filterHaps(inside)),
        pat.filterHaps((hap) => !inside(hap)),
      );
    }),
);

/**
 * The chunk patterns: part i plays `fn(pat)` in the i-th of n equal steps of each cycle
 * and `pat` in the other steps. Both are cut at every step boundary, as the reference does.
 */
function chunkParts<T>(
  pat: Pattern<T>,
  n: number,
  fn: PatFn<T>,
): Pattern<any>[] {
  const transformed = applyFn(fn, pat);
  return Array.from({ length: n }, (_, i) => {
    const bools = fastcat(
      ...Array.from({ length: n }, (_, j) => pure(j === i)),
    );
    return stack(mask(bools, transformed), mask(invert(bools), pat));
  });
}

type ChunkOrder = (cycle: number, n: number) => number;

/** The source advances one cycle per n output cycles (each part in turn). */
function slowChunkImpl<T>(
  pat: Pattern<T>,
  n: Arg<number>,
  fn: PatFn<T>,
  back: boolean,
): Pattern<any> {
  return patternify([n], (v) => {
    const k = asInt(v, "chunk");
    if (k <= 0) return pat;
    const parts = chunkParts(pat, k, fn);
    const order = back ? [parts[0]!, ...parts.slice(1).reverse()] : parts;
    return slowcat(...order);
  });
}

/** Every part sees the real cycle; `order` picks the part for each cycle. */
function fastChunkImpl<T>(
  pat: Pattern<T>,
  n: Arg<number>,
  fn: PatFn<T>,
  order: ChunkOrder,
): Pattern<any> {
  return patternify([n], (v) => {
    const k = asInt(v, "chunk");
    if (k <= 0) return pat;
    const parts = chunkParts(pat, k, fn);
    return new Pattern((state) =>
      parts[order(state.span.begin.sam().n, k)]!.query(state),
    ).splitQueries();
  });
}

/** Cycle c applies `fn` to part `c mod n` of n equal parts. */
export const chunk = define(
  ["chunk", "slowChunk", "slowchunk"],
  2,
  (pat, n: Arg<number>, fn: PatFn) => slowChunkImpl(pat, n, fn, false),
);
export const slowChunk = chunk;
export const slowchunk = chunk;

/** Like chunk, counting the parts backwards: 0, n-1, n-2, … */
export const chunkBack = define(
  ["chunkBack", "chunkback"],
  2,
  (pat, n: Arg<number>, fn: PatFn) => slowChunkImpl(pat, n, fn, true),
);
export const chunkback = chunkBack;

/** Like chunk, but the source keeps playing its real cycles. */
export const fastChunk = define(
  ["fastChunk", "fastchunk"],
  2,
  (pat, n: Arg<number>, fn: PatFn) =>
    fastChunkImpl(pat, n, fn, (c, k) => mod(c, k)),
);
export const fastchunk = fastChunk;

export const chunkInto = define(
  ["chunkInto", "chunkinto"],
  2,
  (pat, n: Arg<number>, fn: PatFn) =>
    fastChunkImpl(pat, n, fn, (c, k) => mod(c, k)),
);
export const chunkinto = chunkInto;

/** Backwards from the last part on cycle 0, with the real cycles. */
export const chunkBackInto = define(
  ["chunkBackInto", "chunkbackinto"],
  2,
  (pat, n: Arg<number>, fn: PatFn) =>
    fastChunkImpl(pat, n, fn, (c, k) => mod(k - 1 - c, k)),
);
export const chunkbackinto = chunkBackInto;

// ---------------------------------------------------------------------------------------
// Random conditions

/**
 * Whole cycles get `fn` when `rand` at the cycle start is below `prob`. As in the reference,
 * events are chosen by the cycle they start in, before `fn` is applied (so with a time
 * transform the chosen events can move into other cycles).
 */
export const someCyclesBy = define(
  ["someCyclesBy"],
  2,
  (pat, prob: Arg<number>, fn: PatFn) =>
    patternify([prob], (p) => {
      const x = toNumber(p, "someCyclesBy");
      const chosen = (hap: { wholeOrPart(): { begin: Fraction } }) =>
        randAt(hap.wholeOrPart().begin.sam().valueOf()) < x;
      return stack(
        pat.filterHaps((hap) => !chosen(hap)),
        applyFn(fn, pat.filterHaps(chosen)),
      );
    }),
);

export const someCycles = define(["someCycles"], 1, (pat, fn: PatFn) =>
  someCyclesBy(0.5, fn, pat),
);

/** Each event gets `fn` when `rand` at its start is below `prob`. */
export function sometimesByImpl<T>(
  pat: Pattern<T>,
  prob: Arg<number>,
  fn: PatFn<T>,
): Pattern<any> {
  return patternify([prob], (p) => {
    const x = toNumber(p, "sometimesBy");
    return stack(
      degradeByWith(rand, x, pat),
      applyFn(fn, undegradeByWith(rand, x, pat)),
    );
  });
}

export const sometimesBy = define(["sometimesBy"], 2, sometimesByImpl);

function sometimesWith(names: string[], prob: number) {
  return define(names, 1, (pat, fn: PatFn) => sometimesByImpl(pat, prob, fn));
}

export const sometimes = sometimesWith(["sometimes"], 0.5);
export const often = sometimesWith(["often"], 0.75);
export const rarely = sometimesWith(["rarely"], 0.25);
export const almostNever = sometimesWith(["almostNever"], 0.1);
export const almostAlways = sometimesWith(["almostAlways"], 0.9);
export const always = define(["always"], 1, (pat, fn: PatFn) =>
  applyFn(fn, pat),
);
export const never = define(["never"], 1, (pat, _fn: PatFn) => pat);

// ---- curried degrade family ------------------------------------------------------------

export const degradeBy = curry(1, (pat, amount: Arg<number>) =>
  degradeByCore(amount, pat),
);
export const undegradeBy = curry(1, (pat, amount: Arg<number>) =>
  undegradeByCore(amount, pat),
);
export const undegrade = define(["undegrade"], 0, (pat) =>
  undegradeByCore(0.5, pat),
);
