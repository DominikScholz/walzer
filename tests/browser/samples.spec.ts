import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  meterAudio,
  open,
  playing,
  toneWav,
  write,
  songOf,
} from "./helpers.ts";

test.beforeEach(({ page }) => meterAudio(page));

/**
 * No real network: requests to other hosts are answered from `files` (URL → body, or a
 * status code) and recorded; anything else is refused.
 */
async function offline(
  page: Page,
  baseURL: string,
  files: Record<string, Buffer | object | number>,
) {
  const requests: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(new URL(baseURL).origin)) return route.continue();
    requests.push(url);
    const body = files[url];
    if (body === undefined) return route.abort("internetdisconnected");
    if (typeof body === "number")
      return route.fulfill({ status: body, body: "not here" });
    return route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
  });
  return requests;
}

test("a samples() map loads its files on demand and plays them", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  const requests = await offline(page, baseURL!, {
    "https://samples.test/blip.wav": toneWav(660),
    "https://samples.test/blop.wav": toneWav(330),
  });
  await open(page, errors);
  await write(
    page,
    songOf(
      `blips: sound("blip blip:1 blip ~")`,
      "bpm: 240, bars: 1",
      `samples({ blip: ["https://samples.test/blip.wav", "https://samples.test/blop.wav"] });`,
    ),
  );
  await playing(page);
  await expect(page.locator("#status")).toHaveText(/^Playing\./);
  expect(requests.sort()).toEqual([
    "https://samples.test/blip.wav",
    "https://samples.test/blop.wav",
  ]);
  // Played again: the session cache serves them without another request.
  await page.locator("#stop").click();
  await playing(page);
  expect(requests).toHaveLength(2);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("playback starts once the first seconds' sounds are in; later ones join when they arrive", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await offline(page, baseURL!, {
    "https://samples.test/now.wav": toneWav(660),
  });
  // Added last, so it is asked first: this file arrives only when released.
  await page.route("https://samples.test/late.wav", async (route) => {
    await held;
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      body: toneWav(330),
    });
  });
  await open(page, errors);
  // Two-second bars: "late" first plays in the fourth bar, six seconds in.
  await write(
    page,
    songOf(
      `a: sound("now now"), b: sound("<~ ~ ~ late>")`,
      "bpm: 120, bars: 4",
      `samples({ now: "https://samples.test/now.wav", late: "https://samples.test/late.wav" });`,
    ),
  );
  await playing(page);
  await expect(page.locator("#status")).toHaveText(
    /^Playing\. 1 more sound loading/,
  );
  release();
  await expect(page.locator("#status")).toHaveText(
    /Every sound is in from bar \d+\./,
  );
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("a sample that fails to load is reported and the rest still plays", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  await offline(page, baseURL!, {
    "https://samples.test/gone.wav": 404,
  });
  await open(page, errors);
  await write(
    page,
    songOf(
      `lost: sound("gone*4, away*2"), kick: sound("bd*4")`,
      "bpm: 240, bars: 1",
      `samples({ gone: "https://samples.test/gone.wav", away: "https://unreachable.test/x.wav" });`,
    ),
  );
  await playing(page);
  await expect(page.locator("#status")).toContainText(
    "Could not load 2 samples (gone:0, away:0); playing the rest.",
  );
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("samples('github:…') reads the repository's sample map", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  const requests = await offline(page, baseURL!, {
    "https://raw.githubusercontent.com/someone/kit/main/strudel.json": {
      _base: "https://cdn.test/kit/",
      zap: ["zap/0.wav", "zap/1.wav"],
    },
    "https://cdn.test/kit/zap/1.wav": toneWav(880, 0.2),
  });
  await open(page, errors);
  await write(
    page,
    songOf(
      `zaps: sound("zap:1*4")`,
      "bpm: 240, bars: 1",
      `samples('github:someone/kit');`,
    ),
  );
  await playing(page);
  expect(requests).toEqual([
    "https://raw.githubusercontent.com/someone/kit/main/strudel.json",
    "https://cdn.test/kit/zap/1.wav",
  ]);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});

test("pack file lists stay unloaded until code needs them; an opted-in Dirt-Samples name plays", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  const dirt = JSON.parse(
    await readFile("src/score/packs/dirt-samples.json", "utf8"),
  );
  const url = `${dirt.base}jvbass/${encodeURIComponent(dirt.sounds.jvbass[0])}`;
  const requests = await offline(page, baseURL!, { [url]: toneWav(220, 0.3) });
  const lists: string[] = [];
  page.on("request", (r) => {
    const name = /\/(dirt-samples|vcsl|fluidr3|drum-machines)[-.][^/]*$/.exec(
      r.url(),
    )?.[1];
    if (name) lists.push(name);
  });
  await open(page, errors);
  expect(lists).toEqual([]);
  await write(
    page,
    songOf(
      `bass: sound("jvbass*4")`,
      "bpm: 240, bars: 1",
      `samples('github:tidalcycles/dirt-samples');`,
    ),
  );
  await playing(page);
  expect(requests).toEqual([url]);
  // Typing also loads the editor's completions, which list every pack's names.
  expect(lists).toContain("dirt-samples");
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});
