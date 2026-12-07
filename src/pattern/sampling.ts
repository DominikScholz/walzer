// Sampling functions: cutting samples into parts and fitting them to the cycle.
//
// They work on value maps (events with `s`) and turn into the playback controls `begin`,
// `end`, `speed` and `unit` (see docs/API.md).

import { fraction } from "./fraction.ts";
import {
  Hap,
  Pattern,
  TimeSpan,
  fast,
  fastcat,
  patternify,
  reify,
  silence,
  slow,
  zoomSpan,
  type PatternLike,
} from "./pattern.ts";
import { isControlMap, type ControlMap } from "./controls.ts";

/** Default cycles per second for `loopAt`, until the song sets its tempo. */
let patternCps = 0.5;

/** Sets the tempo `loopAt` reads (default 0.5 cps). The evaluator calls this when a song sets its tempo. */
export function setPatternCps(cps: number): void {
  if (!(cps > 0)) throw new RangeError(`cps must be positive; got ${cps}.`);
  patternCps = cps;
}

export function getPatternCps(): number {
  return patternCps;
}

function num(value: unknown, name: string): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n))
    throw new TypeError(
      `${name} expects a number, got ${JSON.stringify(value)}.`,
    );
  return n;
}

const asMap = (v: unknown): ControlMap => (isControlMap(v) ? v : { value: v });

// ---------------------------------------------------------------------------------------
// chop, striate

/**
 * Cuts each event into `n` equal events that play consecutive parts of the sample: part
 * i plays `begin…end` = i/n…(i+1)/n of the range already set by an earlier `chop` or
 * `begin`+`end` (both must be set; otherwise the whole sample is cut).
 */
export function chop<T>(
  n: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return patternify([n], (count) => {
    const k = Math.floor(num(count, "chop"));
    if (k < 1) return silence;
    return new Pattern<ControlMap>((state) => {
      const out: Hap<ControlMap>[] = [];
      for (const hap of p.query(state)) {
        if (!hap.whole || !isControlMap(hap.value)) continue;
        const v = hap.value;
        const subdivide =
          typeof v.begin === "number" && typeof v.end === "number";
        const b0 = subdivide ? (v.begin as number) : 0;
        const e0 = subdivide ? (v.end as number) : 1;
        const d = hap.whole.duration.div(k);
        for (let i = 0; i < k; i++) {
          const begin = hap.whole.begin.add(d.mul(i));
          const whole = new TimeSpan(begin, begin.add(d));
          const part = whole.intersection(hap.part);
          if (!part) continue;
          out.push(
            new Hap(
              whole,
              part,
              {
                ...v,
                begin: b0 + ((e0 - b0) * i) / k,
                end: b0 + ((e0 - b0) * (i + 1)) / k,
              },
              hap.context,
            ),
          );
        }
      }
      return out;
    }, p.steps?.mul(k));
  });
}

/**
 * Plays the pattern `n` times per cycle; repeat i plays part i of every sample
 * (`begin` = i/n, `end` = (i+1)/n), so the parts of different samples interlace.
 */
export function striate<T>(
  n: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return patternify([n], (count) => {
    const k = Math.floor(num(count, "striate"));
    if (k < 1) return silence;
    return fastcat(
      ...Array.from({ length: k }, (_, i) =>
        p.fmap((v) => ({ ...asMap(v), begin: i / k, end: (i + 1) / k })),
      ),
    );
  });
}

// ---------------------------------------------------------------------------------------
// slice, splice

function sliceDirect<T>(
  n: number,
  indices: PatternLike<number>,
  pat: Pattern<T>,
): Pattern<ControlMap> {
  return reify<number>(indices)
    .fmap((index) => {
      const i = num(index, "slice");
      return pat.fmap((v) => ({
        begin: i / n,
        end: (i + 1) / n,
        _slices: n,
        ...asMap(v),
      }));
    })
    .outerJoin();
}

/**
 * Cuts each sample into `n` parts and plays part `index` (fractions allowed) with the
 * structure of the index pattern. An existing `begin`/`end` wins over the slice's.
 */
export function slice<T>(
  n: PatternLike<number>,
  indices: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return patternify([n], (count) =>
    sliceDirect(num(count, "slice"), indices, p),
  );
}

/**
 * `slice`, plus `speed` so that each part fills its event (`unit: "c"`). An existing
 * `speed` wins.
 */
export function splice<T>(
  n: PatternLike<number>,
  indices: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  return slice(n, indices, pat).withHap((hap) =>
    hap.withValue((v) => ({
      speed: 1 / (v._slices as number) / hap.wholeOrPart().duration.valueOf(),
      unit: "c",
      ...v,
    })),
  );
}

// ---------------------------------------------------------------------------------------
// Fitting samples to time

/**
 * Slows the pattern by `cycles` and sets `speed` (with `unit: "c"`) so a sample lasts that
 * many cycles: `speed = cps / cycles`, with the tempo from `setPatternCps` (0.5 by
 * default, as in the reference).
 */
export function loopAt<T>(
  cycles: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  return loopAtCps(cycles, patternCps, pat);
}

