// The sound methods of a part: `.gain(0.5)`, `.lpf(800, 4)`, `.adsr(0.01, 0.2, 0.5, 0.3)`.
//
// Each method sets one or more parameters of the score (src/score/types.ts, `p` of an
// event, or the bus an event plays into); the arguments fill the parameters in order.
// Most methods carry the parameter's own name. The engine reads many more parameters than
// have a method: `.set({ squiz: 2 })` reaches any of them (src/score/controls.ts lists them).

/** Method name and the score parameters its arguments set, in order. */
const TABLE = `
sound        sound
variant      variant
bank         bank
gain         gain
velocity     velocity
postgain     postgain
pan          pan
adsr         attack decay sustain release
attack       attack
decay        decay
sustain      sustain
release      release
hold         hold
transient    transient
unison       unison
detune       detune
spread       spread
pw           pw pwrate pwsweep
pwrate       pwrate
pwsweep      pwsweep
noise        noise
partials     partials
phases       phases
fm           fmi fmh
fmh          fmh
fmattack     fmattack
fmdecay      fmdecay
fmsustain    fmsustain
fmrelease    fmrelease
fmenv        fmenv
fmwave       fmwave
speed        speed
accelerate   accelerate
penv         penv
pattack      pattack
pdecay       pdecay
psustain     psustain
prelease     prelease
pcurve       pcurve
panchor      panchor
vib          vib vibmod
vibmod       vibmod
lpf          cutoff resonance lpenv
lpq          resonance
hpf          hcutoff hresonance hpenv
hpq          hresonance
bpf          bandf bandq bpenv
bpq          bandq
ftype        ftype
drive        drive
fanchor      fanchor
lpenv        lpenv
lpattack     lpattack
lpdecay      lpdecay
lpsustain    lpsustain
lprelease    lprelease
hpenv        hpenv
hpattack     hpattack
hpdecay      hpdecay
hpsustain    hpsustain
hprelease    hprelease
bpenv        bpenv
bpattack     bpattack
bpdecay      bpdecay
bpsustain    bpsustain
bprelease    bprelease
lprate       lprate
lpsync       lpsync
lpdepth      lpdepth
vowel        vowel
djf          djf
crush        crush
coarse       coarse
shape        shape shapevol
distort      distort distortvol distorttype
triode       triode
krush        krush
kcutoff      kcutoff
phaser       phaserrate phaserdepth phasercenter phasersweep
phaserdepth  phaserdepth
phasercenter phasercenter
phasersweep  phasersweep
tremolo      tremolo tremolodepth tremoloskew tremolophase
tremolosync  tremolosync
tremolodepth tremolodepth
chorus       chorus
begin        begin
end          end
loop         loop
loopBegin    loopBegin
loopEnd      loopEnd
cut          cut
gate         clip
bus          orbit
dry          dry
delay        delay delaytime delayfeedback
delaytime    delaytime
delayfeedback delayfeedback
delaysync    delaysync
room         room roomsize
roomsize     roomsize
roomfade     roomfade
roomlp       roomlp
roomdim      roomdim
roompredelay roompredelay
`;

/** The parameters each sound method sets, in argument order. */
export const SOUND_METHODS: ReadonlyMap<string, readonly string[]> = new Map(
  TABLE.trim()
    .split("\n")
    .map((line) => {
      const [name = "", ...keys] = line.trim().split(/\s+/);
      return [name, keys] as const;
    }),
);

/** The names of the sound methods. */
export type SoundMethod =
  | "sound"
  | "variant"
  | "bank"
  | "gain"
  | "velocity"
  | "postgain"
  | "pan"
  | "adsr"
  | "attack"
  | "decay"
  | "sustain"
  | "release"
  | "hold"
  | "transient"
  | "unison"
  | "detune"
  | "spread"
  | "pw"
  | "pwrate"
  | "pwsweep"
  | "noise"
  | "partials"
  | "phases"
  | "fm"
  | "fmh"
  | "fmattack"
  | "fmdecay"
  | "fmsustain"
  | "fmrelease"
  | "fmenv"
  | "fmwave"
  | "speed"
  | "accelerate"
  | "penv"
  | "pattack"
  | "pdecay"
  | "psustain"
  | "prelease"
  | "pcurve"
  | "panchor"
  | "vib"
  | "vibmod"
  | "lpf"
  | "lpq"
  | "hpf"
  | "hpq"
  | "bpf"
  | "bpq"
  | "ftype"
  | "drive"
  | "fanchor"
  | "lpenv"
  | "lpattack"
  | "lpdecay"
  | "lpsustain"
  | "lprelease"
  | "hpenv"
  | "hpattack"
  | "hpdecay"
  | "hpsustain"
  | "hprelease"
  | "bpenv"
  | "bpattack"
  | "bpdecay"
  | "bpsustain"
  | "bprelease"
  | "lprate"
  | "lpsync"
  | "lpdepth"
  | "vowel"
  | "djf"
  | "crush"
  | "coarse"
  | "shape"
  | "distort"
  | "triode"
  | "krush"
  | "kcutoff"
  | "phaser"
  | "phaserdepth"
  | "phasercenter"
  | "phasersweep"
  | "tremolo"
  | "tremolosync"
  | "tremolodepth"
  | "chorus"
  | "begin"
  | "end"
  | "loop"
  | "loopBegin"
  | "loopEnd"
  | "cut"
  | "gate"
  | "bus"
  | "dry"
  | "delay"
  | "delaytime"
  | "delayfeedback"
  | "delaysync"
  | "room"
  | "roomsize"
  | "roomfade"
  | "roomlp"
  | "roomdim"
  | "roompredelay";
