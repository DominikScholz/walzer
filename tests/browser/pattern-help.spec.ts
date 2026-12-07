// Hover help and completions in the editor.
import { test, expect } from "@playwright/test";
import { hover, open, playing, meterAudio, toneWav, write } from "./helpers.ts";

// No real network: samples fetched from other hosts (drum machines, Dirt-Samples) get a tone.
test.beforeEach(async ({ page, baseURL }) => {
  await page.route(
    (url) => url.origin !== new URL(baseURL!).origin,
    (route) =>
      route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*" },
        body: toneWav(),
      }),
  );
});

const OPT_IN = `samples('github:geikha/tidal-drum-machines')
samples('github:tidalcycles/dirt-samples')
`;

const CODE = `${OPT_IN}setcps(0.5)
const changes = "<Am7 Dm7>"
drums: s("bd [hh hh] sd hh*<2 4>").bank("RolandTR909")
keys: n("0 2 4 <7 9>").scale("C:minor").s("gm_piano").room(0.3)
pad: chord(changes).voicing().s("supersaw").lpf("300:10")
hats: s("hh(3,8,2) jvbass?").mask("1 0 1 1")
$: note("c4 e4 g4").s("sine")`;

test("hover help explains names and mini-notation by where a string is used", async ({
  page,
}) => {
  const errors: string[] = [];
  await meterAudio(page);
  await open(page, errors);
  // Without the opt-in, a drum machine's bank explains the line that loads it.
  await write(page, CODE.slice(OPT_IN.length));
  let help = await hover(page, '"bd', 0, 1);
  await expect(help).toContainText(
    "is a bank of the drum machines pack. Add samples('github:geikha/tidal-drum-machines')",
  );
  await write(page, CODE);

  // A sound in a bank: the drum machine's sample, fetched at runtime without a license.
  help = await hover(page, '"bd', 0, 1);
  await expect(help).toContainText('Sound "bd"');
  await expect(help).toContainText("RolandTR909_bd");
  await expect(help).toContainText("no verified license");
  // The step grid comes from the pattern engine: hh*<2 4> alternates per cycle.
  await expect(help.locator(".ph-bar")).toHaveCount(2);
  await expect(help.locator(".ph-foot")).toContainText(
    "Repeats every 2 cycles",
  );
  // A patterned factor.
  help = await hover(page, "*<2 4>");
  await expect(help).toContainText("Faster by a pattern");
  // Degrees with a scale on the chain are notes; the grid shows them as notes.
  help = await hover(page, '"0 2 4', 0, 3);
  await expect(help).toContainText("Scale degree 2 of C:minor: Eb3");
  await expect(help.locator(".ph-step").first()).toHaveText("C3");
  // A bundled soundfont.
  help = await hover(page, "gm_piano", 0, 2);
  await expect(help).toContainText("Bundled with Walzer");
  // A constant takes its kind from its use: chord symbols with their voicing.
  help = await hover(page, "<Am7", 0, 2);
  await expect(help).toContainText("Chord Am7: A minor seventh");
  await expect(help).toContainText("With .voicing()");
  // Control composites, euclid, random removal, masks.
  help = await hover(page, "300:10", 0, 1);
  await expect(help).toContainText("cutoff 300, resonance 10");
  help = await hover(page, "(3,8,2)");
  await expect(help).toContainText(
    "3 hits spread as evenly as possible over 8 steps, rotated by 2",
  );
  help = await hover(page, "jvbass?", 0, 6);
  await expect(help).toContainText("Leaves the event out at random");
  help = await hover(page, '"1 0 1 1', 0, 3);
  await expect(help).toContainText("silent in this step");
  await expect(help.locator(".ph-off").first()).toBeVisible();
  // Notes: MIDI and frequency.
  help = await hover(page, "e4 g4");
  await expect(help).toContainText("Note e4: MIDI 64, 329.63 Hz");
  // Names: functions, methods and controls with aliases.
  help = await hover(page, "voicing", 0, 2);
  await expect(help).toContainText(".voicing()");
  await expect(help.locator("code").first()).toHaveText(".voicing()");
  help = await hover(page, "lpf", 0, 1);
  await expect(help).toContainText("Low-pass filter");
  await expect(help).toContainText("Same as cutoff");
  help = await hover(page, "setcps", 0, 2);
  await expect(help).toContainText("cycles (bars) per second");

  // Hovers follow playback without errors.
  await playing(page);
  help = await hover(page, '"bd', 0, 1);
  await expect(help.locator(".ph-clock")).toContainText("Now: bar");
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("completions offer methods, controls, sounds with their source and harmony", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  const list = page.locator(".cm-tooltip-autocomplete");
  const complete = async (text: string) => {
    await page.locator("#editor").fill(text);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Control+Space");
    await expect(list).toBeVisible();
    return list;
  };
  await expect(
    (await complete('$: s("bd").lp')).locator("li", { hasText: "lpf" }).first(),
  ).toContainText("= cutoff");
  await expect(
    (await complete('$: s("gm_fl')).locator("li", { hasText: "gm_flute" }),
  ).toContainText("on demand");
  // Drum machines are offered only once the document loads their pack: without it, no
  // bank completes.
  await page.locator("#editor").fill('$: s("bd").bank("Roland');
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Control+Space");
  await page.waitForTimeout(500);
  await expect(list.locator("li", { hasText: "RolandTR909" })).toHaveCount(0);
  await expect(
    (
      await complete(
        `samples('github:geikha/tidal-drum-machines')\n$: s("bd").bank("Roland`,
      )
    )
      .locator("li", {
        hasText: "RolandTR909",
      })
      .first(),
  ).toContainText("no license");
  await expect(await complete('$: chord("Cm')).toContainText("m7");
  await expect(await complete('$: chord("C").voicing().dict("')).toContainText(
    "lefthand",
  );
  await expect(await complete('$: n("0 2").scale("C:dor')).toContainText(
    "dorian",
  );
  await expect(await complete('$: s("bd")\nsetc')).toContainText("setcpm");
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
