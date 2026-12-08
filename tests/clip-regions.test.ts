import { test } from "node:test";
import assert from "node:assert/strict";
import { clipRegions } from "../src/ui/clip-regions.ts";
import { songView } from "../src/ui/view.ts";
import { compile, songCode } from "./helpers-v2.ts";

test("playlist regions keep empty bars and do not spill exact note endings into another bar", () => {
  const { score } = compile(
    songCode(
      `lead: note("c4").during("0-2 4-6"),
       silent: note("~ c4").gain(0).during("7-8")`,
      "bpm: 120, bars: 8",
    ),
  );
  const view = songView(score);
  assert.deepEqual(clipRegions(view), [
    [
      { start: 0, end: 2 },
      { start: 4, end: 6 },
    ],
    [{ start: 7, end: 8 }],
  ]);
});

test("playlist regions include held notes across bar lines and clip to fractional song ends", () => {
  const view = songView(
    compile(songCode(`pad: note("c4")`, "bpm: 120, bars: 3.5")).score,
  );
  view.events = [{ ...view.events[0]!, time: 1.5, duration: 20 }];
  assert.deepEqual(clipRegions(view), [[{ start: 0, end: 3.5 }]]);
});

test("a note on a bar line belongs to that bar though score times are rounded", () => {
  // 84 bpm: bar 4 starts at 11.4285714… s, which the score rounds to 11.428571 s.
  const view = songView(
    compile(
      songCode(
        `arp: note("c4*8").during("4-16"), third: note("e4").during("12-16")`,
        "bpm: 84, bars: 16",
      ),
    ).score,
  );
  assert.ok(view.events[0]!.time < (4 * view.seconds) / 16);
  assert.deepEqual(clipRegions(view), [
    [{ start: 4, end: 16 }],
    [{ start: 12, end: 16 }],
  ]);
});
