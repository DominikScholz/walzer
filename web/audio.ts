// Where the editor and the embed page fetch the bundled samples. VITE_WALZER_AUDIO:
// unset → the dev server's own public/audio/, and in a production build Walzer's
// repository (src/backends/audio-url.ts), which then leaves them out of dist/;
// "local" → shipped with the build; any URL → that folder.
import { AUDIO_URL } from "../src/backends/audio-url.ts";

const setting = import.meta.env.VITE_WALZER_AUDIO as string | undefined;

export const audioFolder =
  setting === "local" || (!setting && import.meta.env.DEV)
    ? `${import.meta.env.BASE_URL}audio/`
    : setting || AUDIO_URL;
