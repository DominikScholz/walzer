// Fetches the on-demand pack indexes (./packs.ts). Kept apart from the store so the
// sandboxed compiler worker, which takes the packs from the page, bundles no loader.
import {
  PACK_NAMES,
  hasSamplePacks,
  registerSampleMaps,
  registerSamplePacks,
  sampleMaps,
  type PackName,
} from "./packs.ts";

// Each index is its own chunk, fetched once and only when needed.
const IMPORTS: Record<PackName, () => Promise<{ default: unknown }>> = {
  fluid: () => import("./packs/fluidr3.json"),
  vcsl: () => import("./packs/vcsl.json"),
  dirt: () => import("./packs/dirt-samples.json"),
  machines: () => import("./packs/drum-machines.json"),
};
const loading = new Map<PackName, Promise<void>>();

/** Loads the named packs (all of them by default). Safe to call again. */
export function loadSamplePacks(
  names: Iterable<PackName> = PACK_NAMES,
): Promise<void> {
  return Promise.all(
    [...names].map((name) => {
      let hit = loading.get(name);
      if (!hit) {
        hit = IMPORTS[name]().then(
          (m) => registerSamplePacks({ [name]: m.default }),
          (error) => {
            loading.delete(name);
            throw error;
          },
        );
        loading.set(name, hit);
      }
      return hit;
    }),
  ).then(() => undefined);
}

/** When a sample map failed to load; it is not asked for again for a minute. */
const failed = new Map<string, number>();
const RETRY_MS = 60_000;

/** The sample maps of `urls` still to fetch: not arrived, or failed over a minute ago. */
export function missingSampleMaps(urls: readonly string[] = []): string[] {
  const now = Date.now();
  return urls.filter(
    (url) =>
      !(url in sampleMaps()) || now - (failed.get(url) ?? now) > RETRY_MS,
  );
}

const MAX_MAP_BYTES = 2 * 1024 * 1024;

/**
 * Fetches sample maps by address (`SampleRegistry.needsMaps`), uncached like the audio of
 * such packs. One that cannot be fetched, is too large, or is no sample map is recorded
 * as null: the compiler warns and the pack fills gaps at runtime only. Never rejects.
 */
export function loadSampleMaps(urls: readonly string[]): Promise<void> {
  return Promise.all(
    missingSampleMaps(urls).map((url) =>
      fetch(url, {
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      })
        .then(async (response) => {
          if (!response.ok) return undefined;
          const length = Number(response.headers.get("content-length") ?? 0);
          if (length > MAX_MAP_BYTES) throw new Error(`${url} is too large.`);
          const text = await response.text();
          if (text.length > MAX_MAP_BYTES)
            throw new Error(`${url} is too large.`);
          return JSON.parse(text) as unknown;
        })
        .then((map: unknown) => {
          if (!map || typeof map !== "object" || Array.isArray(map))
            throw new Error(`${url} is not a sample map.`);
          failed.delete(url);
          registerSampleMaps({ [url]: map });
        })
        .catch(() => {
          failed.set(url, Date.now());
          registerSampleMaps({ [url]: null });
        }),
    ),
  ).then(() => undefined);
}

/**
 * Compiles, and when the song turns out to need pack indexes or sample maps that have not
 * loaded, loads them and compiles again. `compile` must be repeatable (it runs at most
 * three times).
 */
export async function compileWithPacks<
  T extends { needs?: PackName[]; needsMaps?: string[] },
>(compile: () => T): Promise<T> {
  let result = compile();
  for (let tries = 0; tries < 2; tries++) {
    const needs = result.needs ?? [];
    const maps = missingSampleMaps(result.needsMaps);
    if (hasSamplePacks(needs) && !maps.length) break;
    await Promise.all([loadSamplePacks(needs), loadSampleMaps(maps)]);
    result = compile();
  }
  return result;
}
