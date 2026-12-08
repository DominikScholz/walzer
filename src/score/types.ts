// Score v2: the portable JSON the compiler emits and the Rust engine plays.

export interface ScoreV2 {
  version: 2;
  title?: string;
  /** Beats per minute; one bar lasts between 0.1 and 100 s. */
  bpm: number;
  /** Length in bars, at most 1024. */
  bars: number;
  /** bars × `barSeconds`, ≤ 2048 s. */
  seconds: number;
  loop?: boolean;
  /** Seconds after a one-shot score ends, 0–15. */
  tail?: number;
  seed?: number;
  maxPolyphony?: number;
  /** Beats in a bar, 1–32; 4 when absent. */
  beatsPerBar?: number;
  master?: MasterV2;
  tracks: TrackV2[];
  buses: BusV2[];
  assets?: Record<string, AssetV2>;
  /** Sorted by `t`. */
  events: EventV2[];
}

export interface MasterV2 {
  gain: number;
  dc: number;
  limiter: "soft" | "hard" | "none";
  ceiling: number;
  compressor?: {
    threshold: number;
    ratio: number;
    knee: number;
    attack: number;
    release: number;
    makeup: number;
  };
}

export interface TrackV2 {
  name: string;
  intensity?: number;
  gain?: number;
}

/** The settings a bus holds (the state at t = 0, and in changes). */
export interface BusSettings {
  delaytime?: number;
  delayfeedback?: number;
  roomsize?: number;
  roomfade?: number;
  roomlp?: number;
  roomdim?: number;
  roompredelay?: number;
  roomseed?: number;
  roomtype?: "generated" | "algorithmic";
  /** Asset id of an impulse response. */
  ir?: string;
  irbegin?: number;
  irspeed?: number;
}

export interface BusChange extends BusSettings {
  /** Seconds from the start of the loop. */
  t: number;
}

export interface BusV2 extends BusSettings {
  label?: number | string;
  changes?: BusChange[];
}

export type SourceV2 =
  | { wave: WaveName }
  | {
      sample: string;
      /** MIDI pitch of the sample at rate 1 (default 48). */
      root?: number;
      gated?: boolean;
      /** Sustain loop in seconds from the start of the asset. */
      loop?: [number, number];
    }
  | { wavetable: string; frame: number };

export type WaveName =
  | "sine"
  | "triangle"
  | "sawtooth"
  | "square"
  | "pulse"
  | "supersaw"
  | "user"
  | "white"
  | "pink"
  | "brown"
  | "crackle"
  | "z_sine"
  | "z_sawtooth"
  | "z_square"
  | "z_tan"
  | "z_noise"
  | "bytebeat"
  | "kick"
  | "snare"
  | "hat"
  | "clap"
  | "zzfx";

export type ParamValue = number | string | number[];

export interface EventV2 {
  /** Onset in seconds, 0 ≤ t < seconds. */
  t: number;
  /** Gate length in seconds. */
  d: number;
  track: number;
  bus?: number;
  src: SourceV2;
  /** MIDI note, fractional allowed. */
  note?: number;
  /** Voice controls that differ from their defaults, by canonical name. */
  p?: Record<string, ParamValue>;
}

export interface AssetV2 {
  sampleRate?: number;
  frames?: number;
  channels?: number;
  name?: string;
  license?: string;
  data?: number[];
  right?: number[];
}

/** Score v2 limits (matched by native/src/v2/score.rs). */
export const LIMITS = {
  events: 100_000,
  tracks: 32,
  buses: 16,
  busChanges: 1024,
  reverbs: 16,
  reverbSeconds: 40,
  assets: 256,
  paramKeys: 64,
  arrayLength: 64,
  string: 200,
  seconds: 2048,
  gate: 2048,
  tail: 15,
  bars: 1024,
} as const;

/** The length of one bar of `score` in seconds. */
export const barSeconds = (score: Pick<ScoreV2, "bpm" | "beatsPerBar">) =>
  (60 * (score.beatsPerBar ?? 4)) / score.bpm;
