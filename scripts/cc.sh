#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export ZIG_GLOBAL_CACHE_DIR="$ROOT/.cache/zig"
exec "$ROOT/.tools/zig/zig" cc "$@"
