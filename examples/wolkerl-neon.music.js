// Wolkerl (Neon): D major future bass (0-8 cloud hook, 8-15 lift, 15 break).
import { note, rand, s, setcpm, sine, song, stack, velocity } from "walzerjs";

setcpm(140 / 4);
const groove = "0-15";
const feel = (p, t, v, o) => p.nudge(rand.early(o).range(0, t))
  .mul(velocity(rand.early(o + 0.53).range(1 - v, 1)));
const hall = (p, d = 0) => p.size(2.8).rlp(5800).rdim(1500).roompredelay(.024)
  .delay(d).delays(3 / 16).dfb(.38);
const comp = { threshold: -13, ratio: 2.3, attack: .015, release: .12 };
const master = { gain: 1.0, ceiling: -1, compressor: comp };
const prog = note(`<[b3,d4,f#4,a4] [c#4,e4,f#4,b4]
  <[a3,c#4,e4,f#4] [a3,d4,f#4,c#5]> <[a3,c#4,d4,f#4] [c#4,e4,f#4,a4]>>`);

// Half-time drums: 808+punch kick, big pre-flam snare, hats and risers.
const kick = feel(stack(s("kick").vel("1 .8 .9 .86").lpf(5200).shape(.16)
  .transient(.24).gain(.28), s("kick808").lpf(115).gain(.24))
  .struct("<[x ~ ~ [~ x]] [x [~ x] ~ [x ~]]>"), .004, .06, .11).during(groove);
const snare = feel(stack(stack(s("~ ~ snare ~").gain(.31), s("~ ~ <cp cp:1> ~")
  .early(.005).hpf(360).gain(.24), s("~ ~ snareElectronic ~").hpf(240)
  .gain(.27)).during(groove), s("<~!3 [~ sd:2] ~!3 [sd:2 sd:1 sd:4]>")
  .compress(.75, 1).hpf(220).vel(".65 .82 .96").gain(.2)), .007, .12, .37)
  .speed(rand.early(1.2).range(.985, 1.015)).shape(.18).transient(".22:.12")
  .orbit(2).room(.52).size(1.85).rlp(5800).rdim(1400).roompredelay(.022);
const hats = stack(feel(stack(s("[hh hh:3 [hh:2 hh:1?] oh:2]*2").gain(1.45)
  .during("0-8"), s("[hh [hh:3 hh:1] oh:2 [hh:2 <hh:4 hh:1*2>]]*2").gain(1.9)
  .during("8-15")).cut(1).swingBy(.1, 8).vel("[.88 .42 .74 .48]*2").hpf(2400),
  .009, .2, .71).speed(rand.early(1.6).range(.97, 1.03)).pan(rand.early(2.1)
  .range(.54, .66)), s("<crash ~!7>").hpf(500).gain(.46).pan(.42),
  s("<~!7 [~ swoosh]>").end(.56).rel(.18).hpf(320).gain(.44)).o(2).room(.16);

// Bass and future-bass supersaws: warm swells 0-8, bright pumping stabs 8-15.
const bass = feel(note(`<[g1@3 g2 g1@3 g1] [a1@3 a2 a1@3 <g1 a1>]
  <[f#1@3 f#2 f#1@3 a1] [b1@3 b2 b1@3 c#2]> <[b1@3 b2 b1@2 a1 f#1]
  [d2@3 d3 d2@2 c#2 a1]>>`).s("sawtooth").ftype("ladder").drive(.85).clip(.92)
  .adsr(".006:.18:.72:.08").hpf(34).lpf(380).lpq(2).lpe(1.9).lpd(.16)
  .vel("1 .8 .92 .84").gain(.98), .004, .06, 1.09).duck(.62, .2).during(groove);
const chords = hall(stack(prog.struct("<[x@5 x@3] [x@4 x@4]>").lpe(1.5).lpa(.1)
  .lpf(sine.slow(8).range(1200, 2700)).lpd(.48).lps(.38).gain(.27)
  .during("0-8 15-16"), prog.struct("<[x@3 x@3 x@2] [x@3 x@2 x@3]>").lpf(4200)
  .lpe(2).lpa(.03).lpd(.32).lps(.48).lpsync(4).lpdepth(.45).gain(.4)
  .during("8-15"))).s("supersaw").unison(7).det(.24).spread(.95).hpf(240)
  .adsr(".03:.28:.75:.26").chorus(.3).duck(.66, .22).room(.34);

// Vocal-chop hook: all four vowels, gated with octave and fifth leaps.
const vox = hall(feel(note(`<[[d4 <a4 d5>] <b4 [f#5 f#5]> [<f#5 a5> ~] d5 ~
  [a4 <d5 f#5>] b4 a4] [[e4 b4] <c#5 [e5 e5]> [<e5 f#5> ~] b4 ~ [a4 e5] c#5 ~]
  [[f#4 <c#5 f#5>] e5 [f#5 ~] c#5 ~ [a4 e5] c#5 a4] [[d4 d5] <c#5 [d5 d5]>
  [<a4 f#5> ~] f#4 ~ [f#4 c#5] d5 ~] [[d4 a4] <b4 [a5 ~]> [f#5 ~] d5 ~ [a4 f#5]
  e5 d5] [[e4 e5] <c#5 [c#5 c#5]> [<b4 e5> ~] a4 ~ [a4 e5] f#5 <e5 a5>]
  [[b4 f#5] d5 [c#5 ~] a4 ~ [d4 d5] c#5 b4] [[a4 a5] <f#5 ~> [e5 ~] d5 ~
  [a4 d5] <f#5 [f#5 a5]> ~]>`).s(`<[[voxAh voxEh] voxOo voxEh voxOh ~ [voxAh
  voxOo] voxEh voxOh] [[voxOh voxOo] voxEh voxOo voxAh ~ [voxOh voxEh] voxOo
  voxEh]>`).cut(2).begin(.04).clip(.76).adsr(".005:.09:.76:.04").hpf(360)
  .lpf(9200).triode(.2).chorus(.22).vel("1 .84 .95 .76").gain(.57).pan(rand
  .early(1.4).range(.45, .55)), .005, .1, 1.39), .26).room(.34);

// Sparkly harp arpeggio and crystalline FM bells (bars 8-16).
const sparkle = hall(stack(feel(note(`<{b4 d5 f#5 a5 d6}%8 {c#5 e5 a5 b5 e6}%8
  {a4 c#5 e5 f#5 c#6}%8 {a4 d5 f#5 a5 c#6}%8>`).s("harp").clip(.85).rel(.18)
  .vel(".9 .52 .76 .58").hpf(480).lpf(9500).gain(.38).pan(.38), .007, .14, 1.73)
  .room(.3), note(`<[a5 [f#6 ~] ~ d6] [b5 [e6 ~] ~ c#6] [c#6 [f#6 ~] ~ e6]
  [d6 [c#6 ~] ~ a5]>`).compress(.25, .75).s("sine").fm("2.2:3").fmdec(.24)
  .adsr(".002:.55:0:.5").gain(.52).pan(.64).room(.4).during("8-16")), .28);

export default song({ title: "Wolkerl (Neon)", bars: 16, seed: 11, master }, {
  bass,
  chords,
  0.2: { sparkle },
  0.35: { kick, snare, hats },
  0.5: { vox },
});
