# Walzer agent instructions

If you are an AI coding agent working in this repository, you must follow these rules at all times:

- **Do not consult Strudel or Tidal Cycles at all.** Walzer is MIT-licensed and those projects are under the AGPL and GPL, so keep Walzer's code and design independent of them. Never read or copy their source code (including repositories, `node_modules` sources, or compiled files), documentation, tutorials, reference pages or example songs. Do not run them, compare output against them, or use black-box testing against them. Do not reproduce from memory how they implement or name things. Work from [docs/API.md](docs/API.md), Walzer's own code and tests, general music and audio knowledge, and first principles.
- **Always reference the latest docs before writing or changing a song.** The notation inside the strings and the function names are experimental and subject to change: read [docs/API.md](docs/API.md) of the version you are working with, and do not rely on what you remember of this or any similar language.
- **Read [CONTRIBUTING.md](CONTRIBUTING.md) before making changes or opening a pull request** for the full licensing, audio/example, and testing rules.
- **Writing songs:** see [docs/API.md](docs/API.md) and render from the CLI with `npm run render -- examples/<song>.music.js --wasm`.
- **Rhythms typed as ones and zeros:** see [the agent workflow](docs/API.md#reading-a-rhythm-typed-as-ones-and-zeros).
