#!/usr/bin/env bash
set -euo pipefail

if ! command -v az >/dev/null; then
  export UV_TOOL_BIN_DIR="$RUNNER_TEMP/azure-bin"
  uv tool install --python 3.12 --prerelease=allow azure-cli==2.94.0
  echo "$UV_TOOL_BIN_DIR" >> "$GITHUB_PATH"
fi
