// Dahoam (Astra). Marimba verse, four-bar flute bridge, marimba reprise.
import { note, rand, song, sound, stack } from "walzerjs";

const feel = (p, time, depth, offset) => p.nudge(rand.seed(offset)
  .range(0, time)).postgain(rand.seed(offset + .47).range(1 - depth, 1));
const compressor = { threshold: -14, ratio: 1.8, attack: .02, release: .15 };
const master = { gain: 1.21, ceiling: -1.1, compressor };

// Two short notes lead to the held F. The second answer climbs a third.
const marimba = feel(note(`<
  [a4@2 c5 f5@5 e5 d5@2 c5] [g4@5 a4 c5@3 ~@3]
  [f4@2 a4 d5@5 c5 a4@2 f4] [g4@3 bb4@2 a4 g4@3 ~@3]
  [a4@2 c5 f5@5 e5 d5@2 c5] [a4@5 c5 eb5@3 ~@3]
  [d5@4 bb4 f4 g4@3 bb4@3] [a4@6 ~@6]
  [~@9 d5@2 f5] ~ [~@9 c5@2 a4] ~
  [bb4@2 d5 g5@5 f5 e5@2 d5] [c5@5 bb4 g4@3 e4@3]
  [f4@2 a4 c5@4 a4@2 f4@4] [~@9 g4@2 bb4]>`)
  .sound("marimba").gate(1.2).release(.2).hpf(210).lpf(7600)
  .velocity("1 .93 .98 .86").gain(.87).pan(.46), .004, .08, .11).room(.22);

// The flute first answers in the rests, then carries the borrowed minor chord.
const flute = feel(note(`<~ [~@9 e5@2 d5] ~ [~@9 d5@2 e5]
  ~ [~@9 c5@2 a4] ~ [~@6 c5@3 eb5@3]
  [f5@5 d5 bb4@6] [db5@5 c5 bb4@3 g4@3]
  [a4@2 c5 f5@6 e5@2 c5] [d5@6 a4@3 c5@3]
  [~@6 bb4@3 a4@3] [g4@6 ~@6] [~@6 c5@3 d5@3] [c5@5 bb4 g4@6]>`)
  .sound("square").adsr(.035, .22, .65, .12).gate(.91).vib(4.1, .09)
  .hpf(240).lpf(1560).gain(.54).pan(.56), .005, .08, .41).room(.23);

// Harp notes fall on the long and short sides of each beat.
const harp = feel(note(`<[c4,f4,a4] [c4,e4,g4] [c4,f4,a4] [bb3,e4,g4]
  [c4,f4,a4] [c4,eb4,a4] [bb3,d4,f4] [c4,eb4,a4]
  [bb3,d4,f4] [bb3,db4,g4] [a3,c4,f4] [a3,c4,f#4]
  [bb3,d4,f4] [bb3,d4,e4] [a3,c4,f4] [bb3,e4,g4]>`)
  .arp("<[~@2 1 2@3 0@2 1 2@3] [0@3 2@2 1 ~@2 0 1@3]>")
  .sound("harp").gate(1.25).release(.22).hpf(175).lpf(4800).gain(.53)
  .pan(.43), .007, .13, .73).room(.21);
const bass = feel(note(`<[f2@5 c3 a2@4 g2@2] [e2@6 g2@4 c3@2]
  [d2@5 a2 f2@6] [c2@6 g2@4 e2@2] [f2@5 c3 a2@4 f2@2] [eb2@6 c3@6]
  [d2@6 f2@4 bb2@2] [f2@5 c3 eb2@6] [bb2@6 f2@4 a2@2] [bb2@6 db3@6]
  [a2@6 c3@4 a2@2] [f#2@5 a2 d2@6] [g2@5 d3 bb2@4 a2@2]
  [c2@6 g2@4 e2@2] [f2@6 c3@6] [g2@6 c2@4 e2@2]>`)
  .sound("triangle").adsr(.009, .19, .52, .09).gate(.79).hpf(42)
  .lpf(640).triode(.22).gain(.9), .004, .08, 1.07);

const shaker = feel(sound("[sh ~ shaker] [~ ~ sh] [shaker ~ sh] [~ ~ shaker]")
  .velocity(".86 .54 .72 .5").speed(rand.seed(1.81).range(.96, 1.04))
  .hpf(1900).lpf(9000).pan(.65).gain(.42), .008, .22, 1.3).room(.09);
const steps = feel(stack(
  sound("kickSoft ~ <~ kickSoft> ~").lpf(1100).velocity("1 .7").gain(.22),
  sound("~ <rimclick rim:1> ~ <rim:1 rimclick>").hpf(620).lpf(4700)
    .velocity(".78 .64").pan(.4).gain(.38),
), .006, .14, 1.63).room(.1);

const hall = (p) => p.roomsize(1.55).roomlp(4500).roomdim(1300)
  .roompredelay(.014);
export default song({ title: "Dahoam (Astra)", each: hall, bpm: 108, bars: 16,
  seed: 39, master }, {
  harp,
  bass,
  0.2: { steps },
  0.35: { marimba, flute },
  0.5: { shaker },
});
