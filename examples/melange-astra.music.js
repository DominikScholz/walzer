// Melange (Astra). Piano reel, snare lift, then a whistle over the drop.
import { note, rand, s, setcpm, song, stack, velocity } from "walzerjs";

setcpm(126 / 4);
const feel = (p, t, v, o) => p.nudge(rand.early(o).range(0, t))
  .mul(velocity(rand.early(o + .37).range(1 - v, 1)));
const hall = (p) => p.orbit(2).size(1.7).roomlp(5900).roompredelay(.018);
const compressor = { threshold: -14, ratio: 2, attack: .018, release: .13 };
const master = { gain: .82, ceiling: -1.1, compressor };

const kick = stack(s("kick!4").gain(.36).shape(.12).transient(.17),
  s("bd:1 bd:1 <bd:2 bd:1> bd:1").hpf(100).lpf(2900).gain(.11))
  .velocity("1 .93 .98 .93").mask("<1!7 [1 1 1 0]>");
const clap = feel(stack(s("~ cp ~ <cp:1 cp>").hpf(290).gain(.35),
  s("~ snareSoft ~ <snareSoft [snareSoft ~ ~ snap?0.35]>")
    .late(.003).hpf(190).gain(.17)), .003, .09, .43).room(.13);
const hats = feel(s("[~ oh:2] [hh:3 hh:1] [~ <oh:1 oh:2>] [hh:2 [hh hh:4?]]")
  .cut(1).velocity("[.46 1 .5 .72]*2").hpf(1900).gain(.95), .005, .17, .71)
  .pan(.59).swingBy(.09, 8);
const shaker = feel(s("shaker(<5 7>,16,2)").velocity(".8 .43 1 .57").gain(.38),
  .007, .2, .91).hpf(2800).pan(.32);

const bass = note(`<[~ d2 ~ [d2 a2] ~ d2 ~ [a1 d2]]
  [~ cs2 ~ cs2 ~ [cs2 e2] ~ b1] [~ fs1 ~ [fs1 cs2] ~ fs2 ~ fs1]
  [~ e2 ~ [b1 e2] ~ b1 ~ [e2 cs2]]>`).s("sawtooth").ftype("ladder")
  .hpf(32).lpf(510).lpenv(1.8).lpdecay(.1).adsr(".004:.12:.53:.04")
  .clip(.87).drive(.7).gain(1.1).duck(.5, .15);
const chords = hall(note(`<[fs3,a3,d4,e4] [e3,a3,cs4,e4]
  [fs3,a3,cs4,e4] [gs3,b3,e4,fs4]>`)
  .struct("<[x@3 x@3 x@2] [x@3 x@2 ~ x@2]>").s("supersaw")
  .unison(5).spread(.88).detune(.17).adsr(".012:.16:.57:.13")
  .clip(.78).hpf(195).lpf("<2100!4 2600!3 1500 3600!8>")
  .gain(.62).duck(.62, .2)).room(.16);

// The short pickup in the first phrase comes back with a higher answer.
const tune = note(`<[a4 [d5 e5] fs5@2 e5 d5 a4@2]
  [e5@3 cs5 b4 [cs5 b4] a4@2] [a4 [cs5 e5] fs5@2 a5 e5 cs5@2]
  [b4@3 ~ b4 cs5 [e5 fs5] e5] [a4 [d5 e5] fs5@2 e5 d5 a4@2]
  [e5@3 cs5 e5 fs5 a5@2] [a5@2 fs5 e5 cs5@2 [b4 cs5] a4]
  [b4@3 gs4 a4 b4 e5@2]>`);
const piano = hall(feel(tune.s("grand").velocity("1 .84 .94 .88")
  .hpf(220).lpf(8400).release(.13).gain(.96), .003, .07, 1.13))
  .room(.18).delay(.15).delaysync(3 / 16).delayfb(.24);
const whistle = hall(note(`<[~@4 a5@3 fs5] [~@4 gs5@2 e5@2]
  [~@4 cs6@2 a5@2] [gs5@3 fs5 e5@2 ~@2]>`).s("pulse").pw(.28)
  .adsr(".035:.18:.58:.15").lpf(3400).vib("5:.09").pan(.58)
  .gain(.59).duck(.24, .12)).room(.24).during("8-16");

// Let the roll gather under the piano, then catch the downbeat with a splash.
const lift = stack(s("~@2 [sd:1 sd:2] [sd:1*4]").during("7-8 15-16")
  .velocity("~@2 [.4 .55] [.67 .75 .88 1]").hpf(340).gain(.26),
  s("~ white").adsr(".86:.01:1:.08").hpf(2200).gain(.51).during("7-8 15-16"),
  s("crash").hpf(750).gain(.23).during("8-9")).room(.16);

export default song({ title: "Melange (Astra)", bars: 16, seed: 39, master }, {
  bass,
  piano,
  0.2: { kick, clap },
  0.38: { hats, shaker, chords },
  0.55: { whistle, lift },
});
