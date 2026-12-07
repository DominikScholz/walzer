// Arithmetic and other value operators between patterns, with the reference's structure
// variants (`p.add(x)` takes its structure from p; `p.add.out(x)` from x; `p.add.mix(x)`
// from both, and so on), plus unary value functions.
//
// Value rules: note names become MIDI numbers in
// arithmetic ("a" → 57, "c4" → 60); control maps combine key by key; a bare value
// combined with a map is wrapped as `{ value }`; a map combined with a bare value is left
// unchanged (the reference warns "Can't do arithmetic on control pattern").

import { Fraction } from "./fraction.ts";
import {
  Pattern,
  fast,
  range as rangeCore,
  range2 as range2Core,
  rangex as rangexCore,
  reify,
  type PatternLike,
} from "./pattern.ts";
import { addMethods, curry, define, isObject } from "./define.ts";
import { resetJoin } from "./joins.ts";

// ---------------------------------------------------------------------------------------
// Values

const NOTE = /^([a-gA-G])([#b]*)(-?\d+)?$/;
const PITCH_CLASS: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

/** MIDI number of a note name such as `c4`, `eb3`, `f#2` or `a` (octave 3), or undefined. */
export function noteToMidi(name: string): number | undefined {
  const match = NOTE.exec(name);
  if (!match) return undefined;
  const [, letter, accidentals, octave] = match;
  let pc = PITCH_CLASS[letter!.toLowerCase()]!;
  for (const a of accidentals!) pc += a === "#" ? 1 : -1;
  const oct = octave === undefined ? 3 : Number(octave);
  return (oct + 1) * 12 + pc;
}

/** A value as a number for arithmetic: numbers, numeric strings, note names, booleans. */
function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Fraction) return value.valueOf();
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed !== "" && !Number.isNaN(Number(trimmed)))
      return Number(trimmed);
    const midi = noteToMidi(trimmed);
    if (midi !== undefined) return midi;
  }
  return Number.NaN;
}

type BinOp = (a: any, b: any) => unknown;

/** Wraps a numeric operator: both sides are converted to numbers first. */
const num =
  (f: (a: number, b: number) => unknown): BinOp =>
  (a, b) =>
    f(numeric(a), numeric(b));

/** Marks results to drop (values that cannot take part in arithmetic). */
const INVALID = Symbol("invalid");

function isInvalid(value: unknown): boolean {
  return (
    value === INVALID || (typeof value === "number" && Number.isNaN(value))
  );
}

/**
 * Combines two values with `op`. Maps combine per key; keys found on only one side are
 * kept as they are.
 */
function combine(op: BinOp, a: unknown, b: unknown): unknown {
  const aObj = isObject(a);
  const bObj = isObject(b);
  if (aObj && bObj) {
    const out: Record<string, unknown> = { ...a };
    for (const [key, value] of Object.entries(b)) {
      out[key] = key in a ? op(a[key], value) : value;
    }
    return out;
  }
  if (aObj) return a; // The reference: "Can't do arithmetic on control pattern."
  if (bObj) return combine(op, { value: a }, b);
  return op(a, b);
}

const modulo = (a: number, b: number) => ((a % b) + b) % b;

/** The binary operators, by name. */
const OPS: Record<string, BinOp> = {
  add: num((a, b) => a + b),
  sub: num((a, b) => a - b),
  mul: num((a, b) => a * b),
  div: num((a, b) => a / b),
  mod: num(modulo),
  pow: num((a, b) => a ** b),
  band: num((a, b) => a & b),
  bor: num((a, b) => a | b),
  bxor: num((a, b) => a ^ b),
  blshift: num((a, b) => a << b),
  brshift: num((a, b) => a >> b),
  lt: num((a, b) => a < b),
  gt: num((a, b) => a > b),
  lte: num((a, b) => a <= b),
  gte: num((a, b) => a >= b),
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  // Loose (type-converting) equality, as JavaScript's == and !=.
  eqt: (a, b) => a == b, // eslint-disable-line eqeqeq
  net: (a, b) => a != b, // eslint-disable-line eqeqeq
  and: (a, b) => a && b,
  or: (a, b) => a || b,
  set: (_a, b) => b,
  keep: (a) => a,
  func: (a, b) => (typeof b === "function" ? b(a) : INVALID),
};

