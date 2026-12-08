// `song(options, tracks)`: the one call that makes a song out of its parts.
//
//   export default song({ title: "Small hours", bpm: 96, bars: 8 }, {
//     kick,
//     bass,
//     0.5: { keys },      // enters once the intensity reaches 0.5
//   });
//
// It returns a Program: the parts by track name with the song's settings. The score
// compiler (src/score/compile.ts) turns a Program into the Score v2 the engine plays.

import { Part } from "./part.ts";
import { takeSamples, type SampleSource } from "./samples.ts";

/** The output stage: gain, a DC filter, an optional compressor, then the limiter. */
export interface MasterSettings {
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

export interface ProgramTrack {
  name: string;
  part: Part;
  /** Intensity from which the track plays (0 to 1), from a group of `song()`. */
  intensity?: number;
}

export interface Program {
  tracks: ProgramTrack[];
  /** Beats per minute; a bar is four beats. */
  bpm: number;
  /** Length in bars. */
  bars: number;
  title: string;
  seed: number;
  /** Seconds rendered after a song that plays once. */
  tail: number;
  /** False for a song that plays once (`song({ loop: false })`). */
  loop: boolean;
  master?: MasterSettings;
  /** Sample sources loaded by `samples(...)`, in call order. */
  samples: SampleSource[];
  /** The most voices that sound at once (`song({ polyphony })`). */
  maxPolyphony?: number;
  warnings: string[];
  /** The code the program was run from, when it came from the runner. */
  source?: string;
}

export interface SongOptions {
  title?: string;
  /** Beats per minute, four beats to the bar (120 by default). */
  bpm?: number;
  /** Length in bars (8 by default). */
  bars?: number;
  /** Fixes everything random in the song. */
  seed?: number;
  /** False plays the song once, then `tail` seconds of ringing out. */
  loop?: boolean;
  tail?: number;
  /** The most voices that sound at once. */
  polyphony?: number;
  /** Changes every track: `each: (track) => track.roomsize(3)` gives all of them one hall. */
  each?: (track: Part) => Part;
  master?: Partial<Omit<MasterSettings, "compressor">> & {
    compressor?: Partial<NonNullable<MasterSettings["compressor"]>> | false;
  };
}

/** Parts by track name, and groups of them by the intensity they enter at. */
export type SongTracks = { [name: string]: Part | { [name: string]: Part } };

/** The names of SongOptions; anything else is a mistake. */
const SONG_OPTIONS = [
  "title",
  "bpm",
  "bars",
  "seed",
  "loop",
  "tail",
  "polyphony",
  "each",
  "master",
];

export const DEFAULT_BPM = 120;
export const DEFAULT_BARS = 8;

/**
 * Walzer's output stage: unity gain, a 5 Hz DC blocker and a soft limiter (tanh at
 * 0 dBFS) instead of clipping.
 */
export const DEFAULT_MASTER: MasterSettings = {
  gain: 1,
  dc: 5,
  limiter: "soft",
  ceiling: 0,
};

function bounded(value: unknown, min: number, max: number, what: string) {
  if (typeof value !== "number" || !(value >= min && value <= max))
    throw new RangeError(`${what} must be a number from ${min} to ${max}.`);
  return value;
}

const plainObject = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** Master settings with their defaults filled in. */
export function masterSettings(options: unknown): MasterSettings {
  if (!plainObject(options))
    throw new Error("Master settings must be an object.");
  for (const key of Object.keys(options))
    if (!["gain", "dc", "limiter", "ceiling", "compressor"].includes(key))
      throw new Error(`The master has no setting "${key}".`);
  const limiter = options.limiter ?? "soft";
  if (limiter !== "soft" && limiter !== "hard" && limiter !== "none")
    throw new Error('The master limiter is "soft", "hard" or "none".');
  const c = options.compressor;
  if (c !== undefined && c !== false && !plainObject(c))
    throw new Error("Compressor settings must be an object or false.");
  return {
    gain: bounded(options.gain ?? DEFAULT_MASTER.gain, 0, 4, "Master gain"),
    dc: bounded(options.dc ?? DEFAULT_MASTER.dc, 0, 100, "Master DC cutoff"),
    limiter,
    ceiling: bounded(options.ceiling ?? 0, -24, 0, "Master ceiling"),
    ...(c && {
      compressor: {
        threshold: bounded(c.threshold ?? -3, -60, 0, "Compressor threshold"),
        ratio: bounded(c.ratio ?? 10, 1, 20, "Compressor ratio"),
        knee: bounded(c.knee ?? 10, 0, 40, "Compressor knee"),
        attack: bounded(c.attack ?? 0.005, 0.0001, 1, "Compressor attack"),
        release: bounded(c.release ?? 0.05, 0.001, 3, "Compressor release"),
        makeup: bounded(c.makeup ?? 0, -24, 24, "Compressor makeup"),
      },
    }),
  };
}

const THRESHOLD = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const USAGE =
  "Use song(options, { drums, bass, 0.5: { lead } }): the tracks are parts by name; a number groups the tracks that enter from that intensity.";

/**
 * Named tracks in the order they play in: the ones written directly first, then the
 * groups from the lowest intensity up, each in the order written.
 */
function songTracks(
  tracks: unknown,
  each?: (track: Part) => Part,
): ProgramTrack[] {
  if (each !== undefined && typeof each !== "function")
    throw new Error(
      "each must be a function, such as (track) => track.roomsize(3).",
    );
  if (!plainObject(tracks)) throw new Error(USAGE);
  const out: ProgramTrack[] = [];
  const names = new Set<string>();
  const add = (name: string, part: unknown, intensity?: number) => {
    if (!name.trim() || name.length > 60)
      throw new Error("Track names have 1 to 60 characters.");
    if (names.has(name))
      throw new Error(`Track "${name}" appears more than once in song().`);
    if (!(part instanceof Part))
      throw new Error(
        `Track "${name}" must be a part: note(…), sound(…), degree(…), chord(…) or stack(…).`,
      );
    names.add(name);
    if (each) {
      part = each(part);
      if (!(part instanceof Part))
        throw new Error("The function given as each must return the track.");
    }
    out.push({
      name,
      part: part as Part,
      ...(intensity === undefined ? {} : { intensity }),
    });
  };
  const groups: [number, Record<string, unknown>][] = [];
  const seen = new Set<number>();
  for (const [key, value] of Object.entries(tracks)) {
    if (!plainObject(value)) {
      add(key, value);
      continue;
    }
    const threshold = Number(key);
    if (!THRESHOLD.test(key) || !(threshold >= 0 && threshold <= 1))
      throw new Error(`Intensity group "${key}" must be a number from 0 to 1.`);
    if (seen.has(threshold))
      throw new Error(`Intensity ${threshold} is written more than once.`);
    seen.add(threshold);
    if (!Object.keys(value).length)
      throw new Error(`Intensity group ${threshold} needs at least one track.`);
    groups.push([threshold, value]);
  }
  // JavaScript lists whole-number keys first; the layers go from the lowest up.
  groups.sort((a, b) => a[0] - b[0]);
  for (const [threshold, group] of groups)
    for (const [name, part] of Object.entries(group))
      add(name, part, threshold);
  if (!out.length) throw new Error("A song needs at least one track.");
  return out;
}

/** Makes a song from its settings and its named tracks. */
export function song(options: SongOptions, tracks: SongTracks): Program {
  // Sources loaded before a song that fails must not leak into the next one.
  const loaded = takeSamples();
  if (!plainObject(options ?? {}))
    throw new Error("song() options must be an object.");
  const o = (options ?? {}) as SongOptions;
  for (const key of Object.keys(o))
    if (!SONG_OPTIONS.includes(key))
      throw new Error(
        key === "cpm" || key === "cps"
          ? `song() takes the tempo as bpm (beats per minute), not "${key}".`
          : `song() has no option "${key}". Its options are ${SONG_OPTIONS.join(", ")}.`,
      );
  if (
    o.title !== undefined &&
    (typeof o.title !== "string" || o.title.length > 200)
  )
    throw new Error("A song title is text of at most 200 characters.");
  return {
    tracks: songTracks(tracks, o.each),
    bpm: bounded(o.bpm ?? DEFAULT_BPM, 20, 999, "bpm"),
    bars: bounded(o.bars ?? DEFAULT_BARS, 0.0625, 1024, "bars"),
    title: o.title ?? "",
    seed: Math.trunc(bounded(o.seed ?? 1, 0, 2 ** 32 - 1, "seed")),
    tail: bounded(o.tail ?? 0, 0, 15, "tail"),
    loop: o.loop === undefined ? true : Boolean(o.loop),
    ...(o.master === undefined ? {} : { master: masterSettings(o.master) }),
    samples: loaded.samples,
    ...(o.polyphony === undefined
      ? {}
      : {
          maxPolyphony: Math.round(bounded(o.polyphony, 1, 256, "polyphony")),
        }),
    warnings: loaded.warnings,
  };
}
