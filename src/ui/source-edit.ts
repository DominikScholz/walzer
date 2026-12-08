// Timeline edits written back into the composition source.
//
// A track is found where the evaluator (src/pattern/evaluate.ts) names it:
//
// - a top-level label, `kick: s("bd*4").gain(0.9)`;
// - `.p("name")` at the end of an expression statement;
// - a key of `song(options, { kick, 0.5: { lead } })`.
//
// `$:` tracks are numbered (`$1`, `$2`, …) by the order they run in, and a song without any
// track plays as `main`; neither has a name in the code to find again, so they are not
// edited from the timeline. Muted labels (`_name:`) make no track.
//
// Edits only touch calls written for the track itself. Settings inherited from a constant
// that other code builds on stay as they are; the track gets an overriding call appended
// instead (`.during()` and `.gain()` replace earlier values, so the last call wins).
// The module reads the code with @lezer/javascript and never runs it.

import { parser } from "@lezer/javascript";
import type { SyntaxNode } from "@lezer/common";

/** A text replacement in the composition source, in CodeMirror's change format. */
export interface SourceChange {
  from: number;
  to: number;
  insert: string;
}
/** Bars [from, to) of the loop, counted from 0. */
export type BarWindow = [number, number];

interface Call {
  name: string;
  prop: SyntaxNode;
  args: SyntaxNode;
  /** Written in another constant that this track builds on; edits must not change it. */
  inherited: boolean;
}

interface Site {
  /** Where an overriding call is appended. */
  end: number;
  /** Written before an appended call: shorthand `{ lead }` becomes `{ lead: lead.gain(…) }`. */
  prefix: string;
  /** Outermost (last applied, so effective) call first. */
  calls: Call[];
}

/** One place in the code that defines a track. */
interface Definition {
  name: string;
  how: "label" | "p" | "song" | "anonymous";
  /** The expression that makes the track's pattern. */
  value: SyntaxNode;
  /** Source ranges colored as the track (its label line, its song() entry). */
  span: [number, number];
  /** `{ kick }` in song(): the key is also the expression. */
  shorthand?: boolean;
}

const args = (list: SyntaxNode) => {
  const out: SyntaxNode[] = [];
  for (let n = list.firstChild; n; n = n.nextSibling)
    if (!["(", ")", ","].includes(n.name)) out.push(n);
  return out;
};

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

class Source {
  private constants = new Map<string, SyntaxNode | null>();
  private declarations = new Map<string, SyntaxNode>();
  private uses = new Map<string, number>();
  readonly definitions: Definition[] = [];

  constructor(readonly text: string) {
    const tree = parser.parse(text);
    let song: SyntaxNode | undefined;
    tree.iterate({
      enter: (ref) => {
        if (ref.name === "VariableDefinition") {
          const node = ref.node,
            name = this.slice(node),
            value =
              node.nextSibling?.name === "Equals"
                ? node.nextSibling.nextSibling
                : null;
          const isConst = node.parent?.firstChild?.name === "const";
          // A second declaration (shadowing, parameters) makes the name ambiguous.
          this.constants.set(
            name,
            this.constants.has(name) || !isConst ? null : value,
          );
          if (node.parent) this.declarations.set(name, node.parent);
        } else if (ref.name === "VariableName") {
          const name = this.slice(ref.node);
          this.uses.set(name, (this.uses.get(name) ?? 0) + 1);
          if (
            name === "song" &&
            ref.node.parent?.name === "CallExpression" &&
            ref.node.parent.firstChild?.from === ref.from &&
            !song
          )
            song = ref.node.parent;
        }
      },
    });
    let anonymous = 0;
    const songAt = song ? this.statementOf(song) : undefined;
    for (let stmt = tree.topNode.firstChild; stmt; stmt = stmt.nextSibling) {
      if (stmt.name === "LabeledStatement") {
        const label = stmt.getChild("Label");
        const body = stmt.lastChild;
        const expr =
          body?.name === "ExpressionStatement" ? body.firstChild : null;
        if (!label || !expr) continue;
        const raw = this.slice(label);
        if (raw.startsWith("_")) continue;
        const span: [number, number] = [stmt.from, stmt.to];
        if (raw === "$")
          this.definitions.push({
            name: `$${++anonymous}`,
            how: "anonymous",
            value: expr,
            span,
          });
        else
          this.definitions.push({ name: raw, how: "label", value: expr, span });
        this.namedCalls(expr, () => `$${++anonymous}`);
      } else if (stmt.name === "ExpressionStatement" && stmt.firstChild) {
        this.namedCalls(stmt.firstChild, () => `$${++anonymous}`);
      }
      if (song && songAt && stmt.from === songAt.from) this.songEntries(song);
    }
  }

  slice(node: SyntaxNode) {
    return this.text.slice(node.from, node.to);
  }