function opValues(name: string, op: BinOp): BinOp {
  if (name === "set") {
    return (a, b) => {
      if (isObject(a) && isObject(b)) return { ...a, ...b };
      if (isObject(a)) return a;
      if (isObject(b)) return { value: a, ...b };
      return b;
    };
  }
  if (name === "keep") {
    return (a, b) => {
      if (isObject(a) && isObject(b)) {
        const out: Record<string, unknown> = { ...a };
        for (const [key, value] of Object.entries(b))
          if (!(key in a)) out[key] = value;
        return out;
      }
      if (isObject(b)) return { ...b, value: a };
      return a;
    };
  }
  return (a, b) => combine(op, a, b);
}

// ---------------------------------------------------------------------------------------
// Structure variants

type Combiner = (a: unknown, b: unknown) => unknown;

function dropInvalid<T>(pat: Pattern<T>): Pattern<T> {
  return pat.filterValues((v) => !isInvalid(v));
}

/** Structure from the left; each left hap is split where the right changes. */
function opIn(left: Pattern, right: Pattern, f: Combiner): Pattern {
  return left.fmap((a) => (b: unknown) => f(a, b)).appLeft(right);
}

/** Structure from the right. */
function opOut(left: Pattern, right: Pattern, f: Combiner): Pattern {
  return left.fmap((a) => (b: unknown) => f(a, b)).appRight(right);
}

/** Structure from both sides: one hap per overlap of wholes. */
function opMix(left: Pattern, right: Pattern, f: Combiner): Pattern {
  return left.fmap((a) => (b: unknown) => f(a, b)).appBoth(right);
}

/** Each left hap contains a whole cycle of the right, squeezed into it. */
function opSqueeze(left: Pattern, right: Pattern, f: Combiner): Pattern {
  return left.fmap((a) => right.fmap((b) => f(a, b))).squeezeJoin();
}

/** Each right hap contains a whole cycle of the left, squeezed into it. */
function opSqueezeOut(left: Pattern, right: Pattern, f: Combiner): Pattern {
  return right.fmap((b) => left.fmap((a) => f(a, b))).squeezeJoin();
}

/**
 * Structure from the right; at each right onset the left starts again, from the start
 * of its current cycle (`restart = false`) or from cycle 0 (`restart = true`).
 */
function opReset(
  left: Pattern,
  right: Pattern,
  f: Combiner,
  restart: boolean,
): Pattern {
  return resetJoin(
    right.fmap((b) => left.fmap((a) => f(a, b))),
    restart,
  );
}

/** The right is stepped at the left's step rate, then combined with structure from the left. */
function opPoly(left: Pattern, right: Pattern, f: Combiner): Pattern {
  const ls = left.steps;
  const rs = right.steps;
  const aligned =
    ls !== undefined && rs !== undefined && !rs.isZero()
      ? fast(ls.div(rs), right)
      : right;
  return opIn(left, aligned, f);
}

const VARIANTS = {
  in: opIn,
  out: opOut,
  mix: opMix,
  squeeze: opSqueeze,
  squeezein: opSqueeze,
  squeezeIn: opSqueeze,
  squeezeout: opSqueezeOut,
  squeezeOut: opSqueezeOut,
  reset: (l: Pattern, r: Pattern, f: Combiner) => opReset(l, r, f, false),
  restart: (l: Pattern, r: Pattern, f: Combiner) => opReset(l, r, f, true),
  poly: opPoly,
} as const;

type VariantName = keyof typeof VARIANTS;

