// The sample sources a program's text loads, read without evaluating it: the editor's help
// and the paste handler use this. JavaScript loads sources with `samples('…')` calls;
// calls inside comments and strings do not count.

/**
 * The string arguments of `samples(…)` calls in JavaScript, outside comments and strings.
 * Calls through an alias (`import { samples as load }`) or a namespace (`w.samples(…)`)
 * count too.
 */
export function jsSampleSpecs(source: string): string[] {
  const code = blankComments(source);
  const callees = new Set(["samples"]);
  for (const [, alias] of code.matchAll(/\bsamples\s+as\s+([A-Za-z_$][\w$]*)/g))
    callees.add(alias!);
  const specs: string[] = [];
  const call = /([A-Za-z_$][\w$]*)\s*\(\s*(["'`])/g;
  for (const m of code.matchAll(call)) {
    if (!callees.has(m[1]!) || insideString(code, m.index)) continue;
    const quote = m[2]!;
    const start = m.index + m[0].length;
    const end = code.indexOf(quote, start);
    const value = end < 0 ? "" : code.slice(start, end);
    if (value && !/[\n\\]|\$\{/.test(value)) specs.push(value);
  }
  return specs;
}

/** The source with JavaScript comments replaced by spaces (strings kept as they are). */
function blankComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) {
        if (source[j] === "\\") j++;
        else if (c !== "`" && source[j] === "\n") break;
        j++;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** True when offset `at` of comment-free code lies inside a string literal. */
function insideString(code: string, at: number): boolean {
  let quote: string | undefined;
  for (let i = 0; i < at; i++) {
    const c = code[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote || (quote !== "`" && c === "\n")) quote = undefined;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
  }
  return quote !== undefined;
}
