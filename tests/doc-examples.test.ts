// Every song in the user documentation compiles: the ```js blocks of README.md and
// docs/API.md must evaluate and compile
// into a valid Score v2 without warnings.
//
// Shipped material selects only sounds with a verified licence: the example songs, the
// embed page's song (web/embed.ts), the snippets of the editor's help (web/main.ts) and the
// documentation's songs resolve no sound from Dirt-Samples, the drum machines pack or a
// source without a known licence, and no sound is unknown or missing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { evaluate } from "../src/core/run.ts";
import { CHORDS } from "../src/core/theory.ts";
import { compileProgram, validateScore } from "../src/score/index.ts";
import { isUnverifiedSource } from "../src/score/opt-in.ts";
import { describeSound, findBank } from "../src/score/samples.ts";

const DOCS = ["README.md", "docs/API.md"];

function blocks(file: string): { lang: string; code: string; line: number }[] {
  const text = readFileSync(file, "utf8");
  const found: { lang: string; code: string; line: number }[] = [];
  const fence = /^([ \t]*)```(\w+)\n([\s\S]*?)^\1```$/gm;
  for (const m of text.matchAll(fence)) {
    const indent = m[1]!.length;
    const code = m[3]!
      .split("\n")
      .map((l) => l.slice(Math.min(indent, l.search(/\S|$/))))
      .join("\n");
    found.push({
      lang: m[2]!,
      code,
      line: text.slice(0, m.index).split("\n").length,
    });
  }
  return found;
}

test("every song in the documentation compiles", () => {
  for (const file of DOCS) {
    const songs = blocks(file).filter((b) => b.lang === "js");
    assert.ok(songs.length > 0, `${file} has song examples`);
    for (const { code, line } of songs) {
      const at = `${file}:${line}`;
      const program = evaluate(code);
      const { score, warnings } = compileProgram(program);
      assert.deepEqual(program.warnings, [], `${at}: runs without warnings`);
      assert.deepEqual(warnings, [], `${at}: compiles without warnings`);
      assert.deepEqual(validateScore(score), [], `${at}: valid score`);
      assert.ok(score.events.length > 0, `${at}: plays something`);
    }
  }
});

test("every chord symbol is voiced, with a slash bass or an octave too", () => {
  const symbols = [
    ...Object.keys(CHORDS).map((quality) => `C${quality}`),
    "D/F#",
    "Bbm7/Eb",
    "C3:m7",
    "F#2:maj7",
  ];
  assert.ok(symbols.length > 30);
  for (const symbol of symbols) {
    const program = evaluate(
      `export default song({ bars: 1 }, { a: chord("${symbol}").voicing() });`,
    );
    const { score, warnings } = compileProgram(program);
    assert.deepEqual(warnings, [], symbol);
    assert.ok(score.events.length >= 2, `${symbol} has notes`);
  }
});

// ---------------------------------------------------------------------------------------
// Shipped material plays only sounds with a verified licence

/**
 * The song of web/embed.ts as a module: its library imports and every statement between
 * them and the page code (`const $ = …`), so a samples() call anywhere in the song's
 * setup counts. Only the line that exposes the player to the console is left out.
 */
function embedSong(): string {
  const text = readFileSync("web/embed.ts", "utf8");
  const imported = /import \{([^}]*)\} from "\.\.\/src\/index\.ts";\n/.exec(
    text,
  )!;
  const start = imported.index + imported[0].length;
  const end = text.indexOf("const $ =");
  assert.ok(end > start, "web/embed.ts has its song before the page code");
  const body = text
    .slice(start, end)
    .replace(/^Object\.assign\(window,[^\n]*\n/m, "");
  assert.doesNotMatch(body, /\bwindow\b|document\./, "only the song");
  const song = /const (\w+) = song\(/.exec(body)?.[1];
  assert.ok(song, "web/embed.ts names its song");
  const names = imported[1]!
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && !["Player", "play"].includes(name));
  return `import { ${names.join(", ")} } from "walzerjs";\n${body}\nexport default ${song};\n`;
}

/** A name a help example uses, and where it is used. */
type HelpName = { use: "sound" | "bank"; name: string };

/**
 * The names in help text's examples, each in its own context: sound names of `sound(…)`,
 * banks of `bank(…)`, and the value column of the sound-method table
 * (`sound | "bd sd" | …`). Any quote counts, escaped or not.
 */
