import { test, expect } from "@playwright/test";
import { open, songOf, write } from "./helpers.ts";

// The probe reports what composition code can reach, through its compile error.
const probe = (base: string) => `
const seen = ["origin:" + self.origin];
const attempt = (name, fn) => {
  try { fn(); seen.push(name + " allowed"); } catch { seen.push(name + " blocked"); }
};
attempt("xhr", () => {
  const x = new XMLHttpRequest();
  x.open("GET", "${base}/?leak", false);
  x.send();
});
// Fire-and-forget requests would leak through their URL even without a readable reply.
fetch("${base}/?leak-fetch").catch(() => {});
if (navigator.sendBeacon) navigator.sendBeacon("${base}/?leak-beacon");
attempt("import", () => importScripts("${base}/web/main.ts"));
attempt("storage", () => indexedDB.open("walzer"));
attempt("escape", () => {
  const global = ({}).constructor.constructor("return globalThis")();
  if (!global.document) throw new Error("no page");
});
throw new Error(seen.join(", "));
export default song({ bars: 1 }, { kick: sound("kick") });`;

test("compositions run without network, storage or page access", async ({
  page,
  baseURL,
}) => {
  // Playwright reports requests the policy stops as failed with "csp"; any other attempt
  // reached the network (even a CORS failure has already sent its URL).
  const leaks = new Set<string>();
  page.on("request", (r) => r.url().includes("leak") && leaks.add(r.url()));
  page.on("requestfailed", (r) => {
    if (r.failure()?.errorText === "csp") leaks.delete(r.url());
  });
  await open(page);
  await write(page, songOf(`drums: sound("bd sd")`));
  await page.locator("#editor").fill(probe(baseURL!));
  await expect(page.locator("#editor-error")).toContainText(
    "origin:null, xhr blocked, import blocked, storage blocked, escape blocked",
  );
  await page.waitForTimeout(500);
  expect([...leaks]).toEqual([]);

  // The sandbox still compiles ordinary compositions, also after the probe.
  await page
    .locator("#editor")
    .fill(`export default song({ bars: 2 }, { kick: sound("kick*4") });`);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
});

test("an infinite loop is stopped and the next edit compiles", async ({
  page,
}) => {
  await open(page);
  await write(page, songOf(`drums: sound("bd sd")`));
  await page.locator("#editor").fill(`while (true) {}`);
  await expect(page.locator("#editor-error")).toContainText("too long", {
    timeout: 8000,
  });
  await page
    .locator("#editor")
    .fill(`export default song({ bars: 2 }, { kick: sound("kick*4") });`);
  await expect(page.locator("#compile-state")).toHaveText("compiles");
});
