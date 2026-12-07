// Pasted code that names Dirt-Samples or drum machines pack sounds plays them only once it
// loads the pack (src/score/samples.ts). The editor then adds the loading line itself, at
// the top of the program and with a comment on the licence, as one undoable change: a
// `samples('github:…')` call.

import { optInLine, type GatedPack } from "../score/opt-in.ts";

export interface OptInEdit {
  from: number;
  to: number;
  insert: string;
}

/**
 * `import { … } from "walzerjs"` or `import * as w from "walzerjs"` at the start of a line, up
 * to its closing quote and optional semicolon.
 */
const WALZER_IMPORT =
  /^import\s*(?:\{([^}]*)\}|\*\s*as\s+([A-Za-z_$][\w$]*))\s*from\s*(["'])walzerjs\3[ \t]*;?/m;

/**
 * The edits that make `source` load the opt-in `packs`, which the compiler reported the
 * program needs (`needsOptIn`): one line per pack. In a module that imports from walzerjs,
 * the lines follow that import declaration, which gains `samples` unless it has it (an
 * alias or a namespace import is used as it is); otherwise they open the program.
 */
export function optInEdits(
  source: string,
  packs: readonly GatedPack[],
): OptInEdit[] {
  const missing = [...new Set(packs)];
  if (!missing.length) return [];
  const imported = WALZER_IMPORT.exec(source);
  if (!imported)
    return [
      {
        from: 0,
        to: 0,
        insert: missing.map((pack) => optInLine(pack) + "\n").join(""),
      },
    ];
  const edits: OptInEdit[] = [];
  let callee = "samples";
  if (imported[2]) callee = `${imported[2]}.samples`;
  else {
    const names = imported[1]!;
    const alias = /\bsamples\s+as\s+([A-Za-z_$][\w$]*)/.exec(names);
    if (alias) callee = alias[1]!;
    else if (!/\bsamples\b/.test(names)) {
      const brace = imported.index + imported[0].indexOf("{") + 1;
      const multiline = source[brace] === "\n";
      edits.push({
        from: brace,
        to: brace,
        insert: multiline ? "\n  samples," : " samples,",
      });
    }
  }
  const lines = missing.map((pack) => optInLine(pack, callee));
  const end = imported.index + imported[0].length;
  const newline = source.indexOf("\n", end);
  const lineEnd = newline < 0 ? source.length : newline;
  const rest = source.slice(end, lineEnd);
  if (/^\s*(\/\/.*)?$/.test(rest))
    // Nothing else on the import's line (or only a comment): the lines follow it.
    edits.push({ from: lineEnd, to: lineEnd, insert: `\n${lines.join("\n")}` });
  else {
    // More code on the same line: the lines go between the import and that code.
    const spaces = /^[ \t]*/.exec(rest)![0].length;
    edits.push({
      from: end,
      to: end + spaces,
      insert: `\n${lines.join("\n")}\n`,
    });
  }
  return edits;
}

/** The text with the edits applied (for tests and previews). */
export function applyOptIn(source: string, edits: readonly OptInEdit[]) {
  let out = "",
    at = 0;
  for (const edit of edits) {
    out += source.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return out + source.slice(at);
}
