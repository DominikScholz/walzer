import type { ParamValue, ScoreV2 } from "../score/types.ts";
import type { SampleData } from "./assets.ts";
import { loadWasmScore, type EngineExports } from "./wasm-runtime.ts";

export interface Waveform {
  min: Float32Array;
  max: Float32Array;
  peak: number;
}

// Only the visual preview uses this rate. Playback and WAV export keep their own rates.
export const WAVEFORM_SAMPLE_RATE = 2000;
/** Loops up to this long are drawn from their second pass, with the tails of the first. */
const STEADY_LOOP_SECONDS = 60;

/**
 * One track alone, before the master stage. Events of other tracks that duck this track's
 * orbits stay in, silenced, so its ducking still shows.
 */
export function waveformStem(score: ScoreV2, track: number): ScoreV2 {
  const orbits = new Set(
    score.events.filter((e) => e.track === track).map((e) => e.orbit ?? 0),
  );
  const events = score.events.flatMap((e) => {
    if (e.track === track) return [e];
    const targets = e.p?.duckorbit;
    const list = Array.isArray(targets)
      ? targets
      : typeof targets === "number"
        ? [targets]
        : [];
    if (!list.some((o) => orbits.has(o))) return [];
    const p: Record<string, ParamValue> = { ...e.p, postgain: 0 };
    delete p.delay;
    delete p.room;
    delete p.cut;
    return [{ ...e, p }];
  });
  const used = new Set<string>();
  for (const e of events)
    used.add(
      "wave" in e.src ? "" : "sample" in e.src ? e.src.sample : e.src.wavetable,
    );
  for (const o of score.orbits) {
    if (o.ir) used.add(o.ir);
    for (const c of o.changes ?? []) if (c.ir) used.add(c.ir);
  }
  const assets = Object.fromEntries(
    Object.entries(score.assets ?? {}).filter(([id]) => used.has(id)),
  );
  return {
    ...score,
    assets,
    title: "",
    master: { gain: 1, dc: 0, limiter: "none", ceiling: 0 },
    tracks: score.tracks.map((t, i) =>
      i === track ? { ...t, intensity: 0 } : { name: t.name },
    ),
    events,
  };
}

/** Frames to skip and to draw for a waveform of `score` at `sampleRate`. */
export function waveformSpan(score: ScoreV2, sampleRate: number) {
  const loop = score.loop !== false;
  const steady = loop && score.seconds <= STEADY_LOOP_SECONDS;
  return {
    skip: steady ? Math.round(score.seconds * sampleRate) : 0,
    frames: Math.max(
      1,
      Math.floor((score.seconds + (loop ? 0 : (score.tail ?? 0))) * sampleRate),
    ),
  };
}

/** Stream stereo samples into extrema bins; never retain a full-song PCM buffer. */
export async function renderWaveform(
  score: ScoreV2,
  samples: Record<string, SampleData>,
  module: WebAssembly.Module,
  bins = 2048,
  sampleRate = WAVEFORM_SAMPLE_RATE,
  canceled: () => boolean = () => false,
): Promise<Waveform> {
  const { exports } = await WebAssembly.instantiate(module, {});
  const engine = exports as EngineExports;
  const handle = loadWasmScore(
    engine,
    new TextEncoder().encode(JSON.stringify(score)),
    samples,
    sampleRate,
  );
  const { skip, frames } = waveformSpan(score, sampleRate);
  const min = new Float32Array(bins),
    max = new Float32Array(bins);
  let peak = 0,
    deadline = performance.now() + 12;
  const pause = async () => {
    if (canceled())
      throw new DOMException("Waveform superseded.", "AbortError");
    if (performance.now() >= deadline) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      deadline = performance.now() + 12;
    }
  };
  try {
    engine.music_intensity(handle, 1);
    for (let at = 0; at < skip; at += 4096) {
      engine.music_render(handle, Math.min(4096, skip - at));
      await pause();
    }
    for (let at = 0; at < frames; at += 4096) {
      await pause();
      const count = Math.min(4096, frames - at);
      const ptr = engine.music_render(handle, count);
      const block = new Float32Array(engine.memory.buffer, ptr, count * 2);
      for (let i = 0; i < count; i++) {
        const bin = Math.min(bins - 1, Math.floor(((at + i) * bins) / frames));
        // Union both channels: opposite-phase stereo must not disappear.
        const low = Math.min(block[i * 2]!, block[i * 2 + 1]!);
        const high = Math.max(block[i * 2]!, block[i * 2 + 1]!);
        min[bin] = Math.min(min[bin]!, low);
        max[bin] = Math.max(max[bin]!, high);
        peak = Math.max(peak, -low, high);
      }
    }
    return { min, max, peak };
  } finally {
    engine.music_destroy(handle);
  }
}
