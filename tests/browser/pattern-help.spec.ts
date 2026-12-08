// Hover help and completions in the editor.
import { test, expect } from "@playwright/test";
import { hover, open, playing, meterAudio, toneWav, write } from "./helpers.ts";

// No real network: samples fetched from other hosts (the drum machines) get a tone.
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

const CODE = `samples('github:geikha/tidal-drum-machines');
const changes = "<Am7 Dm7>";
const drums = sound("bd [hh hh] sd <hh*2 hh*4>").bank("RolandTR909");
const pad = chord(changes).voicing().sound("supersaw").lpf(300, 10);
const lead = note("c4 e4 g4").sound("sine");
export default song({ bpm: 120, bars: 2 }, { drums, pad, lead });`;

test("hover help explains names and notation by where a string is used", async ({
  page,
}) => {
  const errors: string[] = [];
  await meterAudio(page);
  await open(page, errors);
  await write(page, CODE);

  // A sound in a bank the document loads: the drum machine's sample, fetched at runtime
  // without a license.
  let help = await hover(page, '"bd', 0, 1);
  await expect(help).toContainText('Sound "bd"');
  await expect(help).toContainText("RolandTR909_bd");
  await expect(help).toContainText("no verified license");
  // The step grid shows what each bar plays: <hh*2 hh*4> takes turns by bar.
  await expect(help.locator(".ph-bar")).toHaveCount(2);
  await expect(help.locator(".ph-step").first()).toHaveText("bd");
  await expect(help.locator(".ph-foot")).toContainText(
    "Repeats every 2 rounds",
  );
  // A constant takes its kind from its use: chord symbols with their voicing.
  help = await hover(page, "<Am7", 0, 2);
  await expect(help).toContainText("Chord Am7: minor seventh");
  await expect(help).toContainText("Voiced full below c5");
  // A later argument of a method is explained by the parameter it sets.
  help = await hover(page, "300, 10", 0, 6);
  await expect(help).toContainText("10: sets resonance");
  // A name: its signature on a line of its own.
  help = await hover(page, "voicing", 0, 2);
  await expect(help.locator("code").first()).toHaveText(".voicing()");
  await expect(help).toHaveClass(/ph-signature/);

  // While the song plays, the grid shows where playback is.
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
