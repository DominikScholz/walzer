// Notation strings (src/core/notation.ts): what each piece of the notation lays out over
// the bars, the errors of strings that cannot be read, and the limits.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NotationError,
  euclid,
  euclidHits,
  heldAt,
  parseNotation,
  stepsBetween,
} from "../src/core/notation.ts";

const round = (x: number) => Math.round(x * 1e6) / 1e6;
/** The steps of rounds [from, to) as [value, start, length]. */
const steps = (text: string, from = 0, to = 1, seed = 0) =>
  stepsBetween(parseNotation(text), from, to, seed).map((s) => [
    s.value,
    round(s.start),
    round(s.length),
  ]);
/** The values of rounds [from, to), in time order. */
const values = (text: string, from = 0, to = 1, seed = 0) =>
  stepsBetween(parseNotation(text), from, to, seed).map((s) => s.value);
const starts = (text: string, from = 0, to = 1, seed = 0) =>
  stepsBetween(parseNotation(text), from, to, seed).map((s) => round(s.start));
const error = (text: string) => {
  try {
    parseNotation(text);
  } catch (e) {
    assert.ok(e instanceof NotationError, `${text}: ${String(e)}`);
    return e;
  }
  assert.fail(`"${text}" was read without an error`);
};

test("steps share the round evenly; a group takes one step", () => {
  assert.deepEqual(steps("a b c d"), [
    ["a", 0, 0.25],
    ["b", 0.25, 0.25],
    ["c", 0.5, 0.25],
    ["d", 0.75, 0.25],
  ]);
  assert.deepEqual(steps("[a b] c"), [
    ["a", 0, 0.25],
    ["b", 0.25, 0.25],
    ["c", 0.5, 0.5],
  ]);
  assert.deepEqual(steps("a [b [c d]]"), [
    ["a", 0, 0.5],
    ["b", 0.5, 0.25],
    ["c", 0.75, 0.125],
    ["d", 0.875, 0.125],
  ]);
  // Every round is the same.
  assert.deepEqual(steps("a b", 3, 4), [
    ["a", 3, 0.5],
    ["b", 3.5, 0.5],
  ]);
  assert.deepEqual(steps("a"), [["a", 0, 1]]);
});

test("< > plays one step per round, in turn", () => {
  assert.deepEqual(steps("<a b c>", 0, 4), [
    ["a", 0, 1],
    ["b", 1, 1],
    ["c", 2, 1],
    ["a", 3, 1],
  ]);
  assert.deepEqual(values("<a b> c", 0, 2), ["a", "c", "b", "c"]);
  // Nested: the inner one moves on each time it is reached.
  assert.deepEqual(values("<a <b c>>", 0, 4), ["a", "b", "a", "c"]);
  assert.deepEqual(values("<[a b] c>", 0, 2), ["a", "b", "c"]);
  // A long way into the song the turns still line up.
  assert.deepEqual(values("<a b c>", 300, 303), ["a", "b", "c"]);
});

test("a comma plays the parts at the same time", () => {
  assert.deepEqual(steps("[a, b]"), [
    ["a", 0, 1],
    ["b", 0, 1],
  ]);
  assert.deepEqual(steps("a [b, c d]"), [
    ["a", 0, 0.5],
    ["b", 0.5, 0.5],
    ["c", 0.5, 0.25],
    ["d", 0.75, 0.25],
  ]);
  // At the top of a string too.
  assert.deepEqual(values("a b, c"), ["a", "c", "b"]);
});

test("rests are silent; a hold makes the step before it longer", () => {
  for (const rest of ["~", "-", "."])
    assert.deepEqual(steps(`a ${rest} b ${rest}`), [
      ["a", 0, 0.25],
      ["b", 0.5, 0.25],
    ]);
  assert.deepEqual(steps("a _ _ b"), [
    ["a", 0, 0.75],
    ["b", 0.75, 0.25],
  ]);
  assert.deepEqual(steps("a _ b"), [
    ["a", 0, round(2 / 3)],
    ["b", round(2 / 3), round(1 / 3)],
  ]);
  assert.deepEqual(steps("[a b] _ c"), [
    ["a", 0, round(1 / 3)],
    ["b", round(1 / 3), round(1 / 3)],
    ["c", round(2 / 3), round(1 / 3)],
  ]);
});

