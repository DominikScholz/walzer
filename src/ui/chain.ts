// Reading method chains from the JavaScript syntax tree, never by running the code:
// `note("c e").s("saw").lpf(800)` is the calls lpf, s and note, outermost first.

import type { SyntaxNode } from "@lezer/common";

/** The text of a document: an EditorState, or any stand-in with the same method. */
export interface Code {
  sliceDoc(from: number, to: number): string;
}

export const slice = (code: Code, node: SyntaxNode) =>
  code.sliceDoc(node.from, node.to);

/** The function or method a call names: `s` for `s("bd")`, `lpf` for `x.lpf(800)`. */
export const calleeName = (code: Code, call: SyntaxNode) => {
  const callee = call.firstChild;
  if (callee?.name === "VariableName") return slice(code, callee);
  if (callee?.name === "MemberExpression") {
    const prop = callee.getChild("PropertyName");
    return prop ? slice(code, prop) : undefined;
  }
};
export const isMethodCall = (call: SyntaxNode) =>
  call.firstChild?.name === "MemberExpression";

export const argNodes = (list: SyntaxNode | null) => {
  const out: SyntaxNode[] = [];
  for (let n = list?.firstChild; n; n = n.nextSibling)
    if (!["(", ")", ","].includes(n.name)) out.push(n);
  return out;
};

/** The outermost call of the method chain that `call` is part of. */
export function chainTop(call: SyntaxNode) {
  let top = call;
  for (let depth = 0; depth < 64; depth++) {
    const member = top.parent,
      next = member?.parent;
    if (
      member?.name !== "MemberExpression" ||
      next?.name !== "CallExpression" ||
      member.firstChild?.from !== top.from ||
      member.firstChild?.to !== top.to
    )
      break;
    top = next;
  }
  return top;
}

/** The calls of a chain, outermost first: `n("0").scale("C").s("x")` → s, scale, n. */
export function chainCalls(code: Code, call: SyntaxNode) {
  const calls: { name: string; call: SyntaxNode }[] = [];
  let node: SyntaxNode | null | undefined = chainTop(call);
  for (let depth = 0; node && depth < 64; depth++) {
    if (node.name === "ParenthesizedExpression") {
      node = node.firstChild?.nextSibling;
      continue;
    }
    if (node.name !== "CallExpression") break;
    const name = calleeName(code, node);
    if (name) calls.push({ name, call: node });
    node = isMethodCall(node) ? node.firstChild?.firstChild : null;
  }
  return calls;
}
