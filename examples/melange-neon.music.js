// Melange (Neon): D major house (0-8 hook, 8-16 break & build, 16-24 drop).
import { note, rand, saw, song, sound, stack } from "walzerjs";

const g = "0-8 16-24", b = "12-16", d = "16-24";
const roots = "<g1 a1 <b1 d2> <f#1 a1>>", up = saw.slow(4), sw = saw.slow(8);
const r = note(roots);
const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t))
  .postgain(rand.seed(o + .53).range(1 - v, 1));
const hall = (p) => p.roomsize(2.5).roomlp(5800).roomdim(1300)
  .roompredelay(.02);
const master = { gain: .94, ceiling: -1, compressor:
  { threshold: -13, ratio: 2.3, attack: .015, release: .12 } };
const ch = note(`<[b3,d4,g4,a4] [a3,c#4,e4,a4] <[b3,d4,f#4,a4] [a3,d4,f#4,a4]>
  <[a3,d4,e4,f#4] [[a3,d4,e4,a4] [a3,c#4,e4,a4]]>>`);

// Drums & fx: 4-on-the-floor, claps + build roll, hats/perc, risers & fills.
const kick = feel(stack(sound("<[kick!4]!3 [kick!3 [kick ~ ~ kick]]>").lpf(4800)
  .velocity("1 .93 .97 [.92 .76]").shape(.16).transient(.22).gain(.24),
  sound("<[kick808!4]!3 [kick808!3 [kick808 ~ ~ ~]]>").lpf(110).gain(.14)),
  .004, .06, .11).during("0-8 12-14 16-24");
const clap = feel(stack(stack(sound("~ cp ~ <cp [cp ~ ~ cp:1] cp [cp cp:1]>")
  .velocity("~ 1 ~ .88").gain(.38), sound("~ sd:1 ~ <sd:1 [sd:2?0.5 sd:1]>")
  .late(.0025)
  .gain(.2)).during(g), sound("<sd:1*4 sd:1*8 sd:1*16 [[sd:1!4]!3 ~]>")
  .lpf(up.range(1600, 9800)).speed(up.range(.88, 1.4)).gain(up.range(.18, .46))
  .during(b)).hpf(260), .007, .14, .37).shape(.14).bus(2).room(.22, .9);
const hats = feel(stack(
  sound("<[hh hh:3 oh:2 hh:1?0.4] [hh:2 hh:1 oh:1 hh:4?]>*4")
  .cut(1).velocity("[.74 .34 1 .44]*4").hpf(2200).gain("<1.15!16 1.4!8>")
  .pan(.58)
  .during(g), sound("<rim snap rim:1>(<3 5>,8,<0 2>)").hpf(650).gain(.24)
  .pan(.36)
  .during("0-12 16-24")).swing(.1, 8), .01, .18, .67).bus(2).room(.1);
const fx = hall(stack(sound("<cr:1 ~!6 swoosh>").hpf(600).gain("<.95 ~!6 .44>")
  .pan(.62), sound("<~!3 [~@3 [ht mt lt lt]]>")
  .pan("<~!3 [~@3 [.3 .45 .62 .74]]>")
  .hpf(80).gain(.24).during("0-8 12-24"), sound("white").slow(4).attack(6.8)
  .release(.25)
  .hpf(500).lpf(350, 5).lpenv(5.4).lpattack(7.1).gain(.62).during(b)))
  .room(.32);

// Bass & chords: offbeat bass, piano + kalimba arp, wide pumping supersaws.
const bass = feel(stack(note(`~ 0 ~ [12 0] ~ 0 [~ 12] <[4 0] <[4 0] [2 4]>
  <[-2 -4] [-1 -3]> <[-2 0] [2 0]>>`).add(roots).gate(.82).lpf(500, 2.2)
  .adsr(.004, .12, .55, .05).lpenv(2.4).lpdecay(.11).velocity(".9 .85 1 .8")
  .gain(1.24)
  .during(g), r.attack(.04).release(.15).lpf(290).gain(.5).during("8-15"))
  .sound("sawtooth")
  .ftype("ladder").drive(.8).hpf(36), .005, .07, 1.17).duck(.52, .12);
const keys = hall(feel(stack(ch.struct("~ x ~ x <[~ x ~ x?] [~ [~ x] ~ x]>@4")
  .swing(.1, 8).sound("grand").gate(.65).release(.12).velocity(".8 1 .85 .9")
  .triode(.14)
  .gain(.34).pan(.42), ch.arp("[0 2 1 3 2]%16").add(12).velocity("1 .5 .7 .5")
  .sound("kalimba_tanzania").gain(.74).pan(.64).delay(.2, .352, .32)
  .during("8-24"))
  .hpf(340), .006, .1, 1.43)).duck(.28, .13).room(.24);
const saws = hall(stack(ch.struct("<[x@3 x@3 x@2] [x@3 x@1 x@2 x@2]>")
  .lpf("<3600!8 6200!16>").gain("<.42!8 .52!16>").during(g), ch.ply(4)
  .lpf(sw.range(1500, 6800)).gain(sw.range(.34, .54)).during("8-16"))
  .sound("supersaw").unison(5).detune(.22).spread(.95).hpf(270).chorus(.28)
  .adsr(.008, .24, .74, .16).lpenv(1.4).lpdecay(.16)).duck(.65, .16).room(.3);

// Lead hook: folky sawtooth + harp pluck, stacked with octave pulse in drop.
const hook = note(`<[b5@2 a5 [f#5 d5] ~ d5 e5 f#5]
  [a5@2 e5 [f#5 e5] ~ <[c#5 d5 e5] [e5 f#5 a5]>@3]
  <[f#5 [~ d5] [e5 f#5] a5@2 f#5 d5 e5] [d6@2 b5 [a5 f#5] ~ a5 f#5 d5]>
  <[f#5@2 e5 d5 ~ d5 f#5 a5] [e5@2 d5 e5 c#5@2 [e5 f#5] a5]>>`);
const lead = hall(feel(stack(stack(hook.sound("sawtooth").unison(3).detune(.12)
  .spread(.52).vib(5.5, .11).lpf(5400).triode(.2).gain(.66), hook.add(-12)
  .sound("pulse").pw(.28).lpf(4200).gain(.44).during(d)).adsr(.006, .18, .66,
  .14)
  .lpenv(1.5).lpdecay(.12), hook.sound("harp").gate(.85).release(.12).gain(.46))
  .hpf(340),
  .006, .09, 1.71)).pan(.54).delay(.24, .352, .34).duck(.2, .12).room(.28);
export default song({ title: "Melange (Neon)", bpm: 128, bars: 24, seed: 7,
  master }, {
  bass,
  keys,
  0.2: { kick, hats },
  0.35: { clap, fx, saws },
  0.5: { lead },
});