test("* plays a step several times, / stretches it over several rounds", () => {
  assert.deepEqual(steps("a*3"), [
    ["a", 0, round(1 / 3)],
    ["a", round(1 / 3), round(1 / 3)],
    ["a", round(2 / 3), round(1 / 3)],
  ]);
  assert.deepEqual(values("[a b]*2 c"), ["a", "b", "a", "b", "c"]);
  assert.deepEqual(steps("a/2", 0, 4), [
    ["a", 0, 2],
    ["a", 2, 2],
  ]);
  // A sequence over two rounds: half of it in each.
  assert.deepEqual(steps("[a b c d]/2", 0, 2), [
    ["a", 0, 0.5],
    ["b", 0.5, 0.5],
    ["c", 1, 0.5],
    ["d", 1.5, 0.5],
  ]);
  // Inside a step, a slowed group shows one part of itself each round.
  assert.deepEqual(values("x [a b]/2", 0, 2), ["x", "a", "x", "b"]);
  assert.deepEqual(values("<a b>*2"), ["a", "b"]);
});

test("@ gives a step more room; ! repeats it", () => {
  assert.deepEqual(steps("a@3 b"), [
    ["a", 0, 0.75],
    ["b", 0.75, 0.25],
  ]);
  assert.deepEqual(steps("a@1.5 b@.5"), [
    ["a", 0, 0.75],
    ["b", 0.75, 0.25],
  ]);
  // Inside < > the weight counts rounds.
  assert.deepEqual(steps("<a@3 b>", 0, 8), [
    ["a", 0, 3],
    ["b", 3, 1],
    ["a", 4, 3],
    ["b", 7, 1],
  ]);
  assert.deepEqual(steps("a!3 b"), [
    ["a", 0, 0.25],
    ["a", 0.25, 0.25],
    ["a", 0.5, 0.25],
    ["b", 0.75, 0.25],
  ]);
  assert.deepEqual(values("a! b"), ["a", "a", "b"]);
  assert.deepEqual(values("[a b]!2 c"), ["a", "b", "a", "b", "c"]);
  assert.deepEqual(values("<a!2 b>", 0, 3), ["a", "a", "b"]);
});

test("? leaves steps out at random, the same way for the same seed", () => {
  const kept = (text: string, seed: number) => values(text, 0, 64, seed).length;
  const half = kept("a*8?", 1);
  assert.ok(half > 200 && half < 312, `${half} of 512 kept`);
  const quarter = kept("a*8?.25", 1);
  assert.ok(quarter > 340 && quarter < 430, `${quarter} of 512 kept`);
  assert.equal(kept("a*8?1", 1), 0);
  assert.deepEqual(starts("a*8?", 0, 4, 7), starts("a*8?", 0, 4, 7));
  assert.notDeepEqual(starts("a*8?", 0, 4, 7), starts("a*8?", 0, 4, 8));
  // Two marks in one string decide on their own.
  const pair = stepsBetween(parseNotation("[a*8? , b*8?]"), 0, 8, 3);
  const at = (value: string) =>
    pair.filter((s) => s.value === value).map((s) => s.start);
  assert.notDeepEqual(at("a"), at("b"));
  // Only the marked step is random.
  assert.equal(values("a b? c", 0, 16, 2).filter((v) => v !== "b").length, 32);
});

