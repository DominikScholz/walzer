// Shared steps for the browser tests. The tests write their own songs into the editor
// instead of relying on the example songs.
import { expect, type Page } from "@playwright/test";

/**
 * The code of a song from its tracks ('kick: sound("bd*4"), bass: …'), its options (by
 * default one bar of one second, at 240 bpm) and the lines before it, such as samples().
 */
export const songOf = (
  tracks: string,
  options = "bpm: 240, bars: 1",
  head = "",
) =>
  `${head}${head ? "\n" : ""}export default song({ ${options} }, { ${tracks} });`;

/** Taps every path to the speakers with an analyser, so tests can measure the output. */
export async function meterAudio(page: Page) {
  await page.addInitScript(() => {
    const w = window as typeof window & { meters: AnalyserNode[] };
    w.meters = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (
      this: AudioNode,
      destination: AudioNode | AudioParam,
      ...args: number[]
    ): any {
      if (destination instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 2048;
        (connect as Function).call(this, analyser, ...args);
        (connect as Function).call(analyser, destination);
        w.meters.push(analyser);
        return destination;
      }
      return (connect as Function).call(this, destination, ...args);
    } as typeof connect;
  });
}

/** Peak of the last 43 ms of output from running audio contexts. */
export const peak = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      0,
      ...(window as typeof window & { meters: AnalyserNode[] }).meters
        .filter((m) => m.context.state === "running")
        .map((m) => {
          const data = new Float32Array(m.fftSize);
          m.getFloatTimeDomainData(data);
          return Math.max(...data.map(Math.abs));
        }),
    ),
  );

/** The clock readout in seconds (whole seconds within the loop). */
export const seconds = async (page: Page) => {
  const [m, s] = (await page.locator("#position").textContent())!.split(":");
  return Number(m) * 60 + Number(s);
};

/** The pass of the loop shown on the deck (1-based), or 0 while stopped. */
export const loop = async (page: Page) =>
  Number((await page.locator("#loop-count").textContent()) || 0) || 0;

/** Opens the editor and waits until the start-up compile has reported. */
export async function open(page: Page, errors?: string[]) {
  if (errors) page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("./");
  await expect(page.locator("#compile-state")).toHaveAttribute(
    "data-state",
    /ok|error/,
  );
}

/** Replaces the code and waits until it compiles. */
export async function write(page: Page, code: string) {
  await page.locator("#editor").fill(code);
  await expect(page.locator("#compile-state")).toHaveText(
    /compiles|next: bar|live from bar/,
  );
}

/** Starts playback and waits until sound comes out. */
export async function playing(page: Page) {
  const play = page.locator("#play");
  await play.click();
  await expect(play).toHaveAttribute("data-state", "playing");
  await expect.poll(() => peak(page), { timeout: 10000 }).toBeGreaterThan(0.01);
}

/** Click the timeline ruler at a fraction of its width. */
export async function clickRuler(page: Page, fraction: number) {
  const box = (await page.locator("#roll").boundingBox())!;
  await page.mouse.click(box.x + box.width * fraction, box.y + 10);
}

/** The editor's text as shown, line by line. */
export const code = (page: Page) =>
  page.locator("#editor").evaluate((el) => {
    const view = (el as HTMLElement).closest(".cm-editor");
    return view
      ? [...view.querySelectorAll(".cm-line")]
          .map((l) => l.textContent)
          .join("\n")
      : "";
  });

/** Waits until the timeline shows the waveforms of the code as it now compiles. */
export async function ready(page: Page) {
  await expect(page.locator("#compile-state")).toHaveText("compiles");
  await expect(page.locator("#roll")).toHaveAttribute(
    "data-waveforms",
    "ready",
  );
}

/** A digest of the timeline's pixels (PNG encodings of identical pixels can differ). */
export const timelinePixels = (page: Page) =>
  page.locator("#roll").evaluate(async (el) => {
    const c = el as HTMLCanvasElement;
    const pixels = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    const digest = await crypto.subtle.digest("SHA-256", pixels.data);
    return `${c.width}x${c.height}:${[...new Uint8Array(digest)].join(",")}`;
  });

/** A mono 16-bit WAV of a decaying tone, for route-mocked sample URLs. */
export function toneWav(hz = 440, seconds = 0.3, rate = 44100): Buffer {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + frames * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const v =
      Math.sin((2 * Math.PI * hz * i) / rate) * Math.exp(-i / (rate * 0.1));
    data.writeInt16LE(Math.round(v * 30000), 44 + i * 2);
  }
  return data;
}

/** Hover character `offset` of the `nth` occurrence of `needle` in the editor. */
export async function hover(page: Page, needle: string, nth = 0, offset = 0) {
  const locate = () =>
    page.evaluate(
      ([needle, nth, offset]) => {
        const content = document.querySelector(".cm-content")!;
        const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        const nodes: [Text, number][] = [];
        let text = "";
        for (let n; (n = walker.nextNode() as Text | null);) {
          nodes.push([n, text.length]);
          text += n.data;
        }
        let at = -1;
        for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
        if (at < 0) throw new Error(`${needle} not found`);
        at += offset;
        const [node, start] = nodes.filter(([, s]) => s <= at).at(-1)!;
        node.parentElement!.scrollIntoView({ block: "center" });
        document.querySelector(".cm-scroller")!.scrollLeft = 0;
        const range = document.createRange();
        range.setStart(node, at - start);
        range.setEnd(node, at - start + 1);
        const box = range.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      },
      [needle, nth, offset] as const,
    );
  // Long chains wrap a moment after an edit: wait until the character stays put.
  let point = await locate();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(50);
    const next = await locate();
    const still = next.x === point.x && next.y === point.y;
    point = next;
    if (still) break;
  }
  await page.mouse.move(0, 0);
  await expect(page.locator(".notation-help")).toHaveCount(0);
  await page.mouse.move(point.x, point.y);
  const help = page.locator(".notation-help");
  await expect(help).toBeVisible();
  return help;
}
