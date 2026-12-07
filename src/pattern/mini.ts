// Mini-notation: the compact rhythm language inside pattern strings.
//
// Supported syntax (see docs/API.md, "Mini-notation", for the user guide):
//
//   a b c        steps of a sequence, sharing one cycle
//   [a b] c      subsequence in one step        a b . c d e   groups separated by "."
//   <a b c>      one step per cycle, in turn     [a, b c]      layers played together
//   {a b c, d e} polymeter: steps line up        {a b c}%4     four steps per cycle
//   a | b | c    random choice per cycle         ~  -          rests
//   a _ _ b      elongation                      a@3           weight
//   a!3  a ! !   replication                     a*2  a/2      faster, slower (patternable)
//   a?  a?0.3    random removal                  a(3,8,2)      euclidean rhythm
//   0 .. 3       numeric range                   bd:3          kept in the value as "bd:3"
//
// Each atom records its character offsets in `hap.context.locations`.

import { fraction } from "./fraction.ts";
import {
  Pattern,
  chooseInWith,
  degradeByWith,
  euclidRot,
  fast,
  fastcat,
  pure,
  setStringParser,
  silence,
  slow,
  stack,
  timecat,
  patternify,
  isPattern,
} from "./pattern.ts";
import { randomSignal } from "./signals.ts";

// ---------------------------------------------------------------------------------------
// Syntax tree

type Value = string | number;

type Node =
  | { type: "atom"; value: Value; start: number; end: number }
  | { type: "rest" }
  | { type: "seq"; steps: Step[] }
  | { type: "stack"; layers: Node[] }
  | { type: "choose"; options: Node[]; seed: number }
  | { type: "alt"; layers: Node[] }
  | { type: "poly"; layers: Node[]; steps?: Factor }
  | { type: "fast" | "slow"; node: Node; factor: Factor }
  | { type: "degrade"; node: Node; amount: number; seed: number }
  | { type: "euclid"; node: Node; args: Factor[] }
  | { type: "colon"; node: Node; tail: Node };

/**
 * One entry of a sequence. `reps` copies share a total length of `reps + weight − 1`
 * steps: "a!3" is three steps, "a@3" one step three long, "a!2 _" two copies sharing
 * three steps. Replicating resets the weight ("a@3!2" is two plain steps).
 */
interface Step {
  node: Node;
  reps: number;
  weight: number;
}

function stepTotal(step: Step): number {
  return step.reps + step.weight - 1;
}

/** A modifier argument: a plain number is applied directly, anything else is a pattern. */
type Factor = number | Node;

