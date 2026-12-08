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

const OPT_IN = `samples('github:geikha/tidal-drum-machines');
samples('github:tidalcycles/dirt-samples');
`;

const CODE = `${OPT_IN}const changes = "<Am7 Dm7>";
const drums = sound("bd [hh hh] sd <hh*2 hh*4>").bank("RolandTR909");
const keys = degree("0 2 4 <7 9>").scale("C4:minor").sound("gm_piano").room(0.3);
const pad = chord(changes).voicing().sound("supersaw").lpf(300, 10);
const hats = sound("hh(3,8,2) jvbass?").mask("1 0 1 1");
const lead = note("c4 e4 g4").sound("sine");
export default song({ bpm: 120, bars: 2 }, { drums, keys, pad, hats, lead });`;

test("hover help explains names and notation by where a string is used", async ({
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
  // The step grid shows what each bar plays: <hh*2 hh*4> takes turns by bar.
  await expect(help.locator(".ph-bar")).toHaveCount(2);
  await expect(help.locator(".ph-foot")).toContainText(
    "Repeats every 2 rounds",
  );
  // A factor.
  help = await hover(page, "*2");
  await expect(help).toContainText("Faster: plays 2 times within its step");
  // Degrees with a scale on the chain are notes; the grid shows them as notes.
  help = await hover(page, '"0 2 4', 0, 3);
  await expect(help).toContainText("Scale degree 2 of C4:minor: eb4");
  await expect(help.locator(".ph-step").first()).toHaveText("c4");
  // A bundled soundfont.
  help = await hover(page, "gm_piano", 0, 2);
  await expect(help).toContainText("Bundled with Walzer");
  // A constant takes its kind from its use: chord symbols with their voicing.
  help = await hover(page, "<Am7", 0, 2);
  await expect(help).toContainText("Chord Am7: minor seventh");
  await expect(help).toContainText("Voiced full below c5");
  // The arguments of a method, rhythms, random removal, masks.
  help = await hover(page, "300, 10", 0, 6);
  await expect(help).toContainText("10: sets resonance");
  help = await hover(page, "(3,8,2)");
  await expect(help).toContainText(
    "3 hits spread as evenly as possible over 8 steps, turned 2 steps later",
  );
  help = await hover(page, "jvbass?", 0, 6);
  await expect(help).toContainText("Leaves the step out at random");
  help = await hover(page, '"1 0 1 1', 0, 3);
  await expect(help).toContainText("left out");
  await expect(help.locator(".ph-off").first()).toBeVisible();
  // Notes: MIDI and frequency.
  help = await hover(page, "e4 g4");
  await expect(help).toContainText("Note e4: MIDI 64, 329.63 Hz");
  // Names: functions and methods with their arguments.
  help = await hover(page, "voicing", 0, 2);
  await expect(help).toContainText(".voicing()");
  await expect(help.locator("code").first()).toHaveText(".voicing()");
  help = await hover(page, "lpf", 0, 1);
  await expect(help).toContainText("Low-pass filter");
  await expect(help).toContainText(".lpf(hz, resonance, envelope)");
  help = await hover(page, "song(", 0, 2);
  await expect(help).toContainText("its parts by track name");

  // Hovers follow playback without errors.
  await playing(page);
  help = await hover(page, '"bd', 0, 1);
  await expect(help.locator(".ph-clock")).toContainText("Now: bar");
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("completions offer functions, methods, sounds with their source and harmony", async ({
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
    (await complete('const a = sound("bd").lp'))
      .locator("li", { hasText: "lpf" })
      .first(),
  ).toContainText("(hz, resonance, envelope)");
  await expect(
    (await complete('const a = sound("gm_fl')).locator("li", {
      hasText: "gm_flute",
    }),
  ).toContainText("on demand");
  // Drum machines are offered only once the document loads their pack: without it, no
  // bank completes.
  await page.locator("#editor").fill('const a = sound("bd").bank("Roland');
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Control+Space");
  await page.waitForTimeout(500);
  await expect(list.locator("li", { hasText: "RolandTR909" })).toHaveCount(0);
  await expect(
    (
      await complete(
        `samples('github:geikha/tidal-drum-machines')\nconst a = sound("bd").bank("Roland`,
      )
    )
      .locator("li", {
        hasText: "RolandTR909",
      })
      .first(),
  ).toContainText("no license");
  await expect(await complete('const a = chord("Cm')).toContainText("m7");
  await expect(
    await complete('const a = chord("C").voicing().mode("'),
  ).toContainText("below");
  await expect(await complete('const a = chord("C").voicing("')).toContainText(
    "rootless",
  );
  await expect(
    await complete('const a = degree("0 2").scale("C4:dor'),
  ).toContainText("dorian");
  await expect(
    await complete('const a = sound("bd");\nexport default so'),
  ).toContainText("song");
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
