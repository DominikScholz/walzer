// Servus (Neon): 90s console boot-up in E (0-2 swell, 2-6 bloom, 6-8 home).
import { note, rand, sine, song, sound, stack } from "walzerjs";

// 3 s/bar: 8 bars (24 s) + 8 s natural cathedral tail
const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t))
  .postgain(rand.seed(o + .53).range(1 - v, 1));
const comp = { threshold: -15, ratio: 1.8, attack: .025, release: .22 };
const master = { gain: .98, ceiling: -1, compressor: comp };
const att = "<3.5@2 .08@2 .2 .22 .28@2>";

// Sub floor (C#m9 -> Amaj9#11 -> F#m11 -> B13sus4 -> Emaj9) + boom drops.
const bass = stack(
  note("<c#2@2 a1@2 f#1 b1 e1@2>").sound("sine").penv("<2@2 0@6>").pattack(2.4)
    .attack("<3.5@2 .02@2 .06 .1 .06@2>").decay(2.5).sustain(.52).release(3.2)
    .lpf(190)
    .triode(.32).gain("<.24@2 .5@2 .6 .4 .46@2>"),
  note("<~!2 a1 ~ f#1 ~ e1 ~>").sound("sine").penv("<0!2 14 0 10 0 7 0>")
  .pdecay(.26)
    .pcurve(1).adsr(.004, 2, .04, 1.6).lpf(180).shape(.2)
    .gain("<0!2 .92 0 .68 0 .48 0>"));
// Power-on swell: cymbal crest, air rush, reversed harp, tuned bassDrum & gong.
const swell = stack(
  sound("<cymbalSwell ~!7>").speed(1.2).hpf(420).lpf(12000).gain(.52).room(.66),
  sound("<~ [~ swoosh] ~!6>").speed(.6).hpf(160).lpf(3200).gain(.62).room(.68),
  note("<~ e5 ~!3 b5 ~!2>").sound("harp").speed(-1).hpf(260).lpf(8500).gain(.68)
    .pan("<.5 .35 .5!3 .65 .5!2>").room(.82),
  sound("<~!2 bassDrum ~!5>").speed(1.25).lpf(880).gain(.68).room(.22),
  sound("<~!2 gong ~!5>").speed(.94).hpf(180).lpf(7500).gain(.36).room(.78));
// Cathedral monolith: ladder supersaw, warmPad bed & voxOh choir halo.
const pad = stack(
  note(`<[c#4,d#4,e4,g#4]@2 [c#4,d#4,e4,g#4,b4]@2 [c#4,e4,g#4,a4,b4]
    [c#4,e4,f#4,g#4,b4] [b3,d#4,f#4,g#4,b4]@2>`).sound("supersaw").unison(7)
    .detune(.24).spread(.95).ftype("ladder").penv("<2@2 0@6>").pattack(2.4)
    .attack(att).decay(2.4).sustain(.56).release(4.6).hpf(220).lpdecay(2.4)
    .lpsustain(.48).lprelease(4.6)
    .lpf("<220@2 1250@2 2200 1600 1050@2>").lpenv("<3.6@2 2.2@2 1.9 1.4 1.3@2>")
    .lpattack("<5.4@2 1.4@2 .8 .6 .5@2>").chorus(.38).vib(.8, .09)
    .phaser(.14, .42, 950, 700).gain("<.24@2 .34@2 .42 .32 .28@2>").room(.76),
  note("<[g#3,c#4]@2 [a3,e4]@2 [a3,c#4] [f#3,b3] [g#3,b3]@2>").sound("warmPad")
    .attack(att).decay(2.2).sustain(.62).release(4.4).hpf(160).lpf(2200)
    .chorus(.3)
    .gain(.32).room(.76),
  note("<~!2 [c#4,g#4]@2 [e4,a4] [f#4,b4] [g#4,b4,d#5]@2>").sound("voxOh")
  .hpf(360)
    .adsr(1.1, 2.2, .56, 4.4).lpf(3600).chorus(.4).gain(.31).room(.85));
// Glassy FM/sample chimes, cathedral tubular bells, vibraphone & home harp.
const motif = note(`<~ [~@4 g#5 ~ b5 d#6] [e5 ~ c#6 b5 ~ g#5 d#6 ~]
  [~ a5 c#6 e6 ~ d#6 b5 ~] [f#5 a5 c#6 e6 ~ f#6 e6 c#6]
  [b5 ~ f#6 e6 ~ c#6 b5 f#5] [e5 ~ b5 f#6 ~ e6 ~ ~] [~ ~ d#6 ~ b5 ~ ~ ~]>`);
const spark = (p, o) => feel(p.velocity("1 .74 .92 .78 .88 .72 .94 .68")
  .gain("<0 .34 .54 .46 .6 .48 .52 .38>"), .014, .16, o).delay(.47).room(.86);
const chimes = stack(
  spark(motif.sound("sine").fm(3.5, 3.5).fmdecay(.52).fmsustain(.14).unison(3)
    .detune(.07).spread(.88).adsr(.003, 2, .08, 3).hpf(500).lpf(14000)
    .pan(sine.slow(3).range(.2, .8)), .23),
  spark(motif.sound("glass").speed(.251).hpf(650).lpf(14500)
    .pan(sine.slow(4).range(.8, .2)), .61));
const bells = stack(
  note("<~!2 [a4,e5] ~ [c#5,e5] ~ [e5 ~ b4 ~] ~>").sound("tubularBells")
  .hpf(380)
    .lpf(12500).gain(.5).pan(.38).room(.8),
  feel(note(`<~!2 [~ c#5 ~ g#4] [~ e5 ~ b4] [~ c#5 e5 ~] [~ b4 f#5 ~]
    [~ b4 ~ g#4] [~ ~ e5 ~]>`).sound("vibraphone").tremolo(3.2, .28).hpf(300)
    .lpf(7200).gain(.36).pan(.66), .014, .14, 1.07).room(.8),
  feel(note("<~!2 [a4 ~ e5 ~] ~!3 [e4 g#4 b4 d#5 f#5 b5 ~ ~] ~>").sound("harp")
    .hpf(260).lpf(9500).gain(.46).pan(.44), .01, .12, 1.5).delay(.32).room(.8));
const hall = (x) => x.roomsize(5.4).roomfade(.18).roomlp(9400).roomdim(2600)
  .roompredelay(.032).delaysync(3 / 16).delayfeedback(.52);
export default song({
  title: "Servus (Neon)", bpm: 80, each: hall, bars: 8, loop: false, tail: 8,
  seed: 11, master,
}, {
  bass,
  pad,
  0.2: { swell },
  0.35: { bells },
  0.5: { chimes },
});
