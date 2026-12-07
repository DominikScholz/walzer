// Where the bundled samples are served from, like the reference's sample packs: Walzer's own
// repository, at a commit, so a URL always means the same bytes. The library and the
// editor's production build fetch them from here instead of shipping them; the files stay
// in the repository at public/audio/. `node scripts/pin-audio.mjs` moves the pin after
// samples change (and are pushed); tests/audio-url.test.ts checks the pin holds every file.
//
// The repository must be public for these URLs to answer; until then, serve the samples
// with the app (`audio` option, or VITE_WALZER_AUDIO=local for the editor).

/** The commit whose public/audio/ holds every bundled sample the index names. */
export const AUDIO_REVISION = "3038748c7a2b2372b4e74e58d80c2e5ce752db6b";

export const AUDIO_REPOSITORY = "DominikScholz/walzer";

/** Folder URL of the bundled samples (ends with "/"). */
export const AUDIO_URL = `https://raw.githubusercontent.com/${AUDIO_REPOSITORY}/${AUDIO_REVISION}/public/audio/`;
