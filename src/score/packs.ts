// The name indexes of the on-demand sample packs: which files FluidR3, VCSL, Dirt-Samples
// and the drum machines pack hold. Together they are about 300 kB, and most songs need none
// of them, so they load the way the reference loads sample maps: only when something asks.
//
// The registry reads them synchronously. When it needs one that has not arrived, it notes
// the pack (`SampleRegistry.needs`) and carries on without it; the host loads the packs
// (`loadSamplePacks` in ./load-packs.ts) and compiles again. Hovers and completions load them all first.
//
// This module holds them and nothing else, so the sandboxed compiler worker, which may
// not fetch anything, can take them from the page (`registerSamplePacks`).

export type PackName = "fluid" | "vcsl" | "dirt" | "machines";
export const PACK_NAMES: readonly PackName[] = [
  "fluid",
  "vcsl",
  "dirt",
  "machines",
];

export interface FluidPack {
  base: string;
  license: string;
  programs: Record<
    string,
    {
      file: string;
      zones: { low: number; high: number; root: number; loop?: number[] }[];
    }[]
  >;
}
export interface VcslPack {
  base: string;
  license: string;
  sounds: Record<
    string,
    { dir: string; files?: string[]; notes?: [number, string][] }
  >;
}
export interface DirtPack {
  base: string;
  license: string;
  sounds: Record<string, string[]>;
}
export interface MachinePack {
  base: string;
  license: string;
  sounds: Record<string, { dir: string; files: string[] }>;
}
export interface SamplePacks {
  fluid?: FluidPack;
  vcsl?: VcslPack;
  dirt?: DirtPack;
  machines?: MachinePack;
}

const packs: SamplePacks = {};

/** The packs that have arrived. */
export function samplePacks(): Readonly<SamplePacks> {
  return packs;
}

/** Adds packs that arrived from elsewhere (the page, for the compiler worker). */
export function registerSamplePacks(arrived: SamplePacks): void {
  for (const name of PACK_NAMES) {
    const pack = arrived[name];
    if (pack && !packs[name]) (packs as Record<PackName, unknown>)[name] = pack;
  }
}

/**
 * Sample maps of `samples()` sources loaded by address that replace Walzer's sounds, as
 * fetched (raw JSON), by manifest URL; null when the fetch failed. The compiler needs their
 * sound names; it notes the ones missing (`SampleRegistry.needsMaps`) and the host fetches
 * them (`loadSampleMaps`) and compiles again, like the pack indexes.
 */
const maps: Record<string, unknown> = {};

/** The sample maps that have arrived (or failed: null). */
export function sampleMaps(): Readonly<Record<string, unknown>> {
  return maps;
}

/** Adds sample maps that arrived from elsewhere (the page, for the compiler worker). */
export function registerSampleMaps(arrived: Record<string, unknown>): void {
  Object.assign(maps, arrived);
}

/** True when every named pack has arrived. */
export function hasSamplePacks(
  names: Iterable<PackName> = PACK_NAMES,
): boolean {
  for (const name of names) if (!packs[name]) return false;
  return true;
}

/** True for a value that names a pack. */
export const isPackName = (value: unknown): value is PackName =>
  PACK_NAMES.includes(value as PackName);
