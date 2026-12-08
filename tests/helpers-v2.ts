// Shared helpers for tests that compile code into Score v2 and render it through WASM.
import { readFile } from "node:fs/promises";
import { evaluate } from "../src/core/run.ts";
import { compileProgram } from "../src/score/compile.ts";
import {
  AssetLoader,
  prepareScore,
  type Prepared,
} from "../src/backends/assets.ts";

export const compile = (code: string) => compileProgram(evaluate(code));

/**
 * The code of a song from its tracks ('kick: sound("bd*4"), bass: …'), its options (one
 * bar by default, at 120 bpm: two seconds) and the lines before it, such as samples().
 */
export const songCode = (tracks: string, options = "bars: 1", head = "") =>
  `${head}${head ? "\n" : ""}export default song({ ${options} }, { ${tracks} });`;

const loader = new AssetLoader({
  bundledOnly: true,
  readBundled: async (path) => {
    const buffer = await readFile(`public/${path}`);
    return buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
  },
});

/** Compiled code with its bundled samples loaded. */
export async function prepared(code: string): Promise<Prepared> {
  const compiled = compile(code);
  return prepareScore(compiled, await loader.load(compiled.sources));
}

export const engineModule = async () =>
  WebAssembly.compile(await readFile("public/engine/music-engine.wasm"));
