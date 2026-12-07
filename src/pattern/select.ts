// Selection and patterns of patterns: an index (or name) pattern picks which pattern or
// function plays.

import {
  Pattern,
  patternify,
  reify,
  silence,
  stack,
  type PatternLike,
} from "./pattern.ts";
import { resetJoin } from "./joins.ts";
import {
  addMethods,
  applyFn,
  curry,
  isObject,
  toNumber,
  type Arg,
  type PatFn,
} from "./define.ts";

type Choices<T> =
  readonly PatternLike<T>[] | Readonly<Record<string, PatternLike<T>>>;

declare module "./pattern.ts" {
  interface Pattern<T> {
    pick(choices: Choices<any>): Pattern<any>;
    pickmod(choices: Choices<any>): Pattern<any>;
    pickOut(choices: Choices<any>): Pattern<any>;
    pickmodOut(choices: Choices<any>): Pattern<any>;
    pickRestart(choices: Choices<any>): Pattern<any>;
    pickmodRestart(choices: Choices<any>): Pattern<any>;
    pickReset(choices: Choices<any>): Pattern<any>;
    pickmodReset(choices: Choices<any>): Pattern<any>;
    inhabit(choices: Choices<any>): Pattern<any>;
    pickSqueeze(choices: Choices<any>): Pattern<any>;
    inhabitmod(choices: Choices<any>): Pattern<any>;
    pickmodSqueeze(choices: Choices<any>): Pattern<any>;
    squeeze(other: PatternLike<any>): Pattern<any>;
    reset(trigger: PatternLike<unknown>): Pattern<T>;
    restart(trigger: PatternLike<unknown>): Pattern<T>;
    resetAll(trigger: PatternLike<unknown>): Pattern<T>;
    restartAll(trigger: PatternLike<unknown>): Pattern<T>;
    pickF(indices: Arg<number>, fns: readonly PatFn<T>[]): Pattern<any>;
    pickmodF(indices: Arg<number>, fns: readonly PatFn<T>[]): Pattern<any>;
  }
}

// ---------------------------------------------------------------------------------------
// Picking patterns

type Mode = "clamp" | "wrap";

/** The pattern chosen by an index (or a name, for object choices). */
function chooser<T>(
  choices: Choices<T>,
  mode: Mode,
): (key: unknown) => Pattern<T> | undefined {
  if (Array.isArray(choices)) {
    const pats = (choices as readonly PatternLike<T>[]).map((c) => reify<T>(c));
    const n = pats.length;
    return (key) => {
      if (n === 0) return undefined;
      const i = Math.round(toNumber(key, "pick"));
      const index =
        mode === "wrap" ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
      return pats[index];
    };
  }
  const table = choices as Readonly<Record<string, PatternLike<T>>>;
  const pats = new Map(
    Object.entries(table).map(([k, v]) => [k, reify<T>(v)] as const),
  );
  return (key) => pats.get(String(key));
}

type Join = "inner" | "outer" | "squeeze" | "reset" | "restart";

function pickImpl<T>(
  indices: Pattern<unknown>,
  choices: Choices<T>,
  mode: Mode,
  join: Join,
): Pattern<T> {
  const choose = chooser(choices, mode);
  const pats = indices
    .fmap((key) => choose(key) ?? (silence as Pattern<T>))
    .filterValues((p) => p !== silence);
  switch (join) {
    case "inner":
      return pats.innerJoin();
    case "outer":
      return pats.outerJoin();
    case "squeeze":
      return pats.squeezeJoin();
    case "reset":
      return resetJoin(pats, false);
    case "restart":
      return resetJoin(pats, true);
  }
}

function definePick(names: string[], mode: Mode, join: Join) {
  addMethods(names, (indices, choices: Choices<unknown>) =>
    pickImpl(indices, choices, mode, join),
  );
  return curry(1, (indices, choices: Choices<unknown>) =>
    pickImpl(indices, choices, mode, join),
  );
}

/**
 * For each index (or name) event, plays the chosen pattern within that event; the
 * structure comes from the chosen pattern. Indices are rounded and clamped.
 */
