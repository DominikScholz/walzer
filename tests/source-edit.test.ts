import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/core/run.ts";
import { compileProgram } from "../src/score/compile.ts";
import { songView } from "../src/ui/view.ts";
import {
  editWindow,
  setTrackGain,
  setTrackWindows,
  textChange,
  trackEditable,
  trackRanges,
  trackWindows,
  type SourceChange,
} from "../src/ui/source-edit.ts";

const apply = (source: string, changes: SourceChange[]) =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), source);
const compile = (source: string) => compileProgram(evaluate(source)).score;
/** Each lane's level as the timeline shows it: the first event's gain × postgain. */
const gains = (source: string) =>
  songView(compile(source)).tracks.map((t) => t.gain);
const bars = (source: string, name: string) => {
  const score = compile(source),
    track = score.tracks.findIndex((t) => t.name === name),
    perBar = score.seconds / score.bars;
  return [
    ...new Set(
      score.events
        .filter((e) => e.track === track)
        .map((e) => Math.floor(e.t / perBar + 1e-9)),
    ),
  ];
};

const source = `const groove = "2-4 6-8";
const kick = sound("kick*4").gain(0.7).during(groove);
const bass = note("C2 ~ G2 ~")
  .sound("bass").during(groove);
song({ bpm: 120, bars: 8 }, {
  0: { kick, bass },
  0.5: { hats: sound("hat*8"), "lead line": note("C4").during("1-3") },
});`;

test("gain edits replace the track's own literal or append an override, never in a shared base", () => {
  const louder = apply(source, setTrackGain(source, "kick", 0.456));
  assert.match(louder, /sound\("kick\*4"\)\.gain\(0\.46\)\.during/);
  assert.equal(gains(louder)[0], 0.46);

  const hats = apply(source, setTrackGain(source, "hats", 0.2));
  assert.match(hats, /hats: sound\("hat\*8"\)\.gain\(0\.2\)/);
  assert.equal(gains(hats)[2], 0.2);
  assert.throws(() => setTrackGain(source, "kick", 3), /between 0 and 2/);

  // An inherited setting is overridden on the track, never in the shared base.
  const code = `const base = sound("hat*4").gain(0.3).during("0-2");
const open = base.pan(0.2);
const closed = base.pan(-0.2);
song({ bars: 4 }, { open, closed });`;
  assert.deepEqual(trackWindows(code, "open"), [[0, 2]]);
  const edited = apply(code, setTrackGain(code, "open", 0.9));
  assert.match(edited, /base\.pan\(0\.2\)\.gain\(0\.9\);/);
  assert.match(edited, /sound\("hat\*4"\)\.gain\(0\.3\)/);
  assert.deepEqual(gains(edited), [0.9, 0.3]);
});

test("clip edits rewrite only that track's bars, even with a shared constant, and stay inside the song", () => {
  assert.deepEqual(trackWindows(source, "bass"), [
    [2, 4],
    [6, 8],
  ]);
  assert.deepEqual(editWindow(trackWindows(source, "bass"), 0, "move", 1, 8), [
    [3, 5],
    [6, 8],
  ]);
  const windows = editWindow(trackWindows(source, "bass"), 0, "move", 2, 8);
  assert.deepEqual(windows, [[4, 8]], "touching windows merge");
  const moved = apply(source, setTrackWindows(source, "bass", windows));
  assert.match(moved, /\.sound\("bass"\)\.during\("4-8"\);/);
  assert.match(
    moved,
    /gain\(0\.7\)\.during\(groove\)/,
    "kick keeps the constant",
  );
  assert.deepEqual(bars(moved, "bass"), [4, 5, 6, 7]);
  assert.deepEqual(bars(moved, "kick"), [2, 3, 6, 7]);

  // A track without bars gains a during() override; a during() written in song() moves.
  assert.deepEqual(trackWindows(source, "hats"), [[0, Infinity]]);
  const trimmed = editWindow(trackWindows(source, "hats"), 0, "start", 5, 8);
  const hats = apply(source, setTrackWindows(source, "hats", trimmed));
  assert.match(hats, /sound\("hat\*8"\)\.during\("5-8"\)/);
  assert.deepEqual(bars(hats, "hats"), [5, 6, 7]);

  assert.deepEqual(trackWindows(source, "lead line"), [[1, 3]]);
  const lead = apply(
    source,
    setTrackWindows(source, "lead line", editWindow([[1, 3]], 0, "end", 2, 8)),
  );
  assert.match(lead, /note\("C4"\)\.during\("1-5"\)/);
  assert.deepEqual(bars(lead, "lead line"), [1, 2, 3, 4]);

  // Window edits stay inside the song and keep at least one bar.
  assert.deepEqual(editWindow([[2, 4]], 0, "move", -9, 8), [[0, 2]]);
  assert.deepEqual(editWindow([[2, 4]], 0, "move", 9, 8), [[6, 8]]);
  assert.deepEqual(editWindow([[2, 4]], 0, "end", -5, 8), [[2, 3]]);
  assert.deepEqual(editWindow([[0, Infinity]], 0, "end", -2, 8), [[0, 6]]);
});

