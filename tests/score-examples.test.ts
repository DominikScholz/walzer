// The example songs through the runner and the Score v2 compiler.
//
// Every example is a song in Walzer's pattern language: it must evaluate and
// compile without warnings into a valid score, loop (or play once) over the length it
// was written for, play only sounds that ship with Walzer (so it renders offline and in
// games), and give every named track something to play.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { evaluate } from "../src/pattern/evaluate.ts";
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

/** Methods and builders of Walzer's first language that no longer exist. */
const REMOVED =
  /\.(highpass|humanize|sweep|backwards|prob|synth|veltrack|keytrack|filterEnv)\(|\b(weight|rest)\(/;

const files = readdirSync("examples")
  .filter((f) => f.endsWith(".music.js"))
  .sort();

const compiled = (file: string) => {
  const source = readFileSync(`examples/${file}`, "utf8");
  const program = evaluate(source);
  return { source, program, ...compileProgram(program) };
};

test("every example is listed", () => {
  assert.deepEqual(files, Object.keys(EXPECTED).sort());
});

for (const file of files) {
  test(`example ${file} compiles cleanly`, () => {
    const { source, program, score, warnings, sources, deferred } =
      compiled(file);
    const expected = EXPECTED[file]!;
    assert.doesNotMatch(source, REMOVED);
    assert.deepEqual(program.warnings, []);
    assert.deepEqual(warnings, []);
    assert.deepEqual(validateScore(score), []);
    assert.ok(score.title, "title");
    assert.equal(score.loop === false, !!expected.once, "loops");
    assert.equal(score.cycles, expected.bars);
    assert.ok(Math.abs(score.cps * 240 - expected.bpm) < 1e-9, "tempo");
    const [low, high] = expected.events;
    assert.ok(
      score.events.length >= low && score.events.length <= high,
      `${score.events.length} events`,
    );
    // Named tracks, each of which plays.
    assert.ok(score.tracks.every((t) => /^[a-z][A-Za-z]*$/.test(t.name)));
    for (const [index, track] of score.tracks.entries())
      assert.ok(
        score.events.some((e) => e.track === index),
        `${track.name} is silent`,
      );
    // Only bundled sounds: no network, nothing to load later.
    for (const [id, asset] of Object.entries(sources))
      assert.equal(asset.bundled, true, id);
    assert.deepEqual(deferred, []);
  });
}

/** Per track: the bars it plays in, and the pitch classes it plays in one bar. */
const reader = (file: string) => {
  const { score } = compiled(file);
  const bar = 1 / score.cps;
  const events = (name: string) => {
    const index = score.tracks.findIndex((t) => t.name === name);
    assert.ok(index >= 0, `${file} has no track ${name}`);
    return score.events.filter((e) => e.track === index);
  };
  return {
    score,
    bar,
    events,
    bars: (name: string) =>
      new Set(events(name).map((e) => Math.floor(e.t / bar + 1e-6))),
    pitchClasses: (name: string, b: number) =>
      new Set(
        events(name)
          .filter((e) => e.t >= b * bar - 1e-6 && e.t < (b + 1) * bar - 1e-6)
          .map((e) => ((Math.round(e.note!) % 12) + 12) % 12),
      ),
  };
};

// Melange opens the editor: drums, bass, chords and the hook play from bar 0.
for (const [file, parts] of [
  ["melange-fable.music.js", ["kick", "clap", "hats", "bass", "stabs", "hook"]],
  ["melange-neon.music.js", ["kick", "clap", "hats", "bass", "saws", "lead"]],
] as const)
  test(`${file} is full from the first bar`, () => {
    const { bars } = reader(file);
    for (const name of parts)
      assert.ok(bars(name).has(0), `${name} misses bar 0`);
  });
