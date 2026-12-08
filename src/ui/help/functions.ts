// One-line help for every pattern function of the language (src/pattern/index.ts and the
// methods the evaluator adds). The editor shows it on hover and in completions; the unit
// test tests/help.test.ts checks that every exported function has an entry here or in
// controls.ts, or is listed in INTERNAL.
//
// Rows are `name alias alias | arguments | what it does`. Written for Walzer's pattern
// library (docs/API.md).

/** Where a function can be written. */
export type Form =
  /** A method on patterns and a global that takes the pattern last. */
  | "both"
  /** Only as a global: constructors, song-level calls. */
  | "global"
  /** Only as a method (`.p("name")`). */
  | "method"
  /** A ready-made pattern used without parentheses: `sine`, `rand`. */
  | "value";

export interface FunctionHelp {
  name: string;
  aliases: string[];
  /** Arguments as written after the name, `(factor)`; empty for values. */
  args: string;
  info: string;
  section: string;
  form: Form;
}

const SECTIONS: [string, Form, string][] = [
  [
    "Building patterns",
    "global",
    `
seq fastcat sequence | (a, b, …) | Plays the items one after another inside one cycle, like "a b c".
cat slowcat | (a, b, …) | Plays one item per cycle, in turn, like "<a b c>".
stack polyrhythm pr | (a, b, …) | Plays the items at the same time, like "a, b".
timecat timeCat | ([weight, a], [weight, b], …) | Splits one cycle between the items by weight: timecat([3, a], [1, b]) gives a three quarters.
stepcat s_cat | (a, b, …) | Like timecat, with each pattern weighted by its number of steps.
arrange | ([cycles, a], [cycles, b], …) | Plays each section for its number of cycles, then starts the arrangement again.
polymeter pm | (a, b, …) | Lines up the steps of patterns with different lengths, one step each at a common rate.
polymeterSteps | (steps, [a, b, …]) | Plays each list of steps at that many steps per cycle.
pure | (value) | One event per cycle holding the value.
silence | | No events at all; a track that plays nothing.
run | (n) | The numbers 0 to n−1 inside one cycle.
binary | (n) | The bits of n as steps of 1 and 0, most significant first.
binaryN | (n, bits) | The lowest bits of n (16 by default) as steps of 1 and 0.
steady | (value) | A continuous pattern that always holds the value.
signal | (t => value) | A continuous pattern computed from the time in cycles.
seqPLoop | ([from, to, pattern], …) | Plays each pattern between the cycles given, then repeats after the last end.
sequenceP | ([a, b, …]) | Events holding the list of the values of all patterns at that moment.
stackLeft | (a, b, …) | Stacks patterns of different step counts, lined up at their start.
stackRight | (a, b, …) | Stacks patterns of different step counts, lined up at their end.
stackCentre | (a, b, …) | Stacks patterns of different step counts, centered on each other.
mini m | ("a b c") | Reads a mini-notation string as a pattern; double-quoted strings already are.
`,
  ],
  [
    "Signals",
    "value",
    `
sine | | A sine wave from 0 to 1 and back over each cycle; .range(lo, hi) scales it.
cosine | | sine a quarter cycle earlier: starts at its top.
saw | | Rises from 0 to 1 over each cycle.
isaw | | Falls from 1 to 0 over each cycle.
tri | | Rises from 0 to 1 and falls back over each cycle.
itri | | Falls from 1 to 0 and rises back over each cycle.
square | | 0 for the first half of each cycle, 1 for the second.
sine2 | | sine from −1 to 1.
cosine2 | | cosine from −1 to 1.
saw2 | | saw from −1 to 1.
isaw2 | | isaw from 1 to −1.
tri2 | | tri from −1 to 1.
itri2 | | itri from 1 to −1.
square2 | | square from −1 to 1.
rand | | A random number from 0 to 1 at every moment (seeded: the same song plays the same).
rand2 | | A random number from −1 to 1 at every moment.
brand | | Random true or false, as often each.
perlin | | Smooth random movement from 0 to 1, a new target every cycle.
berlin | | Random ramps: rises within each cycle to a new random height.
time | | The current time in cycles, as a number.
mouseX mousex | | Always 0: Walzer has no pointer input.
mouseY mousey | | Always 0: Walzer has no pointer input.
`,
  ],
  [
    "Signals",
    "global",
    `
irand | (n) | A random whole number from 0 to n−1 at every moment.
brandBy | (probability) | Random true with this probability, else false.
perlinWith | (pattern) | perlin noise moving along the pattern's values instead of time.
berlinWith | (pattern) | berlin noise moving along the pattern's values instead of time.
`,
  ],
  [
    "Time",
    "both",
    `
fast density | (factor) | Plays faster: factor cycles of the pattern in one; a pattern factor changes the speed over time.
slow sparsity | (factor) | Plays slower: one cycle of the pattern takes factor cycles.
hurry | (factor) | fast(factor), and samples play faster (higher) by the same factor.
early | (cycles) | Shifts the pattern earlier by this many cycles.
late | (cycles) | Shifts the pattern later by this many cycles.
ply | (n) | Repeats every event n times inside its own length.
rev | () | Reverses each cycle.
palindrome | () | Plays forwards, then backwards, every other cycle.
iter | (n) | Starts each cycle one n-th further into the pattern, wrapping round.
iterBack iterback | (n) | iter in the other direction.
swingBy | (amount, n) | Splits each cycle into n slices and delays the second half of each by amount of a half slice.
swing | (n) | swingBy(1/3, n): a triplet swing on n slices per cycle.
inside | (n, fn) | Applies fn at a time scale n times smaller, inside each n-th of a cycle.
outside | (n, fn) | Applies fn at a time scale n times larger, across n cycles.
compress | (from, to) | Squeezes each cycle into the part from–to of the cycle; silence elsewhere.
zoom zoomArc zoomarc | (from, to) | Plays only the part from–to of each cycle, stretched to fill the cycle.
focus | (from, to) | Like zoom, but the pattern keeps running across cycles instead of restarting.
linger | (fraction) | Repeats the first fraction of each cycle to fill the cycle; negative takes it from the end.
fastGap fastgap | (factor) | Squeezes each cycle into its first 1/factor and leaves the rest silent.
segment seg | (n) | Samples the pattern n times per cycle; turns a signal into n events.
ribbon rib | (offset, cycles) | Loops that many cycles of the pattern, starting at cycle offset.
repeatCycles | (n) | Plays every cycle n times before moving on.
brak | () | Every other cycle squashed into its second half, shifted a quarter: a breakbeat lurch.
press | () | Every event starts half way through its slot, keeping its end.
pressBy | (fraction) | Every event starts this fraction of its length later, keeping its end.
cpm | (cyclesPerMinute) | Plays this pattern as if the tempo were so many cycles per minute.
playWithin | (from, to) | Plays the pattern only within from–to of every cycle.
`,
  ],
  [
    "Structure",
    "both",
    `
struct | ("x ~ x x") | Takes the rhythm from the pattern given; every true step plays what this pattern holds at that moment.
mask | ("1 0 1 1") | Keeps only the events that fall on true steps of the mask; the rhythm stays this pattern's.
euclid | (pulses, steps) | A Euclidean rhythm: pulses spread as evenly as possible over steps.
euclidRot euclidrot | (pulses, steps, rotation) | euclid, rotated by some steps; the same as "x(3,8,2)".
euclidLegato | (pulses, steps) | euclid with every hit held until the next one.
euclidLegatoRot | (pulses, steps, rotation) | euclidLegato, rotated by some steps.
euclidish eish | (pulses, steps, groove) | Morphs from a Euclidean rhythm (groove 0) to evenly spaced hits (groove 1).
bjorklund | (pulses, steps) | The Euclidean distribution itself, as a list of true and false.
beat | ("0,7,10", steps) | Hits on the listed step positions out of steps per cycle.
invert inv | () | Turns true into false and false into true.
keepif | (bools) | Keeps the events where the boolean pattern is true at their start.
filter | (hap => test) | Keeps the events that pass the test.
filterWhen | (time => test) | Keeps the events whose start time passes the test.
filterValues | (value => test) | Keeps the events whose value passes the test.
`,
  ],
  [
    "Conditions",
    "both",
    `
firstOf every | (n, fn) | Applies fn on the first of every n cycles.
lastOf | (n, fn) | Applies fn on the last of every n cycles.
when | ("0 1", fn) | Applies fn where the boolean pattern is true.
whenCycle | (cycle => test, fn) | Applies fn on the cycles whose number passes the test.
within | (from, to, fn) | Applies fn to the part from–to of each cycle.
chunk slowChunk slowchunk | (n, fn) | Applies fn to one n-th of the cycle, moving one part later each cycle.
chunkBack chunkback | (n, fn) | chunk, moving one part earlier each cycle.
fastChunk fastchunk | (n, fn) | chunk, with the pattern itself running on instead of repeating.
chunkInto chunkinto | (n, fn) | Like fastChunk: fn moves through the n parts as the pattern plays on.
chunkBackInto chunkbackinto | (n, fn) | chunkInto backwards, starting from the last part.
sometimesBy | (probability, fn) | Applies fn to each event with this probability (seeded).
sometimes | (fn) | Applies fn to about half of the events.
often | (fn) | Applies fn to about three quarters of the events.
rarely | (fn) | Applies fn to about a quarter of the events.
almostAlways | (fn) | Applies fn to about nine in ten events.
almostNever | (fn) | Applies fn to about one in ten events.
always | (fn) | Always applies fn.
never | (fn) | Never applies fn: the pattern plays as it is.
someCyclesBy | (probability, fn) | Applies fn to whole cycles, each with this probability.
someCycles | (fn) | Applies fn to about half of the cycles.
degradeBy | (probability) | Drops each event with this probability (seeded).
degrade | () | Drops about half of the events.
undegradeBy | (probability) | Keeps only the events degradeBy would drop at 1 − probability.
undegrade | () | Keeps the half of the events that degrade drops.
`,
  ],
  [
    "Randomness",
    "global",
    `
choose chooseOut | (a, b, …) | A random one of the values at every moment; give it a rhythm with segment or struct.
chooseWith chooseInWith | (selector, [a, b, …]) | Picks from the values with a 0–1 pattern instead of chance.
chooseIn | (a, b, …) | Like choose, but a chosen pattern keeps its own rhythm.
wchoose | ([value, weight], …) | choose, with some values more likely than others.
chooseCycles randcat | (a, b, …) | One of the patterns, chosen at random for each cycle.
wchooseCycles wrandcat | ([pattern, weight], …) | chooseCycles with weights.
randrun | (n) | The numbers 0 to n−1 in a random order, a new order every cycle.
permutation | (n) | A random order of 0 to n−1 for a cycle.
`,
  ],
  [
    "Randomness",
    "both",
    `
shuffle | (n) | Plays the n parts of each cycle in a random order, each once.
scramble | (n) | Fills each of the n parts of the cycle with a random part, repeats allowed.
`,
  ],
  [
    "Layering",
    "both",
    `
superimpose | (fn, …) | Plays the pattern and a changed copy for each function.
layer | (fn, …) | Plays only the changed copies, one for each function.
off | (time, fn) | Adds a copy shifted later by time (in cycles) and changed by fn.
echo | (count, time, feedback) | count copies, each time later and quieter by feedback.
stut | (count, feedback, time) | echo with the last two arguments swapped (older form).
echoWith echowith stutWith stutwith | (count, time, (p, i) => …) | count copies, each time later, each changed by the function with its index.
jux | (fn) | Plays the pattern on the left and a changed copy on the right.
juxBy juxby | (width, fn) | jux with a narrower stereo width (0–1).
apply | (fn) | Applies the function to the pattern: x.apply(fn) is fn(x).
id | () | Returns the pattern unchanged.
`,
  ],
  [
    "Arithmetic",
    "both",
    `
add | (amount) | Adds to every value; works on note names ("c3".add(7)) and on one control (add(note(12))).
sub | (amount) | Subtracts from every value.
mul | (factor) | Multiplies every value.
div | (divisor) | Divides every value.
mod | (n) | The remainder after dividing by n, never negative.
pow | (exponent) | Raises every value to the power.
band | (n) | Bitwise and.
bor | (n) | Bitwise or.
bxor | (n) | Bitwise exclusive or.
blshift | (n) | Shifts the bits left.
brshift | (n) | Shifts the bits right.
lt | (n) | True where the value is less than n.
gt | (n) | True where the value is greater than n.
lte | (n) | True where the value is at most n.
gte | (n) | True where the value is at least n.
eq | (n) | True where the value equals n.
ne | (n) | True where the value differs from n.
eqt | (n) | True where both values are true or both false.
net | (n) | True where one value is true and the other false.
and | (other) | The first value if it is false, else the second.
or | (other) | The first value if it is true, else the second.
set | (values) | Replaces the values; with controls, the new ones win.
keep | (values) | Keeps the values; controls only the other side has are added.
func | (fns) | Applies function values from the other pattern.
range | (low, high) | Maps 0–1 to low–high; for signals such as sine.
rangex | (low, high) | Maps 0–1 to low–high exponentially; good for frequencies.
range2 | (low, high) | Maps −1–1 to low–high.
toBipolar | () | Maps 0–1 to −1–1.
fromBipolar | () | Maps −1–1 to 0–1.
floor | () | Rounds every value down.
ceil | () | Rounds every value up.
round | () | Rounds every value to the nearest whole number.
`,
  ],
  [
    "Arithmetic",
    "method",
    `
in | (values) | After an operator (.add.in(…)): the rhythm comes from the left, as it does by default.
out | (values) | After an operator (.add.out(…)): the rhythm comes from the right-hand pattern.
mix | (values) | After an operator (.add.mix(…)): events where both sides overlap.
squeezeout | (values) | After an operator: each right-hand event holds a whole cycle of the left.
poly | (values) | After an operator: the right-hand pattern steps at the left's step rate.
`,
  ],
  [
    "Harmony",
    "both",
    `
scale | ("C4:minor") | Turns numbers into notes of the scale: 0 is the root, 7 an octave up in a seven-note scale.
scaleTranspose scaleTrans strans | (steps) | Moves notes along their scale by steps.
transpose trans | (semitones) | Moves notes by semitones, or by an interval name such as "3m".
voicing | () | Turns chord symbols into notes, voiced close together under the anchor (c5 by default).
rootNotes | (octave) | Plays each chord's root (or the note after a slash) in that octave.
arp | ("0 2 1") | Steps through the notes of each chord by index.
arpWith | (haps => hap) | Picks from the notes of each chord with a function.
`,
  ],
  [
    "Harmony",
    "global",
    `
midiToFreq | (midi) | The frequency in hertz of a MIDI note: 69 is 440 Hz.
noteToMidi | ("c4") | The MIDI number of a note name: c4 is 60.
`,
  ],
  [
    "Sampling",
    "both",
    `
chop | (n) | Cuts every sample into n pieces played one after another.
striate | (n) | Plays the cycle n times; each time a later piece of every sample.
slice | (n, "0 3 2") | Cuts each sample into n slices and plays the slices given, in their rhythm.
splice | (n, "0 3 2") | slice, with each slice sped up or slowed to fill its step.
loopAt loopat | (cycles) | Stretches the sample (and slows the pattern) so it lasts that many cycles.
loopAtCps loopatcps | (cycles, cps) | loopAt for a given tempo in cycles per second.
fit | () | Speeds each sample up or down so it fills its event.
bite | (n, "0 2 1") | Cuts each cycle into n parts and plays them in the order given.
scrub | ("0 .25 .5") | Plays each sample from the given position, like moving a tape by hand.
`,
  ],
  [
    "Choosing patterns",
    "both",
    `
pick | ([a, b, …]) | For each index (or name) event, plays the chosen pattern inside it.
pickmod | ([a, b, …]) | pick, with indices wrapping round the list.
pickOut | ([a, b, …]) | pick, keeping the chosen pattern's own events whole.
pickmodOut | ([a, b, …]) | pickOut with wrapping indices.
pickRestart | ([a, b, …]) | pick; the chosen pattern starts from its beginning at every index.
pickmodRestart | ([a, b, …]) | pickRestart with wrapping indices.
pickReset | ([a, b, …]) | pick; the chosen pattern restarts its current cycle at every index.
pickmodReset | ([a, b, …]) | pickReset with wrapping indices.
inhabit pickSqueeze | ([a, b, …]) | Squeezes a whole cycle of the chosen pattern into each index event.
inhabitmod pickmodSqueeze | ([a, b, …]) | inhabit with wrapping indices.
squeeze | ([a, b, …]) | Like inhabit: each index event holds a full cycle of its pattern.
pickF | ("0 1", [fn, fn]) | For each index event, applies the chosen function to the pattern.
pickmodF | ("0 1", [fn, fn]) | pickF with wrapping indices.
xfade | (a, amount, b) | Crossfades between two patterns by amount (0–1).
reset | ("x ~ x@2") | Starts the current cycle of the pattern again at every true step of the trigger.
restart | ("x ~ x@2") | Starts the pattern again from cycle 0 at every true step of the trigger.
`,
  ],
  [
    "Song",
    "global",
    `
song | ({ title, bpm, bars, seed, loop, master }, { kick, 0.5: { lead } }) | Walzer: song settings, and optionally named tracks grouped by intensity.
setcps setCps | (cyclesPerSecond) | Sets the tempo in cycles (bars) per second; 0.5 is 120 bpm.
setcpm setCpm | (cyclesPerMinute) | Sets the tempo in cycles (bars) per minute: setcpm(120 / 4) is 120 bpm.
samples | ("github:user/repo", { overwrite }) | Loads a sample pack: a GitHub repository, a sample map URL or a { name: url } map. Its sounds replace Walzer's own of the same names; with { overwrite: false } they only add names Walzer lacks, the default for Dirt-Samples and the drum machines pack.
soundAlias | (sound, alias) | Gives a sound a second name.
aliasBank | (bank, alias) | Gives a drum machine bank a second name.
all | (p => p.room(0.3)) | Applies the function to every track.
each | (p => p.gain(0.5)) | Applies the function to each track before the ones of all().
hush | () | Silences everything written before it.
register | ("name", (args, p) => p) | Adds your own function, usable as a method and as a global.
setMaxPolyphony | (voices) | Caps how many notes may sound at once.
setGainCurve | (gain => gain) | A function applied to every event's gain.
`,
  ],
  [
    "Tracks",
    "method",
    `
p q | ("name") | Makes the pattern a track with this name, like name: pattern.
play | () | Makes the pattern an unnamed track, like $: pattern.
during | ("0-8 16-24") | Walzer: plays the track only in these bars of the loop (from 0, end bar excluded); the timeline edits it.
intensity | (level) | Walzer: the track joins once a game or app raises the intensity to this level (0–1).
duck | (amount, release) | Walzer: dips the track under the kick drums by amount, recovering over release seconds.
reverb | (send, { size, lowpass }) | Walzer: reverb send with room size (seconds) and a low-pass on the tail.
gate | (factor) | Walzer: note length relative to its step, the same as clip.
hush | () | Silences this pattern.
fmap withValue | (value => …) | Changes every value with a function.
log logValues | () | Debug printing; ignored here.
`,
  ],
];

