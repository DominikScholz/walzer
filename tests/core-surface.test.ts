// Walzer's own material stays inside the core of the language (src/ui/help/core.ts): the
// example songs, the embed page's song, the snippets of the editor's help and the js code
// blocks of README.md and docs/API.md call no function or control outside CORE. Names
// outside it are experimental, so shipped material must not depend on them.

import { parser } from "@lezer/javascript";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { controlNames } from "../src/pattern/controls.ts";
import { toModule } from "../src/pattern/convert.ts";
import { CONTROL_HELP } from "../src/ui/help/controls.ts";
import { CORE } from "../src/ui/help/core.ts";
import { FUNCTIONS } from "../src/ui/help/functions.ts";
import { completions, isExperimental, nameHelp } from "../src/ui/help/index.ts";

/** Every function, alias and control name the language accepts. */
const PUBLIC = new Set<string>([
  ...FUNCTIONS.flatMap((f) => [f.name, ...f.aliases]),
  ...CONTROL_HELP.map((c) => c.name),
  ...controlNames,
]);

/** Identifiers outside comments and string literals. */
function identifiers(code: string): string[] {
  const plain = code
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(
      /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g,
      '""',
    );
  return [...plain.matchAll(/[A-Za-z_$][\w$]*/g)].map((m) => m[0]);
}

/** The names a piece of code declares itself (`const ch = …`, parameters, functions). */
function declared(code: string): Set<string> {
  const names = new Set<string>();
  parser.parse(code).iterate({
    enter(node) {
      if (node.name === "VariableDefinition")
        names.add(code.slice(node.from, node.to));
    },
  });
  return names;
}

/** Names of the language a piece of code uses that are outside CORE. */
function outside(code: string): string[] {
  const own = declared(code);
  return [
    ...new Set(
      identifiers(code).filter(
        (n) => PUBLIC.has(n) && !CORE.has(n) && !own.has(n),
      ),
    ),
  ];
}

/** Names of the language a piece of code uses, its own variables left out. */
function used(code: string): Set<string> {
  const own = declared(code);
  return new Set(identifiers(code).filter((n) => PUBLIC.has(n) && !own.has(n)));
}

const entities: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
  "&quot;": '"',
};

const SHIPPED: { name: string; code: string }[] = [
  ...readdirSync("examples")
    .filter((f) => f.endsWith(".music.js"))
    .sort()
    .map((f) => ({
      name: `examples/${f}`,
      code: readFileSync(`examples/${f}`, "utf8"),
    })),
  {
    name: "web/embed.ts",
    code: readFileSync("web/embed.ts", "utf8").split("const $ =")[0]!,
  },
  ...[
    ...readFileSync("web/main.ts", "utf8").matchAll(
      /<pre><code>([\s\S]*?)<\/code><\/pre>/g,
    ),
  ].map((m, i) => ({
    name: `help snippet ${i + 1}`,
    code: m[1]!
      .replace(/<[^>]+>/g, "")
      .replace(/&\w+;/g, (e) => entities[e] ?? e),
  })),
  ...["README.md", "docs/API.md"].flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => ({
      name: `${file}:${text.slice(0, m.index).split("\n").length}`,
      code: m[1]!,
    }));
  }),
];

test("the shipped material is found", () => {
  const names = SHIPPED.map((s) => s.name);
  assert.equal(names.filter((n) => n.startsWith("examples/")).length, 18);
  assert.ok(names.includes("web/embed.ts"));
  assert.ok(names.filter((n) => n.startsWith("help snippet")).length >= 5);
  assert.ok(names.filter((n) => n.startsWith("docs/API.md")).length >= 4);
});

test("the helper the Labels to Module conversion writes is core", () => {
  const module = toModule('bass: note("0 7".add("<c2 g1>"))');
  assert.match(module, /\bm\("0 7"\)/);
  assert.deepEqual(outside(module), []);
});

test("after a dot, an alias that is also a control is described as the control", () => {
  // `.density(0.2)` sets the crackle rate; `density(2, pattern)` is `fast`.
  const member = nameHelp("density", { member: true })!;
  assert.match(member[0]!, /^\.density\(/);
  assert.match(member.join("\n"), /crackle/);
  assert.match(nameHelp("density")![0]!, /Plays faster/);
  const { methods } = completions();
  assert.deepEqual(
    methods
      .filter((c) => c.label === "density")
      .map((c) => /crackle/.test(String(c.info))),
    [true],
  );
});

test("every CORE name is used by shipped material or named in the language reference", () => {
  const shipped = new Set(SHIPPED.flatMap(({ code }) => [...used(code)]));
  const reference = readFileSync("docs/API.md", "utf8");
  // In the reference a name counts when it stands in code: `name`, `.name(`, `name(`.
  const named = (name: string) =>
    new RegExp("`[^`\\n]*(?<![\\w$])" + name + "(?![\\w$])[^`\\n]*`").test(
      reference,
    );
  // Written by the editor itself, not by the material (Labels to Module).
  const written = new Set(["m", "mini"]);
  assert.deepEqual(
    [...CORE].filter((n) => !shipped.has(n) && !named(n) && !written.has(n)),
    [],
  );
});

test("CORE lists only names the language accepts", () => {
  assert.deepEqual(
    [...CORE].filter((n) => !PUBLIC.has(n)),
    [],
  );
  assert.ok(CORE.size >= 200, "the core is found");
});

test("the check catches a name outside CORE and ignores strings and comments", () => {
  const name = [...PUBLIC].find((n) => !CORE.has(n))!;
  assert.deepEqual(outside(`$: s("bd").${name}(2)`), [name]);
  assert.deepEqual(outside(`$: s("${name}") // ${name}`), []);
});

for (const { name, code } of SHIPPED)
  test(`${name} uses only core names`, () => {
    assert.deepEqual(outside(code), []);
  });

test("hover help and completions tag the names outside CORE", () => {
  const tag = "Experimental: kept for pasted code, no guarantee.";
  const extra = FUNCTIONS.find((f) => isExperimental(f.name))!;
  assert.ok(extra, "some function is experimental");
  assert.ok(nameHelp(extra.name)!.includes(tag), extra.name);
  for (const name of ["fast", "s", "lpf", "note", "every"]) {
    assert.equal(isExperimental(name), false, name);
    assert.ok(!nameHelp(name)!.includes(tag), name);
  }
  const { globals, methods } = completions();
  const functions = new Set(FUNCTIONS.flatMap((f) => [f.name, ...f.aliases]));
  const ambiguous = new Set(
    [...controlNames, ...CONTROL_HELP.map((c) => c.name)].filter((n) =>
      functions.has(n),
    ),
  );
  for (const c of [...globals, ...methods]) {
    // A few names are both a function and a control (density); each entry is tagged
    // on its own, so only names with one meaning are compared.
    if (!PUBLIC.has(c.label) || ambiguous.has(c.label)) continue;
    assert.equal(
      String(c.info ?? "").endsWith(tag),
      isExperimental(c.label),
      c.label,
    );
  }
});
