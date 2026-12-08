// The example songs through the runner and the Score v2 compiler.
//
// Every example is a song in Walzer's language: it must run and
// compile without warnings into a valid score, loop (or play once) over the length it
// was written for, play only sounds that ship with Walzer (so it renders offline and in
// games), and give every named track something to play.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { evaluate } from "../src/core/run.ts";
import { compileProgram, validateScore } from "../src/score/index.ts";

/** Length in bars, tempo in bpm, a sane range for the event count, and whether
 * the song plays once instead of looping. */
const EXPECTED: Record<
  string,
  { bars: number; bpm: number; events: [number, number]; once?: true }
> = {
  "dahoam-fable.music.js": { bars: 16, bpm: 108, events: [540, 820] },
  "dahoam-astra.music.js": { bars: 16, bpm: 108, events: [290, 440] },
  "dahoam-neon.music.js": { bars: 16, bpm: 106, events: [570, 870] },
  "kanal-fable.music.js": { bars: 24, bpm: 104, events: [870, 1320] },
  "kanal-astra.music.js": { bars: 16, bpm: 104, events: [400, 605] },
  "kanal-neon.music.js": { bars: 16, bpm: 94, events: [720, 1090] },
  "krampus-fable.music.js": { bars: 24, bpm: 150, events: [820, 1250] },
  "krampus-astra.music.js": { bars: 16, bpm: 150, events: [285, 435] },
  "krampus-neon.music.js": { bars: 32, bpm: 150, events: [860, 1300] },
  "melange-fable.music.js": { bars: 16, bpm: 126, events: [1290, 1940] },
  "melange-astra.music.js": { bars: 16, bpm: 126, events: [640, 965] },
  "melange-neon.music.js": { bars: 24, bpm: 128, events: [1670, 2510] },
  "servus-fable.music.js": { bars: 8, bpm: 64, events: [70, 110], once: true },
  "servus-astra.music.js": { bars: 8, bpm: 100, events: [20, 30], once: true },
  "servus-neon.music.js": { bars: 8, bpm: 80, events: [110, 180], once: true },
  "wolkerl-fable.music.js": { bars: 16, bpm: 148, events: [720, 1090] },
  "wolkerl-astra.music.js": { bars: 16, bpm: 146, events: [460, 690] },
  "wolkerl-neon.music.js": { bars: 16, bpm: 140, events: [640, 970] },
};

const files = readdirSync("examples")
  .filter((f) => f.endsWith(".music.js"))
  .sort();

const compiled = (file: string) => {
  const program = evaluate(readFileSync(`examples/${file}`, "utf8"));
  return { program, ...compileProgram(program) };
};

test("every example is listed", () => {
  assert.deepEqual(files, Object.keys(EXPECTED).sort());
});

test("every example compiles cleanly", () => {
  for (const file of files) {
    const { program, score, warnings, sources, deferred } = compiled(file);
    const expected = EXPECTED[file]!;
    assert.deepEqual(program.warnings, [], `${file}: runs without warnings`);
    assert.deepEqual(warnings, [], `${file}: compiles without warnings`);
    assert.deepEqual(validateScore(score), [], `${file}: valid score`);
    assert.ok(score.title, `${file}: title`);
    assert.equal(score.loop === false, !!expected.once, `${file}: loops`);
    assert.equal(score.cycles, expected.bars, `${file}: bars`);
    assert.ok(
      Math.abs(score.cps * 240 - expected.bpm) < 1e-9,
      `${file}: tempo`,
    );
    const [low, high] = expected.events;
    assert.ok(
      score.events.length >= low && score.events.length <= high,
      `${file}: ${score.events.length} events`,
    );
    // Named tracks, each of which plays.
    for (const [index, track] of score.tracks.entries()) {
      assert.match(
        track.name,
        /^[a-z][A-Za-z]*$/,
        `${file}: track name ${track.name}`,
      );
      assert.ok(
        score.events.some((e) => e.track === index),
        `${file}: ${track.name} is silent`,
      );
    }
    // Only bundled sounds: no network, nothing to load later.
    for (const [id, asset] of Object.entries(sources))
      assert.equal(asset.bundled, true, `${file}: ${id} is bundled`);
    assert.deepEqual(deferred, [], `${file}: nothing deferred`);
  }
});
