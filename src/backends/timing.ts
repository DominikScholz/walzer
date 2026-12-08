// How long a Score v2 keeps sounding after its notes: echoes, reverb, releases and samples
// that ring past the end of the loop.

import type { ScoreV2 } from "../score/types.ts";

/** Longest look-back before a jump (seconds). */
const TAIL_LOOKBACK = 3;

/**
 * Seconds a score's echoes and reverb stay audible, up to `cap`: how far before a jump the
 * tail worker starts, and how long a replaced engine rings on. 0 without either.
 */
export function ringTime(score: ScoreV2, cap = TAIL_LOOKBACK): number {
  const reverb = new Set<number>(),
    delay = new Set<number>();
  for (const e of score.events) {
    const orbit = e.orbit ?? 0;
    if (typeof e.p?.room === "number" && e.p.room > 0) reverb.add(orbit);
    if (typeof e.p?.delay === "number" && e.p.delay > 0) delay.add(orbit);
  }
  let seconds = 0;
  score.orbits.forEach((orbit, i) => {
    for (const state of [orbit, ...(orbit.changes ?? [])]) {
      if (reverb.has(i))
        seconds = Math.max(
          seconds,
          orbit.roomtype === "algorithmic"
            ? (state.roomsize ?? 2)
            : Math.max(
                1.25 * (state.roomsize ?? orbit.roomsize ?? 1.8),
                (state.roomfade ?? orbit.roomfade ?? 0.1) + 0.05,
              ),
        );
      if (delay.has(i)) {
        const time = state.delaytime ?? orbit.delaytime ?? 0.25;
        const feedback = state.delayfeedback ?? orbit.delayfeedback ?? 0.5;
        // Each repeat is `feedback` times the last; follow them down to 1%.
        seconds = Math.max(
          seconds,
          time *
            (1 +
              Math.log(0.01) /
                Math.log(Math.min(0.95, Math.max(0.01, feedback)))),
        );
      }
    }
  });
  return Math.min(cap, seconds);
}

/** How long a one-pass render must continue after the loop for everything to ring out. */
export function exportTail(score: ScoreV2): number {
  if (score.loop === false) return score.tail ?? 0;
  let end = 0;
  for (const e of score.events) {
    const release = typeof e.p?.release === "number" ? e.p.release : 0.1;
    let stop = e.t + e.d + release;
    if ("sample" in e.src && !e.src.gated) {
      const asset = score.assets?.[e.src.sample];
      const speed =
        Math.abs(typeof e.p?.speed === "number" ? e.p.speed : 1) || 1;
      if (asset?.frames && asset.sampleRate)
        stop = Math.max(stop, e.t + asset.frames / asset.sampleRate / speed);
    }
    end = Math.max(end, stop);
  }
  return Math.min(
    15,
    Math.max(0, end - score.seconds) + ringTime(score, 12) + 0.25,
  );
}
