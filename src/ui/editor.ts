import {
  ChangeSet,
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  tooltips,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { trackRanges } from "./source-edit.ts";
import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  highlightSelectionMatches,
  search,
  searchKeymap,
} from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { loadHelp, patternHelp, stringContext } from "./pattern-help.ts";
import { miniTokens } from "./mini-tokens.ts";

/* ---------- Syntax colors: JavaScript structure ---------- */

const highlight = HighlightStyle.define([
  { tag: t.comment, color: "var(--syn-comment)", fontStyle: "italic" },
  {
    tag: [t.function(t.variableName)],
    color: "var(--syn-call)",
    fontWeight: "600",
  },
  { tag: t.function(t.propertyName), color: "var(--syn-method)" },
  {
    tag: [t.propertyName, t.definition(t.propertyName)],
    color: "var(--syn-key)",
  },
  { tag: [t.string, t.special(t.string)], color: "var(--syn-string)" },
  { tag: [t.number, t.bool, t.null], color: "var(--syn-number)" },
  { tag: [t.keyword, t.operatorKeyword], color: "var(--syn-keyword)" },
  {
    tag: [t.variableName, t.definition(t.variableName)],
    color: "var(--syn-var)",
  },
  { tag: [t.operator, t.arithmeticOperator], color: "var(--syn-op)" },
  {
    tag: [t.punctuation, t.paren, t.brace, t.squareBracket, t.separator],
    color: "var(--syn-punct)",
  },
  { tag: t.invalid, color: "var(--danger)" },
]);

/* ---------- Mini-notation colors inside pattern strings ---------- */

const marks = {
  rest: Decoration.mark({ class: "mn-rest" }),
  group: Decoration.mark({ class: "mn-group" }),
  alt: Decoration.mark({ class: "mn-alt" }),
  repeat: Decoration.mark({ class: "mn-repeat" }),
  note: Decoration.mark({ class: "mn-note" }),
  degree: Decoration.mark({ class: "mn-degree" }),
  sound: Decoration.mark({ class: "mn-sound" }),
  quality: Decoration.mark({ class: "mn-quality" }),
  bar: Decoration.mark({ class: "mn-bar" }),
  span: Decoration.mark({ class: "mn-span" }),
};
const rangeBody =
  /^\s*\d+(?:\.\d+)?-\d+(?:\.\d+)?(?:[\s,]+\d+(?:\.\d+)?-\d+(?:\.\d+)?)*\s*$/;
const SOUND_USES = new Set(["s", "sound", "bank"]);

function miniNotation(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { state } = view;
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        if (node.name !== "String" && node.name !== "TemplateString") return;
        const start = node.from + 1,
          body = state.doc.sliceString(start, node.to - 1);
        if (body.includes("${")) return;
        // Only strings the syntax shows to be patterns: arguments of calls, strings a
        // method is called on, and constants used as either.
        const site = stringContext(state, node.node);
        if (!site) return;
        if (site.use === "during") {
          if (!rangeBody.test(body)) return;
          for (const match of body.matchAll(/\d+(?:\.\d+)?|-/g)) {
            const at = start + match.index!;
            builder.add(
              at,
              at + match[0].length,
              match[0] === "-" ? marks.span : marks.bar,
            );
          }
          return;
        }
        const sound = SOUND_USES.has(site.use);
        for (const token of miniTokens(body)) {
          const at = start + token.from,
            end = start + token.to;
          switch (token.type) {
            case "rest":
              builder.add(at, end, marks.rest);
              break;
            case "open":
            case "close":
              builder.add(
                at,
                end,
                token.text === "[" || token.text === "]"
                  ? marks.group
                  : marks.alt,
              );
              break;
            case "layer":
            case "choice":
            case "group":
              builder.add(at, end, marks.group);
              break;
            case "atom": {
              if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(token.text)) {
                builder.add(at, end, marks.degree);
                break;
              }
              const colon = token.text.indexOf(":");
              const word = colon > 0 ? at + colon : end;
              builder.add(at, word, sound ? marks.sound : marks.note);
              if (word < end) builder.add(word, end, marks.quality);
              break;
            }
            default:
              builder.add(at, end, marks.repeat);
          }
        }
      },
    });
  }
  return builder.finish();
}

