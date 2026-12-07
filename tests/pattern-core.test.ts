import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Fraction,
  Hap,
  Pattern,
  State,
  TimeSpan,
  bjorklund,
  cat,
  combineContexts,
  euclidBools,
  fast,
  fastcat,
  mini,
  patternify,
  polymeter,
  polymeterSteps,
  pure,
  reify,
  sequence,
  signal,
  silence,
  slowcat,
  stack,
  steady,
  timecat,
} from "../src/pattern/index.ts";

const span = (b: number, e: number) => TimeSpan.of(b, e);

/** "begin-end:value" for each hap, sorted by start; fragments show their part too. */
function show(pattern: Pattern, begin = 0, end = 1): string[] {
  return pattern
    .queryArc(begin, end)
    .sort((a, b) => a.part.begin.compare(b.part.begin))
    .map((h) => {
      const whole = h.whole ? `${h.whole.begin}-${h.whole.end}` : "~";
      const part =
        h.whole && h.whole.equals(h.part)
          ? ""
          : `(${h.part.begin}-${h.part.end})`;
      return `${whole}${part}:${String(h.value)}`;
    });
}

test("spans split at cycle boundaries", () => {
  assert.deepEqual(
    span(0.5, 2.25)
      .spanCycles()
      .map((s) => s.show()),
    ["1/2→1", "1→2", "2→9/4"],
  );
  assert.deepEqual(
    span(1, 1)
      .spanCycles()
      .map((s) => s.show()),
    ["1→1"],
  );
  assert.deepEqual(span(2, 1).spanCycles(), []);
  assert.equal(span(1.25, 1.75).cycleArc().show(), "1/4→3/4");
  assert.equal(
    span(1.25, 1.75)
      .withCycle((t) => t.mul(2))
      .show(),
    "3/2→5/2",
  );
});

test("span intersection ignores touching ends but keeps point queries at starts", () => {
  assert.equal(span(0, 1).intersection(span(0.5, 2))?.show(), "1/2→1");
  assert.equal(span(0, 1).intersection(span(1, 2)), undefined);
  assert.equal(span(0, 1).intersection(span(2, 3)), undefined);
  assert.equal(span(0, 1).intersection(span(0, 0))?.show(), "0→0");
  assert.equal(span(0, 1).intersection(span(1, 1)), undefined);
  assert.equal(span(1, 1).intersection(span(1, 1))?.show(), "1→1");
  assert.throws(() => span(0, 1).intersectionE(span(2, 3)), RangeError);
});

test("haps know their onset, and contexts merge their locations", () => {
  const whole = span(0, 1);
  const onset = new Hap(whole, span(0, 0.5), "a");
  const tail = new Hap(whole, span(0.5, 1), "a");
  const continuous = new Hap(undefined, span(0, 1), 0.5);
  assert.ok(onset.hasOnset());
  assert.ok(!tail.hasOnset());
  assert.ok(!continuous.hasOnset());
  assert.equal(continuous.wholeOrPart().show(), "0→1");
  assert.ok(onset.spanEquals(new Hap(whole, span(0, 0.5), "b")));
  assert.deepEqual(
    combineContexts(
      { locations: [{ start: 0, end: 1 }] },
      { locations: [{ start: 4, end: 6 }], color: "red" },
    ),
    {
      locations: [
        { start: 0, end: 1 },
        { start: 4, end: 6 },
      ],
      color: "red",
    },
  );
});

test("pure repeats once per cycle and splits at cycle boundaries", () => {
  assert.deepEqual(show(pure("a"), 0.5, 2.5), [
    "0-1(1/2-1):a",
    "1-2:a",
    "2-3(2-5/2):a",
  ]);
  assert.deepEqual(show(silence, 0, 4), []);
});

test("queries carry controls through State", () => {
  const seen: unknown[] = [];
  const pattern = new Pattern((state: State) => {
    seen.push(state.controls.cps);
    return [];
  });
  pattern.fast(2).queryArc(0, 1, { cps: 0.5 });
  assert.deepEqual(seen, [0.5]);
});

test("splitQueries hands one cycle at a time to the pattern", () => {
  const spans: string[] = [];
  const pattern = new Pattern((state) => {
    spans.push(state.span.show());
    return [];
  }).splitQueries();
  pattern.queryArc(0.5, 2);
  assert.deepEqual(spans, ["1/2→1", "1→2"]);
});

test("query and hap transformations", () => {
  const p = sequence("a", "b");
  assert.deepEqual(show(p.withHapTime((t) => t.add(1))), [
    "1-3/2:a",
    "3/2-2:b",
  ]);
  assert.deepEqual(
    show(
      p.withQueryTime((t) => t.add(0.5)),
      0,
      0.5,
    ),
    ["1/2-1:b"],
  );
  assert.deepEqual(show(p.fmap((v) => v.toUpperCase())), [
    "0-1/2:A",
    "1/2-1:B",
  ]);
  assert.deepEqual(show(p.filterValues((v) => v === "b")), ["1/2-1:b"]);
  assert.deepEqual(show(p.withContext(() => ({ tag: 1 })).fmap((v) => v)), [
    "0-1/2:a",
    "1/2-1:b",
  ]);
  assert.equal(
    p.withContext(() => ({ tag: 1 })).firstCycle()[0]!.context.tag,
    1,
  );
  assert.deepEqual(show(p.slow(2).onsetsOnly(), 0.5, 2), ["1-2:b"]);
  assert.deepEqual(
    show(
      stack<unknown>(
        signal(() => 1),
        p,
      ).discreteOnly(),
    ),
    ["0-1/2:a", "1/2-1:b"],
  );
});

