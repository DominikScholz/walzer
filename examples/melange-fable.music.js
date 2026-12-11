// Melange (Fable): E major progressive house (0-8 hook, 7 roll, 8-16 the drop).
// Intensity: stabs and hook, then kick and bass, the drums, lead and arp.
import { note, rand, saw, song, sound, stack } from "walzerjs";

const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t))
  .accent(rand.seed(o + 0.53).range(1 - v, 1));
const hall = (p) => p.roomsize(2.4).roomlp(5200).roomdim(1200)
  .roompredelay(0.02);
const comp = { threshold: -14, ratio: 2.2, attack: 0.015, release: 0.12 };
const master = { gain: 1.04, ceiling: -1, compressor: comp };

// Drums: layered kick (out for the roll), clap+snare, offbeat open hats.
const kick = feel(stack(sound("<[kick!4]!3 [kick!3 [kick ~ ~ kick]]>").lpf(4800)
  .velocity("1 .92 .96 [.92 .76]").shape(.14).transient(.2).gain(.25),
  sound("kick808*4").lpf(110).gain(.19)), .004, .07, .11).during("0-7.5 8-16");
const clap = feel(stack(sound("~ cp ~ <cp [cp ~ ~ cp:1] cp [cp cp:1]>")
  .gain(.33),
  sound("~ sd:1 ~ <sd:1 [sd:2?0.5 sd:1]>").late(.0025).hpf(260).gain(.16)),
  .008,
  .16, .37).shape(.14).bus(2).room(.22).roomsize(.9).roomlp(4200);
const hats = feel(
  sound("<[hh hh:3?0.3 oh:2 hh:1]*4 [hh:2 hh:1 oh:3 hh:4?0.4]*4>")
  .cut(1).velocity("[.6 .32 1 .42]*4").hpf(1800).gain(1.02), .009, .2, .67)
  .pan(rand.seed(2.03).range(.54, .64)).bus(2).room(.08);
const rim = feel(sound("<rim rimclick rim:1>(<3 5>,8,<0 2>)")
  .velocity(".9 .55 .8")
  .hpf(550).lpf(7500).gain(.5), .008, .18, .91).pan(.36).bus(2).room(.14);
// Lift: snare roll and noise riser into the drop, crash on the downbeat.
const lift = stack(stack(sound("sd:1*2 sd:1*2 sd:1*4 sd:1*8").gain(.4)
  .hpf(saw.range(180, 700)).velocity(saw.range(.35, 1)), sound("white*16")
  .lpq(4)
  .hpf(saw.range(400, 3500)).lpf(saw.range(1500, 12000)).gain(.3)
  .velocity(saw.range(.1, 1))).during("7-8 15-16"),
  sound("<crash ~!7>").hpf(400).gain(.3)).bus(2).room(.25);
// Rolling bass: three sixteenths after every kick, octave on the last.
const bass = feel(note(`<[~ a1 a1 a2]*4 [~ e2 e2 e3]*4 [~ b1 b1 b2]*4
  [[~ c#2 c#2 c#3]!3 [~ c#2 e2 g#2]]>`).sound("sawtooth").ftype("ladder")
  .drive(.75).gate(.85).adsr(.005, .12, .6, .04).lpf(440).lpq(2).lpenv(2.2)
  .lpdecay(.1).velocity("[~ .8 .7 1]*4").gain(1.25), .004, .08, 1.17)
  .duck(.45, .13);
// Stabs: A E B C#m on 3+3+2, pumping under the kick; b4 stays on top.
const chords = note(`<[a3,c#4,e4,b4] [g#3,b3,e4,b4] [f#3,b3,d#4,b4]
  [g#3,c#4,e4,g#4]>`);
const stabs = hall(feel(chords.sound("supersaw").unison(7).detune(.22)
  .spread(.9)
  .struct("[x@3 x@3 x@2] <[x@3 x@3 x@2] [x@3 x x@2 x@2]>").gate(.85).hpf(230)
  .adsr(.004, .2, .45, .14).lpf(saw.slow(8).range(2400, 6500)).gain(.5)
  .velocity("1 .8 .9 .85 .75"), .004, .08, 1.43)).duck(.5, .18).room(.26);
// Hook: two tresillos a bar on piano and saw pluck; lead and arp at 8.
const tune = note(`<[b5@3 g#5@3 [g#5 f#5]@2 e5@3 e5@3 f#5 g#5]
  [b5@3 g#5@3 [g#5 f#5]@2 e5@3 b4@3 e5@2]
  [f#5@3 f#5@3 [f#5 g#5]@2 f#5@3 d#5@3 f#5 b5]
  [g#5@3 e5@3 [e5 f#5]@2 g#5@4 <[e5 f#5 g#5 b5] [c#6 b5 g#5 f#5]>@4]>`);
const hook = hall(feel(stack(
  tune.sound("grand").gate(.9).release(.15).hpf(300).lpf(8000).gain(.54)
  .pan(.38),
  tune.sound("sawtooth").adsr(.003, .14, .15, .1).lpf(1800).lpenv(3)
  .lpdecay(.12)
    .hpf(320).gain(.38).pan(.56)), .005, .1, 1.71))
  .delay(.24).delaysync(3 / 16).delayfeedback(.36).room(.24);
const lead = hall(tune.sound("supersaw").unison(5).detune(.16).spread(.8)
  .adsr(.006, .2, .6, .16).hpf(380).lpf(5200).lpenv(1.5).lpdecay(.15)
  .gain(.56)).duck(.3, .15).delay(.2).delaysync(3 / 16).room(.3).during("8-16");
const arp = hall(chords.arp("<[0 2 3 2 1 3 2 0] [3 2 1 0 2 3 1 2]>*2").add(12)
  .sound("pulse").pw(.3).adsr(.002, .1, .1, .08).hpf(500).lpf(4200).lpenv(2)
  .velocity("[1 .5 .7 .5]*4").gain(.48).pan(saw.range(.25, .75))).delay(.3)
  .delaysync(3 / 16).delayfeedback(.4).room(.25).bus(3).during("8-16");

export default song({ title: "Melange (Fable)", bpm: 126, bars: 16, seed: 7,
  master }, {
  stabs,
  hook,
  0.25: { kick, bass },
  0.4: { clap, hats, rim, lift },
  0.55: { lead, arp },
});
