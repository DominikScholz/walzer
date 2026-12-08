import { execFileSync } from "node:child_process";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";
import "./build-parser.mjs";

const dir = "dist-lib";
const bundle = await rolldown({
  input: {
    index: "src/index.ts",
    "tail.worker": "src/backends/tail.worker.ts",
  },
  platform: "browser",
  onwarn(warning, defaultHandler) {
    if (warning.code === "UNRESOLVED_IMPORT") throw new Error(warning.message);
    defaultHandler(warning);
  },
});
try {
  await rm(dir, { recursive: true, force: true });
  // Keep the entry beside the worker and one level below public/. The pack
  // indexes stay in separate chunks and are only loaded when needed.
  await bundle.write({ dir, format: "esm", entryFileNames: "[name].js" });
} finally {
  await bundle.close();
}

const tsc = new URL("bin/tsc", import.meta.resolve("typescript/package.json"));
execFileSync(
  process.execPath,
  [fileURLToPath(tsc), "-p", "tsconfig.lib.json"],
  {
    stdio: "inherit",
  },
);

// TypeScript's extension rewriting applies to JS emit. Declarations still
// refer to the source files in imports, inferred types, and augmentations.
for (const name of await readdir(dir, { recursive: true })) {
  if (!name.endsWith(".d.ts")) continue;
  const path = join(dir, name);
  const declaration = await readFile(path, "utf8");
  const rewritten = declaration.replace(
    /(\b(?:(?:from|module)\s+|import(?:\s*\(\s*|\s+))["']\.\.?\/[^"'\r\n]+)\.ts(?=["'])/g,
    "$1.js",
  );
  if (rewritten !== declaration) await writeFile(path, rewritten);
}
