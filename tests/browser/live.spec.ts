import { test, expect, type Page } from "@playwright/test";
import { code, meterAudio, open, peak, seconds } from "./helpers.ts";

test.beforeEach(({ page }) => meterAudio(page));

/**
 * Replaces the editor text. Playwright's fill() can race CodeMirror's playback
 * highlighting and leave the old and new code together, so check and retry.
 */
async function setCode(page: Page, code: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.locator("#editor").fill(code);
    const text = await page
      .locator("#editor")
      .evaluate((el) =>
        [...el.querySelectorAll(".cm-line")]
          .map((line) => line.textContent)
          .join("\n"),
      );
    if (text === code) return;
  }
  throw new Error("The editor did not take the new code");
}
const lit = (page: Page) => page.locator(".cm-live-note").allTextContents();
/** Every token lit since the last call, recorded by a MutationObserver in the page. */
const litSince = (page: Page) =>
  page.evaluate(() => {
    const w = window as typeof window & { litSeen?: Set<string> };
    if (!w.litSeen) {
      w.litSeen = new Set();
      const record = () =>
        document
          .querySelectorAll(".cm-live-note")
          .forEach((el) => w.litSeen!.add(el.textContent!));
      new MutationObserver(record).observe(document.querySelector("#editor")!, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    }
    const seen = [...w.litSeen].sort();
    w.litSeen.clear();
    return seen;
  });
const stateNumber = async (page: Page) =>
  Number(
    (await page.locator("#compile-state").textContent())!.match(/\d+/)![0],
  );

// One cycle (bar) per second, so hand-overs happen quickly; a 40-bar loop.
const base = (lead: string, bpm = 240) =>
  `song({ bpm: ${bpm}, bars: 40 })
lead: note("${lead}").s("sine").sustain(0.7).clip(0.9).gain(0.5)
bass: note("c2 g1").s("bass").intensity(0.9)`;

test("live edits hand over at the next cycle and highlight what sounds", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await page.locator("#intensity").fill("0");
  await setCode(page, base("c4 e4 g4 b4"));
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);

  // Highlighting follows the lead's tokens (its sound name is mini-notation too); the
  // bass layer is muted by intensity.
  await litSince(page);
  await page.waitForTimeout(1500);
  expect(await litSince(page)).toEqual(["b4", "c4", "e4", "g4", "sine"]);
  await page.locator("#intensity").fill("100");
  await page.waitForTimeout(1500);
  expect(await litSince(page)).toEqual([
    "b4",
    "bass",
    "c2",
    "c4",
    "e4",
    "g1",
    "g4",
    "sine",
  ]);
  await page.locator("#intensity").fill("0");

  // A valid edit applies at the next cycle boundary without restarting.
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(2);
  const before = await seconds(page);
  await setCode(page, base("a5 a5 a5 a5"));
  await expect(page.locator("#compile-state")).toHaveText(
    /(next: bar|live from bar) \d+/,
  );
  const bar = await stateNumber(page);
  // Edited text is never lit from the old score's spans.
  expect(await lit(page)).not.toContain("a5");
  await expect(page.locator("#compile-state")).toHaveText(
    `live from bar ${bar}`,
  );
  // Bar N starts at N − 1 seconds: the hand-over happened on that boundary, not before.
  expect(await seconds(page)).toBeGreaterThanOrEqual(bar - 1);
  expect(await seconds(page)).toBeGreaterThanOrEqual(before);
  await expect.poll(() => lit(page)).toEqual(["a5", "sine"]);
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);

  // Broken text keeps the last working version playing and highlighted.
  await setCode(page, base("a5 [a5"));
  await expect(page.locator("#compile-state")).toHaveText(
    "error · still playing last",
  );
  await expect(page.locator("#editor-error")).toContainText("Line 2");
  const during = await seconds(page);
  await page.waitForTimeout(1200);
  expect(await seconds(page)).toBeGreaterThan(during);
  expect(await peak(page)).toBeGreaterThan(0.001);

  // Rapid drafts: only the latest one is applied.
  for (const lead of ["d4 d4 d4 d4", "f4 f4 f4 f4", "e5 e5 e5 e5"])
    await setCode(page, base(lead));
  await expect(page.locator("#compile-state")).toHaveText(/live from bar/);
  await expect.poll(() => lit(page)).toEqual(["e5", "sine"]);

  // Repeated hand-overs leave no doubled voices or graphs behind.
  const level = async () => {
    let max = 0;
    for (let i = 0; i < 10; i++) {
      max = Math.max(max, await peak(page));
      await page.waitForTimeout(60);
    }
    return max;
  };
  const steady = await level();
  for (const lead of ["e5 e5 e5 e5", "e5 e5 e5 e5 ", " e5 e5 e5 e5"]) {
    await setCode(page, base(lead));
    await expect(page.locator("#compile-state")).toHaveText(/live from bar/);
  }
  await page.waitForTimeout(1500);
  expect(await level()).toBeLessThan(steady * 1.6 + 0.01);

  // Stop cancels a queued change; nothing keeps sounding or applies later.
  // Slow the bar first so the queued state lasts long enough to observe and stop it.
  await setCode(page, base("e5 e5 e5 e5", 60));
  await expect(page.locator("#compile-state")).toHaveText(/live from bar/);
  await setCode(page, base("g5 g5 g5 g5", 60));
  await expect(page.locator("#compile-state")).toHaveText(/next: bar/);
  await page.locator("#stop").click();
  await expect(page.locator("#position")).toHaveText("0:00");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await page.waitForTimeout(1500);
  await expect(page.locator(".cm-live-note")).toHaveCount(0);
  await expect(page.locator("#compile-state")).not.toHaveText(/next|live/);
  expect(errors).toEqual([]);
});

