import { test, expect } from "@playwright/test";
import { open, timelinePixels } from "./helpers.ts";

const source = (gain: number) =>
  `const lead = note("~ c4 ~ g4").sound("sine").gain(${gain}).release(0.2);
const bass = note("c2").sound("bass");
export default song({ bpm: 120, bars: 8 }, { lead, 0.9: { bass } });`;

test("parallel lanes match one-worker output, including samples, sidechains and effects", async ({
  browser,
}) => {
  const score = `export default song({ bpm: 120, bars: 2 }, {
  kick: sound("kick*4"),
  bass: note("c2*4").sound("bass").duck(0.7, 0.15),
  lead: note("c4 g4").sound("sine").gain(0.4).delay(0.3).delaytime(0.2).delayfeedback(0.3),
  pad: chord("C3:m7").voicing().sound("pad").room(0.5).roomsize(0.5),
});`;
  type Row = {
    id: number;
    track: number;
    min: number[];
    max: number[];
    peak: number;
  };
  type Capture = typeof window & { waveformRows: Row[] };
  const results: Omit<Row, "id">[][] = [];
  for (const cores of [2, 8]) {
    const page = await browser.newPage();
    try {
      await page.addInitScript((cores) => {
        Object.defineProperty(navigator, "hardwareConcurrency", {
          get: () => cores,
        });
        (window as Capture).waveformRows = [];
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
          constructor(url: string | URL, options?: WorkerOptions) {
            super(url, options);
            if (options?.name?.startsWith("waveform-"))
              this.addEventListener("message", ({ data }) => {
                if (data.track !== undefined)
                  (window as Capture).waveformRows.push({
                    id: data.id,
                    track: data.track,
                    peak: data.peak,
                    min: Array.from(data.min),
                    max: Array.from(data.max),
                  });
              });
          }
        };
      }, cores);
      await open(page);
      await page.locator("#editor").fill(score);
      await expect(page.locator("#note-count")).toContainText("4 layers");
      await expect(page.locator("#roll")).toHaveAttribute(
        "data-waveforms",
        "ready",
      );
      await expect(page.locator("#roll")).toHaveAttribute(
        "data-workers",
        cores === 2 ? "1" : "4",
      );
      const capture = () =>
        page.evaluate(() => {
          const rows = (window as Capture).waveformRows;
          const id = Math.max(...rows.map((row) => row.id));
          return rows
            .filter((row) => row.id === id)
            .sort((a, b) => a.track - b.track)
            .map(({ id: _, ...row }) => row);
        });
      const before = await capture();
      expect(before).toHaveLength(4);
      results.push(before);
      const peak = before[2].peak;
      await page
        .locator("#editor")
        .fill(score.replace(".gain(0.4)", ".gain(0.1)"));
      await expect
        .poll(async () =>
          Number(
            await page.locator(".lane-label").nth(2).getAttribute("data-peak"),
          ),
        )
        .toBeLessThan(peak * 0.3);
      await expect(page.locator("#roll")).toHaveAttribute(
        "data-waveforms",
        "ready",
      );
      const after = await capture();
      expect(after.filter((row) => row.track !== 2)).toEqual(
        before.filter((row) => row.track !== 2),
      );
      expect(after[2].peak).toBeCloseTo(peak * 0.25, 5);
    } finally {
      await page.close();
    }
  }
  expect(results[1]).toEqual(results[0]);
});

test("a newer score supersedes a long render; code that does not compile keeps the last waveforms", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  // A long render followed by a different score must never install stale rows.
  await page
    .locator("#editor")
    .fill(
      `export default song({ bpm: 60, bars: 32 }, {\n  pad: chord("<Cmaj7 Am7 Dm7 G7>").voicing().sound("supersaw").room(0.4),\n  beat: sound("bd*4, hh*8"),\n});`,
    );
  await expect(page.locator("#note-count")).toHaveText(
    "512 notes · 2 layers · loops",
  );
  await page.locator("#editor").fill(source(0.4));
  await expect(page.locator("#note-count")).toHaveText(
    "24 notes · 2 layers · loops",
  );
  await expect(page.locator("#roll")).toHaveAttribute(
    "data-waveforms",
    "ready",
  );
  await expect(page.locator(".lane-label")).toHaveCount(2);
  const settled = await timelinePixels(page);
  await page.waitForTimeout(300);
  expect(await timelinePixels(page)).toBe(settled);

  await page.locator("#editor").fill("const broken = ;");
  await expect(page.locator("#compile-state")).toHaveText("error");
  expect(await timelinePixels(page)).toBe(settled);
  expect(errors).toEqual([]);
});
