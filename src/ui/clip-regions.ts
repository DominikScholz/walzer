import type { SongView as Score } from "./view.ts";

export interface ClipRegion {
  /** Zero-based bar boundaries. These are display regions, not editable score clips. */
  start: number;
  end: number;
}

/** In bars: far above microsecond rounding, far below anything audible as off the bar. */
const SLACK = 1e-4;

/** Group occupied bars while preserving empty bars and sustained notes across bar lines. */
export function clipRegions(score: Score): ClipRegion[][] {
  const count = Math.ceil(score.bars);
  const changes = score.tracks.map(() => new Int32Array(count + 1));
  const secondsPerBar = score.seconds / score.bars;
  // Score times are rounded to the microsecond, so a note on a bar line can sit a hair
  // before it (3.9999998 bars); it belongs to the bar it is written on.
  const bar = (seconds: number) => seconds / secondsPerBar;
  for (const event of score.events) {
    const start = Math.max(0, Math.floor(bar(event.time) + SLACK));
    if (start >= count) continue;
    const end = Math.min(
      count,
      Math.max(start + 1, Math.ceil(bar(event.time + event.duration) - SLACK)),
    );
    changes[event.track][start]++;
    changes[event.track][end]--;
  }
  return changes.map((delta) => {
    const regions: ClipRegion[] = [];
    let active = 0,
      start = -1;
    for (let bar = 0; bar <= count; bar++) {
      active += delta[bar];
      if (active > 0 && start < 0) start = bar;
      if (active === 0 && start >= 0) {
        regions.push({ start, end: Math.min(bar, score.bars) });
        start = -1;
      }
    }
    return regions;
  });
}