test("a tempo edit keeps the cycle position", async ({ page }) => {
  await open(page);
  const bar = async () =>
    Number((await page.locator("#bar-beat").textContent())!.split(".")[0]);
  await setCode(page, base("c4 e4 g4 b4"));
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await expect.poll(bar).toBeGreaterThanOrEqual(3);
  await setCode(page, base("c4 e4 g4 b4", 120));
  await expect(page.locator("#compile-state")).toHaveText(
    /(next: bar|live from bar) \d+/,
  );
  const next = await stateNumber(page);
  await expect(page.locator("#compile-state")).toHaveText(/live from bar/);
  await expect(page.locator("#tempo")).toHaveText("120");
  // Seconds jump to the slower timeline; the bar count carries on from the boundary.
  expect(await bar()).toBeGreaterThanOrEqual(next);
  expect(await bar()).toBeLessThanOrEqual(next + 1);
  await expect.poll(() => lit(page)).not.toEqual([]);
  await page.locator("#stop").click();
});

test("a live edit that shortens the loop wraps into the new length", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await setCode(page, base("c4 e4 g4 b4"));
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await expect
    .poll(() => seconds(page), { timeout: 10000 })
    .toBeGreaterThanOrEqual(5);
  // Four bars: the hand-over lands on the same cycle modulo the new length.
  await setCode(page, base("c4 e4 g4 b4").replace("bars: 40", "bars: 4"));
  await expect(page.locator("#compile-state")).toHaveText(/live from bar/, {
    timeout: 5000,
  });
  await expect(page.locator("#bars")).toHaveText("4");
  await expect.poll(() => seconds(page)).toBeLessThan(4);
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("a lane's gain slider is heard at once, not at the next cycle", async ({
  page,
}) => {
  await open(page);
  // One 12-second bar: the code the slider writes would take over only after it.
  await setCode(
    page,
    `song({ bpm: 20, bars: 1 })
pad: note("a4").s("sine").sustain(1).gain(0.8)`,
  );
  await expect(page.locator("#compile-state")).toHaveText(/compiles/);
  await page.locator("#play").click();
  await expect.poll(() => peak(page), { timeout: 10000 }).toBeGreaterThan(0.1);
  const before = await peak(page);
  const gain = page.locator(".lane-gain").first();
  // Half travel is gain 0.5; moving it writes .gain(0.5), which waits for the next bar.
  await gain.fill("50");
  await expect.poll(() => code(page)).toContain(".gain(0.5)");
  const started = Date.now();
  await expect
    .poll(() => peak(page), { timeout: 2000 })
    .toBeLessThan(before * 0.75);
  expect(Date.now() - started).toBeLessThan(2000);
  // Back up again, still within the same bar.
  await gain.fill("100");
  await expect
    .poll(() => peak(page), { timeout: 2000 })
    .toBeGreaterThan(before);
  expect(await seconds(page)).toBeLessThan(10);
});
