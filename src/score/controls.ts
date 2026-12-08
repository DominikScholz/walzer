// The parameters of Score v2 and how the score compiler treats each: what goes into an
// event's `p`, what becomes bus (orbit) state and what the compiler reads itself.

/** Bus settings: per-orbit state, set by events that send to that effect. */
export const DELAY_STATE = ["delaytime", "delayfeedback"] as const;
export const REVERB_STATE = [
  "roomsize",
  "roomfade",
  "roomlp",
  "roomdim",
  "roompredelay",
  "roomseed",
  "roomtype",
  "ir",
  "irbegin",
  "irspeed",
] as const;

/** Orbit defaults. `roomseed` defaults to the score seed. */
export const ORBIT_DEFAULTS: Record<string, number | string | undefined> = {
  delaytime: 0.25,
  delayfeedback: 0.5,
  roomsize: 2,
  roomfade: 0.1,
  roomlp: 15000,
  roomdim: 1000,
  roompredelay: 0,
  roomtype: "generated",
  irbegin: 0,
  irspeed: 1,
};

/** Parameters the compiler reads itself (source, timing, bus); never in `p`. */
export const CONSUMED = new Set([
  "sound",
  "variant",
  "bank",
  "irvariant",
  "note",
  "freq",
  "unit",
  "clip",
  "nudge",
  "delaysync",
  "duckedby",
  "orbit",
  ...DELAY_STATE,
  ...REVERB_STATE,
]);

/** Voice controls whose value is an array. */
export const ARRAY_CONTROLS = new Set([
  "partials",
  "phases",
  "zzfx",
  "duckorbit",
  "duckdepth",
  "duckattack",
  "duckonset",
  "transient",
]);

/**
 * Engine defaults of voice controls that are settled; an
 * event value equal to one is left out of `p`. Proposed (†) defaults are not listed, so
 * a value the code sets is always written.
 */
export const VOICE_DEFAULTS: Record<string, number | string> = {
  gain: 0.8,
  velocity: 1,
  postgain: 1,
  speed: 1,
  pan: 0.5,
  begin: 0,
  end: 1,
  delay: 0,
  room: 0,
  dry: 1,
  coarse: 1,
  shape: 0,
  shapevol: 1,
  distort: 0,
  distortvol: 1,
  noise: 0,
  stretch: 0,
};

/**
 * Voice controls that take a name (`.ftype("ladder")`, `.vowel("a")`) or an expression.
 * Every other control takes numbers only.
 */
export const WORD_CONTROLS: ReadonlySet<string> = new Set([
  "ftype",
  "vowel",
  "distorttype",
  "fmenv",
  "fmwave",
  "warpmode",
  "wtshape",
  "warpshape",
  "lpshape",
  "hpshape",
  "bpshape",
  "tremoloshape",
  "byteBeatExpression",
]);

/** `…sync` LFO rates in rounds per bar, converted to Hz with the tempo: key → target. */
export const SYNC_RATES: Record<string, string> = {
  tremolosync: "tremolo",
  lpsync: "lprate",
  hpsync: "hprate",
  bpsync: "bprate",
  wtsync: "wtrate",
  warpsync: "warprate",
};

/**
 * The voice parameters the engine reads from an event's `p`, by name (the table in
 * native/src/v2/controls.rs; tests/controls.test.ts keeps the two lists equal).
 */
export const VOICE_CONTROLS: ReadonlySet<string> = new Set(
  `
gain velocity postgain amp attack decay sustain release hold compressor compressorRatio
compressorKnee compressorAttack compressorRelease transient freq unison detune spread pw
pwrate pwsweep noise density partials phases byteBeatExpression byteBeatStartTime speed
accelerate penv pattack pdecay psustain prelease pcurve panchor vib vibmod stretch zrand
curve slide deltaSlide zmod zcrush zdelay pitchJump pitchJumpTime lfo znoise zzfx wt
wtphaserand warp warpmode wtenv wtattack wtdecay wtsustain wtrelease wtrate wtdepth wtshape
wtskew wtdc warpenv warpattack warpdecay warpsustain warprelease warprate warpdepth
warpshape warpskew warpdc cutoff resonance hcutoff hresonance bandf bandq ftype drive
fanchor lpenv lpattack lpdecay lpsustain lprelease hpenv hpattack hpdecay hpsustain
hprelease bpenv bpattack bpdecay bpsustain bprelease lprate lpdepth lpdepthfrequency lpshape
lpskew lpdc hprate hpdepth hpdepthfrequency hpshape hpskew hpdc bprate bpdepth
bpdepthfrequency bpshape bpskew bpdc vowel djf lbrick hbrick crush coarse shape shapevol
distort distortvol distorttype triode krush kcutoff squiz waveloss mode octer octersub
octersubsub phaserrate phaserdepth phasercenter phasersweep tremolo tremolodepth
tremoloskew tremolophase tremoloshape ring ringf ringdf fshift fshiftnote fshiftphase
chorus leslie lrate lsize comb fmi fmh fmattack fmdecay fmsustain fmrelease fmenv fmwave
begin end loop loopBegin loopEnd cut dry delay room duckorbit duckdepth duckattack duckonset
pan
`
    .trim()
    .split(/\s+/),
);

/** Every parameter a part may set: the engine's, and the ones the compiler reads. */
export const KNOWN_CONTROLS: ReadonlySet<string> = new Set([
  ...VOICE_CONTROLS,
  ...CONSUMED,
  ...Object.keys(SYNC_RATES),
]);
