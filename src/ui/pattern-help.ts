import {
  MapMode,
  StateEffect,
  StateField,
  type EditorState,
} from "@codemirror/state";
import {
  EditorView,
  closeHoverTooltips,
  hoverTooltip,
  keymap,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import type { ChainInfo, Grid, StringUse } from "./help/index.ts";
import {
  controlWidget,
  soundWidget,
  type ControlWidget,
} from "./control-widgets.ts";
import {
  argNodes,
  calleeName,
  chainCalls,
  isMethodCall,
  slice,
} from "./chain.ts";

/*
 * Hover help in the editor: what the name or mini-notation token under the pointer means,
 * and for pattern strings a step grid of what each cycle plays. A click opens the help of
 * a name, a pattern string or a value with a widget at once, and keeps it open until the
 * cursor moves on; the click still places the cursor, and the code keeps the focus.
 *
 * Where a string is used is read from the syntax tree, never by running the code: the
 * call it is an argument of (`s("…")`, `.scale("…")`), through constructors such as
 * seq(…), cat(…), stack(…) and arrange(…); a string a method is called on
 * (`"c e g".note()`); and a constant, which takes its kind from where it is used. The
 * explanations and the grid come from ./help/index.ts, loaded on the first hover so the
 * pattern library and the sample-pack indexes are not part of the first page load.
 */

type Help = typeof import("./help/index.ts");
let help: Promise<Help> | undefined;
/** The help module, loaded once, with the sample-pack indexes it names sounds from. */
export const loadHelp = () =>
  (help ??= Promise.all([
    import("./help/index.ts"),
    // Offline, hovers still work; they only miss the on-demand packs' names.
    import("../score/load-packs.ts").then((m) =>
      m.loadSamplePacks().catch(() => {}),
    ),
  ]).then(([module]) => module));

/** Calls whose string arguments are the items of a pattern, not values of their own. */
const CONSTRUCTORS = new Set([
  "seq",
  "fastcat",
  "sequence",
  "cat",
  "slowcat",
  "stack",
  "polyrhythm",
  "pr",
  "timecat",
  "timeCat",
  "stepcat",
  "s_cat",
  "polymeter",
  "pm",
  "arrange",
  "randcat",
  "wrandcat",
  "chooseCycles",
  "wchooseCycles",
]);

/** Methods that turn the values of the pattern they are called on into a control. */
const VALUE_METHODS = new Set([
  "s",
  "sound",
  "n",
  "note",
  "chord",
  "freq",
  "vowel",
  "bank",
]);

export interface StringSite extends StringUse {
  /** The call the string is an argument of (or the chain it is the start of). */
  call?: SyntaxNode;
}

/** The value a `const` is defined with, when it is defined once. */
function constant(state: EditorState, name: string): SyntaxNode | undefined {
  let found: SyntaxNode | undefined,
    count = 0;
  syntaxTree(state).iterate({
    enter(ref) {
      if (
        ref.name === "VariableDefinition" &&
        slice(state, ref.node) === name
      ) {
        count++;
        const eq = ref.node.nextSibling;
        found =
          eq?.name === "Equals" ? (eq.nextSibling ?? undefined) : undefined;
      }
    },
  });
  return count === 1 ? found : undefined;
}

/** A literal string or number, also through a constant; undefined for anything else. */
export function staticValue(
  state: EditorState,
  node: SyntaxNode | null | undefined,
  depth = 0,
): string | number | undefined {
  if (!node || depth > 8) return;
  const text = slice(state, node);
  switch (node.name) {
    case "Number":
      return Number(text);
    case "UnaryExpression": {
      const value = staticValue(state, node.lastChild, depth + 1);
      return /^-/.test(text) && typeof value === "number" ? -value : undefined;
    }
    case "String":
    case "TemplateString":
      return text.includes("${") || text.includes("\\")
        ? undefined
        : text.slice(1, -1);
    case "ParenthesizedExpression":
      return staticValue(state, node.firstChild?.nextSibling, depth + 1);
    case "VariableName":
      return staticValue(state, constant(state, text), depth + 1);
  }
}

const CHAIN_KEYS: Record<string, string> = {
  scale: "scale",
  bank: "bank",
  anchor: "anchor",
  dict: "dictionary",
  dictionary: "dictionary",
  mode: "mode",
  n: "n",
};

/** Literal settings on the chain around a call: its scale, bank, voicing anchor, … */
function chainInfo(state: EditorState, call: SyntaxNode): ChainInfo {
  const info: ChainInfo = {};
  // Outermost first, so the innermost (first applied) call is read last and an outer
  // call of the same name wins, as it does when the pattern plays.
  for (const { name, call: c } of chainCalls(state, call).reverse()) {
    if (name === "chord" && isMethodCall(c)) info.chord = true;
    if (name === "voicing" || name === "voicings") info.voicing = true;
    const key = CHAIN_KEYS[name];
    if (!key || c === call) continue;
    const value = staticValue(state, argNodes(c.getChild("ArgList"))[0]);
    if (value !== undefined) info[key] = value;
  }
  return info;
}

/** What a string literal (or number) at `node` is used as, if the syntax tells. */
export function stringContext(
  state: EditorState,
  node: SyntaxNode,
  seen = new Set<string>(),
): StringSite | undefined {
  let child = node,
    parent = node.parent,
    section = false;
  for (let depth = 0; parent && depth < 32; depth++) {
    if (
      parent.name === "ArrayExpression" ||
      parent.name === "ParenthesizedExpression"
    ) {
      // Items of arrays inside constructors (arrange([4, "…"]), stack([…])).
    } else if (parent.name === "ArgList") {
      const call = parent.parent;
      if (call?.name !== "CallExpression") return;
      const name = calleeName(state, call) ?? "";
      if (CONSTRUCTORS.has(name) && !isMethodCall(call)) {
        if (name === "arrange") section = true;
        child = call;
        parent = call.parent;
        continue;
      }
      const arg = argNodes(parent).findIndex(
        (n) => n.from <= child.from && n.to >= child.to,
      );
      return {
        use: name,
        arg: Math.max(0, arg),
        call,
        chain: chainInfo(state, call),
        ...(section ? { section } : {}),
      };
    } else if (
      parent.name === "MemberExpression" &&
      parent.firstChild?.from === child.from
    ) {
      // A string a method is called on: `"c e g".note()`, `"0 2".scale("C:major")`.
      const call = parent.parent;
      if (call?.name !== "CallExpression") return;
      const calls = chainCalls(state, call);
      const value = [...calls]
        .reverse()
        .find(
          (c) =>
            VALUE_METHODS.has(c.name) &&
            !argNodes(c.call.getChild("ArgList")).length,
        );
      const scale = calls.some((c) => c.name === "scale");
      return {
        use: value?.name ?? (scale ? "n" : ""),
        arg: 0,
        call,
        chain: chainInfo(state, call),
      };
    } else break;
    child = parent;
    parent = parent.parent;
  }
  // A pattern kept in a constant is what its uses make it: `const changes = "<G A>"` is a
  // chord pattern once it is passed to chord(), also through cat(…).
  const equals = child.prevSibling,
    definition = equals?.name === "Equals" ? equals.prevSibling : null;
  if (
    parent?.name === "VariableDeclaration" &&
    definition?.name === "VariableDefinition"
  ) {
    const name = slice(state, definition);
    if (seen.has(name) || seen.size >= 8) return;
    seen.add(name);
    const uses: SyntaxNode[] = [];
    syntaxTree(state).iterate({
      enter(ref) {
        if (ref.name === "VariableName" && slice(state, ref.node) === name)
          uses.push(ref.node);
      },
    });
    let fallback: StringSite | undefined;
    for (const use of uses) {
      const used = stringContext(state, use, seen);
      if (used?.use) return used;
      fallback ??= used;
    }
    return fallback;
  }
  // `$: "bd sd"` or a bare string statement: a pattern of plain values.
  if (
    parent?.name === "ExpressionStatement" ||
    parent?.name === "LabeledStatement"
  )
    return { use: "", arg: 0, chain: {} };
}

/** Cycles per bar from literal .fast()/.slow() on the chain; undefined if computed. */
function chainSpeed(state: EditorState, site: StringSite) {
  if (
    !site.call ||
    site.use === "" ||
    ["mask", "chord", "anchor", "during"].includes(site.use)
  )
    return 1;
  let speed = 1;
  for (const { name, call } of chainCalls(state, site.call)) {
    if (name !== "fast" && name !== "slow") continue;
    if (call.from >= site.call.from && call.to <= site.call.to) continue;
    const value = staticValue(state, argNodes(call.getChild("ArgList"))[0]);
    if (typeof value !== "number" || !(value > 0)) return;
    speed = name === "fast" ? speed * value : speed / value;
  }
  return speed;
}

/** Whether the code declares `name` itself (then it is not the built-in). */
function declared(state: EditorState, name: string) {
  let found = false;
  syntaxTree(state).iterate({
    enter(ref) {
      if (found) return false;
      if (
        (ref.name === "VariableDefinition" || ref.name === "Label") &&
        slice(state, ref.node) === name
      )
        found = true;
    },
  });
  return found;
}

/* ---------- Step grid ---------- */

/** Where playback is: seconds on the playing score and its tempo; null while stopped. */
let playback: () => { seconds: number; bpm: number } | null = () => null;
export function setPlayback(get: typeof playback) {
  playback = get;
}

const bar = (value: number) => String(Math.round(value * 100) / 100);

/**
 * `speed` is cycles per bar: 1 normally, 2 after .fast(2); undefined when computed in code.
 * Rows are labeled in song bars, and a playhead follows playback while the tooltip is open.
 */
function gridElement(result: Grid | Error, speed: number | undefined) {
  const box = document.createElement("div");
  box.className = "ph-grid";
  if (result instanceof Error) {
    box.textContent = result.message;
    box.classList.add("ph-error");
    return box;
  }
  const { period, rows } = result;
  const perBar = speed ?? 1;
  const span = rows[0]?.span ?? 1;
  const heads: HTMLElement[] = [],
    beats: HTMLElement[] = [],
    labels: HTMLElement[] = [],
    steps: { el: HTMLElement; row: number; from: number; to: number }[] = [];
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = "ph-bar";
    const label = document.createElement("span");
    label.className = "ph-index";
    label.textContent = bar(1 + row.start / perBar);
    const track = document.createElement("div");
    track.className = "ph-track";
    track.style.setProperty("--lanes", String(Math.max(1, row.lanes.length)));
    // Lines: beats within one cycle, or cycles along a timeline row.
    track.style.setProperty("--ticks", String(row.span === 1 ? 4 : row.span));
    row.lanes.forEach((lane, l) =>
      lane.forEach((cell) => {
        const step = document.createElement("span");
        step.className = "ph-step";
        if (cell.continued) step.classList.add("ph-held");
        if (cell.off) step.classList.add("ph-off");
        step.style.left = `${cell.from * 100}%`;
        step.style.width = `calc(${(cell.to - cell.from) * 100}% - 2px)`;
        step.style.top = `calc(${l} * var(--lane))`;
        if (!cell.continued) step.textContent = cell.label;
        step.title =
          cell.label === cell.value
            ? cell.value
            : `${cell.value} → ${cell.label}`;
        track.append(step);
        steps.push({
          el: step,
          row: heads.length,
          from: cell.from,
          to: cell.to,
        });
      }),
    );
    const beat = document.createElement("span");
    beat.className = "ph-beat";
    beat.hidden = true;
    track.prepend(beat);
    beats.push(beat);
    const head = document.createElement("span");
    head.className = "ph-now";
    head.hidden = true;
    track.append(head);
    heads.push(head);
    labels.push(label);
    line.append(label, track);
    box.append(line);
    if (row.span > 1) {
      // Bar numbers along a timeline row.
      const ruler = document.createElement("div");
      ruler.className = "ph-ruler";
      const every = row.span <= 8 ? 1 : row.span <= 16 ? 2 : 4;
      for (let c = 0; c <= row.span; c += every) {
        const tick = document.createElement("span");
        tick.style.left = `${(c / row.span) * 100}%`;
        tick.textContent = bar(1 + (row.start + c) / perBar);
        ruler.append(tick);
      }
      box.append(ruler);
    }
  }
  const cycleWord =
    speed === 1
      ? "1 bar"
      : speed === undefined
        ? "1 cycle"
        : `${bar(1 / speed)} bar${1 / speed === 1 ? "" : "s"}`;
  const foot = document.createElement("div");
  foot.className = "ph-foot";
  foot.textContent =
    span > 1
      ? `${span} cycles (${cycleWord}/cycle)${period && period !== span ? ` · Repeats every ${period} cycles` : ""}`
      : `${cycleWord}/row${
          period === 1
            ? ""
            : period
              ? ` · Repeats every ${period} cycles`
              : " · first 4 shown"
        }`;
  if (result.note) foot.textContent += ` · ${result.note}`;
  const clock = document.createElement("div");
  clock.className = "ph-clock";
  clock.hidden = true;
  box.append(clock, foot);

  let shown = false,
    frames = 0;
  const update = () => {
    const now = playback();
    heads.forEach((h) => (h.hidden = true));
    beats.forEach((b) => (b.hidden = true));
    labels.forEach((l) => l.classList.remove("ph-current"));
    for (const step of steps) step.el.classList.remove("ph-active");
    if (!now) {
      clock.hidden = true;
      clock.textContent = "";
      clock.classList.remove("ph-playing");
      return;
    }
    clock.hidden = false;
    const bars = now.seconds / (240 / now.bpm),
      cycle = bars * perBar;
    const inCycle = period ? cycle % period : cycle;
    clock.classList.add("ph-playing");
    clock.textContent = `Now: bar ${Math.floor(bars) + 1}, beat ${Math.floor((bars % 1) * 4) + 1}${period && period > 1 ? `, cycle ${Math.floor(inCycle) + 1} of ${period}` : ""}`;
    const row = span > 1 ? 0 : Math.floor(inCycle);
    const at = span > 1 ? inCycle / span : inCycle % 1;
    if (row < heads.length && at < 1) {
      heads[row]!.hidden = false;
      heads[row]!.style.left = `${at * 100}%`;
      labels[row]!.classList.add("ph-current");
      // A cycle row lights its beat (a quarter); a timeline row lights the current cycle.
      const width = span > 1 ? 1 / span : 0.25;
      beats[row]!.hidden = false;
      beats[row]!.style.left = `${Math.floor(at / width) * width * 100}%`;
      beats[row]!.style.width = `${width * 100}%`;
      for (const step of steps)
        if (step.row === row && at >= step.from - 1e-9 && at < step.to - 1e-9)
          step.el.classList.add("ph-active");
    }
  };
  // Follow playback while the tooltip is on screen.
  const tick = () => {
    if (box.isConnected) shown = true;
    else if (shown || ++frames > 120) return;
    update();
    requestAnimationFrame(tick);
  };
  update();
  requestAnimationFrame(tick);
  return box;
}

