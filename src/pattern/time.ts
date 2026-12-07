// Time transforms and constructors: speed, shifting, looping and rearranging cycles (see docs/API.md).

import { Fraction, fraction, type FractionLike } from "./fraction.ts";
import {
  Hap,
  Pattern,
  TimeSpan,
  compress as compressCore,
  early as earlyCore,
  fast as fastCore,
  fastGap as fastGapCore,
  focus as focusCore,
  late as lateCore,
  patternify,
  ply as plyCore,
  polymeter,
  pure,
  reify,
  rev,
  segment as segmentCore,
  silence,
  slow as slowCore,
  slowcat,
  stack,
  timecat,
  zoom as zoomCore,
  type PatternLike,
} from "./pattern.ts";
import { resetJoin } from "./joins.ts";
import {
  addMethods,
  applyFn,
  curry,
  define,
  isObject,
  toFraction,
  toNumber,
  type Arg,
  type PatFn,
} from "./define.ts";

type Time = Arg<FractionLike>;

declare module "./pattern.ts" {
  interface Pattern<T> {
    hurry(factor: Time): Pattern<any>;
    palindrome(): Pattern<T>;
    iter(n: Arg<number>): Pattern<T>;
    iterBack(n: Arg<number>): Pattern<T>;
    iterback(n: Arg<number>): Pattern<T>;
    swingBy(amount: Time, n: Time): Pattern<T>;
    swing(n: Time): Pattern<T>;
    inside(n: Time, fn: PatFn<T>): Pattern<any>;
    outside(n: Time, fn: PatFn<T>): Pattern<any>;
    linger(fraction: Time): Pattern<T>;
    ribbon(offset: Time, cycles: Time): Pattern<T>;
    rib(offset: Time, cycles: Time): Pattern<T>;
    repeatCycles(n: Arg<number>): Pattern<T>;
    brak(): Pattern<T>;
    press(): Pattern<T>;
    pressBy(amount: Time): Pattern<T>;
    cpm(cpm: Arg<number>): Pattern<T>;
    fastgap(factor: Time): Pattern<T>;
    zoomArc(span: TimeSpan): Pattern<T>;
    zoomarc(span: TimeSpan): Pattern<T>;
    whenCycle(test: (cycle: number) => boolean, fn: PatFn<T>): Pattern<T>;
  }
}

// ---------------------------------------------------------------------------------------
// Helpers

/** Plays `pat` only within `[begin, end)` of every cycle (events are cut to fit). */
export function playWithin<T>(
  pat: Pattern<T>,
  begin: Fraction,
  end: Fraction,
): Pattern<T> {
  if (begin.gte(end)) return silence;
  return new Pattern<T>((state) => {
    const sam = state.span.begin.sam();
    const window = new TimeSpan(sam.add(begin), sam.add(end));
    const span = state.span.intersection(window);
    if (!span) return [];
    if (span.begin.equals(span.end) && !state.span.begin.equals(state.span.end))
      return [];
    const out: Hap<T>[] = [];
    for (const hap of pat.query(state.setSpan(span))) {
      const part = hap.part.intersection(span);
      if (part) out.push(new Hap(hap.whole, part, hap.value, hap.context));
    }
    return out;
  }).splitQueries();
}

/** Applies `fn` on the cycles whose number passes `test`; other cycles play `pat`. */
export function whenCycle<T>(
  pat: Pattern<T>,
  test: (cycle: number) => boolean,
  fn: PatFn<T>,
): Pattern<T> {
  const transformed = applyFn(fn, pat);
  const result = new Pattern<T>((state) => {
    const cycle = state.span.begin.sam().n;
    return (test(cycle) ? transformed : pat).query(state);
  }).splitQueries();
  result.steps = pat.steps;
  return result;
}

function asInt(value: unknown, name: string): number {
  return Math.floor(toNumber(value, name));
}

// ---------------------------------------------------------------------------------------
// Curried forms of the core transforms (pattern last; partial application returns a
// function). The implementations live in pattern.ts.

export const fast = curry(1, (pat, factor: Time) => fastCore(factor, pat));
export const density = fast;
export const slow = curry(1, (pat, factor: Time) => slowCore(factor, pat));
export const sparsity = slow;
export const early = curry(1, (pat, offset: Time) => earlyCore(offset, pat));
export const late = curry(1, (pat, offset: Time) => lateCore(offset, pat));
export const ply = curry(1, (pat, factor: Time) => plyCore(factor, pat));
export const segment = curry(1, (pat, n: Time) => segmentCore(n, pat));
export const seg = segment;
export const fastGap = curry(1, (pat, factor: Time) =>
  fastGapCore(factor, pat),
);
export const fastgap = fastGap;
export const compress = curry(2, (pat, begin: Time, end: Time) =>
  compressCore(begin, end, pat),
);
export const zoom = curry(2, (pat, begin: Time, end: Time) =>
  zoomCore(begin, end, pat),
);
export const focus = curry(2, (pat, begin: Time, end: Time) =>
  focusCore(begin, end, pat),
);
addMethods(["seg"], (pat, n: Time) => segmentCore(n, pat));
addMethods(["fastgap"], (pat, factor: Time) => fastGapCore(factor, pat));