/** An invisible place where a wrapped line may break. */
class BreakWidget extends WidgetType {
  toDOM() {
    return document.createElement("wbr");
  }
  eq() {
    return true;
  }
  get estimatedHeight() {
    return 0;
  }
}
const breakHere = Decoration.widget({ widget: new BreakWidget(), side: -1 });

/**
 * A method chain has no spaces, so a wrapped line would break inside a name
 * (`.ga` / `in(0.5)`). It may break before each `.method` of a chain instead.
 */
const chainBreaks = ViewPlugin.fromClass(
  class {
    decorator = new MatchDecorator({
      regexp: /[)\]](?=\.[A-Za-z_$])/g,
      decorate: (add, _from, to) => add(to, to, breakHere),
    });
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.decorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = this.decorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const miniNotationPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = miniNotation(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = miniNotation(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/* ---------- Track colors: each track's own code in its lane hue ---------- */

const setTrackColors = StateEffect.define<Record<string, string>>();
function trackMarks(doc: string, colors: Record<string, string>) {
  const ranges = [];
  for (const [name, spans] of trackRanges(doc)) {
    const color = colors[name];
    if (!color) continue;
    const mark = Decoration.mark({
      class: "cm-track",
      attributes: { style: `--track: ${color}` },
    });
    for (const [from, to] of spans) ranges.push(mark.range(from, to));
  }
  return Decoration.set(ranges, true);
}
const trackField = StateField.define<{
  colors: Record<string, string>;
  decorations: DecorationSet;
}>({
  create: () => ({ colors: {}, decorations: Decoration.none }),
  update(value, tr) {
    let colors = value.colors;
    for (const effect of tr.effects)
      if (effect.is(setTrackColors)) colors = effect.value;
    if (colors === value.colors && !tr.docChanged) return value;
    return { colors, decorations: trackMarks(tr.state.doc.toString(), colors) };
  },
  // Lowest precedence makes this the outermost span, wrapping the syntax and mini-notation
  // spans, so their color variables can be redefined from the track (.cm-track in style.css).
  provide: (field) => EditorView.decorations.from(field, (v) => v.decorations),
});

/* ---------- Playback highlighting from the compiler's source map ---------- */

interface LiveSpan {
  from: number;
  to: number;
  /** False once an edit touched the span: its text no longer matches what is playing. */
  valid: boolean;
}
interface LiveState {
  spans: LiveSpan[];
  active: Sounding[];
  decorations: DecorationSet;
}
/** A lit span: level 1 while it sounds, falling to 0 as it fades out after. */
interface Sounding {
  span: number;
  color: string;
  level: number;
}
const installSpans = StateEffect.define<LiveSpan[]>();
const setSounding = StateEffect.define<Sounding[]>();
const liveMarks = new Map<string, Decoration>();
const liveMark = (color: string, level: number) => {
  const key = `${color} ${level}`;
  let mark = liveMarks.get(key);
  if (!mark)
    liveMarks.set(
      key,
      (mark = Decoration.mark({
        // Sounding spans and fading ones differ by class, so "what sounds" stays queryable.
        class: level < 1 ? "cm-live-fade" : "cm-live-note",
        attributes: { style: `--live:${color};--lit:${level}` },
      })),
    );
  return mark;
};
function liveDecorations(state: Omit<LiveState, "decorations">) {
  const ranges = state.active
    .map(({ span, color, level }) => ({
      span: state.spans[span],
      color,
      level,
    }))
    .filter(({ span }) => span?.valid && span.to > span.from)
    .sort(
      (a, b) =>
        a.span.from - b.span.from || a.span.to - b.span.to || b.level - a.level,
    )
    // Several events can map to the same text; the brightest of them shows.
    .filter(
      ({ span }, i, all) =>
        i === 0 ||
        all[i - 1]!.span.from !== span.from ||
        all[i - 1]!.span.to !== span.to,
    )
    .map(({ span, color, level }) =>
      liveMark(color, level).range(span.from, span.to),
    );
  return Decoration.set(ranges, true);
}
const liveField = StateField.define<LiveState>({
  create: () => ({ spans: [], active: [], decorations: Decoration.none }),
  update(value, tr) {
    let { spans, active } = value;
    if (tr.docChanged)
      spans = spans.map((span) =>
        !span.valid || tr.changes.touchesRange(span.from, span.to)
          ? { ...span, valid: false }
          : {
              from: tr.changes.mapPos(span.from, 1),
              to: tr.changes.mapPos(span.to, -1),
              valid: true,
            },
      );
    let changed = tr.docChanged;
    for (const effect of tr.effects) {
      if (effect.is(installSpans)) {
        spans = effect.value;
        active = [];
        changed = true;
      } else if (effect.is(setSounding)) {
        active = effect.value;
        changed = true;
      }
    }
    return changed
      ? { spans, active, decorations: liveDecorations({ spans, active }) }
      : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});

/* ---------- Completion ---------- */

const songKeys = [
  "title",
  "bpm",
  "cpm",
  "bars",
  "seed",
  "loop",
  "tail",
  "master",
].map((label): Completion => ({
  label,
  type: "property",
  apply: `${label}: `,
}));
const constKeyword: Completion = {
  label: "const",
  type: "keyword",
  detail: 'changes = "<Am7 D7>"',
  info: "Name a pattern or a progression once, then use it in several tracks.",
  apply: "const ",
};
const declared = /^[ \t]*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm;
const labeled = /^[ \t]*([A-Za-z_$][\w$]*)\s*:(?!:)/gm;

// String context comes from the line text, so it also works while a quote is unclosed.
const jsString = /(?:\.|\b)([A-Za-z_$][\w$]*)\(\s*["'`]([^"'`]*)$/;

async function dslCompletion(
  context: CompletionContext,
): Promise<CompletionResult | null> {
  const help = await loadHelp();
  const lists = help.completions();
  const { state } = context;
  const line = state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const inString = jsString.exec(before);
  if (inString) {
    const call = inString[1]!,
      inner = inString[2]!;
    const word = context.matchBefore(/[\w#^-]*$/);
    const from = word ? word.from : context.pos;
    const valid = /^[\w#^-]*$/;
    const use = help.controlHelp(call)?.canonical ?? call;
    const optIns = help.documentOptIns(state.doc.toString());
    if (use === "s")
      return {
        from,
        options: help.soundOptions(lists, optIns),
        validFor: valid,
      };
    if (use === "bank") {
      const options = help.bankOptions(lists, optIns);
      return options.length ? { from, options, validFor: valid } : null;
    }
    if (use === "scale" && /:[\w ]*$/.test(inner))
      return { from, options: lists.scales, validFor: /^[\w ]*$/ };
    if (use === "chord" || use === "rootNotes") {
      // A quality after the root letter: "C" then m7, ^7, …
      const root = /[A-G][#b]?([\w#^-]*)$/.exec(inner);
      if (!root) return null;
      return {
        from: context.pos - root[1]!.length,
        options: lists.chords,
        validFor: valid,
      };
    }
    if (use === "dictionary" || call === "dict")
      return { from, options: lists.dictionaries, validFor: valid };
    if (use === "mode") return { from, options: lists.modes, validFor: valid };
    if (use === "vowel")
      return { from, options: lists.vowels, validFor: valid };
    return null;
  }
  const node = syntaxTree(state).resolveInner(context.pos, -1);
  if (node.name === "String" || node.name === "TemplateString") return null;
  if (node.name === "LineComment" || node.name === "BlockComment") return null;
  const member = /(?:[\w)\]"'`]\s*|^\s*)\.(\w*)$/.exec(before);
  if (member)
    return {
      from: context.pos - member[1]!.length,
      options: lists.methods,
      validFor: /^\w*$/,
    };
  const word = context.matchBefore(/\w+/);
  if (!word && !context.explicit) return null;
  const from = word ? word.from : context.pos;
  const text = state.doc.sliceString(0, from);
  if (/song\(\s*\{[^}]*$/.test(text))
    return { from, options: songKeys, validFor: /^\w*$/ };
  const doc = state.doc.toString();
  const names = new Set<string>();
  const own: Completion[] = [];
  for (const [, label] of doc.matchAll(declared))
    if (!names.has(label!)) {
      names.add(label!);
      own.push({ label: label!, type: "variable", detail: "const" });
    }
  for (const [, label] of doc.matchAll(labeled))
    if (!names.has(label!) && label !== "$") {
      names.add(label!);
      own.push({ label: label!, type: "variable", detail: "track" });
    }
  return {
    from,
    options: [...own, constKeyword, ...lists.globals],
    validFor: /^\w*$/,
  };
}

/* ---------- Editor ---------- */

const theme = EditorView.theme(
  {
    "&": {
      height: "100%",
      color: "var(--syn-text)",
      backgroundColor: "transparent",
      fontSize: "var(--editor-size)",
    },
    ".cm-scroller": {
      fontFamily: "var(--mono)",
      lineHeight: "1.7",
      overscrollBehavior: "contain",
    },
    ".cm-content": { padding: "18px 0 48px", caretColor: "var(--accent)" },
    // Wrapped lines hang 4ch to the right of where the line starts.
    ".cm-line": {
      padding: "0 20px 0 calc(6px + 4ch)",
      textIndent: "-4ch",
    },
    // Opaque, so code scrolled sideways passes under the line numbers, not through them.
    ".cm-gutters": {
      backgroundColor: "var(--surface)",
      color: "var(--dim)",
      border: "none",
      paddingLeft: "10px",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "2.4ch",
      padding: "0 10px 0 4px",
    },
    ".cm-activeLine": { backgroundColor: "var(--active-line)" },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
      color: "var(--accent)",
    },
    ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid var(--accent)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
      { backgroundColor: "var(--selection) !important" },
    ".cm-matchingBracket": {
      backgroundColor: "transparent",
      outline: "1px solid var(--accent-soft)",
      color: "inherit",
    },
    ".cm-selectionMatch": { backgroundColor: "var(--selection-match)" },
    ".cm-searchMatch": {
      backgroundColor: "var(--selection-match)",
      outline: "1px solid var(--accent-soft)",
    },
    ".cm-panels": {
      backgroundColor: "var(--panel-2)",
      color: "var(--text)",
      border: "none",
    },
    ".cm-panels.cm-panels-bottom": { borderTop: "none" },
    ".cm-tooltip": {
      backgroundColor: "var(--tooltip)",
      color: "var(--text)",
      border: "none",
      borderRadius: "10px",
      boxShadow: "0 18px 44px rgb(0 0 0 / 0.6)",
      overflow: "hidden",
    },
    ".cm-tooltip-autocomplete > ul": {
      fontFamily: "var(--mono)",
      maxHeight: "16em",
    },
    ".cm-tooltip-autocomplete > ul > li": { padding: "3px 10px !important" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "var(--accent)",
      color: "var(--on-accent)",
    },
    ".cm-completionDetail": {
      color: "var(--muted)",
      fontStyle: "normal",
      marginLeft: "1em",
    },
    "li[aria-selected] .cm-completionDetail": {
      color: "inherit",
      opacity: "0.7",
    },
    ".cm-completionInfo": { padding: "8px 10px", fontFamily: "var(--sans)" },
    ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  },
  { dark: true },
);

/** The document as it was when a compile started; edits since then are tracked. */
export interface SourceSnapshot {
  readonly text: string;
}
interface TrackedSnapshot extends SourceSnapshot {
  changes: ChangeSet | null;
}

export interface EditorHandle {
  view: EditorView;
  text(): string;
  setText(text: string): void;
  /**
   * Apply edits as one undoable change without taking focus; arrangement edits are
   * scrolled into view unless `reveal` is false.
   */
  apply(
    changes: { from: number; to: number; insert: string }[],
    options?: { reveal?: boolean; userEvent?: string },
  ): void;
  focus(): void;
  /** Undo or redo the last change to the code, typed or made on the timeline. */
  undo(): boolean;
  redo(): boolean;
  /** How many steps can be undone and redone. */
  history(): { undo: number; redo: number };
  /** Capture the document so a later source map can be mapped through intervening edits. */
  snapshot(): SourceSnapshot;
  release(snapshot: SourceSnapshot): void;
  /** Install the source ranges of the sounding score (null clears playback highlighting). */
  setSourceMap(
    snapshot: SourceSnapshot | null,
    spans?: [number, number][],
  ): void;
  /** Color each track's own code with its lane color, by track name. */
  setTrackColors(colors: Record<string, string>): void;
  /** Highlight these spans (indices into the installed source map) as sounding now,
      each at its level (1 while sounding, lower while fading out). */
  setSounding(spans: Sounding[]): void;
}

export function createEditor(
  parent: HTMLElement,
  options: {
    onChange(): void;
    onRun(): void;
    onStop(): void;
    /** Called when what can be undone or redone may have changed. */
    onHistory?(): void;
    /** Called when the user pastes into the code, before `onChange`, with the code before. */
    onPaste?(before: string): void;
  },
): EditorHandle {
  const run = () => (options.onRun(), true);
  const stop = () => (options.onStop(), true);
  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightActiveLine(),
    // Long chains wrap instead of scrolling sideways; the line number marks where each
    // line of code starts.
    EditorView.lineWrapping,
    chainBreaks,
    highlightSelectionMatches(),
    search({ top: false }),
    javascript(),
    syntaxHighlighting(highlight),
    // Lower precedence: nested inside the JS string highlight, so its colors win.
    Prec.low(miniNotationPlugin),
    autocompletion({ override: [dslCompletion], icons: false }),
    patternHelp,
    tooltips({ parent: document.body }),
    EditorState.tabSize.of(2),
    Prec.highest(
      keymap.of([
        { key: "Mod-Enter", run, preventDefault: true },
        { key: "Mod-.", run: stop, preventDefault: true },
      ]),
    ),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    EditorView.contentAttributes.of({
      id: "editor",
      "aria-label": "Composition source code",
      spellcheck: "false",
      autocapitalize: "off",
      autocorrect: "off",
    }),
    EditorView.updateListener.of((update) => {
      if (update.transactions.length) options.onHistory?.();
      if (!update.docChanged) return;
      if (update.transactions.some((tr) => tr.isUserEvent("input.paste")))
        options.onPaste?.(update.startState.doc.toString());
      for (const snapshot of snapshots)
        snapshot.changes = snapshot.changes?.compose(update.changes) ?? null;
      options.onChange();
    }),
    liveField,
    Prec.lowest(trackField),
    theme,
  ];
  // Bounded: an unreleased snapshot is dropped (and then maps nothing) rather than kept forever.
  const snapshots = new Set<TrackedSnapshot>();
  const lose = (snapshot: TrackedSnapshot) => {
    snapshot.changes = null;
    snapshots.delete(snapshot);
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: "", extensions }),
  });
  return {
    view,
    text: () => view.state.doc.toString(),
    // A fresh state per example: no undo back into the previous composition.
    setText(text) {
      for (const snapshot of snapshots) lose(snapshot);
      view.setState(EditorState.create({ doc: text, extensions }));
      view.scrollDOM.scrollTop = 0;
      options.onHistory?.();
    },
    apply(changes, { reveal = true, userEvent = "input.arrangement" } = {}) {
      if (!changes.length) return;
      const set = view.state.changes(changes);
      view.dispatch({
        changes: set,
        userEvent,
        // Each timeline edit is its own undo step, never merged with typing around it.
        annotations: isolateHistory.of("full"),
        ...(reveal && {
          effects: EditorView.scrollIntoView(
            set.mapPos(Math.max(...changes.map((c) => c.from)), 1),
            { y: "nearest" },
          ),
        }),
      });
    },
    focus: () => view.focus(),
    undo: () => undo(view),
    redo: () => redo(view),
    history: () => ({
      undo: undoDepth(view.state),
      redo: redoDepth(view.state),
    }),
    snapshot() {
      const snapshot: TrackedSnapshot = {
        text: view.state.doc.toString(),
        changes: ChangeSet.empty(view.state.doc.length),
      };
      snapshots.add(snapshot);
      if (snapshots.size > 16) lose(snapshots.values().next().value!);
      return snapshot;
    },
    release(snapshot) {
      snapshots.delete(snapshot as TrackedSnapshot);
    },
    setSourceMap(snapshot, ranges = []) {
      const changes = (snapshot as TrackedSnapshot | null)?.changes;
      const spans = changes
        ? ranges.map(([from, to]) =>
            to > changes.length || changes.touchesRange(from, to)
              ? { from: 0, to: 0, valid: false }
              : {
                  from: changes.mapPos(from, 1),
                  to: changes.mapPos(to, -1),
                  valid: true,
                },
          )
        : [];
      view.dispatch({ effects: installSpans.of(spans) });
    },
    setTrackColors(colors) {
      const current = view.state.field(trackField).colors;
      if (JSON.stringify(current) === JSON.stringify(colors)) return;
      view.dispatch({ effects: setTrackColors.of(colors) });
    },
    setSounding(spans) {
      // Never disturb an IME composition; the next frame catches up.
      if (view.composing) return;
      view.dispatch({ effects: setSounding.of(spans) });
    },
  };
}
