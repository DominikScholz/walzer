/**
 * Generates the Open Graph / social preview image at public/og.png (1200×630):
 * Walzer's approved wordmark and tagline anchored in the bottom-left corner
 * over a centered, gently zoomed view of the workstation photograph.
 *
 *   npx tsx scripts/og.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const WIDTH = 1200;
const HEIGHT = 630;
const BACKDROP_URL = new URL("../docs/images/og-backdrop.png", import.meta.url);
const WORDMARK_URL = new URL("../public/brand/walzer.svg", import.meta.url);
const OUT_URL = new URL("../public/og.png", import.meta.url);

const backdrop =
  "data:image/png;base64," + (await readFile(BACKDROP_URL)).toString("base64");
const wordmark = (await readFile(WORDMARK_URL, "utf8"))
  .replace(/<title[^>]*>.*?<\/title>/, "")
  .replace("<svg ", '<svg class="wordmark" ');

const html = /* html */ `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      :root {
        --sans:
          "Inter", "Geist", -apple-system, "Nimbus Sans", "Liberation Sans",
          "Noto Sans", sans-serif;
      }

      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }

      html,
      body {
        width: ${WIDTH}px;
        height: ${HEIGHT}px;
        overflow: hidden;
        font-family: var(--sans);
        -webkit-font-smoothing: antialiased;
        text-rendering: geometricPrecision;
      }

      .canvas {
        position: relative;
        width: ${WIDTH}px;
        height: ${HEIGHT}px;
        overflow: hidden;
      }

      .photo {
        position: absolute;
        left: -28px;
        top: -58px;
        width: 1488px;
        height: 780px;
        display: block;
      }

      .lockup {
        position: absolute;
        z-index: 1;
        left: 68px;
        bottom: 60px;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
      }

      .wordmark {
        display: block;
        width: 420px;
        height: auto;
        margin-left: -4px;
        filter: drop-shadow(0 10px 30px rgb(0 0 0 / 0.75));
      }

      .tagline {
        margin-top: 22px;
        font-size: 27px;
        font-weight: 500;
        letter-spacing: -0.015em;
        color: rgb(242 240 240 / 0.9);
        text-shadow: 0 3px 20px rgb(0 0 0 / 0.85);
      }
    </style>
  </head>
  <body>
    <main class="canvas">
      <img class="photo" src="${backdrop}" alt="" />
      <div class="lockup">
        ${wordmark}
        <p class="tagline">Songs in a few lines of JavaScript.</p>
      </div>
    </main>
  </body>
</html>
`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--no-sandbox"],
});

try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: "load" });
  const png = await page.screenshot({ type: "png" });
  await writeFile(OUT_URL, png);
  console.log(`wrote public/og.png (${WIDTH}×${HEIGHT}, ${png.length} bytes)`);
} finally {
  await browser.close();
}
