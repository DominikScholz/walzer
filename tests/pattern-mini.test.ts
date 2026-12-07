import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MiniNotationError,
  Pattern,
  checkMini,
  mini,
  reify,
} from "../src/pattern/index.ts";

function show(pattern: Pattern, begin = 0, end = 1): string[] {
  return pattern
    .queryArc(begin, end)
    .sort(
      (a, b) =>
        a.part.begin.compare(b.part.begin) ||
        String(a.value).localeCompare(String(b.value)),
    )
    .map((h) => `${h.whole!.begin}-${h.whole!.end}:${String(h.value)}`);
}

const values = (text: string, begin = 0, end = 1) =>
  mini(text)
    .queryArc(begin, end)
    .sort((a, b) => a.part.begin.compare(b.part.begin))
    .map((h) => h.value);

test("atoms: numbers become numbers, everything else stays a string", () => {
  assert.deepEqual(values("1 -1 .5 0.25 1e3 c#4 eb3 gm_piano C^7 bd:3 a.b"), [
    1,
    -1,
    0.5,
    0.25,
    1000,
    "c#4",
    "eb3",
    "gm_piano",
    "C^7",
    "bd:3",
    "a.b",
  ]);
  assert.deepEqual(values("bd:<1 2>", 0, 2), ["bd:1", "bd:2"]);
});

test("sequences, subsequences, groups and rests", () => {
  assert.deepEqual(show(mini("a [b c]")), ["0-1/2:a", "1/2-3/4:b", "3/4-1:c"]);
  assert.deepEqual(show(mini("a b . c d e")), [
    "0-1/4:a",
    "1/4-1/2:b",
    "1/2-2/3:c",
    "2/3-5/6:d",
    "5/6-1:e",
  ]);
  assert.deepEqual(show(mini("a ~ b -")), ["0-1/4:a", "1/2-3/4:b"]);
  assert.deepEqual(show(mini("  a\tb\n")), ["0-1/2:a", "1/2-1:b"]);
  assert.deepEqual(show(mini("")), []);
});

test("alternation, stacking and polymeter", () => {
  assert.deepEqual(show(mini("<a b c>"), 0, 3), ["0-1:a", "1-2:b", "2-3:c"]);
  assert.deepEqual(show(mini("<a [b c]>"), 1, 2), ["1-3/2:b", "3/2-2:c"]);
  assert.deepEqual(show(mini("[a, b c]")), ["0-1:a", "0-1/2:b", "1/2-1:c"]);
  assert.deepEqual(show(mini("a, b")), ["0-1:a", "0-1:b"]);
  assert.deepEqual(show(mini("{a b c, d e}")), [
    "0-1/3:a",
    "0-1/3:d",
    "1/3-2/3:b",
    "1/3-2/3:e",
    "2/3-1:c",
    "2/3-1:d",
  ]);
  assert.deepEqual(show(mini("{a b c}%4")), [
    "0-1/4:a",
    "1/4-1/2:b",
    "1/2-3/4:c",
    "3/4-1:a",
  ]);
  assert.deepEqual(show(mini("{a b c}%<2 4>"), 1, 2), [
    "1-5/4:b",
    "5/4-3/2:c",
    "3/2-7/4:a",
    "7/4-2:b",
  ]);
});

test("weights, elongation and replication", () => {
  assert.deepEqual(show(mini("a@3 b")), ["0-3/4:a", "3/4-1:b"]);
  assert.deepEqual(show(mini("a _ _ b")), ["0-3/4:a", "3/4-1:b"]);
  assert.deepEqual(show(mini("a!3 b")), [
    "0-1/4:a",
    "1/4-1/2:a",
    "1/2-3/4:a",
    "3/4-1:b",
  ]);
  assert.deepEqual(show(mini("a ! ! b")), [
    "0-1/4:a",
    "1/4-1/2:a",
    "1/2-3/4:a",
    "3/4-1:b",
  ]);
  assert.deepEqual(show(mini("a!2 _ b")), ["0-3/8:a", "3/8-3/4:a", "3/4-1:b"]);
  assert.deepEqual(show(mini("<a@3 b>"), 0, 4), ["0-3:a", "3-4:b"]);
});

