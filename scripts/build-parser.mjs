import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

// Keep the compiler usable from source and in the npm library without bare
// parser imports. The editor shares its own Lezer instance via a Vite alias.
const bundle = await rolldown({
  input: fileURLToPath(import.meta.resolve("@lezer/javascript")),
  platform: "browser",
});
try {
  await bundle.write({
    file: "src/pattern/javascript-parser.js",
    format: "esm",
    exports: "named",
  });
} finally {
  await bundle.close();
}
