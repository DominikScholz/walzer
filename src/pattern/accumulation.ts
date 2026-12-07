// Accumulation: layering transformed copies of a pattern on top of it.

import type { FractionLike } from "./fraction.ts";
import {
  Pattern,
  late,
  patternify,
  reify,
  stack,
  type PatternLike,
} from "./pattern.ts";
import {
  addMethods,
  applyFn,
  define,
  isObject,
  toFraction,
  toNumber,
  type Arg,
  type PatFn,
} from "./define.ts";

/** A function that also receives the copy number, as taken by `echoWith`. */
export type IndexedPatFn<T = any> = (
  pat: Pattern<T>,
  index: number,
) => Pattern<any>;

declare module "./pattern.ts" {
  interface Pattern<T> {
    superimpose(...fns: PatFn<T>[]): Pattern<any>;
    layer(...fns: PatFn<T>[]): Pattern<any>;
    off(time: Arg<FractionLike>, fn: PatFn<T>): Pattern<any>;
    echo(
      count: Arg<number>,
      time: Arg<FractionLike>,
      feedback: Arg<number>,
    ): Pattern<any>;
    stut(
      count: Arg<number>,
      feedback: Arg<number>,
      time: Arg<FractionLike>,
    ): Pattern<any>;
    echoWith(
      count: Arg<number>,
      time: Arg<FractionLike>,
      fn: IndexedPatFn<T>,
    ): Pattern<any>;
    echowith(
      count: Arg<number>,
      time: Arg<FractionLike>,
      fn: IndexedPatFn<T>,
    ): Pattern<any>;
    stutWith(
      count: Arg<number>,
      time: Arg<FractionLike>,
      fn: IndexedPatFn<T>,
    ): Pattern<any>;
    stutwith(
      count: Arg<number>,
      time: Arg<FractionLike>,
      fn: IndexedPatFn<T>,
    ): Pattern<any>;
    jux(fn: PatFn<T>): Pattern<any>;
    juxBy(width: Arg<number>, fn: PatFn<T>): Pattern<any>;
    juxby(width: Arg<number>, fn: PatFn<T>): Pattern<any>;
    apply(fn: PatFn<T>): Pattern<any>;
  }
}

/** The original pattern plus one transformed copy per function. */
export function superimpose<T>(...args: [...PatFn<T>[], PatternLike<T>]) {
  const pat = args.pop() as PatternLike<T>;
  return superimposeImpl(reify<T>(pat), args as PatFn<T>[]);
}

function superimposeImpl<T>(pat: Pattern<T>, fns: PatFn<T>[]): Pattern<any> {
  return stack(pat, ...fns.map((fn) => applyFn(fn, pat)));
}

function layerImpl<T>(pat: Pattern<T>, fns: PatFn<T>[]): Pattern<any> {
  return stack(...fns.map((fn) => applyFn(fn, pat)));
}

addMethods(["superimpose"], (pat, ...fns: PatFn[]) =>
  superimposeImpl(pat, fns),
);
addMethods(["layer"], (pat, ...fns: PatFn[]) => layerImpl(pat, fns));

/** Only the transformed copies (no original); the pattern comes last. */
export function layer<T>(...args: [...PatFn<T>[], PatternLike<T>]) {
  const pat = args.pop() as PatternLike<T>;
  return layerImpl(reify<T>(pat), args as PatFn<T>[]);
}

/** The original plus `fn` applied to a copy shifted `time` later. */
export const off = define(
  ["off"],
  2,
  (pat, time: Arg<FractionLike>, fn: PatFn) =>
    stack(pat, applyFn(fn, late(time, pat))),
);

function setGain(value: unknown, gain: number): unknown {
  if (isObject(value)) return { ...value, gain };
  return { value, gain };
}

function echoImpl<T>(
  pat: Pattern<T>,
  count: Arg<number>,
  time: Arg<FractionLike>,
  feedback: Arg<number>,
): Pattern<any> {
  return patternify([count, time, feedback], (c, t, f) => {
    const n = Math.floor(toNumber(c, "echo"));
    const step = toFraction(t, "echo");
    const fb = toNumber(f, "echo");
    // The reference's echo splits events at cycle boundaries.
    return stack(
      ...Array.from({ length: Math.max(0, n) }, (_, i) =>
        late(step.mul(i), pat).fmap((v) => setGain(v, fb ** i)),
      ),
    ).splitQueries();
  });
}

/** `count` copies, copy i delayed by `i·time` with `gain` set to `feedback^i`. */
export const echo = define(["echo"], 3, echoImpl);

/** `echo` with the last two arguments swapped (deprecated in the reference). */
export const stut = define(
  ["stut"],
  3,
  (pat, count: Arg<number>, feedback: Arg<number>, time: Arg<FractionLike>) =>
    echoImpl(pat, count, time, feedback),
);

/** `count` copies; copy i is `fn(pat.late(i·time), i)` (copy 0 included). */
export const echoWith = define(
  ["echoWith", "echowith", "stutWith", "stutwith"],
  3,
  (pat, count: Arg<number>, time: Arg<FractionLike>, fn: IndexedPatFn) =>
    patternify([count, time], (c, t) => {
      const n = Math.floor(toNumber(c, "echoWith"));
      const step = toFraction(t, "echoWith");
      return stack(
        ...Array.from({ length: Math.max(0, n) }, (_, i) =>
          applyIndexed(fn, late(step.mul(i), pat), i),
        ),
      );
    }),
);
export const echowith = echoWith;
export const stutWith = echoWith;
export const stutwith = echoWith;

function applyIndexed<T>(
  fn: IndexedPatFn<T>,
  pat: Pattern<T>,
  i: number,
): Pattern<any> {
  return applyFn((p: Pattern<T>) => fn(p, i), pat);
}

function movePan(value: unknown, by: number): unknown {
  if (!isObject(value)) return undefined;
  const pan = value.pan === undefined ? 0.5 : Number(value.pan);
  return { ...value, pan: pan + by };
}

function juxByImpl<T>(
  pat: Pattern<T>,
  width: Arg<number>,
  fn: PatFn<T>,
): Pattern<any> {
  return patternify([width], (w) => {
    const half = toNumber(w, "juxBy") / 2;
    const objects = pat.filterValues((v) => isObject(v));
    return stack(
      objects.fmap((v) => movePan(v, -half)),
      applyFn(fn, objects)
        .filterValues((v) => isObject(v))
        .fmap((v) => movePan(v, half)),
    );
  });
}

/**
 * The original with `pan` moved left by `width/2`, plus `fn(pat)` moved right by
 * `width/2` (a missing pan counts as 0.5). Values must be control maps.
 */
export const juxBy = define(["juxBy", "juxby"], 2, juxByImpl);
export const juxby = juxBy;

/** `juxBy(1, fn)`: original hard left, transformed copy hard right. */
export const jux = define(["jux"], 1, (pat, fn: PatFn) =>
  juxByImpl(pat, 1, fn),
);

/** `fn(pat)`. */
export const apply = define(["apply"], 1, (pat, fn: PatFn) => applyFn(fn, pat));
