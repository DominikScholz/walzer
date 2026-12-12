// Wolkerl (Fable): D major future bass (0-8 drop, 8-12 float, 12-16 drop again).
// Intensity: chords and bells, then kick and bass, the drums, the voices.
import { note, rand, saw, song, sound, stack } from "walzerjs";

// half time: the snare lands on beat three
const drop = "0-8 12-16";
const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t))
  .accent(rand.seed(o + 0.53).range(1 - v, 1));
const hall = (p) => p.roomsize(3).roomlp(5200).roomdim(1200)
  .roompredelay(0.025);
const comp = { threshold: -13, ratio: 2.4, attack: 0.015, release: 0.13 };
const master = { gain: 1, ceiling: -1, compressor: comp };

// Drums: kick under the chord stabs, a big layered snare, hats with rolls.
const kick = feel(stack(
  sound("<[kick@6 kick@5 kick@5] [kick@3 kick@3 kick@5 kick@3 kick@2]>")
    .velocity("1 .8 .9 .85 .7").lpf(4400).shape(.16).transient(.2).gain(.27),
  sound("kick808@6 kick808@10").lpf(120).gain(.2)), .004, .06, .13)
  .during(drop);
const snare = feel(stack(sound("~ snareElectronic").gain(.34),
  sound("~ cp").late(.003).hpf(280).gain(.3),
  sound("~@8 sd:4@7 <~ sd:2 sd:1 sd:2>")
    .velocity("1@15 .4").lpf(3200).gain(.2)), .007, .1, .41).shape(.2)
  .transient(.2).bus(2).room(.5).roomsize(1.8).roomlp(5000).during(drop);
const hats = feel(sound(`<[hh hh:3 hh:2 hh:1 hh [hh:2 hh:3] hh:1 oh:2]
  [hh hh:3 hh:2 [hh hh:1 hh:3] hh hh:1 oh:1 [hh:2 hh hh:3 hh]]>`).cut(1)
  .velocity("[.9 .45 .7 .5]*2").hpf(2400).gain(1.5), .008, .22, .73)
  .pan(rand.seed(2.31).range(.55, .68)).bus(2).room(.1).during(drop);
// The float ends in a snare roll and a reversed crash into the drop.
const lift = stack(sound("snare*4 snare*4 snare*8 snare*16").hpf(240)
  .velocity(saw.range(.25, 1)).gain(.2).during("11-12"),
  sound("<crash ~!10 crash!2 ~!3>").speed("<1!11 -1 1!4>").hpf(500).gain(.5))
  .pan(.44).bus(2).room(.3);

// Chords, shared by the stabs and the float pad; the bass takes the roots.
const chords = note(`<[b3,d4,f#4,a4,d5] [c#4,e4,a4,b4,e5] [c#4,e4,a4,c#5,e5]
  [d4,f#4,a4,b4,f#5] [b3,d4,f#4,a4,d5] [c#4,e4,a4,b4,e5] [d4,f#4,a4,b4,f#5]
  [d4,f#4,a4,e5,a5]>`).sound("supersaw").unison(7).detune(.24).spread(.95);
const stabs = hall(feel(chords.struct("x@3 x@3 x@2 x@3 x@5").gate(.92)
  .adsr(.02, .2, .75, .1).hpf(230).lpf(1800).lpenv(3.4).lpattack(.09)
  .lpdecay(.3).velocity("1 .8 .9 1 .85").chorus(.3).gain(.36), .005, .08,
  1.63)).duck(.6, .2).room(.3).during(drop);
const pad = hall(chords.adsr(.4, .4, .9, .8).hpf(230).chorus(.4).gain(.24)
  .lpf(saw.slow(4).range(500, 5200))).room(.5).during("8-12");
const bass = feel(note("<g1 a1 f#1 b1 g1 a1 b1 d2>")
  .struct("x@3 x@3 x@2 x@3 x@5").add("0@6 12@2 0@8").sound("sawtooth")
  .ftype("ladder").drive(.9).adsr(.005, .15, .7, .05).hpf(36).lpf(340).lpq(3)
  .lpenv(2.4).lpdecay(.12).gain(1.25), .004, .06, 1.37).duck(.5, .14)
  .during(drop);

// Vocal chops: the vowel changes on every sixteenth, seven against sixteen.
const chops = hall(feel(note(`<[f#5 ~ a5 f#5 ~ d5 ~ a5 ~ f#5 ~ e5 ~ d5 a4 ~]
  [e5 ~ a5 e5 ~ c#5 ~ b5 ~ a5 ~ e5 ~ c#5 e5 ~]
  [f#5 ~ b5 f#5 ~ e5 ~ c#6 ~ b5 ~ a5 ~ f#5 a5 ~]
  [b5@3 a5@3 f#5@2 d5@2 a4 d5 a5@4]>`)
  .sound("[voxEh voxOo voxEh voxAh voxOo voxOh voxEh]%16").gate(.9).release(.07)
  .hpf(380).lpf(7500).velocity("[1 .8 .9 .75]*4").chorus(.2).gain(.8)
  .pan(rand.seed(2.6).range(.36, .64)), .006, .1, 1.91)).delay(.26)
  .delaysync(3 / 16).delayfeedback(.36).room(.3).bus(3).during(drop);
// The float: a held "oh" an octave lower, and bells that never stop.
const ooh = hall(note(`<[f#4@3 e4] [e4@3 c#4] [c#4@3 e4] [f#4@2 a4 b4]>`)
  .sound("voxOh").adsr(.06, .2, .9, .4).vib(5, 0.1).hpf(250).lpf(5000)
  .chorus(.4)
  .gain(.7)).delay(.2).delaysync(3 / 16).delayfeedback(.4).room(.5).bus(4)
  .during("8-12");
const bells = feel(note("[f#6 a5 e6 b5 a6]%8").sound("sine").fm(2.5).fmh(3.5)
  .adsr(.002, .35, 0, .35).hpf(500).velocity("1 .6 .8 .6").gain(.42)
  .pan(rand.seed(2.9).range(.3, .7)), .006, .15, 2.17).delay(.3)
  .delaysync(3 / 16).delayfeedback(.42).room(.4);

export default song({ title: "Wolkerl (Fable)", bpm: 148, bars: 16, seed: 3,
  master }, {
  stabs,
  pad,
  bells,
  0.25: { kick, bass },
  0.4: { snare, hats, lift },
  0.55: { chops, ooh },
});
