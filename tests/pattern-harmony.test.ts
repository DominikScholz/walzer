// Harmony in the new pattern engine: Walzer's chord-symbol additions (slash chords, long
// quality names, the C3:m7 form), the voicing model and the rule-based voicing styles. The
// golden fixtures cover the rest (voicings are Walzer's own, so they are tested here, by
// musical rules).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chord,
  chordNotes,
  chordVoicings,
  getScale,
  mini,
  n,
  note,
  parseChordSymbol,
  noteToMidi,
  scaleNames,
  voiceChord,
  voicingDictionaries,
  type Pattern,
} from "../src/pattern/index.ts";
import {
  CHORD_SYMBOLS,
  parseQuality,
  rootPosition,
} from "../src/pattern/voicings.ts";

const notes = (pat: Pattern, begin = 0, end = 1) =>
  pat
    .queryArc(begin, end)
    .map((h) => (h.value as { note: unknown }).note)
    .join(" ");

/** "begin-end:value" for each hap, in time order. */
const events = (pat: Pattern, begin = 0, end = 1) =>
  pat
    .queryArc(begin, end)
    .sort((a, b) => a.part.begin.compare(b.part.begin))
    .map((h) => {
      const v = h.value as { note?: unknown };
      return `${h.whole!.begin}-${h.whole!.end}:${String(v.note ?? h.value)}`;
    });

test("chord symbols parse roots, qualities, slash basses and the C3:m7 form", () => {
  assert.deepEqual(parseChordSymbol("F#m7b5"), {
    root: "F#",
    rootPc: 6,
    quality: "m7b5",
  });
  assert.deepEqual(parseChordSymbol("D/F#")?.bass, { name: "F#", pc: 6 });
  assert.deepEqual(parseChordSymbol("C3:m7"), {
    root: "C",
    rootPc: 0,
    quality: "m7",
    octave: 3,
  });
  assert.equal(parseChordSymbol("H7"), undefined);
});

test("slash chords stay one mini-notation step; a slash before a number still slows", () => {
  assert.deepEqual(
    mini("D/F# G")
      .queryArc(0, 1)
      .map((h) => h.value),
    ["D/F#", "G"],
  );
  assert.deepEqual(
    mini("<Am/C D/F#>")
      .queryArc(1, 2)
      .map((h) => h.value),
    ["D/F#"],
  );
  assert.deepEqual(
    mini("[C4 D4]/2")
      .queryArc(1, 2)
      .map((h) => h.value),
    ["D4"],
  );
});

test("slash chords: upper voicings leave the bass out, root mode and rootNotes play it", () => {
  assert.equal(notes(chord("D/F#").voicing()), notes(chord("D").voicing()));
  assert.equal(
    notes(chord("D/F#").mode("root").anchor("a2").voicing()),
    "Gb2 A2 D3",
  );
  assert.equal(notes(chord("<D/F# Am/C>").rootNotes(2), 1, 2), "C2");
  assert.equal(notes(chord("D/F#").rootNotes(1)), "F#1");
});

test("Walzer's long quality names voice like the short symbols", () => {
  assert.equal(notes(chord("Cmaj7").voicing()), notes(chord("C^7").voicing()));
  assert.equal(notes(chord("Cdim").voicing()), notes(chord("Co").voicing()));
  assert.equal(notes(chord("Gsus4").voicing()), notes(chord("Gsus").voicing()));
  assert.equal(notes(chord("Cmin7").voicing()), notes(chord("C-7").voicing()));
  assert.equal(notes(chord("CmM7").voicing()), notes(chord("C-^7").voicing()));
  assert.equal(
    notes(chord("Ebmaj9").dict("ireal").voicing()),
    notes(chord("Eb^9").voicing()),
  );
  // Every quality is voiced from its chord tones, sus2 included.
  assert.deepEqual(pcs(midis(chord("Csus2").voicing())), [0, 2, 7]);
  // The old form with an octave works too; the anchor decides the octave.
  assert.equal(notes(chord("C3:m7").voicing()), notes(chord("Cm7").voicing()));
  assert.equal(notes(chord("C3:m7").rootNotes(1)), "C1");
  // Unknown chords are silent, as in the reference.
  assert.equal(notes(chord("Cfoo").voicing()), "");
});

test("chordNotes() gives root position, with a slash bass below", () => {
  assert.deepEqual(chordNotes("G"), [55, 59, 62]);
  assert.deepEqual(chordNotes("D/F#"), [42, 50, 54, 57]);
  assert.deepEqual(chordNotes("C2:maj9"), [36, 40, 43, 47, 50]);
  assert.throws(() => chordNotes("H"), /Unknown chord/);
});

