# Language reference

Walzer songs are written in a Strudel-compatible pattern language: JavaScript where every
string is a pattern in cycle-based mini-notation, every parameter can be patterned, and the
music loops. Walzer adds named tracks, intensity layers, sections inside the loop and song
settings. Walzer's own songs, these docs and the editor are written in this language. Code
written for other environments is an experimental extra with no guarantee
([pasting code from elsewhere](#pasting-code-from-elsewhere-experimental)). Walzer has its
own independent evaluator and audio engine.

## A song

<!-- prettier-ignore -->
```js
// A small world: four bars that loop.
setcpm(110 / 4);

const changes = "<Cm7 Ab^7 Fm7 G7>";

kick: s("bd*4").gain(0.9);
hats: s("~ hh ~ hh*2").gain(0.5).during("2-4");
bass: n("0 ~ 0 [~ 2]").chord(changes).mode("root").anchor("c2").voicing()
  .s("bass").gain(0.2).duck(0.4);
keys: chord(changes).voicing().s("keys").gain(0.06).room(0.3).intensity(0.5);

song({ title: "A small world", bars: 4 });
```

- **Tracks.** Each `name: pattern` line is a track with that name. `$: pattern` adds an
  unnamed track (`$1`, `$2`, …), a leading underscore (`_hats: …`) mutes one, and
  `.p("name")` names a pattern from inside an expression. Code with no track at all plays its
  last pattern as `main`. Tracks can also be listed in `song()` (see
  [Walzer extras](#walzer-extras)).
- **Tempo.** One cycle is one bar of four beats. `setcpm(cycles per minute)` sets the tempo,
  so `setcpm(110 / 4)` is 110 beats per minute; `setcps(x)` takes cycles per second, and
  `song({ bpm: 110 })` does the same as the first. Without any of them a song runs at
  0.5 cycles per second (120 bpm).
- **Loops.** A song is one loop that repeats seamlessly, with notes, echoes and reverb tails
  carried across the wrap. `song({ bars })` sets its length. Without it the length is found
  from the tracks: the shortest number of bars after which every track repeats (random
  choices count as fixed), at most 64, and long enough to hold every `.during()` window.
  Write the whole arrangement into the loop, and let its end lead back into its start.
- **Everything is a pattern.** `.gain("0.9 0.5")`, `.lpf(saw.range(400, 4000).slow(8))` and
  `.room("<0 0.4>")` all work: any argument may be a number, a mini-notation string or a
  pattern. Double-quoted and backtick strings are mini-notation; single-quoted strings are
  plain text.

The examples in [`examples/`](../examples/) are complete songs in this style.

## Mini-notation

| Syntax         | Meaning                                                            | Example                  |
| -------------- | ------------------------------------------------------------------ | ------------------------ |
| `a b c`        | steps share the cycle equally                                      | `s("bd sd bd sd")`       |
| `~` or `-`     | rest                                                               | `s("bd ~ sd ~")`         |
| `[a b]`        | a group that fits into one step                                    | `s("bd [sd sd]")`        |
| `a . b c`      | `.` separates groups, like brackets                                | `s("bd . sd sd")`        |
| `<a b>`        | one step per cycle, in turn                                        | `note("<c3 g2>")`        |
| `a, b`         | layers played together (top level or inside brackets)              | `note("[c3,e3,g3]")`     |
| `a*2`, `a/2`   | faster or slower inside the step                                   | `s("hh*8")`, `"<a b>/2"` |
| `a!3`, `a !`   | repeat the step as separate steps                                  | `s("bd!3 sd")`           |
| `a@3`, `a _ _` | relative length (weight)                                           | `note("c4@3 e4")`        |
| `a?`, `a?0.2`  | leave the event out at random (half the time, or with probability) | `s("hh*16?0.1")`         |
| `a \| b`       | pick one alternative at random each cycle                          | `s("[bd \| cp] sd")`     |
| `a(3,8)`       | Euclidean rhythm: 3 hits spread over 8 steps, `(3,8,2)` rotates    | `s("rim(5,16)")`         |
| `a:2`          | attach a value: the sample number (`bd:2`), a scale's root         | `s("bd:2 sd:1")`         |
| `0 .. 3`       | a numeric range, expanded into steps                               | `n("0 .. 7")`            |
| `{a b, c d e}` | polymeter: every layer steps at the rate of the first              | `n("{0 2 4, 7 9}")`      |
| `{a b c}%4`    | polymeter with four steps per cycle                                | `n("{0 2 4}%4")`         |

Factors and Euclid arguments can be patterns themselves (`"hh*<4 8>"`, `"bd(<3 5>,8)"`).
Note names are letters with an optional `#`/`b` and octave (`c4`, `F#2`, `eb3`; octave 3
when omitted). Hover a pattern in the editor to see what each cycle plays.

## Functions

Every function is a method (`s("bd sd").fast(2)`) and a global that takes the pattern last
(`fast(2, s("bd sd"))`). Called without the pattern, a global returns a function, so
`.lastOf(4, rev)` and `.every(3, fast(2))` work.

**Building patterns**

| Function                                  | Does                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| `seq(a, b, …)`                            | items in one cycle, like `"a b"`                              |
| `cat(a, b, …)`                            | one item per cycle, like `"<a b>"`                            |
| `stack(a, b, …)`                          | items together, like `"a, b"`                                 |
| `arrange([4, a], [8, b], …)`              | sections of so many cycles each, then round again             |
| `timecat([3, a], [1, b])`, `polymeter(…)` | one cycle split by weight; steps aligned across patterns      |
| `run(8)`, `pure(x)`, `silence`            | `0 1 … 7`; one event per cycle; nothing                       |
| `sine saw tri square cosine isaw`         | continuous signals from 0 to 1 over a cycle; `.range(lo, hi)` |

**Time**

| Function                                                 | Does                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `fast(n)`, `slow(n)`, `hurry(n)`                         | speed up, slow down (`hurry` also raises the sample speed)   |
| `early(t)`, `late(t)`, `off(t, fn)`                      | shift in cycles; `off` adds a shifted, changed copy          |
| `ply(n)`, `segment(n)`                                   | repeat each event n times; sample a signal n times per cycle |
| `rev()`, `palindrome()`, `iter(n)`                       | reverse each cycle; every other cycle; rotate each cycle     |
| `swingBy(x, n)`, `swing(n)`                              | delay the second half of each of n slices by x of a slice    |
| `inside(n, fn)`, `outside(n, fn)`                        | apply a function at another time scale                       |
| `compress(a, b)`, `zoom(a, b)`, `linger(x)`, `ribbon(…)` | squeeze into, play part of, or repeat part of a cycle        |
| `chop(n)`, `striate(n)`, `slice(n, i)`, `splice(n, i)`   | cut samples into pieces (see Sampling)                       |

**Structure**

| Function                                    | Does                                                         |
| ------------------------------------------- | ------------------------------------------------------------ |
| `struct("x ~ x x")`                         | take the rhythm from another pattern                         |
| `mask("1 0 1 1")`                           | keep only the events where the mask is true                  |
| `euclid(3, 8)`, `euclidRot`, `euclidLegato` | Euclidean rhythms as functions                               |
| `brak()`, `press()`, `invert()`             | breakbeat shift every other cycle; play off the beat; invert |

**Conditions**

| Function                                          | Does                                                       |
| ------------------------------------------------- | ---------------------------------------------------------- |
| `every(n, fn)`, `firstOf(n, fn)`, `lastOf(n, fn)` | apply `fn` on the first (or last) of every n cycles        |
| `when("0 1", fn)`, `within(a, b, fn)`             | apply where a pattern is true; inside part of the cycle    |
| `chunk(n, fn)`, `chunkBack(n, fn)`                | apply to one quarter (n-th) of the cycle, moving each time |
| `pick([…])`, `inhabit({…})`, `squeeze(…)`         | choose between patterns with a pattern of names or indices |

**Randomness** (seeded: the same song always plays the same; `song({ seed })` changes it)

| Function                                                   | Does                                         |
| ---------------------------------------------------------- | -------------------------------------------- |
| `degradeBy(0.3)`, `degrade()`, `undegradeBy(x)`            | drop events at random                        |
| `sometimes(fn)`, `often`, `rarely`, `sometimesBy(0.3, fn)` | apply `fn` to some events                    |
| `someCyclesBy(0.3, fn)`, `someCycles(fn)`                  | apply `fn` to whole cycles                   |
| `rand`, `irand(8)`, `perlin`, `choose(a, b)`, `wchoose(…)` | random signals and choices                   |
| `shuffle(n)`, `scramble(n)`                                | play n slices of the cycle in a random order |

**Layering**

| Function                              | Does                                                 |
| ------------------------------------- | ---------------------------------------------------- |
| `superimpose(fn)`, `layer(f, g)`      | add a changed copy; play several transformations     |
| `off(1/8, fn)`                        | add a copy later in time                             |
| `echo(times, time, feedback)`, `stut` | repeat events, each quieter                          |
| `jux(fn)`, `juxBy(0.5, fn)`           | the pattern on the left, a changed copy on the right |

**Arithmetic**

| Function                                                | Does                                                |
| ------------------------------------------------------- | --------------------------------------------------- |
| `add(x)`, `sub`, `mul`, `div`, `mod`                    | numbers; `"0 7".add("<c2 g1>")` works on note names |
| `add(n(2))`, `add(note(12))`                            | change one control of a control pattern             |
| `range(lo, hi)`, `rangex(lo, hi)`, `round()`, `floor()` | map signals from 0–1 (linearly or exponentially)    |

**Harmony**

| Function                                          | Does                                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| `n("0 2 4").scale("C4:minor")`                    | scale degrees; any named scale (`major`, `dorian`, `C:pentatonic`)      |
| `scaleTranspose(2)`, `transpose(12)`              | move along the scale; by semitones                                      |
| `chord("<Dm7 G7 C^7>").voicing()`                 | chord symbols, voiced close together under an anchor (C5 by default)    |
| `anchor("g4")`, `mode("below")`, `dict("triads")` | where voicings sit; `below above root duck`; which voicing style        |
| `n("0 1 2 3").chord(changes).voicing()`           | pick notes of each chord by number, from the bottom of the voicing      |
| `chord(changes).rootNotes(2)`                     | each chord's bass note in octave 2 (the note after the slash in `D/F#`) |
| `arp("0 2 1 3")`                                  | step through the notes of a chord by index                              |

Chord symbols: a root and a quality such as `m`, `7`, `^7` (also `maj7`), `m7`, `m9`, `sus4`,
`add9`, `o` (dim), `h7` (half-diminished), `13`, and an optional bass note after a slash
(`D/F#`). Walzer also reads `Cmaj7`-style long names and `C3:m7` with the root's octave.

Voicings are built from the chord's tones by rule. `dict` picks the style: `ireal` (the
default: four voices, root, third, seventh and the written tensions, spread as open drop-2
voicings), `ireal-ext` (five voices, with an added ninth or other colour tone), `lefthand`
(rootless: third, fifth, seventh, ninth), `triads`, `guidetones` (third and seventh) and
`legacy` (four voices in close position). `.offset(k)` steps through a style's voicings;
`mode("root")` starts from the voicing with the root at the bottom.
Write the progression once, as a string, and give it to every part:

<!-- prettier-ignore -->
```js
setcpm(84 / 4);
const changes = "<Dm7 G7 C^7 Am7>";

keys: chord(changes).voicing().struct("x@3 x@3 x@2").s("keys").gain(0.06);
bass: n("0 ~ ~ 0 ~ 2 ~ 1").chord(changes).mode("root").anchor("a2").voicing()
  .s("bass").gain(0.15);
arp: n("0 1 2 3 2 1 2 3").chord(changes).anchor("e5").voicing().s("pluck").gain(0.05);
```

**Sampling**

| Function                               | Does                                                             |
| -------------------------------------- | ---------------------------------------------------------------- |
| `chop(4)`, `striate(4)`                | cut each sample into pieces played in turn                       |
| `slice(8, "0 3 2 7")`, `splice(8, …)`  | play chosen slices (`splice` also fits their speed to the step)  |
| `loopAt(2)`, `fit()`                   | stretch a sample to two cycles; to its event                     |
| `begin(0.25)`, `end(0.5)`, `speed(-1)` | play part of a sample; play it backwards                         |
| `samples('github:user/repo')`          | load a sample pack (in the editor, fetched when the track plays) |

A repository loaded with `samples('github:user/repo')` needs a sample map named
`strudel.json` at its root; `samples(url)` takes the URL of such a map.

`samples()` takes an options object as its last argument: `samples('github:user/repo',
{ overwrite: false })`, `samples({ bd: 'kick.wav' }, 'https://example.com/', { overwrite:
false })`. With `overwrite: true` the source's sounds replace Walzer's own of the same name
for that song (`bd`, `sd`, presets, bundled and on-demand sounds; synth waves such as
`sine` stay first). With `overwrite: false` they only add names Walzer does not have. The
default is `true`, except for packs without a permissive licence, which default to
`false`; the two Walzer knows of are Dirt-Samples and the drum machines pack
([below](#opt-in-packs-dirt-samples-and-drum-machines)).

Walzer cannot read the licence of a pack loaded by address, so such a pack defaults to
`overwrite: true`. To know which of its sounds replace Walzer's, the editor fetches its
sample map, uncached, once the code has rested for a second (`compileWithPacks` does the
same); an address that fails is not tried again for a minute. Until the map has arrived,
and when it cannot be fetched (the compiler then warns), the pack only fills gaps. Its
audio stays labelled as unknown licence: it is not cached, and exports of a song that uses
it warn.

## Sound controls

Controls set how each event sounds. They are methods (`.lpf(800)`) and globals
(`lpf("800 1200")`), and a value may be written as one string with colons:
`.delay(".3:.25:.5")` sets delay, delay time and feedback. Hover any control in the editor
for its range, default and aliases.

| Group            | Controls                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------- |
| Source           | `s` (`sound`), `n`, `note`, `freq`, `bank`, `unison`, `detune`, `spread`, `pw`, `partials`    |
| Level            | `gain` (default 0.8), `velocity`, `postgain`, `clip` (`legato`), `duration`                   |
| Envelope         | `attack`, `decay`, `sustain`, `release`, `adsr(".01:.2:.5:.3")`                               |
| Pitch            | `speed`, `transpose`, `vib("5:0.2")`, `penv`, `fm`/`fmh` (FM index and ratio), `accelerate`   |
| Filters          | `lpf`/`cutoff`, `lpq`, `hpf`, `hpq`, `bpf`, `bpq`, `lpenv`, `lpattack` … `lprelease`, `vowel` |
| Shaping          | `shape`, `distort`, `crush`, `coarse`, `tremolo`, `phaser`, `compressor`                      |
| Space            | `pan` (0 left, 1 right), `orbit`, `jux`                                                       |
| Delay and reverb | `delay`, `delaytime`, `delayfeedback`, `room`, `size` (`roomsize`), `roomlp`, `roomfade`      |
| Samples          | `begin`, `end`, `loop`, `cut`, `unit`, `loopBegin`, `loopEnd`                                 |

Delay and reverb are shared per orbit: tracks on the same orbit share one
delay line and one room, so give them the same `size`, or put a track with a different room on
its own `.orbit(2)`. `all((x) => x.size(3))` sets one hall for every track.

## Sounds

Bundled with Walzer, so they play offline and can ship in apps and games:

| Sounds                                                                                                                     | What they are                                    | License   |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------- |
| `sine`, `triangle`, `sawtooth`, `square`, `pulse`, `supersaw`, `user`, `white`, `pink`, `brown`, `z_*`                     | synthesizers (a note without `s` plays triangle) | MIT       |
| `keys`, `bell`, `bass`, `sub`, `lead`, `pluck`, `pad`, `kickSynth`, `snareSynth`, `hatSynth`, `clap`                       | Walzer's synth presets: a wave with its envelope | MIT       |
| `bd`, `sd`, `hh`, `oh`, `cp`, `rim`, `cr`, `rd`, `lt`, `mt`, `ht`, `cb`, `sh`, `tb`, `misc`, `pulseKick`                   | the default drum kit (uzu-drumkit), `bd:3` etc.  | Unlicense |
| `kick`, `kick808`, `kickSoft`, `snare`, `snareSoft`, `snareElectronic`, `hat`, `openhat`, `crash`, `tom`, `snap`, `swoosh` | drum and transition recordings (Sonic Pi)        | CC0       |
| `grand` (also `piano`), `tubularBells`, `timpani`, `timpaniRoll`, `gong`, `cymbalSwell`, `bassDrum`                        | a Kawai grand and orchestral percussion (VCSL)   | CC0       |
| `vibraphone`, `harp`, `marimba`, `kalimba_tanzania`                                                                        | tuned percussion and a concert harp (VCSL)       | CC0       |
| `voxAh`, `voxOh`, `voxEh`, `voxOo`                                                                                         | one singer's held syllables, tuned to the note   | CC0       |
| `warmPad`, `brassChord`, `brassLead`                                                                                       | FluidR3 soundfont instruments                    | MIT       |
| `kalimba`, `glass`, `shaker`, `rimclick`                                                                                   | made for Walzer                                  | MIT       |

Fetched on demand when a track names them (the editor loads them; a native build has only what
you give it):

| Sounds                                                   | From                               | License                   |
| -------------------------------------------------------- | ---------------------------------- | ------------------------- |
| `gm_*` (`gm_flute`, `gm_epiano1`, `gm_acoustic_bass`, …) | FluidR3 General MIDI soundfonts    | MIT                       |
| VCSL instruments (`glockenspiel`, `sax`, `flute`, …)     | Versilian Community Sample Library | CC0                       |
| anything loaded with `samples(...)`                      | the URL or repository it names     | whatever that source says |

Pitched samples play their recorded pitch without a note and follow `note()` against their
root. Recordings ring to their natural end unless `clip`, `release` or `loop` cuts them. An
unknown name warns (`Unknown sound "nope"; it plays as a sine.`). See
[LICENSING.md](LICENSING.md) for where each sound comes from.

### Opt-in packs: Dirt-Samples and drum machines

Dirt-Samples (`jvbass`, `arpy`, `casio`, `breaks165`, …) and the drum machines pack
(`.bank()` with a machine name) have no verified licence. Walzer never bundles or caches
them; they play only when a song opts in with:

```text
samples('github:tidalcycles/dirt-samples'); // no overall licence (some folders have their own terms): fetched at runtime, do not ship
samples('github:geikha/tidal-drum-machines'); // no licence published: fetched at runtime, do not ship
```

Both default to `overwrite: false` (they only add names Walzer does not have unless you pass
`{ overwrite: true }`). Without the opt-in line, a Dirt-Samples name warns and plays a sine
and a bank's events are dropped; when you paste code that needs one, the editor adds the
line for you. Do not ship songs or exports that use them. See
[LICENSING.md](LICENSING.md#sounds-loaded-on-demand) for the full rules.

## Walzer extras

**Named tracks and intensity.** A game or app sets an intensity from 0 to 1 while the song
plays. `.intensity(0.5)` makes a track join once the intensity reaches 0.5; tracks without one
always play. Layers stay in time while silent and fade in and out smoothly. The same can be
written in `song()`, whose second argument lists tracks by name and groups them under numeric
thresholds:

<!-- prettier-ignore -->
```js
setcpm(132 / 4);
const pad = chord("<Em7 C^7>").voicing().s("pad").gain(0.03);
const kick = s("bd ~ bd ~");
const snare = s("~ sd ~ [sd sd]").gain(0.5);
const lead = n("7 [9 11] 12 ~").scale("E4:minor").s("lead").gain(0.05);

song({ title: "Encounter", bars: 4 }, { pad, 0.35: { kick, snare }, 0.75: { lead } });
```

**Sections.** `.during("0-8 16-24")` plays a track only in those bars of the loop (counted from
0, end excluded; fractions work). The track keeps its phase across the gaps, so its
`<…>` alternations stay aligned to song bars, and notes and echoes ring through a break.
Several tracks can share windows through a constant: `const groove = "2-8 10-16"`. A later `.during()`
replaces an earlier one. For sections that change what a track plays, use `arrange()`.

**Song settings.** `song(options)` or `song(options, tracks)`, once per song:

| Option   | Meaning                                                            |
| -------- | ------------------------------------------------------------------ |
| `title`  | shown in the editor and stored in the score                        |
| `bpm`    | beats per minute, four beats per bar (or `cpm`, cycles per minute) |
| `bars`   | loop length in bars; without it the length is detected             |
| `seed`   | seed of every random choice (default 1)                            |
| `loop`   | `false` plays the song once and then `tail` seconds (0–15)         |
| `master` | the output stage, below                                            |

`master` takes `gain` (default 1, up to 4), `dc` (a high-pass at 5 Hz, 0 turns it off),
`limiter` (`"soft"`, `"hard"` or `"none"`), `ceiling` (dBFS) and an optional `compressor`
with `threshold`, `ratio`, `knee`, `attack`, `release` and `makeup`. For a plain
output without that processing, use `master: { gain: 1, dc: 0, limiter: "none" }`.

**Ducking.** `.duck(amount, release)` dips a track under the kick drums (`bd`, `kick…`, or a
track named `kick`), for the pumping of house and trance bass and pads: `.duck(0.5, 0.2)`
lowers it by half and recovers over 0.2 seconds.

Walzer's older spellings still work where they map cleanly: `.sound()` for `s`, `.gate(x)`
for `clip`, `.reverb(send, { size, lowpass })` for `room`/`size`/`roomlp`, and
`.delay(mix, time, feedback)`.

## Labels or a module

A song can be written in two styles that play the same. In the **label style** above
each labeled line is a track. It needs the editor (or `evaluate()`) to run, since
a label is not a variable in JavaScript and a quoted string is a pattern only to Walzer's
transpiler. The **module style** is plain JavaScript that runs wherever `walzerjs` is installed:
the tracks are constants, `song()` lists them under their intensity, and the module exports
the song.

<!-- prettier-ignore -->
```js
import { chord, note, s, setcpm, song } from "walzerjs";

setcpm(104 / 4);

const kick = s("bd*4");
const bass = note("c2 ~ g1 ~").s("bass").gain(0.2).duck(0.4);
const keys = chord("<Cm7 Ab^7>").voicing().s("keys").gain(0.06).room(0.3)
  .during("2-4 6-8");

export default song({ title: "Eight bars", bars: 8 }, { kick, bass, 0.5: { keys } });
```

The **Labels / Module** switch above the editor converts between the two as one undoable
edit; the module style also plays and edits in the editor. Converting changes only what
differs: labels become constants, a trailing `.intensity(n)` becomes a group of `song()`, the
names the code uses are imported, and a string that a method is called on is parsed with
`m()` (`m("0 7").add(…)`). Comments and all other code stay as they are, and converting back
gives the original code. In the editor the lanes follow the order of the code in both styles,
so converting changes neither the lanes nor their colors. A label that names something the
code also uses gets a constant with another name (`note: note(…)` becomes
`const noteTrack = note(…)` and `{ note: noteTrack }`). Code that
`song()` does not list by name, such as `song({}, tracks)`, cannot be converted.

The same conversion is available as functions: `toModule(code)`, `toLabels(code)` and
`codeStyle(code)`. Tempo, `samples()`, `all()` and the other song-wide calls apply to the
next `song()` in a module, which starts the one after it afresh.

## Playing a song in an app

`play()` loads a song's samples and starts it through the Rust engine in an AudioWorklet,
looping seamlessly. Call it from a click or key handler: browsers start sound only after the
user has interacted with the page.

```ts
import { play } from "walzerjs";
import song from "./my-song.music.js";

startButton.onclick = async () => {
  const player = await play(song, { intensity: 0.3, base: "/walzer/" });
  player.setIntensity(0.9); // its song() intensity groups fade in, in time
};
```

A song is what `song()` returns, the code of a song as a string (either style; it runs with
`new Function`, so pass only code you trust), a `compileProgram()` result, or a score with
its samples packed in (the editor's **JSON** export, parsed). For a player that loads first
and starts later, use the class:

| `Player`                     | What it does                                                             |
| ---------------------------- | ------------------------------------------------------------------------ |
| `new Player(options)`        | makes the player (and its AudioContext, unless one is given)             |
| `load(song)`                 | compiles the song if needed, fetches and decodes its samples             |
| `play(from = 0)`             | starts at `from` seconds within the loop                                 |
| `pause()`, `resume()`        | holds and continues playback                                             |
| `seek(seconds)`              | jumps within the loop; echoes and held notes there sound at once         |
| `setIntensity(0..1)`         | which `.intensity()` layers play; they fade in and out smoothly          |
| `setTrackLevel(name, level)` | one track at `level` (1 as written, 0 silent; `undefined` restores)      |
| `update(song)`               | replaces the song at the next bar, without stopping                      |
| `position()`, `loops()`      | seconds within the loop, completed passes                                |
| `ended()`, `analyser()`      | whether a one-shot finished; the Web Audio `AnalyserNode`                |
| `warnings`, `missing`        | compiler warnings; sounds that failed to load (their notes are left out) |
| `dispose()`                  | stops and frees the engine (and closes the context it made)              |

Options: `base`, `audio` and `cache` (where samples come from and are kept, below), `context`
(an AudioContext of the app's), `output` (the node the music goes to; by default the
speakers), `intensity` (default 0.7) and `onProgress` (sample loading).
`play(song, options)` takes the same options plus `from`.

`base` is where Walzer's `public/` folder is served: the engine (`engine/worklet.js`,
`engine/music-engine.wasm`). By default it is the package's own `public/` folder next to the
module, which a dev server reaches; for a production build, copy `public/engine/` into the
app's static files and point `base` at it. Ship `LICENSE` and `public/THIRD_PARTY_NOTICES.txt`
with `public/engine/`: the WASM engine contains the ZzFX port (MIT), and the notice file holds its license text and the engine's crates' notices.

The samples are not part of the package. They are fetched from
Walzer's repository, pinned to a commit (`AUDIO_URL`, exported): the files live in
`public/audio/` there, and a pinned URL always serves the same bytes. Set `audio` to a folder
of your own (a copy of `public/audio/`, e.g. `audio: base + "audio/"`) to serve them
yourself. While the repository is private, those URLs answer only to its members; serve
the samples yourself until it is public. Other packs (VCSL, soundfonts, and the opt-in
Dirt-Samples and drum machines) load from their own URLs. [embed.html](../embed.html) is a page that plays a
song this way.

The name lists of those packs (which files FluidR3, VCSL, Dirt-Samples and the drum machines
hold, about 300 kB) load on demand too. A song that names none of them never fetches them;
one that does compiles once, loads the lists it needs and compiles again. `Player` does this
itself. To compile without the player, use `compileWithPacks(() => compileProgram(program))`,
or call `loadSamplePacks()` once up front; `compileProgram` alone reports the lists it was
missing in `CompileResult.needs` and plays those sounds as sines.

The player fetches only the files a song uses, when it loads that song: about 0.5–8 MB of
lossless FLAC for the examples, 20 MB for all bundled sounds. It keeps them in
Cache Storage (`cache`, default `"walzer-samples"`; `false` turns it off), so a second visit
loads none of those files again: bundled files are versioned by their content hash and packs
by a pinned commit, so a stored copy is never stale. Audio without a verified licence
(Dirt-Samples, the drum machines pack and other `samples()` sources) is not written to that
cache and is requested with `no-store`, so it is fetched again on each visit.

The editor starts playing as soon as the sounds of the first four seconds have arrived; the
others join at a bar line once they are in. Its dev server serves `public/audio/` itself. A
production build fetches from `AUDIO_URL` and leaves the samples out of `dist/` (3 MB
instead of 23 MB); `VITE_WALZER_AUDIO=local npm run build` ships them with it (needed while
the repository is private), and `VITE_WALZER_AUDIO=<folder URL>` fetches from another copy.

After adding or changing samples: commit and push them, then run
`node scripts/pin-audio.mjs` to move the pin (`tests/audio-url.test.ts` fails until then).

## Pasting code from elsewhere (experimental)

Functions and controls not used in Walzer's own songs and docs are kept for pasted Strudel
code. They are experimental: they may behave differently, change or be removed, and pasted
code is not guaranteed to work.

Walzer reads the forms that code written for the Strudel REPL uses: `$:` and named
blocks, `setcps`/`setcpm`, `samples(...)`, `await`, `register`, `all` and a final
`stack(...)`. Pasted code that needs Dirt-Samples or drum machines gets the opt-in line
added automatically ([opt-in packs](#opt-in-packs-dirt-samples-and-drum-machines)).

- **Ignored without an error:** live-coding visuals, external outputs (MIDI, OSC, Hydra, etc.) and live inputs (mouse, keyboard, gamepad, sliders).
- **Known differences:** songs loop over a finite length (auto-detected up to 64 bars, or set with `song({ bars })`) rather than running forever; random values, reverb tails and chord voicings are Walzer's own (deterministic and repeating with the loop).

## Agent workflow

1. Start from an example in [`examples/`](../examples/) or the song above. Keep one track per
   label, comment what each part does, and write the chords once.
2. Compile and read the result. `evaluate` runs the code; `compileProgram` returns the Score
   v2 JSON and its warnings:

   ```ts
   import { evaluate } from "./src/pattern/evaluate.ts";
   import { compileProgram, validateScore } from "./src/score/index.ts";

   const program = evaluate(source); // throws EvaluationError with line and column
   const { score, warnings } = compileProgram(program);
   console.log(score.cycles, score.events.length, program.warnings, warnings);
   console.log(validateScore(score)); // [] when valid
   ```

   Check the loop length (`score.cycles`), the event count per track and that there are no
   warnings (unknown sounds, tracks that do not repeat, missing bank sounds).

3. Render and listen: `npm run render -- song.music.js --wasm` writes a WAV to `artifacts/`;
   add `--intensity=0.2` or `--intensity=0.95` for other layers. The native renderer
   (`npm run native:build`, then `target/release/music-render score.json out.wav 48000 0.7
public/audio --loops 2`) renders a score for several loops, so the wrap can be checked.
4. Check the levels (no clipping, an RMS like the examples') and that the loop wrap has no gap
   or click. Keep the seed when comparing versions.

Compilation is deterministic for a given source and seed; avoid `Math.random()` and
`Date.now()` in songs. The editor runs songs sandboxed; `evaluate()` in Node.js is not a
sandbox, so run only trusted code there.

## Limits

A loop is at most 1024 bars and 2048 seconds, with up to 32 tracks, 16 orbits and 100,000
events; detected loops are at most 64 bars. A score may use 16 different reverbs with at most
40 seconds of room size between them. Sources are limited to 100,000 characters. Tempo is
20–999 bpm.
