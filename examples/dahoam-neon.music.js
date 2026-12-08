// Dahoam (Neon): G major hometown theme (0-8 stroll, 8-16 valley bridge).
import { note, rand, song, sound, stack } from "walzerjs";

const B = "8-16", L = "4-8 12-16";
const feel = (p, t, v, o, d = 0) => p.nudge(rand.seed(o).range(0, t))
  .postgain(rand.seed(o + .53).range(1 - v, 1))
  .speed(rand.seed(o + 1.13).range(1 - d, 1 + d));
const echo = (p, d, r) => p.delay(d).delaysync(3 / 16).delayfeedback(.25)
  .room(r);
const master = { gain: 1.1, ceiling: -1,
  compressor: { threshold: -15, ratio: 1.8, attack: .02, release: .16 } };
// 16-bar harmony (E3-F#4): open voicings stepping smoothly home.
const voiced = {
  G: "[g3,b3,d4,f#4]", C: "[g3,b3,d4,e4]", B: "[f#3,b3,d4,f#4]",
  A: "[e3,g3,c4,e4]", D: "[f#3,a3,c4,d4]", Dc: "[f#3,a3,d4,f#4]",
  E: "[g#3,b3,d4,e4]", Cm: "[g3,a3,c4,eb4]", Ds: "[g3,a3,c4,d4]",
};
const chords = note(
  "<G C [B C] [A D] G C [A D] C!2 Dc B [C E] A B [C Cm] [Ds D]>"
    .replace(/[A-Z]\w*/g, (name) => voiced[name]));

// Leads: marimba carries A, answers B; breathy flute harmonizes A2, leads B.
const marimba = echo(feel(stack(note(`<[d5@2 b4 d5 e5@2 d5 b4]
  <[g4@3 a4 b4@3 ~] [g5@2 f#5 e5 d5@2 b4 ~]> <[a4@2 b4 d5 b4@2 a4 g4]
  [c5@2 d5 e5 d5@2 c5 a4]> <[c5@2 b4 g4 a4@3 ~] [g4@5 ~@3]>>`).gain(1.12)
  .during("0-8"), chords.add(12).arp(`<[~@2 0 1 ~@2 2 ~] [~@5 1 2 3]
  [~@2 0 1 ~@2 3 ~] [~ 1 2 ~ ~ 0 1 2]>`).gain(.62).during(B)).sound("marimba")
  .velocity("1 .76 .9 .78").hpf(280).triode(.14).pan(.64), .007, .12, .17),
  .18, .28);
const flute = echo(feel(stack(note(`<[~@4 g4@2 f#4 g4] [e5@2 d5 c5 b4@2 g4 ~]
  [a4@2 b4 c5 b4@2 a4 f#4] [g4@2 b4@2 ~ b4 c5 d5]>`).gain(.58).during("4-8"),
  note(`<[e5@3 d5 e5@2 g5@2] [f#5@3 e5 d5@3 ~] [d5@3 b4 d5@2 f#5@2]
  [e5@4 d5@2 b4@2] [c5@3 b4 c5@2 e5@2] [d5@3 b4 d5@2 f#5@2]
  [g5@2 e5 d5 eb5@2 c5@2] [d5@4 c5@2 a4@2]>`).gain(.92).during(B))
  .sound("pulse")
  .pw(.34).noise(.03).adsr(.035, .18, .74, .16).vib(5.2, .12).hpf(300)
  .lpf(1950).lpenv(.55).triode(.15).chorus(.22), .008, .1, .43), .22, .34);

// Accompaniment: lilting harp, sunset vibes (E4-F#5), kalimba sparkle.
const harp = feel(stack(chords.struct("<[x ~ ~ x x ~ x ~] [x ~ x ~ x ~ ~ x]>")
  .gate(1.5).release(.26).velocity("1 .68 .84 .64").gain(.42).during("0-8"),
  chords.arp("[0 2 1 3]*2").velocity("[1 .6 .76 .58]*2").gain(.45).during(B))
  .sound("harp").hpf(240).triode(.12).pan(.68), .009, .14, .71).room(.26);
const chimes = stack(
  feel(chords.add(12).sound("vibraphone").gate(1.6).release(.45)
    .tremolo(4.2, .24).hpf(320).gain(.24), .008, .1, .97).room(.38).during(B),
  echo(feel(chords.add(24).arp("~ 0 ~ 2 ~ 1 ~ 3").sound("kalimba_tanzania")
    .hpf(520).gain(.74).pan(.34), .009, .14, 1.23), .2, .32).during(L));

// Bouncy bass and soft percussion: jazz kick, sunny shaker, wood rim.
const bass = feel(note(`<[g2 d2 g2 [a2 b2]] [c2 g2 c2 [d2 c2]] [b1 f#2 e2 b1]
  [a1 e2 d2 [e2 f#2]] [g2 d2 g2 [a2 b2]] [c2 g2 c2 b1] [a1 e2 d2 f#2]
  [g2 d2 g2 [a2 b2]] [c2 g2]*2 [c2 a2 c2 d2] [b1 f#2 b1 d2] [e2 b1]*2
  [a1 e2]*2 [b1 f#2]*2 [c2 g2 c2 eb2] [d2 a2 d2 [e2 f#2]]>`).gate(.52)
  .sound("sawtooth").adsr(.006, .18, .3, .08).hpf(38).lpf(390).lpenv(1.3)
  .triode(.24)
  .velocity("1 .72 .9 .76").gain(1.48), .006, .09, 1.49).duck(.16, .11);
const drums = stack(
  feel(sound("kickSoft [~ <~ bd:5>] kickSoft [~ <kickSoft?0.45 ~>]").lpf(1500)
    .triode(.14).velocity("1 .52 .84 .58").gain(.35), .007, .12, 1.79),
  feel(stack(sound("[sh shaker]*4").velocity("[.44 .9 .5 .76]*2").gain(.68),
    sound("[~ hh:1 ~ hh:3?0.6]*2").velocity("[~ .72 ~ .56]*2").gain(.92),
    sound("~@3 tb").gain(1.15).during(L)), .011, .2, 2.09, .04).hpf(1800)
    .pan(rand.seed(2.91).range(.56, .66)).room(.14),
  feel(stack(sound("~ rimclick <~!3 [rim:1 ~]> <rim!3 [rim rimclick]>").hpf(420)
    .gain(.62), sound("~ snareSoft ~ snareSoft?0.65").hpf(340).lpf(4600)
    .gain(.24)),
    .01, .16, 2.39, .03).pan(.36).room(.18).during("4-16"));
const hall = (x) => x.roomsize(2.1).roomlp(5400).roomdim(1300)
  .roompredelay(0.018);
export default song({ title: "Dahoam (Neon)", bpm: 106, each: hall, bars: 16,
  seed: 14, master }, {
  harp,
  bass,
  0.2: { drums },
  0.35: { marimba, chimes },
  0.5: { flute },
});
