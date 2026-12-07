// Wolkerl (Astra) | bars 1-8 take flight, 9-10 hang still, 11-16 rise again.
import { note, rand, s, setcpm, sine, song, stack, velocity } from "walzerjs";

setcpm(146 / 4);
const flight = "0-8 10-16";
const feel = (p, o) => p.nudge(rand.early(o).range(0, .006))
  .mul(velocity(rand.early(o + .37).range(.87, 1)));
const sky = (p) => p.size(2.4).roomlp(5700).roomdim(1700).roompredelay(.026);
const compressor = { threshold: -14, ratio: 2, attack: .018, release: .15 };
const master = { gain: .85, ceiling: -1.1, compressor };

// The long vowel hangs over the snare. Short answers skip up a fifth.
const voice = sky(note(`<[d4 a4 [~ d5] e5@2 d5 a4 [b4 a4]]
  [fs4@2 [~ a4] fs5@2 e5 d5 ~] [b4 fs5 [~ b4] a4 d5@2 [fs4 a4] ~]
  [e5@3 [d5 cs5] a4@2 ~ [~ e4]] [d4 a4 [~ d5] e5@2 fs5 e5 [d5 a4]]
  [cs5@2 [~ e5] a5@2 fs5 e5 ~] [d5 fs5 [~ d5] b4 a4@2 [fs4 a4] ~]
  <[d5@4 ~@2 a4 [~ fs4]] [fs5@2 e5 d5 ~@2 a4 [~ fs4]]>>`)
  .s("voxOh voxEh voxAh voxOo")
  .clip(".84 .62 .94 .64").adsr(".008:.08:.88:.047").hpf(245).lpf(8300)
  .velocity("1 .95 1 .87").gain(.87)).room(.22)
  .delay(.2).delaysync(3 / 16).delayfb(.24);

const kick = feel(s("<[kick ~ ~ kick ~ ~ kick ~] [kick ~ ~ ~ ~ kick ~ ~]>")
  .gain(.39).transient(.16).lpf(5700), .13).during(flight);
const snare = feel(stack(s("~ ~ snareElectronic ~").gain(.48),
  s("~ ~ <cp:1 cp> ~").late(.004).hpf(500).gain(.34),
  s("<~!3 [~@7 [sd:2 sd:3]]>").hpf(220).velocity(".45 .72").gain(.27)),
  .53).orbit(2).room(.34).size(1.05).roomlp(5500).during(flight);
const hats = feel(s("hh:1 [~ hh:2] hh:3 [hh:1 <hh:4 oh:2 ~ hh:3*2>]")
  .fast(2).swingBy(.12, 8).cut(1).velocity("[.95 .54 .72 .43]*2")
  .pan(rand.range(.55, .68)).hpf(3100).gain(1.12), .87).during(flight);

// The bass moves under common tones in the upper voices.
const bass = note(`<[g1@5 ~ d2@2] [fs2@3 ~ fs2@3 a1] [b1@5 ~ fs2 b1]
  [a1@6 e2 ~] [g1@5 ~ d2@2] [a1@3 ~ e2@3 a1] [b1@5 ~ fs2 b1]
  [fs2@6 a1 ~]>`).s("triangle").adsr(".008:.18:.82:.065")
  .triode(.24).hpf(32).lpf(530).gain(.76).duck(.53, .16).during(flight);
const changes = note(`<[b3,d4,fs4,a4] [a3,d4,e4,fs4] [a3,b3,d4,fs4]
  [a3,cs4,e4,b4] [b3,d4,fs4,a4] [a3,cs4,e4,fs4] [a3,d4,fs4,cs5]
  [a3,d4,e4,fs4]>`);
const wings = sky(changes.struct("<[x@3 x x@3 x] [x@3 x@2 ~ x@2]>")
  .s("supersaw").unison(4).detune(.17).spread(.94).adsr(".085:.19:.8:.14")
  .hpf(235).lpf(sine.slow(8).range(2200, 5300)).chorus(.22).gain(.39))
  .duck(.68, .21).room(.25).during(flight);
const glints = sky(note(`<[~@5 fs5 a5 d6] [~@4 a5 ~ e6 ~]
  [~@5 d6 cs6 a5] [e6@2 ~@6]>`).s("sine").fm(1.8).fmh(3)
  .adsr(".003:.36:0:.19").hpf(860).pan(.32).gain(.33))
  .delay(.29).delaysync(3 / 16).delayfb(.32).room(.38).during("4-16");
const hush = sky(changes.s("harp").arp("0 2 3 1").clip(.95)
  .hpf(160).lpf(5200).gain(.82)).room(.36).during("8-10");

export default song({ title: "Wolkerl (Astra)", bars: 16, seed: 39, master }, {
  bass,
  wings,
  hush,
  0.2: { kick, snare },
  0.35: { voice },
  0.5: { hats, glints },
});