export const zoomArc = define(
  ["zoomArc", "zoomarc"],
  1,
  (pat, span: TimeSpan) => zoomCore(span.begin, span.end, pat),
);
export const zoomarc = zoomArc;

// ---------------------------------------------------------------------------------------
// Speed

function withSpeed(value: unknown, factor: number): unknown {
  if (isObject(value)) {
    const speed = value.speed === undefined ? 1 : Number(value.speed);
    return { ...value, speed: speed * factor };
  }
  return { value, speed: factor };
}

/** Speeds up like `fast` and multiplies the `speed` control by the same factor. */
export const hurry = define(["hurry"], 1, (pat, factor: Time) =>
  patternify([factor], (f) =>
    fastCore(f, pat).fmap((v) => withSpeed(v, toNumber(f, "hurry"))),
  ),
);

/** Plays as if the tempo were `cpm` cycles per minute (`fast(cpm / 60)`). */
export const cpm = define(["cpm"], 1, (pat, value: Arg<number>) =>
  patternify([value], (c) =>
    fastCore(fraction(toNumber(c, "cpm")).div(60), pat),
  ),
);

/** `fn` works on the pattern slowed by n; the result is sped up again ("inside" cycles). */
export function insideImpl<T>(
  pat: Pattern<T>,
  n: Time,
  fn: PatFn<T>,
): Pattern<any> {
  return patternify([n], (v) => {
    const f = toFraction(v, "inside");
    return fastCore(f, applyFn(fn, slowCore(f, pat)));
  });
}

export const inside = define(["inside"], 2, insideImpl);

/** `fn` works on the pattern sped up by n; the result is slowed down again. */
export const outside = define(["outside"], 2, (pat, n: Time, fn: PatFn) =>
  patternify([n], (v) => {
    const f = toFraction(v, "outside");
    if (f.isZero()) return silence;
    return insideImpl(pat, f.inverse(), fn);
  }),
);

// ---------------------------------------------------------------------------------------
// Rearranging cycles

/** Forward on even cycles, reversed on odd ones. */
export const palindrome = define(["palindrome"], 0, (pat) =>
  whenCycle(pat, (c) => Math.abs(c % 2) === 1, rev),
);

function iterImpl<T>(pat: Pattern<T>, n: Arg<number>, back: boolean) {
  return patternify([n], (v) => {
    const k = asInt(v, "iter");
    if (k <= 0) return silence;
    const shifted = Array.from({ length: k }, (_, i) => {
      const offset = fraction(i).div(k);
      return back ? lateCore(offset, pat) : earlyCore(offset, pat);
    });
    return slowcat(...shifted);
  });
}

/** Cycle k starts k/n of a cycle further into the pattern. */
export const iter = define(["iter"], 1, (pat, n: Arg<number>) =>
  iterImpl(pat, n, false),
);

/** Like `iter`, shifting the other way. */
export const iterBack = define(
  ["iterBack", "iterback"],
  1,
  (pat, n: Arg<number>) => iterImpl(pat, n, true),
);
export const iterback = iterBack;

/** Repeats the first `fraction` of each cycle (as in the Haskell library, a negative fraction takes the end). */
export const linger = define(["linger"], 1, (pat, amount: Time) =>
  patternify([amount], (v) => {
    const f = toFraction(v, "linger");
    if (f.isZero()) return silence;
    if (f.gte(1)) return pat;
    if (f.lt(0)) {
      if (f.lte(-1)) return pat;
      return fastCore(f.neg().inverse(), zoomCore(f.add(1), 1, pat));
    }
    return fastCore(f.inverse(), zoomCore(0, f, pat));
  }),
);

/** Plays the first cycle over and over. */
export function loopFirstImpl<T>(pat: Pattern<T>): Pattern<T> {
  return new Pattern<T>((state) => {
    const sam = state.span.begin.sam();
    return pat
      .query(state.setSpan(state.span.withTime((t) => t.sub(sam))))
      .map((hap) => hap.withSpan((span) => span.withTime((t) => t.add(sam))));
  }).splitQueries();
}

