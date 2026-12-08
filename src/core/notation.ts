// Walzer's notation strings: a compact way to write the steps of a bar.
//
//   "a b c"       steps share the bar (or the step that encloses them) evenly
//   "[a b] c"     a group takes one step
//   "<a b>"       one per bar, in turn
//   "[a, b]"      at the same time
//   "[a|b]"       one of them, picked at random each round
//   "~" "-"       a rest
//   "a _ _ b"     "_" holds the step before it
//   "a*3" "a/2"   three times inside its step; stretched over two rounds
//   "a@3"         three times as long as its neighbours
//   "a!3"         the same step three times
//   "a?" "a?.3"   left out at random (half the time, or with this chance)
//   "0..3"        the steps 0 1 2 3
//   "a(3,8)"      three hits spread evenly over eight steps; "a(3,8,2)" turned by two
//   "[a b c]%8"   eight steps per round taken from the sequence, carrying on where the
//                 round before stopped
//
// A string is parsed into a small tree once. `stepsBetween` then lays the tree out over
// a range of rounds and returns the steps that start there; `heldAt` returns what the tree
// holds at one moment (how the settings beside the notes are read). Notation of this kind
// is older than Walzer (README.md credits where it comes from); this reader and its rules
// are Walzer's own.

import { randAt, streamSeed } from "./seeded.ts";

export type NotationNode =
  /** `at` is the atom's character offset in the string (for editor highlighting). */
  | { type: "atom"; value: string; at: number }
  | { type: "seq" | "alt"; children: NotationNode[]; weights: number[] }
  | { type: "stack"; children: NotationNode[] }
  | { type: "choice"; children: NotationNode[]; at: number }
  | { type: "rate"; factor: number; child: NotationNode }
  | { type: "maybe"; chance: number; child: NotationNode; at: number }
  /**
   * `child(3,8,2)`: `steps` steps a round, of which `pulses` play, spread evenly and turned
   * by `turn` steps. Each number is a list, one entry per round in turn (`<3 5>`).
   */
  | {
      type: "rhythm";
      child: NotationNode;
      pulses: number[];
      steps: number[];
      turn: number[];
    }
  /** `per` steps a round from the children in turn; a weight is a whole number of steps. */
  | { type: "steps"; children: NotationNode[]; weights: number[]; per: number };

/** One step of a laid-out string. Times count rounds of the string (bars, unless slowed). */
export interface Step {
  value: string;
  start: number;
  length: number;
  /** Offset of the atom in the string. */
  at: number;
}

/** An error in a notation string, with the offset of the character it is about. */
export class NotationError extends Error {
  /** Where in the song's code, once the string's place there is known. */
  offset?: number;
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
    this.name = "NotationError";
  }
}

const LIMITS = { length: 10_000, depth: 16, elements: 4096, steps: 100_000 };
const EPS = 1e-9;
const RESTS = new Set(["~", "-", "."]);
const PLAIN = String.raw`[^\s\[\]<>,|*/@!?%()]`;
/** One number of a rhythm "(3,8,2)": a whole number, or one per round as "<3 5>". */
const COUNT = String.raw`\s*(?:-?\d+|<[\d\s-]+>)\s*`;
/**
 * Tokens: "(3,8)", brackets and separators, a modifier with its number, and steps. A
 * slash before a capital note letter belongs to a chord symbol (D/F#), not to "/2".
 */
