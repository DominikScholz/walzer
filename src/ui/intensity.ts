/**
 * Flat intensity slider: the native range input is the control; this keeps
 * its filled portion in sync and lays colored marks under the track where
 * gated layers enter. Double-click resets to the default.
 */
const DEFAULT = 70;
// Must match the thumb width in style.css so marks line up with thumb centers.
const THUMB = 14;

export interface Threshold {
  value: number;
  color: string;
  name: string;
}

export class IntensitySlider {
  constructor(
    private input: HTMLInputElement,
    private marks: HTMLElement,
  ) {
    input.addEventListener("dblclick", () => {
      input.value = String(DEFAULT);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  setValue(value: number) {
    const u = Math.max(0, Math.min(1, value));
    this.input.style.setProperty(
      "--fill",
      `calc(${THUMB / 2}px + ${u} * (100% - ${THUMB}px))`,
    );
  }

  /** Colored marks under the track where gated layers enter. */
  setThresholds(list: Threshold[]) {
    this.marks.replaceChildren(
      ...list.map(({ value, color, name }) => {
        const u = Math.max(0, Math.min(1, value)),
          mark = document.createElement("span");
        mark.className = "slider-mark";
        mark.style.left = `calc(${THUMB / 2}px + ${u} * (100% - ${THUMB}px))`;
        mark.style.setProperty("--mark", color);
        mark.title = `${name} (${Math.round(u * 100)}%)`;
        return mark;
      }),
    );
  }
}
