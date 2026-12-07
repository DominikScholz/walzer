// The values of a sound's controls as they are written in the code, and edits to them.
//
// A control is found on the method chain of the call under the pointer:
// `note("c").lpf(800).lpq(4)` sets `cutoff` and `resonance`. A value can be edited when it
// is written as a plain number (`.lpf(800)`), as a part of a colon-separated string
// (`.adsr(".01:.2:.5:.3")`), or as the ends of a signal's range (`.lpf(sine.range(200,
// 2000))`). Anything else (a pattern, a computed value) is shown as code and left alone;
// a control the chain does not set is added as a new call after the one under the pointer.
// Nothing here runs the code: it reads the syntax tree and returns text replacements.

import type { SyntaxNode } from "@lezer/common";
import {
  COMPOSITES,
  CONTROLS,
  DISTORTION_TYPES,
  canonicalControl,
} from "../pattern/controls.ts";
import {
  argNodes,
  calleeName,
  chainCalls,
  chainTop,
  slice,
  type Code,
} from "./chain.ts";
import type { SourceChange } from "./source-edit.ts";

/** A number written in the code, and where. */
export interface NumberAt {
  value: number;
  from: number;
  to: number;
}

export type Reading =
  | ({ kind: "number" } & NumberAt)
  /** The ends of `signal.range(lo, hi)`. */
  | { kind: "range"; lo: NumberAt; hi: NumberAt }
  /** A word in a string: `.ftype("ladder")`. */
  | { kind: "word"; value: string; from: number; to: number }
  /** Set by code that is not a plain value; `value` when it is simple arithmetic. */
  | { kind: "code"; text: string; value?: number }
  | { kind: "absent" };

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?$/i;
const WORD = /^\w[\w-]*$/;
/** In the reference, `room("l:s")` writes `size`; Walzer stores it as `roomsize`. */
const NORMALIZE: Record<string, string> = { size: "roomsize" };

/**
 * The controls a call sets, in the order of its colon-separated parts: `adsr` sets attack,
 * decay, sustain and release, `lpf` sets cutoff, resonance and lpenv, `gain` only gain.
 */
export function controlKeys(name: string): readonly string[] | undefined {
  if (Object.hasOwn(COMPOSITES, name))
    return COMPOSITES[name as keyof typeof COMPOSITES];
  if ((DISTORTION_TYPES as readonly string[]).includes(name))
    return ["distort", "distortvol"];
  const canonical = canonicalControl(name);
  if (!canonical) return;
  const split = CONTROLS.get(canonical)!.split;
  return split.length ? split.map((k) => NORMALIZE[k] ?? k) : [canonical];
}

/** The value of plain arithmetic on numbers (`3 / 16`, `-(1 + 2)`), if it is that. */
function arithmetic(code: Code, node: SyntaxNode | null): number | undefined {
  if (!node) return;
  switch (node.name) {
    case "Number":
      return Number(slice(code, node));
    case "ParenthesizedExpression":
      return arithmetic(code, node.firstChild?.nextSibling ?? null);
    case "UnaryExpression": {
      const value = arithmetic(code, node.lastChild);
      const op = node.firstChild && slice(code, node.firstChild);
      return value === undefined || (op !== "-" && op !== "+")
        ? undefined
        : op === "-"
          ? -value
          : value;
    }
    case "BinaryExpression": {
      const left = arithmetic(code, node.firstChild),
        right = arithmetic(code, node.lastChild);
      const op = node.firstChild?.nextSibling;
      if (left === undefined || right === undefined || !op) return;
      const result = {
        "+": left + right,
        "-": left - right,
        "*": left * right,
        "/": left / right,
      }[slice(code, op)];
      return Number.isFinite(result) ? result : undefined;
    }
  }
}

/** A number literal, with its sign: `800`, `-1`, `.25`. */
function numberAt(
  code: Code,
  node: SyntaxNode | undefined,
): NumberAt | undefined {
  if (!node) return;
  const text = slice(code, node).replace(/\s+/g, "");
  if (
    (node.name !== "Number" && node.name !== "UnaryExpression") ||
    !NUMBER.test(text)
  )
    return;
  return { value: Number(text), from: node.from, to: node.to };
}