test("applicative combination takes structure from the left, the right or both", () => {
  const add = mini("1 2").fmap((a: number) => (b: number) => a + b);
  const other = mini("10 20 30");
  assert.deepEqual(show(add.appLeft(other)), [
    "0-1/2(0-1/3):11",
    "0-1/2(1/3-1/2):21",
    "1/2-1(1/2-2/3):22",
    "1/2-1(2/3-1):32",
  ]);
  assert.deepEqual(show(add.appRight(other)), [
    "0-1/3:11",
    "1/3-2/3(1/3-1/2):21",
    "1/3-2/3(1/2-2/3):22",
    "2/3-1:32",
  ]);
  assert.deepEqual(show(add.appBoth(other)), [
    "0-1/3:11",
    "1/3-1/2:21",
    "1/2-2/3:22",
    "2/3-1:32",
  ]);
});

test("joins: inner keeps inner structure, outer keeps outer wholes, squeeze fits cycles", () => {
  const outer = mini("x y");
  assert.deepEqual(show(outer.fmap(() => mini("a b c")).innerJoin()), [
    "0-1/3:a",
    "1/3-2/3(1/3-1/2):b",
    "1/3-2/3(1/2-2/3):b",
    "2/3-1:c",
  ]);
  assert.deepEqual(show(outer.fmap(() => mini("a b c")).outerJoin()), [
    "0-1/2(0-1/3):a",
    "0-1/2(1/3-1/2):b",
    "1/2-1(1/2-2/3):b",
    "1/2-1(2/3-1):c",
  ]);
  assert.deepEqual(show(outer.fmap(() => mini("a b c")).squeezeJoin()), [
    "0-1/6:a",
    "1/6-1/3:b",
    "1/3-1/2:c",
    "1/2-2/3:a",
    "2/3-5/6:b",
    "5/6-1:c",
  ]);
  assert.deepEqual(show(outer.bind(() => mini("a b c"))), [
    "0-1/3:a",
    "1/3-1/2:b",
    "1/2-2/3:b",
    "2/3-1:c",
  ]);
});

test("reify turns values, strings and arrays into patterns", () => {
  const p = pure(3);
  assert.equal(reify(p), p);
  assert.deepEqual(show(reify(3)), ["0-1:3"]);
  assert.deepEqual(show(reify("a b")), ["0-1/2:a", "1/2-1:b"]);
  assert.deepEqual(show(reify(["a", ["b", "c"]])), [
    "0-1/2:a",
    "1/2-3/4:b",
    "3/4-1:c",
  ]);
});

test("sequences, cats, stacks and weighted sequences", () => {
  assert.deepEqual(show(fastcat("a", "b", "c")), [
    "0-1/3:a",
    "1/3-2/3:b",
    "2/3-1:c",
  ]);
  assert.deepEqual(show(slowcat("a", "b c"), 0, 2), [
    "0-1:a",
    "1-3/2:b",
    "3/2-2:c",
  ]);
  assert.equal(cat, slowcat);
  // Each pattern in a cat continues from its own last cycle.
  assert.deepEqual(show(cat("<a b>", "c"), 0, 4), [
    "0-1:a",
    "1-2:c",
    "2-3:b",
    "3-4:c",
  ]);
  assert.deepEqual(show(stack("a", "b c")), ["0-1:a", "0-1/2:b", "1/2-1:c"]);
  assert.deepEqual(show(timecat([1, "a"], [3, "b"])), ["0-1/4:a", "1/4-1:b"]);
  assert.equal(timecat([1, "a"], [3, "b"]).steps?.toString(), "4");
});

test("polymeters line up steps", () => {
  assert.deepEqual(show(polymeterSteps(2, ["a", "b", "c"]), 0, 2), [
    "0-1/2:a",
    "1/2-1:b",
    "1-3/2:c",
    "3/2-2:a",
  ]);
  assert.deepEqual(show(polymeter(["a", "b"], ["c", "d", "e"])), [
    "0-1/2:a",
    "0-1/2:c",
    "1/2-1:b",
    "1/2-1:d",
  ]);
  // Patterns align over the least common multiple of their steps.
  assert.equal(polymeter("a b c", "d e").steps?.toString(), "6");
  assert.equal(show(polymeter("a b c", "d e")).length, 12);
});

