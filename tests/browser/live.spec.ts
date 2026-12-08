import { test, expect, type Page } from "@playwright/test";
import { clickRuler, meterAudio, open, peak, seconds } from "./helpers.ts";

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
/**
 * Every token lit since the last call with `restart`, recorded by a MutationObserver in
 * the page.
 */
const litSeen = (page: Page, restart = false) =>
  page.evaluate((restart) => {
    const w = window as typeof window & { litSeen?: Set<string> };
    if (!w.litSeen) {
      w.litSeen = new Set();
      // A span caught while the editor redraws can be empty; it shows nothing.
      const record = () =>
        document
          .querySelectorAll(".cm-live-note")
          .forEach((el) => el.textContent && w.litSeen!.add(el.textContent));
      new MutationObserver(record).observe(document.querySelector("#editor")!, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    }
    if (restart) w.litSeen.clear();
    return [...w.litSeen].sort();
  }, restart);
/** The compile state and the lit tokens, read in the same moment. */
const stateAndLit = (page: Page) =>
  page.evaluate(() => ({
    state: document.querySelector("#compile-state")!.textContent!,
    lit: [...document.querySelectorAll(".cm-live-note")].map(
      (el) => el.textContent,
    ),
  }));
/** The loudest output over 0.6 s. */
async function level(page: Page) {
  let max = 0;
  for (let i = 0; i < 10; i++) {
    max = Math.max(max, await peak(page));
    await page.waitForTimeout(60);
  }
  return max;
}

// One bar per second, so hand-overs happen quickly; a 40-bar loop.
const base = (lead: string, options = "bpm: 240, bars: 40") =>
  `const bass = note("c2 g1").sound("bass");
const lead = note("${lead}").sound("sine").sustain(0.7).gate(0.9).gain(0.5);
export default song({ ${options} }, { lead, 0.9: { bass } });`;

test("live edits hand over at the next bar without restarting", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  const state = page.locator("#compile-state");
  await page.locator("#intensity").fill("0");
  await setCode(page, base("c4 e4 g4 b4"));
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);

  await test.step("the code lights the notes that sound, not a layer the intensity mutes", async () => {
    // A bar of the lead passes without the bass, which plays under each of its notes.
    await litSeen(page, true);
    await expect.poll(() => litSeen(page)).toEqual(["b4", "c4", "e4", "g4"]);
    await page.locator("#intensity").fill("100");
    await expect
      .poll(() => litSeen(page))
      .toEqual(["b4", "c2", "c4", "e4", "g1", "g4"]);
    await page.locator("#intensity").fill("0");
  });

  await test.step("a valid edit takes over at the next bar line", async () => {
    await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(2);
    const before = await seconds(page);
    await setCode(page, base("a5 a5 a5 a5"));
    await expect(state).toHaveText(/(next: bar|live from bar) \d+/);
    const seen = await stateAndLit(page);
    const bar = Number(seen.state.match(/\d+/)![0]);
    // While the edit is queued, its text is never lit from the old score's spans.
    if (seen.state.startsWith("next")) expect(seen.lit).not.toContain("a5");
    await expect(state).toHaveText(`live from bar ${bar}`);
    // Bar N starts at N − 1 seconds: the hand-over happened on that boundary, not before,
    // and playback did not start over.
    expect(await seconds(page)).toBeGreaterThanOrEqual(bar - 1);
    expect(await seconds(page)).toBeGreaterThanOrEqual(before);
    await expect.poll(() => lit(page)).toEqual(["a5"]);
    await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  });
  const steady = await level(page);

  await test.step("broken code keeps the last working version playing", async () => {
    await setCode(page, base("a5 [a5"));
    await expect(state).toHaveText("error · still playing last");
    await expect(page.locator("#editor-error")).toContainText("Line 2");
    const during = await seconds(page);
    await expect.poll(() => seconds(page)).toBeGreaterThan(during);
    await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  });

  await test.step("of rapid drafts only the latest is applied, and one voice sounds", async () => {
    for (const lead of ["d4 d4 d4 d4", "f4 f4 f4 f4", "e5 e5 e5 e5"])
      await setCode(page, base(lead));
    await expect(state).toHaveText(/live from bar/);
    await expect.poll(() => lit(page)).toEqual(["e5"]);
    // The versions handed over from have stopped: two of them at once would be twice
    // as loud.
    await expect.poll(() => level(page)).toBeLessThan(steady * 1.6 + 0.01);
  });

  await page.locator("#stop").click();
  await expect(page.locator(".cm-live-note")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a shorter loop and a new tempo take over in place; Stop cancels a queued change", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  const state = page.locator("#compile-state");
  const bar = async () =>
    Number((await page.locator("#bar-beat").textContent())!.split(".")[0]);
  await setCode(page, base("c4 e4 g4 b4"));
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");

  await test.step("a loop shortened while playing wraps into the new length", async () => {
    // From the middle of the 40 bars, far past the four the loop is cut to.
    await clickRuler(page, 0.5);
    await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(20);
    await setCode(page, base("c4 e4 g4 b4", "bpm: 240, bars: 4"));
    await expect(state).toHaveText(/live from bar/);
    await expect(page.locator("#bars")).toHaveText("4");
    await expect.poll(() => seconds(page)).toBeLessThan(4);
    await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  });

  await test.step("a tempo edit keeps the bar position", async () => {
    await setCode(page, base("c4 e4 g4 b4", "bpm: 60, bars: 4"));
    await expect(state).toHaveText(/(next: bar|live from bar) \d+/);
    const next = Number((await state.textContent())!.match(/\d+/)![0]);
    await expect(state).toHaveText(/live from bar/);
    await expect(page.locator("#tempo")).toHaveText("60");
    // Seconds jump to the slower timeline; the bar count carries on from the boundary.
    expect(await bar()).toBeGreaterThanOrEqual(next);
    expect(await bar()).toBeLessThanOrEqual(next + 1);
    await expect.poll(() => lit(page)).not.toEqual([]);
  });

  await test.step("Stop cancels a queued change", async () => {
    // Bars last four seconds now, so the change stays queued long enough to stop it.
    await setCode(page, base("g5 g5 g5 g5", "bpm: 60, bars: 4"));
    await expect(state).toHaveText(/next: bar/);
    await page.locator("#stop").click();
    await expect(page.locator("#position")).toHaveText("0:00");
    await expect.poll(() => peak(page)).toBeLessThan(0.0001);
    // Nothing keeps sounding or applies later.
    await page.waitForTimeout(1500);
    await expect(page.locator(".cm-live-note")).toHaveCount(0);
    await expect(state).not.toHaveText(/next|live/);
  });
  expect(errors).toEqual([]);
});
