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

test("a paste adds the line that loads a pack it newly needs; typed code only gets a warning", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);

  await test.step("a pasted song that names a Dirt-Samples sound gets the line, as one undoable change", async () => {
    const arpy = songOf(`arp: sound("arpy*4").note("c e g b")`);
    await page.locator("#editor").fill("");
    await paste(page, arpy);
    await expect.poll(() => code(page)).toBe(`${DIRT_LINE}\n${arpy}`);
    await expect(page.locator("#status")).toContainText(
      "Added the line that loads Dirt-Samples",
    );
    await expect(page.locator("#compile-state")).toHaveText("compiles");
    // Undo takes the added line away and leaves the pasted code.
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => code(page)).toBe(arpy);
  });

  await test.step("typed code gets a warning instead of a line", async () => {
    const typed = songOf(`arp: sound("arpy*4")`);
    await write(page, typed);
    await expect(page.locator("#status")).toContainText(
      `"arpy" is a Dirt-Samples sound. Add samples('github:tidalcycles/dirt-samples')`,
    );
    expect(await code(page)).toBe(typed);
  });

  await test.step("a paste adds only the packs the code did not need before", async () => {
    const machine = songOf(
      `arp: sound("arpy*4"), kick: sound("bd*2").bank("tr909")`,
    );
    await paste(page, machine);
    await expect.poll(() => code(page)).toBe(`${MACHINES_LINE}\n${machine}`);
  });
  expect(errors).toEqual([]);
});
