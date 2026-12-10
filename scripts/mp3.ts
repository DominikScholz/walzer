// MP3 → PCM in Node, with Walzer's own decoder (native/mp3, built to scripts/mp3.wasm by
// `npm run mp3:build`). The CLI needs it for soundfont zones, which are MP3; the browser
// decodes those with `decodeAudioData` and never loads this module.
import { readFile } from "node:fs/promises";
import type { Decoder, SampleData } from "../src/backends/assets.ts";

interface Mp3Exports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  mp3_alloc: (length: number) => number;
  mp3_free: (ptr: number, length: number) => void;
  mp3_decode: (ptr: number, length: number) => number;
  mp3_rate: () => number;
  mp3_left: () => number;
  mp3_right: () => number;
}

let exports: Promise<Mp3Exports> | undefined;
const load = () =>
  (exports ??= readFile(new URL("mp3.wasm", import.meta.url))
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then(({ instance }) => instance.exports as Mp3Exports));

/** Decodes an MP3 file at its own sample rate; rejects for anything else. */
export const decodeMp3: Decoder = async (bytes) => {
  const wasm = await load();
  const ptr = wasm.mp3_alloc(bytes.byteLength);
  try {
    new Uint8Array(wasm.memory.buffer, ptr, bytes.byteLength).set(
      new Uint8Array(bytes),
    );
    const frames = wasm.mp3_decode(ptr, bytes.byteLength);
    if (!frames)
      throw new Error("not WAV, FLAC or MP3 (other formats need a browser)");
    const channel = (at: number) =>
      new Float32Array(wasm.memory.buffer, at, frames).slice();
    const right = wasm.mp3_right();
    const out: SampleData = {
      sampleRate: wasm.mp3_rate(),
      data: channel(wasm.mp3_left()),
    };
    if (right) out.right = channel(right);
    return out;
  } finally {
    wasm.mp3_free(ptr, bytes.byteLength);
  }
};
