// How the score compiler treats each control by layer: what goes
// into an event's `p`, what becomes orbit state, what the compiler consumes itself and what
// is accepted and dropped.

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

/** Controls the compiler consumes (source, pattern and score layers); never in `p`. */
export const CONSUMED = new Set([
  "s",
  "n",
  "bank",
  "i",
  "note",
  "freq",
  "octave",
  "midinote",
  "up",
  "unit",
  "clip",
  "duration",
  "nudge",
  "cps",
  "delaysync",
  "lock",
  "intensity",
  "during",
  "duckedby",
  "orbit",
  "value",
  "_slices",
  ...DELAY_STATE,
  ...REVERB_STATE,
  // tonal controls the pattern library consumes before audio
  "chord",
  "dictionary",
  "anchor",
  "offset",
  "octaves",
]);

/** Accepted and ignored without a warning: visuals, MIDI, OSC, metadata. */
export const IGNORED_QUIET = new Set([
  "midichan",
  "midicmd",
  "midiport",
  "midimap",
  "midibend",
  "miditouch",
  "ccn",
  "ccv",
  "ctlNum",
  "nrpnn",
  "nrpv",
  "progNum",
  "polyTouch",
  "sysexid",
  "sysexdata",
  "songPtr",
  "expression",
  "sustainpedal",
  "color",
  "label",
  "activeLabel",
  "analyze",
  "fft",
  "uid",
  "val",
  "frameRate",
  "frames",
  "hours",
  "minutes",
  "seconds",
  "channel",
  "channels",
  "panspan",
  "pansplay",
  "panwidth",
  "panorient",
  "source",
  "overgain",
  "overshape",
  "fmvelocity",
]);

/** Accepted and ignored with one warning: SuperDirt internals with no Walzer meaning. */
export const IGNORED_WARN = new Set([
  "gate",
  "fadeTime",
  "fadeInTime",
  "rate",
  "voice",
  "ctranspose",
  "mtranspose",
  "harmonic",
  "stepsPerOctave",
  "octaveR",
  "degree",
  "semitone",
  "pitch1",
  "pitch2",
  "pitch3",
  "muffle",
  "stereo",
  "perc",
  "percf",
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
 * Engine defaults of voice controls that are well established (docs or measured); an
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

/** `…sync` LFO rates in cycles, converted to Hz with the tempo: key → target. */
export const SYNC_RATES: Record<string, string> = {
  tremolosync: "tremolo",
  lpsync: "lprate",
  hpsync: "hprate",
  bpsync: "bprate",
  wtsync: "wtrate",
  warpsync: "warprate",
};
