import type { SongView as Score } from "./view.ts";

/**
 * Tape-deck transport display: two reels whose tape packs trade size with
 * progress and spin at constant tape speed while playing, four beat ticks
 * and a hundredths readout.
 */
const NS = "http://www.w3.org/2000/svg";
const OUTER = 46,
  HUB = 20,
  PACK_MAX = 41,
  // Tape speed in reel units per second; smaller packs turn faster.
  TAPE = 120;

const svg = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

class Reel {
  readonly el: SVGSVGElement;
  private pack: SVGCircleElement;
  private spoke: SVGLineElement;
  private hub: SVGGElement;
  private angle: number;
  radius = PACK_MAX;

  constructor(start: number) {
    this.angle = start;
    this.el = svg("svg", {
      viewBox: "-50 -50 100 100",
      class: "reel",
      "aria-hidden": "true",
    });
    this.pack = svg("circle", { class: "reel-pack", r: PACK_MAX });
    this.spoke = svg("line", { class: "reel-spoke" });
    this.hub = svg("g", { class: "reel-hub" });
    this.hub.append(
      this.spoke,
      svg("circle", { class: "reel-face", r: HUB }),
      svg("circle", { class: "reel-core", r: 11 }),
      ...[0, 120, 240].map((a) =>
        svg("line", {
          class: "reel-notch",
          x1: 0,
          y1: -10,
          x2: 0,
          y2: -14,
          transform: `rotate(${a})`,
        }),
      ),
      svg("circle", { class: "reel-pin", r: 2.6 }),
    );
    this.el.append(
      svg("circle", { class: "reel-rim", r: OUTER }),
      this.pack,
      this.hub,
    );
    this.setPack(PACK_MAX);
  }

  setPack(radius: number) {
    this.radius = radius;
    this.pack.setAttribute("r", radius.toFixed(2));
    this.spoke.setAttribute("y1", (-radius).toFixed(2));
    this.spoke.setAttribute("y2", radius.toFixed(2));
  }

  turn(seconds: number) {
    this.angle = (this.angle + (TAPE / this.radius) * seconds * 57.3) % 360;
    this.hub.setAttribute("transform", `rotate(${this.angle.toFixed(1)})`);
  }
}

export class TapeTransport {
  private reels: [Reel, Reel];
  private ticks: HTMLElement[];
  private score: Score | undefined;
  private last = 0;
  private beat = -2;

  constructor(
    host: { left: HTMLElement; right: HTMLElement; ticks: HTMLElement },
    private readouts: { bar: HTMLElement; frac: HTMLElement },
  ) {
    this.reels = [new Reel(0), new Reel(40)];
    host.left.append(this.reels[0].el);
    host.right.append(this.reels[1].el);
    this.ticks = Array.from({ length: 4 }, () => {
      const tick = document.createElement("i");
      host.ticks.append(tick);
      return tick;
    });
  }

  setScore(score: Score) {
    this.score = score;
    this.setPosition(undefined);
  }

  /** Undefined parks everything at the start with no current beat. */
  setPosition(position: number | undefined) {
    const score = this.score;
    if (!score) return;
    const now = performance.now(),
      dt = position === undefined ? 0 : Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const t = Math.max(0, position ?? 0),
      progress = Math.min(1, t / Math.max(0.001, score.seconds)),
      // Constant tape length: pack areas trade, so radii follow square roots.
      area = (r: number) => r * r - HUB * HUB,
      full = area(PACK_MAX),
      left = Math.sqrt(HUB * HUB + full * (1 - progress)),
      right = Math.sqrt(HUB * HUB + full * progress);
    this.reels[0].setPack(Math.max(HUB, left));
    this.reels[1].setPack(Math.max(HUB, right));
    if (dt) this.reels.forEach((reel) => reel.turn(dt));

    const barSeconds = score.seconds / Math.max(1, score.bars),
      bar = Math.min(score.bars - 1, Math.floor(t / barSeconds)),
      beat =
        position === undefined
          ? -1
          : Math.min(3, Math.floor(((t - bar * barSeconds) / barSeconds) * 4));
    if (beat !== this.beat) {
      this.ticks[this.beat]?.classList.remove("is-on");
      this.ticks[beat]?.classList.add("is-on");
      this.beat = beat;
      this.readouts.bar.textContent = `${String(bar + 1).padStart(2, "0")}.${Math.max(0, beat) + 1}`;
    }
    this.readouts.frac.textContent = `.${String(Math.floor((t % 1) * 100)).padStart(2, "0")}`;
  }
}
