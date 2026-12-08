// Notation written as JavaScript: seq(0, 2, 4).fast(2) is "[0 2 4]*2". Each builder
// returns a `Notation`, which is exactly the string it stands for, so everything that
// reads notation takes both forms. Use them to compute a pattern in code:
//
//   note(cat(...roots.map((root) => seq(root, root + 7))))
//
// Items are numbers, strings (notation themselves; longer than one step they become a
// group), arrays (sequences), `rest` or other builders.

import { siteOf, type Segment, type Source } from "./sites.ts";

const factor = (value: number, what: string) => {
  if (typeof value !== "number" || !(value > 0) || value > 64)
    throw new Error(`${what} needs a number above 0 and at most 64.`);
  return value;
};

export class Notation implements Source {
  constructor(
    /** One term: a step or a bracketed group, with any `*` or `/`. */
    readonly body: string,
    readonly segments: readonly Segment[] = [],
    /** Relative length in a surrounding sequence (`@`). */
    readonly size = 1,
  ) {}
  get text(): string {
    return this.size === 1 ? this.body : `${this.body}@${this.size}`;
  }
  toString(): string {
    return this.text;
  }
  /** This, `times` as fast: "x*n". */
  fast(times: number): Notation {
    return new Notation(
      `${this.body}*${factor(times, "fast()")}`,
      this.segments,
      this.size,
    );
  }
  /** This, stretched over `times` as long: "x/n". */
  slow(times: number): Notation {
    return new Notation(
      `${this.body}/${factor(times, "slow()")}`,
      this.segments,
      this.size,
    );
  }
  /** This, `n` times as long as its neighbours in a sequence: "x@n". */
  weight(n: number): Notation {
    return new Notation(this.body, this.segments, factor(n, "weight()"));
  }
}

const SINGLE = /^[^\s\[\]<>,|*/@!?%()]+$/;

function item(value: unknown, name: string): Notation {
  if (value instanceof Notation) return value;
  if (Array.isArray(value)) return group("[", " ", "]", value, name);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(`${name}() needs finite numbers.`);
    return new Notation(String(value));
  }
  if (typeof value === "string") {
    if (!value.trim()) throw new Error(`${name}() items cannot be empty.`);
    // Longer than one step, a string becomes a group.
    const wrap = !SINGLE.test(value);
    const from = siteOf(value);
    return new Notation(
      wrap ? `[${value}]` : value,
      from === undefined
        ? []
        : [{ at: wrap ? 1 : 0, length: value.length, from }],
    );
  }
  throw new Error(
    `${name}() items are numbers, strings, arrays or builders such as seq(…).`,
  );
}

function group(
  open: string,
  separator: string,
  close: string,
  values: readonly unknown[],
  name: string,
): Notation {
  if (!values.length) throw new Error(`${name}() needs at least one item.`);
  if (values.length > 2048) throw new Error(`${name}() has too many items.`);
  let body = open;
  const segments: Segment[] = [];
  values.forEach((value, i) => {
    if (i) body += separator;
    const part = item(value, name);
    for (const s of part.segments)
      segments.push({ ...s, at: s.at + body.length });
    body += part.text;
  });
  return new Notation(body + close, segments);
}

/** The items share one step evenly, like "[a b c]"; at the top level, the whole bar. */
export const seq = (...items: unknown[]) => group("[", " ", "]", items, "seq");
/** One item per bar, in turn, like "<a b c>". */
export const cat = (...items: unknown[]) => group("<", " ", ">", items, "cat");
/** The items at the same time, like "[a, b]". */
export const chordOf = (...items: unknown[]) =>
  group("[", ", ", "]", items, "stack");
/** An item that lasts `n` times as long as its neighbours, like "a@n". */
export const weight = (value: unknown, n: number) =>
  item(value, "weight").weight(n);
/** Silence for one step, like "~". */
export const rest = new Notation("~");
