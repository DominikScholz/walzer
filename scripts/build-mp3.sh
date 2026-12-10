#!/usr/bin/env bash
# The MP3 decoder of the Node scripts (native/mp3): `npm run render -- --fetch-samples` decodes
# soundfont zones with it. The browser decodes MP3 itself and never loads this file.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/cargo.sh build --profile wasm -p walzer-mp3 --lib --target wasm32-unknown-unknown -j 2
cp target/wasm32-unknown-unknown/wasm/walzer_mp3.wasm scripts/mp3.wasm