/** The colon-separated parts of a string literal: numbers and words; null for a pattern. */
function stringParts(code: Code, node: SyntaxNode) {
  const text = slice(code, node);
  if (node.name !== "String" || text.includes("\\")) return null;
  const parts: { text: string; from: number; to: number }[] = [];
  let at = node.from + 1;
  for (const piece of text.slice(1, -1).split(":")) {
    const lead = piece.length - piece.trimStart().length;
    const trimmed = piece.trim();
    if (!NUMBER.test(trimmed) && !WORD.test(trimmed)) return null;
    parts.push({
      text: trimmed,
      from: at + lead,
      to: at + lead + trimmed.length,
    });
    at += piece.length + 1;
  }
  return parts;
}

/** What argument `arg` of a call says about the control at part `index` of its value. */
function readArg(
  code: Code,
  arg: SyntaxNode,
  index: number,
): Reading | undefined {
  if (arg.name === "String") {
    const parts = stringParts(code, arg);
    if (!parts)
      // A pattern string: its steps may set every part ("300:10 600:2").
      return index === 0 || slice(code, arg).includes(":")
        ? { kind: "code", text: slice(code, arg) }
        : undefined;
    const part = parts[index];
    if (!part) return;
    return NUMBER.test(part.text)
      ? {
          kind: "number",
          value: Number(part.text),
          from: part.from,
          to: part.to,
        }
      : { kind: "word", value: part.text, from: part.from, to: part.to };
  }
  if (index > 0) return;
  const number = numberAt(code, arg);
  if (number) return { kind: "number", ...number };
  if (arg.name === "CallExpression") {
    const name = calleeName(code, arg);
    const [lo, hi] = argNodes(arg.getChild("ArgList")).map((n) =>
      numberAt(code, n),
    );
    if ((name === "range" || name === "rangex") && lo && hi)
      return { kind: "range", lo, hi };
  }
  return { kind: "code", text: slice(code, arg), value: arithmetic(code, arg) };
}

/**
 * A key is a control's canonical name (`cutoff`), or `name#n` for argument n of a function
 * that is not a control (`duck#1`, the release of `.duck(amount, release)`).
 */
function readCall(
  code: Code,
  name: string,
  call: SyntaxNode,
  key: string,
): Reading | undefined {
  const args = argNodes(call.getChild("ArgList"));
  const hash = key.indexOf("#");
  if (hash > 0) {
    const arg = args[Number(key.slice(hash + 1))];
    return name === key.slice(0, hash) && arg
      ? readArg(code, arg, 0)
      : undefined;
  }
  const index = controlKeys(name)?.indexOf(key) ?? -1;
  return index >= 0 && args[0] ? readArg(code, args[0], index) : undefined;
}

const same = (a: SyntaxNode, b: SyntaxNode) =>
  a.from === b.from && a.to === b.to;

/**
 * How the chain of `anchor` (a call) sets `key`: the call itself first, then the others,
 * the outermost (the one applied last, which wins when the pattern plays) first.
 */
export function readParam(
  code: Code,
  anchor: SyntaxNode,
  key: string,
): Reading {
  const calls = [
    { name: calleeName(code, anchor) ?? "", call: anchor },
    ...chainCalls(code, anchor).filter((c) => !same(c.call, anchor)),
  ];
  for (const { name, call } of calls) {
    const reading = readCall(code, name, call, key);
    if (reading) return reading;
  }
  return { kind: "absent" };
}

/**
 * A number as code: at most three significant digits and `decimals` places, and without
 * the leading zero (`.25`) where `bare` asks for it.
 */
export function formatNumber(value: number, decimals = 3, bare = false) {
  const scale = 10 ** decimals;
  const rounded = Math.round(Number(value.toPrecision(3)) * scale) / scale + 0;
  const text = String(rounded);
  return bare ? text.replace(/^(-?)0\./, "$1.") : text;
}

