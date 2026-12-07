import type { ScoreV2 } from "./types.ts";

/**
 * The level each track plays at: what its first event plays at (`.gain()` and `.postgain()`
 * are event controls; the compiler leaves out the defaults 0.8 and 1), times the track's own
 * gain. The timeline's gain sliders show and edit this level.
 */
export function laneLevels(score: ScoreV2): { name: string; level: number }[] {
  return score.tracks.map((t, i) => {
    const first = score.events.find((e) => e.track === i);
    const gain = typeof first?.p?.gain === "number" ? first.p.gain : 0.8;
    const post = typeof first?.p?.postgain === "number" ? first.p.postgain : 1;
    return { name: t.name, level: gain * post * (t.gain ?? 1) };
  });
}
