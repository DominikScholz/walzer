// Runs pasted JavaScript pattern code (and Walzer songs) and collects what it defines: the named
// tracks, the tempo, the song settings and the sample sources. The result is a Program,
// which src/score/compile.ts turns into a Score v2.
//
// As in the reference's REPL, the code is first transpiled (with @lezer/javascript):
//
// - `name: expr` and `$: expr` labels at the top level become named tracks (`$` lines are
//   numbered `$1`, `$2`, …); a leading underscore (`_name:`, `_$:`) mutes the track.
// - Double-quoted and backtick strings (without `${}`) become mini-notation patterns that
//   know their absolute source offset, so every hap carries the location of the atom that
//   made it (`hap.context.locations`). Single-quoted strings stay plain strings.
// - Top-level `await` is allowed. Nothing here touches the network (`samples()` only
//   records its source), so the awaited values are already there and evaluation stays
//   synchronous.
// - Without labels, `.p()`, `.play()` or `song()`, the value of the last expression
//   statement that is a pattern is the single track.
//
// The code runs with `new Function`, which is no sandbox: the browser calls this only inside
// the sandboxed compiler worker (web/sandbox.ts). This module uses no DOM or network APIs,
// so it runs in that worker and in Node alike.

import { parser, type SyntaxNode } from "./javascript-parser.js";
import { labelPlaces } from "./convert.ts";
import * as library from "./index.ts";
import { literal, literalText, MiniNotationError } from "./mini.ts";
import { Pattern, isPattern, reify, type Location } from "./pattern.ts";
import { setPatternCps } from "./sampling.ts";
import { sampleMaps } from "../score/packs.ts";

// ---------------------------------------------------------------------------------------
// Program

/** One sample file of a `samples({...})` map; `note` is its declared pitch (MIDI). */
export interface SampleFile {
  url: string;
  note?: number;
}

/**
 * Where a program's own samples come from. The browser player fetches them later.
 * `overwrite` is the `samples()` option as written: true lets the source's sounds replace
 * Walzer's own of the same name, false only adds names Walzer lacks. Left out, it is true
 * except for the opt-in packs (src/score/samples.ts decides).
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

/** Master settings, as in Score v2 (unchanged from v1). */
export interface MasterSettings {
  gain: number;
  dc: number;
  limiter: "soft" | "hard" | "none";
  ceiling: number;
  compressor?: {
    threshold: number;
    ratio: number;
    knee: number;
    attack: number;
    release: number;
    makeup: number;
  };
}

export interface ProgramTrack {
  name: string;
  pattern: Pattern;
  /** Intensity threshold from a `song()` group (0–1); `.intensity()` on events also counts. */
  intensity?: number;
  /** Where the track was defined (its label, or the `song()` key), if known. */
  location?: Location;
}

export interface Program {
  tracks: ProgramTrack[];
  /** Cycles per second. */
  cps: number;
  /** Loop length in cycles when the code sets one (`song({ bars })`); otherwise detected. */
  cycles?: number;
  title: string;
  seed: number;
  /** Seconds rendered after a one-shot song ends. */
  tail: number;
  /** False for a song that plays once (`song({ loop: false })`). */
  loop: boolean;
  master?: MasterSettings;
  /** Sample sources loaded by `samples(...)`, in call order. */
  samples: SampleSource[];
  /** `soundAlias(name, alias)`: alias → sound name. */
  soundAliases: Record<string, string>;
  /** `aliasBank(bank, alias)`: alias → bank name. */
  bankAliases: Record<string, string>;
  /** `setMaxPolyphony(n)`. */
  maxPolyphony?: number;
  /** `setGainCurve(f)`: applied to each event's gain by the compiler. */
  gainCurve?: (gain: number) => number;
  warnings: string[];
  /** The evaluated code, so later errors (lazy mini-notation) can name their line. */
  source?: string;
}

export interface EvaluateOptions {
  /** Longest accepted source, in characters (default 100 000). */
  maxLength?: number;
}

/** An error in the evaluated code, with its 1-based line and column when known. */
export class EvaluationError extends Error {
  constructor(
    message: string,
    readonly line?: number,
    readonly column?: number,
    readonly offset?: number,
  ) {
    super(line === undefined ? message : `Line ${line}: ${message}`);
    this.name = "EvaluationError";
  }
}

