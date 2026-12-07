// What the editor's views draw from a Score v2: tempo and length in bars, the tracks and
// one entry per event with its time, length, pitch and whether it is a drum hit.

import { laneLevels } from "../score/lanes.ts";
import type { ScoreV2 } from "../score/types.ts";

export interface ViewEvent {
  /** Onset within the loop, seconds. */
  time: number;
  duration: number;
  track: number;
  /** MIDI pitch (samples without a note: their root, else 60). */
  midi: number;
  velocity: number;
  /** Display name: the sample (`bd:3`) or the synth wave. */
  sound: string;
  /** An unpitched hit (a sample played at its own pitch, or a drum synth). */
  drum: boolean;
}

export interface SongView {
  title: string;
  /** Beats per minute as shown (cycles per second × 60 × beats per cycle). */
  bpm: number;
  cps: number;
  /** Bars (cycles) in one loop. */
  bars: number;
  beatsPerBar: number;
  /** Length of one loop, seconds. */
  seconds: number;
  /** Seconds after the end of a one-shot score; 0 for a loop. */
  tail: number;
  loop: boolean;
  tracks: { name: string; intensity: number; gain: number }[];
  events: ViewEvent[];
}

const DRUM_WAVES = new Set([
  "kick",
  "snare",
  "hat",
  "clap",
  "white",
  "pink",
  "brown",
  "crackle",
]);

export function songView(score: ScoreV2): SongView {
  const beats = score.beatsPerCycle ?? 4;
  const loop = score.loop !== false;
  return {
    title: score.title ?? "",
    bpm: Math.round(score.cps * 60 * beats * 100) / 100,
    cps: score.cps,
    bars: score.cycles,
    beatsPerBar: beats,
    seconds: score.seconds,
    tail: loop ? 0 : (score.tail ?? 0),
    loop,
    // The timeline's gain slider shows and edits each lane's level (see laneLevels).
    tracks: laneLevels(score).map(({ name, level }, i) => ({
      name,
      intensity: score.tracks[i]!.intensity ?? 0,
      gain: Math.round(level * 1000) / 1000,
    })),
    events: score.events.map((e) => {
      const src = e.src;
      const sample = "sample" in src ? src.sample : undefined;
      const wave = "wave" in src ? src.wave : undefined;
      const velocity =
        (typeof e.p?.velocity === "number" ? e.p.velocity : 1) *
        Math.min(1, (typeof e.p?.gain === "number" ? e.p.gain : 0.8) / 0.8);
      return {
        time: e.t,
        duration: e.d,
        track: e.track,
        midi:
          e.note ?? ("root" in src && src.root !== undefined ? src.root : 60),
        velocity: Math.max(0, Math.min(1, velocity)),
        sound: sample
          ? (score.assets?.[sample]?.name ?? sample)
          : (wave ?? ("wavetable" in src ? src.wavetable : "")),
        drum: wave
          ? DRUM_WAVES.has(wave)
          : sample !== undefined && e.note === undefined,
      };
    }),
  };
}

/** Level of a layer with intensity threshold `threshold` at `intensity` (as the engine). */
export function intensityGain(threshold: number, intensity: number): number {
  if (threshold === 0) return 1;
  const x = Math.max(0, Math.min(1, (intensity - threshold + 0.12) / 0.24));
  return x * x * (3 - 2 * x);
}
