#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [[ -x "$ROOT/.tools/cargo/bin/cargo" ]]; then
  export RUSTUP_HOME="$ROOT/.tools/rustup"
  export CARGO_HOME="$ROOT/.tools/cargo"
  export PATH="$CARGO_HOME/bin:$PATH"
fi
if ! command -v cc >/dev/null && [[ -x "$ROOT/.tools/zig/zig" ]]; then
  export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER="$ROOT/scripts/cc.sh"
fi
export CARGO_BUILD_JOBS=2
exec cargo "$@"