/* ---------- Tooltip ---------- */

/** The tooltip body: explanation lines, in the color of the track under the pointer. */
function panel(view: EditorView, pos: number, lines: string[]) {
  const dom = document.createElement("div");
  dom.className = "pattern-help";
  const color = view
    .domAtPos(pos)
    .node.parentElement?.closest<HTMLElement>(".cm-track");
  if (color)
    dom.style.setProperty("--track", color.style.getPropertyValue("--track"));
  lines.forEach((line, i) => {
    const p = document.createElement("p");
    // "symbol  explanation": the symbol is set off as code; a name's signature gets a
    // line of its own above the explanation.
    const split = line.indexOf("  ");
    if (split > 0) {
      const code = document.createElement("code");
      code.textContent = line.slice(0, split);
      p.append(code, ` ${line.slice(split).trim()}`);
      if (i === 0 && /^[.\w$]/.test(line)) dom.classList.add("ph-signature");
    } else p.textContent = line;
    dom.append(p);
  });
  return dom;
}

interface Found {
  from: number;
  to: number;
  dom: HTMLElement;
  /** Keeps a control's widget in step with the code while the tooltip is open. */
  update?: ControlWidget["update"];
  /** Opens on a click as well: a name, a string, or a number that has a widget. */
  direct?: boolean;
}

