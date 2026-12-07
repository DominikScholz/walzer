// The names of the JavaScript and Haskell pattern libraries Walzer's language is compatible
// with may appear in Markdown documentation (README.md, CONTRIBUTING.md, AGENTS.md, docs/*.md), but
// nowhere else in the repository: not in help, UI strings, warnings, comments, identifiers,
// paths, tests, fixtures, scripts or the Rust sources. The only exceptions are the literal
// third-party addresses below, which the program, its tests or a licence notice need
// verbatim. ALLOWED is the complete record of what remains: every entry must still match,
// so a stale one fails as well.
//
// The two names are built from pieces, so this file does not contain them itself.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const JS_NAME = ["str", "udel"].join("");
const HS_NAME = ["ti", "dal"].join("");
const NAMES = new RegExp(`${JS_NAME}|${HS_NAME}`, "i");

/** Markdown documentation files that may name the two libraries freely. */
const isDoc = (path: string) =>
  path === "README.md" ||
  path === "CONTRIBUTING.md" ||
  path === "AGENTS.md" ||
  /^docs\/[^/]+\.md$/.test(path);

interface Allowed {
  /** The literal, as a pattern; everything it matches is removed before the check. */
  pattern: RegExp;
  /** The tracked files it may occur in. */
  paths: readonly string[];
  /** Why it has to stay verbatim. */
  why: string;
}

const ALLOWED: readonly Allowed[] = [
  {
    // `github:…/dirt-samples`, raw.githubusercontent.com URLs, the repository key, and
    // the same text escaped inside a regular expression.
    pattern: new RegExp(String.raw`${HS_NAME}cycles\\?/dirt-samples`, "gi"),
    paths: [
      "scripts/licenses.mjs",
      "scripts/sample-packs.mjs",
      "src/score/opt-in.ts",
      "src/score/packs/dirt-samples.json",
      "tests/asset-loader.test.ts",
      "tests/browser/opt-in.spec.ts",
      "tests/browser/pattern-help.spec.ts",
      "tests/browser/samples.spec.ts",
      "tests/evaluate-runner.test.ts",
      "tests/help.test.ts",
      "tests/opt-in.test.ts",
      "tests/score-compile.test.ts",
      "web/main.ts",
      "THIRD_PARTY_NOTICES.txt",
    ],
    why: "Dirt-Samples' repository: the opt-in line a user types, its constant, the pinned file list, the notices and the tests that load it",
  },
  {
    // The repository owner as the `github:` parser splits it.
    pattern: new RegExp(String.raw`"${HS_NAME}cycles"`, "g"),
    paths: ["tests/evaluate-runner.test.ts"],
    why: "the parsed `user` of the Dirt-Samples opt-in line",
  },
  {
    // `github:geikha/…`, its earlier home `ritchse/…`, raw URLs and the regex form.
    pattern: new RegExp(
      String.raw`(?:geikha|ritchse\)?)\\?/${HS_NAME}-drum-machines`,
      "g",
    ),
    paths: [
      "scripts/licenses.mjs",
      "scripts/sample-packs.mjs",
      "src/score/opt-in.ts",
      "src/score/packs/drum-machines.json",
      "src/ui/help/controls.ts",
      "tests/asset-loader.test.ts",
      "tests/browser/opt-in.spec.ts",
      "tests/browser/pattern-help.spec.ts",
      "tests/help.test.ts",
      "tests/opt-in.test.ts",
      "tests/score-compile.test.ts",
      "web/main.ts",
      "THIRD_PARTY_NOTICES.txt",
    ],
    why: "the drum machines pack's repository: the opt-in line a user types, its constant, the pinned file list, the notices and the tests that load it",
  },
  {
    pattern: new RegExp(String.raw`${HS_NAME}cycles/uzu-drumkit`, "g"),
    paths: [
      "public/audio/SOUNDFONT-SOURCES.json",
      "public/audio/UZU-SOURCES.json",
      "scripts/import-uzu.py",
      "scripts/soundfont-sources.json",
      "src/score/packs/uzu.json",
      "src/score/samples.ts",
      "web/main.ts",
      "THIRD_PARTY_NOTICES.txt",
    ],
    why: "source and licence evidence of the bundled uzu-drumkit files: source manifests, the import script, the notices, the Credits and licensing links",
  },
  {
    pattern: new RegExp(String.raw`\b${JS_NAME}\.json\b`, "g"),
    paths: [
      "scripts/import-uzu.py",
      "src/pattern/evaluate.ts",
      "tests/asset-loader.test.ts",
      "tests/browser/samples.spec.ts",
      "tests/evaluate-runner.test.ts",
      "tests/score-compile.test.ts",
    ],
    why: "the manifest file name third-party sample repositories publish: the loader and its tests",
  },
];

function tracked(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "");
}

test("no tracked path carries either name", () => {
  const named = tracked().filter((path) => NAMES.test(path));
  assert.deepEqual(named, []);
});

test("the names appear only in docs and in the allowed literal addresses", () => {
  const found: string[] = [];
  for (const path of tracked()) {
    if (isDoc(path)) continue;
    const allowed = ALLOWED.filter((a) => a.paths.includes(path));
    const lines = readFileSync(path, "latin1").split("\n");
    lines.forEach((line, i) => {
      let rest = line;
      for (const a of allowed) rest = rest.replace(a.pattern, "");
      if (NAMES.test(rest))
        found.push(`${path}:${i + 1}: ${line.trim().slice(0, 160)}`);
    });
  }
  assert.deepEqual(found, [], "name outside docs and the allowlist");
});

test("every allowlist entry is still needed", () => {
  const files = new Set(tracked());
  const stale: string[] = [];
  for (const a of ALLOWED) {
    for (const path of a.paths) {
      const text = files.has(path) ? readFileSync(path, "latin1") : "";
      a.pattern.lastIndex = 0;
      if (!a.pattern.test(text)) stale.push(`${a.pattern.source} in ${path}`);
    }
  }
  assert.deepEqual(stale, []);
});
