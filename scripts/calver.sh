#!/usr/bin/env bash
# CalVer (YYYY.MM.patch) versions, read from the vYYYY.MM.patch git tags.
#
#   calver.sh current          latest released version; empty when there is no tag
#   calver.sh next [VERSION]   version after VERSION (default: the latest): the next
#                              patch within the current UTC month, YYYY.MM.0 in a new one
set -euo pipefail

pattern='^[0-9]{4}\.[0-9]{2}\.[0-9]+$'

latest() {
  git tag --list 'v*' --sort=-v:refname | { grep -E "^v${pattern#^}" || true; } | sed -n '1s/^v//p'
}

case "${1:-}" in
current)
  latest
  ;;
next)
  version="${2:-$(latest)}"
  month="$(date -u +%Y.%m)"
  if [ -z "$version" ]; then
    echo "${month}.0"
  elif ! printf '%s' "$version" | grep -Eq "$pattern"; then
    echo "Not a YYYY.MM.patch version: $version" >&2
    exit 1
  elif [ "${version%.*}" = "$month" ]; then
    echo "${month}.$((10#${version##*.} + 1))"
  else
    echo "${month}.0"
  fi
  ;;
*)
  echo "usage: $0 current | next [VERSION]" >&2
  exit 2
  ;;
esac
