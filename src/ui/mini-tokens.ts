// Tokens of mini-notation, for the editor's colors and hover help. The lexer follows the
// grammar of src/pattern/mini.ts (the parser that plays the strings) closely enough to
// point at each symbol; it never decides what plays, so an invalid string still gets
// colored as far as it reads.

export type TokenType =
  /** `[` `]` `<` `>` `{` `}` */
  | "open"
  | "close"
  /** `,` between layers */
  | "layer"
  /** `|` between random alternatives */
  | "choice"
  /** `.` between groups */
  | "group"
  /** `..` between the ends of a numeric range */
  | "range"
  /** `_`: lengthens the step before it */
  | "elongate"
  /** `~` or `-` */
  | "rest"
  /** `!` or `!3` */
  | "replicate"
  /** `@3` */
  | "weight"
  /** `?` or `?0.3` */
  | "degrade"
  /** `*2`, or `*` before a bracketed factor */
  | "fast"
  /** `/2`, or `/` before a bracketed factor */
  | "slow"
  /** `%4`, or `%` before a bracketed factor */
  | "steps"
  /** `(`, `)` and the `,` between euclid arguments */
  | "euclid"
  /** a word or number: a value */
  | "atom";

export interface MiniToken {
  type: TokenType;
  text: string;
  /** Offsets inside the string body (without quotes). */
  from: number;
  to: number;
}

const ATOM = /[A-Za-z0-9_.#:^'\-]/;
const SPACE = /\s/;
const CLOSERS = ",|])}>";
const boundary = (c: string | undefined) =>
  c === undefined ||
  SPACE.test(c) ||
  CLOSERS.includes(c) ||
  c === "[" ||
  c === "<" ||
  c === "{";
const NUMBER = /^(?:-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i;

/** Splits a mini-notation string into tokens; unknown characters are skipped. */
export function miniTokens(body: string): MiniToken[] {
  const out: MiniToken[] = [];
  let euclid = 0;
  let i = 0;
  const push = (type: TokenType, from: number, to: number) => {
    out.push({ type, text: body.slice(from, to), from, to });
    i = to;
  };
  while (i < body.length) {
    const c = body[i]!;
    if (SPACE.test(c)) {
      i++;
      continue;
    }
    if ("[<{".includes(c)) push("open", i, i + 1);
    else if ("]>}".includes(c)) push("close", i, i + 1);
    else if (c === "(") {
      euclid++;
      push("euclid", i, i + 1);
    } else if (c === ")") {
      euclid = Math.max(0, euclid - 1);
      push("euclid", i, i + 1);
    } else if (c === ",") push(euclid ? "euclid" : "layer", i, i + 1);
    else if (c === "|") push("choice", i, i + 1);
    else if (c === "~" && !ATOM.test(body[i + 1] ?? " "))
      push("rest", i, i + 1);
    else if ("!@?*/%".includes(c)) {
      const number = NUMBER.exec(body.slice(i + 1))?.[0] ?? "";
      const type: TokenType =
        c === "!"
          ? "replicate"
          : c === "@"
            ? "weight"
            : c === "?"
              ? "degrade"
              : c === "*"
                ? "fast"
                : c === "/"
                  ? "slow"
                  : "steps";
      push(
        type,
        i,
        i + 1 + (number.startsWith("-") && c !== "@" ? 0 : number.length),
      );
    } else if (ATOM.test(c)) {
      let j = i;
      while (j < body.length && ATOM.test(body[j]!)) {
        // Stop before ":" when a bracketed pattern follows (bd:<1 2>).
        if (body[j] === ":" && "<[{".includes(body[j + 1] ?? " ")) break;
        j++;
      }
      const word = body.slice(i, j);
      const alone = boundary(body[j]);
      if (word === "." && alone) push("group", i, j);
      else if (word === ".." && alone) push("range", i, j);
      else if (word === "_" && alone) push("elongate", i, j);
      else if (word === "-" && alone) push("rest", i, j);
      else push("atom", i, j);
      if (body[j] === ":") {
        // bd:<1 2>: the colon glues the value to the pattern after it.
        out[out.length - 1]!.to = j + 1;
        out[out.length - 1]!.text = body.slice(i, j + 1);
        i = j + 1;
      }
    } else i++;
  }
  return out;
}

/** The token at `offset` of `body`, if any. */
export function miniTokenAt(
  body: string,
  offset: number,
): MiniToken | undefined {
  return miniTokens(body).find((t) => offset >= t.from && offset < t.to);
}

/**
 * The bracketed text that starts at `from` (`<2 4>` after `*`), or undefined when no
 * bracket opens there.
 */
export function bracketAt(body: string, from: number): string | undefined {
  const open = body[from];
  if (!open || !"[<{(".includes(open)) return;
  let depth = 0;
  for (let i = from; i < body.length; i++) {
    if ("[<{(".includes(body[i]!)) depth++;
    else if ("]>})".includes(body[i]!) && --depth === 0)
      return body.slice(from, i + 1);
  }
}