test("computed settings are refused; shared constants are overridden in song()", () => {
  const code = `const level = 0.2 * 2;
const a = sound("kick").gain(level).during(\`\${1}-2\`);
const b = sound("hat");
song({ bars: 4 }, { a, b, c: b, d: sound("snare").postgain(0.4 * 2) });`;
  assert.throws(() => trackWindows(code, "a"), /computed in code/);
  assert.throws(() => setTrackGain(code, "d", 0.5), /postgain .* computed/);
  assert.throws(() => setTrackGain(code, "missing", 0.5), /not written/);
  const b = apply(code, setTrackGain(code, "b", 0.5));
  assert.match(b, /\{ a, b: b\.gain\(0\.5\), c: b,/);
  const c = apply(b, setTrackWindows(b, "c", [[1, 3]]));
  assert.match(c, /c: b\.during\("1-3"\),/);
  assert.match(
    c,
    /const b = sound\("hat"\);/,
    "the shared constant is unchanged",
  );
  const again = apply(c, setTrackGain(c, "b", 0.25));
  assert.match(again, /b: b\.gain\(0\.25\)/, "later edits update the override");
  assert.deepEqual(
    gains(
      again
        .replace("gain(level)", "gain(0.1)")
        .replace(/\.during\(`.*?`\)/, ""),
    ),
    [0.1, 0.25, 0.8, 0.64],
  );
});

test("each track owns its song entry and the const it names; shared code stays neutral", () => {
  const code = `const groove = "0-2";
const base = sound("hat*4").during(groove);
const open = base.pan(0.2);
const kick = sound("kick*4").during(groove), x = 1;
const lead = note("C4");
const leadWide = lead.detune(0.5);
const pad = note("E3");
song({ bars: 4 }, { 0: { open, closed: base.pan(-0.2) }, 0.5: { kick, lead, leadWide, pad, padCopy: pad } });`;
  const text = (ranges: [number, number][] | undefined) =>
    (ranges ?? []).map(([from, to]) => code.slice(from, to));
  const ranges = trackRanges(code);
  assert.deepEqual(
    [...ranges.keys()],
    ["open", "closed", "kick", "lead", "leadWide", "pad", "padCopy"],
  );
  // Another constant may build on a track's own constant without taking it away.
  assert.deepEqual(text(ranges.get("lead")), [
    "lead",
    'const lead = note("C4");',
  ]);
  assert.deepEqual(text(ranges.get("leadWide")), [
    "leadWide",
    "const leadWide = lead.detune(0.5);",
  ]);
  // A constant two entries name belongs to neither.
  assert.deepEqual(text(ranges.get("pad")), ["pad"]);
  assert.deepEqual(text(ranges.get("padCopy")), ["padCopy: pad"]);
  assert.deepEqual(text(ranges.get("open")), [
    "open",
    "const open = base.pan(0.2);",
  ]);
  assert.deepEqual(text(ranges.get("closed")), ["closed: base.pan(-0.2)"]);
  // A statement declaring two names belongs to neither track as a whole.
  assert.deepEqual(text(ranges.get("kick")), ["kick"]);
  assert.equal(trackRanges("const broken = ;").size, 0);
});

test("only tracks written as keys of song() can be edited", () => {
  const code = `const drums = { kick: sound("bd*4").gain(0.9) };
export default song({ bars: 8 }, { ...drums, hats: sound("hh*8").during("2-4") });`;
  assert.equal(trackEditable(code, "hats"), undefined);
  assert.equal(
    trackEditable(code, "kick"),
    'Track "kick" is not written as a key of song(), so it cannot be edited from the timeline.',
  );
  assert.throws(() => trackWindows(code, "kick"), /not written as a key/);
  assert.deepEqual([...trackRanges(code).keys()], ["hats"]);
  const hats = apply(code, setTrackWindows(code, "hats", [[2, 6]]));
  assert.match(hats, /hats: sound\("hh\*8"\)\.during\("2-6"\) \}/);
  assert.deepEqual(bars(hats, "hats"), [2, 3, 4, 5]);
  // Code without a song has no tracks to edit.
  assert.equal(trackRanges('sound("bd sd")').size, 0);
  assert.match(
    trackEditable('sound("bd sd")', "main")!,
    /not written as a key/,
  );
  // An intensity group kept in a constant is read like one written in song().
  const grouped = `const lead = note("c4");\nconst high = { lead };\nexport default song({}, { kick: sound("bd"), 0.5: high });`;
  assert.equal(trackEditable(grouped, "lead"), undefined);
  assert.deepEqual([...trackRanges(grouped).keys()].sort(), ["kick", "lead"]);
  const edited = apply(grouped, setTrackGain(grouped, "lead", 0.4));
  assert.deepEqual(gains(edited), [0.8, 0.4]);
});

