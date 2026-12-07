// Loaded before every test file (`node --import`): the sample-pack indexes the browser
// fetches on demand (src/score/packs.ts), registered up front so compiles see them all.
import { loadSamplePacks } from "../src/score/load-packs.ts";

await loadSamplePacks();
