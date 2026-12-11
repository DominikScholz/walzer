// Krampus (Fable): F minor hardstyle (0-8 breakdown and build, 8-24 the drop).
// Intensity: chords and pluck, then the kick, the drums, the lead.
import { note, rand, saw, song, sound, stack } from "walzerjs";

const drop = "8-24";
const feel = (p, t, v, o) => p.nudge(rand.seed(o).range(0, t))
  .accent(rand.seed(o + 0.53).range(1 - v, 1));
const hall = (p) => p.roomsize(3).roomlp(5200).roomdim(1400).roompredelay(0.02);
const comp = { threshold: -12, ratio: 2.5, attack: 0.02, release: 0.1 };
const master = { gain: .84, ceiling: -1, compressor: comp };

// The kick is the bass: an FM sine falls three octaves onto the chord root
// and clips hard into a gritty tail; a sampled kick adds the click on top.
const kick = stack(
  note("<f1 db2 ab1 eb2>").struct("<x*4!3 [x x x [x x]]>").sound("sine")
    .penv(36).pdecay(.07).pcurve(1).fm(1.2).fmh(2).adsr(.001, .3, .9, .03)
    .gate(.82).distort(40, .24, "hard").hpf(30).lpf(700).lpenv(2.5)
    .lpdecay(.14).gain(.9),
  sound("<kick*4!3 [kick kick kick [kick kick]]>").hpf(180).shape(.5)
    .transient(.3).gain(.3)).during(drop);
// Off-beat answer an octave up: a driven saw in the gap after each kick.
const offbass = note("<f2 db3 ab2 eb3>").struct("[~ x]*4").sound("sawtooth")
  .ftype("ladder").drive(1.4).adsr(.004, .1, .3, .04).hpf(60).lpf(700).lpq(3)
  .lpenv(2.4).lpdecay(.09).gain(.9).duck(.5, .1).during(drop);

// Drums: clap+snare on two and four, off-beat open hats, sixteenth ticks.
const clap = feel(stack(sound("~ cp ~ cp:1").gain(.3),
  sound("~ snare ~ snare").late(.003).hpf(240).gain(.2)), .006, .12, .37)
  .shape(.2).bus(2).room(.3).roomsize(1.2).roomlp(4800).during(drop);
const hats = feel(stack(sound("[~ openhat]*4").gate(.7).hpf(3000).gain(.5),
  sound("hh*16").velocity("[.5 .3 .9 .35]*4").hpf(5000).gain(.6)), .008, .2,
  .67)
  .pan(.58).bus(2).room(.1).during(drop);
const crash = sound("<crash ~!7>").hpf(400).gain(.5).bus(3).room(.5).roomsize(4);

// The build: a snare roll that doubles twice, under a rising noise sweep.
const build = stack(sound("<snare*4 snare*8 snare*8 [snare*12 ~]>").hpf(200)
  .shape(.2).velocity(saw.slow(4).range(.25, 1)).gain(.24),
  sound("white/4").attack(6).release(.05).hpf(500).lpf(400).lpenv(5)
    .lpattack(6.4).lpq(6).gain(.2)).room(.28).during("4-8");

// Anthem in 3+1+2+2: plucked at first, wide in the drop, octave up from 16.
const tune = note(`<[f5@3 f5 g5@2 ab5@2] [ab5@3 bb5 ab5@2 f5@2]
  [c6@3 bb5 ab5@2 eb5@2] [g5@3 ab5 g5@2 eb5@2] [f5@3 f5 g5@2 ab5@2]
  [ab5@3 bb5 c6@2 db6@2] [eb6@3 db6 c6@2 ab5@2] [bb5@3 c6 bb5@2 g5@2]>`);
const pluck = hall(tune.sound("supersaw").unison(5).detune(.18).spread(.8)
  .adsr(.003, .18, .15, .2).hpf(300).lpf(saw.slow(8).range(900, 5000)).lpq(2)
  .lpenv(2).lpdecay(.12).gain(.8)).delay(.3).delaysync(3 / 16).delayfeedback(.4)
  .room(.4).during("0-8");
const lead = hall(tune.superimpose((x) => x.transpose(-12)).sound("supersaw")
  .unison(7).detune(.26).spread(.95).adsr(.006, .2, .75, .12).gate(.92)
  .hpf(320).lpf(7500).triode(.2).gain(.5)).duck(.45, .12).delay(.2)
  .delaysync(3 / 16).delayfeedback(.3).room(.32).during(drop);
const octave = hall(tune.transpose(12).sound("supersaw").unison(5).detune(.22)
  .spread(.9).adsr(.006, .2, .6, .1).hpf(900).lpf(9000).gain(.2))
  .duck(.45, .12).room(.4).during("16-24");
// Chords: Fm Db Ab Eb, held in the breakdown, stabbed with the tune after.
const chords = note(`<[f3,ab3,c4,f4] [db3,f3,ab3,db4] [eb3,ab3,c4,eb4]
  [eb3,g3,bb3,eb4]>`).sound("supersaw").unison(5).detune(.2).spread(.9)
  .hpf(220);
const pad = hall(chords.adsr(.4, .4, .8, .8).lpf(saw.slow(8).range(500, 2600))
  .chorus(.3).gain(.46)).room(.45).during("0-8");
const stabs = hall(chords.struct("x@3 x@3 x@2").adsr(.005, .15, .6, .1)
  .gate(.85).lpf(5200).gain(.27).duck(.6, .14)).room(.25).during(drop);

export default song({ title: "Krampus (Fable)", bpm: 150, bars: 24, seed: 12,
  master }, {
  crash,
  pluck,
  pad,
  stabs,
  0.25: { kick, offbass, build },
  0.4: { clap, hats },
  0.55: { lead, octave },
});
