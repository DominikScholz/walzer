// Runs the code of a song and returns its Program.
//
// A song is a plain JavaScript module that imports from `walzerjs` and ends with
// `export default song(…)`. The editor and the command line have only its text, so this
// runs the text with the language in scope: the `walzerjs` imports and the `export`
// keywords are blanked out (line numbers stay), and every string literal reports where it
// was written (src/core/sites.ts), so the editor can light up the step that is sounding.
//
// The code runs with `new Function`, which is no sandbox: the browser calls this only
// inside the sandboxed compiler worker (web/sandbox.ts). Nothing here touches the DOM or
// the network, so it runs in that worker and in Node alike.

import { parser, type SyntaxNode } from "./javascript-parser.js";
import * as language from "./language.ts";
import { NotationError } from "./notation.ts";
import { takeSamples } from "./samples.ts";
import { markSite, trackingSites } from "./sites.ts";
import type { Program } from "./song.ts";

export interface EvaluateOptions {
  /** Longest accepted source, in characters (default 100 000). */
  maxLength?: number;
}

/** An error in a song's code, with its 1-based line and column when known. */
export class EvaluationError extends Error {
  constructor(
    message: string,
    readonly line?: number,
    readonly column?: number,
    readonly offset?: number,
  ) {
    super(line === undefined ? message : `Line ${line}: ${message}`);
    this.name = "EvaluationError";
  }
}

/** The helper the rewritten code calls for each string literal. */
const SITE = "__walzer_site";
/** The names of the language as one object, for imports that rename them. */
const NAMES = "__walzer_names";

/** `walzerjs` (the npm package) and its subpaths: the modules a song may import. */
export function isWalzerModule(specifier: string): boolean {
  return /^walzerjs(?:\/|$)/.test(specifier);
}

interface Edit {
  from: number;
  to: number;
  text: string;
}

/** `"key": value` in an object literal or a class body. */
function isPropertyKey(node: SyntaxNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.name === "Property" || parent.name === "PropertyDefinition")
    return node.nextSibling?.name === ":" || parent.firstChild === node;
  return parent.name === "MethodDeclaration";
}

/**
 * What a walzerjs import declares besides names that are in scope anyway:
 * `import { sound as drums }` and `import * as walzer`.
 */
function renamedImports(stmt: SyntaxNode, source: string): string {
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  const out: string[] = [];
  const star = stmt.getChild("Star");
  const local = star?.nextSibling?.nextSibling;
  if (star && local?.name === "VariableDefinition")
    out.push(`const ${text(local)} = ${NAMES};`);
  const renamed: string[] = [];
  const group = stmt.getChild("ImportGroup");
  for (let node = group?.firstChild; node; node = node.nextSibling) {
    const as = node.nextSibling;
    const to = as?.nextSibling;
    if (
      node.name === "VariableName" &&
      as?.name === "as" &&
      to?.name === "VariableDefinition"
    )
      renamed.push(`${text(node)}: ${text(to)}`);
  }
  if (renamed.length) out.push(`const { ${renamed.join(", ")} } = ${NAMES};`);
  return out.join(" ");
}

/**
 * The code as the runner executes it: imports and `export` blanked, string literals
 * wrapped. Line breaks are kept, so line numbers match the source. `foreign` lists
 * imports of anything but walzerjs; `edits` are the changes made, in source order.
 */
export function prepare(source: string): {
  code: string;
  foreign: { specifier: string; at: number }[];
  edits: readonly Edit[];
} {
  const tree = parser.parse(source);
  const edits: Edit[] = [];
  const foreign: { specifier: string; at: number }[] = [];
  const blank = (from: number, to: number) =>
    edits.push({
      from,
      to,
      text: source.slice(from, to).replace(/[^\n]/g, " "),
    });

  for (let stmt = tree.topNode.firstChild; stmt; stmt = stmt.nextSibling) {
    if (stmt.name === "ImportDeclaration") {
      const from = stmt.getChild("String");
      const specifier = from ? source.slice(from.from + 1, from.to - 1) : "";
      if (!isWalzerModule(specifier))
        foreign.push({ specifier, at: stmt.from });
      else {
        // The names are in scope already; only renamed ones need a declaration.
        const renamed = renamedImports(stmt, source);
        const lines = source.slice(stmt.from, stmt.to).replace(/[^\n]/g, "");
        if (renamed)
          edits.push({ from: stmt.from, to: stmt.to, text: renamed + lines });
        else blank(stmt.from, stmt.to);
      }
    } else if (stmt.name === "ExportDeclaration") {
      let next = stmt.firstChild?.nextSibling;
      while (next?.name === "LineComment" || next?.name === "BlockComment")
        next = next.nextSibling;
      if (next?.name === "default") blank(stmt.from, next.to);
      else if (next && next.name !== "ExportGroup" && next.name !== "*")
        blank(stmt.from, next.from); // `export const`, `export function`
      else blank(stmt.from, stmt.to); // `export { a, b }`, `export * from`
    }
  }

  const blanked = (node: SyntaxNode) =>
    edits.some((e) => e.from <= node.from && node.to <= e.to);
  const visit = (node: SyntaxNode) => {
    const quoted = node.name === "String";
    const template =
      node.name === "TemplateString" &&
      !node.getChild("Interpolation") &&
      node.parent?.name !== "TaggedTemplateExpression";
    if (quoted || template) {
      const body = source.slice(node.from + 1, node.to - 1);
      // An escape makes the text differ from what was written; such strings are not lit.
      const plain =
        !body.includes("\\") &&
        !isPropertyKey(node) &&
        node.parent?.name !== "ImportDeclaration" &&
        node.parent?.name !== "ExportDeclaration" &&
        !blanked(node);
      if (plain) {
        edits.push({ from: node.from, to: node.from, text: `${SITE}(` });
        edits.push({ from: node.to, to: node.to, text: `,${node.from + 1})` });
      }
      return;
    }
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child);
  };
  visit(tree.topNode);

  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  let code = "";
  let at = 0;
  const made: Edit[] = [];
  for (const edit of edits) {
    if (edit.from < at) continue;
    code += source.slice(at, edit.from) + edit.text;
    at = edit.to;
    made.push(edit);
  }
  return { code: code + source.slice(at), foreign, edits: made };
}