test("varying gains keep their shape and move the level into postgain", () => {
  const code = `export default song({ bars: 1 }, {
  lead: note("c4 e4 g4 b4").gain("0.9 0.5").sound("sine"),
  pad: note("c3").gain(sine.range(0.2, 0.6)).sound("sine").postgain(0.5),
  bass: note("c2").gain(0.5).postgain(2),
  off: note("c2").gain("0 1"),
});`;
  const [lead, pad, bass] = gains(code);
  assert.deepEqual([lead, bass], [0.9, 1]);
  const quieter = apply(code, setTrackGain(code, "lead", 0.45, lead));
  assert.match(
    quieter,
    /gain\("0\.9 0\.5"\)\.sound\("sine"\)\.postgain\(0\.5\)/,
  );
  assert.equal(gains(quieter)[0], 0.45);
  // An existing postgain is rescaled.
  const softer = apply(code, setTrackGain(code, "pad", pad! / 2, pad));
  assert.match(softer, /\.postgain\(0\.25\)/);
  assert.ok(Math.abs(gains(softer)[1]! - pad! / 2) < 0.002);
  // A plain gain with a postgain: the level is gain × postgain.
  const bassEdit = apply(code, setTrackGain(code, "bass", 0.5));
  assert.match(bassEdit, /gain\(0\.5\)\.postgain\(1\)/);
  assert.equal(gains(bassEdit)[2], 0.5);
  // Without the current level, or from 0, a varying gain cannot be scaled.
  assert.throws(() => setTrackGain(code, "lead", 0.5), /starts at 0/);
  assert.throws(() => setTrackGain(code, "off", 0.5, 0), /starts at 0/);
});

test("bars written as a template string of constants are read and rewritten", () => {
  const source = `const loud = "24-40";
const hits = \`${"$"}{loud} 42-43\`;
export default song({ bars: 48 }, {
  right: note("c4").during(\`8-16 ${"$"}{loud}\`),
  timpani: note("c2").during(hits),
  odd: note("c2").during(\`${"$"}{1 + 1}-4\`),
});`;
  assert.deepEqual(trackWindows(source, "right"), [
    [8, 16],
    [24, 40],
  ]);
  assert.deepEqual(trackWindows(source, "timpani"), [
    [24, 40],
    [42, 43],
  ]);
  assert.throws(() => trackWindows(source, "odd"), /computed in code/);
  const [change] = setTrackWindows(source, "right", [
    [9, 17],
    [24, 40],
  ]);
  assert.equal(change!.insert, "during(`9-17 24-40`)");
});

test("comments in the code do not get in the way of an edit", () => {
  // After `=`, after a key's colon, between the arguments of song() and of a method.
  const sources = [
    `const kick = /* main */ sound("bd*4");\nexport default song({}, { kick });`,
    `export default song({}, { kick: /* main */ sound("bd*4") });`,
    `const kick = sound("bd*4");\nexport default song({ bpm: 120 }, /* tracks */ { kick });`,
    `const kick = sound("bd*4").gain(/* level */ 0.9);\nexport default song({}, { kick });`,
    `const kick = sound("bd*4"); // the pulse\nexport /* the song */ default song({}, { kick });`,
  ];
  for (const code of sources) {
    assert.equal(trackEditable(code, "kick"), undefined, code);
    const edited = apply(code, setTrackGain(code, "kick", 0.5));
    assert.deepEqual(gains(edited), [0.5], edited);
    assert.match(edited, /\.gain\((\/\* level \*\/ )?0\.5\)/, edited);
    assert.ok(!/postgain/.test(edited), edited);
  }
  const during = `const kick = sound("bd*4").during(/* bars */ "0-4");\nexport default song({}, { kick });`;
  assert.deepEqual(trackWindows(during, "kick"), [[0, 4]]);
  const moved = apply(during, setTrackWindows(during, "kick", [[2, 6]]));
  assert.deepEqual(bars(moved, "kick"), [2, 3, 4, 5]);
});

test("textChange is the one minimal edit between two versions of a song", () => {
  // The dev server's song sync applies a file change through this, so the range
  // must stay inside what actually changed.
  assert.deepEqual(textChange("same", "same"), []);
  assert.deepEqual(textChange("gain(0.7)", "gain(0.9)"), [
    { from: 7, to: 8, insert: "9" },
  ]);
  assert.deepEqual(textChange("abc", "aXbc"), [
    { from: 1, to: 1, insert: "X" },
  ]);
  assert.deepEqual(textChange("aXbc", "abc"), [{ from: 1, to: 2, insert: "" }]);
  assert.deepEqual(textChange("", "new song"), [
    { from: 0, to: 0, insert: "new song" },
  ]);
  for (const [before, after] of [
    ["const kick = sound('bd*4');", "const kick = sound('bd*8').gain(0.5);"],
    ["aaaa", "aa"],
    ["aa", "aaaa"],
  ])
    assert.equal(apply(before, textChange(before, after)), after);
});
