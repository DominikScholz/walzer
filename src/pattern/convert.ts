// Two ways to write the same song, and the conversion between them.
//
// In the label style every top-level label is a track, and the editor runs the
// code through its own transpiler (src/pattern/evaluate.ts).
//
//   setcpm(104 / 4);
//   kick: s("bd*4");
//   keys: chord("<Cm7 Ab^7>").voicing().s("keys").intensity(0.5);
//   song({ title: "Eight bars", bars: 8 });
//
// The module style is plain JavaScript that runs anywhere once `walzerjs` is installed:
// tracks are constants, and `song()` lists them, grouped by the intensity they enter at.
//
//   import { chord, s, setcpm, song } from "walzerjs";
//
//   setcpm(104 / 4);
//   const kick = s("bd*4");
//   const keys = chord("<Cm7 Ab^7>").voicing().s("keys");
//   export default song({ title: "Eight bars", bars: 8 }, { kick, 0.5: { keys } });
//
// Both play the same: the same tracks, settings and notes. `song()` lists the tracks that
// always play before the groups, but the editor shows a module's lanes in the order of the
// code (labelPlaces), so both styles show the same lanes. Comments
// and every other statement are kept as written, so converting there and back returns
// the original code. The module reads the code with @lezer/javascript and never runs it.

import { parser, type SyntaxNode } from "./javascript-parser.js";

export type CodeStyle = "labels" | "module";

export interface ConvertOptions {
  /** The module the converted song imports from (default "walzerjs"). */
  from?: string;
}

/** Code the conversion cannot rewrite faithfully; the message says what to change. */
export class ConvertError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConvertError";
  }
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const THRESHOLD = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/** Calls that set up the song rather than make a pattern. */
const SONG_WIDE = new Set([
  "setcps",
  "setCps",
  "setcpm",
  "setCpm",
  "samples",
  "soundAlias",
  "aliasBank",
  "all",
  "each",
  "hush",
  "setMaxPolyphony",
  "setGainCurve",
  "register",
  "song",
]);

/** Names a song uses without importing them: JavaScript's own globals. */
const BUILTINS = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Date",
  "Error",
  "Infinity",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "Reflect",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "TypeError",
  "WeakMap",
  "WeakSet",
  "console",
  "decodeURIComponent",
  "encodeURIComponent",
  "globalThis",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "structuredClone",
  "undefined",
]);

/** Which style the code is written in: a module once it imports walzerjs or lists tracks in song(). */
export function codeStyle(source: string): CodeStyle {
  const code = new Code(source);
  return code.imports.length ||
    code.foreign.length ||
    code.exports.length ||
    code.song?.tracks
    ? "module"
    : "labels";
}

/** Label style → module style. Code already in the module style is returned unchanged. */
export function toModule(source: string, options: ConvertOptions = {}): string {
  return apply(source, moduleEdits(source, options));
}

/** Module style → label style. Code already in the label style is returned unchanged. */
export function toLabels(source: string, options: ConvertOptions = {}): string {
  return apply(source, labelEdits(source, options));
}

/**
 * Where the label style writes each track a module lists in `song()`, as a source offset: a
 * track whose constant only `song()` uses is written where that constant is, the others at
 * `song()`. The editor shows a module's lanes in this order, as the label style does.
 */
export function labelPlaces(source: string): Map<string, number> {
  const code = new Code(source);
  const song = code.song;
  if (!song?.tracks) return new Map();
  const uses = code.uses();
  return new Map(
    trackEntries(code, song.tracks).map(({ key, value }) => [
      key,
      ownConstant(code, uses, value)?.statement.from ?? song.statement.from,
    ]),
  );
}