/** `p.add(x)` and its structure variants `p.add.out(x)`, `p.add.mix(x)`, … */
export interface Operator<T = any> {
  (other: PatternLike<any>): Pattern<any>;
  in(other: PatternLike<any>): Pattern<any>;
  out(other: PatternLike<any>): Pattern<any>;
  mix(other: PatternLike<any>): Pattern<any>;
  squeeze(other: PatternLike<any>): Pattern<any>;
  squeezein(other: PatternLike<any>): Pattern<any>;
  squeezeIn(other: PatternLike<any>): Pattern<any>;
  squeezeout(other: PatternLike<any>): Pattern<any>;
  squeezeOut(other: PatternLike<any>): Pattern<any>;
  reset(other: PatternLike<any>): Pattern<any>;
  restart(other: PatternLike<any>): Pattern<any>;
  poly(other: PatternLike<any>): Pattern<any>;
  /** Unused marker so the type parameter is kept. */
  readonly __pattern?: T;
}

function applyOp(
  name: string,
  variant: VariantName,
  left: Pattern,
  right: PatternLike<any>,
): Pattern {
  const op = OPS[name]!;
  const values = opValues(name, op);
  return dropInvalid(VARIANTS[variant](left, reify(right), values));
}

function applyKeepif(
  variant: VariantName,
  left: Pattern,
  right: PatternLike<any>,
): Pattern {
  const MISS = Symbol("miss");
  return VARIANTS[variant](left, reify(right), (a, b) =>
    b ? a : MISS,
  ).filterValues((v) => v !== MISS);
}

function makeOperator(
  pat: Pattern,
  apply: (
    variant: VariantName,
    left: Pattern,
    right: PatternLike<any>,
  ) => Pattern,
): Operator {
  const f = ((other: PatternLike<any>) => apply("in", pat, other)) as Operator;
  for (const variant of Object.keys(VARIANTS) as VariantName[]) {
    (f as unknown as Record<string, unknown>)[variant] = (
      other: PatternLike<any>,
    ) => apply(variant, pat, other);
  }
  return f;
}

const OPERATOR_NAMES = [...Object.keys(OPS), "keepif"] as const;

for (const name of OPERATOR_NAMES) {
  const apply =
    name === "keepif"
      ? applyKeepif
      : (variant: VariantName, left: Pattern, right: PatternLike<any>) =>
          applyOp(name, variant, left, right);
  Object.defineProperty(Pattern.prototype, name, {
    get(this: Pattern) {
      return makeOperator(this, apply);
    },
    configurable: true,
  });
}

declare module "./pattern.ts" {
  interface Pattern<T> {
    add: Operator<T>;
    sub: Operator<T>;
    mul: Operator<T>;
    div: Operator<T>;
    mod: Operator<T>;
    pow: Operator<T>;
    band: Operator<T>;
    bor: Operator<T>;
    bxor: Operator<T>;
    blshift: Operator<T>;
    brshift: Operator<T>;
    lt: Operator<T>;
    gt: Operator<T>;
    lte: Operator<T>;
    gte: Operator<T>;
    eq: Operator<T>;
    ne: Operator<T>;
    eqt: Operator<T>;
    net: Operator<T>;
    and: Operator<T>;
    or: Operator<T>;
    set: Operator<T>;
    keep: Operator<T>;
    keepif: Operator<T>;
    func: Operator<T>;
    round(): Pattern<any>;
    floor(): Pattern<any>;
    ceil(): Pattern<any>;
    toBipolar(): Pattern<any>;
    fromBipolar(): Pattern<any>;
    log(): Pattern<T>;
    logValues(): Pattern<T>;
    in(other: PatternLike<any>): Pattern<any>;
    out(other: PatternLike<any>): Pattern<any>;
    mix(other: PatternLike<any>): Pattern<any>;
    squeezeout(other: PatternLike<any>): Pattern<any>;
    poly(other: PatternLike<any>): Pattern<any>;
    asNumber(): Pattern<number>;
    ratio(): Pattern<number>;
  }
}