test("| picks one alternative for each round", () => {
  const picks = values("[a|b|c]", 0, 64, 5);
  assert.equal(picks.length, 64);
  assert.deepEqual([...new Set(picks)].sort(), ["a", "b", "c"]);
  assert.deepEqual(picks, values("[a|b|c]", 0, 64, 5));
  assert.notDeepEqual(picks, values("[a|b|c]", 0, 64, 6));
  // A round asked for in pieces gives the same pick.
  assert.deepEqual(values("[a|b|c]", 10, 11, 5), [picks[10]]);
  // Inside a faster step each of its rounds picks again.
  const fast = values("[a|b]*8", 0, 4, 1);
  assert.equal(fast.length, 32);
  assert.ok(fast.includes("a") && fast.includes("b"));
  assert.deepEqual(values("x [a b|c]").length >= 2, true);
});

test("ranges write out whole numbers, up or down", () => {
  assert.deepEqual(values("0..3"), ["0", "1", "2", "3"]);
  assert.deepEqual(values("3..1"), ["3", "2", "1"]);
  assert.deepEqual(values("-1..1 5"), ["-1", "0", "1", "5"]);
  assert.deepEqual(steps("0..1 x"), [
    ["0", 0, round(1 / 3)],
    ["1", round(1 / 3), round(1 / 3)],
    ["x", round(2 / 3), round(1 / 3)],
  ]);
  assert.deepEqual(values("2..2"), ["2"]);
});

test("(hits,steps) spreads hits evenly; a third number turns the rhythm", () => {
  assert.deepEqual(steps("x(3,8)"), [
    ["x", 0, 0.125],
    ["x", 0.375, 0.125],
    ["x", 0.75, 0.125],
  ]);
  assert.deepEqual(starts("x(3,8,2)"), [0, 0.25, 0.625]);
  assert.deepEqual(starts("x(3,8,-1)"), [0.25, 0.625, 0.875]);
  // A number may alternate by round.
  assert.deepEqual(
    starts("x(<3 5>,8)", 0, 2).map((s) => s * 8),
    [0, 3, 6, 8, 10, 11, 13, 14],
  );
  assert.deepEqual(
    starts("x(3,8,<0 2>)", 0, 2).map((s) => s * 8),
    [0, 3, 6, 8, 10, 13],
  );
  // The step may be a group, and the rhythm one step among others.
  assert.deepEqual(values("[a b](2,4)"), ["a", "b", "a", "b"]);
  assert.deepEqual(steps("a x(2,4)"), [
    ["a", 0, 0.5],
    ["x", 0.5, 0.125],
    ["x", 0.75, 0.125],
  ]);
  assert.deepEqual(values("x(0,4)"), []);
  assert.deepEqual(starts("x(4,4)"), [0, 0.25, 0.5, 0.75]);
});

// Rhythms from G. Toussaint, "The Euclidean Algorithm Generates Traditional Musical
// Rhythms" (2005), in the form Bjorklund's grouping gives them: where a single rest is
// left over it stays at the end, a turn of the form the paper prints ("x ~ x" there).
const RHYTHMS: [number, number, string][] = [
  [1, 2, "x ~"],
  [1, 3, "x ~ ~"],
  [1, 4, "x ~ ~ ~"],
  [2, 3, "x x ~"],
  [2, 5, "x ~ x ~ ~"],
  [3, 4, "x x x ~"],
  [3, 5, "x ~ x ~ x"],
  [3, 7, "x ~ x ~ x ~ ~"],
  [3, 8, "x ~ ~ x ~ ~ x ~"],
  [4, 7, "x ~ x ~ x ~ x"],
  [4, 9, "x ~ x ~ x ~ x ~ ~"],
  [4, 11, "x ~ ~ x ~ ~ x ~ ~ x ~"],
  [5, 6, "x x x x x ~"],
  [5, 7, "x ~ x x ~ x x"],
  [5, 8, "x ~ x x ~ x x ~"],
  [5, 9, "x ~ x ~ x ~ x ~ x"],
  [5, 11, "x ~ x ~ x ~ x ~ x ~ ~"],
  [5, 12, "x ~ ~ x ~ x ~ ~ x ~ x ~"],
  [7, 8, "x x x x x x x ~"],
  [7, 12, "x ~ x x ~ x ~ x x ~ x ~"],
  [7, 16, "x ~ ~ x ~ x ~ x ~ ~ x ~ x ~ x ~"],
  [9, 16, "x ~ x x ~ x ~ x ~ x x ~ x ~ x ~"],
];

