import { test, expect, type Page } from "@playwright/test";
import { open } from "./helpers.ts";

const source = `const groove = "2-4 6-8";
const kick = sound("kick*4").gain(0.7).during(groove);
const bass = note("C2 ~ G2 ~").sound("bass").during(groove);
export default song({ bpm: 120, bars: 8 }, { kick, bass });`;

const code = (page: Page) =>
  page.locator("#editor").evaluate((el) => {
    const view = (el as HTMLElement).closest(".cm-editor");
    return view
      ? [...view.querySelectorAll(".cm-line")]
          .map((l) => l.textContent)
          .join("\n")
      : "";
  });

async function ready(page: Page) {
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#roll")).toHaveAttribute(
    "data-waveforms",
    "ready",
  );
}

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
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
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
  expect(errors).toEqual([]);
});

test("lane gain sliders write .gain() and preview the waveform", async ({
  page,
}) => {
  await open(page);
  await page.locator("#editor").fill(source);
  await ready(page);
  const kick = page.locator(".lane-gain").first(),
    bass = page.locator(".lane-gain").nth(1);
  await expect(page.locator(".lane-gain-value").first()).toHaveText("0.70");
  // Without .gain() a lane plays at the default gain.
  await expect(page.locator(".lane-gain-value").nth(1)).toHaveText("0.80");
  const peak = Number(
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
    .toBeGreaterThan(peak * 1.2);
});

test("a computed track setting is explained instead of overwritten", async ({
  page,
}) => {
  await open(page);
  const computed = source.replace("during(groove)", "during(`${2}-4`)");
  await page.locator("#editor").fill(computed);
  await ready(page);
  await drag(page, 0, 3, 2);
  await expect(page.locator("#status")).toContainText("computed in code");
  expect(await code(page)).toContain("during(`${2}-4`)");
});

test("timeline edits take over live while playing", async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  await page.locator("#editor").fill(source);
  await ready(page);
  await page.locator("#play").click();
  await expect(page.locator("#status")).toContainText("Playing");
  await drag(page, 1, 3, 2);
  await expect.poll(() => code(page)).toContain('.during("4-8")');
  await expect(page.locator("#compile-state")).toHaveText(/next: bar/);
  await expect(page.locator("#compile-state")).toHaveText(/live from bar/);
  await expect(page.locator(".lane-label").nth(1)).toHaveAttribute(
    "data-clips",
    "1",
  );
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

const inline = `const extra = { clap: sound("~ cp") };
export default song({ bars: 8 }, {
  kick: sound("kick*4").gain(0.7).during("2-4 6-8"),
  hats: sound("hh*8").gain("0.5 0.3"),
  ...extra,
});`;

test("tracks written in song() are edited in place; a gain string goes to postgain; spread tracks are locked", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.locator("#editor").fill(inline);
  await ready(page);
  await expect(page.locator(".lane-label")).toHaveCount(3);

  // Move the kick's first clip (bars 3–4) two bars later; it joins the second window.
  await drag(page, 0, 3, 2);
  await expect
    .poll(() => code(page))
    .toContain('kick: sound("kick*4").gain(0.7).during("4-8")');
  await ready(page);

  // The hats' gain is a string: the slider keeps it and writes postgain.
  const hats = page.locator(".lane-gain").nth(1);
  await expect(page.locator(".lane-gain-value").nth(1)).toHaveText("0.50");
  await hats.focus();
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => code(page))
    .toContain('hats: sound("hh*8").gain("0.5 0.3").postgain(0.98)');
  await ready(page);
  await expect(page.locator(".lane-gain-value").nth(1)).toHaveText("0.49");

  // A track spread into song() has no key in the code to find again.
  const spread = page.locator(".lane-label").nth(2);
  await expect(spread.locator(".lane-gain")).toBeDisabled();
  await expect(spread).toHaveAttribute(
    "title",
    /not written as a key of song\(\)/,
  );
  await drag(page, 2, 1.5, 2);
  await expect(page.locator("#status")).toContainText(
    'Track "clap" is not written as a key of song()',
  );
  expect(await code(page)).toContain('{ clap: sound("~ cp") }');

  // Undo restores the code before the gain edit.
  await page.locator("#editor").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => code(page)).not.toContain("postgain");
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

test("clips that start on a bar line move at tempos with rounded bar times", async ({
  page,
}) => {
  await open(page);
  // At 84 bpm bar 4 starts at 11.4285714… s, rounded in the score to just before it.
  await page
    .locator("#editor")
    .fill(
      `export default song({ bpm: 84, bars: 8 }, { arp: note("c4*8").during("4-8") });`,
    );
  await ready(page);
  const box = (await page.locator("#roll").boundingBox())!;
  const barWidth = box.width / 8,
    y = box.y + 28 + 30;
  await page.mouse.move(box.x + 6 * barWidth, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 4 * barWidth, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => code(page)).toContain('.during("2-6")');
});