/** Seconds per cycle of the playing song, for effects timed in cycles. */
const cycleSeconds = () => {
  const now = playback();
  return now ? 240 / now.bpm : undefined;
};

async function content(
  view: EditorView,
  pos: number,
  side: -1 | 1,
): Promise<Found | undefined> {
  const h = await loadHelp();
  const { state } = view;
  const node = syntaxTree(state).resolveInner(pos, side);
  if (node.name === "VariableName" || node.name === "PropertyName") {
    const name = slice(state, node);
    const member =
      node.name === "PropertyName" && node.parent?.name === "MemberExpression";
    if (node.name === "VariableName" && declared(state, name)) return;
    if (node.name === "PropertyName" && !member) return;
    const lines = h.nameHelp(name, { member });
    if (!lines) return;
    const dom = panel(view, pos, lines);
    // A sound control shows what it does and can be turned from here.
    const widget = controlWidget(view, node, cycleSeconds);
    if (widget) dom.append(widget.dom);
    return {
      from: node.from,
      to: node.to,
      dom,
      update: widget?.update,
      direct: true,
    };
  }
  const quoted = node.name === "String" || node.name === "TemplateString";
  if (!quoted && node.name !== "Number") return;
  const found = stringContext(state, node);
  if (!found) return;
  const site = { ...found, optIns: h.documentOptIns(state.doc.toString()) };
  // A number explains itself only as a control's value (`.lpf(800)`, `note(60)`).
  if (!quoted && !h.controlHelp(site.use)) return;
  const raw = slice(state, node);
  if (quoted && (raw.includes("${") || raw.includes("\\"))) return;
  const body = quoted ? raw.slice(1, -1) : raw;
  const offset = Math.max(
    0,
    Math.min(body.length - 1, pos - node.from - (quoted ? 1 : 0)),
  );
  const widget =
    controlWidget(view, node, cycleSeconds) ??
    // A synth in s("…") shows its wave.
    (quoted && (site.use === "s" || site.use === "sound")
      ? soundWidget(view, node, pos, h.soundWave, cycleSeconds)
      : undefined);
  const lines =
    // Walzer's .duck(amount, release) is not the reference's duck control.
    (widget && site.use === "duck" && h.nameHelp("duck", { member: true })) ||
    (quoted ? h.tokenLines(body, offset, site) : h.valueLines(body, site));
  if (site.section) lines.push("arrange() section");
  if (!lines.length && !body.trim()) return;
  const dom = panel(view, pos, lines);
  if (widget) dom.append(widget.dom);
  // One plain value has no steps to lay out; its widget says more.
  if (quoted && body.trim() && h.hasGrid(site) && !widget?.plain) {
    let grid: Grid | Error;
    try {
      grid = h.patternGrid(body, site);
    } catch (error) {
      grid = error as Error;
    }
    dom.append(gridElement(grid, chainSpeed(state, site)));
  }
  return {
    from: node.from,
    to: node.to,
    dom,
    update: widget?.update,
    direct: quoted || !!widget,
  };
}

