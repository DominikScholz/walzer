// The library's player (src/player.ts) on a page that uses it as an app would (embed.html).
import { test, expect, type Page } from "@playwright/test";
import { meterAudio, peak } from "./helpers.ts";

type Walzer = typeof import("../../src/index.ts");
type Win = typeof window & {
  walzer: Pick<Walzer, "play" | "Player">;
  player?: InstanceType<Walzer["Player"]>;
};

test.beforeEach(({ page }) => meterAudio(page));

const playing = (page: Page) =>
  expect(page.locator("#status")).toContainText("Playing", { timeout: 20000 });

test("play() and Player drive a song from an app's page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("./embed.html");

  await test.step("play() starts a song module and the app drives its intensity", async () => {
    await page.locator("#play").click();
    await playing(page);
    await expect.poll(() => peak(page)).toBeGreaterThan(0.001);
    expect(
      await page.evaluate(() => {
        const p = (window as Win).player!;
        return { missing: p.missing, warnings: p.warnings, level: p.intensity };
      }),
    ).toEqual({ missing: [], warnings: [], level: 0.3 });

    // The position follows the engine.
    await expect
      .poll(() => page.evaluate(() => (window as Win).player!.position()))
      .toBeGreaterThan(0.3);

    await page.locator("#intensity").fill("0.9");
    await expect
      .poll(() => page.evaluate(() => (window as Win).player!.intensity))
      .toBe(0.9);

    await page.locator("#play").click();
    await expect(page.locator("#status")).toHaveText("Stopped");
    await expect.poll(() => peak(page)).toBe(0);
  });

  await test.step("play() also takes code, and a Player can use the app's AudioContext", async () => {
    const result = await page.evaluate(async () => {
      const { walzer } = window as Win;
      const base = new URL("./", location.href).href;
      const context = new AudioContext();
      const player = new walzer.Player({ base, context, intensity: 1 });
      await player.load(
        `const kick = sound("bd*4");\nconst lead = note("c4 e4").sound("sine");\nexport default song({ bpm: 120 }, { kick, 0.5: { lead } });`,
      );
      await player.play();
      await new Promise((r) => setTimeout(r, 600));
      const position = player.position();
      player.dispose();
      const after = context.state;
      await context.close();
      let error = "";
      try {
        await walzer.play(`export default song({}, { kick: sound("bd" });`, {
          base,
        });
      } catch (e) {
        error = String(e);
      }
      return { position, after, error };
    });
    expect(result.position).toBeGreaterThan(0.2);
    expect(result.after).not.toBe("closed");
    expect(result.error).toMatch(/^EvaluationError: Line 1: /);
  });
  expect(errors).toEqual([]);
});
