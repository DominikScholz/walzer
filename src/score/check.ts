// What the sandboxed compiler hands the page. Compositions run in the sandbox, so the reply
// is untrusted data: `checkCompiled` keeps a forged reply inside the limits the compiler
// itself enforces (validate.ts for the score), so it cannot hang or confuse the page, and
// only lets the player fetch from http(s) URLs or the app's own bundled audio files.

import type { Location } from "../pattern/pattern.ts";
import type { DeferredEvent } from "./compile.ts";
import { GATED_PACKS, type AssetSource, type GatedPack } from "./samples.ts";
import { isPackName, type PackName } from "./packs.ts";
import type { ScoreV2 } from "./types.ts";
import { validateScore } from "./validate.ts";

export interface CompiledScore {
  score: ScoreV2;
  /** Where the player fetches each asset of the score. */
  sources: Record<string, AssetSource>;
  /** Events whose rate or loop needs the length of a sample loaded at runtime. */
  deferred: DeferredEvent[];
  warnings: string[];
  /** Distinct source ranges `[from, to)` that sounding events light up. */
  spans: [number, number][];
  /** For each event, indices into `spans`. */
  events: number[][];
  /** Sample-pack indexes the song needed that the compiler did not have. */
  needs?: PackName[];
  /** Sample maps by address the song needed that the compiler did not have. */
  needsMaps?: string[];
  /** Opt-in packs that hold sounds the song names without loading them. */
  needsOptIn?: GatedPack[];
}

/** Event locations as a shared span table plus span indices per event. */
export function compactLocations(locations: (Location[] | undefined)[]): {
  spans: [number, number][];
  events: number[][];
} {
  const spans: [number, number][] = [];
  const index = new Map<string, number>();
  const events = locations.map((list) => {
    const out: number[] = [];
    for (const { start, end } of list ?? []) {
      if (!(end > start)) continue;
      const key = `${start}:${end}`;
      let i = index.get(key);
      if (i === undefined) {
        i = spans.length;
        index.set(key, i);
        spans.push([start, end]);
      }
      if (!out.includes(i) && out.length < 64) out.push(i);
    }
    return out;
  });
  return { spans, events };
}

const fail = (what: string): never => {
  throw new Error(`The compiler returned an invalid ${what}.`);
};
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const FORMATS = new Set(["wav", "flac", "audio", "webaudiofont"]);
/** Bundled files live under the app's `audio/` folder; anything else is fetched by URL. */
const BUNDLED_PATH = /^audio\/[\w.-]+$/;
export const isFetchableUrl = (url: string) =>
  url.length <= 2000 && /^https?:\/\/[^\s]+$/i.test(url);

function checkSource(id: string, value: unknown): AssetSource {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail(`sample source (${id})`);
  const s = value as Record<string, unknown>;
  if (!FORMATS.has(String(s.format))) fail(`sample format (${id})`);
  const out: Record<string, unknown> = { ...s };
  // A URL the page will not fetch (relative, another scheme) only loses this sample.
  if (s.url !== undefined) {
    if (typeof s.url !== "string") return fail(`sample URL (${id})`);
    const ok =
      s.bundled === true ? BUNDLED_PATH.test(s.url) : isFetchableUrl(s.url);
    if (!ok) delete out.url;
  }
  if (s.manifests !== undefined) {
    if (!Array.isArray(s.manifests) || s.manifests.length > 16)
      fail(`sample map list (${id})`);
    out.manifests = (s.manifests as unknown[]).filter(
      (m): m is string => typeof m === "string" && isFetchableUrl(m),
    );
  }
  // The content hash only versions a bundled URL; anything else is dropped.
  if (
    s.hash !== undefined &&
    !(typeof s.hash === "string" && /^[0-9a-f]{1,64}$/.test(s.hash))
  )
    delete out.hash;
  if (s.zone !== undefined && !isInt(s.zone, 0, 4096))
    fail(`soundfont zone (${id})`);
  if (s.n !== undefined && !isInt(s.n, -1e6, 1e6)) fail(`sample (${id})`);
  if (
    s.name !== undefined &&
    (typeof s.name !== "string" || s.name.length > 200)
  )
    fail(`sample name (${id})`);
  if (typeof s.license !== "string" || s.license.length > 200)
    fail(`sample license (${id})`);
  if (s.root !== undefined && !isNum(s.root)) fail(`sample root (${id})`);
  if (
    s.loop !== undefined &&
    !(Array.isArray(s.loop) && s.loop.length === 2 && s.loop.every(isNum))
  )
    fail(`sample loop (${id})`);
  for (const key of ["sampleRate", "frames", "channels"])
    if (s[key] !== undefined && !isNum(s[key])) fail(`sample (${id})`);
  return out as unknown as AssetSource;
}

