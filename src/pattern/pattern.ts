// The pattern core: time spans, haps, query state and the Pattern type with its
// fundamental combinators.
//
// A pattern is a function from a span of time (measured in cycles) to the events that are
// active during that span. Each event (a "hap") has a `whole`, the span of the complete
// event, and a `part`, the fragment of it that falls inside the query. Continuous patterns
// (signals) have no whole: they only report a value for whatever span is asked for.
//
// Implements Walzer's cycle-based pattern model independently.

import {
  Fraction,
  fraction,
  lcmFraction,
  type FractionLike,
} from "./fraction.ts";

// ---------------------------------------------------------------------------------------
// Time spans

export class TimeSpan {
  constructor(
    readonly begin: Fraction,
    readonly end: Fraction,
  ) {}

  static of(begin: FractionLike, end: FractionLike): TimeSpan {
    return new TimeSpan(fraction(begin), fraction(end));
  }

  get duration(): Fraction {
    return this.end.sub(this.begin);
  }

  /** Splits the span at cycle boundaries. A zero-width span is returned as it is. */
  spanCycles(): TimeSpan[] {
    const { begin, end } = this;
    if (begin.equals(end)) return [this];
    if (begin.gt(end)) return [];
    const out: TimeSpan[] = [];
    let start = begin;
    while (start.lt(end)) {
      const next = start.nextSam();
      if (next.gte(end)) {
        out.push(start === begin ? this : new TimeSpan(start, end));
        break;
      }
      out.push(new TimeSpan(start, next));
      start = next;
    }
    return out;
  }

  /** The same span shifted so that it begins within cycle zero. */
  cycleArc(): TimeSpan {
    const sam = this.begin.sam();
    return new TimeSpan(this.begin.sub(sam), this.end.sub(sam));
  }

  withTime(f: (t: Fraction) => Fraction): TimeSpan {
    return new TimeSpan(f(this.begin), f(this.end));
  }

  withEnd(f: (t: Fraction) => Fraction): TimeSpan {
    return new TimeSpan(this.begin, f(this.end));
  }

  /** Applies `f` to both ends, measured from the start of the cycle the span begins in. */
  withCycle(f: (t: Fraction) => Fraction): TimeSpan {
    const sam = this.begin.sam();
    return new TimeSpan(
      sam.add(f(this.begin.sub(sam))),
      sam.add(f(this.end.sub(sam))),
    );
  }

  /**
   * The overlap of two spans, or undefined. A zero-width overlap counts only where it is
   * not the end point of a span with width: touching spans do not overlap, but a point
   * query at the start of an event does.
   */
  intersection(other: TimeSpan): TimeSpan | undefined {
    const begin = this.begin.max(other.begin);
    const end = this.end.min(other.end);
    const c = begin.compare(end);
    if (c > 0) return undefined;
    if (c === 0) {
      if (begin.equals(this.end) && this.begin.lt(this.end)) return undefined;
      if (begin.equals(other.end) && other.begin.lt(other.end))
        return undefined;
    }
    return new TimeSpan(begin, end);
  }

  /** Like `intersection`, but throws when the spans do not overlap. */
  intersectionE(other: TimeSpan): TimeSpan {
    const result = this.intersection(other);
    if (!result)
      throw new RangeError(
        `Spans ${this.show()} and ${other.show()} do not overlap.`,
      );
    return result;
  }

  midpoint(): Fraction {
    return this.begin.add(this.end.sub(this.begin).div(2));
  }

  equals(other: TimeSpan): boolean {
    return this.begin.equals(other.begin) && this.end.equals(other.end);
  }

  contains(t: Fraction): boolean {
    return this.begin.lte(t) && t.lt(this.end);
  }

  show(): string {
    return `${this.begin.toString()}→${this.end.toString()}`;
  }

  toString(): string {
    return this.show();
  }
}

// ---------------------------------------------------------------------------------------
// Haps

/** Character offsets of a piece of source code that produced a hap. */
export interface Location {
  start: number;
  end: number;
}

export interface Context {
  locations?: Location[];
  [key: string]: unknown;
}

const EMPTY_CONTEXT: Context = Object.freeze({}) as Context;

/** Merges two contexts; source locations are concatenated. */
export function combineContexts(a: Context, b: Context): Context {
  if (a === b || b === EMPTY_CONTEXT) return a;
  if (a === EMPTY_CONTEXT) return b;
  const locations =
    a.locations || b.locations
      ? [...(a.locations ?? []), ...(b.locations ?? [])]
      : undefined;
  const merged: Context = { ...a, ...b };
  if (locations) merged.locations = locations;
  return merged;
}

export class Hap<T = unknown> {
  constructor(
    /** The whole event; absent for continuous (signal) values. */
    readonly whole: TimeSpan | undefined,
    /** The fragment of the event inside the query span. */
    readonly part: TimeSpan,
    readonly value: T,
    readonly context: Context = EMPTY_CONTEXT,
  ) {}

  wholeOrPart(): TimeSpan {
    return this.whole ?? this.part;
  }

  /** True when this fragment contains the start of its event. */
  hasOnset(): boolean {
    return this.whole !== undefined && this.whole.begin.equals(this.part.begin);
  }

  isDiscrete(): boolean {
    return this.whole !== undefined;
  }

  withSpan(f: (span: TimeSpan) => TimeSpan): Hap<T> {
    return new Hap(
      this.whole ? f(this.whole) : undefined,
      f(this.part),
      this.value,
      this.context,
    );
  }

  withValue<U>(f: (value: T) => U): Hap<U> {
    return new Hap(this.whole, this.part, f(this.value), this.context);
  }

  setContext(context: Context): Hap<T> {
    return new Hap(this.whole, this.part, this.value, context);
  }