/** Whether a new number should drop its leading zero, as `like` or the chain does. */
function bareStyle(code: Code, anchor: SyntaxNode, like = "") {
  if (/^-?\./.test(like)) return true;
  if (/^-?0\./.test(like)) return false;
  const top = chainTop(anchor);
  return /(?:^|[^\w.])-?\.\d/.test(code.sliceDoc(top.from, top.to));
}

export interface WriteOptions {
  /** The method added when the chain does not set the control (default: the key). */
  insert?: string;
  decimals?: number;
  /** Which end of a signal's range to move. */
  end?: "lo" | "hi";
}

/** The edit that sets `key` to `value` on the chain of `anchor`; empty when it cannot. */
export function writeParam(
  code: Code,
  anchor: SyntaxNode,
  key: string,
  value: number | string,
  options: WriteOptions = {},
): SourceChange[] {
  const reading = readParam(code, anchor, key);
  const number = (like?: string) =>
    formatNumber(
      value as number,
      options.decimals,
      bareStyle(code, anchor, like),
    );
  const replace = (at: { from: number; to: number }, insert: string) =>
    code.sliceDoc(at.from, at.to) === insert
      ? []
      : [{ from: at.from, to: at.to, insert }];
  if (typeof value === "string") {
    if (reading.kind === "word") return replace(reading, value);
    if (reading.kind !== "absent") return [];
    return [
      {
        from: anchor.to,
        to: anchor.to,
        insert: `.${options.insert ?? key}("${value}")`,
      },
    ];
  }
  switch (reading.kind) {
    case "number":
      return replace(reading, number(code.sliceDoc(reading.from, reading.to)));
    case "range": {
      const at = reading[options.end ?? "hi"];
      return replace(at, number(code.sliceDoc(at.from, at.to)));
    }
    case "word":
    case "code":
      return [];
  }
  const args = argNodes(anchor.getChild("ArgList"));
  const hash = key.indexOf("#");
  if (hash > 0) {
    // The next argument of the function: `.duck(.4)` → `.duck(.4, .2)`.
    const index = Number(key.slice(hash + 1));
    if (
      calleeName(code, anchor) !== key.slice(0, hash) ||
      index !== args.length
    )
      return [];
    const list = anchor.getChild("ArgList");
    const at = args.at(-1)?.to ?? (list ? list.from + 1 : -1);
    return at < 0
      ? []
      : [{ from: at, to: at, insert: (index ? ", " : "") + number() }];
  }
  // The next part of the call's own value: `.adsr(".01:.2")` → `.adsr(".01:.2:.5")`.
  const keys = controlKeys(calleeName(code, anchor) ?? "");
  const parts = args[0] && stringParts(code, args[0]);
  if (parts && keys && keys.indexOf(key) === parts.length) {
    const at = args[0]!.to - 1;
    return [{ from: at, to: at, insert: `:${number(parts[0]?.text)}` }];
  }
  return [
    {
      from: anchor.to,
      to: anchor.to,
      insert: `.${options.insert ?? key}(${number()})`,
    },
  ];
}

/**
 * The call a hovered node belongs to as a control: the call it names (`lpf` in
 * `.lpf(800)`), or the call it is a value of (`800`, also the ends of `sine.range(…)`).
 */
export function controlCall(
  code: Code,
  node: SyntaxNode,
): { name: string; call: SyntaxNode } | undefined {
  let call: SyntaxNode | null | undefined;
  if (node.name === "PropertyName" || node.name === "VariableName") {
    const callee = node.name === "PropertyName" ? node.parent : node;
    call = callee?.parent;
    if (
      call?.name !== "CallExpression" ||
      !call.firstChild ||
      !same(call.firstChild, callee!)
    )
      return;
  } else {
    const arg = node.parent?.name === "UnaryExpression" ? node.parent : node;
    call = arg.parent?.name === "ArgList" ? arg.parent.parent : null;
    const name = call && calleeName(code, call);
    if (call && (name === "range" || name === "rangex")) {
      const list = chainTop(call).parent;
      call = list?.name === "ArgList" ? list.parent : null;
    }
  }
  if (call?.name !== "CallExpression") return;
  const name = calleeName(code, call);
  return name ? { name, call } : undefined;
}