test("euclid() gives the known rhythms", () => {
  for (const [hits, count, rhythm] of RHYTHMS)
    assert.equal(euclid(hits, count), rhythm, `(${hits},${count})`);
  assert.equal(euclid(3, 8, 2), "x ~ x ~ ~ x ~ ~");
  assert.equal(euclid(0, 4), "~ ~ ~ ~");
  assert.equal(euclid(4, 4), "x x x x");
  // What the string form plays.
  assert.deepEqual(
    starts("x(5,8)").map((s) => s * 8),
    [0, 2, 3, 5, 6],
  );
  assert.throws(() => euclid(5, 4), /0 ≤ pulses ≤ steps ≤ 64/);
  assert.throws(() => euclid(1.5, 4), /whole numbers/);
  assert.throws(() => euclid(1, 65), /≤ 64/);
});

test("every rhythm has its hits, as evenly spread as they can be", () => {
  for (let count = 1; count <= 32; count++)
    for (let hits = 0; hits <= count; hits++) {
      const rhythm = euclidHits(hits, count);
      assert.equal(rhythm.length, count);
      const at = rhythm.flatMap((hit, i) => (hit ? [i] : []));
      assert.equal(at.length, hits, `(${hits},${count})`);
      if (hits < 2) continue;
      // The gaps between neighbouring hits take at most two sizes, one step apart.
      const gaps = at.map(
        (position, i) =>
          (at[(i + 1) % hits]! - position + count) % count || count,
      );
      assert.ok(
        Math.max(...gaps) - Math.min(...gaps) <= 1,
        `(${hits},${count}): gaps ${gaps.join(" ")}`,
      );
      assert.equal(rhythm[0], true, `(${hits},${count}) starts with a hit`);
    }
  // Turning moves every hit later by that many steps, around the end.
  assert.deepEqual(euclidHits(3, 8, 8), euclidHits(3, 8));
  assert.deepEqual(euclidHits(3, 8, 1), [
    false,
    ...euclidHits(3, 8).slice(0, 7),
  ]);
});

test("%n steps through a group, carrying on where the round before stopped", () => {
  assert.deepEqual(steps("[a b c]%4"), [
    ["a", 0, 0.25],
    ["b", 0.25, 0.25],
    ["c", 0.5, 0.25],
    ["a", 0.75, 0.25],
  ]);
  assert.deepEqual(values("[a b c]%4", 1, 3), [
    "b",
    "c",
    "a",
    "b",
    "c",
    "a",
    "b",
    "c",
  ]);
  // A group of the round's length does not drift.
  assert.deepEqual(values("[a b]%4", 5, 6), ["a", "b", "a", "b"]);
  // A weight is a whole number of steps; a step may reach over the bar line.
  assert.deepEqual(steps("[a@2 b]%4", 0, 2), [
    ["a", 0, 0.5],
    ["b", 0.5, 0.25],
    ["a", 0.75, 0.5],
    ["b", 1.25, 0.25],
    ["a", 1.5, 0.5],
  ]);
  assert.deepEqual(values("[a _ b]%4"), ["a", "b", "a"]);
  // One step alone repeats.
  assert.deepEqual(values("a%3"), ["a", "a", "a"]);
  // As one step of a sequence it keeps its own count of rounds.
  assert.deepEqual(values("x [a b c]%2", 0, 2), ["x", "a", "b", "x", "c", "a"]);
  assert.match(error("[a@1.5 b]%4").message, /whole numbers of steps/);
  assert.match(error("[a b]%2.5").message, /whole number/);
});

