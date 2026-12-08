import { test, expect, type Page } from "@playwright/test";
import { code, meterAudio, open, peak, ready, seconds } from "./helpers.ts";

const source = `const groove = "2-4 6-8";
const kick = sound("kick*4").gain(0.7).during(groove);
const bass = note("C2 ~ G2 ~").sound("bass").during(groove);
export default song({ bpm: 120, bars: 8 }, { kick, bass });`;

/** Drag inside lane `lane` from bar `from` by `bars` bars (fractional bars aim inside a clip). */
async function drag(page: Page, lane: number, from: number, bars: number) {
  const box = (await page.locator("#roll").boundingBox())!;
  const duration = 8 * 2; // bars × seconds per bar (a loop has no tail)
  const barWidth = (2 / duration) * box.width;
  const y = box.y + 28 + lane * 52 + 30;
  await page.mouse.move(box.x + from * barWidth, y);
  await page.mouse.down();
  await page.mouse.move(box.x + (from + bars / 2) * barWidth, y, {
    steps: 4,
  });
  await page.mouse.move(box.x + (from + bars) * barWidth, y, { steps: 4 });
  await page.mouse.up();
}

test("moving and trimming clips rewrites the track's bars in the code", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await page.locator("#editor").fill(source);
  await ready(page);
  await expect(page.locator(".lane-label").nth(1)).toHaveAttribute(
    "data-clips",
    "2",
  );

  // Move bass's first clip (bars 3–4) two bars later; it joins the second window.
  await drag(page, 1, 3, 2);
  await expect.poll(() => code(page)).toContain('.during("4-8")');
  expect(await code(page)).toContain("gain(0.7).during(groove)");
  await ready(page);
  await expect(page.locator(".lane-label").nth(1)).toHaveAttribute(
    "data-clips",
    "1",
  );

  // Trim the end of the kick's second clip by one bar.
  await drag(page, 0, 7.97, -1);
  await expect.poll(() => code(page)).toContain('during("2-4 6-7")');
  await ready(page);

  // Undo in the editor restores the previous code and timeline.
  await page.locator("#editor").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => code(page)).toContain("during(groove)");

  await test.step("a track the code cannot be edited for is locked and says why", async () => {
    // A track spread into song() has no key in the code to find again.
    await page.locator("#editor").fill(
      `const extra = { clap: sound("~ cp") };
export default song({ bpm: 120, bars: 8 }, { kick: sound("kick*4"), ...extra });`,
    );
    await ready(page);
    const clap = page.locator(".lane-label").nth(1);
    await expect(clap.locator(".lane-gain")).toBeDisabled();
    await expect(clap).toHaveAttribute(
      "title",
      /not written as a key of song\(\)/,
    );
    await drag(page, 1, 1.5, 2);
    await expect(page.locator("#status")).toContainText(
      'Track "clap" is not written as a key of song()',
    );
    expect(await code(page)).toContain('{ kick: sound("kick*4"), ...extra }');
  });
  expect(errors).toEqual([]);
});