/** Checks a reply of the compiler worker for the given source text. */
export function checkCompiled(
  value: unknown,
  sourceLength: number,
): CompiledScore {
  if (!value || typeof value !== "object") return fail("reply");
  const reply = value as Record<string, unknown>;
  const problems = validateScore(reply.score);
  if (problems.length) fail(`score (${problems[0]})`);
  const score = reply.score as ScoreV2;
  const assets = score.assets ?? {};

  const rawSources = reply.sources;
  if (
    !rawSources ||
    typeof rawSources !== "object" ||
    Array.isArray(rawSources)
  )
    return fail("sample list");
  const sources: Record<string, AssetSource> = {};
  for (const id of Object.keys(assets)) {
    if (!Object.hasOwn(rawSources, id)) fail(`sample list (${id} missing)`);
    sources[id] = checkSource(id, (rawSources as Record<string, unknown>)[id]);
  }

  const rawDeferred = reply.deferred ?? [];
  if (!Array.isArray(rawDeferred) || rawDeferred.length > score.events.length)
    fail("deferred list");
  const deferred = (rawDeferred as Record<string, unknown>[]).map((d) => {
    if (
      !d ||
      !isInt(d.event, 0, score.events.length - 1) ||
      typeof d.asset !== "string" ||
      !Object.hasOwn(assets, d.asset) ||
      (d.speed !== undefined && !isNum(d.speed)) ||
      (d.loop !== undefined &&
        !(Array.isArray(d.loop) && d.loop.length === 2 && d.loop.every(isNum)))
    )
      fail("deferred event");
    return d as unknown as DeferredEvent;
  });

  const rawWarnings = reply.warnings ?? [];
  if (!Array.isArray(rawWarnings)) fail("warning list");
  const warnings = (rawWarnings as unknown[])
    .slice(0, 100)
    .map((w) => String(w).slice(0, 500));

  const spans: unknown[] = Array.isArray(reply.spans) ? reply.spans : [];
  if (reply.spans !== undefined && !Array.isArray(reply.spans))
    fail("source map");
  if (spans.length > 100_000) fail("source map");
  for (const span of spans)
    if (
      !Array.isArray(span) ||
      span.length !== 2 ||
      !isInt(span[0], 0, sourceLength) ||
      !isInt(span[1], span[0] as number, sourceLength)
    )
      fail("source map");
  const events = reply.events ?? score.events.map(() => []);
  if (!Array.isArray(events) || events.length !== score.events.length)
    fail("source map");
  for (const list of events as unknown[])
    if (
      !Array.isArray(list) ||
      list.length > 64 ||
      !list.every((i) => isInt(i, 0, spans.length - 1))
    )
      fail("source map");
  const rawNeeds = reply.needs ?? [];
  if (!Array.isArray(rawNeeds) || !rawNeeds.every(isPackName))
    fail("pack list");
  const needs = [...new Set(rawNeeds as PackName[])];
  const rawMaps = reply.needsMaps ?? [];
  if (
    !Array.isArray(rawMaps) ||
    rawMaps.length > 32 ||
    !rawMaps.every(
      (url) =>
        typeof url === "string" &&
        url.length <= 2048 &&
        /^https?:\/\//.test(url),
    )
  )
    fail("sample map list");
  const needsMaps = [...new Set(rawMaps as string[])];
  const rawOptIn = reply.needsOptIn ?? [];
  if (
    !Array.isArray(rawOptIn) ||
    !rawOptIn.every((p) => GATED_PACKS.includes(p as GatedPack))
  )
    fail("opt-in list");
  const needsOptIn = [...new Set(rawOptIn as GatedPack[])];
  return {
    score,
    sources,
    deferred,
    warnings,
    spans: spans as [number, number][],
    events: events as number[][],
    ...(needs.length ? { needs } : {}),
    ...(needsMaps.length ? { needsMaps } : {}),
    ...(needsOptIn.length ? { needsOptIn } : {}),
  };
}