test("names keep their punctuation: variants, sharps, chord symbols", () => {
  assert.deepEqual(values("hh:3 bd:0"), ["hh:3", "bd:0"]);
  assert.deepEqual(values("f#3 bb2 c#-1"), ["f#3", "bb2", "c#-1"]);
  assert.deepEqual(values("<Cmaj7 D/F# Bbm7b5 C3:m7>", 0, 4), [
    "Cmaj7",
    "D/F#",
    "Bbm7b5",
    "C3:m7",
  ]);
  // A slash before anything but a capital note letter slows the step.
  assert.deepEqual(steps("c/2", 0, 2), [["c", 0, 2]]);
  assert.deepEqual(values("0.5 -3 1e3"), ["0.5", "-3", "1e3"]);
});

test("each step knows where it was written", () => {
  const text = "bd [sd hh:2]*2 <a b>";
  const found = stepsBetween(parseNotation(text), 0, 1);
  for (const step of found)
    assert.equal(text.slice(step.at, step.at + step.value.length), step.value);
  assert.deepEqual(
    found.map((s) => s.at),
    [0, 4, 7, 4, 7, 16],
  );
});

test("only the steps that start in the window are returned", () => {
  assert.deepEqual(steps("a/4", 1, 3), []);
  assert.deepEqual(steps("a/4", 4, 5), [["a", 4, 4]]);
  assert.deepEqual(steps("a b", 0.5, 1), [["b", 0.5, 0.5]]);
  assert.deepEqual(steps("a b", 0.25, 0.5), []);
  assert.deepEqual(steps("a b", 2, 2), []);
  // A step cut off by the group around it starts once, where it is written.
  assert.deepEqual(steps("[a b]/2 c", 0, 2), [
    ["a", 0, 0.5],
    ["c", 0.5, 0.5],
    ["b", 1, 0.5],
    ["c", 1.5, 0.5],
  ]);
});

test("heldAt reads what a string holds at one moment", () => {
  const held = (text: string, time: number) =>
    heldAt(parseNotation(text), time).map((s) => s.value);
  assert.deepEqual(held("<1 2> 3", 0.2), ["1"]);
  assert.deepEqual(held("<1 2> 3", 0.6), ["3"]);
  assert.deepEqual(held("<1 2> 3", 1.2), ["2"]);
  // Exactly on a step's start it holds that step.
  assert.deepEqual(held("1 2 3 4", 0.5), ["3"]);
  assert.deepEqual(held("1 ~", 0.7), []);
  assert.deepEqual(held("[1, 2]", 0), ["1", "2"]);
  assert.deepEqual(held("1 _ _ 2", 0.6), ["1"]);
  assert.deepEqual(held("a/4", 3.9), ["a"]);
});

test("strings that cannot be read say what is wrong, and where", () => {
  const cases: [string, RegExp, number][] = [
    ["", /empty/, 0],
    ["   ", /empty/, 0],
    ["a [b c", /"\]" is missing/, 2],
    ["a <b c", /">" is missing/, 2],
    ["a ] b", /"\]" closes nothing/, 2],
    ["a > b", /">" closes nothing/, 2],
    ["*2 a", /"\*" must follow a step or a group/, 0],
    ["a [@2 b]", /"@" must follow/, 3],
    ["_ a", /"_" needs a step before it/, 0],
    ["a [, b]", /A step is missing here/, 3],
    ["a []", /A step is missing here/, 2],
    ["[a, b | c]", /separate groups/, 6],
    ["a(3)", /Write a rhythm as "a\(3,8\)"/, 1],
    ["( a", /Write a rhythm as "a\(3,8\)"/, 0],
    ["(3,8)", /"\(" must follow a step or a group/, 0],
    ["a(9,8)", /hits ≤ steps/, 1],
    ["a(3,0)", /1 to 64 steps/, 1],
    ["a(3,65)", /1 to 64 steps/, 1],
    ["a*0", /"\*" needs a number above 0 and at most 64/, 1],
    ["a*65", /at most 64/, 1],
    ["a*x", /"\*" needs a number/, 1],
    ["a/0", /"\/" needs a number above 0/, 1],
    // "*" and "/" undo each other, so neither gets around the other's limit.
    ["a*0.0001", /"\*" needs a number between 1\/64 and 64/, 1],
    ["<a b>/0.001", /"\/" needs a number between 1\/64 and 64/, 5],
    ["a@0", /"@" needs a number above 0 and at most 256/, 1],
    ["a!2.5", /"!" needs a whole number/, 1],
    ["a!65", /at most 64/, 1],
    ["a?2", /"\?" needs a number above 0 and at most 1/, 1],
    ["a%0", /"%" needs a number above 0/, 1],
    ["0..100", /A range has at most 64 steps/, 0],
  ];
  for (const [text, message, at] of cases) {
    const e = error(text);
    assert.match(e.message, message, text);
    assert.equal(e.at, at, `${text}: offset`);
  }
});