/** Default tempo of JavaScript code: 0.5 cycles per second (30 cycles per minute). */
export const DEFAULT_CPS = 0.5;

// ---------------------------------------------------------------------------------------
// Transpiler

/** Names of the helpers the transpiled code calls; chosen so user code never meets them. */
const H = {
  track: "__walzer_track",
  str: "__walzer_str",
  wait: "__walzer_await",
  expr: "__walzer_expr",
};

interface Edit {
  /** Replaced range; `from === to` for an insertion. */
  from: number;
  to: number;
  text: string;
  /** Closings at a position go before openings; inner closings before outer ones. */
  close: boolean;
  /** Length of the wrapped node, to order edits at the same position. */
  span: number;
}

export interface Transpiled {
  /** The rewritten code; line breaks are kept, so line numbers match the source. */
  code: string;
  /** Top-level labels, in order. */
  labels: { name: string; from: number; to: number }[];
  /** Imports of anything but walzerjs, which the editor cannot load. */
  foreign: { specifier: string; at: number }[];
}

const FUNCTION_NODES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunction",
  "MethodDeclaration",
  "ClassBody",
]);

/** Rewrites REPL-style code into plain JavaScript (see the header of this file). */
export function transpile(source: string): Transpiled {
  const tree = parser.parse(source);
  const edits: Edit[] = [];
  const labels: Transpiled["labels"] = [];
  const foreign: Transpiled["foreign"] = [];
  const top = tree.topNode;

  // Top-level statements: labels become tracks; every expression statement reports its
  // value so the last pattern can play when nothing else is named.
  const blank = (from: number, to: number) =>
    edits.push({
      from,
      to,
      text: source.slice(from, to).replace(/[^\n]/g, ""),
      close: false,
      span: to - from,
    });
  for (let stmt = top.firstChild; stmt; stmt = stmt.nextSibling) {
    // The module form of a song (src/pattern/convert.ts): imports from walzerjs name what
    // is already in scope, and `export` only marks what a host app imports.
    if (stmt.name === "ImportDeclaration") {
      const from = stmt.getChild("String");
      const specifier = from ? source.slice(from.from + 1, from.to - 1) : "";
      if (isWalzerModule(specifier)) blank(stmt.from, stmt.to);
      else foreign.push({ specifier, at: stmt.from });
      continue;
    }
    if (stmt.name === "ExportDeclaration") {
      const next = stmt.firstChild?.nextSibling;
      if (next?.name === "default") {
        blank(stmt.from, next.to);
        const value = next.nextSibling;
        if (value && value.name !== ";")
          edits.push(opening(value, `${H.expr}(`), closing(value, ")"));
      } else if (next && next.name !== "ExportGroup" && next.name !== "*")
        blank(stmt.from, next.from); // `export const`, `export function`
      else blank(stmt.from, stmt.to); // `export { a, b }`, `export * from`
      continue;
    }
    if (stmt.name === "LabeledStatement") {
      const label = stmt.getChild("Label");
      const body = stmt.lastChild;
      const expr =
        body?.name === "ExpressionStatement" ? body.firstChild : null;
      if (!label || !expr) continue;
      const colon = label.nextSibling;
      const name = source.slice(label.from, label.to);
      labels.push({ name, from: label.from, to: label.to });
      edits.push({
        from: label.from,
        to: colon?.name === ":" ? colon.to : label.to,
        text: `${H.track}(${JSON.stringify(name)}, ${label.from}, ${label.to}, `,
        close: false,
        span: expr.to - label.from,
      });
      edits.push(closing(expr, ")"));
    } else if (stmt.name === "ExpressionStatement") {
      const expr = stmt.firstChild;
      if (!expr) continue;
      edits.push(opening(expr, `${H.expr}(`));
      edits.push(closing(expr, ")"));
    }
  }

  // Strings and top-level awaits anywhere in the tree.
  const visit = (node: SyntaxNode, inFunction: boolean) => {
    if (node.name === "String" && source[node.from] === '"') {
      if (!isPropertyKey(node) && !isModuleSource(node)) wrapString(node);
      return;
    }
    if (node.name === "TemplateString") {
      if (!node.getChild("Interpolation") && !isTagged(node)) wrapString(node);
      return;
    }
    if (node.name === "AwaitExpression" && !inFunction) {
      const keyword = node.firstChild;
      if (keyword && keyword.name === "await") {
        edits.push({
          from: keyword.from,
          to: keyword.to,
          text: `${H.wait}(`,
          close: false,
          span: node.to - node.from,
        });
        edits.push(closing(node, ")"));
      }
    }
    const nested = inFunction || FUNCTION_NODES.has(node.name);
    for (let child = node.firstChild; child; child = child.nextSibling)
      visit(child, nested);
  };
  const wrapString = (node: SyntaxNode) => {
    edits.push(opening(node, `${H.str}(`));
    // Atom offsets count from the first character inside the quotes.
    edits.push(closing(node, `, ${node.from + 1})`));
  };
  visit(top, false);

  edits.sort(
    (a, b) =>
      a.from - b.from ||
      (a.close === b.close ? 0 : a.close ? -1 : 1) ||
      (a.close ? a.span - b.span : b.span - a.span),
  );
  let code = "";
  let at = 0;
  for (const edit of edits) {
    code += source.slice(at, edit.from) + edit.text;
    at = edit.to;
  }
  code += source.slice(at);
  return { code, labels, foreign };
}

