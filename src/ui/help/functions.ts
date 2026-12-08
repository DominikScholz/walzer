// One-line help for every function, method and signal of the language
// (src/core/language.ts and the methods of Part, Signal and Notation). The editor shows it
// on hover and in completions; tests/help.test.ts checks that everything a song can call
// has a row here or in controls.ts.
//
// Rows are `name | arguments | what it does`.

/** Where a name can be written. */
export type Form =
  /** A function called by its name: `note(…)`, `song(…)`. */
  | "global"
  /** A method after a dot: `.fast(2)`. */
  | "method"
  /** A signal used without parentheses: `sine`, `rand`. */
  | "value";

export interface FunctionHelp {
  name: string;
  /** Arguments as written after the name, `(times)`; empty for values. */
  args: string;
  info: string;
  section: string;
  form: Form;
}

const SECTIONS: [string, Form, string][] = [
  [
    "Parts",
    "global",
    `
note | ("c3 e3 [g3 c4]") | A part of pitches: note names (c4 is middle C, f#3, bb2) or MIDI numbers, one round of the string per bar; .sound() names what plays them.
sound | ("kick ~ snare ~") | A part of sounds by name, one per step: drums and other samples that need no pitch; "hh:3" is variant 3 of a set.
degree | ("0 2 4") | A part of scale degrees, 0 the root; .scale("C4:minor") names the scale (C4:major without it).
chord | ("<Dm7 G7 Cmaj7>") | A part of chord symbols, played in root position; .voicing() spreads them into a full voicing.
stack | (a, b, …) | Several parts as one track, playing together. With notation items instead, the items at the same time, like "[a, b]".
`,
  ],
  [
    "Notation in code",
    "global",
    `
seq | (a, b, …) | Notation: the items share the bar evenly, like "a b c".
cat | (a, b, …) | Notation: one item per bar, in turn, like "<a b c>".
weight | (item, n) | Notation: an item that lasts n times as long as its neighbours, like "a@n".
rest | | Notation: silence for one step, like "~". Written without parentheses.
euclid | (hits, steps, turn) | The notation of a rhythm with hits spread as evenly as possible over steps: euclid(3, 8) is "x ~ ~ x ~ ~ x ~".
`,
  ],
  [
    "Signals",
    "value",
    `
sine | | A sine wave between 0 and 1, one round per bar; .range(low, high) scales it.
saw | | Rises from 0 to 1 over a bar, then starts again.
tri | | Rises from 0 to 1 over half a bar and falls back over the other half.
square | | 0 for the first half of a bar, 1 for the second.
rand | | A new random number between 0 and 1 wherever a note starts (notes that start together share it), fixed by the song's seed.
perlin | | Smooth random movement between 0 and 1: a new level every bar, eased between them.
`,
  ],
  [
    "Signals",
    "global",
    `
curve | ([a, b, c, …]) | A signal that moves smoothly through the given values, one per bar.
`,
  ],
  [
    "Signals",
    "method",
    `
range | (low, high) | Scales a signal from 0…1 to low…high.
exp | (low, high) | Scales a signal to low…high in equal ratios, as pitch and cutoff are heard.
shift | (bars) | Starts a signal this many bars later.
seed | (key) | Another stream of a random signal: rand.seed(1) and rand.seed(2) are unrelated.
map | (value => …) | Changes every value of a signal with a function.
`,
  ],
  [
    "Time",
    "method",
    `
fast | (times) | Plays the notation faster: .fast(2) fits two rounds into a bar. On a signal, that many rounds per bar.
slow | (times) | Stretches the notation: .slow(2) takes two bars for one round. On a signal, one round takes that many bars.
late | (bars) | Moves every note this many bars later.
early | (bars) | Moves every note this many bars earlier.
nudge | (seconds) | Moves each note by seconds: a number, or a signal such as rand.range(0, 0.01).
swing | (amount, slices) | Cuts the bar into slices (4 by default) and delays the notes in the second half of each by amount of that half.
during | ("0-8 16-24") | Plays only in these bars (from 0, the end not included); the timeline edits it.
`,
  ],
  [
    "Rhythm",
    "method",
    `
struct | ("x ~ x x") | Takes the rhythm from the string: each x plays what the part holds at that moment.
arp | ("0 2 1") | Plays the notes that sound together one after the other: the numbers pick them, 0 the first as written.
mask | ("1 0 1 1") | Keeps the notes that start where the string holds 1 (or x), one round per bar.
ply | (times) | Repeats every note this many times within its own length.
rev | () | Plays every bar backwards.
prob | (chance) | Keeps each note with this chance (0 to 1), decided by the song's seed.
every | (bars, part => …) | In every bars-th bar, plays the changed part instead.
off | (bars, part => …) | Adds a copy, this many bars later and changed by the function.
superimpose | (part => …) | Adds a changed copy on top.
`,
  ],
  [
    "Pitch",
    "method",
    `
add | (amount) | Adds to the written values: semitones for note() and chord(), scale degrees for degree(). A string changes it over time.
transpose | (semitones) | Moves the finished pitch by semitones.
scale | ("C4:minor") | The scale the degrees of degree() count in: a root with its octave, then the scale's name.
note | ("d2") | Sets the pitch: for a part made with sound(), or over the notes written.
voicing | () | Voices the chords of chord() within two octaves under an anchor note (c5), each as near the chord before as it goes: the root at the bottom, three voices or more over it. .voicing("rootless"), .voicing("drop2") and .voicing("close") name other voicings.
anchor | ("c5") | The note a voicing stays next to; "<b4 d5>" gives one per bar.
mode | ("below") | Where a voicing sits: its top "below" the anchor, its bottom "above" it, or its "root" there (root position from the anchor up).
inversion | (steps) | Moves each chord of chord() up along its own notes: 1 turns c e g into e g c, -1 into g c e. "<0 1>" gives one per bar.
rootNotes | (octave) | Plays only the bass note of each chord of chord(), in this octave (2 by default).
`,
  ],
  [
    "Dynamics",
    "method",
    `
accent | (factor) | Scales each note's velocity: .accent("1 .6 .8 .6"), .accent(rand.range(0.8, 1)).
humanize | (amount) | Varies each note's velocity at random, by up to amount (0 to 1) below its value.
duck | (amount, release, by) | Dips the part whenever the kick plays (or the track named by): amount 0 to 0.9, release in seconds.
set | ({ name: value }) | Sets score parameters by name, for the ones without a method of their own.
`,
  ],
  [
    "Notation in code",
    "method",
    `
weight | (n) | On notation built in code: lasts n times as long as its neighbours.
`,
  ],
  [
    "Song",
    "global",
    `
song | ({ title, bpm, bars, seed, loop, tail, polyphony, each, master }, { kick, 0.5: { lead } }) | The song: its settings, and its parts by track name. A number groups the tracks that enter once the intensity reaches it.
samples | ("github:user/repo") | Loads a sample pack: a GitHub repository, the URL of a sample map, or a { name: url } map.
`,
  ],
];

function parse(): FunctionHelp[] {
  const out: FunctionHelp[] = [];
  for (const [section, form, table] of SECTIONS)
    for (const line of table.trim().split("\n")) {
      const [name = "", args = "", ...info] = line.split("|");
      out.push({
        name: name.trim(),
        args: args.trim(),
        info: info.join("|").trim(),
        section,
        form,
      });
    }
  return out;
}

export const FUNCTIONS: readonly FunctionHelp[] = parse();
