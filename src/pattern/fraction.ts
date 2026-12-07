// Exact rational numbers for musical time.
//
// Pattern time is measured in cycles, and every position a pattern can produce is a
// ratio of integers (thirds, sixteenths, a fifth of a dotted eighth …). Floats would
// drift, so time is kept as a normalized fraction: the denominator is always positive,
// the sign lives in the numerator, and numerator and denominator share no factor.
//
// Numerators and denominators are plain JavaScript numbers. Every result is checked to
// stay within the safe integer range (2^53 − 1); anything larger throws a RangeError
// instead of silently losing precision.

const MAX = Number.MAX_SAFE_INTEGER;

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function checked(value: number, what: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(
      `Fraction overflow: ${what} ${value} is outside the safe integer range (±${MAX}).`,
    );
  }
  return value;
}

/** Anything that can be turned into a Fraction. */
export type FractionLike = Fraction | number | string | bigint;

export class Fraction {
  /** Numerator; carries the sign. */
  readonly n: number;
  /** Denominator; always positive. */
  readonly d: number;

  /** Builds n/d, normalizing sign and common factors. */
  constructor(n: number, d = 1) {
    if (!Number.isInteger(n) || !Number.isInteger(d)) {
      throw new TypeError(`Fraction parts must be integers, got ${n}/${d}.`);
    }
    if (d === 0) throw new RangeError("Fraction denominator is zero.");
    checked(n, "numerator");
    checked(d, "denominator");
    if (d < 0) {
      n = -n;
      d = -d;
    }
    const g = gcd(n, d) || 1;
    // `+ 0` turns −0 into 0.
    this.n = n / g + 0;
    this.d = d / g;
  }

  // ---- arithmetic -------------------------------------------------------------

  add(other: FractionLike): Fraction {
    const o = fraction(other);
    if (this.d === o.d)
      return new Fraction(checked(this.n + o.n, "sum"), this.d);
    const g = gcd(this.d, o.d);
    const da = this.d / g;
    const db = o.d / g;
    return new Fraction(
      checked(
        checked(this.n * db, "product") + checked(o.n * da, "product"),
        "sum",
      ),
      checked(this.d * db, "denominator"),
    );
  }

  sub(other: FractionLike): Fraction {
    return this.add(fraction(other).neg());
  }

  mul(other: FractionLike): Fraction {
    const o = fraction(other);
    // Cross-cancel first so the products stay small.
    const g1 = gcd(this.n, o.d) || 1;
    const g2 = gcd(o.n, this.d) || 1;
    return new Fraction(
      checked((this.n / g1) * (o.n / g2), "numerator"),
      checked((this.d / g2) * (o.d / g1), "denominator"),
    );
  }

  div(other: FractionLike): Fraction {
    const o = fraction(other);
    if (o.n === 0) throw new RangeError("Division of a fraction by zero.");
    return this.mul(new Fraction(o.d, o.n));
  }

  neg(): Fraction {
    return new Fraction(-this.n, this.d);
  }

  abs(): Fraction {
    return this.n < 0 ? this.neg() : this;
  }

  inverse(): Fraction {
    if (this.n === 0) throw new RangeError("Zero has no inverse.");
    return new Fraction(this.d, this.n);
  }

  /** Remainder that takes the sign of the divisor, like a musical "modulo". */
  mod(other: FractionLike): Fraction {
    const o = fraction(other);
    return this.sub(o.mul(this.div(o).floor()));
  }

  // ---- comparison -------------------------------------------------------------

  /** −1, 0 or 1. */
  compare(other: FractionLike): number {
    const o = fraction(other);
    if (this.d === o.d) return Math.sign(this.n - o.n);
    const g = gcd(this.d, o.d);
    const left = this.n * (o.d / g);
    const right = o.n * (this.d / g);
    if (Number.isSafeInteger(left) && Number.isSafeInteger(right)) {
      return Math.sign(left - right);
    }
    return Math.sign(
      Number(BigInt(this.n) * BigInt(o.d) - BigInt(o.n) * BigInt(this.d)),
    );
  }

  equals(other: FractionLike): boolean {
    const o = fraction(other);
    return this.n === o.n && this.d === o.d;
  }

  lt(other: FractionLike): boolean {
    return this.compare(other) < 0;
  }
  lte(other: FractionLike): boolean {
    return this.compare(other) <= 0;
  }
  gt(other: FractionLike): boolean {
    return this.compare(other) > 0;
  }
  gte(other: FractionLike): boolean {
    return this.compare(other) >= 0;
  }

  min(other: FractionLike): Fraction {
    const o = fraction(other);
    return this.compare(o) <= 0 ? this : o;
  }

  max(other: FractionLike): Fraction {
    const o = fraction(other);
    return this.compare(o) >= 0 ? this : o;
  }

  // ---- rounding and cycles ----------------------------------------------------

  floor(): Fraction {
    return this.d === 1 ? this : new Fraction(Math.floor(this.n / this.d));
  }

