#!/usr/bin/env bash
# Archive exactly the upstream manifests that shipped in the signed package.
set -euo pipefail

package=$1
arch=$2
case "$arch" in amd64|arm64) ;; *) exit 2 ;; esac
registry=arkidevcr-f5eggaemh3b7fva6.azurecr.io
zarf package verify "$package" --architecture "$arch" \
  --certificate-identity "https://github.com/$GITHUB_WORKFLOW_REF" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com >&2

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar -xf "$package" -C "$work" images zarf.yaml
[[ $(yq -r '.metadata.architecture' "$work/zarf.yaml") == "$arch" ]] || exit 1
layout="$work/images"
single="$work/single"
mkdir "$single"
cp "$layout/oci-layout" "$single/"
ln -s "$layout/blobs" "$single/blobs"

# Keep signature and attestation tags alongside the runnable images.
jq -er '
  .manifests[] |
  .annotations["org.opencontainers.image.base.name"] as $ref |
  select($ref != null and ($ref | startswith("ghcr.io/pvarki/") | not)) |
  [$ref, .digest] | @tsv
' "$layout/index.json" > "$single/refs"

while IFS=$'\t' read -r ref digest; do
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
  [[ $ref =~ ^[a-z0-9.-]+/[a-z0-9._/-]+:[a-zA-Z0-9_.-]+(@sha256:[0-9a-f]{64})?$ ]] || {
    echo "Unexpected upstream image reference $ref" >&2
    exit 1
  }
  # A tag can move upstream. Each new digest gets a separate recovery tag.
  tagged=${ref%%@*}
  tag=${tagged##*:}
  target="$registry/archive/$arch/${tagged%:*}:${tag:0:111}-${digest:7:16}"
  jq -e --arg ref "$ref" '
    .manifests |= map(select(.annotations["org.opencontainers.image.base.name"] == $ref)) |
    select((.manifests | length) == 1)
  ' "$layout/index.json" > "$single/index.json"
  zarf tools registry push "$single" "$target" >&2
  [[ $(zarf tools registry digest "$target") == "$digest" ]] || {
    echo "Archive digest mismatch for $ref" >&2
    exit 1
  }
  printf '%s\t%s\t%s\n' "$ref" "$digest" "$target"
done < "$single/refs"