test("the voicing model places each voicing against the anchor", () => {
  // Three voicings of a C major triad (semitones above the root).
  const triads = [
    [0, 4, 7],
    [4, 7, 12],
    [7, 12, 16],
  ];
  // below: the highest top note at or below the anchor wins.
  assert.deepEqual(voiceChord(triads, 0, { anchor: 72 }), [64, 67, 72]);
  assert.deepEqual(voiceChord(triads, 0, { anchor: 71 }), [60, 64, 67]);
  // above: the highest bottom note at or below the anchor wins.
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 66, mode: "above" }),
    [64, 67, 72],
  );
  // root: the first voicing, bottom at or below the anchor.
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 66, mode: "root" }),
    [60, 64, 67],
  );
  // duck: like below, without the anchor note itself.
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 72, mode: "duck" }),
    [64, 67],
  );
  // offset: the next voicing in the dictionary, placed just above the anchor; a full
  // round through the dictionary is an octave.
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 72, offset: 1 }),
    [67, 72, 76],
  );
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 72, offset: -1 }),
    [60, 64, 67],
  );
  assert.deepEqual(
    voiceChord(triads, 0, { anchor: 72, offset: 3 }),
    [76, 79, 84],
  );
  assert.deepEqual(voicingDictionaries, [
    "ireal",
    "ireal-ext",
    "lefthand",
    "triads",
    "guidetones",
    "legacy",
  ]);
});

test("n() picks voices of a voiced chord by index, as MIDI numbers", () => {
  const voiced = midis(chord("C").voicing());
  const count = voiced.length;
  const picked = n(`0 1 ${count} ${count + 1} -1`)
    .chord("C")
    .voicing()
    .queryArc(0, 1)
    .map((h) => (h.value as { note: number }).note);
  // Indices past the top continue an octave up; negative ones count down from the top.
  assert.deepEqual(picked, [
    voiced[0],
    voiced[1],
    voiced[0]! + 12,
    voiced[1]! + 12,
    voiced[count - 1]! - 12,
  ]);
});

// ---------------------------------------------------------------------------------------
// Voicing styles: Walzer's own rules, checked as music rather than as note lists.

const midis = (pat: Pattern) =>
  pat.queryArc(0, 1).map((h) => noteToMidi((h.value as { note: string }).note));
const pcs = (xs: readonly number[]) =>
  [...new Set(xs.map((x) => ((x % 12) + 12) % 12))].sort((a, b) => a - b);
const tonesOf = (quality: string) => rootPosition(parseQuality(quality)!);
const has = (v: readonly number[], interval: number) =>
  v.some((x) => (((x - interval) % 12) + 12) % 12 === 0);
const SEVENTHS = [
  "7",
  "^7",
  "m7",
  "h7",
  "o7",
  "m6",
  "6",
  "7b9",
  "7#11",
  "mM7",
  "9",
  "13",
];

test("every style voices every chord symbol with its own chord tones only", () => {
  for (const quality of CHORD_SYMBOLS) {
    const chordPcs = pcs(tonesOf(quality));
    // ireal-ext may add a colour tone (the ninth, eleventh or thirteenth), and lefthand
    // plays the ninth in place of the root.
    const allowed: Record<string, number[]> = {
      "ireal-ext": pcs([...chordPcs, 2, 5, 9]),
      lefthand: pcs([...chordPcs, 2]),
    };
    for (const dict of voicingDictionaries) {
      const voicings = chordVoicings(quality, dict);
      assert.ok(voicings?.length, `${dict} ${quality}`);
      for (const v of voicings) {
        assert.ok(v.length >= 2 && v.length <= 5, `${dict} ${quality} ${v}`);
        for (let i = 1; i < v.length; i++)
          assert.ok(v[i]! > v[i - 1]!, `${dict} ${quality} ascends: ${v}`);
        for (const p of pcs(v))
          assert.ok(
            (allowed[dict] ?? chordPcs).includes(p),
            `${dict} ${quality}: ${v} ⊄ ${chordPcs}`,
          );
      }
    }
  }
  assert.equal(chordVoicings("foo"), undefined);
  assert.equal(chordVoicings("m7", "nonsense"), undefined);
  assert.equal(chordVoicings("m7", "constructor"), undefined);
  assert.equal(notes(chord("Cm7").dict("nonsense").voicing()), "");
});

test("ireal: four open voices with the root, third and seventh in every voicing", () => {
  for (const quality of SEVENTHS) {
    const s = parseQuality(quality)!;
    for (const v of chordVoicings(quality, "ireal")!) {
      assert.ok(v.length >= 4, `${quality} ${v}`);
      assert.ok(
        has(v, s.third!) && has(v, s.seventh!),
        `${quality} guide tones ${v}`,
      );
      // Drop-2 voicings spread wider than an octave.
      assert.ok(v[v.length - 1]! - v[0]! > 12, `${quality} open ${v}`);
    }
  }
  // Triads double the root to make four voices.
  for (const v of chordVoicings("", "ireal")!) assert.equal(v.length, 4);
});

test("ireal-ext adds a colour tone; legacy keeps the four voices in close position", () => {
  const ext = chordVoicings("m7", "ireal-ext")!;
  for (const v of ext) {
    assert.equal(v.length, 5);
    assert.ok(has(v, 14), `the ninth in ${v}`);
  }
  for (const quality of ["7", "^7", "m7", "o7"])
    for (const v of chordVoicings(quality, "legacy")!) {
      assert.equal(v.length, 4);
      assert.ok(v[3]! - v[0]! < 12, `${quality} close ${v}`);
    }
});