  combineContext(other: Hap<unknown>): Context {
    return combineContexts(this.context, other.context);
  }

  spanEquals(other: Hap<unknown>): boolean {
    const wholes =
      this.whole === undefined
        ? other.whole === undefined
        : other.whole !== undefined && this.whole.equals(other.whole);
    return wholes && this.part.equals(other.part);
  }

  /** Duration of the whole event. */
  duration(): Fraction {
    return this.wholeOrPart().duration;
  }

  show(): string {
    const whole = this.whole;
    const span =
      whole === undefined
        ? `~${this.part.show()}`
        : whole.equals(this.part)
          ? whole.show()
          : `${whole.show()} (${this.part.show()})`;
    return `(${span} | ${JSON.stringify(this.value)})`;
  }

  toString(): string {
    return this.show();
  }
}

// ---------------------------------------------------------------------------------------
// Query state

export type Controls = Record<string, unknown>;

export class State {
  constructor(
    readonly span: TimeSpan,
    readonly controls: Controls = {},
  ) {}

  setSpan(span: TimeSpan): State {
    return span === this.span ? this : new State(span, this.controls);
  }

  withSpan(f: (span: TimeSpan) => TimeSpan): State {
    return this.setSpan(f(this.span));
  }

  setControls(controls: Controls): State {
    return new State(this.span, controls);
  }
}

// ---------------------------------------------------------------------------------------
// Pattern

export type Query<T> = (state: State) => Hap<T>[];

/** Something a pattern can be made from: a pattern, a value, a mini-notation string, an array. */
export type PatternLike<T = unknown> =
  Pattern<T> | T | string | readonly unknown[];

const PURE = Symbol("pure");

export class Pattern<T = any> {
  /** Number of steps per cycle, when known (sequences and mini-notation set it). */
  steps: Fraction | undefined;
  /** Set by `pure`, so patterned arguments with a single value can skip the join. */
  [PURE]?: { value: T };

  constructor(
    readonly query: Query<T>,
    steps?: Fraction,
  ) {
    this.steps = steps;
  }

  // ---- querying -----------------------------------------------------------------------

  /** All haps active between `begin` and `end` (in cycles). */
  queryArc(
    begin: FractionLike,
    end: FractionLike,
    controls: Controls = {},
  ): Hap<T>[] {
    return this.query(
      new State(new TimeSpan(fraction(begin), fraction(end)), controls),
    );
  }

  /** Haps of the first cycle. */
  firstCycle(): Hap<T>[] {
    return this.queryArc(0, 1);
  }

  /** A pattern whose queries are split at cycle boundaries before reaching this one. */
  splitQueries(): Pattern<T> {
    return new Pattern((state) => {
      const spans = state.span.spanCycles();
      if (spans.length === 1) return this.query(state.setSpan(spans[0]!));
      return spans.flatMap((span) => this.query(state.setSpan(span)));
    }, this.steps);
  }

  // ---- time and span manipulation -----------------------------------------------------

  withQuerySpan(f: (span: TimeSpan) => TimeSpan): Pattern<T> {
    return new Pattern((state) => this.query(state.withSpan(f)), this.steps);
  }

  withQueryTime(f: (t: Fraction) => Fraction): Pattern<T> {
    return this.withQuerySpan((span) => span.withTime(f));
  }

  withHapSpan(f: (span: TimeSpan) => TimeSpan): Pattern<T> {
    return new Pattern(
      (state) => this.query(state).map((hap) => hap.withSpan(f)),
      this.steps,
    );
  }

  withHapTime(f: (t: Fraction) => Fraction): Pattern<T> {
    return this.withHapSpan((span) => span.withTime(f));
  }

  withHaps<U = T>(f: (haps: Hap<T>[], state: State) => Hap<U>[]): Pattern<U> {
    return new Pattern((state) => f(this.query(state), state), this.steps);
  }

  withHap<U = T>(f: (hap: Hap<T>) => Hap<U>): Pattern<U> {
    return this.withHaps((haps) => haps.map(f));
  }

  // ---- values and context -------------------------------------------------------------

  fmap<U>(f: (value: T) => U): Pattern<U> {
    return new Pattern(
      (state) => this.query(state).map((hap) => hap.withValue(f)),
      this.steps,
    );
  }

  withValue<U>(f: (value: T) => U): Pattern<U> {
    return this.fmap(f);
  }

  withContext(f: (context: Context) => Context): Pattern<T> {
    return this.withHap((hap) => hap.setContext(f(hap.context)));
  }

  setContext(context: Context): Pattern<T> {
    return this.withContext(() => context);
  }

  /** Adds source locations to every hap (used by mini-notation atoms). */
  withLocation(start: number, end: number): Pattern<T> {
    const location = { start, end };
    return this.withContext((context) =>
      combineContexts(context, { locations: [location] }),
    );
  }

  filterHaps(predicate: (hap: Hap<T>) => boolean): Pattern<T> {
    return new Pattern(
      (state) => this.query(state).filter(predicate),
      this.steps,
    );
  }

  filterValues(predicate: (value: T) => boolean): Pattern<T> {
    return this.filterHaps((hap) => predicate(hap.value));
  }

  removeUndefineds(): Pattern<Exclude<T, undefined>> {
    return this.filterValues((v) => v !== undefined) as Pattern<
      Exclude<T, undefined>
    >;
  }

  /** Keeps only fragments that contain the start of their event. */
  onsetsOnly(): Pattern<T> {
    return this.filterHaps((hap) => hap.hasOnset());
  }

  /** Drops continuous haps (those without a whole). */
  discreteOnly(): Pattern<T> {
    return this.filterHaps((hap) => hap.whole !== undefined);
  }

  // ---- applicative combination --------------------------------------------------------