/* ---------- Help opened by a click ---------- */

/** The help a click opened; it stays while its widget is used and through undo. */
const pin = StateEffect.define<Tooltip | null>();
const pinned = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(pin)) return effect.value;
    if (!value) return value;
    // Typing, or moving the cursor, puts it away.
    if (["input", "delete", "select"].some((event) => tr.isUserEvent(event)))
      return null;
    if (!tr.docChanged) return value;
    const pos = tr.changes.mapPos(value.pos, -1, MapMode.TrackDel);
    return pos === null
      ? null
      : {
          ...value,
          pos,
          end:
            value.end === undefined ? undefined : tr.changes.mapPos(value.end),
        };
  },
  provide: (field) => showTooltip.from(field),
});
const unpin = (view: EditorView) => {
  if (!view.state.field(pinned, false)) return false;
  view.dispatch({ effects: pin.of(null) });
  return true;
};

async function openAt(view: EditorView, pos: number, side: -1 | 1) {
  const doc = view.state.doc;
  const found = await content(view, pos, side);
  if (!found?.direct || view.state.doc !== doc) return;
  const tooltip: Tooltip = {
    pos: found.from,
    end: found.to,
    above: true,
    create(view) {
      // A press anywhere but in the help or the code closes it; so does Escape (in the
      // code it is the editor's key).
      const away = (event: Event) => {
        const target = event.target as Node;
        if (!found.dom.contains(target) && !view.dom.contains(target))
          unpin(view);
      };
      const escape = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || view.dom.contains(event.target as Node))
          return;
        const inside = found.dom.contains(event.target as Node);
        unpin(view);
        if (inside) view.focus();
      };
      document.addEventListener("pointerdown", away, true);
      document.addEventListener("keydown", escape);
      return {
        dom: found.dom,
        update: found.update,
        destroy() {
          document.removeEventListener("pointerdown", away, true);
          document.removeEventListener("keydown", escape);
        },
      };
    },
  };
  view.dispatch({ effects: [pin.of(tooltip), closeHoverTooltips] });
}

const openOnClick = EditorView.domEventHandlers({
  click(event, view) {
    if (
      event.button !== 0 ||
      event.detail !== 1 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !view.state.selection.main.empty
    )
      return;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const box = pos === null ? null : view.coordsAtPos(pos);
    const reach = view.defaultCharacterWidth;
    // Only on a character, not in the empty space beside or below the code.
    if (
      pos === null ||
      !box ||
      event.clientY < box.top ||
      event.clientY > box.bottom ||
      event.clientX < box.left - reach ||
      event.clientX > box.right + reach
    )
      return;
    void openAt(view, pos, event.clientX < box.left ? -1 : 1);
  },
});

export const patternHelp = [
  hoverTooltip(
    async (view, pos, side) => {
      // What a click opened is already there.
      const open = view.state.field(pinned, false);
      if (open && pos >= open.pos && pos <= (open.end ?? open.pos)) return null;
      const found = await content(view, pos, side);
      if (!found) return null;
      return {
        pos: found.from,
        end: found.to,
        above: true,
        create: () => ({ dom: found.dom, update: found.update }),
      };
    },
    { hoverTime: 350 },
  ),
  pinned,
  openOnClick,
  keymap.of([{ key: "Escape", run: unpin }]),
];
