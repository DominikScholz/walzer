# Walzer agent instructions

If you are an AI coding agent working in this repository, you must follow these rules at all times:

- **Never read or copy Strudel or Tidal Cycles source code** (including repositories, `node_modules` sources, or compiled files). Walzer's language is its own and does not aim to run their code; where you need to know how a notation symbol is commonly understood, use public documentation only.
- **Always reference the latest docs before writing or changing a song.** The notation inside the strings and the function names are experimental and subject to change: read [docs/API.md](docs/API.md) of the version you are working with, and do not rely on what you remember of this or any similar language.
- **Read [CONTRIBUTING.md](CONTRIBUTING.md) before making changes or opening a pull request** for the full licensing, audio/example, and testing rules.
- **Writing songs:** see [docs/API.md](docs/API.md) and render from the CLI with `npm run render -- examples/<song>.music.js --wasm`.