/**
 * Loops `cycles` cycles of the pattern, starting at cycle `offset`. Events crossing a
 * loop boundary are cut there (their wholes too), as in the reference.
 */
export const ribbon = define(
  ["ribbon", "rib"],
  2,
  (pat, offset: Time, cycles: Time) =>
    patternify([offset, cycles], (o, c) => {
      const f = toFraction(c, "ribbon");
      if (f.lte(0)) return silence;
      const shifted = earlyCore(toFraction(o, "ribbon"), pat);
      return resetJoin(slowCore(f, pure(shifted)), true);
    }),
);
export const rib = ribbon;

/** Each cycle of the source plays n times before moving on. */
export const repeatCycles = define(["repeatCycles"], 1, (pat, n: Arg<number>) =>
  patternify([n], (v) => {
    const k = asInt(v, "repeatCycles");
    if (k <= 0) return silence;
    return new Pattern<unknown>((state) => {
      const cycle = state.span.begin.sam().n;
      const delta = fraction(cycle - Math.floor(cycle / k));
      return pat
        .query(state.setSpan(state.span.withTime((t) => t.sub(delta))))
        .map((hap) =>
          hap.withSpan((span) => span.withTime((t) => t.add(delta))),
        );
    }).splitQueries();
  }),
);

/** Odd cycles are squashed into half a cycle and shifted a quarter later. */
export const brak = define(["brak"], 0, (pat) =>
  whenCycle(
    pat,
    (c) => Math.abs(c % 2) === 1,
    (x) =>
      lateCore(
        new Fraction(1, 4),
        timecat([1, x], [1, silence as Pattern<any>]),
      ),
  ),
);

/** Each event starts `amount` of its length later and keeps its end. */
export function pressByImpl<T>(pat: Pattern<T>, amount: Time): Pattern<T> {
  return patternify([amount], (r) => {
    const f = toFraction(r, "pressBy");
    return pat.fmap((v) => compressCore(f, 1, pure(v))).squeezeJoin();
  });
}

export const pressBy = define(["pressBy"], 1, pressByImpl);
export const press = define(["press"], 0, (pat) => pressByImpl(pat, 0.5));

/**
 * Splits each cycle into n slices and, in the second half of each slice, plays the
 * pattern `amount` of a half slice later.
 */
export const swingBy = define(["swingBy"], 2, (pat, amount: Time, n: Time) =>
  patternify([amount, n], (a, k) => {
    const shift = toFraction(a, "swingBy").div(2);
    const half = new Fraction(1, 2);
    return insideImpl(pat, k as FractionLike, (inner) =>
      stack(
        playWithin(inner, fraction(0), half),
        playWithin(lateCore(shift, inner), half, fraction(1)),
      ),
    );
  }),
);

export const swing = define(["swing"], 1, (pat, n: Time) =>
  swingBy(new Fraction(1, 3), n, pat),
);

// ---------------------------------------------------------------------------------------
// Methods for cycle predicates (Walzer extension)

addMethods(["whenCycle"], (pat, test: (cycle: number) => boolean, fn: PatFn) =>
  whenCycle(pat, test, fn),
);

// ---------------------------------------------------------------------------------------
// Constructors

/** `0 1 … n-1` in one cycle (patternable n). */
export function run(n: Arg<number>): Pattern<number> {
  return patternify([n], (v) => {
    const k = asInt(v, "run");
    if (k <= 0) return silence;
    return fastCore(k, slowcat(...Array.from({ length: k }, (_, i) => i)));
  });
}

function bitsPattern(n: number, bits: number): Pattern<number> {
  const values = Array.from({ length: bits }, (_, i) =>
    Math.floor(n / 2 ** (bits - 1 - i)) % 2 === 1 ? 1 : 0,
  );
  if (values.length === 0) return silence;
  return fastCore(values.length, slowcat(...values));
}

/** The bits of n, most significant first, without leading zeros. */
export function binary(n: Arg<number>): Pattern<number> {
  return patternify([n], (v) => {
    const k = Math.abs(asInt(v, "binary"));
    const bits = k === 0 ? 1 : Math.floor(Math.log2(k)) + 1;
    return bitsPattern(k, bits);
  });
}

/** The low `bits` bits of n (default 16). */
export function binaryN(
  n: Arg<number>,
  bits: Arg<number> = 16,
): Pattern<number> {
  return patternify([n, bits], (v, b) =>
    bitsPattern(Math.abs(asInt(v, "binaryN")), asInt(b, "binaryN")),
  );
}

