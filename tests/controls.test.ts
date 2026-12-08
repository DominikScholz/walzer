// The control tables agree: what the engine reads (native/src/v2/controls.rs), what the
// score compiler lets through (src/score/controls.ts) and what the methods of a part set
// (src/core/controls.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SOUND_METHODS } from "../src/core/controls.ts";
import {
  ARRAY_CONTROLS,
  CONSUMED,
  DELAY_STATE,
  KNOWN_CONTROLS,
  ORBIT_DEFAULTS,
  REVERB_STATE,
  SYNC_RATES,
  VOICE_CONTROLS,
  VOICE_DEFAULTS,
  WORD_CONTROLS,
} from "../src/score/controls.ts";
import { validateScore } from "../src/score/validate.ts";
import { compile, songCode } from "./helpers-v2.ts";

/** The engine's table: name → kind, default. */
const engine = new Map<string, { kind: string; value: number }>();
const rust = readFileSync("native/src/v2/controls.rs", "utf8");
for (const line of rust.slice(rust.indexOf("\ncontrols! {")).split("\n")) {
  const m = /^\s+\w+ "(\w+)" (\w+)(?:\([\w:]+\))?, ([^,]+),/.exec(line);
  if (m) engine.set(m[1]!, { kind: m[2]!, value: Number(m[3]) });
}

test("the compiler's list of voice controls is the engine's", () => {
  assert.ok(engine.size > 150, `${engine.size} controls read from the engine`);
  const read = [...engine]
    .filter(([name, { kind }]) => kind !== "Ignored" && !name.startsWith("_"))
    .map(([name]) => name);
  assert.deepEqual([...VOICE_CONTROLS].sort(), read.sort());
  // A name the engine only accepts never reaches it from a song.
  for (const [name, { kind }] of engine)
    if (kind === "Ignored") assert.ok(!VOICE_CONTROLS.has(name), name);
});

test("controls with a list as their value are the engine's", () => {
  const lists = [...engine]
    .filter(([, { kind }]) => ["Array", "Duck", "Pair"].includes(kind))
    .map(([name]) => name);
  assert.deepEqual([...ARRAY_CONTROLS].sort(), lists.sort());
});

test("controls that take a name are the engine's; the rest take numbers only", () => {
  const words = [...engine]
    .filter(([, { kind }]) => kind === "Named" || kind === "Expr")
    .map(([name]) => name);
  assert.deepEqual([...WORD_CONTROLS].sort(), words.sort());
  // A name where it belongs.
  assert.equal(
    compile(songCode(`a: note("c").ftype("ladder").vowel("a")`)).score
      .events[0]!.p!.ftype,
    "ladder",
  );
  // A word where a number belongs is refused, with the method that was called.
  for (const [part, message] of [
    [
      `note("c*2").gain("1 loud")`,
      /Track "a": \.gain\(\) takes a number for "gain", not "loud"/,
    ],
    [
      `note("c").lpf("bright")`,
      /\.lpf\(\) takes a number for "cutoff", not "bright"/,
    ],
    [
      `note("c").delay(.5, "long")`,
      /\.delay\(\) takes a number for "delaytime"/,
    ],
    [`note("c").room("big")`, /\.room\(\) takes a number/],
    [
      `note("c").bus("drums")`,
      /\.bus\(\) takes a number for "orbit", not "drums"/,
    ],
    [`note("c").tremolosync("fast")`, /\.tremolosync\(\) takes a number/],
    [`note("c").set({ cut: "x" })`, /takes a number for "cut", not "x"/],
    // The colon strings of 0.1.0 say how they are written now.
    [
      `note("c").adsr(".01:.2:.5:.3")`,
      /not "\.01:\.2:\.5:\.3"\. Write several values as separate arguments/,
    ],
    [`note("c").delay(".3:.25:.5")`, /separate arguments/],
  ] as const)
    assert.throws(() => compile(songCode(`a: ${part}`)), message, part);
  // The validator holds a hand-written score to the same rule.
  const { score } = compile(songCode(`a: note("c").lpf(400)`));
  const bad = structuredClone(score);
  bad.events[0]!.p!.cutoff = "bright";
  assert.ok(validateScore(bad).some((e) => /p\.cutoff: not a number/.test(e)));
});

test("defaults the compiler leaves out are the engine's defaults", () => {
  for (const [name, value] of Object.entries(VOICE_DEFAULTS)) {
    assert.ok(VOICE_CONTROLS.has(name), name);
    assert.equal(engine.get(name)?.value, value, name);
  }
});

test("every parameter belongs to exactly one group", () => {
  for (const name of CONSUMED)
    assert.ok(!VOICE_CONTROLS.has(name) || name === "freq", name);
  for (const [sync, target] of Object.entries(SYNC_RATES)) {
    assert.ok(VOICE_CONTROLS.has(target), `${sync} → ${target}`);
    assert.ok(!VOICE_CONTROLS.has(sync), sync);
  }
  for (const name of [...DELAY_STATE, ...REVERB_STATE])
    assert.ok(CONSUMED.has(name), name);
  for (const name of Object.keys(ORBIT_DEFAULTS))
    assert.ok(
      ([...DELAY_STATE, ...REVERB_STATE] as string[]).includes(name),
      name,
    );
  assert.equal(
    KNOWN_CONTROLS.size,
    new Set([...VOICE_CONTROLS, ...CONSUMED, ...Object.keys(SYNC_RATES)]).size,
  );
});

test("every method of a part sets parameters the compiler knows", () => {
  const methods = [...SOUND_METHODS];
  assert.ok(methods.length > 80, `${methods.length} methods`);
  for (const [method, keys] of methods) {
    assert.ok(method.length > 1, `.${method}() is a one-letter name`);
    assert.ok(keys.length >= 1 && keys.length <= 8, method);
    assert.equal(new Set(keys).size, keys.length, method);
    for (const key of keys)
      assert.ok(KNOWN_CONTROLS.has(key), `.${method}() sets "${key}"`);
  }
  // No parameter of a one-letter name, in a method or in .set().
  for (const name of KNOWN_CONTROLS)
    assert.ok(name.length > 1, `"${name}" is a one-letter parameter`);
});

test(".set() reaches every parameter by its name, and warns about any other", () => {
  const set = compile(
    songCode(
      `a: note("c").set({ sound: "hh", variant: 2, squiz: 2, lpsync: 2 })`,
    ),
  );
  assert.deepEqual(set.warnings, []);
  assert.equal(set.score.events[0]!.p?.squiz, 2);
  for (const key of ["s", "n", "i", "nope"]) {
    const { warnings } = compile(songCode(`a: sound("hh").set({ ${key}: 1 })`));
    assert.equal(warnings.length, 1, key);
    assert.match(warnings[0]!, new RegExp(`"${key}"`), key);
  }
});
