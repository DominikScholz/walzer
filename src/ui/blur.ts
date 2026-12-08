/**
 * Progressive edge blur: a stack of backdrop-filter layers, each masked to
 * one band, with the radius doubling toward the edge, plus an optional fade
 * into the card color. Only the strip is blurred and the browser re-blurs
 * on its own as the content underneath scrolls or redraws, so no script runs
 * per frame. The overlay must sit above the content as a sibling: an
 * ancestor with opacity, filter or mask would cut off what it can see.
 */
type Edge = "top" | "bottom" | "left" | "right";

interface EdgeBlurOptions {
  /** CSS length of the strip, measured inward from the edge. */
  size: string;
  layers?: number;
  /** Blur radius in px at the edge. */
  max?: number;
  /** Opacity of the card-colored fade at the edge, 0 for none. */
  fade?: number;
}

const ACROSS: Record<Edge, [string, string]> = {
  top: ["left", "right"],
  bottom: ["left", "right"],
  left: ["top", "bottom"],
  right: ["top", "bottom"],
};

/** Builds the layers into a fresh `.edge-blur` element; the caller places it. */
function build(
  edge: Edge,
  { layers = 5, max = 12, fade = 0 }: EdgeBlurOptions,
) {
  const strip = document.createElement("div"),
    dir = `to ${edge}`,
    step = 100 / layers;
  strip.className = "edge-blur";
  strip.dataset.edge = edge;
  strip.setAttribute("aria-hidden", "true");
  for (let i = 0; i < layers; i++) {
    const radius = max / 2 ** (layers - 1 - i),
      // Each band ramps in, holds for one step and ramps out, overlapping its
      // neighbors; the last one holds to the edge.
      stops =
        i === layers - 1
          ? `transparent ${i * step}%, #000 ${(i + 1) * step}%`
          : `transparent ${i * step}%, #000 ${(i + 1) * step}%, #000 ${(i + 2) * step}%, transparent ${(i + 3) * step}%`,
      layer = document.createElement("i");
    layer.style.backdropFilter = `blur(${radius}px)`;
    layer.style.setProperty("-webkit-backdrop-filter", `blur(${radius}px)`);
    layer.style.maskImage = `linear-gradient(${dir}, ${stops})`;
    layer.style.setProperty(
      "-webkit-mask-image",
      `linear-gradient(${dir}, ${stops})`,
    );
    strip.append(layer);
  }
  // A plain gradient is cheaper than another mask on a solid card.
  if (fade) {
    const shade = document.createElement("i");
    shade.style.background = `linear-gradient(${dir}, transparent, color-mix(in srgb, var(--surface) ${fade * 100}%, transparent))`;
    strip.append(shade);
  }
  return strip;
}

/** Pins a blur strip to one edge of a positioned container. */
export function edgeBlur(
  host: HTMLElement,
  edge: Edge,
  options: EdgeBlurOptions,
) {
  const strip = build(edge, options),
    horizontal = edge === "top" || edge === "bottom";
  strip.style.setProperty(edge, "0");
  for (const side of ACROSS[edge]) strip.style.setProperty(side, "0");
  strip.style.setProperty(horizontal ? "height" : "width", options.size);
  host.append(strip);
  return strip;
}

/**
 * Blurs the top and bottom of a vertical scroller where content runs past
 * it. The strips stick to the scrollport and fade out at either end, so the
 * first and last items read sharp when scrolled fully.
 */
export function scrollBlur(scroller: HTMLElement, options: EdgeBlurOptions) {
  const top = build("top", options),
    bottom = build("bottom", options);
  for (const strip of [top, bottom]) {
    strip.classList.add("is-sticky");
    strip.style.height = options.size;
  }
  top.style.marginBottom = `calc(-1 * ${options.size})`;
  bottom.style.marginTop = `calc(-1 * ${options.size})`;
  scroller.prepend(top);
  scroller.append(bottom);
  // Sticky offsets count from inside the scroller's padding: pull the strips
  // out over it so they start at the visible edge.
  const pad = () => {
    const style = getComputedStyle(scroller);
    top.style.top = top.style.marginTop = `-${style.paddingTop}`;
    bottom.style.bottom = bottom.style.marginBottom = `-${style.paddingBottom}`;
  };
  const update = () => {
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    top.classList.toggle("is-on", scrollTop > 1);
    bottom.classList.toggle(
      "is-on",
      scrollTop + clientHeight < scrollHeight - 1,
    );
  };
  scroller.addEventListener("scroll", update, { passive: true });
  const resize = new ResizeObserver(() => {
    pad();
    update();
  });
  resize.observe(scroller);
  for (const child of scroller.children) resize.observe(child);
  pad();
  update();
}
