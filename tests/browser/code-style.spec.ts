import { test, expect, type Page } from "@playwright/test";
import { open } from "./helpers.ts";

const source = `setcpm(120 / 4);
const groove = "2-4 6-8";
kick: s("bd*4").gain(0.7).during(groove);
bass: note("c2 ~ g2 ~").s("bass").during(groove).intensity(0.5);
song({ bars: 8 });`;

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

const lanes = (page: Page) => page.locator(".lane-label").allTextContents();

test("the Labels / Module switch rewrites the song, which still plays and edits", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.locator("#editor").fill(source);
  await ready(page);
  const labels = page.locator("#style-labels"),
    module = page.locator("#style-module");
  await expect(labels).toHaveAttribute("aria-pressed", "true");
  const before = await lanes(page);

  await module.click();
  await expect
    .poll(() => code(page))
    .toContain('import { note, s, setcpm, song } from "walzerjs";');
  expect(await code(page)).toContain(
    "export default song({ bars: 8 }, { kick, 0.5: { bass } });",
  );
  expect(await code(page)).toContain("const kick = s(");
  await expect(module).toHaveAttribute("aria-pressed", "true");
  await ready(page);
  expect(await lanes(page)).toEqual(before);

  // Timeline edits still find the track, now a constant listed in song().
  const box = (await page.locator("#roll").boundingBox())!;
  const barWidth = box.width / 8,
    y = box.y + 28 + 52 + 30;
  await page.mouse.move(box.x + 3 * barWidth, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 5 * barWidth, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => code(page)).toContain('.during("4-8")');
  await ready(page);

  await labels.click();
  await expect.poll(() => code(page)).not.toContain("import");
  expect(await code(page)).toContain(
    'bass: note("c2 ~ g2 ~").s("bass").during("4-8").intensity(0.5);',
  );
  expect(await code(page)).toContain("song({ bars: 8 });");
  await expect(labels).toHaveAttribute("aria-pressed", "true");
  await ready(page);

  // Each switch is one undo step.
  await page.locator("#undo").click();
  await expect.poll(() => code(page)).toContain("export default song(");
  await expect(module).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("the switch explains code it cannot convert", async ({ page }) => {
  await open(page);
  await page
    .locator("#editor")
    .fill(`const t = { kick: s("bd") };\nexport default song({}, t);`);
  await expect(page.locator("#style-module")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator("#style-labels").click();
  await expect(page.locator("#status")).toContainText("as an object");
  expect(await code(page)).toContain("export default song({}, t);");
});