  private statementOf(node: SyntaxNode) {
    let n: SyntaxNode | null = node;
    while (n?.parent && n.parent.name !== "Script") n = n.parent;
    return n ?? undefined;
  }

  /** `.p("name")` and `.play()` calls at the outside of a statement's expression. */
  private namedCalls(expr: SyntaxNode, next: () => string) {
    let node: SyntaxNode | null | undefined = expr;
    for (let depth = 0; node && depth < 64; depth++) {
      if (
        node.name !== "CallExpression" ||
        node.firstChild?.name !== "MemberExpression"
      )
        return;
      const member: SyntaxNode = node.firstChild,
        prop = member.getChild("PropertyName");
      const name = prop && this.slice(prop);
      const object: SyntaxNode | null = member.firstChild;
      if (object && (name === "p" || name === "q")) {
        const first = args(node.getChild("ArgList")!)[0];
        const text = first && this.string(first);
        if (text !== undefined && !text.startsWith("_"))
          this.definitions.push({
            name: text,
            how: "p",
            value: object,
            span: [expr.from, expr.to],
          });
        return;
      }
      if (object && name === "play") {
        this.definitions.push({
          name: next(),
          how: "anonymous",
          value: object,
          span: [expr.from, expr.to],
        });
        return;
      }
      node = object;
    }
  }

  /** Every named track written in song(options, tracks), including intensity groups. */
  private songEntries(song: SyntaxNode) {
    const list = song.getChild("ArgList");
    const tracks = list && this.constant(args(list)[1]);
    if (tracks?.name !== "ObjectExpression") return;
    const walk = (object: SyntaxNode) => {
      for (const property of object.getChildren("Property")) {
        const key = property.firstChild!,
          value = key.nextSibling?.nextSibling;
        const name =
          key.name === "String"
            ? this.slice(key).slice(1, -1)
            : this.slice(key);
        // Shorthand { kick } refers to the constant of the same name.
        if (!value)
          this.definitions.push({
            name,
            how: "song",
            value: key,
            span: [property.from, property.to],
            shorthand: true,
          });
        else if (value.name === "ObjectExpression") walk(value);
        else
          this.definitions.push({
            name,
            how: "song",
            value,
            span: [property.from, property.to],
          });
      }
    };
    walk(tracks);
  }

  constant(node: SyntaxNode | null | undefined): SyntaxNode | undefined {
    while (node?.name === "ParenthesizedExpression")
      node = node.firstChild?.nextSibling;
    if (node?.name !== "VariableName") return node ?? undefined;
    return this.constants.get(this.slice(node)) ?? undefined;
  }