/** Error thrown for invalid mini-notation, with the offending position. */
export class MiniNotationError extends SyntaxError {
  constructor(
    message: string,
    readonly position: number,
    readonly source: string,
  ) {
    super(message);
    this.name = "MiniNotationError";
  }
}

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const ATOM_CHAR = /[A-Za-z0-9_.#:^'\-]/;
const CLOSERS = ",|])}>";

function isAtomChar(c: string | undefined): boolean {
  return c !== undefined && ATOM_CHAR.test(c);
}

function isSpace(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/** True when `c` ends a token: whitespace, a closing bracket, a separator or the end. */
function isBoundary(c: string | undefined): boolean {
  return (
    c === undefined ||
    isSpace(c) ||
    CLOSERS.includes(c) ||
    c === "[" ||
    c === "<" ||
    c === "{"
  );
}

class Parser {
  private pos = 0;
  private seed = 0;

  constructor(
    private readonly text: string,
    private readonly offset: number,
  ) {}

  parse(): Node {
    const node = this.parseExpr();
    this.skipSpace();
    if (this.pos < this.text.length) this.fail(`unexpected "${this.peek()}"`);
    return node;
  }

  // ---- helpers ------------------------------------------------------------------------

  private peek(ahead = 0): string | undefined {
    return this.text[this.pos + ahead];
  }

  private skipSpace(): void {
    while (isSpace(this.peek())) this.pos++;
  }

  private fail(message: string, at = this.pos): never {
    const where = this.offset + at;
    const pointer = `${" ".repeat(at)}^`;
    throw new MiniNotationError(
      `Mini-notation error at position ${where}: ${message}\n  ${this.text}\n  ${pointer}`,
      where,
      this.text,
    );
  }

  private expect(c: string, opened: number): void {
    this.skipSpace();
    if (this.peek() !== c) {
      const found = this.peek() === undefined ? "the end" : `"${this.peek()}"`;
      this.fail(
        `expected "${c}" to close "${this.text[opened]}" at position ${this.offset + opened}, found ${found}`,
      );
    }
    this.pos++;
  }

  // ---- grammar ------------------------------------------------------------------------

  /** Sequences separated by "," (stacked) and "|" (random choice). */
  private parseExpr(): Node {
    const options: Node[] = [];
    let layers: Node[] = [this.parseSequence()];
    for (;;) {
      this.skipSpace();
      const c = this.peek();
      if (c === ",") {
        this.pos++;
        layers.push(this.parseSequence());
      } else if (c === "|") {
        this.pos++;
        options.push(stackOf(layers));
        layers = [this.parseSequence()];
      } else break;
    }
    if (options.length === 0) return stackOf(layers);
    options.push(stackOf(layers));
    return { type: "choose", options, seed: this.seed++ };
  }

  /** Steps up to the next separator or closing bracket. */
  private parseSequence(): Node {
    const groups: Step[][] = [];
    let steps: Step[] = [];
    for (;;) {
      this.skipSpace();
      const c = this.peek();
      if (c === undefined || CLOSERS.includes(c)) break;
      const start = this.pos;
      if (c === "." && this.peek(1) === "." && isBoundary(this.peek(2))) {
        // "0 .. 3" is one step holding the sequence 0 1 2 3.
        const from = steps.pop();
        if (!from || !isNumberStep(from))
          this.fail('".." needs a number before it');
        this.pos += 2;
        this.skipSpace();
        const to = isAtomChar(this.peek()) ? this.parseAtom() : undefined;
        if (!to || to.type !== "atom" || typeof to.value !== "number") {
          this.fail('".." needs a number after it', start);
        }
        steps.push(this.parseModifiers(rangeOf(from.node, to)));
        continue;
      }
      if (c === "." && isBoundary(this.peek(1))) {
        this.pos++;
        if (steps.length === 0) this.fail('"." needs steps before it', start);
        groups.push(steps);
        steps = [];
        continue;
      }
      if (c === "_" && isBoundary(this.peek(1))) {
        this.pos++;
        const last = steps[steps.length - 1];
        if (!last) this.fail('"_" needs a step before it to lengthen', start);
        last.weight += 1;
        continue;
      }
      if (c === "!" && isBoundary(this.peek(1))) {
        this.pos++;
        const last = steps[steps.length - 1];
        if (!last) this.fail('"!" needs a step before it to repeat', start);
        last.reps += 1;
        last.weight = 1;
        continue;
      }
      steps.push(this.parseModifiers(this.parseTerm()));
    }
    if (groups.length > 0) {
      if (steps.length === 0) this.fail('"." needs steps after it');
      groups.push(steps);
      return {
        type: "seq",
        steps: groups.map((g) => ({
          node: { type: "seq", steps: g },
          reps: 1,
          weight: 1,
        })),
      };
    }
    return { type: "seq", steps };
  }

  /** The modifiers following a term. */
  private parseModifiers(term: Node): Step {
    let node = term;
    let weight = 1;
    let reps = 1;
    for (;;) {
      // Whitespace is allowed before "*" and "/".
      let look = this.pos;
      while (isSpace(this.text[look])) look++;
      const spaced = look !== this.pos;
      const c = this.text[look];
      if (c === "*" || c === "/") {
        this.pos = look + 1;
        const factor = this.parseFactor();
        node = { type: c === "*" ? "fast" : "slow", node, factor };
        continue;
      }
      if (spaced) break;
      if (c === "?") {
        this.pos++;
        const amount = this.readNumber();
        node = {
          type: "degrade",
          node,
          amount: amount ?? 0.5,
          seed: this.seed++,
        };
      } else if (c === "(") {
        const opened = this.pos++;
        const args: Factor[] = [];
        for (;;) {
          args.push(factorOf(this.parseSequence()));
          this.skipSpace();
          if (this.peek() === ",") {
            this.pos++;
            continue;
          }
          break;
        }
        this.expect(")", opened);
        if (args.length < 2 || args.length > 3) {
          this.fail(
            "a euclidean rhythm takes (pulses, steps) or (pulses, steps, rotation)",
            opened,
          );
        }
        node = { type: "euclid", node, args };
      } else if (c === "@") {
        const at = this.pos++;
        const w = this.readNumber();
        if (w === undefined) this.fail('"@" needs a number', at);
        weight = w;
      } else if (c === "!") {
        const at = this.pos++;
        const n = this.readNumber();
        if (n === undefined) reps += 1;
        else if (!Number.isInteger(n) || n < 1)
          this.fail('"!" needs a whole number of copies', at);
        else reps = n;
        weight = 1;
      } else if (
        c === ":" &&
        (this.peek(1) === "<" ||
          this.peek(1) === "[" ||
          this.peek(1) === "{" ||
          isAtomChar(this.peek(1)))
      ) {
        // bd:<1 2>, and after a bracket also a plain word: <C D>:minor, [a b]:3.
        this.pos++;
        node = { type: "colon", node, tail: this.parseTerm() };
      } else break;
    }
    return { node, reps, weight };
  }

  private parseTerm(): Node {
    this.skipSpace();
    const c = this.peek();
    const opened = this.pos;
    if (c === "[") {
      this.pos++;
      const node = this.parseExpr();
      this.expect("]", opened);
      return node;
    }
    if (c === "<") {
      this.pos++;
      const layers = layersOf(this.parseExpr());
      this.expect(">", opened);
      return { type: "alt", layers };
    }
    if (c === "{") {
      this.pos++;
      const layers = layersOf(this.parseExpr());
      this.expect("}", opened);
      if (this.peek() === "%") {
        this.pos++;
        return { type: "poly", layers, steps: this.parseFactor() };
      }
      return { type: "poly", layers };
    }
    if (c === "~" && !isAtomChar(this.peek(1))) {
      this.pos++;
      return { type: "rest" };
    }
    if (c === "-" && !isAtomChar(this.peek(1))) {
      this.pos++;
      return { type: "rest" };
    }
    if (isAtomChar(c)) return this.parseAtom();
    if (c === undefined) this.fail("unexpected end of pattern");
    this.fail(`unexpected "${c}"`);
  }

  private parseAtom(): Node {
    const start = this.pos;
    for (;;) {
      const c = this.peek();
      // A slash chord keeps its bass in the same step (D/F#, Am/C); a slash before a
      // number or a bracket still slows the step down ("a/2", "a/<2 3>").
      if (c === "/" && this.pos > start && /[A-G]/.test(this.peek(1) ?? "")) {
        this.pos++;
        continue;
      }
      if (!isAtomChar(c)) break;
      // Stop before ":" when a bracketed pattern follows (bd:<1 2>).
      if (c === ":" && "<[{".includes(this.peek(1) ?? " ")) break;
      this.pos++;
    }
    const text = this.text.slice(start, this.pos);
    const value: Value = NUMBER.test(text) ? Number(text) : text;
    return {
      type: "atom",
      value,
      start: this.offset + start,
      end: this.offset + this.pos,
    };
  }

  /** The argument of "*", "/" or "%": a number or a bracketed pattern. */
  private parseFactor(): Factor {
    const at = this.pos;
    const c = this.peek();
    if (c === undefined || isSpace(c) || CLOSERS.includes(c))
      this.fail("expected a number or pattern", at);
    return factorOf(this.parseTerm());
  }

  private readNumber(): number | undefined {
    const match = /^-?(?:\d+\.?\d*|\.\d+)/.exec(this.text.slice(this.pos));
    if (!match) return undefined;
    this.pos += match[0].length;
    return Number(match[0]);
  }
}

function stackOf(layers: Node[]): Node {
  return layers.length === 1 ? layers[0]! : { type: "stack", layers };
}

function layersOf(node: Node): Node[] {
  return node.type === "stack" ? node.layers : [node];
}

function isNumberStep(step: Step): boolean {
  return (
    step.reps === 1 &&
    step.weight === 1 &&
    step.node.type === "atom" &&
    typeof step.node.value === "number"
  );
}

/** The sequence of whole numbers from one atom to another, either direction. */
function rangeOf(fromNode: Node, toNode: Node): Node {
  const a = fromNode as Extract<Node, { type: "atom" }>;
  const b = toNode as Extract<Node, { type: "atom" }>;
  const lo = a.value as number;
  const hi = b.value as number;
  const dir = hi >= lo ? 1 : -1;
  const steps: Step[] = [];
  for (let v = lo; dir > 0 ? v <= hi : v >= hi; v += dir) {
    steps.push({
      node: { type: "atom", value: v, start: a.start, end: b.end },
      reps: 1,
      weight: 1,
    });
  }
  return { type: "seq", steps };
}

/** A plain number stays a number; anything else becomes a pattern argument. */
function factorOf(node: Node): Factor {
  if (node.type === "atom" && typeof node.value === "number") return node.value;
  if (
    node.type === "seq" &&
    node.steps.length === 1 &&
    stepTotal(node.steps[0]!) === 1
  ) {
    return factorOf(node.steps[0]!.node);
  }
  return node;
}

/** Number of steps a node contributes to a polymeter (the sum of its step weights). */
function stepCount(node: Node): number {
  return node.type === "seq"
    ? node.steps.reduce((sum, s) => sum + stepTotal(s), 0)
    : 1;
}

// ---------------------------------------------------------------------------------------
// Compilation to patterns

/** Options for {@link miniWith}. */
export interface MiniOptions {
  /**
   * What plays on the off-steps of a euclidean rhythm, given the pattern on its hits: for
   * boolean patterns, the negated value makes `"t(3,8)"` true on the hits and false
   * elsewhere. By default off-steps are silent.
   */
  euclidRest?: (hits: Pattern<any>) => Pattern<any>;
}

const NO_OPTIONS: MiniOptions = {};

function compileFactor(
  factor: Factor,
  opts: MiniOptions,
): number | Pattern<unknown> {
  return typeof factor === "number" ? factor : compile(factor, opts);
}

function compile(node: Node, opts: MiniOptions = NO_OPTIONS): Pattern<any> {
  switch (node.type) {
    case "atom":
      return pure(node.value).withLocation(node.start, node.end);
    case "rest":
      return silence;
    case "seq": {
      const steps: [number, Pattern<unknown>][] = [];
      for (const step of node.steps) {
        const pat = compile(step.node, opts);
        const each = stepTotal(step) / step.reps;
        for (let i = 0; i < step.reps; i++) steps.push([each, pat]);
      }
      if (steps.length === 0) return silence;
      const total = steps.reduce((sum, [w]) => sum + w, 0);
      if (steps.length === 1)
        return new Pattern(steps[0]![1].query, fraction(total));
      if (steps.every(([w]) => w === 1))
        return fastcat(...steps.map(([, p]) => p));
      return timecat(...steps);
    }
    case "stack":
      return stack(...node.layers.map((layer) => compile(layer, opts)));
    case "choose": {
      const options = node.options.map((option) => compile(option, opts));
      return chooseInWith(randomSignal(node.seed).segment(1), options);
    }
    case "alt":
      return stack(
        ...node.layers.map((layer) =>
          slow(stepCount(layer), compile(layer, opts)),
        ),
      );
    case "poly": {
      const layers = node.layers.map(
        (layer) => [stepCount(layer), compile(layer, opts)] as const,
      );
      const base =
        node.steps === undefined
          ? layers[0]![0]
          : compileFactor(node.steps, opts);
      return patternify([base], (b) =>
        stack(
          ...layers.map(([count, pat]) =>
            fast(fraction(b as number).div(count), pat),
          ),
        ),
      );
    }
    case "fast":
      return fast(
        compileFactor(node.factor, opts) as number,
        compile(node.node, opts),
      );
    case "slow":
      return slow(
        compileFactor(node.factor, opts) as number,
        compile(node.node, opts),
      );
    case "degrade":
      return degradeByWith(
        randomSignal(node.seed),
        node.amount,
        compile(node.node, opts),
      );
    case "euclid": {
      const [pulses, steps, rotation = 0] = node.args.map((arg) =>
        compileFactor(arg, opts),
      );
      const hits = compile(node.node, opts);
      const onHits = euclidRot(
        pulses as number,
        steps as number,
        rotation as number,
        hits,
      );
      if (!opts.euclidRest) return onHits;
      // Negative pulses select the off-steps.
      const negated =
        typeof pulses === "number"
          ? -pulses
          : (pulses as Pattern<number>).fmap((k) => -k);
      return stack(
        onHits,
        euclidRot(
          negated as number,
          steps as number,
          rotation as number,
          opts.euclidRest(hits),
        ),
      );
    }
    case "colon":
      return compile(node.node, opts)
        .fmap((a) => (b: unknown) => `${String(a)}:${String(b)}`)
        .appLeft(compile(node.tail, opts));
  }
}

// ---------------------------------------------------------------------------------------
// Public API

const cache = new Map<string, Pattern<any>>();
const CACHE_LIMIT = 2000;

/**
 * Parses a mini-notation string into a pattern. `offset` is added to every source
 * location, so callers can make locations absolute within a larger document.
 * Results are cached per string and offset.
 */
export function mini<T = any>(text: string, offset = 0): Pattern<T> {
  // In the editor a quoted string is already a pattern by the time it gets here.
  if (isPattern(text)) return text as unknown as Pattern<T>;
  const key = `${offset}\u0000${text}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const pattern = compile(new Parser(text, offset).parse());
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, pattern);
  return pattern;
}

/** {@link mini} with options (not cached). */
export function miniWith<T = any>(
  text: string,
  offset: number,
  options: MiniOptions,
): Pattern<T> {
  return compile(new Parser(text, offset).parse(), options);
}

/** Throws a MiniNotationError for invalid input; returns nothing otherwise. */
export function checkMini(text: string): void {
  new Parser(text, 0).parse();
}

/** `m` is the short name pasted code sometimes uses. */
export const m = mini;

// ---------------------------------------------------------------------------------------
// String literals of evaluated code

/** The source text of patterns made by `literal`. */
const literals = new WeakMap<Pattern<unknown>, string>();

/**
 * The pattern for a double-quoted or backtick string literal at `offset` in evaluated code
 * (src/pattern/evaluate.ts replaces each literal with a call to this): its mini-notation,
 * with absolute source locations. The literal's text stays readable through `literalText`,
 * so functions that want a plain string (`samples`, `song` titles, `.during()`) still get
 * one. Text that is not valid mini-notation only fails when the pattern is queried.
 */
export function literal<T = any>(text: string, offset = 0): Pattern<T> {
  let pattern: Pattern<T>;
  try {
    pattern = mini<T>(text, offset);
  } catch (error) {
    pattern = new Pattern<T>(() => {
      throw error;
    });
  }
  if (!literals.has(pattern)) {
    literals.set(pattern, text);
    // In string contexts (`${x}`, x + "…") the literal reads as its text again.
    Object.defineProperty(pattern, "toString", {
      value: () => text,
      configurable: true,
    });
  }
  return pattern;
}

/** The text of a string literal turned into a pattern by `literal`, or the string itself. */
export function literalText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value instanceof Pattern) return literals.get(value);
  return undefined;
}

setStringParser((text) => mini(text));
