// One-line help for every control (sound parameter) of src/pattern/controls.ts, keyed by
// canonical name; aliases come from the library's own control table. Rows are
// `name | value | what it does`. Written for Walzer's control set;
// tests/help.test.ts checks that every control has a row.

export interface ControlHelp {
  name: string;
  /** The value it takes: a unit, a range or an example. */
  value: string;
  info: string;
  section: string;
}

const SECTIONS: [string, string][] = [
  [
    "Sound source",
    `
s | "bd sd" | The sound: a synth (sawtooth, supersaw), a sample set (bd, gm_piano) or a Walzer preset; "bd:3" also picks sample 3.
n | "0 2 4" | Which sample of a set (bd:n); after .scale() a scale degree, with .chord() a chord note by number.
bank | "name" | Prefixes the sound with a bank: s("bd").bank("name") plays name_bd from a sample map you load. The drum machines pack is opt-in: samples('github:geikha/tidal-drum-machines') (no licence published; not for shipping).
note | "c4 e4" or 60 | The pitch, as a note name (c4 is middle C) or a MIDI number.
freq | Hz | The pitch in hertz; wins over note.
octave | number | Accepted so pasted code runs; Walzer's notes do not use it.
midinote | MIDI | An absolute MIDI note.
up | semitones | Old name for a note offset in semitones.
unison | voices | How many voices a supersaw stacks (5 by default).
detune | semitones | How far the stacked voices of a supersaw spread in pitch.
spread | 0–1 | Stereo width of the stacked voices: 0 mono, 1 fully apart.
pw | 0–1 | Pulse width of the pulse wave: 0 is a square, higher is thinner.
pwrate | Hz | Speed of the pulse width's wobble.
pwsweep | 0–1 | Depth of the pulse width's wobble.
noise | 0–1 | Mixes noise into a synth's oscillator.
density | ≥ 0 | How often the crackle synth clicks.
partials | [1, 0.5, 0.25] | The level of each harmonic, fundamental first; builds the user wave.
phases | [0, 0.25] | The start phase of each harmonic.
byteBeatExpression | "t*(t>>8)" | The formula the bytebeat synth plays.
byteBeatStartTime | seconds | Where the bytebeat counter starts.
source | function | A custom Web Audio node; not supported in Walzer.
`,
  ],
  [
    "ZzFX synth",
    `
zrand | 0–1 | ZzFX: random variation of the sound.
curve | 1–3 | ZzFX: the shape of the oscillator.
slide | ± | Pitch slide up or down (ZzFX; also a SuperDirt synth parameter).
deltaSlide | ± | ZzFX: how the slide itself changes.
zmod | ≥ 0 | ZzFX: frequency-modulation speed.
zcrush | 0–1 | ZzFX: bit crushing.
zdelay | ≥ 0 | ZzFX: its small built-in delay.
pitchJump | ± | ZzFX: a pitch jump after pitchJumpTime.
pitchJumpTime | seconds | ZzFX: when the pitch jump happens.
lfo | ≥ 0 | ZzFX: repeats slide and pitch jump at this rate (also a SuperDirt synth parameter).
znoise | ≥ 0 | ZzFX: noise amount.
zzfx | [ … ] | All ZzFX parameters as one list.
`,
  ],
  [
    "Wavetables",
    `
wt | 0–1 | Which frame of a wt_ wavetable plays.
wtphaserand | 0–1 | Randomness of the wavetable's start phase.
warp | 0–1 | How much the wavetable's waveform is warped.
warpmode | "fold" | The warp algorithm (asym, bendp, sync, fold, pwm, …).
wtenv | 0–1 | Depth of the wavetable position envelope.
warpenv | 0–1 | Depth of the warp envelope.
wtattack | seconds | Attack of the wavetable position envelope.
wtdecay | seconds | Decay of the wavetable position envelope.
wtsustain | 0–1 | Sustain of the wavetable position envelope.
wtrelease | seconds | Release of the wavetable position envelope.
warpattack | seconds | Attack of the warp envelope.
warpdecay | seconds | Decay of the warp envelope.
warpsustain | 0–1 | Sustain of the warp envelope.
warprelease | seconds | Release of the warp envelope.
wtrate | Hz | Speed of the wavetable position LFO.
wtsync | cycles | Wavetable position LFO period in cycles.
wtdepth | 0–1 | Depth of the wavetable position LFO.
wtshape | index | Waveform of the wavetable position LFO.
wtskew | 0–1 | Skew of the wavetable position LFO.
wtdc | offset | Offset of the wavetable position LFO.
warprate | Hz | Speed of the warp LFO.
warpsync | cycles | Warp LFO period in cycles.
warpdepth | 0–1 | Depth of the warp LFO.
warpshape | index | Waveform of the warp LFO.
warpskew | 0–1 | Skew of the warp LFO.
warpdc | offset | Offset of the warp LFO.
`,
  ],
  [
    "Level and envelope",
    `
gain | 0–1.5 | The level of each note (0.8 by default), before the filters; the timeline slider edits it.
velocity | 0–1 | Multiplies gain; how hard a note is played.
postgain | ≥ 0 | The level after all of a note's effects; the timeline uses it for patterned gains.
amp | ≥ 0 | A linear level (0.4 by default).
attack | seconds | Time for a note to reach full level.
decay | seconds | Time from full level down to the sustain level.
sustain | 0–1 | The level a note holds until it ends.
release | seconds | Time for a note to fade out after it ends.
hold | seconds | Time held between attack and release.
compressor | dB | A compressor on each note, starting at this threshold (−100–0).
compressorRatio | 1–20 | How strongly the compressor reduces the level above its threshold.
compressorKnee | dB | How gently the compressor starts working.
compressorAttack | seconds | How fast the compressor reacts.
compressorRelease | seconds | How fast the compressor lets go.
transient | "-1:1" | Emphasis of the attack and of the sustain, each −1–1.
overgain | | Accepted for pasted code; no effect.
overshape | | Accepted for pasted code; no effect.
busgain | ≥ 0 | Level sent to an audio bus.
bus | number | Sends the note to a numbered bus.
`,
  ],
  [
    "Pitch",
    `
speed | ratio | Sample playback speed: 2 is an octave up and twice as fast, −1 plays backwards.
unit | "r" "c" "s" | How speed is read: as a rate, in cycles (speed 1 fills a cycle) or seconds.
accelerate | ± | Glides the pitch up or down while the note plays.
penv | semitones | Depth of the pitch envelope; negative sweeps down.
pattack | seconds | Attack of the pitch envelope.
pdecay | seconds | Decay of the pitch envelope.
psustain | 0–1 | Sustain level of the pitch envelope.
prelease | seconds | Release of the pitch envelope.
pcurve | 0 or 1 | Pitch envelope curve: 0 linear, 1 exponential (punchy, for kicks).
panchor | 0–1 | Where the pitch envelope sits around the note.
vib | Hz | Vibrato speed.
vibmod | semitones | Vibrato depth, up and down around the note (0.5 by default).
stretch | ≥ −4 | Shifts the pitch without changing the speed.
ctranspose | semitones | SuperDirt note model: chromatic transposition; ignored.
mtranspose | steps | SuperDirt note model: modal transposition; ignored.
harmonic | number | SuperDirt note model: harmonic number; ignored.
stepsPerOctave | number | SuperDirt note model: steps per octave; ignored.
octaveR | number | SuperDirt note model: octave ratio; ignored.
degree | number | SuperDirt note model: scale degree; ignored.
semitone | semitones | SuperDirt synth parameter (supersaw's second voice interval).
`,
  ],
  [
    "Filters",
    `
cutoff | Hz | Low-pass filter: removes the highs above this frequency.
resonance | 0–50 | Low-pass resonance: a peak at the cutoff, in dB.
hcutoff | Hz | High-pass filter: removes the lows below this frequency.
hresonance | 0–50 | High-pass resonance, in dB at the cutoff.
bandf | Hz | Band-pass filter: keeps the frequencies around this one.
bandq | ≥ 0 | Band-pass width: higher is narrower.
ftype | "12db" "ladder" "24db" | The low-pass filter's type.
drive | ≥ 0 | Overdrive inside the ladder filter.
fanchor | 0–1 | Where the filter envelopes sweep: 0 up from the cutoff, 1 down to it.
lpenv | octaves | Depth of the low-pass envelope, in octaves above the cutoff.
lpattack | seconds | Attack of the low-pass envelope.
lpdecay | seconds | Decay of the low-pass envelope.
lpsustain | 0–1 | Sustain of the low-pass envelope.
lprelease | seconds | Release of the low-pass envelope.
hpenv | octaves | Depth of the high-pass envelope.
hpattack | seconds | Attack of the high-pass envelope.
hpdecay | seconds | Decay of the high-pass envelope.
hpsustain | 0–1 | Sustain of the high-pass envelope.
hprelease | seconds | Release of the high-pass envelope.
bpenv | octaves | Depth of the band-pass envelope.
bpattack | seconds | Attack of the band-pass envelope.
bpdecay | seconds | Decay of the band-pass envelope.
bpsustain | 0–1 | Sustain of the band-pass envelope.
bprelease | seconds | Release of the band-pass envelope.
lprate | Hz | Speed of the low-pass LFO.
lpsync | cycles | Low-pass LFO period in cycles.
lpdepth | depth | Depth of the low-pass LFO.
lpdepthfrequency | Hz | Low-pass LFO depth in hertz.
lpshape | index | Waveform of the low-pass LFO.
lpskew | 0–1 | Skew of the low-pass LFO.
lpdc | offset | Offset of the low-pass LFO.
hprate | Hz | Speed of the high-pass LFO.
hpsync | cycles | High-pass LFO period in cycles.
hpdepth | depth | Depth of the high-pass LFO.
hpdepthfrequency | Hz | High-pass LFO depth in hertz.
hpshape | index | Waveform of the high-pass LFO.
hpskew | 0–1 | Skew of the high-pass LFO.
hpdc | offset | Offset of the high-pass LFO.
bprate | Hz | Speed of the band-pass LFO.
bpsync | cycles | Band-pass LFO period in cycles.
bpdepth | depth | Depth of the band-pass LFO.
bpdepthfrequency | Hz | Band-pass LFO depth in hertz.
bpshape | index | Waveform of the band-pass LFO.
bpskew | 0–1 | Skew of the band-pass LFO.
bpdc | offset | Offset of the band-pass LFO.
vowel | "a e i o u" | A formant filter that makes the sound speak a vowel.
djf | 0–1 | DJ filter: below 0.5 a closing low-pass, above 0.5 an opening high-pass.
lbrick | 0–1 | SuperDirt spectral brick-wall low-pass.
hbrick | 0–1 | SuperDirt spectral brick-wall high-pass.
`,
  ],
  [
    "Distortion",
    `
crush | bits 1–16 | Bit crusher: fewer bits is harsher.
coarse | ≥ 1 | Fake down-sampling: keeps every n-th sample.
shape | 0–1 | Waveshaping: boosts the quiet parts towards full level.
distort | 0–10 | Waveshaping distortion.
distortvol | ≥ 0 | Level after distort.
distorttype | "soft" | The distortion curve: scurve, soft, hard, cubic, diode, asym, fold, sinefold, chebyshev.
triode | ≥ 0 | SuperDirt: tube-like distortion.
krush | 0–1 | SuperDirt: crunchy distortion with its own filter.
kcutoff | Hz | Cutoff of the krush filter.
squiz | ≥ 1 | SuperDirt: raises the pitch by squeezing waveform pieces; try 2, 4, 8.
waveloss | 0–100 | SuperDirt: drops this percentage of waveform pieces.
mode | "below" | The voicing mode: below, above, duck or root.
octer | 0–1 | SuperDirt octaver: adds an octave up.
octersub | 0–1 | SuperDirt octaver: adds an octave down.
octersubsub | 0–1 | SuperDirt octaver: adds two octaves down.
`,
  ],
  [
    "Modulation",
    `
phaserrate | Hz | Phaser speed; turns the phaser on.
phaserdepth | 0–1 | How strongly the phaser colors the sound.
phasercenter | Hz | Center frequency of the phaser sweep.
phasersweep | Hz | Width of the phaser sweep.
tremolo | Hz | Tremolo speed: the level wobbles.
tremolosync | cycles | Tremolo speed in cycles.
tremolodepth | 0–1 | Tremolo depth.
tremoloskew | 0–1 | Bends the tremolo waveform.
tremolophase | cycles | Phase of the tremolo.
tremoloshape | "sine" | Tremolo waveform: tri, square, sine, saw, ramp.
ring | 0–1 | Ring modulation amount.
ringf | Hz | Ring modulator frequency.
ringdf | Hz | Slide of the ring modulator frequency over the note.
fshift | factor | Frequency shifter: moves every partial by fshift × fshiftnote Hz.
fshiftnote | Hz | The frequency shifter's step.
fshiftphase | radians | Phase of the frequency shifter.
chorus | 0–1 | Chorus mix.
leslie | 0–1 | Rotary speaker effect.
lrate | Hz | Rotary speaker speed: about 6.7 fast, 0.7 slow.
lsize | meters | Rotary speaker cabinet size.
comb | 0–1 | SuperDirt spectral comb filter.
smear | 0–1 | SuperDirt spectral smearing.
scram | 0–1 | SuperDirt spectral scrambling.
binshift | 0–1 | SuperDirt spectral bin shift.
real | −1–1 | SuperDirt spectral mapping, real part.
imag | −1–1 | SuperDirt spectral mapping, imaginary part.
enhance | 0–1 | SuperDirt spectral enhancer.
freeze | 0 or 1 | SuperDirt: holds the spectrum.
xsdelay | 0–1 | SuperDirt spectral delay.
tsdelay | 0–1 | SuperDirt spectral delay.
`,
  ],
  [
    "FM",
    `
fmi | ≥ 0 | Frequency modulation amount: higher is brighter and more metallic.
fmh | ratio | Frequency ratio of the modulator; whole numbers sound harmonic.
fmattack | seconds | Attack of the FM envelope.
fmdecay | seconds | Decay of the FM envelope.
fmsustain | 0–1 | Sustain of the FM envelope.
fmrelease | seconds | Release of the FM envelope.
fmenv | "lin" "exp" | Shape of the FM envelope.
fmwave | "sine" | Waveform of the modulator.
fmvelocity | | Accepted for pasted code; no documented effect.
`,
  ],
  [
    "Samples",
    `
begin | 0–1 | Starts the sample part way in.
end | 0–1 | Stops the sample before its end.
loop | 0 or 1 | Loops the sample while the note lasts.
loopBegin | 0–1 | Where the loop starts.
loopEnd | 0–1 | Where the loop ends.
cut | group | A new sound in the same group stops the one sounding (an open hat cut by a closed one).
clip | factor | Note length relative to its step; also cuts samples longer than that.
duration | cycles | Sets the note length in cycles.
`,
  ],
  [
    "Delay and reverb",
    `
orbit | number | Which effect bus the note joins; tracks on one orbit share delay and reverb.
dry | 0–1 | Level of the dry sound in the orbit.
delay | 0–1 | Send to the orbit's echo; ".5:.25:.8" also sets time and feedback.
delaytime | seconds | Time between echoes.
delayfeedback | 0–1 | How much of each echo comes back.
delaysync | cycles | Time between echoes in cycles.
lock | 0 or 1 | With 1, delaytime counts cycles.
room | 0–1 | Send to the orbit's reverb; ".5:4" also sets the size.
roomsize | 0–10 | Length of the reverb, in about seconds.
roomfade | seconds | How slowly the reverb tail swells in.
roomlp | Hz | Low-pass at the start of the reverb tail.
roomdim | Hz | Low-pass the reverb tail fades towards.
roompredelay | seconds | Delay before the reverb starts.
roomseed | number | Seed of the generated reverb.
roomtype | "generated" | The reverb: generated (decaying noise) or algorithmic.
ir | "name:2" | A sample used as the reverb's impulse response.
irbegin | 0–1 | Where in the impulse sample to start.
irspeed | ratio | Playback rate of the impulse sample.
duckorbit | orbit | Ducks the given orbit whenever this note starts (sidechain). Walzer's .duck(amount, release) ducks under the kick.
duckdepth | 0–1 | How far the ducked orbit drops.
duckattack | seconds | How fast the ducked orbit recovers.
duckonset | seconds | How fast the ducked orbit drops.
`,
  ],
  [
    "Stereo",
    `
pan | 0–1 | Stereo position: 0 left, 0.5 center, 1 right.
panspan | | SuperDirt multichannel panning; ignored.
pansplay | | SuperDirt multichannel panning; ignored.
panwidth | | SuperDirt multichannel panning; ignored.
panorient | | SuperDirt multichannel panning; ignored.
channel | | Output channel; ignored (Walzer plays stereo).
channels | | Output channels; ignored (Walzer plays stereo).
`,
  ],
  [
    "Tempo and timing",
    `
cps | cycles/s | The tempo as a control.
nudge | seconds | Shifts the note's start.
`,
  ],
  [
    "Chords",
    `
chord | "<Am7 D7 G^7>" | Chord symbols; .voicing() turns them into notes, or n() picks notes by number.
dictionary | "ireal" | The voicing style: ireal (open, four voices), ireal-ext (five), lefthand (rootless), triads, guidetones, legacy (close).
anchor | "c5" | The note voicings stay close to (c5 by default); a pattern makes it a top line.
offset | steps | Moves a voicing up by this many places among the style's voicings.
octaves | number | Range of voicings, in octaves.
`,
  ],
  [
    "Ignored (MIDI and visuals)",
    `
midichan | | MIDI output; ignored.
midicmd | | MIDI output; ignored.
midiport | | MIDI output; ignored.
midimap | | MIDI output; ignored.
midibend | | MIDI output; ignored.
miditouch | | MIDI output; ignored.
ccn | | MIDI controller number; ignored.
ccv | | MIDI controller value; ignored.
ctlNum | | MIDI controller; ignored.
nrpnn | | MIDI NRPN; ignored.
nrpv | | MIDI NRPN value; ignored.
progNum | | MIDI program change; ignored.
polyTouch | | MIDI aftertouch; ignored.
sysexid | | MIDI sysex; ignored.
sysexdata | | MIDI sysex; ignored.
songPtr | | MIDI song position; ignored.
expression | | MIDI expression; ignored.
sustainpedal | | MIDI sustain pedal; ignored.
color | | Visual color of an event; ignored.
label | | A label for visuals; ignored.
activeLabel | | A label for visuals; ignored.
analyze | | Visual analyser; ignored.
fft | | Visual analyser; ignored.
uid | | Metadata; ignored.
val | | Metadata; ignored.
frameRate | | Visuals; ignored.
frames | | Visuals; ignored.
hours | | Clock input; ignored.
minutes | | Clock input; ignored.
seconds | | Clock input; ignored.
`,
  ],
  [
    "Walzer",
    `
gate | factor | Walzer: note length relative to its step, the same as clip.
fadeTime | seconds | Walzer: fade-out time.
fadeInTime | seconds | Walzer: fade-in time.
rate | ratio | SuperDirt synth parameter (LFO rate of supersaw and friends).
voice | 0–1 | SuperDirt synth parameter (supersaw detune, superchip voice).
intensity | 0–1 | Walzer: the track joins once the intensity reaches this level.
`,
  ],
  [
    "Several controls at once",
    `
adsr | ".01:.2:.5:.3" | Sets attack, decay, sustain and release in one value.
ad | ".01:.2" | Sets attack and decay.
ar | ".01:.3" | Sets attack and release.
ds | ".2:.5" | Sets decay and sustain.
soft | "amount:level" | distort with the soft curve.
hard | "amount:level" | distort with the hard curve.
cubic | "amount:level" | distort with the cubic curve.
diode | "amount:level" | distort with the diode curve.
asym | "amount:level" | distort with the asymmetric curve.
fold | "amount:level" | distort with the wave-folding curve.
sinefold | "amount:level" | distort with the sine-folding curve.
chebyshev | "amount:level" | distort with the Chebyshev curve.
`,
  ],
];

function parse(): ControlHelp[] {
  const out: ControlHelp[] = [];
  for (const [section, table] of SECTIONS)
    for (const line of table.trim().split("\n")) {
      const [name = "", value = "", ...info] = line.split("|");
      out.push({
        name: name.trim(),
        value: value.trim(),
        info: info.join("|").trim(),
        section,
      });
    }
  return out;
}

export const CONTROL_HELP: readonly ControlHelp[] = parse();