test("patterned arguments: constant values apply directly, patterns are joined", () => {
  // A plain pure argument keeps a long event whole.
  assert.deepEqual(show(mini("a").slow(pure(2)), 0, 2), ["0-2:a"]);
  // A mini-notation argument is a pattern, so the event is split per argument event.
  assert.deepEqual(show(mini("a").slow("2"), 0, 2), [
    "0-2(0-1):a",
    "0-2(1-2):a",
  ]);
  assert.deepEqual(show(mini("a b").fast("<1 2>"), 1, 2), [
    "1-5/4:a",
    "5/4-3/2:b",
    "3/2-7/4:a",
    "7/4-2:b",
  ]);
  const calls: number[][] = [];
  patternify([mini("1 2"), mini("3")], (a, b) => {
    calls.push([a, b]);
    return pure(a + b);
  }).firstCycle();
  assert.deepEqual(calls, [
    [1, 3],
    [2, 3],
  ]);
});

test("fast, slow, early, late, rev and ply", () => {
  const p = mini("a b");
  assert.deepEqual(show(fast(2, p)), [
    "0-1/4:a",
    "1/4-1/2:b",
    "1/2-3/4:a",
    "3/4-1:b",
  ]);
  assert.deepEqual(show(p.fast(0)), []);
  assert.deepEqual(show(p.slow(2), 0, 2), ["0-1:a", "1-2:b"]);
  assert.deepEqual(show(p.early(0.25)), [
    "-1/4-1/4(0-1/4):a",
    "1/4-3/4:b",
    "3/4-5/4(3/4-1):a",
  ]);
  assert.deepEqual(show(p.late(0.25)), [
    "-1/4-1/4(0-1/4):b",
    "1/4-3/4:a",
    "3/4-5/4(3/4-1):b",
  ]);
  assert.deepEqual(show(mini("a b c").rev()), [
    "0-1/3:c",
    "1/3-2/3:b",
    "2/3-1:a",
  ]);
  assert.deepEqual(show(p.ply(2)), [
    "0-1/4:a",
    "1/4-1/2:a",
    "1/2-3/4:b",
    "3/4-1:b",
  ]);
});

test("segment, struct and mask", () => {
  assert.deepEqual(show(mini("a b").segment(4)), [
    "0-1/4:a",
    "1/4-1/2:a",
    "1/2-3/4:b",
    "3/4-1:b",
  ]);
  assert.deepEqual(show(mini("a b").struct("x ~ x x")), [
    "0-1/4:a",
    "1/2-3/4:b",
    "3/4-1:b",
  ]);
  assert.deepEqual(show(mini("a b").struct([true, false, true, 0])), [
    "0-1/4:a",
    "1/2-3/4:b",
  ]);
  assert.deepEqual(show(mini("a b").mask("1 0 1 1")), [
    "0-1/2(0-1/4):a",
    "1/2-1(1/2-3/4):b",
    "1/2-1(3/4-1):b",
  ]);
  assert.deepEqual(show(steady(7).segment(2)), ["0-1/2:7", "1/2-1:7"]);
});

test("Bjorklund spreads pulses evenly; rotation shifts right", () => {
  const str = (bs: boolean[]) => bs.map((b) => (b ? "x" : ".")).join("");
  assert.equal(str(bjorklund(3, 8)), "x..x..x.");
  assert.equal(str(bjorklund(5, 8)), "x.xx.xx.");
  assert.equal(str(bjorklund(2, 5)), "x.x..");
  assert.equal(str(bjorklund(4, 4)), "xxxx");
  assert.equal(str(bjorklund(0, 4)), "....");
  assert.equal(str(bjorklund(-3, 8)), ".xx.xx.x");
  assert.equal(str(euclidBools(3, 8, 2)), "x.x..x..");
  assert.equal(str(euclidBools(3, 8, -1)), "..x..x.x");
  assert.equal(str(euclidBools(3, 8, 8)), "x..x..x.");
  assert.deepEqual(show(mini("a").euclid(3, 8)), [
    "0-1/8:a",
    "3/8-1/2:a",
    "3/4-7/8:a",
  ]);
  assert.deepEqual(show(mini("a").euclidLegato(3, 8)), [
    "0-3/8:a",
    "3/8-3/4:a",
    "3/4-1:a",
  ]);
});

test("compress, zoom and fastGap", () => {
  const p = mini("a b");
  assert.deepEqual(show(p.compress(0.25, 0.75)), ["1/4-1/2:a", "1/2-3/4:b"]);
  assert.deepEqual(show(p.compress(0.5, 2)), []);
  assert.deepEqual(show(p.fastGap(2)), ["0-1/4:a", "1/4-1/2:b"]);
  assert.deepEqual(show(mini("a b c d").zoom(0.25, 0.75)), [
    "0-1/2:b",
    "1/2-1:c",
  ]);
});

test("pattern methods match the free functions", () => {
  assert.deepEqual(show(mini("a b").fast(3)), show(fast(3, "a b")));
  assert.ok(mini("a").fast(2) instanceof Pattern);
  assert.ok(new Fraction(1, 2).equals(0.5));
});
