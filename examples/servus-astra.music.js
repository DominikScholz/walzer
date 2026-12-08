// Servus (Astra) | A cold start, a low strike, then glass over F major.
import { note, song, sound, stack } from "walzerjs";

const hall = (p) => p.roomsize(4.8).roomlp(5900).roomdim(1700)
  .roompredelay(.041);
const comp = { threshold: -13, ratio: 1.8, attack: .036, release: .32 };
const master = { gain: 1.12, ceiling: -1, compressor: comp };

// A narrow chord opens up. Its top voice lifts a semitone at the strike.
const current = hall(note("<[c3,g3,db4] [c3,g3,d4]>/2").sound("supersaw")
  .unison(4).detune(.17).spread(.88).adsr(2.7, .8, .76, 1.55)
  .hpf(115).lpf(320).lpenv(2.4).lpattack(3.3).lpsustain(.85)
  .gain(.48).room(.39)).during("0-4");

const ignition = stack(
  sound("bassDrum").lpf(590).gain(.76),
  note("ab1").sound("sine").penv(10).pdecay(.19)
    .adsr(.022, 1.7, .19, 1.45).shape(.13).gain(.92),
).during("2-3");

// A glint on the left crosses the bell on the right, then hangs above it.
const glints = hall(note(`<~ ~ [~@5 g5 db6 c6] [~ d6 ~@2 g5@2]
  [a5@3 ~ c6] ~ [~@2 g6 c6@3] ~>`).sound("sine").fm(2.2).fmh(3.01)
  .fmattack(.002).fmdecay(.36).fmsustain(.12).adsr(.008, 1.1, .04, 1.3)
  .hpf(520).pan(.31).gain(.65).delay(.24).delaytime(.34).delayfeedback(.35)
  .room(.62));

const bell = hall(note("<~ ~ ~ [~@3 d5] f5 ~ [~@3 a5] ~>").sound("tubularbells")
  .hpf(360).lpf(6200).pan(.66).gain(.46).room(.53));

// The low F arrives first. The sixth and ninth float in above it.
const landing = note("f2").slow(4).sound("triangle").lpf(380)
  .adsr(.6, .9, .5, 2.1).gain(.55).during("4-8");
const halo = hall(note("[a3,d4,g4,c5]").slow(4).sound("supersaw")
  .unison(5).detune(.13).spread(.96).adsr(1.45, 2.2, .49, 2.8)
  .hpf(175).lpf(900).lpenv(1.7).lpattack(1.8).lpdecay(3).lpsustain(.27)
  .chorus(.22).gain(.5).room(.53)).during("4-8");

export default song({
  title: "Servus (Astra)", bpm: 100, bars: 8, loop: false, tail: 6, seed: 31,
  master,
}, {
  current,
  landing,
  halo,
  0.25: { ignition },
  0.45: { glints, bell },
});
