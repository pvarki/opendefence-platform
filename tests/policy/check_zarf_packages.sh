#!/usr/bin/env bash
# Exercise the workflow's shell steps without signing, publishing or deleting anything.
set -euo pipefail
release=.github/workflows/release.yml

gh() {
  case "$1 $2" in
    "release view") [[ "${EXISTING:-}" == yes ]] ;;
    "release create"|"release upload") echo "$2 $3 $4 $5" ;;
    *) echo "Unexpected command: gh $*" >&2; return 1 ;;
  esac
}

export -f gh
[[ $(yq '.jobs.packages.strategy.matrix.arch[]' "$release") == $'amd64\narm64' ]]

# The matrix produces two distinct online assets for a single release, including on re-runs.
export RELEASE_TAG=v2026.12.8
metadata=$(yq -r '.jobs.packages.steps[] | select(.name == "Resolve release metadata") | .run' "$release")
create=$(yq -r '.jobs.release.steps[-1].run' "$release")
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
assets=()
for arch in amd64 arm64; do
  GITHUB_ENV="$tmp/env-$arch" ARCH="$arch" bash -c "$metadata"
  grep -Fxq "ZARF_OCI_TAG=2026.12.8-$arch" "$tmp/env-$arch"
  assets+=("online-$(sed -n 's/^ZARF_PACKAGE=//p' "$tmp/env-$arch")")
  touch "$tmp/$arch.md"
done
(
  cd "$tmp"
  export TMPDIR="$tmp"
  [[ $(bash -c "$create") == "create $RELEASE_TAG ${assets[*]}" ]]
  [[ $(EXISTING=yes bash -c "$create") == "upload $RELEASE_TAG ${assets[*]}" ]]
)
