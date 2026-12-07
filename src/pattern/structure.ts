// Structure: rhythms from booleans, euclidean variants and ways of combining patterns
// by structure.

import { Fraction } from "./fraction.ts";
import {
  Hap,
  Pattern,
  TimeSpan,
  bjorklund,
  euclid as euclidCore,
  euclidLegato as euclidLegatoCore,
  euclidLegatoRot as euclidLegatoRotCore,
  euclidRot as euclidRotCore,
  fastcat,
  mask as maskCore,
  patternify,
  reify,
  silence,
  slowcat,
  struct as structCore,
  type PatternLike,
} from "./pattern.ts";
import {
  addMethods,
  curry,
  define,
  toFraction,
  toNumber,
  type Arg,
} from "./define.ts";

declare module "./pattern.ts" {
  interface Pattern<T> {
    invert(): Pattern<boolean>;
    inv(): Pattern<boolean>;
    filterWhen(test: (t: number) => boolean): Pattern<T>;
    filter(test: (hap: Hap<T>) => boolean): Pattern<T>;
    euclidrot(
      pulses: Arg<number>,
      steps: Arg<number>,
      rotation: Arg<number>,
    ): Pattern<T>;
    euclidish(
      pulses: Arg<number>,
      steps: Arg<number>,
      groove: Arg<number>,
    ): Pattern<T>;
    eish(
      pulses: Arg<number>,
      steps: Arg<number>,
      groove: Arg<number>,
    ): Pattern<T>;
    beat(positions: Arg<number>, steps: Arg<number>): Pattern<T>;
    maskAll(structure: PatternLike<any>): Pattern<T>;
    structAll(structure: PatternLike<any>): Pattern<T>;
    defragmentHaps(): Pattern<T>;
    hush(): Pattern<T>;
    fastcat(...others: PatternLike<T>[]): Pattern<T>;
    slowcat(...others: PatternLike<T>[]): Pattern<T>;
    sequence(...others: PatternLike<T>[]): Pattern<T>;
  }
}

// ---------------------------------------------------------------------------------------
// Curried forms of the core structure functions

export const struct = curry(1, (pat, bools: PatternLike<unknown>) =>
  structCore(bools, pat),
);
export const mask = curry(1, (pat, bools: PatternLike<unknown>) =>
  maskCore(bools, pat),
);
export const euclid = curry(2, (pat, k: Arg<number>, n: Arg<number>) =>
  euclidCore(k, n, pat),
);
export const euclidRot = curry(
  3,
  (pat, k: Arg<number>, n: Arg<number>, r: Arg<number>) =>
    euclidRotCore(k, n, r, pat),
);
export const euclidrot = euclidRot;
addMethods(["euclidrot"], (pat, k, n, r) => euclidRotCore(k, n, r, pat));
export const euclidLegato = curry(2, (pat, k: Arg<number>, n: Arg<number>) =>
  euclidLegatoCore(k, n, pat),
);
export const euclidLegatoRot = curry(
  3,
  (pat, k: Arg<number>, n: Arg<number>, r: Arg<number>) =>
    euclidLegatoRotCore(k, n, r, pat),
);

// ---------------------------------------------------------------------------------------
// Booleans

/** Logical not of each value (as JavaScript truthiness). */
export const invert = define(["invert", "inv"], 0, (pat) =>
  pat.fmap((v) => !v),
);
export const inv = invert;

/** Keeps haps whose whole starts at a time (in cycles) that passes the test. */
export const filterWhen = define(
  ["filterWhen"],
  1,
  (pat, test: (t: number) => boolean) =>
    pat.filterHaps((hap) => test(hap.wholeOrPart().begin.valueOf())),
);

/** Keeps the haps that pass the test. */
export const filter = define(
  ["filter"],
  1,
  (pat, test: (hap: Hap<unknown>) => boolean) => pat.filterHaps(test),
);

// ---------------------------------------------------------------------------------------
// Euclidean variants

