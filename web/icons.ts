// Phosphor icons (phosphoricons.com, MIT), inlined at build time.
import arrowUUpLeft from "@phosphor-icons/core/regular/arrow-u-up-left.svg?raw";
import arrowUUpRight from "@phosphor-icons/core/regular/arrow-u-up-right.svg?raw";
import caretDown from "@phosphor-icons/core/regular/caret-down.svg?raw";
import circleNotch from "@phosphor-icons/core/regular/circle-notch.svg?raw";
import downloadSimple from "@phosphor-icons/core/regular/download-simple.svg?raw";
import githubLogo from "@phosphor-icons/core/regular/github-logo.svg?raw";
import heart from "@phosphor-icons/core/regular/heart.svg?raw";
import keyboard from "@phosphor-icons/core/regular/keyboard.svg?raw";
import linkSimple from "@phosphor-icons/core/regular/link-simple.svg?raw";
import sidebarSimple from "@phosphor-icons/core/regular/sidebar-simple.svg?raw";
import squaresFour from "@phosphor-icons/core/regular/squares-four.svg?raw";
import x from "@phosphor-icons/core/regular/x.svg?raw";
import pauseFill from "@phosphor-icons/core/fill/pause-fill.svg?raw";
import playFill from "@phosphor-icons/core/fill/play-fill.svg?raw";
import stopFill from "@phosphor-icons/core/fill/stop-fill.svg?raw";

/** Decorative inline SVG, with extra classes for styling. */
const ph = (svg: string, extra = "") =>
  svg.replace(
    "<svg ",
    `<svg class="ph${extra && ` ${extra}`}" aria-hidden="true" focusable="false" `,
  );

export const icons = {
  library: ph(squaresFour),
  caret: ph(caretDown, "library-caret"),
  shortcuts: ph(keyboard),
  credits: ph(heart),
  github: ph(githubLogo),
  link: ph(linkSimple),
  download: ph(downloadSimple),
  close: ph(x),
  undo: ph(arrowUUpLeft),
  redo: ph(arrowUUpRight),
  sidebar: ph(sidebarSimple),
  play: ph(playFill, "i-play"),
  pause: ph(pauseFill, "i-pause"),
  loading: ph(circleNotch, "i-load"),
  stop: ph(stopFill, "stop-icon"),
};
