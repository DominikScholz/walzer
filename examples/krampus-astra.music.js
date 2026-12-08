// Krampus (Astra). Bootsteps, a bell call in the snow, then the drop.
import { note, rand, song, sound, stack } from "walzerjs";

const stomp = "0-4 8-15.75";
const roots = note("<g1 eb2 bb1 d2>");
const feel = (p, t) => p.nudge(rand.seed(t).range(0, .003))
  .accent(rand.seed(t + .6).range(.86, 1));
const hall = (p) => p.bus(2).roomsize(2.4).roomlp(4900).roompredelay(.024);
const comp = { threshold: -13, ratio: 2.4, attack: .017, release: .11 };
const master = { gain: 1, ceiling: -1.2, compressor: comp };

// The sampled knock ends early. The bent sine lands on the chord root.
const kick = stack(
  sound("kick*4").end(.21).speed(1.13).hpf(110).shape(.31).gain(.46),
  roots.struct("x*4").sound("sine").penv(32).pattack(0).pdecay(.045)
    .gate(.89).adsr(.002, .18, .64, .028).lpf(980).shape(.54)
    .distort(2.7, .33).velocity("1 .91 .98 .93").gain(.34),
).during(stomp);
const recoil = roots.struct("[~ x]*4").transpose(12).sound("sawtooth")
  .ftype("ladder").drive(1.3).lpf(330).lpenv(1.8).lpattack(.09)
  .hpf(155).adsr(.065, .06, .55, .012).gate(.85).gain(.74).during(stomp);
const clap = hall(feel(stack(
  sound("~ cp ~ <cp cp:1>").shape(.2).hpf(330).gain(.38),
  sound("~ sd:1 ~ sd:1").late(.002).hpf(200).lpf(3400).gain(.21),
), .37)).room(.19).during(stomp);
const chains = hall(feel(sound("[~ oh:2 ~ [hh:1 hh:3]]*2").cut(1)
  .hpf(3500).velocity("[~ .91 ~ [.8 .48]]*2").gain(.95), .71))
  .pan(rand.range(.46, .69)).room(.12).during("1-4 8-15.75");

const call = note(`<[d5@3 g4 bb4@2 d5@2] [eb5@3 d5 bb4@2 g4@2]
  [f5@2 d5 bb4 ~ d5 f5@2] [a5@3 g5 f#5@2 d5@2]
  [d5@3 g4 bb4@2 d5@2] [g5@3 f5 eb5@2 bb4@2]
  [f5@2 d5 bb4 ~ d5 f5@2] [a5@3 g5 f#5@2 ~@2]>`);
const bells = hall(call.sound("sine").fm(2.9).fmh(2.73).adsr(.002, .47, 0, .16)
  .hpf(420).pan(.42).delay(.24).delaysync(3 / 16).delayfeedback(.29).room(.39)
  .gain(.62)).during("0-1 2-3 4-7.75");
const choir = hall(note(`<[bb3,d4,g4] [bb3,eb4,g4] [bb3,d4,f4]
  [a3,d4,f#4]>`).sound("supersaw").unison(3).detune(.17).spread(.95)
  .adsr(.12, .3, .65, .22).hpf(220).lpf(1500).gain(.38).duck(.53, .18))
  .room(.27).during("4-7.75 8-15.75");
const anthem = hall(call.sound("supersaw").unison(5).detune(.18).spread(.84)
  .adsr(.009, .14, .76, .075).gate(.93).hpf(310).lpf(3700).lpenv(.8)
  .lpdecay(.14).chorus(.19).duck(.32, .13).delay(.12).delaysync(3 / 16)
  .delayfeedback(.25).room(.19).gain(.9)).during("8-16");

// The snare doubles its pace and leaves the last eighth empty.
const rise = stack(
  sound("<sd:1*4 sd:1*8>").hpf(390).velocity(".48 .6 .74 .94").gain(.38)
    .during("6-7.5"),
  sound("sd:1*16").hpf(680).velocity(".6 .7 .8 1").gain(.42)
  .during("7.5-7.875"),
  sound("white").adsr(1.32, .1, .2, .07).hpf(1900).lpf(1600).lpenv(2.5)
    .lpattack(1.36).pan(.57).gain(.38).during("7-8"),
);

export default song({ title: "Krampus (Astra)", bpm: 150, bars: 16, seed: 39,
  master }, {
  kick,
  bells,
  choir,
  0.2: { recoil, clap },
  0.38: { chains },
  0.55: { anthem, rise },
});