/** Plays each section for its number of cycles, then loops the whole arrangement. */
export function arrange(
  ...sections: [FractionLike, PatternLike<any>][]
): Pattern<any> {
  const items = sections
    .map(([cycles, p]) => [fraction(cycles), reify(p)] as const)
    .filter(([cycles]) => cycles.gt(0));
  if (items.length === 0) return silence;
  const total = items.reduce((sum, [c]) => sum.add(c), fraction(0));
  return slowCore(
    total,
    timecat(
      ...items.map(([c, p]) => [c, fastCore(c, p)] as [Fraction, Pattern]),
    ),
  );
}

/**
 * Each pattern plays from cycle `begin` to `end`; the whole repeats after the largest
 * end. Patterns play at the real cycle (they are not restarted at `begin`).
 */
export function seqPLoop(
  ...entries: [FractionLike, FractionLike, PatternLike<any>][]
): Pattern<any> {
  const items = entries.map(
    ([b, e, p]) => [fraction(b), fraction(e), reify(p)] as const,
  );
  if (items.length === 0) return silence;
  const total = items.reduce((max, [, e]) => max.max(e), fraction(0));
  if (total.lte(0)) return silence;
  const played = stack(...items.map(([b, e, p]) => playBetween(p, b, e)));
  return slowCore(total, loopFirstImpl(fastCore(total, played)));
}

/** Keeps only the events that start between the two cycle positions. */
function playBetween<T>(
  pat: Pattern<T>,
  begin: Fraction,
  end: Fraction,
): Pattern<T> {
  return pat.filterHaps((hap) => {
    const onset = hap.wholeOrPart().begin;
    return onset.gte(begin) && onset.lt(end);
  });
}

/** A pattern of lists: each hap holds the values of all patterns at that time (the Haskell library's `sequence`). */
export function sequenceP(pats: readonly PatternLike<any>[]): Pattern<any[]> {
  if (pats.length === 0) return silence;
  let result: Pattern<any[]> = reify(pats[0]).fmap((v) => [v]);
  for (const p of pats.slice(1)) {
    result = result.fmap((vs) => (v: unknown) => [...vs, v]).appBoth(reify(p));
  }
  return result;
}

/** The reference's short name for `polymeter`. */
export const pm = polymeter;

/** The identity function (the reference's and the Haskell library's `id`). */
export const id = <T>(x: T): T => x;

/** Plain `stack`, under the reference's aliases. */
export function polyrhythm<T>(...pats: PatternLike<T>[]): Pattern<T> {
  return stack(...pats);
}
export const pr = polyrhythm;

function stepsOf(pat: Pattern<unknown>): Fraction {
  return pat.steps ?? fraction(1);
}

/** Concatenates patterns into one cycle, each taking as many steps as it has. */
export function stepcat(
  ...items: (PatternLike<any> | [FractionLike, PatternLike<any>])[]
): Pattern<any> {
  const pairs = items.map((item) => {
    if (
      Array.isArray(item) &&
      item.length === 2 &&
      (typeof item[0] === "number" || item[0] instanceof Fraction)
    )
      return [fraction(item[0] as FractionLike), reify(item[1])] as const;
    const p = reify(item);
    return [stepsOf(p), p] as const;
  });
  const result = timecat(
    ...pairs.map(([w, p]) => [w, p] as [Fraction, Pattern]),
  );
  result.steps = pairs.reduce((sum, [w]) => sum.add(w), fraction(0));
  return result;
}
export const s_cat = stepcat;

function stackAligned(
  align: "left" | "right" | "center",
  pats: PatternLike<any>[],
): Pattern<any> {
  const ps = pats.map((p) => reify(p));
  if (ps.length === 0) return silence;
  const max = ps.reduce((m, p) => m.max(stepsOf(p)), fraction(0));
  const result = stack(
    ...ps.map((p) => {
      const steps = stepsOf(p);
      const gap = max.sub(steps);
      if (gap.isZero()) return p;
      if (align === "left") return timecat([steps, p], [gap, silence]);
      if (align === "right") return timecat([gap, silence], [steps, p]);
      const half = gap.div(2);
      return timecat([half, silence], [steps, p], [half, silence]);
    }),
  );
  result.steps = max;
  return result;
}

/** Stacks patterns of different step counts, aligned at the start. */
export function stackLeft(...pats: PatternLike<any>[]): Pattern<any> {
  return stackAligned("left", pats);
}

/** Stacks patterns of different step counts, aligned at the end. */
export function stackRight(...pats: PatternLike<any>[]): Pattern<any> {
  return stackAligned("right", pats);
}

/** Stacks patterns of different step counts, centered. */
export function stackCentre(...pats: PatternLike<any>[]): Pattern<any> {
  return stackAligned("center", pats);
}