  /** Applies functions to values where haps of both patterns overlap; structure from both. */
  appBoth<A, B>(this: Pattern<(a: A) => B>, other: Pattern<A>): Pattern<B> {
    return new Pattern((state) => {
      const out: Hap<B>[] = [];
      const lefts = this.query(state);
      const rights = other.query(state);
      for (const left of lefts) {
        for (const right of rights) {
          const part = left.part.intersection(right.part);
          if (!part) continue;
          let whole: TimeSpan | undefined;
          if (left.whole && right.whole) {
            whole = left.whole.intersection(right.whole);
            if (!whole) continue;
          }
          out.push(
            new Hap(
              whole,
              part,
              left.value(right.value),
              left.combineContext(right),
            ),
          );
        }
      }
      return out;
    });
  }

  /** Applies functions to values; the structure (wholes) comes from this pattern. */
  appLeft<A, B>(this: Pattern<(a: A) => B>, other: Pattern<A>): Pattern<B> {
    return new Pattern((state) => {
      const out: Hap<B>[] = [];
      for (const left of this.query(state)) {
        for (const right of other.query(state.setSpan(left.wholeOrPart()))) {
          const part = left.part.intersection(right.part);
          if (!part) continue;
          out.push(
            new Hap(
              left.whole,
              part,
              left.value(right.value),
              left.combineContext(right),
            ),
          );
        }
      }
      return out;
    }, this.steps);
  }

  /** Applies functions to values; the structure (wholes) comes from the other pattern. */
  appRight<A, B>(this: Pattern<(a: A) => B>, other: Pattern<A>): Pattern<B> {
    return new Pattern((state) => {
      const out: Hap<B>[] = [];
      for (const right of other.query(state)) {
        for (const left of this.query(state.setSpan(right.wholeOrPart()))) {
          const part = left.part.intersection(right.part);
          if (!part) continue;
          out.push(
            new Hap(
              right.whole,
              part,
              left.value(right.value),
              left.combineContext(right),
            ),
          );
        }
      }
      return out;
    }, other.steps);
  }

  // ---- monadic joins ------------------------------------------------------------------

  /** Flattens a pattern of patterns; wholes are where outer and inner wholes overlap. */
  join<U>(this: Pattern<Pattern<U>>): Pattern<U> {
    return new Pattern((state) => {
      const out: Hap<U>[] = [];
      for (const outer of this.query(state)) {
        for (const inner of outer.value.query(state.setSpan(outer.part))) {
          let whole: TimeSpan | undefined;
          if (outer.whole && inner.whole) {
            whole = outer.whole.intersection(inner.whole);
            if (!whole) continue;
          }
          const part = outer.part.intersection(inner.part);
          if (!part) continue;
          out.push(
            new Hap(whole, part, inner.value, inner.combineContext(outer)),
          );
        }
      }
      return out;
    });
  }

  /** Flattens a pattern of patterns, keeping the inner structure. */
  innerJoin<U>(this: Pattern<Pattern<U>>): Pattern<U> {
    return new Pattern((state) => {
      const out: Hap<U>[] = [];
      for (const outer of this.query(state)) {
        for (const inner of outer.value.query(state.setSpan(outer.part))) {
          const part = outer.part.intersection(inner.part);
          if (!part) continue;
          out.push(
            new Hap(
              inner.whole,
              part,
              inner.value,
              inner.combineContext(outer),
            ),
          );
        }
      }
      return out;
    });
  }

  /**
   * Flattens a pattern of patterns, keeping the outer wholes: inner events become
   * fragments of the outer event they fall into.
   */
  outerJoin<U>(this: Pattern<Pattern<U>>): Pattern<U> {
    return new Pattern((state) => {
      const out: Hap<U>[] = [];
      for (const outer of this.query(state)) {
        for (const inner of outer.value.query(state.setSpan(outer.part))) {
          const part = outer.part.intersection(inner.part);
          if (!part) continue;
          out.push(
            new Hap(
              outer.whole,
              part,
              inner.value,
              inner.combineContext(outer),
            ),
          );
        }
      }
      return out;
    }, this.steps);
  }

  /** Flattens a pattern of patterns by fitting a cycle of each inner pattern into its event. */
  squeezeJoin<U>(this: Pattern<Pattern<U>>): Pattern<U> {
    return new Pattern((state) => {
      const out: Hap<U>[] = [];
      for (const outer of this.discreteOnly().query(state)) {
        const whole = outer.whole!;
        const inner = focusSpan(outer.value, whole.begin, whole.end);
        for (const hap of inner.query(state.setSpan(outer.part))) {
          let newWhole: TimeSpan | undefined;
          if (hap.whole) {
            newWhole = whole.intersection(hap.whole);
            if (!newWhole) continue;
          }
          const part = outer.part.intersection(hap.part);
          if (!part) continue;
          out.push(
            new Hap(newWhole, part, hap.value, hap.combineContext(outer)),
          );
        }
      }
      return out;
    });
  }

  bind<U>(f: (value: T) => Pattern<U>): Pattern<U> {
    return this.fmap(f).join();
  }

  innerBind<U>(f: (value: T) => Pattern<U>): Pattern<U> {
    return this.fmap(f).innerJoin();
  }

  outerBind<U>(f: (value: T) => Pattern<U>): Pattern<U> {
    return this.fmap(f).outerJoin();
  }

  squeezeBind<U>(f: (value: T) => Pattern<U>): Pattern<U> {
    return this.fmap(f).squeezeJoin();
  }

  // ---- transforms (implemented as free functions below) -------------------------------

