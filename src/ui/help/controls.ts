// One-line help for every sound method of a part (src/core/controls.ts), by method name.
// Rows are `name | arguments | value | what it does`: the arguments as written, and the
// unit or range of the first one (the editor makes a slider from it).
// tests/help.test.ts checks that every sound method has a row.

export interface ControlHelp {
  name: string;
  /** The arguments as written between the parentheses. */
  args: string;
  /** What the first argument takes: a unit, a range or an example. */
  value: string;
  info: string;
  section: string;
}

const SECTIONS: [string, string][] = [
  [
    "Sound source",
    `
sound | "sawtooth" | name | The sound a part plays: a synth wave (sawtooth, supersaw, pulse), a sample set (kick, hh, grand) or a preset; "hh:3" picks variant 3.
variant | number | number | Which sample of a set plays, counted from 0 and wrapping round; the same as "hh:3" in a string.
bank | "name" | name | Takes the sound from a bank of a loaded sample map: sound("bd").bank("name") plays name_bd.
unison | voices | voices | How many voices a supersaw stacks (5 by default).
detune | semitones | semitones | How far the stacked voices of a supersaw spread in pitch.
spread | amount | 0–1 | Stereo width of the stacked voices: 0 mono, 1 fully apart.
pw | width, rate, sweep | 0–1 | Pulse width of the pulse wave (0.5 is a square); then the speed and depth of its wobble.
pwrate | hz | Hz | Speed of the pulse width's wobble.
pwsweep | depth | 0–1 | Depth of the pulse width's wobble.
noise | amount | 0–1 | Mixes noise into a synth's oscillator.
partials | [1, 0.5, 0.25] | list | The level of each harmonic, fundamental first; builds the wave of sound("user").
phases | [0, 0.25] | list | The start phase of each harmonic.
`,
  ],
  [
    "Level and envelope",
    `
gain | level | 0–1.5 | The level of each note (0.8 by default), before the filters; the timeline slider edits it.
velocity | amount | 0–1 | How hard a note is played; multiplies gain. A string gives each step its own: "1 .6 .8 .6".
postgain | level | ≥ 0 | The level after all of a note's effects.
adsr | attack, decay, sustain, release | seconds | The volume envelope in one call: times in seconds, sustain as a level from 0 to 1.
attack | seconds | seconds | Time for a note to reach full level.
decay | seconds | seconds | Time from full level down to the sustain level.
sustain | level | 0–1 | The level a note holds until it ends.
release | seconds | seconds | Time for a note to fade out after it ends.
hold | seconds | seconds | Time held between attack and release.
transient | amount | −1–1 | Emphasis of the attack; [attack, sustain] also shapes what follows it, each from −1 to 1.
gate | factor | factor | Note length relative to its step: 0.5 is staccato, 1.5 overlaps the next note. Samples are cut to it.
`,
  ],
  [
    "Pitch",
    `
speed | ratio | ratio | Sample playback speed: 2 is an octave up and twice as fast, −1 plays backwards.
accelerate | amount | ± | Glides the pitch up or down while the note plays.
penv | semitones | semitones | Depth of the pitch envelope; negative sweeps down.
pattack | seconds | seconds | Attack of the pitch envelope.
pdecay | seconds | seconds | Decay of the pitch envelope.
psustain | level | 0–1 | Sustain level of the pitch envelope.
prelease | seconds | seconds | Release of the pitch envelope.
pcurve | 0 or 1 | 0 or 1 | Pitch envelope curve: 0 linear, 1 exponential (punchy, for kicks).
panchor | amount | 0–1 | Where the pitch envelope sits around the note.
vib | hz, depth | Hz | Vibrato: its speed, then its depth in semitones.
vibmod | semitones | semitones | Vibrato depth, up and down around the note (0.5 by default).
`,
  ],
  [
    "Filters",
    `
lpf | hz, resonance, envelope | Hz | Low-pass filter: removes the highs above this frequency. Then its resonance and the depth of its envelope.
lpq | resonance | 0–50 | Low-pass resonance: a peak at the cutoff, in dB.
hpf | hz, resonance, envelope | Hz | High-pass filter: removes the lows below this frequency.
hpq | resonance | 0–50 | High-pass resonance, in dB at the cutoff.
bpf | hz, narrowness, envelope | Hz | Band-pass filter: keeps the frequencies around this one.
bpq | narrowness | ≥ 0 | Band-pass width: higher is narrower.
ftype | "ladder" | name | The low-pass filter's type: 12db, 24db or ladder.
drive | amount | ≥ 0 | Overdrive inside the ladder filter.
fanchor | amount | 0–1 | Where the filter envelopes sweep: 0 up from the cutoff, 1 down to it.
lpenv | octaves | octaves | Depth of the low-pass envelope, in octaves above the cutoff.
lpattack | seconds | seconds | Attack of the low-pass envelope.
lpdecay | seconds | seconds | Decay of the low-pass envelope.
lpsustain | level | 0–1 | Sustain of the low-pass envelope.
lprelease | seconds | seconds | Release of the low-pass envelope.
hpenv | octaves | octaves | Depth of the high-pass envelope.
hpattack | seconds | seconds | Attack of the high-pass envelope.
hpdecay | seconds | seconds | Decay of the high-pass envelope.
hpsustain | level | 0–1 | Sustain of the high-pass envelope.
hprelease | seconds | seconds | Release of the high-pass envelope.
bpenv | octaves | octaves | Depth of the band-pass envelope.
bpattack | seconds | seconds | Attack of the band-pass envelope.
bpdecay | seconds | seconds | Decay of the band-pass envelope.
bpsustain | level | 0–1 | Sustain of the band-pass envelope.
bprelease | seconds | seconds | Release of the band-pass envelope.
lprate | hz | Hz | Speed of a wobble of the low-pass cutoff.
lpsync | rounds | ≥ 0 | Rounds of the low-pass wobble per bar, instead of a speed in Hz.
lpdepth | depth | depth | Depth of the low-pass wobble.
vowel | "a" | name | A formant filter that makes the sound speak a vowel: a e i o u and more.
djf | amount | 0–1 | DJ filter: below 0.5 a closing low-pass, above 0.5 an opening high-pass.
`,
  ],
  [
    "Distortion",
    `
crush | bits | 1–16 | Bit crusher: fewer bits is harsher.
coarse | factor | ≥ 1 | Fake down-sampling: keeps every n-th sample.
shape | amount, level | 0–1 | Waveshaping: boosts the quiet parts towards full level. Then the level after it.
distort | amount, level, "curve" | 0–10 | Distortion: its amount, the level after it, and the curve (scurve, soft, hard, cubic, diode, asym, fold, sinefold, chebyshev).
triode | amount | ≥ 0 | Tube-like distortion.
krush | amount | 0–1 | Crunchy distortion with its own filter.
kcutoff | hz | Hz | Cutoff of the krush filter.
`,
  ],
  [
    "Modulation",
    `
fm | amount, ratio | ≥ 0 | Frequency modulation: higher is brighter and more metallic. Then the modulator's frequency ratio.
fmh | ratio | ratio | Frequency ratio of the FM modulator; whole numbers sound harmonic.
fmattack | seconds | seconds | Attack of the FM envelope.
fmdecay | seconds | seconds | Decay of the FM envelope.
fmsustain | level | 0–1 | Sustain of the FM envelope.
fmrelease | seconds | seconds | Release of the FM envelope.
fmenv | "exp" | name | Shape of the FM envelope: lin or exp.
fmwave | "sine" | name | Waveform of the FM modulator.
phaser | hz, depth, center, sweep | Hz | Phaser: its speed, how strongly it colors the sound, and the center and width of its sweep in hertz.
phaserdepth | depth | 0–1 | How strongly the phaser colors the sound.
phasercenter | hz | Hz | Center frequency of the phaser sweep.
phasersweep | hz | Hz | Width of the phaser sweep.
tremolo | hz, depth, skew, phase | Hz | Tremolo: the level wobbles at this speed. Then its depth, the bend of its waveform and its phase.
tremolosync | rounds | ≥ 0 | Tremolo rounds per bar, instead of a speed in Hz.
tremolodepth | depth | 0–1 | Tremolo depth.
chorus | mix | 0–1 | Chorus mix.
`,
  ],
  [
    "Samples",
    `
begin | position | 0–1 | Starts the sample part way in.
end | position | 0–1 | Stops the sample before its end.
loop | 0 or 1 | 0 or 1 | Loops the sample while the note lasts.
loopBegin | position | 0–1 | Where the loop starts.
loopEnd | position | 0–1 | Where the loop ends.
cut | group | group | A new sound in the same group stops the one sounding (an open hat cut by a closed one).
`,
  ],
  [
    "Space",
    `
pan | position | 0–1 | Stereo position: 0 left, 0.5 center, 1 right.
bus | number | number | Which effect bus the part plays into; parts on one bus share its delay and reverb.
dry | level | 0–1 | Level of the dry sound on the bus.
delay | send, time, feedback | 0–1 | Send to the bus's echo. Then the time between echoes in seconds and how much of each comes back.
delaytime | seconds | seconds | Time between echoes.
delayfeedback | amount | 0–1 | How much of each echo comes back.
delaysync | bars | bars | Time between echoes in bars: 3 / 16 is a dotted eighth.
room | send, size | 0–1 | Send to the bus's reverb. Then the length of the reverb.
roomsize | size | 0–10 | Length of the reverb, in about seconds.
roomfade | seconds | seconds | How slowly the reverb tail swells in.
roomlp | hz | Hz | Low-pass at the start of the reverb tail.
roomdim | hz | Hz | Low-pass the reverb tail fades towards.
roompredelay | seconds | seconds | Delay before the reverb starts.
`,
  ],
];

function parse(): ControlHelp[] {
  const out: ControlHelp[] = [];
  for (const [section, table] of SECTIONS)
    for (const line of table.trim().split("\n")) {
      const [name = "", args = "", value = "", ...info] = line.split("|");
      out.push({
        name: name.trim(),
        args: args.trim(),
        value: value.trim(),
        info: info.join("|").trim(),
        section,
      });
    }
  return out;
}

export const CONTROL_HELP: readonly ControlHelp[] = parse();