/** The changes `toModule` makes, in order, for an editor to apply as one step. */
export function moduleEdits(
  source: string,
  options: ConvertOptions = {},
): SourceEdit[] {
  const code = new Code(source);
  code.checkSyntax();
  if (codeStyle(source) === "module") return [];
  const song = code.song;

  const used = code.names();
  const declared = code.declared();
  const taken = new Set([...used, ...declared]);
  const edits: Edit[] = [];
  const always: Entry[] = [];
  const groups = new Map<string, Entry[]>();
  let anonymous = 0,
    muted = 0;

  // Without labels or .p(), the last pattern plays as `main`: it becomes that track.
  const labels = [...code.labels];
  if (!labels.length && !/\.(?:p|q|play)\s*\(/.test(source)) {
    const last = code.lastPattern();
    if (last)
      labels.push({ name: "main", statement: last, expr: last.firstChild! });
  }

  for (const label of labels) {
    let name = label.name;
    if (name === "$") name = `$${++anonymous}`;
    else if (name === "_$") name = `_$${++muted}`;
    // A label is no variable, so its name may already name one: `piano: piano(…)`.
    let id = name;
    if (taken.has(id) || !IDENTIFIER.test(id)) {
      let n = 1;
      id = `${name}Track`;
      while (taken.has(id)) id = `${name}Track${++n}`;
    }
    taken.add(id);
    const { value, threshold } = withoutIntensity(code, label.expr);
    edits.push({
      from: label.statement.from,
      to: label.expr.from,
      insert: `const ${id} = `,
    });
    if (value !== label.expr)
      edits.push({ from: value.to, to: label.expr.to, insert: "" });
    const entry = { key: name, id };
    if (threshold === undefined) always.push(entry);
    else {
      const list = groups.get(threshold) ?? [];
      list.push(entry);
      groups.set(threshold, list);
    }
  }

  const tracks = songTracks(always, groups);
  const settings = song ? code.slice(song.options) || "{}" : "{}";
  const call = songStatement(settings, tracks);
  const last = code.statements[code.statements.length - 1];
  if (song && song.statement === last)
    edits.push({
      from: song.statement.from,
      to: song.statement.to,
      insert: call,
    });
  else {
    if (song) edits.push(code.removal(song.statement));
    edits.push({
      from: source.trimEnd().length,
      to: source.length,
      insert: `\n\n${call}\n`,
    });
  }

  // A string the code calls a method on is a pattern only to the editor's transpiler;
  // plain JavaScript needs it parsed: `"0 7".add(…)` → `m("0 7").add(…)`.
  const wrap = declared.has("m") ? "mini" : "m";
  if (declared.has(wrap))
    throw new ConvertError("Rename your own m or mini to convert.");
  let wrapped = false;
  code.tree.iterate({
    enter: (ref) => {
      if (!isPatternString(code, ref.node)) return undefined;
      const parent = ref.node.parent;
      if (
        parent?.name === "MemberExpression" &&
        parent.firstChild?.from === ref.from
      ) {
        edits.push(
          { from: ref.from, to: ref.from, insert: `${wrap}(` },
          { from: ref.to, to: ref.to, insert: ")" },
        );
        wrapped = true;
      }
      return false;
    },
  });

  const names = [...used].filter(
    (name) => !declared.has(name) && !BUILTINS.has(name),
  );
  for (const name of ["song", ...(wrapped ? [wrap] : [])])
    if (!names.includes(name)) names.push(name);
  names.sort((a, b) => a.localeCompare(b));
  const at = code.headerEnd();
  edits.push({
    from: at,
    to: at,
    insert: `${importLine(names, options.from ?? "walzerjs")}\n\n`,
  });
  return sorted(edits);
}

/** The changes `toLabels` makes, in order, for an editor to apply as one step. */
export function labelEdits(
  source: string,
  options: ConvertOptions = {},
): SourceEdit[] {
  const code = new Code(source, options.from);
  code.checkSyntax();
  if (codeStyle(source) === "labels") return [];
  if (code.foreign.length)
    throw new ConvertError(
      "The label style can only import from walzerjs; move other imports into your app.",
    );
  const edits: Edit[] = code.imports.map((node) => code.importRemoval(node));
  const song = code.song;
  if (!song) {
    for (const node of code.exports) edits.push(code.unexport(node));
    return sorted(edits);
  }
  for (const node of code.exports)
    if (node !== song.statement) edits.push(code.unexport(node));

  const added: string[] = [];
  const uses = code.uses();
  const entries = song.tracks ? trackEntries(code, song.tracks) : [];
  for (const { key, value, threshold } of entries) {
    const suffix = threshold === undefined ? "" : `.intensity(${threshold})`;
    const name = /^\$\d+$/.test(key) ? "$" : /^_\$\d*$/.test(key) ? "_$" : key;
    const labeled = IDENTIFIER.test(name);
    const prefix = labeled ? `${name}: ` : "";
    const after = labeled ? suffix : `${suffix}.p(${JSON.stringify(name)})`;
    const constant = ownConstant(code, uses, value);
    if (constant) {
      edits.push(
        {
          from: constant.statement.from,
          to: constant.value.from,
          insert: prefix,
        },
        { from: constant.value.to, to: constant.value.to, insert: after },
      );
      continue;
    }
    added.push(`${prefix}${code.slice(value)}${after};`);
  }

  // `m("0 7").add(…)` → `"0 7".add(…)`: the editor reads such strings as patterns itself.
  const local = code.declared();
  code.tree.iterate({
    enter: (ref) => {
      if (ref.from >= song.statement.from && ref.to <= song.statement.to)
        return false;
      if (ref.name !== "CallExpression") return undefined;
      const call = ref.node,
        callee = call.firstChild,
        list = call.getChild("ArgList"),
        name = code.slice(callee);
      const args = list?.getChildren("String").length
        ? list.getChildren("String")
        : (list?.getChildren("TemplateString") ?? []);
      const arg = args[0];
      if (
        callee?.name !== "VariableName" ||
        !["m", "mini"].includes(name) ||
        local.has(name) ||
        !arg ||
        args.length !== 1 ||
        arg.prevSibling?.name !== "(" ||
        arg.nextSibling?.name !== ")" ||
        !isPatternString(code, arg) ||
        call.parent?.name !== "MemberExpression" ||
        call.parent.firstChild?.from !== call.from
      )
        return undefined;
      edits.push(
        { from: call.from, to: arg.from, insert: "" },
        { from: arg.to, to: call.to, insert: "" },
      );
      return false;
    },
  });

  const settings = code.slice(song.options).replace(/\s+/g, "");
  const keep =
    song.options && settings !== "{}"
      ? `song(${code.slice(song.options)});`
      : undefined;
  const replacement = [...added, ...(keep ? [keep] : [])].join("\n");
  edits.push(
    replacement
      ? {
          from: song.statement.from,
          to: song.statement.to,
          insert: replacement,
        }
      : code.removal(song.statement),
  );
  return sorted(edits);
}

// ---------------------------------------------------------------------------------------

/** A text replacement, in CodeMirror's change format. */
export interface SourceEdit {
  from: number;
  to: number;
  insert: string;
}
type Edit = SourceEdit;

interface Entry {
  key: string;
  id: string;
}

interface SongCall {
  statement: SyntaxNode;
  options?: SyntaxNode;
  tracks?: SyntaxNode;
}

class Code {
  readonly tree;
  readonly statements: SyntaxNode[] = [];
  readonly labels: { name: string; statement: SyntaxNode; expr: SyntaxNode }[] =
    [];
  /** Imports of walzerjs (or the module the song was converted for). */
  readonly imports: SyntaxNode[] = [];
  readonly foreign: SyntaxNode[] = [];
  readonly exports: SyntaxNode[] = [];
  song?: SongCall;

  constructor(
    readonly text: string,
    from?: string,
  ) {
    this.tree = parser.parse(text);
    for (
      let stmt = this.tree.topNode.firstChild;
      stmt;
      stmt = stmt.nextSibling
    ) {
      if (/Comment$/.test(stmt.name)) continue;
      this.statements.push(stmt);
      if (stmt.name === "LabeledStatement") {
        const label = stmt.getChild("Label");
        const body = stmt.lastChild;
        const expr =
          body?.name === "ExpressionStatement" ? body.firstChild : null;
        if (label && expr)
          this.labels.push({ name: this.slice(label), statement: stmt, expr });
      } else if (stmt.name === "ImportDeclaration") {
        const string = stmt.getChild("String");
        const specifier = this.slice(string).slice(1, -1);
        if (/^walzerjs(?:\/|$)/.test(specifier) || specifier === from)
          this.imports.push(stmt);
        else this.foreign.push(stmt);
      } else if (stmt.name === "ExportDeclaration") this.exports.push(stmt);
      if (!this.song) {
        const call = this.songCall(stmt);
        if (call)
          this.song = {
            statement: stmt,
            ...(call.args[0] ? { options: call.args[0] } : {}),
            ...(call.args[1] ? { tracks: call.args[1] } : {}),
          };
      }
    }
  }

  slice(node: SyntaxNode | null | undefined) {
    return node ? this.text.slice(node.from, node.to) : "";
  }

  checkSyntax() {
    let at: number | undefined;
    this.tree.iterate({
      enter: (node) => {
        if (at !== undefined) return false;
        if (node.type.isError) at = node.from;
        return undefined;
      },
    });
    if (at !== undefined) {
      const line = this.text.slice(0, at).split("\n").length;
      throw new ConvertError(`Line ${line} has a syntax error; fix it first.`);
    }
  }

  /** The last statement that is an expression and no song-wide call: a pattern, presumably. */
  lastPattern(): SyntaxNode | undefined {
    for (let i = this.statements.length - 1; i >= 0; i--) {
      const stmt = this.statements[i]!;
      if (stmt.name !== "ExpressionStatement" || !stmt.firstChild) continue;
      const expr = stmt.firstChild;
      const callee = expr.name === "CallExpression" ? expr.firstChild : null;
      if (callee?.name === "VariableName" && SONG_WIDE.has(this.slice(callee)))
        continue;
      return stmt;
    }
    return undefined;
  }

  /** Every name read in the code. */
  names(): Set<string> {
    return new Set(this.uses().keys());
  }

  /** How often each name is read. */
  uses(): Map<string, number> {
    const uses = new Map<string, number>();
    this.tree.iterate({
      enter: (ref) => {
        let name: string | undefined;
        if (ref.name === "VariableName") name = this.slice(ref.node);
        // `{ kick }` in an object reads `kick`.
        else if (
          ref.name === "PropertyDefinition" &&
          ref.node.parent?.name === "Property" &&
          !ref.node.nextSibling
        )
          name = this.slice(ref.node);
        if (name) uses.set(name, (uses.get(name) ?? 0) + 1);
      },
    });
    return uses;
  }

  /** Every name the code declares, at any depth (parameters included; imports not). */
  declared(): Set<string> {
    const names = new Set<string>();
    this.tree.iterate({
      enter: (ref) => {
        if (ref.name === "ImportDeclaration") return false;
        if (ref.name === "VariableDefinition") names.add(this.slice(ref.node));
        return undefined;
      },
    });
    return names;
  }

  /** `const name = value;` at the top level, as the only declaration of the statement. */
  constant(name: string) {
    for (const stmt of this.statements) {
      const decl =
        stmt.name === "VariableDeclaration"
          ? stmt
          : stmt.name === "ExportDeclaration"
            ? stmt.getChild("VariableDeclaration")
            : null;
      if (!decl || decl.firstChild?.name !== "const") continue;
      const defs = decl.getChildren("VariableDefinition");
      if (defs.length !== 1 || this.slice(defs[0]) !== name) continue;
      const equals = defs[0]!.nextSibling;
      const value = equals?.name === "Equals" ? equals.nextSibling : null;
      if (value) return { name, statement: stmt, value };
    }
    return undefined;
  }

  /** Where the import goes: after the comments that open the file, before the code. */
  headerEnd(): number {
    const first = this.statements[0];
    if (!first) return this.text.length;
    // Comments right above the first statement describe it, so the import goes above
    // them; unless they open the file, which makes them its header.
    let at = first.from;
    for (let node = first.prevSibling; node && /Comment$/.test(node.name);) {
      if (/\n[ \t]*\n/.test(this.text.slice(node.to, at))) break;
      at = node.from;
      node = node.prevSibling;
    }
    return /\S/.test(this.text.slice(0, at)) ? at : first.from;
  }

  /** Removes an import line and the blank line the conversion put after it. */
  importRemoval(node: SyntaxNode): Edit {
    const rest = /^[ \t]*\n(?:[ \t]*\n)?/.exec(this.text.slice(node.to));
    return {
      from: node.from,
      to: node.to + (rest?.[0].length ?? 0),
      insert: "",
    };
  }

  /** The `song(…)` call a top-level statement makes, alone or as `export default`. */
  songCall(stmt: SyntaxNode) {
    let expr: SyntaxNode | null = null;
    if (stmt.name === "ExpressionStatement") expr = stmt.firstChild;
    else if (stmt.name === "ExportDeclaration") {
      const next = stmt.firstChild?.nextSibling;
      if (next?.name === "default") expr = next.nextSibling;
    }
    if (expr?.name !== "CallExpression") return undefined;
    const callee = expr.firstChild;
    if (callee?.name !== "VariableName" || this.slice(callee) !== "song")
      return undefined;
    const list = expr.getChild("ArgList");
    if (!list) return undefined;
    const args: SyntaxNode[] = [];
    for (let n = list.firstChild; n; n = n.nextSibling)
      if (!["(", ")", ","].includes(n.name) && !/Comment$/.test(n.name))
        args.push(n);
    return { args };
  }

  /** Removes a statement together with its line and one blank line around it. */
  removal(node: SyntaxNode): Edit {
    let from = node.from,
      to = node.to;
    const text = this.text;
    while (to < text.length && /[ \t]/.test(text[to]!)) to++;
    if (text[to] === "\n") to++;
    while (from > 0 && /[ \t]/.test(text[from - 1]!)) from--;
    const blankAfter = /^[ \t]*\n/.exec(text.slice(to));
    const blankBefore = from === 0 || /\n[ \t]*\n$/.test(text.slice(0, from));
    if (blankAfter && blankBefore) to += blankAfter[0].length;
    else if (to >= text.length && blankBefore && from > 0) {
      // The last statement: drop the blank line before it, keep the final newline.
      const before = /\n[ \t]*\n$/.exec(text.slice(0, from))!;
      from -= before[0].length - 1;
    }
    return { from, to, insert: "" };
  }

  /** `export const x` → `const x`; `export default x` → `x`. */
  unexport(node: SyntaxNode): Edit {
    const next = node.firstChild?.nextSibling;
    if (next?.name === "default") {
      const value = next.nextSibling;
      return { from: node.from, to: value ? value.from : next.to, insert: "" };
    }
    if (next && next.name !== "ExportGroup" && next.name !== "*")
      return { from: node.from, to: next.from, insert: "" };
    return this.removal(node);
  }
}

/** A string the editor reads as mini-notation: double quotes or backticks without `${}`. */
function isPatternString(code: Code, node: SyntaxNode): boolean {
  if (node.name === "String") return code.text[node.from] === '"';
  return node.name === "TemplateString" && !node.getChild("Interpolation");
}

/** The expression without a trailing `.intensity(0.5)`, and that threshold. */
function withoutIntensity(code: Code, expr: SyntaxNode) {
  if (expr.name === "CallExpression") {
    const member = expr.firstChild;
    const prop =
      member?.name === "MemberExpression" && member.getChild("PropertyName");
    const list = expr.getChild("ArgList");
    const args = list
      ? list.getChildren("Number").length === 1 &&
        list.firstChild?.nextSibling?.name === "Number" &&
        list.firstChild.nextSibling.nextSibling?.name === ")"
      : false;
    if (prop && code.slice(prop) === "intensity" && args) {
      const value = list!.getChild("Number")!;
      const threshold = code.slice(value);
      const object = member!.firstChild!;
      if (THRESHOLD.test(threshold) && Number(threshold) <= 1)
        return { value: object, threshold };
    }
  }
  return { value: expr, threshold: undefined };
}

/** The entries of song()'s track object, with the intensity group of each. */
/** A constant the song alone uses: it becomes the track's label, where it is written. */
function ownConstant(code: Code, uses: Map<string, number>, value: SyntaxNode) {
  const constant =
    value.name === "VariableName" || value.name === "PropertyDefinition"
      ? code.constant(code.slice(value))
      : undefined;
  return constant && uses.get(constant.name) === 1 ? constant : undefined;
}

function trackEntries(code: Code, tracks: SyntaxNode) {
  if (tracks.name !== "ObjectExpression")
    throw new ConvertError(
      "Write the tracks of song() as an object, { kick, bass, 0.5: { lead } }, to convert.",
    );
  const out: { key: string; value: SyntaxNode; threshold?: string }[] = [];
  const walk = (object: SyntaxNode, threshold?: string) => {
    for (
      let property = object.firstChild;
      property;
      property = property.nextSibling
    ) {
      if (
        ["{", "}", ","].includes(property.name) ||
        /Comment$/.test(property.name)
      )
        continue;
      if (property.name !== "Property")
        throw new ConvertError("Spell out each track of song() to convert.");
      const key = property.firstChild!;
      const value = key.nextSibling?.nextSibling ?? key;
      if (key.name === "Spread" || key.name === "[")
        throw new ConvertError("Spell out each track of song() to convert.");
      const name =
        key.name === "String" ? code.slice(key).slice(1, -1) : code.slice(key);
      if (value.name === "ObjectExpression" && value !== key) {
        if (threshold !== undefined || !THRESHOLD.test(name))
          throw new ConvertError(
            `Intensity group "${name}" must be a number from 0 to 1.`,
          );
        walk(value, name);
      } else
        out.push({ key: name, value, ...(threshold ? { threshold } : {}) });
    }
  };
  walk(tracks);
  return out;
}

function songTracks(always: Entry[], groups: Map<string, Entry[]>): string[] {
  const entry = ({ key, id }: Entry) => (key === id ? key : `${key}: ${id}`);
  return [
    ...always.map(entry),
    ...[...groups]
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(
        ([threshold, list]) =>
          `${threshold}: { ${list.map(entry).join(", ")} }`,
      ),
  ];
}

const WIDTH = 80;

/** `export default song(settings, { … })`, on one line when it fits. */
function songStatement(settings: string, tracks: string[]): string {
  const flat = `export default song(${settings}, { ${tracks.join(", ")} });`;
  if (!tracks.length) return `export default song(${settings}, {});`;
  if (flat.length <= WIDTH && !settings.includes("\n")) return flat;
  return `export default song(${settings}, {\n${tracks.map((t) => `  ${t},\n`).join("")}});`;
}

function importLine(names: string[], from: string): string {
  const line = `import { ${names.join(", ")} } from ${JSON.stringify(from)};`;
  if (line.length <= WIDTH) return line;
  return `import {\n${names.map((n) => `  ${n},\n`).join("")}} from ${JSON.stringify(from)};`;
}

function sorted(edits: Edit[]): Edit[] {
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < edits.length; i++)
    if (edits[i]!.from < edits[i - 1]!.to)
      throw new ConvertError("This code could not be converted.");
  return edits;
}

function apply(source: string, edits: Edit[]): string {
  let out = "",
    at = 0;
  for (const edit of edits) {
    out += source.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return out + source.slice(at);
}