  fast(factor: PatternLike<FractionLike>): Pattern<T> {
    return fast(factor, this);
  }
  density(factor: PatternLike<FractionLike>): Pattern<T> {
    return fast(factor, this);
  }
  slow(factor: PatternLike<FractionLike>): Pattern<T> {
    return slow(factor, this);
  }
  sparsity(factor: PatternLike<FractionLike>): Pattern<T> {
    return slow(factor, this);
  }
  early(offset: PatternLike<FractionLike>): Pattern<T> {
    return early(offset, this);
  }
  late(offset: PatternLike<FractionLike>): Pattern<T> {
    return late(offset, this);
  }
  rev(): Pattern<T> {
    return rev(this);
  }
  ply(factor: PatternLike<FractionLike>): Pattern<T> {
    return ply(factor, this);
  }
  segment(segments: PatternLike<FractionLike>): Pattern<T> {
    return segment(segments, this);
  }
  struct(structure: PatternLike<unknown>): Pattern<T> {
    return struct(structure, this);
  }
  mask(booleans: PatternLike<unknown>): Pattern<T> {
    return mask(booleans, this);
  }
  euclid(pulses: PatternLike<number>, steps: PatternLike<number>): Pattern<T> {
    return euclid(pulses, steps, this);
  }
  euclidRot(
    pulses: PatternLike<number>,
    steps: PatternLike<number>,
    rotation: PatternLike<number>,
  ): Pattern<T> {
    return euclidRot(pulses, steps, rotation, this);
  }
  euclidLegato(
    pulses: PatternLike<number>,
    steps: PatternLike<number>,
  ): Pattern<T> {
    return euclidLegato(pulses, steps, this);
  }
  euclidLegatoRot(
    pulses: PatternLike<number>,
    steps: PatternLike<number>,
    rotation: PatternLike<number>,
  ): Pattern<T> {
    return euclidLegatoRot(pulses, steps, rotation, this);
  }
  degradeBy(amount: PatternLike<number>): Pattern<T> {
    return degradeBy(amount, this);
  }
  undegradeBy(amount: PatternLike<number>): Pattern<T> {
    return undegradeBy(amount, this);
  }
  degrade(): Pattern<T> {
    return degrade(this);
  }
  degradeByWith(random: Pattern<number>, amount: number): Pattern<T> {
    return degradeByWith(random, amount, this);
  }
  undegradeByWith(random: Pattern<number>, amount: number): Pattern<T> {
    return undegradeByWith(random, amount, this);
  }
  fastGap(factor: PatternLike<FractionLike>): Pattern<T> {
    return fastGap(factor, this);
  }
  compress(
    begin: PatternLike<FractionLike>,
    end: PatternLike<FractionLike>,
  ): Pattern<T> {
    return compress(begin, end, this);
  }
  zoom(
    begin: PatternLike<FractionLike>,
    end: PatternLike<FractionLike>,
  ): Pattern<T> {
    return zoom(begin, end, this);
  }
  focus(
    begin: PatternLike<FractionLike>,
    end: PatternLike<FractionLike>,
  ): Pattern<T> {
    return focus(begin, end, this);
  }
  /** Maps unipolar values (0..1) onto min..max. */
  range(
    this: Pattern<number>,
    min: PatternLike<number>,
    max: PatternLike<number>,
  ): Pattern<number> {
    return range(min, max, this);
  }
  /** Like `range`, but exponential: equal ratios for equal steps (good for frequencies). */
  rangex(
    this: Pattern<number>,
    min: PatternLike<number>,
    max: PatternLike<number>,
  ): Pattern<number> {
    return rangex(min, max, this);
  }
  /** Maps bipolar values (−1..1) onto min..max. */
  range2(
    this: Pattern<number>,
    min: PatternLike<number>,
    max: PatternLike<number>,
  ): Pattern<number> {
    return range2(min, max, this);
  }
  stack(...others: PatternLike<T>[]): Pattern<T> {
    return stack(this, ...others);
  }
  seq(...others: PatternLike<T>[]): Pattern<T> {
    return sequence(this, ...others);
  }
  cat(...others: PatternLike<T>[]): Pattern<T> {
    return cat(this, ...others);
  }

  // ---- inspection ---------------------------------------------------------------------

  /** A readable listing of the first cycle, handy in tests and the console. */
  show(begin: FractionLike = 0, end: FractionLike = 1): string {
    return this.queryArc(begin, end)
      .map((hap) => hap.show())
      .join(" ");
  }

  toString(): string {
    return `Pattern ${this.show()}`;
  }
}

export function isPattern(value: unknown): value is Pattern<unknown> {
  return value instanceof Pattern;
}

// ---------------------------------------------------------------------------------------
// Constructors

/** The empty pattern. */
export const silence: Pattern<never> = new Pattern(() => [], fraction(1));

/** A value repeating once per cycle. */
export function pure<T>(value: T): Pattern<T> {
  const pattern = new Pattern<T>(
    (state) =>
      state.span.spanCycles().map((part) => {
        const begin = part.begin.sam();
        return new Hap(new TimeSpan(begin, begin.add(1)), part, value);
      }),
    fraction(1),
  );
  pattern[PURE] = { value };
  return pattern;
}

/** The value of a pattern made by `pure`, if it is one. */
export function pureValue<T>(pattern: Pattern<T>): { value: T } | undefined {
  return pattern[PURE];
}

/** A continuous pattern sampling `f` at the start of each query. */
export function signal<T>(f: (t: Fraction) => T): Pattern<T> {
  return new Pattern((state) => [
    new Hap(undefined, state.span, f(state.span.begin)),
  ]);
}

/** A continuous pattern with a constant value. */
export function steady<T>(value: T): Pattern<T> {
  return new Pattern((state) => [new Hap(undefined, state.span, value)]);
}

type StringParser = (text: string) => Pattern<unknown>;
let stringParser: StringParser | undefined;

/** Registers the parser used for strings (mini-notation); mini.ts does this on import. */
export function setStringParser(parser: StringParser): void {
  stringParser = parser;
}