  /**
   * A string written in the code: a literal, a `const` naming one, or a template string
   * whose `${…}` parts each name such a `const` (`` `8-16 ${loud}` ``).
   */
  string(node: SyntaxNode, depth = 0): string | undefined {
    const value = this.constant(node);
    const text = value && this.slice(value);
    if (!value || !text || text.includes("\\") || depth > 8) return;
    if (value.name === "String") return text.slice(1, -1);
    if (value.name !== "TemplateString") return;
    let failed = false;
    const body = text
      .slice(1, -1)
      .replace(/\$\{([^}]*)\}/g, (_, expression: string) => {
        const id = expression.trim(),
          init = /^[A-Za-z_$][\w$]*$/.test(id)
            ? this.constants.get(id)
            : undefined;
        const part = init ? this.string(init, depth + 1) : undefined;
        if (part === undefined) failed = true;
        return part ?? "";
      });
    return failed || body.includes("${") ? undefined : body;
  }

  /** A plain number, also written as a one-number string (`"0.7"`). */
  number(node: SyntaxNode): number | undefined {
    const value = this.constant(node);
    if (!value) return;
    if (value.name === "String" || value.name === "TemplateString") {
      const text = this.string(value)?.trim();
      return text !== undefined && NUMBER.test(text) ? Number(text) : undefined;
    }
    const text = this.slice(value).replace(/\s+/g, "");
    if (!NUMBER.test(text)) return;
    return value.name === "Number" || value.name === "UnaryExpression"
      ? Number(text)
      : undefined;
  }

  /** The `const` a track names directly (`{ lead }`, `lead: lead`, `kick: groove`). */
  definitionOf(value: SyntaxNode) {
    if (value.name !== "VariableName" && value.name !== "PropertyDefinition")
      return;
    const id = this.slice(value),
      init = this.constants.get(id);
    if (init) return { id, declaration: this.declarations.get(id)! };
  }

  /** The definition that plays as `name`: the last one, as in the evaluator. */
  find(name: string): Definition {
    const found = this.definitions.filter((d) => d.name === name).at(-1);
    if (found?.how === "anonymous" || (!found && /^\$\d+$/.test(name)))
      throw new Error(
        `"${name}" is a $: track; they are numbered as they run, so the timeline cannot find it again. Give it a name (drums: …) to edit it here.`,
      );
    if (!found)
      throw new Error(
        name === "main"
          ? 'This song has no named tracks. Write "main: …" (or any name) before the pattern to edit it from the timeline.'
          : `Track "${name}" is not written as a label (${name}: …), .p("${name}") or a song() key, so it cannot be edited from the timeline.`,
      );
    return found;
  }

  site(name: string): Site {
    const definition = this.find(name);
    let own = definition.value,
      prefix = "";
    if (own.name === "VariableName" || own.name === "PropertyDefinition") {
      const id = this.slice(own),
        value = this.constants.get(id);
      if (!value)
        throw new Error(
          `Track "${name}" needs a const definition to be edited from the timeline.`,
        );
      const shorthand = !!definition.shorthand;
      // A constant that other code builds on keeps its value; the track overrides it.
      if ((this.uses.get(id) ?? 0) + (shorthand ? 1 : 0) > 1) {
        if (shorthand) prefix = `: ${id}`;
        return { end: own.to, prefix, calls: this.chain(value, true) };
      }
      own = value;
    }
    return { end: own.to, prefix, calls: this.chain(own, false) };
  }

  private chain(start: SyntaxNode, inherited: boolean): Call[] {
    const calls: Call[] = [];
    const seen = new Set<string>();
    let node: SyntaxNode | null | undefined = start,
      depth = 0;
    while (node && depth++ < 64) {
      if (node.name === "ParenthesizedExpression") {
        node = node.firstChild?.nextSibling;
      } else if (
        node.name === "CallExpression" &&
        node.firstChild?.name === "MemberExpression"
      ) {
        const member = node.firstChild;
        const prop = member.getChild("PropertyName");
        const list = node.getChild("ArgList");
        if (!prop || !list) break;
        calls.push({ name: this.slice(prop), prop, args: list, inherited });
        node = member.firstChild;
      } else if (node.name === "VariableName") {
        // Settings inherited from another constant still apply unless this track overrides them.
        const id = this.slice(node);
        if (seen.has(id)) break;
        seen.add(id);
        node = this.constants.get(id);
        inherited = true;
      } else break;
    }
    return calls;
  }
}

