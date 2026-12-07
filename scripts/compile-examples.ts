// Compiles every example into a self-contained Score v2 (samples inline) under artifacts/.
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { compileCode, nodePrepared, skippedText } from "./program.ts";
import { packedScore } from "../src/backends/assets.ts";

await mkdir("artifacts", { recursive: true });
for (const file of (await readdir("examples"))
  .filter((f) => f.endsWith(".music.js"))
  .sort()) {
  const compiled = compileCode(await readFile(`examples/${file}`, "utf8"));
  const prepared = await nodePrepared(compiled);
  const { score } = prepared;
  const path = `artifacts/${file.replace(".music.js", ".json")}`;
  await writeFile(path, packedScore(prepared));
  const skipped = skippedText(prepared);
  console.log(
    `${score.title || file}: ${score.tracks.length} tracks, ${score.events.length} events, ${score.cycles} cycles, ${score.seconds.toFixed(1)}s loop → ${path}${skipped ? ` (${skipped})` : ""}`,
  );
}
