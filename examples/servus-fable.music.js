// Servus (Fable): a console boot ident, played once (0-2 swell out of silence,
// 2 the boom and power-on, 2-6 glass chimes bloom, 6-8 held C major).
// Intensity: swell and pad, then the boom, the glass chimes, the bells.
import { note, rand, song, sound, stack } from "walzerjs";

// One huge dark hall for everything; the chimes also share a dotted echo.
const hall = (p) => p.roomsize(7).roomlp(8000).roomdim(900).roompredelay(0.03);
const echo = (p) => p.delay(0.34).delaysync(3 / 16).delayfeedback(0.5);
const loose = (p, k) => p.nudge(rand.seed(k).range(0, 0.018));
const comp = { threshold: -15, ratio: 2.2, attack: 0.02, release: 0.25 };
const master = { gain: 1.3, ceiling: -1, compressor: comp };

// Swell: saws and noise open up; a backwards gong ends on the boom.
const swell = hall(stack(
  note("[c2,g2,d3,g3]").slow(2).sound("supersaw").unison(7).detune(0.22)
    .spread(1).adsr(5, .5, 1, .5).lpf(140).lpenv(4.6).lpattack(7.4).hpf(45)
    .gain(0.36),
  sound("pink").slow(2).adsr(6.5, .3, 1, .3).hpf(500).lpf(300).lpenv(4)
    .lpattack(7.4).gain(0.2),
  sound("gong").speed(-1).begin(0.17).late(0.02).hpf(120).gain(0.6).pan(0.4),
)).room(0.5).during("0-2");

// Boom: orchestral bass drum, a sine that falls an octave, then held roots.
const boom = hall(stack(
  sound("<~!2 bassDrum ~!3 bassDrum ~>").lpf(2400).shape(0.2)
    .velocity("<1!6 .7 1>").gain(1),
  note("<~!2 ab1 ~!3 c2 ~>").sound("sine").penv(12).pdecay(0.35)
    .adsr(.004, 2.6, 0, 2).shape(0.35).velocity("<1!6 .7 1>").gain(1.1),
  sound("<~!2 gong ~!3 gong ~>").hpf(90).lpf(5200).gain(0.55).pan(0.58),
  note("<~ ab1 bb1 c2>").slow(2).sound("sine").adsr(.4, 1, .8, 5).shape(0.25)
    .lpf(220).gain(0.36),
)).room(0.3);

// Power-on pad: Ab add9, Bb add9, then C major; wide saws under a choir.
const pad = hall(stack(
  note("<~ [ab2,eb3,bb3,c4,g4] [bb2,f3,c4,d4,a4] [c3,g3,d4,e4,g4]>")
    .slow(2).sound("supersaw").unison(7).detune(0.2).spread(1)
    .adsr(.9, 1.5, .75, 6).vib(0.5, 0.08).hpf(130).lpf(900).lpenv(1.9)
    .lpattack(3).chorus(0.35).phaser(0.12, 0.3, 1200, 600).gain(0.22),
  note("<~ [eb4,g4,c5] [f4,a4,d5] [e4,g4,d5]>").slow(2).sound("voxAh")
    .adsr(1.6, 1, .8, 5).vib(4.6, 0.1).hpf(260).lpf(3400).gain(0.2),
)).room(0.6);

// Glass chimes: a falling and climbing cascade, loosely timed, echoing.
const glass = hall(echo(loose(note(`<~!2 [c6 g5 eb5 bb5 ~ g5 c6 ~]
  [eb6 ~ bb5 g5 ~ c6 ~ g6] [d6 a5 f5 c6 ~ bb5 d6 ~]
  [f6 ~ d6 a5 ~ c6 ~ a6] [e6 g5 d6 g6 ~ e6 ~ b6] [g6 ~ e6 ~ ~ d7 ~ ~]>`)
  .sound("glass").velocity("1 .6 .8 .55 .9 .6 .75 .5").hpf(500).gain(2)
  .pan(rand.range(0.2, 0.8)), 0.3))).room(0.7);

// Bells: tubular bells toll the chords, a vibraphone sings the top line.
const bells = hall(stack(
  note("<~!2 [c5,g5] ~ [d5,a5] ~ [c5,e5,g5] ~>").sound("tubularBells").hpf(200)
    .lpf(6500).gain(0.5).pan(0.4),
  echo(note(`<~!2 [g5@3 c6@5] [bb5@6 g5@2] [a5@3 d6@5] [c6@6 a5@2]
    [g5@2 d6@2 e6@4] [f#6@3 g6@5]>`).sound("vibraphone").tremolo(4.5)
    .tremolodepth(0.3).hpf(300).gain(0.55).pan(0.62)),
)).room(0.6);

export default song({ title: "Servus (Fable)", bpm: 64, bars: 8, seed: 3,
  loop: false, tail: 12, master }, {
  swell,
  pad,
  0.25: { boom },
  0.4: { glass },
  0.55: { bells },
});
