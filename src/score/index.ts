// Pattern programs → Score v2: the compiler, the sample registry and the score types.

export * from "./types.ts";
export {
  compileProgram,
  detectPeriod,
  loopCycles,
  toMidi,
  freqToMidi,
  CompileError,
  type CompileOptions,
  type CompileResult,
  type DeferredEvent,
} from "./compile.ts";
export {
  SampleRegistry,
  SYNTH_PRESETS,
  registryCoverage,
  isKickSound,
  variantIndex,
  type AssetSource,
  type Resolved,
  type ResolveOptions,
} from "./samples.ts";
export { validateScore, type ValidateOptions } from "./validate.ts";
