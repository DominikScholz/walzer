// Tokens of a notation string, for the editor's colors and hover help. The lexer follows
// the grammar of src/core/notation.ts (the reader that plays the strings) closely enough
// to point at each symbol; it never decides what plays, so an invalid string still gets
// colored as far as it reads.

export type TokenType =
  /** `[` `]` `<` `>` */
  | "open"
  | "close"
  /** `,` between steps that play together */
  | "layer"
  /** `|` between random alternatives */
  | "choice"
  /** `_`: lengthens the step before it */
  | "hold"
  /** `~`, `-` or `.` */
  | "rest"
  /** `!` or `!3` */
  | "replicate"
  /** `@3` */
  | "weight"
  /** `?` or `?0.3` */
  | "maybe"
  /** `*2` */
  | "fast"
  /** `/2` */
  | "slow"
  /** `%8` after a group */
  | "steps"
  /** `(`, `)` and everything between them: the numbers of a rhythm `(3,8)` */
  | "rhythm"
  /** a word or number: a value */
  | "atom";

export interface MiniToken {
  type: TokenType;
  text: string;
  /** Offsets inside the string body (without quotes). */
  from: number;
  to: number;
}

const PLAIN = /[^\s[\]<>,|*/@!?%()]/;
const SPACE = /\s/;
const NUMBER = /^(?:\d+\.?\d*|\.\d+)/;
const MODIFIERS: Record<string, TokenType> = {
  "!": "replicate",
  "@": "weight",
  "?": "maybe",
  "*": "fast",
  "/": "slow",
  "%": "steps",
};

/** Splits a notation string into tokens; unknown characters are skipped. */
export function miniTokens(body: string): MiniToken[] {
  const out: MiniToken[] = [];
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
    if (c === "[" || c === "<") push("open", i, i + 1);
    else if (c === "]" || c === ">") push("close", i, i + 1);
    else if (c === "(") {
      const close = body.indexOf(")", i);
      push("rhythm", i, close < 0 ? body.length : close + 1);
    } else if (c === ")") i++;
    else if (c === ",") push("layer", i, i + 1);
    else if (c === "|") push("choice", i, i + 1);
    // A slash before a capital note letter belongs to a chord symbol: D/F#.
    else if (
      c === "/" &&
      /[A-G]/.test(body[i + 1] ?? "") &&
      out.at(-1)?.to === i
    ) {
      let j = i + 1;
      while (j < body.length && PLAIN.test(body[j]!)) j++;
      const last = out[out.length - 1]!;
      last.to = j;
      last.text = body.slice(last.from, j);
      i = j;
    } else if (c in MODIFIERS) {
      const number = NUMBER.exec(body.slice(i + 1))?.[0] ?? "";
      push(MODIFIERS[c]!, i, i + 1 + number.length);
    } else {
      let j = i;
      while (j < body.length && PLAIN.test(body[j]!)) j++;
      const word = body.slice(i, j);
      if (word === "~" || word === "-" || word === ".") push("rest", i, j);
      else if (word === "_") push("hold", i, j);
      else push("atom", i, j);
    }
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