function helpExampleNames(text: string): HelpName[] {
  const found: HelpName[] = [];
  const add = (use: string, value: string) => {
    const kind = use === "bank" ? "bank" : "sound";
    // Whole notation atoms (`808bd:3*2` names `808bd`), digits included.
    for (const word of value.split(/[\s[\]<>{}(),|.~]+/)) {
      const atom = word.split(/[:*/!@?%^]/)[0]!;
      if (atom) found.push({ use: kind, name: atom });
    }
  };
  for (const m of text.matchAll(/\b(sound|bank)\s*\(\s*\\?["'`]([^"'`\\$]*)/g))
    add(m[1]!, m[2]!);
  for (const m of text.matchAll(/^(sound|bank) \| (.*?) \|/gm))
    for (const value of m[2]!.matchAll(/"([^"]*)"/g)) add(m[1]!, value[1]!);
  return found;
}

/** The names of help examples that only an opt-in pack supplies. */
function optInExampleNames(text: string): string[] {
  return helpExampleNames(text)
    .filter(({ use, name }) =>
      use === "bank"
        ? findBank(name) !== undefined
        : describeSound(name)?.optIn !== undefined,
    )
    .map(({ use, name }) => `${use} ${name}`);
}

/** The code snippets of the editor's help (the <pre><code> blocks of web/main.ts). */
function helpSnippets(): { name: string; code: string }[] {
  const text = readFileSync("web/main.ts", "utf8");
  const entities: Record<string, string> = {
    "&lt;": "<",
    "&gt;": ">",
    "&amp;": "&",
    "&quot;": '"',
  };
  return [...text.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map(
    (m, i) => {
      const plain = m[1]!
        .replace(/<[^>]+>/g, "")
        .replace(/&\w+;/g, (e) => entities[e] ?? e);
      // A chain of sound methods is shown without its part; one-line examples are a
      // track each.
      const lines = plain.split("\n").map((l) => l.replace(/\s*\/\/.*$/, ""));
      const tracks = plain.startsWith(".")
        ? `a: note("c3 e3")${lines.join("")}`
        : lines.map((l, n) => `t${n}: ${l}`).join(", ");
      const code = /\bsong\(/.test(plain)
        ? plain
        : `export default song({}, { ${tracks} });`;
      return { name: `help snippet ${i + 1}`, code };
    },
  );
}

const SHIPPED = [
  ...readdirSync("examples")
    .filter((f) => f.endsWith(".music.js"))
    .sort()
    .map((f) => ({
      name: `examples/${f}`,
      code: readFileSync(`examples/${f}`, "utf8"),
    })),
  { name: "web/embed.ts", code: embedSong() },
  ...helpSnippets(),
  ...DOCS.flatMap((file) =>
    blocks(file)
      .filter((b) => b.lang === "js")
      .map((b) => ({ name: `${file}:${b.line}`, code: b.code })),
  ),
];

test("the shipped material is found", () => {
  const names = SHIPPED.map((s) => s.name);
  assert.ok(names.filter((n) => n.startsWith("examples/")).length >= 18);
  assert.ok(names.includes("web/embed.ts"));
  assert.ok(names.filter((n) => n.startsWith("help snippet")).length >= 5);
  assert.ok(names.filter((n) => n.startsWith("docs/API.md")).length >= 4);
});

test("the help tables and the editor's quick reference name no sound or bank of an opt-in pack", () => {
  const names: HelpName[] = [];
  for (const file of readdirSync("src/ui/help")) {
    const text = readFileSync(`src/ui/help/${file}`, "utf8");
    names.push(...helpExampleNames(text));
    assert.deepEqual(optInExampleNames(text), [], file);
  }
  for (const use of ["sound", "bank"])
    assert.ok(
      names.some((n) => n.use === use),
      `the ${use} examples of the help tables are found`,
    );

  // The quick reference's inline examples too, not only the <pre><code> blocks that are
  // compiled below.
  const text = readFileSync("web/main.ts", "utf8");
  const spans = [...text.matchAll(/<code>([\s\S]*?)<\/code>/g)].map((m) =>
    m[1]!.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"'),
  );
  assert.ok(spans.length >= 12, "the inline examples are found");
  for (const span of spans)
    assert.deepEqual(optInExampleNames(span), [], `web/main.ts: ${span}`);
});

test("the help-example check catches each form of an opt-in name", () => {
  for (const [row, expected] of [
    [`  example: "sound('arpy')",`, "sound arpy"],
    [`  example: 'sound("bd").bank("tr909")',`, "bank tr909"],
    [`sound | "arpy" | The sound.`, "sound arpy"],
    [`  example: 'sound("808")',`, "sound 808"],
    [`  example: 'sound("<bd 808bd:3*2>")',`, "sound 808bd"],
  ] as const)
    assert.deepEqual(optInExampleNames(row), [expected], row);
});

test("the shipped material selects only sounds with a verified licence", () => {
  for (const { name, code } of SHIPPED) {
    const program = evaluate(code);
    assert.deepEqual(program.warnings, [], `${name}: runs without warnings`);
    const { score, warnings, sources, needsOptIn } = compileProgram(program);
    assert.ok(score.events.length > 0, `${name}: plays something`);
    assert.equal(needsOptIn, undefined, `${name}: needs no opt-in pack`);
    assert.deepEqual(
      warnings.filter((w) => /unknown|no sound|samples\(/i.test(w)),
      [],
      `${name}: no unknown or missing sound`,
    );
    for (const [id, source] of Object.entries(sources)) {
      assert.doesNotMatch(
        id,
        /^(dirt|tdm)\//,
        `${name}: ${id} comes from an opt-in pack`,
      );
      assert.ok(
        !isUnverifiedSource(source, id),
        `${name}: ${id} has a verified licence`,
      );
    }
  }
});
