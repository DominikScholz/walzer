// `samples(...)`: a song's own sounds. It only records where they are; the player fetches
// them later, so nothing here touches the network.
//
//   samples({ thud: "thud.wav", keys: { c3: "keys-c3.wav", c4: "keys-c4.wav" } }, "https://example.com/sounds/")
//   samples("https://example.com/sounds/map.json")
//   samples("github:user/repo")

import { sampleMaps } from "../score/packs.ts";
import { midiOf } from "./theory.ts";

/** One sample file of a `samples({...})` map; `note` is its declared pitch (MIDI). */
export interface SampleFile {
  url: string;
  note?: number;
}

/**
 * Where a song's own samples come from. `overwrite` is the `samples()` option as written:
 * true lets the source's sounds replace Walzer's own of the same name, false only adds
 * names Walzer lacks. Left out, it is true except for the opt-in packs
 * (src/score/samples.ts decides).
 */
export type SampleSource = (
  | {
      /** `samples('github:user/repo[/branch]')`: the sample map at the repository's root. */
      kind: "github";
      spec: string;
      user: string;
      repo: string;
      branch: string;
      /** Raw base URL of the repository at that branch. */
      base: string;
      /** URL of its sample map. */
      manifest: string;
      /** Its sample map's sounds, once the host has fetched the map (`withFetchedSounds`). */
      sounds?: Record<string, SampleFile[]>;
    }
  | {
      /** `samples('https://…/map.json')`: a sample map by URL. */
      kind: "url";
      manifest: string;
      base: string;
      sounds?: Record<string, SampleFile[]>;
    }
  | {
      /** `samples({ name: url | [urls] | { note: url } }, base?)`. */
      kind: "map";
      base: string;
      sounds: Record<string, SampleFile[]>;
    }
) & { overwrite?: boolean };

/** The name of the sample map a repository or folder holds. */
const MAP_FILE = "strudel.json";

const plainObject = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

/** Joins a base URL and a path. */
function joinUrl(base: string, path: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  return base + path;
}

function githubSource(spec: string): Extract<SampleSource, { kind: "github" }> {
  const [user, repo, branch = "main", ...rest] = spec
    .slice("github:".length)
    .split("/")
    .filter(Boolean);
  if (!user || !repo)
    throw new Error(`samples("${spec}") needs the form github:user/repo.`);
  const path = rest.length ? rest.join("/") + "/" : "";
  const base = `https://raw.githubusercontent.com/${user}/${repo}/${branch}/${path}`;
  return {
    kind: "github",
    spec,
    user,
    repo,
    branch,
    base,
    manifest: `${base}${MAP_FILE}`,
  };
}

function baseUrl(base: unknown): string {
  const text = String(base ?? "");
  if (!text) return "";
  const url = text.startsWith("github:") ? githubSource(text).base : text;
  return url.endsWith("/") ? url : `${url}/`;
}

/** The files of one entry of a sample map. */
function sampleFiles(value: unknown, base: string): SampleFile[] {
  if (typeof value === "string") return [{ url: joinUrl(base, value) }];
  if (Array.isArray(value))
    return value.map((item) => ({ url: joinUrl(base, String(item)) }));
  if (value && typeof value === "object") {
    const out: SampleFile[] = [];
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const note = midiOf(key);
      if (note === undefined) continue;
      for (const file of sampleFiles(item, base)) out.push({ ...file, note });
    }
    return out;
  }
  return [];
}

/** The sounds of a sample map, as `samples({...})` takes it, with paths joined to `root`. */
function mapSounds(
  map: Record<string, unknown>,
  root: string,
): Record<string, SampleFile[]> {
  const sounds: Record<string, SampleFile[]> = {};
  for (const [name, entry] of Object.entries(map)) {
    if (name.startsWith("_")) continue;
    const files = sampleFiles(entry, root);
    if (files.length) sounds[name] = files;
  }
  return sounds;
}

/**
 * A source loaded by address with the sounds of its sample map, when the host has fetched
 * that map (`sampleMaps`, src/score/load-packs.ts); otherwise the source as it is.
 */
export function withFetchedSounds(source: SampleSource): SampleSource {
  if (source.kind === "map" || source.sounds) return source;
  const map = sampleMaps()[source.manifest];
  if (!plainObject(map)) return source;
  const root = map._base ? baseUrl(map._base) : source.base;
  return { ...source, sounds: mapSounds(map, root) };
}

let pending: SampleSource[] = [];
let pendingWarnings: string[] = [];

/** The sources and warnings collected since the last call; `song()` takes them. */
export function takeSamples(): { samples: SampleSource[]; warnings: string[] } {
  const taken = { samples: pending, warnings: pendingWarnings };
  pending = [];
  pendingWarnings = [];
  return taken;
}

/**
 * Loads sounds for the song that follows: a map of names to files, the URL of a sample
 * map (JSON), or `github:user/repo`. `{ overwrite: false }` as the last argument only adds
 * names Walzer does not have itself.
 */
export function samples(source: unknown, ...rest: unknown[]): void {
  const last = rest.at(-1);
  const given = plainObject(last) ? (rest.pop(), last.overwrite) : undefined;
  const options = typeof given === "boolean" ? { overwrite: given } : {};
  if (typeof source === "string") {
    if (source.startsWith("github:"))
      pending.push({ ...githubSource(source), ...options });
    else if (/^https?:\/\//.test(source)) {
      // The path decides, not what follows it: "map.json?token=1" is a map.
      const path = source.replace(/[?#].*$/, "");
      const query = source.slice(path.length);
      const file = path.endsWith(".json")
        ? path
        : `${path.replace(/\/?$/, "/")}${MAP_FILE}`;
      pending.push({
        kind: "url",
        manifest: file + query,
        base: file.slice(0, file.lastIndexOf("/") + 1),
        ...options,
      });
    } else
      pendingWarnings.push(
        `samples("${source}"): only github:user/repo, URLs and sample maps are supported; ignored.`,
      );
    return;
  }
  if (plainObject(source)) {
    const root = baseUrl(rest[0] ?? source._base);
    pending.push({
      kind: "map",
      base: root,
      sounds: mapSounds(source, root),
      ...options,
    });
    return;
  }
  pendingWarnings.push("samples() needs a source; the call was ignored.");
}
