// The hover help of sound controls: a drawing of what the control does, and sliders,
// handles and choices that rewrite its value in the code.
import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  code,
  hover,
  meterAudio,
  open,
  playing,
  songOf,
  write,
} from "./helpers.ts";

const CODE = `const lead = note("c4 e4").sound("sawtooth").adsr(.01, .2, .5, .3).lpf(800).pan(.3);
const bass = note("c2").sound("sine").gain(0.8).room(.2).velocity("1 .5");
export default song({ bpm: 240, bars: 1 }, { lead, bass });`;

/** Drags from the center of `from` by (dx, dy) in steps, and lets go. */
async function drag(page: Page, from: Locator, dx: number, dy: number) {
  const box = (await from.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++)
    await page.mouse.move(x + (dx * i) / 6, y + (dy * i) / 6);
  await page.mouse.up();
}
const knob = (help: Locator, name: string) =>
  help.locator(".cw-knob", { hasText: name });

test("a control's hover draws what it does and edits the code", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, CODE);

  // The envelope as written: a curve, and a slider for each part.
  let help = await hover(page, ".adsr", 0, 2);
  await expect(help.locator(".cw-graph .cw-line").first()).toBeVisible();
  await expect(help.locator(".cw-handle")).toHaveCount(3);
  await expect(knob(help, "Attack").locator(".cw-value")).toHaveText("10 ms");
  await expect(knob(help, "Decay").locator(".cw-value")).toHaveText("200 ms");
  await expect(knob(help, "Sustain").locator(".cw-value")).toHaveText("0.5");
  await expect(knob(help, "Release").locator(".cw-value")).toHaveText("300 ms");

  // A slider rewrites its part of the value; the keyboard works on it too.
  const sustain = knob(help, "Sustain").locator("input");
  await sustain.focus();
  await page.keyboard.press("Home");
  await expect.poll(() => code(page)).toContain("adsr(.01, .2, 0, .3)");
  await expect(knob(help, "Sustain").locator(".cw-value")).toHaveText("0");

  // Dragging a handle of the curve: the corner sets decay and sustain together. The
  // tooltip stays while the pointer is held, also far outside it, and the whole drag is
  // one undo step.
  const before = await code(page);
  const corner = (await help.locator(".cw-handle").nth(1).boundingBox())!;
  const x = corner.x + corner.width / 2,
    y = corner.y + corner.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y - 130);
  await page.mouse.move(x + 40, y - 260);
  await expect(help).toBeVisible();
  await expect.poll(() => code(page)).toMatch(/adsr\(\.01, \.\d+, 1, \.3\)/);
  await page.mouse.move(x + 40, y - 30);
  await page.mouse.up();
  await expect(help).toBeVisible();
  // Pointer moves arrive with the next frame: wait for the last one to be written.
  const shape = /adsr\(\.01, (\.\d+), (\.\d+), \.3\)/;
  await expect.poll(() => code(page)).toMatch(shape);
  const dragged = shape.exec(await code(page))!;
  expect(Number(dragged[1])).toBeGreaterThan(0.2);
  expect(Number(dragged[2])).toBeGreaterThan(0.1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => code(page)).toBe(before);

  // The value itself opens the same widget, in place of a one-step grid.
  help = await hover(page, ".01, .2", 0, 1);
  await expect(help.locator(".cw-graph")).toBeVisible();
  await expect(help.locator(".ph-grid")).toHaveCount(0);

  // A filter: its response, a handle on the cutoff, and controls the chain does not set
  // yet, which are added to the code when used.
  help = await hover(page, ".lpf", 0, 2);
  await expect(help).toContainText("Low-pass filter");
  await expect(knob(help, "Cutoff").locator(".cw-value")).toHaveText("800 Hz");
  await expect(knob(help, "Resonance")).toHaveClass(/cw-unset/);
  await help.getByRole("button", { name: "24db" }).click();
  await expect.poll(() => code(page)).toContain('.lpf(800).ftype("24db")');
  await expect(help.getByRole("button", { name: "24db" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await drag(page, help.locator(".cw-handle").first(), 60, -12);
  const written = /\.lpf\((\d+), ([\d.]+)\)/;
  await expect.poll(() => code(page)).toMatch(written);
  const filter = written.exec(await code(page))!;
  expect(Number(filter[1])).toBeGreaterThan(800);
  expect(Number(filter[2])).toBeGreaterThan(1);
  await expect(knob(help, "Resonance")).not.toHaveClass(/cw-unset/);

  // Other controls: a stereo position, a level in decibels, a reverb tail.
  help = await hover(page, ".pan", 0, 2);
  await expect(knob(help, "Position").locator(".cw-value")).toHaveText(
    "40% left",
  );
  help = await hover(page, ".gain", 0, 2);
  await expect(knob(help, "Level").locator(".cw-value")).toContainText("dB");
  help = await hover(page, ".room", 0, 2);
  await expect(help.locator(".cw-graph .cw-line")).toBeVisible();
  // A string of values is not one value to turn: no slider, the step grid as before.
  help = await hover(page, '"1 .5"', 0, 2);
  await expect(help.locator(".cw")).toHaveCount(0);
  await expect(help.locator(".ph-grid")).toBeVisible();
  expect(errors).toEqual([]);
});

/** Where character `offset` of the first `needle` is on screen. */
async function locate(page: Page, needle: string, offset = 0) {
  return page.evaluate(
    ([needle, offset]) => {
      const content = document.querySelector(".cm-content")!;
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let text = "";
      const nodes: [Text, number][] = [];
      for (let n; (n = walker.nextNode() as Text | null);) {
        nodes.push([n, text.length]);
        text += n.data;
      }
      const at = text.indexOf(needle) + offset;
      const [node, start] = nodes.filter(([, s]) => s <= at).at(-1)!;
      const range = document.createRange();
      range.setStart(node, at - start);
      range.setEnd(node, at - start + 1);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    },
    [needle, offset] as const,
  );
}

test("a synth sound shows its wave and can be swapped for another", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, CODE);
  let help = await hover(page, "sawtooth", 0, 3);
  await expect(help).toContainText("sawtooth synth");
  await expect(help.locator(".cw-graph .cw-line")).toBeVisible();
  await expect(help.getByRole("button", { name: "sawtooth" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The step grid of the string stays below the wave.
  await expect(help.locator(".ph-grid")).toBeVisible();
  // No pulse width for a sawtooth; choosing the pulse wave renames the sound and offers it.
  await expect(knob(help, "Width")).toHaveCount(0);
  await help.getByRole("button", { name: "pulse" }).click();
  await expect.poll(() => code(page)).toContain('.sound("pulse").adsr');
  await expect(help.getByRole("button", { name: "pulse" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const width = knob(help, "Width").locator("input");
  await width.focus();
  await page.keyboard.press("End");
  await expect.poll(() => code(page)).toContain('.sound("pulse").pw(1)');
  // The slider keeps the keyboard although the control was only just added.
  await page.keyboard.press("Home");
  await expect.poll(() => code(page)).toContain('.sound("pulse").pw(0)');
  // A sample has no wave to draw.
  await write(page, songOf(`drums: sound("bd sd")`));
  help = await hover(page, "bd", 0, 1);
  await expect(help.locator(".cw")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a click opens the help of a name or a control's value at once and keeps it", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, CODE);
  const help = page.locator(".pattern-help");
  const click = async (needle: string, offset: number) => {
    const point = await locate(page, needle, offset);
    await page.mouse.click(point.x, point.y);
  };
  await click(".lpf", 2);
  await expect(help).toContainText("Low-pass filter");
  await expect(help.locator(".cw-graph")).toBeVisible();
  // It stays when the pointer leaves, and while its controls are used.
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  await expect(help).toHaveCount(1);
  await help.getByRole("button", { name: "ladder" }).click();
  await expect.poll(() => code(page)).toContain('.ftype("ladder")');
  await expect(help).toHaveCount(1);
  // Escape closes it, also from inside the help (the pointer is moved off the code
  // first, where the closed help would uncover something else to hover).
  await page.mouse.move(5, 5);
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
  // A control's value opens too; a click on another place moves on.
  await click("800", 1);
  await expect(knob(help, "Cutoff").locator(".cw-value")).toHaveText("800 Hz");
  await click(".pan", 2);
  await expect(knob(help, "Position")).toBeVisible();
  await expect(help).toHaveCount(1);
  // Typing puts it away.
  await page.keyboard.type(" ");
  await expect(help).toHaveCount(0);
  await page.keyboard.press("Backspace");
  // A click into notes opens their help too, and still places the cursor there: the code
  // keeps the focus, and typing edits the notes and puts the help away.
  await click("c4 e4", 1);
  await expect(help).toContainText("Note c4: MIDI 60");
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.type("x");
  await expect(help).toHaveCount(0);
  await expect.poll(() => code(page)).toMatch(/note\("c(?:x4|4x) e4"\)/);
  expect(errors).toEqual([]);
});

test("a click into a notation string opens its help; selecting in it works as before", async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await write(page, songOf(`drums: sound("bd sd hh")`));
  const help = page.locator(".pattern-help");
  const at = (offset: number) => locate(page, "bd sd hh", offset);
  const selected = () => page.evaluate(() => String(getSelection()));
  // A drag selects without opening anything (the pointer then leaves the code, so no
  // hover help shows instead).
  const [bd, sd] = [await at(0), await at(4)];
  await page.mouse.move(bd.x, bd.y);
  await page.mouse.down();
  await page.mouse.move(sd.x, sd.y, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(5, 5);
  await expect.poll(selected).toMatch(/^b?d s$/);
  await page.waitForTimeout(500);
  await expect(help).toHaveCount(0);
  // A click opens the help at once; the code keeps the focus.
  const hh = await at(6);
  await page.mouse.click(hh.x, hh.y);
  await expect(help).toContainText('Sound "hh"');
  await expect(help.locator(".ph-step").first()).toBeVisible();
  await expect(page.locator(".cm-content")).toBeFocused();
  // A double-click selects the word and closes the help; typing replaces the word.
  await page.mouse.dblclick(hh.x, hh.y);
  await page.mouse.move(5, 5);
  await expect(help).toHaveCount(0);
  await page.keyboard.type("cp");
  await expect.poll(() => code(page)).toBe(songOf(`drums: sound("bd sd cp")`));
  expect(errors).toEqual([]);
});

test("turning a control while the song plays is heard from the next bar", async ({
  page,
}) => {
  const errors: string[] = [];
  await meterAudio(page);
  await open(page, errors);
  await write(page, CODE);
  await playing(page);
  const help = await hover(page, ".gain", 0, 2);
  const level = knob(help, "Level").locator("input");
  // Dragged well past the tooltip's edge: the slider keeps the pointer.
  await drag(page, level, -400, 60);
  await expect(help).toBeVisible();
  await expect.poll(() => code(page)).toContain(".gain(0)");
  await expect(page.locator("#compile-state")).toHaveText(/live from bar \d+/);
  await page.locator("#stop").click();
  expect(errors).toEqual([]);
});