/** `walzerjs` (the npm package) and its subpaths: the modules a song's imports may name. */
export function isWalzerModule(specifier: string): boolean {
  return /^walzerjs(?:\/|$)/.test(specifier);
}

function opening(node: SyntaxNode, text: string): Edit {
  return {
    from: node.from,
    to: node.from,
    text,
    close: false,
    span: node.to - node.from,
  };
}

function closing(node: SyntaxNode, text: string): Edit {
  return {
    from: node.to,
    to: node.to,
    text,
    close: true,
    span: node.to - node.from,
  };
}

/** `"key": value` in an object literal or class body. */
function isPropertyKey(node: SyntaxNode): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.name === "Property" || parent.name === "PropertyDefinition")
    return node.nextSibling?.name === ":" || parent.firstChild === node;
  return parent.name === "MethodDeclaration";
}

function isModuleSource(node: SyntaxNode): boolean {
  const parent = node.parent?.name;
  return parent === "ImportDeclaration" || parent === "ExportDeclaration";
}

function isTagged(node: SyntaxNode): boolean {
  return node.parent?.name === "TaggedTemplateExpression";
}

/** The first syntax error lezer found, as an offset. */
function syntaxErrorOffset(source: string): number | undefined {
  let found: number | undefined;
  parser.parse(source).iterate({
    enter(node) {
      if (found !== undefined) return false;
      if (node.type.isError) {
        found = node.from;
        return false;
      }
      return undefined;
    },
  });
  return found;
}

// ---------------------------------------------------------------------------------------
// Evaluation session

interface Session {
  tracks: Map<string, ProgramTrack>;
  anonymous: number;
  lastPattern?: Pattern;
  usedSong: boolean;
  program: Program;
  all: ((pat: Pattern) => Pattern)[];
  each: ((pat: Pattern) => Pattern)[];
}

/** The session of the code `evaluate()` is running. */
let session: Session | undefined;
/**
 * Outside `evaluate()`, in a song written as a plain JavaScript module, the REPL functions
 * (`setcpm`, `samples`, `all`, …) collect into this session until `song()` takes it.
 */
let pending: Session | undefined;

function newSession(): Session {
  return {
    tracks: new Map(),
    anonymous: 0,
    usedSong: false,
    program: emptyProgram(),
    all: [],
    each: [],
  };
}

function addTrack(
  s: Session,
  rawName: string,
  value: unknown,
  location?: Location,
  intensity?: number,
): void {
  if (rawName.startsWith("_")) return; // muted
  let name = rawName;
  if (name === "$" || name === "") name = `$${++s.anonymous}`;
  if (value === undefined || value === null) {
    s.program.warnings.push(`Track "${name}" has no pattern; it was skipped.`);
    return;
  }
  const pattern = toPattern(value, name);
  // A later definition with the same name replaces the earlier one, as in the reference.
  s.tracks.delete(name);
  s.tracks.set(name, {
    name,
    pattern,
    ...(intensity === undefined ? {} : { intensity }),
    ...(location ? { location } : {}),
  });
}

function toPattern(value: unknown, name: string): Pattern {
  if (isPattern(value)) return value as Pattern;
  if (typeof value === "string" || typeof value === "number")
    return reify(value) as Pattern;
  if (Array.isArray(value)) return reify(value) as Pattern;
  throw new Error(`Track "${name}" must be a pattern.`);
}

