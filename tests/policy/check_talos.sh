#!/usr/bin/env bash
# The main-branch tagger dispatches release.yml. Wait for the release before starting the VHD.
set -euo pipefail
pr=.github/workflows/pull_request.yml
release=.github/workflows/release.yml
tag=.github/workflows/tag.yml
[[ $(yq '.on.push.branches[]' "$tag") == main ]] || exit 1
[[ $(yq '.jobs.tag.steps[-1].run' "$tag") == *"gh workflow run release.yml --ref \"\$new_tag\" -f tag=\"\$new_tag\" -f build_talos=true"* ]] || exit 1
[[ $(yq '.on.workflow_dispatch.inputs.build_talos.default' "$release") == false ]] || exit 1
gate=$(yq '.jobs.talos.if' "$release")
[[ "$gate" == *"github.event_name == 'workflow_dispatch' && inputs.build_talos"* ]] || exit 1
[[ "$gate" == *"github.ref_type == 'tag' && github.ref_name == inputs.tag"* ]] || exit 1

workflow=$(yq '.jobs.talos.uses' "$release")
[[ "$workflow" =~ ^pvarki/talos-azure-base/[.]github/workflows/publish[.]yml@[0-9a-f]{40}$ ]] || exit 1
[[ $(yq '.jobs | to_entries[] | select(.value.uses // "" | test("^pvarki/talos-azure-base/")) | .key' "$pr") == cleanup-talos ]] || exit 1
[[ $(yq '.jobs.cleanup-talos.uses' "$pr") == "$workflow" ]] || exit 1
[[ $(yq '.jobs.cleanup-talos.if == .jobs.cleanup.if' "$pr") == true ]] || exit 1
[[ $(yq '.jobs.talos.needs' "$release") == release ]] || exit 1
[[ $(yq '.jobs.release.outputs.version' "$release") == "\${{ steps.images.outputs.version }}" ]] || exit 1
[[ $(yq '.jobs.talos.with.platform_release' "$release") == "\${{ needs.release.outputs.version }}" ]] || exit 1
for key in amd64_offline amd64_online arm64_offline arm64_online; do
  [[ $(yq ".jobs.release.outputs.$key" "$release") == "\${{ steps.images.outputs.$key }}" ]] || exit 1
  [[ $(yq ".jobs.talos.with.$key" "$release") == "\${{ needs.release.outputs.$key }}" ]] || exit 1
done

record=$(yq '.jobs.release.steps[] | select(.id == "images") | .run' "$release")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export RELEASE_TAG=v2026.12.8 GITHUB_OUTPUT="$tmp/out"
if bash -c "$record" 2>/dev/null; then exit 1; fi
printf 'sha256:%064d\n' 1 > amd64-offline.digest
printf 'sha256:%064d\n' 2 > amd64-online.digest
if bash -c "$record" 2>/dev/null; then exit 1; fi
printf 'sha256:%064d\n' 3 > arm64-offline.digest
echo invalid > arm64-online.digest
if bash -c "$record" 2>/dev/null; then exit 1; fi
printf 'sha256:%064d\n' 4 > arm64-online.digest
: > "$GITHUB_OUTPUT"
bash -c "$record"
[[ $(cat "$GITHUB_OUTPUT") == "version=2026.12.8
amd64_offline=$(cat amd64-offline.digest)
amd64_online=$(cat amd64-online.digest)
arm64_offline=$(cat arm64-offline.digest)
arm64_online=$(cat arm64-online.digest)" ]] || exit 1