  ceil(): Fraction {
    return this.d === 1 ? this : new Fraction(Math.ceil(this.n / this.d));
  }

  /** Start of the cycle this time falls in. */
  sam(): Fraction {
    return this.floor();
  }

  /** Start of the next cycle. */
  nextSam(): Fraction {
    return new Fraction(Math.floor(this.n / this.d) + 1);
  }

  /** Position within the current cycle, in [0, 1). */
  cyclePos(): Fraction {
    return this.sub(this.sam());
  }

  isInteger(): boolean {
    return this.d === 1;
  }

  isZero(): boolean {
    return this.n === 0;
  }

  // ---- conversion -------------------------------------------------------------

  valueOf(): number {
    return this.n / this.d;
  }

  toNumber(): number {
    return this.n / this.d;
  }

  /** "3/4", "-1/3" or "2". */
  toString(): string {
    return this.d === 1 ? String(this.n) : `${this.n}/${this.d}`;
  }

  toFraction(): string {
    return this.toString();
  }

  toJSON(): string {
    return this.toString();
  }
}

/** Tolerance used when turning decimals into fractions. */
export const DECIMAL_TOLERANCE = 1e-9;

/**
 * Best rational approximation of a float, found by walking its continued fraction until
 * the approximation is within `tolerance` (relative for large magnitudes). Exact binary
 * values such as 0.25 come out exact; 0.3333333333 becomes 1/3.
 */
export function fromDecimal(
  x: number,
  tolerance = DECIMAL_TOLERANCE,
): Fraction {
  if (!Number.isFinite(x))
    throw new RangeError(`Cannot turn ${x} into a fraction.`);
  if (Number.isInteger(x)) return new Fraction(checked(x, "integer"));
  const sign = x < 0 ? -1 : 1;
  const target = Math.abs(x);
  const limit = tolerance * Math.max(1, target);
  // Convergents h/k of the continued fraction of `target`.
  let h0 = 0;
  let h1 = 1;
  let k0 = 1;
  let k1 = 0;
  let rest = target;
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(rest);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (!Number.isSafeInteger(h2) || !Number.isSafeInteger(k2)) break;
    h0 = h1;
    h1 = h2;
    k0 = k1;
    k1 = k2;
    if (Math.abs(target - h1 / k1) <= limit) break;
    const frac = rest - a;
    if (frac === 0) break;
    rest = 1 / frac;
  }
  if (k1 === 0) throw new RangeError(`Cannot turn ${x} into a fraction.`);
  return new Fraction(sign * h1, k1);
}

/** Parses "3/4", "-2" or "0.25". */
function fromString(text: string): Fraction {
  const s = text.trim();
  const slash = s.indexOf("/");
  if (slash >= 0) {
    const num = Number(s.slice(0, slash));
    const den = Number(s.slice(slash + 1));
    if (Number.isInteger(num) && Number.isInteger(den))
      return new Fraction(num, den);
    return fraction(num).div(fraction(den));
  }
  const value = Number(s);
  if (s === "" || Number.isNaN(value))
    throw new TypeError(`Not a number: "${text}".`);
  return fromDecimal(value);
}

const smallIntegers: Fraction[] = [];
for (let i = -16; i <= 64; i++) smallIntegers[i + 16] = new Fraction(i);

/** Turns a number, string, bigint or Fraction into a Fraction. */
export function fraction(value: FractionLike): Fraction {
  if (value instanceof Fraction) return value;
  if (typeof value === "number") {
    if (Number.isInteger(value) && value >= -16 && value <= 64) {
      return smallIntegers[value + 16]!;
    }
    return fromDecimal(value);
  }
  if (typeof value === "bigint")
    return new Fraction(checked(Number(value), "integer"));
  if (typeof value === "string") return fromString(value);
  throw new TypeError(`Cannot turn ${String(value)} into a fraction.`);
}

export const F = fraction;

export function isFraction(value: unknown): value is Fraction {
  return value instanceof Fraction;
}

export function minFraction(a: Fraction, b: Fraction): Fraction {
  return a.min(b);
}

export function maxFraction(a: Fraction, b: Fraction): Fraction {
  return a.max(b);
}

/** Greatest common divisor of two fractions: the largest step both are whole multiples of. */
export function gcdFraction(a: Fraction, b: Fraction): Fraction {
  return new Fraction(
    gcd(checked(a.n * b.d, "product"), checked(b.n * a.d, "product")),
    checked(a.d * b.d, "denominator"),
  );
}

/** Least common multiple of two positive fractions. */
export function lcmFraction(a: Fraction, b: Fraction): Fraction {
  if (a.isZero() || b.isZero()) return fraction(0);
  return a.mul(b).abs().div(gcdFraction(a, b));
}

/** Least common multiple of integers, as used to align polymeters. */
export function lcm(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return checked(Math.abs((a / gcd(a, b)) * b), "least common multiple");
}

export { gcd };