function current(): Session {
  return session ?? (pending ??= newSession());
}

// Pattern methods that name a track: `.p("name")`, `.play()`; `.q()` is the
// queue-for-next-cycle variant, which plays the same here.
const proto = Pattern.prototype as unknown as Record<string, unknown>;
proto.p = function (this: Pattern, name: unknown) {
  addTrack(current(), String(literalText(name) ?? name), this);
  return this;
};
proto.q = proto.p;
proto.play = function (this: Pattern) {
  addTrack(current(), "$", this);
  return this;
};

// ---------------------------------------------------------------------------------------
// REPL-level functions

/** A thenable that is already resolved, so `await samples(...)` stays synchronous. */
const DONE = Object.freeze({
  then(resolve?: (value: undefined) => unknown) {
    resolve?.(undefined);
    return DONE;
  },
  [Symbol.for("walzer.done")]: true,
});

function plain(value: unknown): unknown {
  const text = literalText(value);
  if (text !== undefined) return text;
  if (isPattern(value)) {
    const haps = (value as Pattern).queryArc(0, 1);
    if (haps.length === 1) return haps[0]!.value;
  }
  return value;
}

function plainNumber(value: unknown, what: string): number {
  const v = plain(value);
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw new Error(`${what} must be a number.`);
  return n;
}

function setCps(value: unknown): void {
  const cps = plainNumber(value, "setcps");
  if (!(cps > 0))
    throw new RangeError(`setcps needs a tempo above 0; got ${cps}.`);
  current().program.cps = cps;
  setPatternCps(cps);
}

const NOTE_KEY = /^[a-gA-G](?:#|b|s|f)*-?\d*$/;

/** Joins a base URL and a path; github: bases become raw URLs. */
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
    manifest: `${base}strudel.json`,
  };
}

function baseUrl(base: unknown): string {
  const text = String(plain(base) ?? "");
  if (!text) return "";
  const url = text.startsWith("github:") ? githubSource(text).base : text;
  return url.endsWith("/") ? url : `${url}/`;
}