/**
 * Methods and globals that pasted code may call but that make no sound in Walzer
 * (visuals, MIDI, OSC). They are accepted and do nothing.
 */
export const IGNORED =
  `pianoroll _pianoroll punchcard _punchcard scope _scope tscope _tscope fscope _fscope spiral _spiral pitchwheel _pitchwheel spectrum _spectrum wordfall _wordfall colour color markcss drawLine onTrigger onTriggerTime onPaint draw midi midin osc mqtt serial hydra csound csoundm speak tag withLoc stripContext setContext initHydra loadCsound loadOrc hsl hsla backgroundImage cleanupUi cleanupDraw input gamepad keyDown sysex slider setVoicingRange defaultmidimap midimaps`.split(
    " ",
  );

/**
 * Exports of src/pattern/index.ts that are library plumbing, not called from songs: the
 * classes behind patterns, parsers and tables the evaluator and the score compiler use.
 */
export const INTERNAL = new Set(
  `CONTROLS DECIMAL_TOLERANCE Fraction Hap MiniNotationError Pattern State TimeSpan WALZER_QUALITIES addMethods applyControl applyDuring applyFn canonicalControl checkMini chordNotes chordVoicings combineContexts compressSpan focusSpan zoomSpan controlFunctions controlNames controlValue control curry define eventLength fraction fromDecimal gcdFraction lcmFraction getPatternCps setPatternCps getScale scaleNames scaleDegree inDuring isControlMap isFraction isNoteName isPattern literal literalText mergeControls setControls midiToNoteName miniWith parseChordSymbol parseDuring parseInterval parsePitch pitchName semitonesToInterval transposeNote patternify pureValue randomSignal randAt randsAt randAtTime degradeByWith undegradeByWith reify resetJoin voiceChord voiceChordSymbol voicingDictionaries withFrozenRandom euclidBools`.split(
    " ",
  ),
);

function parse(): FunctionHelp[] {
  const out: FunctionHelp[] = [];
  for (const [section, form, table] of SECTIONS)
    for (const line of table.trim().split("\n")) {
      const [names = "", args = "", ...info] = line.split("|");
      const [name = "", ...aliases] = names.trim().split(" ");
      out.push({
        name,
        aliases,
        args: args.trim(),
        info: info.join("|").trim(),
        section,
        form,
      });
    }
  return out;
}

export const FUNCTIONS: readonly FunctionHelp[] = parse();
