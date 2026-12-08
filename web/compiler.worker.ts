import { evaluate } from "../src/pattern/evaluate.ts";
import { compileProgram } from "../src/score/compile.ts";
import { compactLocations } from "../src/score/check.ts";
import { registerSampleMaps, registerSamplePacks } from "../src/score/packs.ts";

// Runs inside the sandbox (web/sandbox.ts). The page sends a MessagePort first, then one
// source with the sample-pack indexes and sample maps it has loaded (the sandbox may not fetch them). The reply is plain data: the score, where its samples come from, the events whose
// rate needs a loaded sample, warnings, and the source spans each event lights up.
self.onmessage = ({ data }) => {
  const port: MessagePort = data.port;
  port.onmessage = ({ data }) => {
    try {
      if (data.packs) registerSamplePacks(data.packs);
      if (data.maps) registerSampleMaps(data.maps);
      const result = compileProgram(evaluate(String(data.source)));
      const { spans, events } = compactLocations(result.locations);
      port.postMessage({
        score: result.score,
        sources: result.sources,
        deferred: result.deferred,
        warnings: result.warnings,
        needs: result.needs,
        needsMaps: result.needsMaps,
        needsOptIn: result.needsOptIn,
        spans,
        events,
      });
    } catch (error) {
      port.postMessage({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
};