/** The files of one entry of a sample map. */
function sampleFiles(value: unknown, base: string): SampleFile[] {
  const v = plain(value);
  if (typeof v === "string") return [{ url: joinUrl(base, v) }];
  if (Array.isArray(v))
    return v.map((item) => ({ url: joinUrl(base, String(plain(item))) }));
  if (v && typeof v === "object") {
    // A pitched map: { c3: "file.wav", g3: [...] }.
    const out: SampleFile[] = [];
    for (const [key, item] of Object.entries(v as Record<string, unknown>)) {
      if (!NOTE_KEY.test(key)) continue;
      const note = library.noteToMidi(key);
      for (const file of sampleFiles(item, base))
        out.push(note === undefined ? file : { ...file, note });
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

/** Adds a `github:user/repo` or URL sample source to the program. */
function addSampleSpec(
  program: Program,
  value: string,
  options: { overwrite?: boolean },
): void {
  if (value.startsWith("github:"))
    program.samples.push({ ...githubSource(value), ...options });
  else if (/^https?:\/\//.test(value)) {
    const manifest = value.endsWith(".json")
      ? value
      : `${value.replace(/\/?$/, "/")}strudel.json`;
    program.samples.push({
      kind: "url",
      manifest,
      base: manifest.slice(0, manifest.lastIndexOf("/") + 1),
      ...options,
    });
  } else
    program.warnings.push(
      `samples("${value}"): only github:user/repo, URLs and sample maps are supported; ignored.`,
    );
}

/** `samples(source, base?, options?)`; the options are a plain object as the last argument. */
function samples(source: unknown, ...rest: unknown[]): typeof DONE {
  const s = current();
  const value = plain(source);
  const last = rest.at(-1);
  const given = plainObject(last) ? (rest.pop(), last.overwrite) : undefined;
  const options = typeof given === "boolean" ? { overwrite: given } : {};
  if (typeof value === "string") {
    addSampleSpec(s.program, value, options);
    return DONE;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const map = value as Record<string, unknown>;
    const root = baseUrl(rest[0] ?? map._base);
    const sounds = mapSounds(map, root);
    s.program.samples.push({ kind: "map", base: root, sounds, ...options });
    return DONE;
  }
  s.program.warnings.push("samples() needs a source; the call was ignored.");
  return DONE;
}

// ---- song() --------------------------------------------------------------------------

export interface SongOptions {
  title?: string;
  /** Beats per minute, four beats per cycle: cps = bpm / 240. */
  bpm?: number;
  /** Cycles per minute (the reference's setcpm), instead of bpm. */
  cpm?: number;
  /** Loop length in bars (cycles). */
  bars?: number;
  seed?: number;
  tail?: number;
  /** False plays the song once, then `tail` seconds. */
  loop?: boolean;
  master?: Record<string, unknown>;
}

function bounded(
  value: unknown,
  min: number,
  max: number,
  what: string,
): number {
  const n = Number(plain(value));
  if (!Number.isFinite(n) || n < min || n > max)
    throw new RangeError(`${what} must be between ${min} and ${max}.`);
  return n;
}

/** Master settings with defaults (the same rules as the v1 compiler). */
/**
 * Walzer's output stage: unity gain (the reference's output level), a 5 Hz DC blocker and a soft
 * limiter (tanh at 0 dBFS) where the reference would clip.
 */
export const DEFAULT_MASTER: MasterSettings = {
  gain: 1,
  dc: 5,
  limiter: "soft",
  ceiling: 0,
};

export function masterSettings(options: unknown): MasterSettings {
  if (!options || typeof options !== "object")
    throw new Error("Master settings must be an object.");
  const o = options as Record<string, unknown>;
  const limiter = String(plain(o.limiter ?? "soft"));
  if (!["soft", "hard", "none"].includes(limiter))
    throw new Error("Unknown master limiter.");
  const c = o.compressor as Record<string, unknown> | false | undefined;
  if (
    c !== undefined &&
    c !== false &&
    (!c || typeof c !== "object" || Array.isArray(c))
  )
    throw new Error("Compressor settings must be an object or false.");
  return {
    gain: bounded(o.gain ?? DEFAULT_MASTER.gain, 0, 4, "Master gain"),
    dc: bounded(o.dc ?? 5, 0, 100, "Master DC cutoff"),
    limiter: limiter as MasterSettings["limiter"],
    ceiling: bounded(o.ceiling ?? 0, -24, 0, "Master ceiling"),
    ...(c && {
      compressor: {
        threshold: bounded(c.threshold ?? -3, -60, 0, "Compressor threshold"),
        ratio: bounded(c.ratio ?? 10, 1, 20, "Compressor ratio"),
        knee: bounded(c.knee ?? 10, 0, 40, "Compressor knee"),
        attack: bounded(c.attack ?? 0.005, 0.0001, 1, "Compressor attack"),
        release: bounded(c.release ?? 0.05, 0.001, 3, "Compressor release"),
        makeup: bounded(c.makeup ?? 0, -24, 24, "Compressor makeup"),
      },
    }),
  };
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !isPattern(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

const THRESHOLD = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** The tracks of `song()`: patterns by name, and intensity groups of them by threshold. */
export type SongTracks = Record<string, unknown>;

/**
 * Walzer's `song(options, { kick, bass, 0.5: { lead } })`: song settings plus named
 * tracks; a numeric key groups the tracks that enter from that intensity.
 *
 * In a song written as a plain JavaScript module it returns the finished Program, which
 * `compileProgram()` turns into a score; the tracks, tempo and `samples()` calls made
 * before it belong to it. Inside `evaluate()` the evaluator collects the song itself.
 */
export function song(options?: SongOptions, tracks?: SongTracks): Program {
  const inside = session !== undefined;
  const s = current();
  try {
    defineSong(s, options, tracks);
  } catch (error) {
    if (!inside) pending = undefined;
    throw error;
  }
  // The evaluator reads the session itself. Nothing is returned, so a trailing song()
  // does not replace the pattern that plays when no track is named.
  if (inside) return undefined as unknown as Program;
  pending = undefined;
  return finish(s);
}

function defineSong(s: Session, options: unknown, tracks: unknown): void {
  if (s.usedSong) throw new Error("Define one song per composition.");
  s.usedSong = true;
  if (!plainObject(options ?? {}))
    throw new Error("song() options must be an object.");
  const o = (options ?? {}) as SongOptions & Record<string, unknown>;
  const p = s.program;
  if (o.title !== undefined) {
    p.title = String(plain(o.title));
    if (p.title.length > 200)
      throw new Error("Song titles have at most 200 characters.");
  }
  if (o.bpm !== undefined) p.cps = bounded(o.bpm, 20, 999, "Tempo") / 240;
  else if (o.cpm !== undefined) p.cps = bounded(o.cpm, 1, 600, "Tempo") / 60;
  if (o.bpm !== undefined || o.cpm !== undefined) setPatternCps(p.cps);
  if (o.bars !== undefined) p.cycles = bounded(o.bars, 0.0625, 1024, "Bars");
  if (o.seed !== undefined)
    p.seed = Math.trunc(bounded(o.seed, 0, 2 ** 32 - 1, "Seed"));
  if (o.tail !== undefined) p.tail = bounded(o.tail, 0, 15, "Tail");
  if (o.loop !== undefined) p.loop = Boolean(plain(o.loop));
  if (o.master !== undefined) p.master = masterSettings(o.master);
  if (tracks === undefined) return;
  if (!plainObject(tracks))
    throw new Error(
      "Use song(options, { drums, bass, 0.5: { lead } }): tracks must be a named object; a numeric key groups the tracks that enter from that intensity.",
    );
  const groups: [number, Record<string, unknown>][] = [];
  const seen = new Set<number>();
  for (const [key, value] of Object.entries(tracks)) {
    if (!plainObject(value)) {
      addTrack(s, key, value);
      continue;
    }
    const threshold = Number(key);
    if (!THRESHOLD.test(key) || !(threshold >= 0 && threshold <= 1))
      throw new Error(`Intensity group "${key}" must be a number from 0 to 1.`);
    if (seen.has(threshold))
      throw new Error(
        `Intensity threshold ${threshold} is defined more than once.`,
      );
    seen.add(threshold);
    if (!Object.keys(value).length)
      throw new Error(
        `Intensity group ${threshold} needs at least one named track.`,
      );
    groups.push([threshold, value]);
  }
  // JavaScript lists integer keys first; layers go from the lowest threshold up.
  groups.sort((a, b) => a[0] - b[0]);
  for (const [threshold, group] of groups)
    for (const [name, value] of Object.entries(group)) {
      if (s.tracks.has(name))
        throw new Error(`Track "${name}" appears more than once in song().`);
      addTrack(s, name, value, undefined, threshold);
    }
}

// ---- the other REPL functions ----------------------------------------------------------

/** Sets the tempo in cycles per second (one cycle is one bar). */
export const setcps = (cps: unknown): void => setCps(cps);
/** Sets the tempo in cycles per minute: `setcpm(120 / 4)` is 120 bpm in 4/4. */
export const setcpm = (cpm: unknown): void =>
  setCps(plainNumber(cpm, "setcpm") / 60);
export { samples };
export const soundAlias = (name: unknown, alias: unknown): void => {
  current().program.soundAliases[String(plain(alias))] = String(plain(name));
};
export const aliasBank = (bank: unknown, alias: unknown): void => {
  current().program.bankAliases[String(plain(alias))] = String(plain(bank));
};
/** Applies a function to the whole song: every track after its own `each()`. */
export const all = (fn: (pat: Pattern) => Pattern): void => {
  if (typeof fn !== "function") throw new Error("all() needs a function.");
  current().all.push(fn);
};
/** Applies a function to every track. */
export const each = (fn: (pat: Pattern) => Pattern): void => {
  if (typeof fn !== "function") throw new Error("each() needs a function.");
  current().each.push(fn);
};
/** Forgets the tracks defined so far. */
export const hush = (): Pattern => {
  const s = current();
  s.tracks.clear();
  s.lastPattern = undefined;
  return library.silence as Pattern;
};
export const setMaxPolyphony = (n: unknown): void => {
  current().program.maxPolyphony = Math.round(bounded(n, 1, 256, "Polyphony"));
};
export const setGainCurve = (f: unknown): void => {
  if (typeof f !== "function")
    throw new Error("setGainCurve() needs a function.");
  current().program.gainCurve = f as (g: number) => number;
};
/** Defines a pattern function, also as a method: `register("x", (a, pat) => …)`. */
export const register = (name: unknown, fn: unknown) => {
  const key = String(plain(name));
  if (typeof fn !== "function") throw new Error("register() needs a function.");
  const f = fn as (...args: unknown[]) => unknown;
  proto[key] = function (this: Pattern, ...args: unknown[]) {
    return f(...args, this);
  };
  return (...args: unknown[]) =>
    args.length >= f.length
      ? f(...args)
      : (pat: unknown) => f(...args, reify(pat));
};

// ---- accepted and ignored --------------------------------------------------------------

/** Visual, MIDI, OSC and other output methods: they return the pattern unchanged. */
const IGNORED_METHODS = [
  "pianoroll",
  "_pianoroll",
  "punchcard",
  "_punchcard",
  "scope",
  "_scope",
  "tscope",
  "_tscope",
  "fscope",
  "_fscope",
  "spiral",
  "_spiral",
  "pitchwheel",
  "_pitchwheel",
  "spectrum",
  "_spectrum",
  "wordfall",
  "_wordfall",
  "colour",
  "markcss",
  "drawLine",
  "log",
  "logValues",
  "onTrigger",
  "onTriggerTime",
  "onPaint",
  "draw",
  "midi",
  "midin",
  "osc",
  "mqtt",
  "serial",
  "hydra",
  "csound",
  "csoundm",
  "speak",
  "tag",
  "withLoc",
  "stripContext",
  "setContext",
  "xfade",
] as const;

for (const name of IGNORED_METHODS)
  if (!(name in proto))
    proto[name] = function (this: Pattern) {
      return this;
    };

const noop = () => undefined;
const zero = () => library.pure(0);

/** Globals that make no sound here. */
export const IGNORED_GLOBALS: Record<string, unknown> = {
  initHydra: () => DONE,
  H: () => 0,
  loadCsound: DONE,
  loadOrc: () => DONE,
  hsl: (h: number, s: number, l: number) => `hsl(${h}, ${s}, ${l})`,
  hsla: (h: number, s: number, l: number, a: number) =>
    `hsla(${h}, ${s}, ${l}, ${a})`,
  backgroundImage: noop,
  cleanupUi: noop,
  cleanupDraw: noop,
  input: zero,
  gamepad: () =>
    new Proxy({}, { get: () => library.pure(0) }) as Record<string, unknown>,
  keyDown: () => library.pure(false),
  midin: () => zero,
  sysex: noop,
  slider: (value: unknown) => (value === undefined ? 0 : value),
  setVoicingRange: noop,
  defaultmidimap: noop,
  midimaps: noop,
};

// ---------------------------------------------------------------------------------------
// evaluate()

const RESERVED = new Set([
  "eval",
  "arguments",
  "await",
  "yield",
  "let",
  "static",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "default",
  "delete",
  "new",
  "this",
  "void",
  "in",
  "of",
]);

function scope(s: Session): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(library))
    if (/^[A-Za-z_$][\w$]*$/.test(name) && !RESERVED.has(name))
      base[name] = value;
  Object.assign(base, IGNORED_GLOBALS, {
    Pattern,
    setcps,
    setCps: setcps,
    setcpm,
    setCpm: setcpm,
    samples,
    soundAlias,
    aliasBank,
    all,
    each,
    hush,
    song,
    setMaxPolyphony,
    setGainCurve,
    register,
    [H.track]: (name: string, from: number, to: number, value: unknown) => {
      addTrack(s, name, value, { start: from, end: to });
      return value;
    },
    [H.str]: (text: string, offset: number) => literal(text, offset),
    [H.wait]: (value: unknown) => {
      if (
        value &&
        typeof value === "object" &&
        Symbol.for("walzer.done") in value
      )
        return undefined;
      if (value && typeof (value as { then?: unknown }).then === "function") {
        s.program.warnings.push(
          "Top-level await only waits for samples() and similar calls here; another promise was not awaited.",
        );
        return undefined;
      }
      return value;
    },
    [H.expr]: (value: unknown) => {
      if (isPattern(value)) s.lastPattern = value as Pattern;
      return value;
    },
  });
  return base;
}

/** Lines the Function constructor adds before the body. */
let headerLines: number | undefined;

function functionHeaderLines(): number {
  if (headerLines !== undefined) return headerLines;
  try {
    new Function('"use strict";{\nthrow new Error("x")\n}')();
  } catch (error) {
    const line = stackPosition(error)?.line;
    headerLines = line === undefined ? 0 : line - 1;
  }
  return headerLines ?? 0;
}

function stackPosition(
  error: unknown,
): { line: number; column: number } | undefined {
  const stack = error instanceof Error ? String(error.stack ?? "") : "";
  const m = /<anonymous>:(\d+):(\d+)/.exec(stack);
  return m ? { line: Number(m[1]), column: Number(m[2]) } : undefined;
}

/** 1-based line and column of an offset in `source`. */
export function lineColumn(
  source: string,
  offset: number,
): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < offset && i < source.length; i++)
    if (source[i] === "\n") {
      line++;
      start = i + 1;
    }
  return { line, column: offset - start + 1 };
}

function emptyProgram(): Program {
  return {
    tracks: [],
    cps: DEFAULT_CPS,
    title: "",
    seed: 1,
    tail: 0,
    loop: true,
    samples: [],
    soundAliases: {},
    bankAliases: {},
    warnings: [],
  };
}

/** Evaluates JavaScript code into a Program. Throws EvaluationError. */
export function evaluate(
  source: string,
  options: EvaluateOptions = {},
): Program {
  const maxLength = options.maxLength ?? 100_000;
  if (source.length > maxLength)
    throw new EvaluationError(
      `The code exceeds ${maxLength.toLocaleString("en")} characters.`,
    );
  const { code, foreign } = transpile(source);
  if (foreign.length) {
    const { specifier, at } = foreign[0]!;
    const where = lineColumn(source, at);
    throw new EvaluationError(
      `Only walzerjs can be imported here, not "${specifier}".`,
      where.line,
      where.column,
      at,
    );
  }
  let fn: (...args: unknown[]) => unknown;
  const s = newSession();
  const globals = scope(s);
  try {
    fn = new Function(
      ...Object.keys(globals),
      `"use strict";{\n${code}\n}`,
    ) as typeof fn;
  } catch (error) {
    const offset = syntaxErrorOffset(source);
    const where = offset === undefined ? undefined : lineColumn(source, offset);
    throw new EvaluationError(
      error instanceof Error ? error.message : String(error),
      where?.line,
      where?.column,
      offset,
    );
  }
  const outer = session;
  session = s;
  setPatternCps(DEFAULT_CPS);
  try {
    fn(...Object.values(globals));
  } catch (error) {
    throw runtimeError(error, source);
  } finally {
    session = outer;
  }
  try {
    const program = finish(s);
    program.source = source;
    inCodeOrder(program);
    return program;
  } catch (error) {
    throw runtimeError(error, source);
  }
}

/**
 * A module's `song()` lists the tracks grouped by intensity. Its lanes follow the code
 * instead, as in the label style, so converting leaves the lanes and their colors alone.
 * Tracks written at `song()` keep its order. Lane order does not change the sound.
 */
function inCodeOrder(program: Program) {
  let places: Map<string, number>;
  try {
    places = labelPlaces(program.source ?? "");
  } catch {
    return; // code the conversion cannot read keeps the order of song()
  }
  const at = (track: ProgramTrack) => places.get(track.name)!;
  const listed = program.tracks
    .filter((track) => places.has(track.name))
    .sort((a, b) => at(a) - at(b));
  program.tracks = program.tracks.map((track) =>
    places.has(track.name) ? listed.shift()! : track,
  );
}

/** The Program a session made: its tracks, with `each()` and `all()` applied. */
function finish(s: Session): Program {
  const program = s.program;
  let tracks = [...s.tracks.values()];
  if (!tracks.length && s.lastPattern)
    tracks = [{ name: "main", pattern: s.lastPattern }];
  for (const track of tracks) {
    let pattern = track.pattern;
    for (const f of s.each) pattern = reify(f(pattern)) as Pattern;
    for (const f of s.all) pattern = reify(f(pattern)) as Pattern;
    track.pattern = pattern;
  }
  program.tracks = tracks;
  if (!tracks.length)
    program.warnings.push(
      'Nothing to play: name a track (`$: s("bd")`), end with a pattern, or call song().',
    );
  return program;
}

function runtimeError(error: unknown, source: string): EvaluationError {
  if (error instanceof EvaluationError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof MiniNotationError) {
    const where = lineColumn(source, error.position);
    return new EvaluationError(
      message,
      where.line,
      where.column,
      error.position,
    );
  }
  const position = stackPosition(error);
  if (position) {
    const line = position.line - functionHeaderLines();
    if (line >= 1 && line <= source.split("\n").length)
      return new EvaluationError(message, line, position.column);
  }
  return new EvaluationError(message);
}
