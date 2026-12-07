// Plumbing for the function library: every transform exists as a method on Pattern and as
// a free function that takes the pattern last. Free functions called without the pattern
// return a function waiting for it, so `every(3, fast(2))` works like
// `every(3, x => x.fast(2))`.

import { Fraction, fraction } from "./fraction.ts";
import { Pattern, reify, type PatternLike } from "./pattern.ts";

/** A function from pattern to pattern, as taken by `every`, `off`, `superimpose` … */
export type PatFn<T = any> = (pat: Pattern<T>) => Pattern<any>;

/** An argument that may be a plain value, a mini-notation string or a pattern. */
export type Arg<T> = PatternLike<T>;

/** A free function: given every argument it returns a pattern, given all but the pattern it returns a function. */
export interface Curried<A extends unknown[]> {
  (...args: [...A, PatternLike<any>]): Pattern<any>;
  (...args: A): (pat: PatternLike<any>) => Pattern<any>;
}

/**
 * Builds the free (curried) form of a transform whose implementation takes the pattern
 * first. `arity` is the number of arguments besides the pattern.
 */
export function curry<A extends unknown[]>(
  arity: number,
  impl: (pat: Pattern<any>, ...args: A) => Pattern<any>,
): Curried<A> {
  return ((...args: unknown[]) => {
    if (args.length > arity) {
      return impl(reify(args[arity]), ...(args.slice(0, arity) as A));
    }
    return (pat: PatternLike<unknown>) => impl(reify(pat), ...(args as A));
  }) as Curried<A>;
}

/** Adds methods to Pattern.prototype; each calls `impl` with the pattern first. */
export function addMethods(
  names: string[],
  impl: (pat: Pattern<any>, ...args: any[]) => unknown,
): void {
  for (const name of names) {
    Object.defineProperty(Pattern.prototype, name, {
      value: function (this: Pattern<unknown>, ...args: unknown[]) {
        return impl(this, ...args);
      },
      writable: true,
      configurable: true,
    });
  }
}

/** Installs methods and returns the curried free function. */
export function define<A extends unknown[]>(
  names: string[],
  arity: number,
  impl: (pat: Pattern<any>, ...args: A) => Pattern<any>,
): Curried<A> {
  addMethods(names, impl as (pat: Pattern<any>, ...args: any[]) => unknown);
  return curry(arity, impl);
}

/** Calls a pattern function given in any of the accepted forms. */
export function applyFn<T>(fn: PatFn<T>, pat: Pattern<T>): Pattern<any> {
  if (typeof fn !== "function") {
    throw new TypeError(
      `Expected a function, got ${JSON.stringify(fn as unknown)}.`,
    );
  }
  return reify(fn(pat));
}

// ---- value conversion -----------------------------------------------------------------

export function toFraction(value: unknown, name: string): Fraction {
  if (value instanceof Fraction) return value;
  if (typeof value === "number" || typeof value === "bigint")
    return fraction(value);
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    !Number.isNaN(Number(value))
  ) {
    return fraction(value);
  }
  if (typeof value === "boolean") return fraction(value ? 1 : 0);
  throw new TypeError(
    `${name} expects a number, got ${JSON.stringify(value)}.`,
  );
}

export function toNumber(value: unknown, name: string): number {
  if (typeof value === "number") return value;
  if (value instanceof Fraction) return value.valueOf();
  if (typeof value === "boolean") return value ? 1 : 0;
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    !Number.isNaN(Number(value))
  ) {
    return Number(value);
  }
  throw new TypeError(
    `${name} expects a number, got ${JSON.stringify(value)}.`,
  );
}

/** True for plain objects (control maps such as `{ s: "bd", gain: 0.5 }`). */
export function isObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Fraction) &&
    !(value instanceof Pattern)
  );
}