test("lefthand: rootless third-and-seventh-led voicings; guidetones: just 3 and 7", () => {
  for (const quality of [
    "7",
    "^7",
    "m7",
    "6",
    "m6",
    "7b9",
    "7#11",
    "mM7",
    "o7",
  ]) {
    const s = parseQuality(quality)!;
    const left = chordVoicings(quality, "lefthand")!;
    assert.equal(left.length, 2, quality);
    for (const v of left) {
      assert.equal(v.length, 4, `${quality} ${v}`);
      if (quality !== "o7") assert.ok(!has(v, 0), `${quality} rootless ${v}`);
      assert.ok(has(v, s.third!) && has(v, s.seventh!), `${quality} ${v}`);
    }
    // The A form starts on the third, the B form on the seventh.
    assert.deepEqual(pcs([left[0]![0]!]), pcs([s.third!]));
    assert.deepEqual(pcs([left[1]![0]!]), pcs([s.seventh!]));
    const guides = chordVoicings(quality, "guidetones")!;
    assert.deepEqual(
      guides.map((v) => pcs(v)),
      [pcs([s.third!, s.seventh!]), pcs([s.third!, s.seventh!])],
    );
  }
  // Chords without a seventh or sixth are played in root position.
  assert.deepEqual(chordVoicings("m", "guidetones"), [[0, 3, 7]]);
});

test("triads: the chord's triad in root position and both inversions", () => {
  assert.deepEqual(chordVoicings("", "triads"), [
    [0, 4, 7],
    [4, 7, 12],
    [7, 12, 16],
  ]);
  assert.deepEqual(chordVoicings("m7", "triads"), chordVoicings("m", "triads"));
  assert.deepEqual(chordVoicings("o", "triads")![0], [0, 3, 6]);
  assert.deepEqual(chordVoicings("aug", "triads")![0], [0, 4, 8]);
});

test("voicings sit under the anchor and lead smoothly through a progression", () => {
  for (const dict of voicingDictionaries)
    for (const anchor of ["c4", "g4", "c5", "e5"]) {
      const top = noteToMidi(anchor);
      for (const sym of ["Dm7", "G7", "C^7", "A7b9", "Fm6", "Bbsus", "E"]) {
        const v = midis(chord(sym).dict(dict).anchor(anchor).voicing());
        assert.ok(v.length > 0, `${dict} ${sym}`);
        assert.ok(
          v[v.length - 1]! <= top && v[v.length - 1]! > top - 12,
          `${dict} ${sym} ${v}`,
        );
      }
    }
  // ii–V–I under the default anchor: no voice leaps more than a major third.
  const [dm7, g7, cmaj7] = ["Dm7", "G7", "C^7"].map((c) =>
    midis(chord(c).voicing()),
  );
  const leap = (a: number[], b: number[]) =>
    Math.max(...a.map((x, i) => Math.abs(x - (b[i] ?? x))));
  assert.ok(leap(dm7!, g7!) <= 4, `${dm7} → ${g7}`);
  assert.ok(leap(g7!, cmaj7!) <= 4, `${g7} → ${cmaj7}`);
});

test("mode root puts the chord's root (or slash bass) at the bottom, at or below the anchor", () => {
  for (const dict of ["ireal", "ireal-ext", "legacy", "triads"])
    for (const sym of ["C", "Am7", "F^7", "G7", "Bh7", "Ebo7", "D69"]) {
      const v = midis(
        chord(sym).dict(dict).mode("root").anchor("c3").voicing(),
      );
      const root = noteToMidi(`${sym.match(/^[A-G]b?/)![0]}3`);
      const expected = root > 48 ? root - 12 : root;
      assert.equal(v[0], expected, `${dict} ${sym} ${v}`);
    }
});

test("offset steps through a chord's voicings; a full round is an octave", () => {
  for (const dict of voicingDictionaries) {
    const count = chordVoicings("m7", dict)!.length;
    const at = (k: number) =>
      midis(chord("Cm7").dict(dict).offset(k).voicing());
    assert.deepEqual(
      at(count + 1),
      at(1).map((x) => x + 12),
      dict,
    );
    assert.deepEqual(
      at(-count + 1),
      at(1).map((x) => x - 12),
      dict,
    );
  }
});

test("every scale name and alias is known", () => {
  assert.equal(scaleNames.length, 169);
  for (const name of scaleNames)
    assert.ok(getScale(`C:${name.replace(/ /g, ":")}`), name);
  assert.equal(getScale("C:nonsense"), undefined);
});

test("scaleTranspose moves notes outside the scale with their distance kept", () => {
  assert.deepEqual(
    mini("C#3 E3")
      .scale("C:major")
      .scaleTranspose(1)
      .queryArc(0, 1)
      .map((h) => h.value),
    ["D#3", "F3"],
  );
  // Without a scale there is nothing to move along.
  assert.deepEqual(note("c3").scaleTranspose(1).queryArc(0, 1), []);
});

test("arp plays the notes of each chord by index", () => {
  assert.deepEqual(events(note("[c,e,g]").arp("0 2")), ["0-1/2:c", "1/2-1:g"]);
});
