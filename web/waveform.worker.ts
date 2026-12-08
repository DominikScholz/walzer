import type { SampleData } from "../src/backends/assets.ts";
import {
  renderWaveform,
  waveformStem,
  WAVEFORM_SAMPLE_RATE,
  type Waveform,
} from "../src/backends/waveform.ts";
import type { ScoreV2 } from "../src/score/types.ts";

type Request = {
  id: number;
  score: ScoreV2;
  /** Samples this worker has not been sent before. */
  samples: Record<string, SampleData>;
  tracks: number[];
  wasmUrl?: string;
  cacheLimit: number;
};
let pending: Request | undefined,
  running = false,
  latest = 0;
let module: Promise<WebAssembly.Module> | undefined;
const samples = new Map<string, SampleData>();
const cache = new Map<string, Waveform>();
let cacheBytes = 0;
const size = (key: string, value: Waveform) =>
  key.length * 2 + value.min.byteLength + value.max.byteLength;

self.onmessage = ({ data }: MessageEvent<Request>) => {
  for (const [id, pcm] of Object.entries(data.samples ?? {}))
    samples.set(id, pcm);
  latest = data.id;
  pending = data;
  if (!running) void drain();
};

async function drain() {
  running = true;
  while (pending) {
    const { id, score, tracks, wasmUrl, cacheLimit } = pending;
    pending = undefined;
    const started = performance.now();
    try {
      module ??= fetch(
        wasmUrl ?? `${import.meta.env.BASE_URL}engine/music-engine.wasm`,
      )
        .then(async (response) => {
          if (!response.ok)
            throw new Error("Could not load waveform renderer.");
          return WebAssembly.compile(await response.arrayBuffer());
        })
        .catch((error) => {
          module = undefined;
          throw error;
        });
      const compiled = await module;
      for (const track of tracks) {
        if (id !== latest) break;
        const stem = waveformStem(score, track),
          key = JSON.stringify(stem);
        let waveform = cache.get(key);
        if (waveform) {
          cache.delete(key);
          cache.set(key, waveform);
        } else {
          const pcm: Record<string, SampleData> = {};
          for (const asset of Object.keys(stem.assets ?? {})) {
            const sample = samples.get(asset);
            if (sample) pcm[asset] = sample;
          }
          waveform = await renderWaveform(
            stem,
            pcm,
            compiled,
            2048,
            WAVEFORM_SAMPLE_RATE,
            () => {
              if (performance.now() - started > 60000)
                throw new Error(
                  "Waveform preview took too long. Shorten the composition to preview it.",
                );
              return id !== latest;
            },
          );
          cache.set(key, waveform);
          cacheBytes += size(key, waveform);
          // Bound both peak arrays and serialized keys, not only the entry count.
          while (cacheBytes > cacheLimit && cache.size) {
            const oldest = cache.keys().next().value!;
            cacheBytes -= size(oldest, cache.get(oldest)!);
            cache.delete(oldest);
          }
        }
        if (id !== latest) break;
        const min = waveform.min.slice(),
          max = waveform.max.slice();
        self.postMessage(
          { id, track, min, max, peak: waveform.peak },
          { transfer: [min.buffer, max.buffer] },
        );
      }
      if (id === latest) self.postMessage({ id, done: true });
    } catch (error) {
      if (id === latest && !(error instanceof DOMException))
        self.postMessage({
          id,
          error: error instanceof Error ? error.message : String(error),
        });
    }
  }
  running = false;
}