test("speed modifiers take numbers or patterns", () => {
  assert.deepEqual(show(mini("a*2 b")), ["0-1/4:a", "1/4-1/2:a", "1/2-1:b"]);
  assert.deepEqual(show(mini("a/2"), 0, 2), ["0-2:a"]);
  assert.deepEqual(show(mini("[a b]*1.5"), 0, 1), [
    "0-1/3:a",
    "1/3-2/3:b",
    "2/3-1:a",
  ]);
  assert.deepEqual(show(mini("a*<2 3>"), 1, 2), [
    "1-4/3:a",
    "4/3-5/3:a",
    "5/3-2:a",
  ]);
  assert.deepEqual(show(mini("a *2")), ["0-1/2:a", "1/2-1:a"]);
});

test("euclidean rhythms with patterned arguments", () => {
  assert.deepEqual(show(mini("a(3,8)")), ["0-1/8:a", "3/8-1/2:a", "3/4-7/8:a"]);
  assert.deepEqual(show(mini("a(3,8,2)")), [
    "0-1/8:a",
    "1/4-3/8:a",
    "5/8-3/4:a",
  ]);
  assert.deepEqual(show(mini("a(<3 5>,8)"), 1, 2).length, 5);
});

test("numeric ranges form one step", () => {
  assert.deepEqual(values("0 .. 3"), [0, 1, 2, 3]);
  assert.deepEqual(values("3 .. 1"), [3, 2, 1]);
  assert.deepEqual(show(mini("0 .. 1 5")), ["0-1/4:0", "1/4-1/2:1", "1/2-1:5"]);
  assert.deepEqual(values("0 .. 1*2"), [0, 1, 0, 1]);
});

test("degrade and random choice parse with optional amounts", () => {
  assert.ok(mini("a?") instanceof Pattern);
  assert.ok(mini("a?0.3 b") instanceof Pattern);
  assert.ok(mini("[a | b | c]*2") instanceof Pattern);
  // Choosing between identical options is deterministic.
  assert.deepEqual(show(mini("[a | a] b")), ["0-1/2:a", "1/2-1:b"]);
});

test("atoms record their source locations, shifted by an optional offset", () => {
  const locs = (p: Pattern) =>
    p
      .firstCycle()
      .map((h) => [h.value, h.context.locations?.map((l) => [l.start, l.end])]);
  assert.deepEqual(locs(mini("bd [sd hh]")), [
    ["bd", [[0, 2]]],
    ["sd", [[4, 6]]],
    ["hh", [[7, 9]]],
  ]);
  assert.deepEqual(locs(mini("bd sd", 10)), [
    ["bd", [[10, 12]]],
    ["sd", [[13, 15]]],
  ]);
  // Combined haps carry the locations of everything that made them.
  const combined = mini("a")
    .fmap((x: string) => (y: string) => x + y)
    .appLeft(mini("b", 5));
  assert.deepEqual(combined.firstCycle()[0]!.context.locations, [
    { start: 0, end: 1 },
    { start: 5, end: 6 },
  ]);
});

test("invalid input gives an error with the offending position", () => {
  const cases: [string, number, RegExp][] = [
    ["a [b c", 6, /expected "\]" to close "\["/],
    ["a ]", 2, /unexpected "\]"/],
    ["a*", 2, /expected a number or pattern/],
    ["a(3)", 1, /euclidean rhythm/],
    ["<a b", 4, /expected ">"/],
    ["a@", 1, /"@" needs a number/],
    ["_ a", 0, /"_" needs a step/],
    ["a & b", 2, /unexpected "&"/],
    ["x .. 3", 2, /needs a number before/],
  ];
  for (const [text, position, message] of cases) {
    assert.throws(
      () => checkMini(text),
      (error: unknown) =>
        error instanceof MiniNotationError &&
        error.position === position &&
        message.test(error.message),
      text,
    );
  }
  assert.throws(() => mini("a [", 100), /position 103/);
});

test("parsed strings are cached and reify parses strings", () => {
  assert.equal(mini("a b c"), mini("a b c"));
  assert.notEqual(mini("a b c"), mini("a b c", 1));
  assert.equal(reify("a b c"), mini("a b c"));
});