/**
 * Turns anything into a pattern: patterns stay as they are, strings are parsed as
 * mini-notation, arrays become sequences and any other value repeats once per cycle.
 */
export function reify<T = any>(thing: PatternLike<T>): Pattern<T> {
  if (thing instanceof Pattern) return thing as Pattern<T>;
  if (typeof thing === "string" && stringParser)
    return stringParser(thing) as Pattern<T>;
  if (Array.isArray(thing)) return sequence(...thing) as Pattern<T>;
  return pure(thing as T);
}

/** Plays patterns at the same time. */
export function stack<T>(...things: PatternLike<T>[]): Pattern<T> {
  const pats = things.map((t) => reify<T>(t));
  if (pats.length === 0) return silence;
  if (pats.length === 1) return new Pattern(pats[0]!.query, pats[0]!.steps);
  return new Pattern(
    (state) => pats.flatMap((p) => p.query(state)),
    lcmSteps(pats),
  );
}

/** The least common multiple of the patterns' step counts, if all are known. */
function lcmSteps(pats: Pattern<unknown>[]): Fraction | undefined {
  let steps: Fraction | undefined;
  for (const p of pats) {
    if (p.steps === undefined) return undefined;
    steps = steps === undefined ? p.steps : lcmFraction(steps, p.steps);
  }
  return steps;
}

/** Plays one pattern per cycle, in turn; each pattern continues from where it left off. */
export function slowcat<T>(...things: PatternLike<T>[]): Pattern<T> {
  const pats = things.map((t) => reify<T>(t));
  if (pats.length === 0) return silence;
  if (pats.length === 1) return pats[0]!;
  const n = pats.length;
  const result = new Pattern<T>((state) => {
    const cycle = state.span.begin.sam().n;
    const index = ((cycle % n) + n) % n;
    // Pattern `index` is played at its own cycle floor(cycle / n).
    const offset = fraction(cycle - Math.floor(cycle / n));
    const pat = pats[index]!;
    return pat
      .query(state.setSpan(state.span.withTime((t) => t.sub(offset))))
      .map((hap) =>
        hap.withSpan((span) => span.withTime((t) => t.add(offset))),
      );
  }).splitQueries();
  result.steps = lcmSteps(pats);
  return result;
}

export const cat = slowcat;

/** Fits all patterns into one cycle, one step each. */
export function fastcat<T>(...things: PatternLike<T>[]): Pattern<T> {
  if (things.length === 0) return silence;
  if (things.length === 1) return reify(things[0]!);
  const result = fast(things.length, slowcat(...things));
  result.steps = fraction(things.length);
  return result;
}

export const sequence = fastcat;
export const seq = fastcat;

/** Weighted sequence: `timecat([1, a], [3, b])` gives `a` a quarter and `b` the rest. */
export function timecat<T>(
  ...pairs: [FractionLike, PatternLike<T>][]
): Pattern<T> {
  const items = pairs
    .map(([weight, thing]) => [fraction(weight), reify<T>(thing)] as const)
    .filter(([weight]) => weight.gt(0));
  if (items.length === 0) return silence;
  if (items.length === 1) return items[0]![1];
  const total = items.reduce((sum, [weight]) => sum.add(weight), fraction(0));
  let begin = fraction(0);
  const parts: Pattern<T>[] = [];
  for (const [weight, pat] of items) {
    const end = begin.add(weight);
    parts.push(compressSpan(pat, begin.div(total), end.div(total)));
    begin = end;
  }
  const result = stack(...parts);
  result.steps = total;
  return result;
}

export const timeCat = timecat;

/**
 * Plays patterns with steps of equal length. Given arrays (lists of steps), the cycle
 * holds as many steps as the first list. Given patterns, each is sped up so that all of
 * them line up step by step over the least common multiple of their step counts.
 */
export function polymeter<T>(
  ...args: (PatternLike<T> | readonly PatternLike<T>[])[]
): Pattern<T> {
  const lists = args.filter((a) => !(Array.isArray(a) && a.length === 0));
  if (lists.length === 0) return silence;
  if (lists.every((a) => Array.isArray(a))) {
    const arrays = lists as unknown as PatternLike<T>[][];
    return polymeterSteps(arrays[0]!.length, ...arrays);
  }
  const pats = lists.map((a) => reify<T>(a as PatternLike<T>));
  const steps = pats.map((p) => p.steps ?? fraction(1));
  const total = steps.reduce((acc, s) => lcmFraction(acc, s));
  const result = stack(...pats.map((p, i) => fast(total.div(steps[i]!), p)));
  result.steps = total;
  return result;
}

/** Plays each list of steps with `steps` steps per cycle. */
export function polymeterSteps<T>(
  steps: PatternLike<FractionLike>,
  ...lists: readonly PatternLike<T>[][]
): Pattern<T> {
  const layers = lists.filter((list) => list.length > 0);
  if (layers.length === 0) return silence;
  return stack(
    ...layers.map((list) =>
      fast(fastArg(steps, list.length), sequence(...list)),
    ),
  );
}

/** `steps / length` with patterned steps. */
function fastArg(
  steps: PatternLike<FractionLike>,
  length: number,
): PatternLike<FractionLike> {
  if (typeof steps === "number" || steps instanceof Fraction) {
    return fraction(steps).div(length);
  }
  return reify(steps).fmap((s) => fraction(s as FractionLike).div(length));
}

// ---------------------------------------------------------------------------------------
// Patterned arguments

type Arg<T> = PatternLike<T>;

/** A direct value for an argument, when it is not (or is a trivially constant) pattern. */
function directValue(arg: unknown): { value: unknown } | undefined {
  if (arg instanceof Pattern) return pureValue(arg);
  if (typeof arg === "string" || Array.isArray(arg)) return undefined;
  return { value: arg };
}