/**
 * The column in the source of a column in the code that ran: the text added in front of
 * it on its line (the calls around strings) is taken off again.
 */
function sourceColumn(
  source: string,
  edits: readonly Edit[],
  line: number,
  column: number,
): number {
  let begin = 0;
  for (let i = 1; i < line; i++) begin = source.indexOf("\n", begin) + 1;
  const newline = source.indexOf("\n", begin);
  const end = newline < 0 ? source.length : newline;
  let added = 0;
  for (const edit of edits) {
    if (edit.from < begin || edit.from > end) continue;
    const growth = edit.text.length - (edit.to - edit.from);
    const at = edit.from - begin + added; // where the edit begins in the line that ran
    if (column - 1 < at) break;
    if (column - 1 < at + edit.text.length) return edit.from - begin + 1;
    added += growth;
  }
  return Math.max(1, column - added);
}

/** The first syntax error in `source`, as an offset. */
function syntaxErrorOffset(source: string): number | undefined {
  let found: number | undefined;
  parser.parse(source).iterate({
    enter(node) {
      if (found !== undefined) return false;
      if (node.type.isError) {
        found = node.from;
        return false;
      }
      return undefined;
    },
  });
  return found;
}

/** 1-based line and column of an offset in `source`. */
export function lineColumn(
  source: string,
  offset: number,
): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < offset && i < source.length; i++)
    if (source[i] === "\n") {
      line++;
      start = i + 1;
    }
  return { line, column: offset - start + 1 };
}

function stackPosition(
  error: unknown,
): { line: number; column: number } | undefined {
  const stack = error instanceof Error ? String(error.stack ?? "") : "";
  const m = /<anonymous>:(\d+):(\d+)/.exec(stack);
  return m ? { line: Number(m[1]), column: Number(m[2]) } : undefined;
}

/** Lines the Function constructor adds before the body. */
let headerLines: number | undefined;
function functionHeaderLines(): number {
  if (headerLines !== undefined) return headerLines;
  try {
    new Function('"use strict";{\nthrow new Error("x")\n}')();
  } catch (error) {
    const line = stackPosition(error)?.line;
    headerLines = line === undefined ? 0 : line - 1;
  }
  return headerLines ?? 0;
}

function runtimeError(
  error: unknown,
  source: string,
  edits: readonly Edit[],
): EvaluationError {
  if (error instanceof EvaluationError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof NotationError && error.offset !== undefined) {
    const where = lineColumn(source, error.offset);
    return new EvaluationError(message, where.line, where.column, error.offset);
  }
  const position = stackPosition(error);
  if (position) {
    const line = position.line - functionHeaderLines();
    if (line >= 1 && line <= source.split("\n").length)
      return new EvaluationError(
        message,
        line,
        sourceColumn(source, edits, line, position.column),
      );
  }
  return new EvaluationError(message);
}

/** Runs a song's code and returns its Program. Throws EvaluationError. */
export function evaluate(
  source: string,
  options: EvaluateOptions = {},
): Program {
  const maxLength = options.maxLength ?? 100_000;
  if (source.length > maxLength)
    throw new EvaluationError(
      `The code exceeds ${maxLength.toLocaleString("en")} characters.`,
    );
  const { code, foreign, edits } = prepare(source);
  if (foreign.length) {
    const { specifier, at } = foreign[0]!;
    const where = lineColumn(source, at);
    throw new EvaluationError(
      `Only walzerjs can be imported here, not "${specifier}".`,
      where.line,
      where.column,
      at,
    );
  }
  let program: Program | undefined;
  let calls = 0;
  const names: Record<string, unknown> = {
    ...language,
    song: (...args: Parameters<typeof language.song>) => {
      if (++calls > 1)
        throw new Error("A file holds one song: call song() once.");
      return (program = language.song(...args));
    },
  };
  const scope = { ...names, [SITE]: markSite, [NAMES]: names };
  let run: (...args: unknown[]) => unknown;
  try {
    // The block lets a song declare its own `rest` (or any name) over a built-in one.
    run = new Function(
      ...Object.keys(scope),
      `"use strict";{\n${code}\n}`,
    ) as typeof run;
  } catch (error) {
    const offset = syntaxErrorOffset(source);
    const where = offset === undefined ? undefined : lineColumn(source, offset);
    throw new EvaluationError(
      error instanceof Error ? error.message : String(error),
      where?.line,
      where?.column,
      offset,
    );
  }
  takeSamples();
  try {
    trackingSites(() => run(...Object.values(scope)));
  } catch (error) {
    throw runtimeError(error, source, edits);
  } finally {
    takeSamples();
  }
  if (!program)
    throw new EvaluationError(
      "The song is missing: end with export default song(options, { kick, bass }).",
    );
  program.source = source;
  return program;
}
