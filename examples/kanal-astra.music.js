// Kanal (Astra). Descent, footsteps, pursuit, then the tunnel empties.
import { note, rand, song, sound, stack, tri } from "walzerjs";

const feel = (p, offset) => p.nudge(rand.seed(offset).range(0, .003))
  .accent(rand.seed(offset + .37).range(.86, 1));
const vault = (p) => p.roomsize(2.4).roomlp(3900).roomdim(1500)
  .roompredelay(.035);
const comp = { threshold: -13, ratio: 2, attack: .023, release: .16 };
const master = { gain: 1.23, ceiling: -1.1, compressor: comp };

// Accents divide each eight sixteenths into three, three and two.
const current = vault(note(`<[f#3 c#4 a3 e4 c#4 g#3 a3 c#4]*2
  [f#3 d4 a3 e4 c#4 g#3 a3 d4]*2 [f#3 d4 b3 a4 f#4 c#4 d4 a3]*2
  [[g3 d4 b3 f#4 d4 a3 b3 d4] [g#3 c#4 b3 f4 c#4 g#3 d4 b3]]>`))
  .sound("pulse").pw(.32).pwsweep(.14).pwrate(.23).gate(.7).adsr(.004, .1, .27,
  .06)
  .ftype("ladder").lpf(tri.slow(16).range(900, 4200)).lpq(2).lpenv(1.45)
  .lpdecay(.075).hpf(145).velocity("[1 .61 .73 .95 .65 .59 .86 .63]*2")
  .pan(.41).gain(1.05).room(.16);

const sub = note("<f#1 d2 b1 [g1 c#2]>").struct("x@3 x x@2 ~ x")
  .sound("triangle").adsr(.012, .17, .68, .08).gate(.86).triode(.22)
  .lpf(500).velocity("1 .76 .93 .72").gain(.96).duck(.42, .16);
const air = vault(note(`<[a3,c#4,g#4] [a3,d4,f#4] [a3,d4,e4]
  [[b3,d4,f#4] [b3,d4,f4]]>`)).sound("supersaw").unison(4).detune(.17)
  .spread(.88).adsr(.36, .5, .67, .55).hpf(270).lpf(1380)
  .chorus(.36).room(.43).gain(.26).duck(.24, .24);

// A high answer falls between the accents of the lower pulse.
const drops = vault(note(`<[~ c#5@2 a4 ~ g#4@2 e5] [~ d5@2 a4 ~ e5@2 c#5]
  [~ d5@2 b4 ~ a4@2 f#5] [~ b4@2 g4 ~ g#4@2 d5]>`)).sound("sine")
  .fm(1.15).fmh(2).adsr(.002, .17, .03, .16).hpf(570).pan(.68).gain(.63)
  .delay(.25).delaysync(3 / 16).delayfeedback(.24).room(.28).during("2-7 8-15");
const signal = vault(note(`<[~@3 g#5 a5@4] [e5@5 ~@3]
  [~@4 c#5 d5@3] [b4@3 ~ f5@3 ~]>`)).sound("sawtooth").unison(2).detune(.09)
  .spread(.48).adsr(.08, .3, .54, .26).vib(4.1, .13).hpf(490).lpf(2100)
  .chorus(.23).pan(.53).gain(.65).room(.38).during("4-8 12-16");

// One distant snare on beat three. The second sample lands a little late.
const kick = feel(sound("<[kick ~ ~ [~ kick]] [kick [~ kick] ~ ~]>"), .19)
  .lpf(3700).transient(.18).gain(.34).during("8-15");
const snare = feel(stack(sound("~ ~ snareElectronic ~").gain(.3),
  sound("~ ~ <cp cp:1> ~").late(.004).hpf(850).gain(.22)), .71)
  .bus(2).speed(.92).room(.53).roomsize(1.3).roomlp(4400).during("8-15");
const ticks = feel(sound("~ hh:2 [~ hh:1] <hh:3 [hh:3 hh:4]>"), 1.13)
  .speed(rand.seed(.46).range(.9, 1.05)).hpf(2800).pan(.59)
  .velocity(".8 .55 .7 [.83 .42]").gain(.86).room(.17).during("6-15");

export default song({ title: "Kanal (Astra)", bpm: 104, bars: 16, seed: 31,
  master }, {
  sub,
  air,
  0.2: { current },
  0.35: { drops, ticks },
  0.55: { signal, kick, snare },
});