export const pick = definePick(["pick"], "clamp", "inner");
/** Like pick; indices wrap around. */
export const pickmod = definePick(["pickmod"], "wrap", "inner");
/** Like pick, keeping the wholes of the index events. */
export const pickOut = definePick(["pickOut"], "clamp", "outer");
export const pickmodOut = definePick(["pickmodOut"], "wrap", "outer");
/** The chosen pattern restarts from cycle 0 at each index onset. */
export const pickRestart = definePick(["pickRestart"], "clamp", "restart");
export const pickmodRestart = definePick(["pickmodRestart"], "wrap", "restart");
/** The chosen pattern restarts from the start of its current cycle at each index onset. */
export const pickReset = definePick(["pickReset"], "clamp", "reset");
export const pickmodReset = definePick(["pickmodReset"], "wrap", "reset");
/** A whole cycle of the chosen pattern is squeezed into each index event. */
export const inhabit = definePick(
  ["inhabit", "pickSqueeze"],
  "clamp",
  "squeeze",
);
export const pickSqueeze = inhabit;
export const inhabitmod = definePick(
  ["inhabitmod", "pickmodSqueeze"],
  "wrap",
  "squeeze",
);
export const pickmodSqueeze = inhabitmod;

/**
 * The reference's `p.squeeze(x)` (`p.set.squeeze(x)`): each event of p holds a whole cycle of
 * x (arrays become a sequence). For the Haskell library's `squeeze "0 1" [a, b]`, use `inhabit`.
 */
export const squeeze = curry(1, (pat, other: PatternLike<unknown>) =>
  squeezeImpl(pat, other),
);

function squeezeImpl(pat: Pattern, other: PatternLike<unknown>): Pattern {
  return pat.set.squeeze(other);
}

addMethods(["squeeze"], squeezeImpl);

// ---------------------------------------------------------------------------------------
// Restarting on triggers (the Haskell library's `reset` and `restart`)

function triggered<T>(
  pat: Pattern<T>,
  trigger: PatternLike<unknown>,
  restart: boolean,
): Pattern<T> {
  return resetJoin(
    reify(trigger)
      .filterValues((v) => Boolean(v))
      .fmap(() => pat),
    restart,
  );
}

/** At each truthy trigger the pattern starts again from the start of its current cycle. */
export const reset = curry(1, (pat, trigger: PatternLike<unknown>) =>
  triggered(pat, trigger, false),
);
/** At each truthy trigger the pattern starts again from cycle 0. */
export const restart = curry(1, (pat, trigger: PatternLike<unknown>) =>
  triggered(pat, trigger, true),
);
addMethods(["reset", "resetAll"], (pat, trigger) =>
  triggered(pat, trigger, false),
);
addMethods(["restart", "restartAll"], (pat, trigger) =>
  triggered(pat, trigger, true),
);

// ---------------------------------------------------------------------------------------
// Picking functions

function pickFImpl<T>(
  pat: Pattern<T>,
  indices: Arg<number>,
  fns: readonly PatFn<T>[],
  mode: Mode,
): Pattern<any> {
  const n = fns.length;
  if (n === 0) return silence;
  const results = fns.map((fn) => applyFn(fn, pat));
  return reify(indices)
    .fmap((key) => {
      const i = Math.round(toNumber(key, "pickF"));
      const index =
        mode === "wrap" ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
      return results[index]!;
    })
    .innerJoin();
}

/** Per index event, plays the chosen function applied to the pattern. */
export const pickF = curry(
  2,
  (pat, indices: Arg<number>, fns: readonly PatFn[]) =>
    pickFImpl(pat, indices, fns, "clamp"),
);
export const pickmodF = curry(
  2,
  (pat, indices: Arg<number>, fns: readonly PatFn[]) =>
    pickFImpl(pat, indices, fns, "wrap"),
);
addMethods(["pickF"], (pat, indices, fns) =>
  pickFImpl(pat, indices, fns, "clamp"),
);
addMethods(["pickmodF"], (pat, indices, fns) =>
  pickFImpl(pat, indices, fns, "wrap"),
);

// ---------------------------------------------------------------------------------------
// Crossfading

function scaleGain(value: unknown, factor: number): unknown {
  if (isObject(value)) {
    const gain = value.gain === undefined ? 1 : Number(value.gain);
    return { ...value, gain: gain * factor };
  }
  return { value, gain: factor };
}

/** Plays both patterns with complementary gain: 0 → only a, 0.5 → both full, 1 → only b. */
export function xfade(
  a: PatternLike<any>,
  amount: Arg<number>,
  b: PatternLike<any>,
): Pattern<any> {
  const pa = reify(a);
  const pb = reify(b);
  return patternify([amount], (x) => {
    const v = toNumber(x, "xfade");
    const ga = Math.min(1, Math.max(0, 2 * (1 - v)));
    const gb = Math.min(1, Math.max(0, 2 * v));
    return stack(
      pa.fmap((value) => scaleGain(value, ga)),
      pb.fmap((value) => scaleGain(value, gb)),
    );
  });
}
