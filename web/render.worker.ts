import { renderWasmScore } from "../src/backends/wasm-runtime.ts";
import { wavBytes } from "../src/backends/assets.ts";

// Renders one pass of a Score v2 plus its ring-out tail into a 48 kHz stereo WAV.
self.onmessage = async ({ data }) => {
  try {
    const channels = await renderWasmScore(
      new Uint8Array(data.score),
      data.module,
      {
        samples: data.samples,
        sampleRate: 48000,
        intensity: data.intensity,
        loops: 1,
        tail: data.tail,
      },
    );
    const bytes = wavBytes(channels, 48000);
    self.postMessage({ bytes }, { transfer: [bytes] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
