// Shared by tests/pattern-golden.test.ts: evaluates a golden case's expression and turns
// haps into comparable lines.

import * as api from "../src/pattern/index.ts";

const names = Object.keys(api);
const values = names.map((name) => (api as Record<string, unknown>)[name]);

/**
 * Evaluates an expression with the pattern API in scope. Double-quoted strings are
 * mini-notation; with `plainQuotes`, single-quoted strings are plain values (`pure`).
 */
export function evaluateCase(code: string, plainQuotes = false): api.Pattern {
  const strings = plainQuotes
    ? /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g
    : /"((?:[^"\\]|\\.)*)"()/g;
  const source = code.replace(
    strings,
    (_, mini: string | undefined, plain: string | undefined) =>
      mini !== undefined ? `mini("${mini}")` : `pure('${plain}')`,
  );
  const fn = new Function(...names, `"use strict"; return (${source});`);
  return api.reify(fn(...values));
}

/** JSON with sorted keys and numbers rounded to 1e-9. */
function canonical(value: unknown): string {
  if (typeof value === "number") return String(Math.round(value * 1e9) / 1e9);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null)
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

type Span = { begin: unknown; end: unknown };

/** One line per hap, `part | whole | value`, sorted by the part's start and end. */
export function hapKeys(
  haps: readonly { whole?: Span | null; part: Span; value: unknown }[],
): string[] {
  const at = (s: string) => s.split(" ").map((f) => eval(f) as number);
  return haps
    .map((hap) => {
      const part = `${hap.part.begin} ${hap.part.end}`;
      const whole = hap.whole ? `${hap.whole.begin} ${hap.whole.end}` : "-";
      return {
        key: `${part} | ${whole} | ${canonical(hap.value)}`,
        p: at(part),
      };
    })
    .sort(
      (a, b) =>
        a.p[0]! - b.p[0]! ||
        a.p[1]! - b.p[1]! ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
    .map((x) => x.key);
}
