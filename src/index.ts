// Walzer as a library: write a song as a plain JavaScript module, compile it to a score.
//
//   import { note, song, sound } from "walzerjs";
//
//   const kick = sound("kick*4");
//   const bass = note("c2 ~ g1 ~").sound("bass").gain(0.2);
//   export default song({ bpm: 104, bars: 8 }, { kick, 0.5: { bass } });
//
// `song()` returns a Program; `compileProgram()` turns it into a Score v2 that the WASM
// or native engine plays.

export * from "./core/language.ts";
export {
  Part,
  expand,
  type ExpandContext,
  type PartNote,
  type Value,
} from "./core/part.ts";
export { Signal } from "./core/signal.ts";
export { Notation } from "./core/builders.ts";
export { NotationError } from "./core/notation.ts";
export {
  type Program,
  type ProgramTrack,
  type SongOptions,
  type SongTracks,
  type MasterSettings,
} from "./core/song.ts";
export { evaluate, EvaluationError } from "./core/run.ts";
export {
  compileProgram,
  validateScore,
  CompileError,
  type CompileOptions,
  type CompileResult,
  type ScoreV2,
} from "./score/index.ts";

export {
  compileWithPacks,
  loadSampleMaps,
  loadSamplePacks,
} from "./score/load-packs.ts";
export { type PackName } from "./score/packs.ts";
export { Player, play, type PlayerOptions, type Song } from "./player.ts";
export { AUDIO_URL } from "./backends/audio-url.ts";
export type { LiveUpdate } from "./backends/wasm.ts";
export type { LoadProgress } from "./backends/assets.ts";