const TOKEN = new RegExp(
  String.raw`\(${COUNT},${COUNT}(?:,${COUNT})?\)|[\[\]<>,|()]|[*/@!?%]${PLAIN}*|(?:${PLAIN}|\/(?=[A-G]))+`,
  "g",
);
const NUMBER = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const RANGE = /^(-?\d+)\.\.(-?\d+)$/;
const MODIFIER = /^[*/@!?%(]/;

export const isRest = (value: string) => RESTS.has(value);

/**
 * Which of `steps` steps are hits when `pulses` are spread as evenly as possible, by the
 * grouping method of Bjorklund's algorithm (E. Bjorklund, "The Theory of Rep-Rate Pattern
 * Generation in the SNS Timing System", 2003): the hits each take a rest until one kind of
 * group is left over, then the groups take the leftovers, and so on. `rotation` turns the
 * result that many steps later.
 */
export function euclidHits(
  pulses: number,
  steps: number,
  rotation = 0,
): boolean[] {
  if (pulses <= 0) return Array.from({ length: steps }, () => false);
  let groups: boolean[][] = Array.from({ length: pulses }, () => [true]);
  let rest: boolean[][] = Array.from({ length: steps - pulses }, () => [false]);
  while (rest.length > 1) {
    const pairs = Math.min(groups.length, rest.length);
    const joined = groups.slice(0, pairs).map((g, i) => [...g, ...rest[i]!]);
    rest = groups.length > pairs ? groups.slice(pairs) : rest.slice(pairs);
    groups = joined;
  }
  const hits = [...groups, ...rest].flat();
  return hits.map((_, i) => hits[(((i - rotation) % steps) + steps) % steps]!);
}

const cache = new Map<string, NotationNode>();

/** Parses a notation string. Throws NotationError. */
export function parseNotation(source: string): NotationNode {
  const hit = cache.get(source);
  if (hit) return hit;
  if (source.length > LIMITS.length)
    throw new NotationError(
      `A notation string has at most ${LIMITS.length.toLocaleString("en")} characters.`,
      0,
    );
  const matches = [...source.matchAll(TOKEN)];
  const tokens = matches.map((m) => m[0]);
  const offset = (i: number) => matches[i]?.index ?? source.length;
  let at = 0;
  let count = 0;

  const amount = (token: string, where: number, max: number) => {
    const text = token.slice(1);
    const n = Number(text);
    if (!NUMBER.test(text) || !(n > 0) || n > max)
      throw new NotationError(
        `"${token[0]}" needs a number above 0 and at most ${max}.`,
        where,
      );
    return n;
  };
  const whole = (token: string, where: number, max: number) => {
    const n = amount(token, where, max);
    if (!Number.isInteger(n))
      throw new NotationError(`"${token[0]}" needs a whole number.`, where);
    return n;
  };

  function group(close: string | undefined, depth: number): NotationNode {
    if (depth > LIMITS.depth)
      throw new NotationError(
        "The brackets are nested too deeply.",
        offset(at),
      );
    const opened = at ? offset(at - 1) : 0;
    const branches: NotationNode[] = [];
    let separator = "";
    let children: NotationNode[] = [];
    let weights: number[] = [];
    const flush = (where: number) => {
      if (!children.length)
        throw new NotationError("A step is missing here.", where);
      branches.push(
        close === ">"
          ? { type: "alt", children, weights }
          : children.length === 1 && weights[0] === 1
            ? children[0]!
            : { type: "seq", children, weights },
      );
      children = [];
      weights = [];
    };
    while (at < tokens.length && tokens[at] !== close) {
      const where = offset(at);
      const token = tokens[at++]!;
      if (token === "," || token === "|") {
        if (separator && separator !== token)
          throw new NotationError('Put "," and "|" in separate groups.', where);
        separator = token;
        flush(where);
        continue;
      }
      if (token === "]" || token === ">" || token === ")")
        throw new NotationError(`"${token}" closes nothing.`, where);
      if (token === "(")
        throw new NotationError(
          'Write a rhythm as "a(3,8)": hits, then steps.',
          where,
        );
      if (MODIFIER.test(token))
        throw new NotationError(
          `"${token[0]}" must follow a step or a group.`,
          where,
        );
      if (token === "_") {
        // A hold makes the step before it one unit longer.
        if (!children.length)
          throw new NotationError('"_" needs a step before it.', where);
        weights[weights.length - 1]! += 1;
        continue;
      }
      const range = RANGE.exec(token);
      let nodes: NotationNode[];
      if (token === "[" || token === "<")
        nodes = [group(token === "[" ? "]" : ">", depth + 1)];
      else if (range) {
        const first = Number(range[1]);
        const last = Number(range[2]);
        const length = Math.abs(last - first) + 1;
        if (length > 64)
          throw new NotationError("A range has at most 64 steps.", where);
        nodes = Array.from({ length }, (_, i) => ({
          type: "atom" as const,
          value: String(first + (last >= first ? i : -i)),
          at: where,
        }));
      } else nodes = [{ type: "atom", value: token, at: where }];
      let weight = 1;
      let copies = 1;
      while (MODIFIER.test(tokens[at] ?? "")) {
        const here = offset(at);
        const modifier = tokens[at++]!;
        const kind = modifier[0];
        if (modifier === "(")
          throw new NotationError(
            'Write a rhythm as "a(3,8)": hits, then steps.',
            here,
          );
        if (kind === "(") {
          const counts = modifier.slice(1, -1).split(",");
          const [pulses = [], steps = [], turn = [0]] = counts.map((count) =>
            (count.match(/-?\d+/g) ?? []).map(Number),
          );
          // A count is a whole number, or several in "< >", one per round.
          const written = counts.every((count) =>
            /^\s*(-?\d+|<\s*-?\d+(\s+-?\d+)*\s*>)\s*$/.test(count),
          );
          // Hits and steps of the same round: the lists start over together after
          // `pulses.length * steps.length` rounds.
          const fits = (k: number) =>
            pulses[k % pulses.length]! <= steps[k % steps.length]!;
          if (
            !written ||
            counts.length > 3 ||
            !pulses.length ||
            !steps.length ||
            !turn.length ||
            steps.some((n) => n < 1 || n > 64) ||
            pulses.some((n) => n < 0) ||
            !Array.from({ length: pulses.length * steps.length }, (_, k) =>
              fits(k),
            ).every(Boolean)
          )
            throw new NotationError(
              'A rhythm "(hits,steps)" needs hits ≤ steps and 1 to 64 steps.',
              here,
            );
          nodes = nodes.map((child) => ({
            type: "rhythm",
            child,
            pulses,
            steps,
            turn,
          }));
        } else if (kind === "?") {
          const chance =
            modifier.length === 1 ? 0.5 : amount(modifier, here, 1);
          nodes = nodes.map((child) => ({
            type: "maybe",
            chance,
            child,
            at: here,
          }));
        } else if (kind === "!")
          copies *= modifier.length === 1 ? 2 : whole(modifier, here, 64);
        else if (kind === "@") weight *= amount(modifier, here, 256);
        else if (kind === "%") {
          const per = whole(modifier, here, 256);
          nodes = nodes.map((node) => {
            const list =
              node.type === "seq" ? node : { children: [node], weights: [1] };
            if (list.weights.some((w) => !Number.isInteger(w)))
              throw new NotationError(
                'With "%", "@" takes whole numbers of steps.',
                here,
              );
            return { ...list, type: "steps", per };
          });
        } else {
          const n = amount(modifier, here, 64);
          // "*" and "/" undo each other, so both stay between 1/64 and 64.
          if (n < 1 / 64)
            throw new NotationError(
              `"${kind}" needs a number between 1/64 and 64.`,
              here,
            );
          nodes = nodes.map((child) => ({
            type: "rate",
            factor: kind === "*" ? n : 1 / n,
            child,
          }));
        }
      }
      for (let i = 0; i < copies; i++)
        for (const node of nodes) {
          children.push(node);
          weights.push(weight);
          if (++count > LIMITS.elements)
            throw new NotationError("The string has too many steps.", where);
        }
    }
    if (close && tokens[at++] !== close)
      throw new NotationError(`"${close}" is missing.`, opened);
    flush(close ? opened : source.length);
    if (branches.length === 1) return branches[0]!;
    return separator === "|"
      ? { type: "choice", children: branches, at: opened }
      : { type: "stack", children: branches };
  }

  if (!tokens.length) throw new NotationError("The string is empty.", 0);
  const tree = group(undefined, 0);
  if (cache.size > 2000) cache.clear();
  cache.set(source, tree);
  return tree;
}

interface Laid extends Step {
  /** True when an enclosing step cut off its beginning: it does not start here. */
  cut: boolean;
}

interface Budget {
  left: number;
}
const spend = (budget: Budget) => {
  if (--budget.left < 0)
    throw new Error("The notation expands into too many steps.");
};

/**
 * Lays round `round` of `child` into the slot that starts at `begin` and is `width`
 * long, as far as the window [from, to) reaches. What sticks out of the slot is cut off.
 */
function fill(
  child: NotationNode,
  round: number,
  begin: number,
  width: number,
  from: number,
  to: number,
  seed: number,
  budget: Budget,
  out: Laid[],
) {
  const lo = Math.max(from, begin);
  const hi = Math.min(to, begin + width);
  if (hi <= lo + EPS) return;
  for (const step of lay(
    child,
    round + (lo - begin) / width,
    round + (hi - begin) / width,
    seed,
    budget,
  )) {
    const head = Math.max(round, step.start);
    const tail = Math.min(round + 1, step.start + step.length);
    if (tail <= head + EPS) continue;
    out.push({
      value: step.value,
      at: step.at,
      start: begin + (head - round) * width,
      length: (tail - head) * width,
      cut: step.cut || step.start < round - EPS,
    });
  }
}

/**
 * Lays `node` out over the rounds [from, to) and returns every step that reaches into
 * that window, with its whole extent.
 */
function lay(
  node: NotationNode,
  from: number,
  to: number,
  seed: number,
  budget: Budget,
): Laid[] {
  if (!Number.isFinite(from) || !Number.isFinite(to))
    throw new Error("The notation expands into too many steps.");
  spend(budget);
  if (to <= from) return [];
  const out: Laid[] = [];
  switch (node.type) {
    case "atom":
      if (!isRest(node.value))
        for (let k = Math.floor(from + EPS); k < to - EPS; k++) {
          spend(budget);
          out.push({
            value: node.value,
            start: k,
            length: 1,
            at: node.at,
            cut: false,
          });
        }
      return out;
    case "stack":
      return node.children.flatMap((child) =>
        lay(child, from, to, seed, budget),
      );
    case "choice":
      // One child for each round, the same one whenever the round is asked for.
      for (let k = Math.floor(from + EPS); k < to - EPS; k++) {
        const pick = Math.floor(
          randAt(k, streamSeed(seed, node.at)) * node.children.length,
        );
        const first = Math.max(from, k);
        // A slowed choice can reach back before its round: only what starts in it counts.
        out.push(
          ...lay(
            node.children[pick]!,
            first,
            Math.min(to, k + 1),
            seed,
            budget,
          ).filter((step) => step.start >= first - EPS),
        );
      }
      return out;
    case "rate":
      return lay(
        node.child,
        from * node.factor,
        to * node.factor,
        seed,
        budget,
      ).map((step) => ({
        ...step,
        start: step.start / node.factor,
        length: step.length / node.factor,
      }));
    case "maybe":
      return lay(node.child, from, to, seed, budget).filter(
        (step) => randAt(step.start, streamSeed(seed, node.at)) >= node.chance,
      );
    case "alt": {
      // One child per round: the sequence, stretched to a round for each unit of weight.
      const total = node.weights.reduce((sum, w) => sum + w, 0);
      return lay(
        { type: "seq", children: node.children, weights: node.weights },
        from / total,
        to / total,
        seed,
        budget,
      ).map((step) => ({
        ...step,
        start: step.start * total,
        length: step.length * total,
      }));
    }
    case "seq": {
      const total = node.weights.reduce((sum, w) => sum + w, 0);
      for (let k = Math.floor(from + EPS); k < to - EPS; k++) {
        let offset = 0;
        node.children.forEach((child, i) => {
          const width = node.weights[i]! / total;
          fill(child, k, k + offset, width, from, to, seed, budget, out);
          offset += width;
        });
      }
      return out;
    }
    case "rhythm": {
      const pick = (list: number[], k: number) =>
        list[((k % list.length) + list.length) % list.length]!;
      for (let k = Math.floor(from + EPS); k < to - EPS; k++) {
        spend(budget);
        const steps = pick(node.steps, k);
        euclidHits(pick(node.pulses, k), steps, pick(node.turn, k)).forEach(
          (hit, i) => {
            if (hit)
              fill(
                node.child,
                k,
                k + i / steps,
                1 / steps,
                from,
                to,
                seed,
                budget,
                out,
              );
          },
        );
      }
      return out;
    }
    case "steps": {
      // The children in turn, `per` steps to a round; `pass` counts the turns.
      const total = node.weights.reduce((sum, w) => sum + w, 0);
      const first = Math.floor((from * node.per) / total + EPS) - 1;
      for (let pass = first; (pass * total) / node.per < to - EPS; pass++) {
        let offset = 0;
        node.children.forEach((child, i) => {
          const width = node.weights[i]! / node.per;
          const begin = (pass * total + offset) / node.per;
          fill(child, pass, begin, width, from, to, seed, budget, out);
          offset += node.weights[i]!;
        });
      }
      return out;
    }
  }
}

/** The steps of `node` that start in the rounds [from, to), in time order. */
export function stepsBetween(
  node: NotationNode,
  from: number,
  to: number,
  seed = 0,
): Step[] {
  const steps = lay(node, from, to, seed, { left: LIMITS.steps * 4 })
    .filter((s) => !s.cut && s.start >= from - EPS && s.start < to - EPS)
    .map(({ value, start, length, at }) => ({
      value,
      // A long alternation leaves rounding errors of 1e-15 or so.
      start:
        Math.abs(start - Math.round(start)) < EPS ? Math.round(start) : start,
      length,
      at,
    }));
  if (steps.length > LIMITS.steps)
    throw new Error("The notation expands into too many steps.");
  return steps.sort((a, b) => a.start - b.start);
}

/** How far into a step a moment is read: a millionth of a round past it. */
const INSIDE = 1e-6;

/** The steps `node` holds at the moment `time` (several for stacked steps). */
export function heldAt(node: NotationNode, time: number, seed = 0): Step[] {
  const moment = time + INSIDE;
  // A short window first. Notation slowed a thousand times or more turns it into less
  // than the layout tells apart, and then a longer one finds the step.
  for (const reach of [INSIDE, 0.01]) {
    const steps = lay(node, moment, moment + reach, seed, {
      left: LIMITS.steps,
    });
    if (steps.length)
      return steps.filter(
        (s) => s.start <= moment && moment < s.start + s.length,
      );
  }
  return [];
}

/**
 * The on/off steps of a Euclidean rhythm as notation: `pulses` hits spread as evenly as
 * possible over `steps`, turned by `rotation` steps. `euclid(3, 8)` is "x ~ ~ x ~ ~ x ~",
 * which is also what "x(3,8)" means inside a string.
 */
export function euclid(pulses: number, steps: number, rotation = 0): string {
  if (
    !Number.isInteger(steps) ||
    steps < 1 ||
    steps > 64 ||
    !Number.isInteger(pulses) ||
    pulses < 0 ||
    pulses > steps ||
    !Number.isInteger(rotation)
  )
    throw new Error(
      "euclid() needs whole numbers with 0 ≤ pulses ≤ steps ≤ 64.",
    );
  return euclidHits(pulses, steps, rotation)
    .map((hit) => (hit ? "x" : "~"))
    .join(" ");
}