function binary(name: string) {
  return curry(1, (pat, other: PatternLike<any>) =>
    name === "keepif"
      ? applyKeepif("in", pat, other)
      : applyOp(name, "in", pat, other),
  );
}

export const add = binary("add");
export const sub = binary("sub");
export const mul = binary("mul");
export const div = binary("div");
export const mod = binary("mod");
export const pow = binary("pow");
export const band = binary("band");
export const bor = binary("bor");
export const bxor = binary("bxor");
export const blshift = binary("blshift");
export const brshift = binary("brshift");
export const lt = binary("lt");
export const gt = binary("gt");
export const lte = binary("lte");
export const gte = binary("gte");
export const eq = binary("eq");
export const ne = binary("ne");
export const eqt = binary("eqt");
export const net = binary("net");
export const and = binary("and");
export const or = binary("or");
export const set = binary("set");
export const keep = binary("keep");
export const keepif = binary("keepif");
export const func = binary("func");

// ---------------------------------------------------------------------------------------
// Unary value functions

/** Applies a numeric function to numbers, and to the numeric fields of control maps. */
function unary(f: (x: number) => number) {
  const apply = (v: unknown): unknown => {
    if (isObject(v)) {
      const out: Record<string, unknown> = {};
      for (const [key, x] of Object.entries(v))
        out[key] = typeof x === "number" ? f(x) : x;
      return out;
    }
    const n = numeric(v);
    return Number.isNaN(n) ? INVALID : f(n);
  };
  return (pat: Pattern) => dropInvalid(pat.fmap(apply));
}

/** Rounds half up, as JavaScript's Math.round does (−1.5 → −1). */
export const round = define(["round"], 0, unary(Math.round));
export const floor = define(["floor"], 0, unary(Math.floor));
export const ceil = define(["ceil"], 0, unary(Math.ceil));
/** 0…1 → −1…1. */
export const toBipolar = define(
  ["toBipolar"],
  0,
  unary((x) => x * 2 - 1),
);
/** −1…1 → 0…1. */
export const fromBipolar = define(
  ["fromBipolar"],
  0,
  unary((x) => (x + 1) / 2),
);

// Curried range functions (the methods live in pattern.ts).
export const range = curry(
  2,
  (pat, min: PatternLike<number>, max: PatternLike<number>) =>
    rangeCore(min, max, pat),
);
export const rangex = curry(
  2,
  (pat, min: PatternLike<number>, max: PatternLike<number>) =>
    rangexCore(min, max, pat),
);
export const range2 = curry(
  2,
  (pat, min: PatternLike<number>, max: PatternLike<number>) =>
    range2Core(min, max, pat),
);

// Debug printing in the reference's REPL; Walzer accepts it and leaves the pattern as it is.
addMethods(["log", "logValues"], (pat) => pat);

// Bare structure variants: `p.in(x)` is `p.set.in(x)` (values from x, structure from p),
// `p.out(x)` is `p.set.out(x)` and so on. `p.poly(x)` keeps p's values (as the reference does).
for (const variant of ["in", "out", "mix", "squeezeout"] as const) {
  addMethods([variant], (pat, other: PatternLike<any>) =>
    applyOp("set", variant, pat, other),
  );
}
addMethods(["poly"], (pat, other: PatternLike<any>) =>
  applyOp("keep", "poly", pat, other),
);

/** Numbers from numeric strings and note names; other values are dropped. */
addMethods(["asNumber"], (pat) => dropInvalid(pat.fmap((v) => numeric(v))));

/** "a:b" values (or [a, b] lists) as the number a / b. */
addMethods(["ratio"], (pat) =>
  dropInvalid(
    pat.fmap((v) => {
      const parts = Array.isArray(v) ? v : String(v).split(":");
      return parts.map(numeric).reduce((a, b) => a / b);
    }),
  ),
);
