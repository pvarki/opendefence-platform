#!/usr/bin/env bash
# Exercise the workflow's shell steps without signing, publishing or deleting anything.
set -euo pipefail
export PR=176 HEAD_SHA=abc123 VERSION=2026.12.8-pr176
export GITHUB_REPOSITORY=pvarki/opendefence-platform GITHUB_STEP_SUMMARY=/dev/null
export GITHUB_WORKFLOW_REF="$GITHUB_REPOSITORY/.github/workflows/pull_request.yml@refs/pull/$PR/merge"
workflow=.github/workflows/pull_request.yml
release=.github/workflows/release.yml
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export RUNNER_TEMP="$tmp" GITHUB_OUTPUT="$tmp/output"

gh() {
  case "$1 $2" in
    "api repos/$GITHUB_REPOSITORY/pulls/$PR")
      jq -nr --arg sha "${current_head:-$HEAD_SHA}" --arg state "${pr_state:-open}" \
        "{state: \$state, base: {ref: \"feat/parent\"}, head: {sha: \$sha}} | $4"
      ;;
    "api --paginate")
      jq -n '
        def version($id; $tags): {id:$id, metadata:{container:{tags:$tags}}};
        [version(1; ["2026.12.8-pr176-amd64"]), version(2; ["2026.12.8-amd64"]),
         version(3; ["2026.12.8-pr1760-amd64"]), version(4; [])],
        [version(5; ["2026.11.3-pr176-amd64"]), version(6; ["2026.12.8-pr176-amd64", "stable"]),
         version(7; ["other-pr176-amd64"]), version(8; ["2026.12.8-pr176-arm64"]),
         version(9; ["2026.12.8-pr176-arm"]), version(10; ["2026.12.8-arm64"])]'
      ;;
    "api --method") echo "$3 $4" ;;
    "release view") [[ "${EXISTING:-}" == yes ]] && cat previous.md ;;
    "release edit") [[ "$4" == --notes-file ]] && cp "$5" edited.md ;;
    "release create"|"release upload") echo "$2 $3 $4 $5" ;;
    *) echo "Unexpected command: gh $*" >&2; return 1 ;;
  esac
}

zarf() {
  case "$1 $2" in
    "package inspect") jq -n --arg arch "$6" '{metadata:{name:"opendefence-cloud",version:"2026.12.8-pr176",architecture:$arch}}' ;;
    "package sign") echo "$2 $3" ;;
    "package verify") echo "$2 $3 $6 $7" ;;
    "package publish")
      echo "$2 $3 $4 $5 $6"
      if [[ "$4" == *zarf-offline-full && "${fail_offline:-}" == once && ! -f "$RUNNER_TEMP/retried" ]]; then
        touch "$RUNNER_TEMP/retried"
        return 1
      fi
      [[ "${fail_offline:-}" != yes || "$4" != *zarf-offline-full ]] ;;
    "tools registry")
      case "$4" in
        *online*amd64) printf 'sha256:%064d\n' 1 ;;
        *offline*amd64) printf 'sha256:%064d\n' 2 ;;
        *online*arm64) printf 'sha256:%064d\n' 3 ;;
        *offline*arm64) printf 'sha256:%064d\n' 4 ;;
        *) return 1 ;;
      esac ;;
    *) echo "Unexpected command: zarf $*" >&2; return 1 ;;
  esac
}

sleep() { :; }
export -f gh zarf sleep
gate=$(yq -r '.jobs.zarf-version.if' "$workflow")
[[ "$gate" != *"base.ref"* && "$gate" == *"head.repo.id == github.event.repository.id"* ]] || exit 1
[[ $(yq -r '.jobs.cleanup.if' "$workflow") == *"base.ref == 'main'"* ]] || exit 1
[[ $(yq '.jobs.zarf.strategy.matrix.arch[]' "$workflow") == $'amd64\narm64' ]] || exit 1
[[ $(yq '.jobs.zarf.permissions.packages' "$workflow") == read ]] || exit 1
[[ $(yq '.jobs.publish.needs[]' "$workflow") == $'tests\nzarf-version\nzarf' ]] || exit 1
[[ $(yq '.on.pull_request.types[]' "$workflow") == $'opened\nsynchronize\nreopened\nclosed' ]] || exit 1
[[ $(yq '.jobs.packages.strategy.matrix.arch[]' "$release") == $'amd64\narm64' ]] || exit 1
for file in "$workflow" "$release"; do
  grep -Eq 'if zarf package publish .* --retries 1( |$)' "$file"