test("limits: length, nesting, steps", () => {
  assert.match(error("a ".repeat(5001)).message, /at most 10,000 characters/);
  const deep = "[".repeat(17) + "a" + "]".repeat(17);
  assert.match(error(deep).message, /nested too deeply/);
  assert.doesNotThrow(() =>
    parseNotation("[".repeat(15) + "a" + "]".repeat(15)),
  );
  assert.match(error("a!64 ".repeat(65)).message, /too many steps/);
  // Sixteen levels of *64 would be more steps than there are.
  assert.throws(
    () => stepsBetween(parseNotation("[[[a*64]*64]*64]*64"), 0, 1),
    /too many steps/,
  );
});

test("the same string and seed always give the same steps", () => {
  const text = "<a [b|c]> d? [e f]%3 g(<3 5>,8)";
  assert.deepEqual(steps(text, 0, 16, 9), steps(text, 0, 16, 9));
  // A window asked for in pieces gives what the whole gives.
  const whole = steps(text, 0, 8, 9);
  const pieces = Array.from({ length: 8 }, (_, bar) =>
    steps(text, bar, bar + 1, 9),
  ).flat();
  assert.deepEqual(pieces, whole);
});

test("rhythm counts are read in full, round by round", () => {
  // Lists of hits and steps meet round by round: 4 of 4, then 8 of 8.
  assert.equal(values("x(<4 8>,<4 8>)", 0, 2).length, 12);
  // 8 hits never fit 4 steps.
  assert.match(error("x(<4 8>,<8 4>)").message, /hits ≤ steps/);
  // A count is a number or a list of them, nothing else.
  for (const text of ["x(<- 3>,8)", "x(3 4,8)", "x(3,8,a)", "x(,8)"])
    assert.match(error(text).message, /rhythm/i, text);
  assert.deepEqual(starts("x(3,8,-2)"), [0.125, 0.5, 0.75]);
});

test("a rhythm without hits costs no more time than one with", () => {
  // A billion silent rounds stop at the limit instead of being walked through.
  const begun = performance.now();
  assert.throws(
    () => stepsBetween(parseNotation("x(0,4)*64*64*64*64*64"), 0, 1),
    /too many steps/,
  );
  assert.ok(performance.now() - begun < 2000);
  assert.deepEqual(values("x(0,4)", 0, 8), []);
});

test("heldAt neither looks ahead nor loses a long step", () => {
  const held = (text: string, time: number) =>
    heldAt(parseNotation(text), time).map((s) => s.value);
  // A rest that lasts two millionths of a bar is still a rest.
  assert.deepEqual(held("[~ .2]*64*64*64", 0), []);
  // One step over 4096 bars is held all the way.
  assert.deepEqual(held(".2/64/64", 0), [".2"]);
  assert.deepEqual(held(".2/64/64", 4000.5), [".2"]);
  assert.deepEqual(held("<1 2>/64/64", 5000), ["2"]);
});
