import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { meterAudio, open, peak, playing, songOf, write } from "./helpers.ts";

test.beforeEach(({ page }) => meterAudio(page));

test("plays, stops and exports one loop plus its tail as WAV, and the score as JSON", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  // One bar per second: a 1 s loop of four notes with a long release.
  await write(
    page,
    songOf(`keys: note("c4 e4 g4 c5").sound("triangle").release(0.5)`),
  );
  await expect(page.locator("#duration")).toHaveText("0:01");
  await playing(page);
  await expect(page.locator("#status")).toHaveText(/^Playing\./);
  await expect(page.locator("#loop-count")).not.toHaveText("1", {
    timeout: 10000,
  });
  await page.locator("#stop").click();
  await expect(page.locator("#position")).toHaveText("0:00");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);

  const downloaded = page.waitForEvent("download");
  await page.locator("#export-wav").click();
  const download = await downloaded;
  const path = "artifacts/browser/export.wav";
  await download.saveAs(path);
  const data = await readFile(path);
  expect(data.toString("ascii", 0, 4)).toBe("RIFF");
  expect(data.readUInt16LE(22)).toBe(2);
  expect(data.readUInt32LE(24)).toBe(48000);
  const frames = (data.length - 44) / 4;
  // One loop plus the last note's release ringing out.
  expect(frames).toBeGreaterThan(1.4 * 48000);
  expect(frames).toBeLessThan(3 * 48000);
  let loud = 0,
    tail = 0;
  for (let i = 0; i < frames; i++) {
    const v = Math.abs(data.readInt16LE(44 + i * 4));
    if (i < 48000) loud = Math.max(loud, v);
    else if (i < 48000 + 4800) tail = Math.max(tail, v);
  }
  expect(loud).toBeGreaterThan(1000);
  expect(tail).toBeGreaterThan(50);
  await expect(page.locator("#status")).toContainText("WAV ready");

  const json = page.waitForEvent("download");
  await page.locator("#export-score").click();
  const file = await json;
  await file.saveAs("artifacts/browser/score.json");
  const score = JSON.parse(
    await readFile("artifacts/browser/score.json", "utf8"),
  );
  expect(score.version).toBe(2);
  expect(score.events).toHaveLength(4);
  expect(errors).toEqual([]);
});

test("intensity changes the actual audio amplitude", async ({ page }) => {
  await open(page);
  await write(
    page,
    songOf(
      `0.5: { lead: note("c4").slow(4).sound("sine").sustain(0.7) }`,
      "bpm: 120, bars: 4",
    ),
  );
  // The slider marks where the layer comes in.
  await expect(page.locator("#intensity-marks > *")).toHaveCount(1);
  await page.locator("#intensity").fill("0");
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await page.locator("#intensity").fill("100");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);
  await page.locator("#intensity").fill("0");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await page.locator("#stop").click();
});

test("errors name their line; warnings show in the status line", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  const broken = (part: string) =>
    `// A song.\nconst lead = ${part};\nexport default song({ bars: 1 }, { lead });`;
  await page.locator("#editor").fill(broken(`note("[c4 e4")`));
  await expect(page.locator("#editor-error")).toContainText("Line 2");
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Line 2");
  await expect(page.locator("#play")).toHaveAttribute("data-state", "idle");
  await page.locator("#editor").fill(broken(`note("c4").foo(3)`));
  await expect(page.locator("#editor-error")).toContainText("Line 2");
  // Unknown sounds compile with a warning and play as a sine.
  await write(page, songOf(`lead: sound("nosuchsound*2")`));
  await expect(page.locator("#status")).toContainText(
    'Unknown sound "nosuchsound"',
  );
  await playing(page);
  await expect(page.locator("#status")).toContainText(
    'Playing. ⚠ Unknown sound "nosuchsound"',
  );
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("playback lights the notation that sounds", async ({ page }) => {
  await open(page);
  await write(page, songOf(`drums: sound("bd hh sd hh")`, "bpm: 120, bars: 1"));
  await playing(page);
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    // A span caught while the editor redraws can be empty; it shows nothing.
    for (const text of await page.locator(".cm-live-note").allTextContents())
      if (text) seen.add(text);
    await page.waitForTimeout(80);
  }
  expect([...seen].sort()).toEqual(["bd", "hh", "sd"]);
  await page.locator("#stop").click();
  await expect(page.locator(".cm-live-note")).toHaveCount(0);
});

test("mobile layout has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await write(page, songOf(`drums: sound("bd sd")`));
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/browser/mobile.png",
    fullPage: true,
  });
});
