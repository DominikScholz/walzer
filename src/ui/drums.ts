import type { SongView } from "./view.ts";

/** Tracks whose events are unpitched hits (drums, one-shot samples) rather than notes. */
export function drumTracks(score: SongView) {
  return new Set(score.events.filter((e) => e.drum).map((e) => e.track));
}