done
publish=$(yq -r '.jobs.publish.steps[] | select(.id == "preview") | .run' "$workflow")
[[ $(yq '.jobs.publish.steps[-1].if' "$workflow") == "steps.preview.outputs.complete == 'true'" ]] || exit 1
if fail_offline=yes bash -c "$publish" > "$tmp/failed"; then exit 1; fi
grep -q 'zarf-online-full' "$tmp/failed"
[[ $(grep -c 'zarf-offline-full' "$tmp/failed") == 3 ]] || exit 1
[[ ! -e "$tmp/preview.json" && ! -s "$GITHUB_OUTPUT" ]] || exit 1
fail_offline=once bash -c "$publish" > "$tmp/recovered"
[[ $(grep -c 'zarf-offline-full' "$tmp/recovered") == 3 ]] || exit 1
grep -Fxq 'complete=true' "$GITHUB_OUTPUT"
: > "$GITHUB_OUTPUT"
actual=$(bash -c "$publish")
expected=$(for arch in amd64 arm64; do
  for variant in online offline; do
    file="$tmp/packages/unsigned-$arch/$variant/zarf-package-opendefence-cloud-$arch-$VERSION.tar.zst"
    echo "sign $file"
    echo "verify $file --certificate-identity https://github.com/$GITHUB_WORKFLOW_REF"
    echo "publish $file oci://ghcr.io/pvarki/opendefence-system/zarf-$variant-full --tag $VERSION-$arch"
  done
done)
[[ "$actual" == "$expected" ]] || exit 1
grep -Fxq 'complete=true' "$GITHUB_OUTPUT"
grep -Fxq "online=$(printf 'sha256:%064d' 1)" "$GITHUB_OUTPUT"
grep -Fxq "offline=$(printf 'sha256:%064d' 2)" "$GITHUB_OUTPUT"
jq -e --arg head "$HEAD_SHA" --arg version "$VERSION" '
  .head == $head and .version == $version and
  ([.amd64_online, .amd64_offline, .arm64_online, .arm64_offline] ==
    [range(1;5) | "sha256:" + ("0" * 63) + tostring])
' "$tmp/preview.json" >/dev/null
: > "$GITHUB_OUTPUT"
stale=$(current_head=newer bash -c "$publish")
[[ "$stale" == *'Skipping publication.' ]] || exit 1
[[ $(pr_state=closed bash -c "$publish") == *'Skipping publication.' ]] || exit 1
if PR=177 bash -c "$publish"; then exit 1; fi
[[ ! -s "$GITHUB_OUTPUT" ]] || exit 1

cleanup=$(yq -r '.jobs.cleanup.steps[0].run' "$workflow")
actual=$(bash -c "$cleanup")
[[ "$actual" == 'DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-online-full%2Fopendefence-cloud/versions/1
DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-online-full%2Fopendefence-cloud/versions/5
DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-online-full%2Fopendefence-cloud/versions/8
DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-offline-full%2Fopendefence-cloud/versions/1
DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-offline-full%2Fopendefence-cloud/versions/5
DELETE orgs/pvarki/packages/container/opendefence-system%2Fzarf-offline-full%2Fopendefence-cloud/versions/8' ]] || exit 1

# The matrix produces two distinct online assets for a single release, including on re-runs.
export RELEASE_TAG=v2026.12.8
# Dispatch inputs with either spelling and pushes must share one queue.
group=$(yq '.concurrency.group' "$release")
[[ "$group" == *"startsWith(inputs.tag, 'refs/tags/') && inputs.tag || format('refs/tags/{0}', inputs.tag || github.ref_name)"* ]] || exit 1
[[ $(yq '.concurrency.queue' "$release") == max ]] || exit 1
metadata=$(yq -r '.jobs.packages.steps[] | select(.name == "Resolve release metadata") | .run' "$release")
create=$(yq -r '.jobs.release.steps[-1].run' "$release")
assets=()
for arch in amd64 arm64; do
  GITHUB_ENV="$tmp/env-$arch" ARCH="$arch" bash -c "$metadata"
  grep -Fxq "ZARF_OCI_TAG=2026.12.8-$arch" "$tmp/env-$arch"
  assets+=("online-$(sed -n 's/^ZARF_PACKAGE=//p' "$tmp/env-$arch")")
  ref="ghcr.io/pvarki/opendefence-system/zarf-online-full/opendefence-cloud"
  printf -- '- `%s:%s`\n  - digest: `%s@sha256:new-%s`\n' "$ref" "$arch" "$ref" "$arch" > "$tmp/$arch.md"
done
(
  cd "$tmp"
  export TMPDIR="$tmp"
  [[ $(bash -c "$create") == "create $RELEASE_TAG ${assets[*]}" ]] || exit 1
  {
    echo 'Operator preface'
    echo 'Signed OCI artifacts published to GHCR:'
    echo
    sed 's/new/old/g' amd64.md arm64.md
    echo
    echo 'Keep these release notes.'
  } > previous.md
  for tag in "$RELEASE_TAG" "refs/tags/$RELEASE_TAG"; do
    [[ $(EXISTING=yes RELEASE_TAG="$tag" bash -c "$create") == "upload $RELEASE_TAG ${assets[*]}" ]] || exit 1
    [[ $(grep -c 'sha256:new-' edited.md) == 2 && $(grep -c 'Signed OCI' edited.md) == 1 ]] || exit 1
    if grep -q 'sha256:old-' edited.md; then exit 1; fi
    grep -Fxq 'Operator preface' edited.md
    grep -Fxq 'Keep these release notes.' edited.md
    cp edited.md previous.md
  done
)