/**
 * Applies `f` with arguments that may themselves be patterns. Constant arguments call
 * `f` once; patterned ones are combined (structure from the first argument), and for each
 * of their events `f` is applied to the values and the result plays inside that event
 * (an inner join, so the transformed pattern keeps its own structure).
 */
export function patternify<R>(
  args: Arg<unknown>[],
  f: (...values: any[]) => Pattern<R>,
): Pattern<R> {
  const direct = args.map(directValue);
  if (direct.every((d) => d !== undefined))
    return f(...direct.map((d) => d!.value));
  const pats = args.map((arg) => reify(arg));
  let combined: Pattern<unknown[]> = pats[0]!.fmap((v) => [v]);
  for (const pat of pats.slice(1)) {
    combined = combined.fmap((vs) => (v: unknown) => [...vs, v]).appLeft(pat);
  }
  return combined.fmap((values) => f(...values)).innerJoin();
}

function toFraction(value: unknown, name: string): Fraction {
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
  throw new TypeError(
    `${name} expects a number, got ${JSON.stringify(value)}.`,
  );
}

function toNumber(value: unknown, name: string): number {
  if (typeof value === "number") return value;
  if (value instanceof Fraction) return value.valueOf();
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

// ---------------------------------------------------------------------------------------
// Core transforms

function fastDirect<T>(factor: Fraction, pat: Pattern<T>): Pattern<T> {
  if (factor.lte(0)) return silence;
  if (factor.equals(1)) return pat;
  const result = pat
    .withQueryTime((t) => t.mul(factor))
    .withHapTime((t) => t.div(factor));
  result.steps = pat.steps;
  return result;
}

/** Speeds a pattern up by a factor (patternable). Zero or negative factors give silence. */
export function fast<T>(
  factor: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([factor], (f) => fastDirect(toFraction(f, "fast"), p));
}

export const density = fast;

/** Slows a pattern down by a factor (patternable). */
export function slow<T>(
  factor: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([factor], (f) => {
    const value = toFraction(f, "slow");
    return value.isZero() ? silence : fastDirect(value.inverse(), p);
  });
}

export const sparsity = slow;

function earlyDirect<T>(offset: Fraction, pat: Pattern<T>): Pattern<T> {
  if (offset.isZero()) return pat;
  const result = pat
    .withQueryTime((t) => t.add(offset))
    .withHapTime((t) => t.sub(offset));
  result.steps = pat.steps;
  return result;
}

/** Shifts a pattern earlier in time by a number of cycles (the Haskell library's `<~`). */
export function early<T>(
  offset: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([offset], (o) => earlyDirect(toFraction(o, "early"), p));
}

/** Shifts a pattern later in time by a number of cycles (the Haskell library's `~>`). */
export function late<T>(
  offset: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([offset], (o) =>
    earlyDirect(toFraction(o, "late").neg(), p),
  );
}

/** Reverses each cycle. */
export function rev<T>(pat: PatternLike<T>): Pattern<T> {
  const p = reify<T>(pat);
  const result = new Pattern<T>((state) => {
    const span = state.span;
    const cycle = span.begin.sam();
    const next = span.begin.nextSam();
    const reflect = (s: TimeSpan) =>
      new TimeSpan(cycle.add(next.sub(s.end)), cycle.add(next.sub(s.begin)));
    return p
      .query(state.setSpan(reflect(span)))
      .map((hap) => hap.withSpan(reflect));
  }).splitQueries();
  result.steps = p.steps;
  return result;
}

/**
 * Squeezes cycles of a pattern into the first `1/factor` of each cycle, leaving a gap
 * for the rest.
 */
function fastGapDirect<T>(factor: Fraction, pat: Pattern<T>): Pattern<T> {
  if (factor.lte(0)) return silence;
  if (factor.equals(1)) return pat;
  return new Pattern<T>((state) => {
    const span = state.span;
    const cycle = span.begin.sam();
    const begin = cycle.add(span.begin.sub(cycle).mul(factor));
    if (begin.gte(cycle.add(1))) return [];
    const end = cycle.add(span.end.sub(cycle).mul(factor)).min(cycle.add(1));
    const toOuter = (t: Fraction) => cycle.add(t.sub(cycle).div(factor));
    const out: Hap<T>[] = [];
    for (const hap of pat.query(state.setSpan(new TimeSpan(begin, end)))) {
      const whole = hap.whole?.withTime(toOuter);
      const part = hap.part.withTime(toOuter).intersection(span);
      if (!part) continue;
      out.push(new Hap(whole, part, hap.value, hap.context));
    }
    return out;
  }).splitQueries();
}

/** Speeds a pattern up but keeps cycles aligned, leaving silence at the end of each cycle. */
export function fastGap<T>(
  factor: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([factor], (f) =>
    fastGapDirect(toFraction(f, "fastGap"), p),
  );
}

/** Squeezes each cycle into the span from `begin` to `end` (both within 0..1). */
export function compressSpan<T>(
  pat: Pattern<T>,
  begin: Fraction,
  end: Fraction,
): Pattern<T> {
  if (begin.gt(end) || begin.lt(0) || end.gt(1) || begin.equals(end))
    return silence;
  if (begin.isZero() && end.equals(1)) return pat;
  return earlyDirect(begin.neg(), fastGapDirect(end.sub(begin).inverse(), pat));
}

export function compress<T>(
  begin: Arg<FractionLike>,
  end: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([begin, end], (b, e) =>
    compressSpan(p, toFraction(b, "compress"), toFraction(e, "compress")),
  );
}

/** Plays only the part of each cycle from `begin` to `end`, stretched to fill the cycle. */
export function zoomSpan<T>(
  pat: Pattern<T>,
  begin: Fraction,
  end: Fraction,
): Pattern<T> {
  const d = end.sub(begin);
  if (d.lte(0)) return silence;
  return pat
    .withQuerySpan((span) => span.withCycle((t) => t.mul(d).add(begin)))
    .withHapSpan((span) => span.withCycle((t) => t.sub(begin).div(d)))
    .splitQueries();
}

export function zoom<T>(
  begin: Arg<FractionLike>,
  end: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([begin, end], (b, e) =>
    zoomSpan(p, toFraction(b, "zoom"), toFraction(e, "zoom")),
  );
}

/**
 * Like compress, but without the gaps: the pattern is sped up so a cycle fits between
 * `begin` and `end`, and keeps playing outside of it.
 */
export function focusSpan<T>(
  pat: Pattern<T>,
  begin: Fraction,
  end: Fraction,
): Pattern<T> {
  const d = end.sub(begin);
  if (d.lte(0)) return silence;
  return earlyDirect(
    begin.neg(),
    fastDirect(d.inverse(), earlyDirect(begin.sam(), pat)),
  );
}

export function focus<T>(
  begin: Arg<FractionLike>,
  end: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([begin, end], (b, e) =>
    focusSpan(p, toFraction(b, "focus"), toFraction(e, "focus")),
  );
}

/** Repeats each event `factor` times within its own time span. */
export function ply<T>(
  factor: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([factor], (f) => {
    const n = toFraction(f, "ply");
    const result = p.fmap((value) => fastDirect(n, pure(value))).squeezeJoin();
    result.steps = p.steps?.mul(n);
    return result;
  });
}

/** Samples a pattern `segments` times per cycle, turning signals into discrete events. */
export function segment<T>(
  segments: Arg<FractionLike>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([segments], (n) => {
    const result = struct(fastDirect(toFraction(n, "segment"), pure(true)), p);
    result.steps = toFraction(n, "segment");
    return result;
  });
}

/** Keeps the pattern's values, but uses the structure of the truthy events of `structure`. */
export function struct<T>(
  structure: PatternLike<unknown>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  const bools = reify<unknown>(structure);
  return p
    .fmap((value) => (keep: unknown) => ({ value, keep }))
    .appRight(bools)
    .filterValues((v) => Boolean(v.keep))
    .fmap((v) => v.value);
}

/** Silences the pattern wherever `booleans` is falsy or has no event; keeps its structure. */
export function mask<T>(
  booleans: PatternLike<unknown>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  const bools = reify<unknown>(booleans);
  return p
    .fmap((value) => (keep: unknown) => ({ value, keep }))
    .appLeft(bools)
    .filterValues((v) => Boolean(v.keep))
    .fmap((v) => v.value);
}

// ---- euclidean rhythms ----------------------------------------------------------------

/**
 * Bjorklund's algorithm: spreads `pulses` onsets as evenly as possible over `steps`.
 * Negative pulses give the complement. Returns one boolean per step.
 */
export function bjorklund(pulses: number, steps: number): boolean[] {
  steps = Math.max(0, Math.floor(steps));
  const invert = pulses < 0;
  const k = Math.min(Math.abs(Math.floor(pulses)), steps);
  let a: boolean[][] = Array.from({ length: k }, () => [true]);
  let b: boolean[][] = Array.from({ length: steps - k }, () => [false]);
  while (b.length > 1 && a.length > 0) {
    const m = Math.min(a.length, b.length);
    const paired = a.slice(0, m).map((group, i) => [...group, ...b[i]!]);
    const rest = a.length > m ? a.slice(m) : b.slice(m);
    a = paired;
    b = rest;
  }
  const result = [...a.flat(), ...b.flat()];
  return invert ? result.map((x) => !x) : result;
}

/**
 * The euclidean rhythm as booleans, rotated right by `rotation` steps (negative values
 * rotate left). As in the reference, a rotation of a whole cycle or more leaves the rhythm as
 * it is.
 */
export function euclidBools(
  pulses: number,
  steps: number,
  rotation = 0,
): boolean[] {
  const base = bjorklund(pulses, steps);
  const n = base.length;
  if (n === 0) return base;
  const whole = Math.trunc(rotation);
  const r = Math.abs(whole) >= n ? 0 : (whole + n) % n;
  return base.map((_, i) => base[(i - r + n) % n]!);
}

function euclidStructure(
  pulses: number,
  steps: number,
  rotation: number,
): Pattern<boolean> {
  const bools = euclidBools(pulses, steps, rotation);
  if (bools.length === 0) return silence;
  return fastcat(...bools.map((b) => pure(b)));
}

/** Plays the pattern on a euclidean rhythm: `pulses` onsets spread over `steps`. */
export function euclid<T>(
  pulses: Arg<number>,
  steps: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  return euclidRot(pulses, steps, 0, pat);
}

/** A euclidean rhythm rotated by `rotation` steps. */
export function euclidRot<T>(
  pulses: Arg<number>,
  steps: Arg<number>,
  rotation: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([pulses, steps, rotation], (k, n, r) =>
    struct(
      euclidStructure(
        toNumber(k, "euclid"),
        toNumber(n, "euclid"),
        toNumber(r, "euclid"),
      ),
      p,
    ),
  );
}

function euclidLegatoDirect<T>(
  pulses: number,
  steps: number,
  pat: Pattern<T>,
): Pattern<T> {
  if (pulses <= 0 || steps <= 0) return silence;
  const bools = bjorklund(pulses, steps);
  const pairs: [number, Pattern<boolean>][] = [];
  for (const b of bools) {
    if (b || pairs.length === 0) pairs.push([1, b ? pure(true) : silence]);
    else pairs[pairs.length - 1]![0] += 1;
  }
  return struct(timecat(...pairs), pat);
}

/** A euclidean rhythm where each onset lasts until the next one. */
export function euclidLegato<T>(
  pulses: Arg<number>,
  steps: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([pulses, steps], (k, n) =>
    euclidLegatoDirect(
      toNumber(k, "euclidLegato"),
      toNumber(n, "euclidLegato"),
      p,
    ),
  );
}

/** `euclidLegato`, shifted later by `rotation` steps. */
export function euclidLegatoRot<T>(
  pulses: Arg<number>,
  steps: Arg<number>,
  rotation: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([pulses, steps, rotation], (k, n, r) => {
    const s = toNumber(n, "euclidLegatoRot");
    const legato = euclidLegatoDirect(toNumber(k, "euclidLegatoRot"), s, p);
    return s > 0
      ? earlyDirect(
          fraction(toNumber(r, "euclidLegatoRot")).div(s).neg(),
          legato,
        )
      : legato;
  });
}

// ---- randomness -----------------------------------------------------------------------

/** Keeps events where the random pattern, sampled at their start, is at least `amount`. */
export function degradeByWith<T>(
  random: Pattern<number>,
  amount: number,
  pat: PatternLike<T>,
): Pattern<T> {
  return reify<T>(pat)
    .fmap((value) => (_: number) => value)
    .appLeft(random.filterValues((r) => r >= amount));
}

/** Keeps events where the random pattern, sampled at their start, is below `amount`. */
export function undegradeByWith<T>(
  random: Pattern<number>,
  amount: number,
  pat: PatternLike<T>,
): Pattern<T> {
  return reify<T>(pat)
    .fmap((value) => (_: number) => value)
    .appLeft(random.filterValues((r) => r < amount));
}

let randomSource: (seed: number) => Pattern<number> = () => {
  throw new Error("No random source registered; import src/pattern/index.ts.");
};

/** Registers the seeded random signal (signals.ts does this on import). */
export function setRandomSource(
  source: (seed: number) => Pattern<number>,
): void {
  randomSource = source;
}

/** Randomly removes events with probability `amount` (patternable). */
export function degradeBy<T>(
  amount: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([amount], (a) =>
    degradeByWith(randomSource(0), toNumber(a, "degradeBy"), p),
  );
}

/**
 * Keeps each event with probability `1 − amount`, drawing from the low end of the random
 * range (as the reference does): `undegradeBy(0.5)` is the complement of `degradeBy(0.5)`.
 */
export function undegradeBy<T>(
  amount: Arg<number>,
  pat: PatternLike<T>,
): Pattern<T> {
  const p = reify<T>(pat);
  return patternify([amount], (a) =>
    undegradeByWith(randomSource(0), 1 - toNumber(a, "undegradeBy"), p),
  );
}

/** Randomly removes half of the events. */
export function degrade<T>(pat: PatternLike<T>): Pattern<T> {
  return degradeBy(0.5, pat);
}

/** For each value r of `random` (0..1), the choice at r × count, clamped to the list. */
function pick<T>(
  random: Pattern<number>,
  choices: readonly PatternLike<T>[],
): Pattern<Pattern<T>> {
  const pats = choices.map((c) => reify<T>(c));
  const n = pats.length;
  return random.fmap(
    (r) => pats[Math.min(n - 1, Math.max(0, Math.floor(r * n)))]!,
  );
}

/**
 * Chooses among values or patterns with a pattern of numbers from 0 to 1. The structure
 * comes from the choosing pattern; chosen patterns are cut to fit its events.
 */
export function chooseWith<T>(
  random: PatternLike<number>,
  choices: readonly PatternLike<T>[],
): Pattern<T> {
  if (choices.length === 0) return silence;
  return pick(reify(random), choices).outerJoin();
}

/** Like chooseWith, but the structure comes from the chosen values (used by "|"). */
export function chooseInWith<T>(
  random: PatternLike<number>,
  choices: readonly PatternLike<T>[],
): Pattern<T> {
  if (choices.length === 0) return silence;
  return pick(reify(random), choices).innerJoin();
}

// ---- numeric ranges -------------------------------------------------------------------

function numericOp(
  args: PatternLike<number>[],
  pat: Pattern<number>,
  f: (value: number, ...args: number[]) => number,
): Pattern<number> {
  const direct = args.map(directValue);
  if (direct.every((d) => d !== undefined)) {
    const values = direct.map((d) => toNumber(d!.value, "range"));
    return pat.fmap((v) => f(v, ...values));
  }
  const combined: Pattern<(x: number[]) => number> = pat.fmap(
    (v) => (xs: number[]) => f(v, ...xs),
  );
  const pats = args.map((a) => reify<number>(a));
  let argsPat: Pattern<number[]> = pats[0]!.fmap((v) => [toNumber(v, "range")]);
  for (const p of pats.slice(1)) {
    argsPat = argsPat
      .fmap((vs) => (v: number) => [...vs, toNumber(v, "range")])
      .appBoth(p);
  }
  return combined.appLeft(argsPat);
}

export function range(
  min: PatternLike<number>,
  max: PatternLike<number>,
  pat: PatternLike<number>,
): Pattern<number> {
  return numericOp(
    [min, max],
    reify(pat),
    (v, lo, hi) => v * (hi! - lo!) + lo!,
  );
}

export function rangex(
  min: PatternLike<number>,
  max: PatternLike<number>,
  pat: PatternLike<number>,
): Pattern<number> {
  return numericOp([min, max], reify(pat), (v, lo, hi) =>
    Math.exp(v * (Math.log(hi!) - Math.log(lo!)) + Math.log(lo!)),
  );
}

export function range2(
  min: PatternLike<number>,
  max: PatternLike<number>,
  pat: PatternLike<number>,
): Pattern<number> {
  return numericOp(
    [min, max],
    reify(pat),
    (v, lo, hi) => ((v + 1) / 2) * (hi! - lo!) + lo!,
  );
}
