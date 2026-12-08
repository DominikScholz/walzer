// Walzer as a library: write a song as a plain JavaScript module, compile it to a score.
//
//   import { song, s, note } from "walzerjs";
//
//   const kick = s("bd*4");
//   const bass = note("c2 ~ g1 ~").s("bass").gain(0.2);
//   export default song({ bpm: 104, bars: 8 }, { kick, 0.5: { bass } });
//
// `song()` returns a Program; `compileProgram()` turns it into a Score v2 that the WASM
// or native engine plays. The editor converts its label style to this form and back
// (`toModule`, `toLabels`).

export * from "./pattern/index.ts";
export {
  song,
  setcps,
  setcps as setCps,
  setcpm,
  setcpm as setCpm,
  samples,
  soundAlias,
  aliasBank,
  all,
  each,
  hush,
  setMaxPolyphony,
  setGainCurve,
  register,
  evaluate,
  EvaluationError,
  type Program,
  type ProgramTrack,
  type SongOptions,
  type SongTracks,
} from "./pattern/evaluate.ts";
export {
  toModule,
  toLabels,
  codeStyle,
  ConvertError,
  type CodeStyle,
  type ConvertOptions,
} from "./pattern/convert.ts";
export {
  compileProgram,
  validateScore,
  CompileError,
  type CompileOptions,
  type CompileResult,
  type ScoreV2,
} from "./score/index.ts";

export { compileWithPacks, loadSamplePacks } from "./score/load-packs.ts";
export { type PackName } from "./score/packs.ts";
export { Player, play, type PlayerOptions, type Song } from "./player.ts";
export { AUDIO_URL } from "./backends/audio-url.ts";
export type { LiveUpdate } from "./backends/wasm.ts";
export type { LoadProgress } from "./backends/assets.ts";

import { IGNORED_GLOBALS } from "./pattern/evaluate.ts";
// The reference's visual, MIDI and input globals, accepted so pasted code still runs.
export const {
  initHydra,
  H,
  loadCsound,
  loadOrc,
  hsl,
  hsla,
  backgroundImage,
  cleanupUi,
  cleanupDraw,
  input,
  gamepad,
  keyDown,
  midin,
  sysex,
  slider,
  setVoicingRange,
  defaultmidimap,
  midimaps,
} = IGNORED_GLOBALS as Record<string, (...args: never[]) => unknown>;