/** A structure of `true` haps at the given cycle positions, each `length` long. */
function hitsAt(positions: Fraction[], length: Fraction): Pattern<boolean> {
  return new Pattern<boolean>((state) => {
    const out: Hap<boolean>[] = [];
    for (const span of state.span.spanCycles()) {
      const sam = span.begin.sam();
      for (const pos of positions) {
        const whole = new TimeSpan(sam.add(pos), sam.add(pos).add(length));
        const part = whole.intersection(span);
        if (part) out.push(new Hap(whole, part, true));
      }
    }
    return out;
  }).splitQueries();
}

/**
 * Morphs between the euclidean rhythm (groove 0) and evenly spaced hits (groove 1); each
 * hit lasts one step.
 */
export const euclidish = define(
  ["euclidish", "eish"],
  3,
  (pat, k: Arg<number>, n: Arg<number>, groove: Arg<number>) =>
    patternify([k, n, groove], (kv, nv, gv) => {
      const pulses = Math.floor(toNumber(kv, "euclidish"));
      const steps = Math.floor(toNumber(nv, "euclidish"));
      if (pulses <= 0 || steps <= 0) return silence;
      const g = toFraction(gv, "euclidish");
      const bools = bjorklund(pulses, steps);
      const hits: Fraction[] = [];
      bools.forEach((b, i) => {
        if (b) hits.push(new Fraction(i, steps));
      });
      const positions = hits.map((e, i) => {
        const straight = new Fraction(i, hits.length);
        return e.add(straight.sub(e).mul(g));
      });
      return structCore(hitsAt(positions, new Fraction(1, steps)), pat);
    }),
);
export const eish = euclidish;

/** Hits at the given step positions out of n steps per cycle. */
export const beat = define(
  ["beat"],
  2,
  (pat, positions: Arg<number>, n: Arg<number>) =>
    patternify([positions, n], (pv, nv) => {
      const steps = toFraction(nv, "beat");
      if (steps.lte(0)) return silence;
      const pos = toFraction(pv, "beat");
      const step = steps.inverse();
      const at = pos.mul(step);
      if (at.lt(0) || at.gte(1)) return silence;
      return structCore(hitsAt([at], step), pat);
    }),
);

// ---------------------------------------------------------------------------------------
// Structure from the presence of events, defragmenting, silencing

/** Like mask, but every event of `structure` counts, whatever its value. */
addMethods(["maskAll"], (pat, structure: PatternLike<unknown>) =>
  maskCore(
    reify(structure).fmap(() => true),
    pat,
  ),
);

/** Like struct, but every event of `structure` counts, whatever its value. */
addMethods(["structAll"], (pat, structure: PatternLike<unknown>) =>
  structCore(
    reify(structure).fmap(() => true),
    pat,
  ),
);

/** Joins fragments of the same event (same whole and value) that touch. */
addMethods(["defragmentHaps"], (pat) =>
  pat.withHaps((haps) => {
    const out: Hap<unknown>[] = [];
    for (const hap of haps) {
      const i = out.findIndex(
        (o) =>
          o.whole !== undefined &&
          hap.whole !== undefined &&
          o.whole.equals(hap.whole) &&
          JSON.stringify(o.value) === JSON.stringify(hap.value) &&
          (o.part.end.equals(hap.part.begin) ||
            hap.part.end.equals(o.part.begin)),
      );
      if (i < 0) {
        out.push(hap);
        continue;
      }
      const o = out[i]!;
      out[i] = new Hap(
        o.whole,
        new TimeSpan(
          o.part.begin.min(hap.part.begin),
          o.part.end.max(hap.part.end),
        ),
        o.value,
        o.context,
      );
    }
    return out;
  }),
);

/** Silence (the reference's `hush` on a pattern). */
addMethods(["hush"], () => silence);

addMethods(["fastcat", "sequence"], (pat, ...others: PatternLike<unknown>[]) =>
  fastcat(pat, ...others),
);
addMethods(["slowcat"], (pat, ...others: PatternLike<unknown>[]) =>
  slowcat(pat, ...others),
);
