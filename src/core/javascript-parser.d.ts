// The runner (run.ts) only needs this part of the tree API. See scripts/build-parser.mjs
// for the implementation and vite.config.ts for the browser editor's alias.

interface NodeRef {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly type: { readonly isError: boolean };
}

export interface SyntaxNode extends NodeRef {
  readonly parent: SyntaxNode | null;
  readonly firstChild: SyntaxNode | null;
  readonly lastChild: SyntaxNode | null;
  readonly nextSibling: SyntaxNode | null;
  readonly prevSibling: SyntaxNode | null;
  getChild(name: string): SyntaxNode | null;
  getChildren(name: string): SyntaxNode[];
}

export const parser: {
  parse(source: string): {
    readonly topNode: SyntaxNode;
    iterate(options: {
      enter(node: NodeRef & { readonly node: SyntaxNode }): boolean | void;
    }): void;
  };
};
