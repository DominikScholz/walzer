import { test, expect, type Page } from "@playwright/test";
import {
  clickRuler,
  loop,
  meterAudio,
  open,
  peak,
  seconds,
  songOf,
  write,
} from "./helpers.ts";

test.beforeEach(({ page }) => meterAudio(page));

// An 8-bar loop at 120 BPM (16 s): silent for bars 1-4, then a tone struck on every beat.
const SONG = songOf(
  `lead: note("c4*4").sound("sine").sustain(0.7).during("4-8")`,
  "bpm: 120, bars: 8",
);
const EVERYWHERE = SONG.replace('.during("4-8")', "");

const stateOf = (page: Page) => page.locator("#play");

test("pause holds playback and seeking jumps to any position", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, SONG);
  await expect(page.locator("#note-count")).toHaveText(/^16 notes/);
  const play = stateOf(page),
    status = page.locator("#status");

  // Stopped: a click parks the playhead, and Play starts there, inside the tone.
  await clickRuler(page, 0.6);
  await expect(status).toContainText("Play starts at 0:09");
  await expect(page.locator("#position")).toHaveText("0:09");
  await expect(page.locator("#playhead")).toBeVisible();
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect(play).toHaveAccessibleName("Pause playback");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);
  expect(await seconds(page)).toBeGreaterThanOrEqual(9);

  // Pause: silence, and the position holds.
  await play.click();
  await expect(play).toHaveAttribute("data-state", "paused");
  await expect(status).toContainText("Paused at");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  const held = await seconds(page);
  await page.waitForTimeout(1300);
  expect(await seconds(page)).toBe(held);
  expect(await peak(page)).toBeLessThan(0.0001);

  // Resume continues from the same place.
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);
  await expect.poll(() => seconds(page)).toBeGreaterThan(held);
  expect(await seconds(page)).toBeLessThan(held + 4);

  // Seeking back while playing lands in the silent bars; the sounding tone does not follow.
  await clickRuler(page, 0.05);
  await expect.poll(() => seconds(page)).toBeLessThan(3);
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await expect(play).toHaveAttribute("data-state", "playing");

  // Seeking while paused moves the playhead without sound; Space resumes there.
  await play.click();
  await expect(play).toHaveAttribute("data-state", "paused");
  await clickRuler(page, 0.7);
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(11);
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await page.waitForTimeout(300);
  expect(await peak(page)).toBeLessThan(0.0001);
  await page.keyboard.press("Space");
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);

  // Home returns to the start; Stop clears the parked position.
  await page.keyboard.press("Home");
  await expect.poll(() => seconds(page)).toBeLessThan(2);
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await page.locator("#stop").click();
  await expect(play).toHaveAttribute("data-state", "idle");
  await expect(page.locator("#position")).toHaveText("0:00");
  await expect(page.locator("#playhead")).toBeHidden();
  expect(errors).toEqual([]);
});

test("the loop wraps: the position starts over, the pass counts up and the sound goes on", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  // Two bars of one second: a 2 s loop with a long note across the wrap.
  await write(
    page,
    songOf(
      `pad: note("<c3 g3>").sound("triangle").sustain(1).gate(1.5), hats: sound("hh*4").gain(0.4)`,
      "bpm: 240, bars: 2",
    ),
  );
  await expect(page.locator("#note-count")).toContainText("loops");
  await expect(page.locator("#duration")).toHaveText("0:02");
  await page.locator("#play").click();
  await expect(page.locator("#play")).toHaveAttribute("data-state", "playing");
  await expect.poll(() => loop(page)).toBe(1);
  // Sample the output and the clock through two wraps: never silent, never past the loop.
  const levels: number[] = [];
  const clock: number[] = [];
  const start = Date.now();
  while (Date.now() - start < 4500) {
    levels.push(await peak(page));
    clock.push(await seconds(page));
    await page.waitForTimeout(60);
  }
  expect(Math.min(...levels.slice(3))).toBeGreaterThan(0.005);
  expect(Math.max(...clock)).toBeLessThanOrEqual(1);
  expect(clock.some((s, i) => i > 0 && s < clock[i - 1]!)).toBe(true);
  expect(await loop(page)).toBeGreaterThanOrEqual(3);
  // The playhead wraps with the loop.
  const x = await page
    .locator("#playhead")
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
  const width = (await page.locator("#roll").boundingBox())!.width;
  expect(x).toBeLessThanOrEqual(width + 1);
  await page.locator("#stop").click();
  await expect(page.locator("#loop-count")).toHaveText("–");
  expect(errors).toEqual([]);
});

test("edits made while paused apply on resume or at the next seek", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, SONG);
  const play = stateOf(page),
    status = page.locator("#status");
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await play.click();
  await expect(play).toHaveAttribute("data-state", "paused");

  // An edit while paused is queued for a bar line and plays after resuming.
  await page.locator("#editor").fill(EVERYWHERE);
  await expect(status).toContainText("takes over at bar");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await play.click();
  await expect.poll(() => peak(page), { timeout: 10000 }).toBeGreaterThan(0.01);

  // A seek takes a queued edit over at once: back to the version with silent first bars.
  await play.click();
  await expect(play).toHaveAttribute("data-state", "paused");
  await page.locator("#editor").fill(SONG);
  await expect(status).toContainText("takes over at bar");
  await clickRuler(page, 0.05);
  await expect.poll(() => seconds(page)).toBeLessThan(2);
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await page.waitForTimeout(700);
  expect(await peak(page)).toBeLessThan(0.0001);
  await expect.poll(() => seconds(page)).toBeGreaterThan(0);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("a jump into a held note picks it up partway through", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  // One note held through bars 5-8: it began before any position inside it.
  await write(
    page,
    songOf(
      `lead: note("c4").slow(4).sound("sine").sustain(0.7).during("4-8")`,
      "bpm: 120, bars: 8",
    ),
  );
  await expect(page.locator("#note-count")).toHaveText(/^1 notes/);
  const play = stateOf(page);

  // Starting inside the note, 1.6 s after its onset.
  await clickRuler(page, 0.6);
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);
  // The code lights the note as sounding, although it began before the playhead.
  await expect(page.locator(".cm-live-note").first()).toBeVisible();

  // Out to the silent bars, then back into the note while playing.
  await clickRuler(page, 0.05);
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await clickRuler(page, 0.8);
  await expect.poll(() => seconds(page)).toBeGreaterThanOrEqual(12);
  await expect.poll(() => peak(page)).toBeGreaterThan(0.01);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("a jump keeps the reverb of the notes before it", async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  // One short note at the very start, sent into a long reverb. Nothing else ever plays.
  await write(
    page,
    songOf(
      `lead: note("c4").sound("sine").sustain(0.7).gate(0.2).room(0.9).roomsize(6).during("0-1")`,
      "bpm: 120, bars: 8",
    ),
  );
  await expect(page.locator("#note-count")).toHaveText(/^1 notes/);
  const play = stateOf(page);

  // Starting 1.6 s in, long after the note has ended: only its reverb can sound.
  await clickRuler(page, 0.1);
  await expect(page.locator("#position")).toHaveText("0:01");
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);

  // The same after a jump while paused, and after one while playing.
  await play.click();
  await expect(play).toHaveAttribute("data-state", "paused");
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await clickRuler(page, 0.08);
  await page.waitForTimeout(500);
  await play.click();
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  await clickRuler(page, 0.9);
  await expect.poll(() => peak(page)).toBeLessThan(0.0001);
  await clickRuler(page, 0.1);
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});