test("lane gain sliders write the level into the code, preview the waveform and are heard at once", async ({
  page,
}) => {
  const errors: string[] = [];
  await meterAudio(page);
  await open(page, errors);

  await test.step("a slider writes .gain(), or .postgain() beside a gain string", async () => {
    await page
      .locator("#editor")
      .fill(
        source.replace(
          "{ kick, bass }",
          '{ kick, bass, hats: sound("hh*8").gain("0.5 0.3") }',
        ),
      );
    await ready(page);
    const sliders = page.locator(".lane-gain"),
      values = page.locator(".lane-gain-value");
    const [kick, bass, hats] = [sliders.nth(0), sliders.nth(1), sliders.nth(2)];
    await expect(values.nth(0)).toHaveText("0.70");
    // Without .gain() a lane plays at the default gain.
    await expect(values.nth(1)).toHaveText("0.80");
    const drawn = Number(
      await page.locator(".lane-label").nth(1).getAttribute("data-peak"),
    );

    await kick.focus();
    await page.keyboard.press("ArrowLeft");
    await expect
      .poll(() => code(page))
      .toMatch(/sound\("kick\*4"\)\.gain\(0\.69\)/);
    // The recompiled score updates the lane in place: the slider keeps keyboard focus.
    await expect(kick).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect
      .poll(() => code(page))
      .toMatch(/sound\("kick\*4"\)\.gain\(0\.68\)/);

    await bass.fill("70.71");
    await bass.dispatchEvent("change");
    await expect
      .poll(() => code(page))
      .toContain('.sound("bass").during(groove).gain(1)');
    await ready(page);
    await expect
      .poll(async () =>
        Number(
          await page.locator(".lane-label").nth(1).getAttribute("data-peak"),
        ),
      )
      .toBeGreaterThan(drawn * 1.2);

    // The hats' gain is a string: the slider keeps it and scales the level it starts at.
    await expect(values.nth(2)).toHaveText("0.50");
    await hats.focus();
    await page.keyboard.press("ArrowLeft");
    await expect
      .poll(() => code(page))
      .toContain('hats: sound("hh*8").gain("0.5 0.3").postgain(0.98)');
    await ready(page);
    await expect(values.nth(2)).toHaveText("0.49");
  });

  await test.step("while playing, a slider is heard at once and its code waits for the next bar", async () => {
    // One 12-second bar: the code the slider writes takes over only after it.
    await page
      .locator("#editor")
      .fill(
        `export default song({ bpm: 20, bars: 1 }, { pad: note("a4").sound("sine").sustain(1).gain(0.8) });`,
      );
    await ready(page);
    const lane = page.locator(".lane-label").first();
    const drawn = Number(await lane.getAttribute("data-peak"));
    await page.locator("#play").click();
    await expect
      .poll(() => peak(page), { timeout: 10000 })
      .toBeGreaterThan(0.1);
    const before = await peak(page);
    const gain = page.locator(".lane-gain").first();
    // Half travel is gain 0.5.
    await gain.fill("50");
    await expect.poll(() => code(page)).toContain(".gain(0.5)");
    await expect
      .poll(() => peak(page), { timeout: 2000 })
      .toBeLessThan(before * 0.75);
    // The edit is queued like one typed while playing, and the timeline already shows it.
    await expect(page.locator("#compile-state")).toHaveText(/next: bar/);
    await expect
      .poll(async () => Number(await lane.getAttribute("data-peak")))
      .toBeLessThan(drawn * 0.75);
    // Back up again, still within the same bar.
    await gain.fill("100");
    await expect
      .poll(() => peak(page), { timeout: 2000 })
      .toBeGreaterThan(before);
    expect(await seconds(page)).toBeLessThan(10);
    await page.locator("#stop").click();
  });
  expect(errors).toEqual([]);
});

test("undo and redo work from anywhere and from the buttons", async ({
  page,
}) => {
  await open(page);
  await page.locator("#editor").fill(source);
  await ready(page);
  const undo = page.locator("#undo"),
    redo = page.locator("#redo");
  await expect(redo).toBeDisabled();

  // A gain edit from the slider, then Ctrl+Z while the slider still has focus.
  const kick = page.locator(".lane-gain").first();
  await kick.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => code(page)).toContain(".gain(0.69)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => code(page)).toContain(".gain(0.7)");
  await expect(kick).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => code(page)).toContain(".gain(0.69)");

  // A timeline drag, undone and redone with the buttons.
  await ready(page);
  await drag(page, 1, 3, 2);
  await expect.poll(() => code(page)).toContain('.during("4-8")');
  await undo.click();
  await expect.poll(() => code(page)).not.toContain('.during("4-8")');
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect.poll(() => code(page)).toContain('.during("4-8")');
  await expect(redo).toBeDisabled();
});
