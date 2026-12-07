import { test } from "node:test";
import assert from "node:assert/strict";
import { mini, stack } from "../src/pattern/index.ts";

test("querying 64 cycles of a dense nested pattern is fast", () => {
  const make = () =>
    stack(
      mini("[a b c d]*8 <e f g>*3"),
      mini("[a b c d]*8 <e f g>*3").fast("<1 2>").rev(),
      mini("x(5,8,<0 2>) [y z]*4").ply(2).late(0.125),
      mini("{a b c, d e}%8").segment(16),
    );
  // One warm-up run so the JIT has seen the code paths.
  make().queryArc(0, 4);
  const pattern = make();
  const start = performance.now();
  const haps = pattern.queryArc(0, 64);
  const elapsed = performance.now() - start;
  assert.equal(haps.length, 9312);
  // Typically 20–40 ms; the limit leaves room for slow shared CI runners while still
  // catching an accidental quadratic slowdown.
  assert.ok(elapsed < 400, `took ${elapsed.toFixed(1)} ms`);
});
