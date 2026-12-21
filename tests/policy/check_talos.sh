#!/usr/bin/env bash
# The main-branch tagger dispatches release.yml. Wait for the release before starting the VHD.
set -euo pipefail
pr=.github/workflows/pull_request.yml
release=.github/workflows/release.yml
workflow=$(yq '.jobs.talos.uses' "$pr")
[[ "$workflow" =~ ^pvarki/talos-azure-base/[.]github/workflows/publish[.]yml@[0-9a-f]{40}$ ]] || exit 1
[[ $(yq '.jobs.cleanup-talos.uses' "$pr") == "$workflow" ]] || exit 1
[[ $(yq '.jobs.cleanup-talos.if == .jobs.cleanup.if' "$pr") == true ]] || exit 1
[[ $(yq '.jobs.talos.uses' "$release") == "$workflow" ]] || exit 1
[[ $(yq '.jobs.talos.needs' "$release") == release ]] || exit 1
for variant in online offline; do
  [[ $(yq ".jobs.talos.with.${variant}_digest" "$release") == "\${{ needs.release.outputs.$variant }}" ]] || exit 1
  [[ $(yq ".jobs.talos.with.${variant}_digest" "$pr") == "\${{ needs.publish.outputs.$variant }}" ]] || exit 1
done

record=$(yq '.jobs.release.steps[] | select(.id == "images") | .run' "$release")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export RELEASE_TAG=v2026.12.8 GITHUB_OUTPUT="$tmp/out"
if bash -c "$record" 2>/dev/null; then exit 1; fi
printf 'sha256:%064d\n' 1 > amd64-offline.digest
printf 'sha256:%064d\n' 2 > amd64-online.digest
: > "$GITHUB_OUTPUT"
bash -c "$record"
[[ $(cat "$GITHUB_OUTPUT") == "version=2026.12.8
offline=$(cat amd64-offline.digest)
online=$(cat amd64-online.digest)" ]] || exit 1
