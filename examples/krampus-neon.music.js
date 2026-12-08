// Krampus (Neon): 150 bpm hardstyle (0-8 intro, 8-16 break, 16-32 drop).
import { note, rand, saw, song, sound, stack } from "walzerjs";

const feel = (p, t, v, o, d) => p.nudge(rand.seed(o).range(0, t))
  .speed(rand.seed(o + 1.1).range(1 - d, 1 + d))
  .accent(rand.seed(o + .53).range(1 - v, 1));
const hall = (p) => p.roomsize(2.4).roomlp(5600).roomdim(1300)
  .roompredelay(.02);
const r8 = saw.slow(8), r4 = saw.slow(4);
const comp = { threshold: -11, ratio: 2.2, attack: 0.015, release: 0.1 };
const master = { gain: 0.93, ceiling: -1, compressor: comp };

// Hardstyle kick: sampled tok + distorted pitched crunch + pitched sub tail.
const hk = (p, len) => stack(p.sound("kick").gain(.23).note("d2").hpf(160)
  .lpf(6000)
  .shape(.5).transient([.5, -.4]), p.sound("sawtooth").penv(36).pdecay(.044)
  .pcurve(1).adsr(.024, .12, .72, .03).gate(len).hpf(105).lpf(580, 8, 2.8)
  .lpdecay(.05).distort(5.2, .55, "asym").krush(.86).kcutoff(2800).gain(.75)
  .postgain(.16), p.sound("sine").penv(26).pdecay(.038).pcurve(1).gate(len)
  .hpf(32)
  .adsr(.003, .06, .9, .03).distort(2, .75, "soft").krush(.6).kcutoff(210)
  .postgain(.2));
const kick = stack(hk(note("<a1*4 f1*4 g1*4 <e1*4 [e1 e1 [e1 e1] g1]>>"), .48)
  .during("0-8"), hk(note(`<f1*4 g1*4 a1*4 [c2!3 g1] f1*4 g1*4 e1*4
  <[a1 a1 [a1 ~ a1] g1] [a1 a1 [a1 a1] [g1 e1]]>>`), .92).during("16-32"));
// Mid-intro reverse bass; layered claps, buildup snare roll, and choked hats.
const revbass = note("<a1 f1 g1 <e1 [e1!3 g1]>>").struct("[~ x]*4").hpf(85)
  .sound("sawtooth").ftype("ladder").drive(1.5).adsr(.05, .08, .45, .02)
  .gain(.36)
  .lpf(280, 3.2, 2.3).lpdecay(.11).triode(.65).duck(.62, .11).during("0-8");
const drums = stack(stack(feel(stack(sound("~ cp ~ cp:1").gain("~ .22 ~ .2"),
  sound("[~ snareElectronic]*2").gain(.18).late(.002).hpf(260)), .005, .1, .31,
  .01)
  .during("0-7 16-32"), sound("<sd:1*4 sd:1*8 sd:1*16 [sd:1*8 ~@2]>").hpf(280)
  .lpf(r4.range(750, 8800)).velocity(r4.range(.3, 1)).gain(.25).during("12-16"))
  .shape(.23).room(.24, 1.1).roomlp(5600),
  feel(stack(sound("[hh:1 ~ oh:2 hh:3]*4")
  .velocity("[.4 0 .9 .3]*4").gain(.62).during("0-8 16-24"),
  sound("[hh hh:3 oh:1 hh:2]*4").velocity("[.6 .4 1 .5]*4").gain(1.06)
  .during("24-32")), .006, .17, .67, .02).cut(1).hpf(3000).room(.1)
  .pan(rand.seed(2.11).range(.4, .6))).bus(2);
// Euphoric supersaw chords, dark Krampus intro hook, and anthemic lead.
const prog = note(`<[f3,a3,c4,e4] [g3,b3,d4,g4] [a3,c4,e4,a4] [g3,c4,e4,g4]
  [f3,a3,c4,f4] [g3,b3,d4,g4] [[e3,g3,b3,e4] [e3,g#3,b3,e4]] [a3,c4,e4,a4]>`);
const chords = hall(stack(prog.adsr(.14, .3, .8, .32).lpf(r8.range(650, 4800))
  .gain(r8.range(.16, .3)).during("8-15.5"), prog.adsr(.01, .2, .82, .16)
  .lpf(4800).gain(.25).during("16-32"))).sound("supersaw").detune(.25)
  .spread(.95)
  .hpf(260).chorus(.32).duck(.52, .11).room(.38);
const a = note(`<[e5@3 c5@2 a4 c5 e5] [d5@3 g5@2 d5 b4 d5] [e5@3 a5@2 g5 e5 c5]
  [g5@2 c6@3 b5@2 g5] <[a5@3 f5@2 c5 f5 a5]!3 [c6@3 a5@2 f5 a5 c6]>
  <[g5@3 d5@2 b4 d5 g5]!3 [b5@3 g5@2 d5 g5 b5]> <[e5@3 b4@2 e5 g#5@2]!3
  [b5@2 e6@3 d6 b5 g#5]> <[a5@4 ~@2 g5 f5]!3 [a5@4 e5@2 ~@2]>>`).vib(5.5, .08);
const lead = hall(stack(note(`<[a4@3 c5 e5@2 d5 c5] [f5@3 e5 c5@2 a4 c5]
  [g5@3 d5 b4@2 d5 g5] <[e5@3 b4 g#5@2 e5 b4] [g#5@2 e5@2 b4@2 ~@2]>>`)
  .ftype("ladder").drive(1.3).lpq(3.2).lpf(r8.range(2000, 4400)).gain(.4)
  .during("0-8"), a.lpf(r8.range(780, 7600)).gain(r8.range(.45, .78))
  .during("8-16"), a.lpf(9600).gain(.9).during("16-24"), a.lpf(11000)
  .gain(1.02).during("24-32"))).sound("supersaw").unison(7).detune(.36)
  .spread(.92)
  .adsr(.004, .14, .75, .14).gate(.9).hpf(320).lpenv(1.3).lpdecay(.08)
  .triode(.3)
  .chorus(.22).duck(.2, .09).delay(.22, .3, .34).room(.34);
// Alpine Krampus chimes, section crashes, and buildup noise/swoosh risers.
const fx = hall(stack(note(`<a4 ~ g4 e4 a4 ~ g4 e4 f4 ~ a4 ~ c5 ~ e5
  [~@2 e5 ~]>`).sound("tubularBells").hpf(280).lpf(7200).delay(.24, .3, .35)
  .gain(.28).during("0-16"), sound("<cr:1 ~!7>").gain(.24).hpf(400),
  sound("<~!2 [~ swoosh] ~>").gain(.26).hpf(300).lpf(8500)
  .during("12-16"), sound("white*8")
  .attack(.04).release(.08).gate(1.5).lpq(4).hpf(r4.range(250, 2800))
  .lpf(r4.range(450,
  9900)).gain(r4.range(.03, .22)).during("12-15.5")).room(.38));

export default song({ title: "Krampus (Neon)", bpm: 150, bars: 32, seed: 13,
  master }, {
  chords,
  fx,
  0.25: { kick, revbass },
  0.4: { drums },
  0.55: { lead },
});
