// A song played the way an app plays one: written as a module with the library's
// functions, started with play() from a click, its intensity driven by the app.
// In an app the import is `from "walzerjs"`; Walzer's public/engine/ folder is copied into
// the app's static files and `base` points at it. Samples come from Walzer's repository
// (AUDIO_URL) unless `audio` names another folder.

import { audioFolder } from "./audio.ts";
import {
  Player,
  chord,
  n,
  note,
  play,
  rev,
  s,
  setcpm,
  song,
} from "../src/index.ts";

// For the console (and the browser tests): walzer.play('kick: s("bd*4")', { base }).
Object.assign(window, { walzer: { play, Player } });

setcpm(132 / 4);

const changes = "<Em7 C^7 G^7 Dsus2>";
const pad = chord(changes)
  .voicing()
  .s("pad")
  .gain(0.065)
  .hpf(220)
  .lpf(1800)
  .room(0.3);
const pulse = n("0 7 4 7 0 7 3 7")
  .scale("E3:minor")
  .s("pluck")
  .gain(0.22)
  .clip(0.45);
const bass = note("<e2 c2 g1 d2>(2,4)").s("bass").gain(0.48).lpf(1100);
const kick = s("bd ~ bd ~").gain(0.56);
const snare = s("~ sd ~ [sd sd]").gain(0.27).room(0.1);
const lead = n("7 [9 11] 12 ~ 11 9 [7 6] 4")
  .scale("E4:minor")
  .s("sine")
  .fm(1.8)
  .gain(0.11)
  .lastOf(4, rev);

const encounter = song(
  { title: "Into the encounter", seed: 31 },
  { pad, pulse, 0.25: { bass }, 0.45: { kick, snare }, 0.75: { lead } },
);

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const button = $<HTMLButtonElement>("play"),
  slider = $<HTMLInputElement>("intensity"),
  status = $("status");
let player: Player | undefined;
let frame = 0;

const show = () => {
  if (!player) return;
  const bar = Math.floor(player.position() * encounter.cps) + 1;
  status.textContent = `Playing · bar ${bar} · loop ${player.loops() + 1}`;
  frame = requestAnimationFrame(show);
};

button.onclick = async () => {
  if (player) {
    player.dispose();
    player = undefined;
    cancelAnimationFrame(frame);
    button.textContent = "Play";
    button.setAttribute("aria-pressed", "false");
    status.textContent = "Stopped";
    return;
  }
  button.disabled = true;
  try {
    player = await play(encounter, {
      base: import.meta.env.BASE_URL,
      audio: audioFolder,
      intensity: Number(slider.value),
      onProgress: (p) =>
        (status.textContent = `Loading samples… ${p.done}/${p.total}`),
    });
    (window as typeof window & { player?: Player }).player = player;
    button.textContent = "Stop";
    button.setAttribute("aria-pressed", "true");
    show();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    button.disabled = false;
  }
};

slider.oninput = () => {
  const value = Number(slider.value);
  $("level").textContent = value.toFixed(2);
  player?.setIntensity(value);
};
