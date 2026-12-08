import { test, expect } from "@playwright/test";
import { encodeShareHash } from "../../src/ui/share.ts";
import { meterAudio, open, peak, playing } from "./helpers.ts";

const song = `setcpm(120 / 4);
kick: s("bd*4").gain(0.8);
keys: chord("<Cm7 Ab^7>").voicing().s("keys").gain(0.08);
song({ title: "Link Groove", bars: 2 });
`;

test.beforeEach(({ page }) => meterAudio(page));

test("editor loads #z= and #code= hashes and Share copies a working link", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const zHash = await encodeShareHash(song);
  await page.goto(`./${zHash}`);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#title")).toHaveText("Link Groove");
  await expect(page.locator("#library-title")).toHaveText("Link Groove");

  // Play to verify audio renders from a shared hash.
  await playing(page);
  await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
  await page.locator("#stop").click();

  // #code= works without compression tools.
  const codeSong = `setcpm(100 / 4);\nbass: note("c2 g1").s("bass");\nsong({ title: "Plain Code", bars: 1 });`;
  await page.goto(`./#code=${encodeURIComponent(codeSong)}`);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#title")).toHaveText("Plain Code");

  // Share encodes current edits into #z= and reloads the exact code.
  await open(page);
  await page.locator("#editor").fill(song);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await page.locator("#share-link").click();
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#z=/);
  const sharedUrl = page.url();
  await page.goto("about:blank");
  await page.goto(sharedUrl);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#title")).toHaveText("Link Groove");

  // Malformed share hash falls back to the default example and reports the error.
  await page.goto("about:blank");
  await page.goto("./#z=AAAA");
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#status")).toContainText("decompressed");
  expect(errors).toEqual([]);
});