/** Whether a track can be edited from the timeline, and why not. */
export function trackEditable(
  source: string,
  name: string,
): string | undefined {
  try {
    new Source(source).site(name);
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * Source ranges that belong to one track: its label statement or song() entry and the
 * `const` statement that the track names, when no other track names it too.
 */
export function trackRanges(source: string): Map<string, [number, number][]> {
  const code = new Source(source),
    ranges = new Map<string, [number, number][]>();
  const named = new Map<string, number>();
  for (const { value } of code.definitions) {
    const id = code.definitionOf(value)?.id;
    if (id) named.set(id, (named.get(id) ?? 0) + 1);
  }
  for (const { name, value, span } of code.definitions) {
    const own: [number, number][] = [span];
    const constant = code.definitionOf(value);
    if (
      constant &&
      named.get(constant.id) === 1 &&
      constant.declaration.name === "VariableDeclaration" &&
      constant.declaration.getChildren("VariableDefinition").length === 1
    )
      own.push([constant.declaration.from, constant.declaration.to]);
    // A later definition with the same name replaces the earlier one.
    ranges.set(name, own);
  }
  return ranges;
}

const round = (value: number, digits: number) =>
  String(Math.round(value * 10 ** digits) / 10 ** digits);

const computed = (name: string, what: string) =>
  new Error(`The ${what} of "${name}" is computed in code; edit it there.`);

/** The bar windows written for a track; `to` is Infinity when it plays until the end. */
export function trackWindows(source: string, name: string): BarWindow[] {
  const code = new Source(source),
    call = code.site(name).calls.find((c) => c.name === "during");
  if (!call) return [[0, Infinity]];
  const first = args(call.args)[0];
  const text = first && code.string(first);
  if (text === undefined) throw computed(name, "bars");
  return barRanges(text);
}

/** Rewrite a track's `.during()` bars, replacing its own call or appending an override. */
export function setTrackWindows(
  source: string,
  name: string,
  windows: BarWindow[],
): SourceChange[] {
  const text = windows
    .map(([from, to]) => `${round(from, 3)}-${round(to, 3)}`)
    .join(" ");
  barRanges(text);
  const code = new Source(source),
    site = code.site(name);
  const call = site.calls.find((c) => c.name === "during");
  if (call && !call.inherited) {
    const first = args(call.args)[0];
    const quote =
      first && /^["`]/.test(code.slice(first)) ? code.slice(first)[0] : '"';
    return [
      {
        from: call.prop.from,
        to: call.args.to,
        insert: `during(${quote}${text}${quote})`,
      },
    ];
  }
  return [
    {
      from: site.end,
      to: site.end,
      insert: `${site.prefix}.during("${text}")`,
    },
  ];
}

/**
 * Rewrite a track so that it plays at `gain`. A plain `.gain(x)` is replaced (or an
 * overriding one appended). A patterned gain (`.gain("0.9 0.5")`, `.gain(sine)`) keeps its
 * shape and the level moves into `.postgain()`, which multiplies every event after the
 * voice; `current` is the lane's level as played now (the first event's gain × postgain),
 * which a patterned gain needs to be scaled from.
 */
export function setTrackGain(
  source: string,
  name: string,
  gain: number,
  current?: number,
): SourceChange[] {
  if (!Number.isFinite(gain) || gain < 0 || gain > 2)
    throw new Error("Gain must be between 0 and 2.");
  const code = new Source(source),
    site = code.site(name);
  const gainCall = site.calls.find((c) => c.name === "gain");
  const postCall = site.calls.find(
    (c) => c.name === "postgain" || c.name === "post",
  );
  const single = (call: Call | undefined) => {
    if (!call) return;
    const list = args(call.args);
    return list.length === 1 ? code.number(list[0]!) : undefined;
  };
  const written = single(gainCall);
  const post = single(postCall);
  if (postCall && post === undefined)
    throw new Error(
      `The postgain of "${name}" is computed in code; edit it there.`,
    );
  const replace = (call: Call | undefined, value: string, method: string) => {
    if (call && !call.inherited) {
      const list = args(call.args);
      return [{ from: list[0]!.from, to: list[0]!.to, insert: value }];
    }
    return [
      {
        from: site.end,
        to: site.end,
        insert: `${site.prefix}.${method}(${value})`,
      },
    ];
  };
  const patterned = gainCall !== undefined && written === undefined;
  if (!patterned && post === undefined)
    return replace(gainCall, round(gain, 2), "gain");
  // The level before postgain: the written gain, or what the patterned one plays now.
  const base = !patterned
    ? (written ?? 0.8)
    : current !== undefined
      ? current / (post ?? 1)
      : undefined;
  if (base === undefined || !(base > 0))
    throw new Error(
      `The gain of "${name}" is a pattern that starts at 0; edit it in the code.`,
    );
  return replace(postCall, round(gain / base, 3), "postgain");
}

/** Move window `index` by whole bars, or move one of its edges, inside the song. */
export function editWindow(
  windows: BarWindow[],
  index: number,
  mode: "move" | "start" | "end",
  delta: number,
  bars: number,
): BarWindow[] {
  const next = windows.map(([from, to]): BarWindow => [
    Math.min(from, bars),
    Math.min(to, bars),
  ]);
  const [from, to] = next[index]!;
  if (mode === "move") {
    const shift = Math.max(-from, Math.min(bars - to, delta));
    next[index] = [from + shift, to + shift];
  } else if (mode === "start")
    next[index] = [Math.max(0, Math.min(to - 1, from + delta)), to];
  else next[index] = [from, Math.max(from + 1, Math.min(bars, to + delta))];
  return barRanges(
    next
      .filter(([a, b]) => b > a)
      .map(([a, b]) => `${round(a, 3)}-${round(b, 3)}`)
      .join(" "),
  );
}

function bounded(
  value: number,
  min: number,
  max: number,
  name: string,
): number {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be between ${min} and ${max}.`);
  return value;
}

/**
 * `"4-12 16-24"` → sorted bar windows with overlapping or touching ones merged, as
 * `.during()` reads them (src/pattern/controls.ts, parseDuring).
 */
export function barRanges(ranges: string): BarWindow[] {
  if (typeof ranges !== "string" || !ranges.trim() || ranges.length > 1024)
    throw new Error('Use during("4-12 16-24") with 1–32 bar ranges.');
  const parts = ranges.trim().split(/[\s,]+/);
  if (parts.length > 32)
    throw new Error("during() takes at most 32 bar ranges.");
  const windows = parts
    .map((part): BarWindow => {
      const match = /^(\d+(?:\.\d+)?|\.\d+)-(\d+(?:\.\d+)?|\.\d+)$/.exec(part);
      if (!match)
        throw new Error(`Invalid bar range "${part}"; use start-end.`);
      const from = bounded(Number(match[1]), 0, 1024, "Start bar");
      const to = bounded(Number(match[2]), from, 1024, "End bar");
      if (from === to)
        throw new Error("Bar ranges must have a positive length.");
      return [from, to];
    })
    .sort((a, b) => a[0] - b[0]);
  const merged: BarWindow[] = [];
  for (const [from, to] of windows) {
    const previous = merged.at(-1);
    if (previous && from <= previous[1])
      previous[1] = Math.max(previous[1], to);
    else merged.push([from, to]);
  }
  return merged;
}
