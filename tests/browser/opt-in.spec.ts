// Dirt-Samples and the drum machines pack are opt-in. Pasting a song that names their
// sounds adds the line that loads the pack, as one undoable change; typed code gets a
// warning.
import { test, expect, type Page } from "@playwright/test";
import { code, open, songOf, toneWav, write } from "./helpers.ts";

const DIRT_LINE =
  "samples('github:tidalcycles/dirt-samples'); // no overall licence (some folders have their own terms): fetched at runtime, do not ship";
const MACHINES_LINE =
  "samples('github:geikha/tidal-drum-machines'); // no licence published: fetched at runtime, do not ship";

// No real network: samples fetched from other hosts get a tone.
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

/** Pastes `text` into the editor in place of its code, as the clipboard would. */
async function paste(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.locator(".cm-content").evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}

const ARPY = songOf(`arp: sound("arpy*4").note("c e g b")`);

test("a pasted song that names a Dirt-Samples sound gets the line that loads it", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await page.locator("#editor").fill("");
  await paste(page, ARPY);
  await expect.poll(() => code(page)).toContain(DIRT_LINE);
  expect(await code(page)).toBe(`${DIRT_LINE}\n${ARPY}`);
  await expect(page.locator("#status")).toContainText(
    "Added the line that loads Dirt-Samples",
  );
  await expect(page.locator("#compile-state")).toHaveText(
    /compiles|next: bar|live from bar/,
  );
  // One undoable change: undo takes the added line away and leaves the pasted code.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => code(page)).toBe(ARPY);
  expect(errors).toEqual([]);
});

test("typed code gets a warning instead of a line", async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, songOf(`arp: sound("arpy*4")`));
  await expect(page.locator("#compile-state")).toHaveText(
    /compiles|next: bar|live from bar/,
  );
  expect(await code(page)).toBe(songOf(`arp: sound("arpy*4")`));
  await expect(page.locator("#status")).toContainText(
    `"arpy" is a Dirt-Samples sound. Add samples('github:tidalcycles/dirt-samples')`,
  );
  expect(errors).toEqual([]);
});

test("a paste adds only the packs it newly needs", async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  // Typed code already needs Dirt-Samples (and warns); pasting a song that needs nothing
  // new adds no line.
  await write(page, songOf(`arp: sound("arpy*4")`));
  const hats = songOf(`arp: sound("arpy*4"), hats: sound("hh*8").gain(0.5)`);
  await paste(page, hats);
  await expect(page.locator("#compile-state")).toHaveText(
    /compiles|next: bar|live from bar/,
  );
  await page.waitForTimeout(500);
  expect(await code(page)).toBe(hats);
  // Pasting a drum-machine bank adds that pack's line only.
  const machine = songOf(
    `arp: sound("arpy*4"), kick: sound("bd*2").bank("tr909")`,
  );
  await paste(page, machine);
  await expect.poll(() => code(page)).toBe(`${MACHINES_LINE}\n${machine}`);
  expect(errors).toEqual([]);
});