/** `loopAt` with an explicit tempo in cycles per second. */
export function loopAtCps<T>(
  cycles: PatternLike<number>,
  cps: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return patternify([cycles, cps], (c, tempo) => {
    const factor = num(c, "loopAt");
    const speed = num(tempo, "loopAt") / factor;
    return slow(
      factor,
      p.fmap((v) => ({ ...asMap(v), speed, unit: "c" })),
    );
  });
}

/** Sets `speed` (with `unit: "c"`) so each sample fills its event exactly. */
export function fit<T>(pat: PatternLike<T>): Pattern<ControlMap> {
  return reify<T>(pat).withHap((hap) =>
    hap.withValue((v) => ({
      ...asMap(v),
      speed: 1 / hap.wholeOrPart().duration.valueOf(),
      unit: "c",
    })),
  );
}

/** Speeds the pattern up and raises the sample `speed` by the same factor. */
export function hurry<T>(
  rate: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  return patternify([rate], (r) => {
    const factor = num(r, "hurry");
    return fast(
      factor,
      p.fmap((v) => {
        const m = asMap(v);
        return {
          ...m,
          speed: (typeof m.speed === "number" ? m.speed : 1) * factor,
        };
      }),
    );
  });
}

/**
 * Tape scrubbing: plays from `begin = pos` (written `"pos:speed"` to set the speed too),
 * with `clip: 1`, taking its structure from the position pattern.
 */
export function scrub<T>(
  pos: PatternLike<unknown>,
  pat: PatternLike<T>,
): Pattern<ControlMap> {
  const p = reify<T>(pat);
  const positions = reify<unknown>(pos).fmap((value) => {
    const [begin, speed = 1] =
      typeof value === "string" && value.includes(":")
        ? value.split(":").map(Number)
        : Array.isArray(value)
          ? value.map(Number)
          : [Number(value)];
    return { begin, speed, clip: 1 };
  });
  return p
    .fmap((v) => (c: ControlMap) => ({ ...asMap(v), ...c }))
    .appRight(positions);
}

// ---------------------------------------------------------------------------------------
// bite

function biteWith<T>(
  n: number,
  indices: PatternLike<number>,
  pat: Pattern<T>,
): Pattern<T> {
  return reify<number>(indices)
    .withHap((hap) => {
      const i = num(hap.value, "bite");
      const part = zoomSpan(pat, fraction(i).div(n), fraction(i + 1).div(n));
      return hap.withValue(() => part);
    })
    .squeezeJoin();
}

/**
 * Cuts each cycle into `n` parts and plays them in the order of the index pattern, each
 * squeezed into its index event.
 */
export function bite<T>(
  n: PatternLike<number>,
  indices: PatternLike<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([n], (count) => biteWith(num(count, "bite"), indices, p));
}

// ---------------------------------------------------------------------------------------
// Pattern methods

declare module "./pattern.ts" {
  interface Pattern<T> {
    chop(n: PatternLike<number>): Pattern<ControlMap>;
    striate(n: PatternLike<number>): Pattern<ControlMap>;
    slice(
      n: PatternLike<number>,
      indices: PatternLike<number>,
    ): Pattern<ControlMap>;
    splice(
      n: PatternLike<number>,
      indices: PatternLike<number>,
    ): Pattern<ControlMap>;
    loopAt(cycles: PatternLike<number>): Pattern<ControlMap>;
    loopat(cycles: PatternLike<number>): Pattern<ControlMap>;
    loopAtCps(
      cycles: PatternLike<number>,
      cps: PatternLike<number>,
    ): Pattern<ControlMap>;
    loopatcps(
      cycles: PatternLike<number>,
      cps: PatternLike<number>,
    ): Pattern<ControlMap>;
    fit(): Pattern<ControlMap>;
    hurry(rate: PatternLike<number>): Pattern<ControlMap>;
    scrub(pos: PatternLike<unknown>): Pattern<ControlMap>;
    bite(n: PatternLike<number>, indices: PatternLike<number>): Pattern<T>;
  }
}

const proto = Pattern.prototype as unknown as Record<string, unknown>;
proto.chop = function (this: Pattern, n: PatternLike<number>) {
  return chop(n, this);
};
proto.striate = function (this: Pattern, n: PatternLike<number>) {
  return striate(n, this);
};
proto.slice = function (
  this: Pattern,
  n: PatternLike<number>,
  i: PatternLike<number>,
) {
  return slice(n, i, this);
};
proto.splice = function (
  this: Pattern,
  n: PatternLike<number>,
  i: PatternLike<number>,
) {
  return splice(n, i, this);
};
proto.loopAt = proto.loopat = function (this: Pattern, c: PatternLike<number>) {
  return loopAt(c, this);
};
proto.loopAtCps = proto.loopatcps = function (
  this: Pattern,
  c: PatternLike<number>,
  cps: PatternLike<number>,
) {
  return loopAtCps(c, cps, this);
};
proto.fit = function (this: Pattern) {
  return fit(this);
};
proto.hurry = function (this: Pattern, r: PatternLike<number>) {
  return hurry(r, this);
};
proto.scrub = function (this: Pattern, pos: PatternLike<unknown>) {
  return scrub(pos, this);
};
proto.bite = function (
  this: Pattern,
  n: PatternLike<number>,
  i: PatternLike<number>,
) {
  return bite(n, i, this);
};

export const loopat = loopAt;
export const loopatcps = loopAtCps;
