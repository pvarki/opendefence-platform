#!/usr/bin/env bash
# No network or registry credentials required.
set -euo pipefail

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GITHUB_WORKFLOW_REF=pvarki/opendefence-platform/.github/workflows/release.yml@refs/tags/v2026.12.8
export digest=sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
mkdir -p "$tmp/images/blobs"
echo '{"imageLayoutVersion":"1.0.0"}' > "$tmp/images/oci-layout"
echo '{"metadata":{"architecture":"arm64"}}' > "$tmp/zarf.yaml"
cat > "$tmp/images/index.json" <<JSON
{"manifests":[
  {"digest":"$digest","annotations":{"org.opencontainers.image.base.name":"ghcr.io/pvarki/test:1"}},
  {"digest":"$digest","annotations":{"org.opencontainers.image.base.name":"docker.io/library/test:1.2"}},
  {"digest":"$digest","annotations":{"org.opencontainers.image.base.name":"docker.io/library/test:sha256-123.sig"}},
  {"digest":"$digest"}
]}
JSON
tar -cf "$tmp/package.tar" -C "$tmp" images zarf.yaml
zarf() {
  case "$1 $2 $3" in
    "package verify "*) [[ "$*" == *"https://github.com/$GITHUB_WORKFLOW_REF"* && -z ${bad_signature:-} ]] ;;
    "tools registry push") jq -e '.manifests | length == 1' "$4/index.json" >/dev/null ;;
    "tools registry digest") echo "${actual:-$digest}" ;;
    *) return 1 ;;
  esac
}
export -f zarf
archive() { scripts/archive-upstream.sh "$tmp/package.tar" "$1"; }
actual_targets=$(archive arm64 | cut -f3)
prefix=arkidevcr-f5eggaemh3b7fva6.azurecr.io/archive/arm64/docker.io/library/test
[[ "$actual_targets" == "$prefix:1.2-0123456789abcdef
$prefix:sha256-123.sig-0123456789abcdef" ]]
if archive amd64 >/dev/null; then exit 1; fi
if bad_signature=1 archive arm64 >/dev/null; then exit 1; fi
if actual=wrong archive arm64 >/dev/null 2>&1; then exit 1; fi
workflow=.github/workflows/release.yml
[[ $(yq '.jobs.packages.environment' "$workflow") == upstream-archive ]]
[[ $(yq '.jobs.packages.strategy.matrix.arch[]' "$workflow") == $'amd64\narm64' ]]
[[ $(yq '.jobs.packages.steps[].run // ""' "$workflow") == *'zarf package sign'*'scripts/archive-upstream.sh "$ZARF_PACKAGE" "$ARCH"'* ]]
if grep -q 'upstream-archive\|ARCHIVE_CLIENT_ID' .github/workflows/pull_request.yml; then exit 1; fi
