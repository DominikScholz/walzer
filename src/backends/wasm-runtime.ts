import type { SampleData } from "./assets.ts";
export interface EngineExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  music_alloc: (length: number) => number;
  music_free: (ptr: number, length: number) => void;
  music_new: () => number;
  music_destroy: (handle: number) => void;
  /** Stage a recording (f32 channels; `right` 0 for mono) for the handle's next load. */
  music_sample: (
    handle: number,
    id: number,
    idLength: number,
    sampleRate: number,
    left: number,
    right: number,
    frames: number,
  ) => number;
  music_load: (
    handle: number,
    ptr: number,
    length: number,
    sr: number,
  ) => number;
  /** Live reload sharing samples (omitted from the JSON) and prepared rooms with `source`. */
  music_load_live: (
    handle: number,
    source: number,
    ptr: number,
    length: number,
    sr: number,
  ) => number;
  /** Jump to `frame`, starting only events at or after `firstEvent` (frames as f64). */
  music_seek: (handle: number, frame: number, firstEvent: number) => void;
  /** Jump to `frame` and pick up the notes already sounding there. */
  music_jump: (handle: number, frame: number) => void;
  /** Fade the sounding notes out over a few milliseconds; echoes and reverb ring on. */
  music_fade_voices: (handle: number) => void;
  /** Start no events at or after `frame`; sounding notes and tails continue. */
  music_cut: (handle: number, frame: number) => void;
  music_active_voices: (handle: number) => number;
  music_render: (handle: number, frames: number) => number;
  music_position: (handle: number) => number;
  music_intensity: (handle: number, value: number) => void;
  music_track_trim: (handle: number, index: number, value: number) => void;
  music_error_ptr: (handle: number) => number;
  music_error_len: (handle: number) => number;
  /** Frames rendered on the engine's timeline (across loops); what seek/jump/cut address. */
  music_frame: (handle: number) => number;
  /** Completed passes through a looping Score v2. */
  music_loop_count: (handle: number) => number;
  /** 1 when the loaded score loops forever. */
  music_looping: (handle: number) => number;
  /** Seconds in one loop (v2) or in the song without its tail (v1). */
  music_loop_seconds: (handle: number) => number;
  /** Score format of the loaded score (1 or 2), 0 without one. */
  music_version: (handle: number) => number;
  /** 1 once the engine has rendered its last frame. */
  music_ended: (handle: number) => number;
  /** Play `loops` passes from the current one, then ring out for `tail` seconds and end. */
  music_finish_after: (handle: number, loops: number, tail: number) => void;
}
/**
 * Load a score's JSON bytes into a new handle with the recordings given beside it. A
 * `source` handle shares the recordings and prepared rooms it already holds.
 */
export function loadWasmScore(
  exports: EngineExports,
  json: Uint8Array,
  samples: Record<string, SampleData>,
  sampleRate: number,
  source = 0,
): number {
  const handle = exports.music_new();
  // Copy each part into engine memory for the duration of one call.
  const pass = (
    parts: (Uint8Array | undefined)[],
    call: (...ptrs: number[]) => number,
  ) => {
    const ptrs = parts.map((bytes) => {
      if (!bytes) return 0;
      const ptr = exports.music_alloc(bytes.length);
      new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
      return ptr;
    });
    const result = call(...ptrs);
    parts.forEach(
      (bytes, i) => bytes && exports.music_free(ptrs[i], bytes.length),
    );
    return result;
  };
  const raw = (channel?: Float32Array) =>
    channel &&
    new Uint8Array(channel.buffer, channel.byteOffset, channel.byteLength);
  const text = new TextEncoder();
  let result = 0;
  for (const [id, sample] of Object.entries(samples)) {
    const name = text.encode(id);
    result ||= pass(
      [name, raw(sample.data), raw(sample.right)],
      (idPtr, left, right) =>
        exports.music_sample(
          handle,
          idPtr,
          name.length,
          sample.sampleRate,
          left,
          right,
          sample.data.length,
        ),
    );
  }
  result ||= pass([json], (ptr) =>
    source
      ? exports.music_load_live(handle, source, ptr, json.length, sampleRate)
      : exports.music_load(handle, ptr, json.length, sampleRate),
  );
  if (result !== 0) {
    const error = new TextDecoder().decode(
      new Uint8Array(
        exports.memory.buffer,
        exports.music_error_ptr(handle),
        exports.music_error_len(handle),
      ),
    );
    exports.music_destroy(handle);
    throw new Error(error);
  }
  return handle;
}
/**
 * Render a Score v2 (JSON bytes) for `loops` passes plus `tail` seconds. Recordings may be
 * inline in the score or passed in `samples`.
 */
export async function renderWasmScore(
  json: Uint8Array,
  module: WebAssembly.Module,
  options: {
    samples?: Record<string, SampleData>;
    sampleRate?: number;
    intensity?: number;
    loops?: number;
    tail?: number;
  } = {},
): Promise<Float32Array[]> {
  const {
    samples = {},
    sampleRate = 48000,
    intensity = 0.7,
    loops = 1,
  } = options;
  const instance = await WebAssembly.instantiate(module, {}),
    exports = instance.exports as EngineExports;
  const handle = loadWasmScore(exports, json, samples, sampleRate);
  exports.music_intensity(handle, intensity);
  const score = JSON.parse(new TextDecoder().decode(json)) as {
    seconds: number;
    tail?: number;
  };
  const tail = options.tail ?? score.tail ?? 0;
  exports.music_finish_after(handle, loops, tail);
  const frames =
      Math.round(loops * score.seconds * sampleRate) +
      Math.floor(tail * sampleRate),
    left = new Float32Array(frames),
    right = new Float32Array(frames);
  for (let at = 0; at < frames; at += 512) {
    const count = Math.min(512, frames - at),
      ptr = exports.music_render(handle, count);
    const block = new Float32Array(exports.memory.buffer, ptr, count * 2);
    for (let i = 0; i < count; i++) {
      left[at + i] = block[i * 2];
      right[at + i] = block[i * 2 + 1];
    }
  }
  exports.music_destroy(handle);
  return [left, right];
}
