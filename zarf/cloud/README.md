# Cloud Zarf package

This package mirrors the current `task deploy:cloud` flow by rendering the same
six cloud phase aggregators and deploying them in order with Zarf, with one
extra `databases` stage after the first phase:

- `infra-phase1`
- `databases`
- `infra-phase2`
- `infra-phase3`
- `monitoring`
- `opendefence`
- `opendefence-apps`

The `databases` stage has no phase folder. The cloud `opendefence` and
`opendefence-apps` aggregators include `k8s/_shared/deploy-stage-databases`,
which labels every CloudNativePG `Cluster` and `Database` and every `Namespace`
with `opendefence.fi/deploy-stage: databases`. The build task moves the labelled
objects out of those two rendered phases into `databases.yaml`, so the Postgres
clusters initialise while the later phases deploy. `task deploy:cloud` ignores
the label.

The tracked package definition lives in `zarf/cloud/zarf.template.yaml`. The
build task copies that template into `.build/zarf/cloud/zarf.yaml`, renders the
phase manifests, updates the generated image lists with `zarf dev find-images
--update`, and then creates the final package archive.

The package defines a deploy-time Zarf variable named `OPENDEFENCE_HOST`. Cloud
overlay resources reference `###ZARF_VAR_OPENDEFENCE_HOST###`, and Zarf
replaces that token during `zarf package deploy`. During package creation, the
task supplies a placeholder hostname to `zarf dev find-images` so image
discovery can run non-interactively without baking the real deploy-time host
into the package.

The package also defines `LETSENCRYPT_ENVIRONMENT` (`production` by default, or
`staging`), which selects the ACME `ClusterIssuer` that the cloud `public-tls`
and `mtls-tls` Certificates reference. `UI_THEME` (`default` by default)
selects the UI branding by picking the image variant. The rmui image reference
is templated by `UI_THEME`, so image discovery resolves only one variant. The
build reads that reference back from the rendered manifest and expands it for
every theme the `UI_THEME` pattern allows, since all of them must be in the
package for the variable to be switchable at deploy time.

The cloud phase entrypoints under `k8s/main/cloud/*` strip Helm ownership
metadata from rendered artifacts before Zarf packages them. The phase-1
infrastructure is rendered into multiple Zarf manifests so each generated Helm
release stays under Kubernetes' Secret size limit.

The task flag `ZARF_CONNECTED=true` builds the package for connected clusters.
It skips image discovery and removes all component `images` keys, so the
package embeds no images. Deploy it with `zarf package deploy --connected`: the
cluster needs no `zarf init` and pulls images directly from their original
registries.

## Versioning

Releases use CalVer in the form `YYYY.MM.patch` (zero-padded month,
e.g. `2026.06.1`). The version is the latest `vYYYY.MM.patch` git tag, and
[`scripts/calver.sh`](../../scripts/calver.sh) computes the next one: a patch bump
within the current UTC month, `YYYY.MM.0` in a new month.

Preview or compute versions locally:

```bash
task version:show                     # current version (latest release tag)
task version:preview                  # next version (patch bump for today)
task version:next-from -- 2026.06.3  # next version from an explicit value
```

The local default version comes from `metadata.version` in
`zarf/cloud/zarf.template.yaml`; CI overrides it with the release tag. Override
it locally with `ZARF_PACKAGE_VERSION`:

```bash
task zarf:package:cloud ZARF_PACKAGE_VERSION=2026.06.1
```

## Release pipeline

Releases are tag-driven and run entirely in CI:

1. A push to `main` triggers [`.github/workflows/tag.yml`](../../.github/workflows/tag.yml),
   which computes the next CalVer and pushes a `vYYYY.MM.patch` git tag.
2. `tag.yml` then dispatches [`.github/workflows/release.yml`](../../.github/workflows/release.yml)
   for the tag (a tag pushed with `GITHUB_TOKEN` does not trigger workflows itself),
   which validates the tag schema, builds the package at the tagged commit, and
   publishes two OCI artifacts per architecture (`amd64` and `arm64`) to GHCR:
   - `oci://ghcr.io/pvarki/opendefence-system/zarf-online-full/opendefence-cloud:<version>-<arch>` (no images embedded, deploy with `--connected`)
   - `oci://ghcr.io/pvarki/opendefence-system/zarf-offline-full/opendefence-cloud:<version>-<arch>` (full, all images embedded)
3. Each package is keyless-signed with the GitHub Actions OIDC token:
   `zarf package sign` embeds a signature in the package before it is
   published. A failed release can be re-run from the same tag using the
   workflow's `workflow_dispatch` input.
4. After both builds succeed, one GitHub Release lists all four OCI references
   and digests and includes both online archives as assets.

### Verify a release

Zarf 0.77.0 or newer verifies the embedded signature and the package checksums
in one command. It works on the OCI reference and on a downloaded
`.tar.zst`. When verifying an arm64 package on an amd64 machine, use the
`-arm64` tag and pass `--architecture arm64`.

```bash
zarf package verify \
  oci://ghcr.io/pvarki/opendefence-system/zarf-offline-full/opendefence-cloud:<version>-amd64 \
  --certificate-identity-regexp '^https://github.com/pvarki/opendefence-platform/\.github/workflows/release\.yml@refs/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The identity ends in `@refs/tags/v<version>` for a release dispatched by `tag.yml`
or built by a tag push, and in `@refs/heads/main` for one re-run by hand from
`main` through `workflow_dispatch`, so the
pattern stops at `@refs/`.

### Archive and recover upstream images

The [archive script](../../scripts/archive-upstream.sh) reads a signed offline
package and copies the upstream images and their signature and attestation
tags to private North Europe ACR. It skips `ghcr.io/pvarki/`. A separate
`archive/` path keeps the copies independent of pull-through cache rules.
The script checks every destination digest and prints the source, digest
and recovery tag as tab-separated fields. Save that inventory with the release.

Each release build archives its signed offline package's upstream images
before the GitHub release is created. The `upstream-archive` environment
allows only `main` and release tags. Its Azure identity can read and write
under `archive/` in North Europe. The workflow retains each inventory
as an Actions artifact. PR jobs have no archive grant.

To repeat manually, sign in with write access to the archive and specify
the expected signer. Use the actual version and workflow ref from the release.

```bash
az acr login --name arkidevcr
version=2026.12.8
export GITHUB_WORKFLOW_REF="pvarki/opendefence-platform/.github/workflows/release.yml@refs/tags/v$version"
for arch in amd64 arm64; do
  scripts/archive-upstream.sh "zarf-package-opendefence-cloud-$arch-$version.tar.zst" "$arch" \
    > "upstream-$version-$arch.tsv" || exit 1
done
```

If a vendor removes an image, sign in with read access. Look up the
original reference in the inventory and pull its exact manifest by digest.
This example restores the archived amd64 BusyBox image as an OCI layout.

```bash
registry=arkidevcr-f5eggaemh3b7fva6.azurecr.io
repo="$registry/archive/amd64/docker.io/library/busybox"
digest=sha256:60b3536cdae28c42a469bc8291dbedbf721fee7507b4ddb0f6e1b8a79e88e339
zarf tools registry pull --format=oci "$repo@$digest" ./busybox-oci
```

For a replacement registry use `zarf tools registry copy` with that
digest-pinned source. Restore each architecture separately. Each recovery
tag includes a digest suffix so an upstream tag change gets a new copy.

### Pull request packages

The [PR checks](../../.github/workflows/pull_request.yml) build online and offline
packages for each architecture from the PR head. This includes stacked PRs
from the same repository. Forks do not publish previews.
Once the tests and both builds pass, a separate job signs and publishes the
packages to the same GHCR paths. The package version
uses the next CalVer and PR number, for example `2026.12.8-pr176`. The online and
offline packages each get `2026.12.8-pr176-amd64` and `2026.12.8-pr176-arm64`.
No Git tag or GitHub Release is created.

Use the digest in the workflow summary to pin a build. A subsequent commit can
replace the tag. To verify a preview for PR #176, use
`--certificate-identity https://github.com/pvarki/opendefence-platform/.github/workflows/pull_request.yml@refs/pull/176/merge`
with the same OIDC issuer as above. Keep the release verification policy separate.

Merging into `main` removes the PR's preview tags across all CalVer versions in
both packages. Closing without merging leaves them in place. GitHub deletes whole
package versions, so cleanup skips versions shared with other tags.

## Prerequisites

- `kustomize`
- `zarf`
- Network access during `zarf package create` so remote manifests and Helm chart
  dependencies referenced by the cloud Kustomize bases can be resolved
- A target cluster that is already prepared for Zarf package deployment

## Build the package

Run:

```bash
task zarf:package:cloud
```

To build a connected package without embedded images instead:

```bash
task zarf:package:cloud ZARF_CONNECTED=true
```

The task writes generated files to:

- `.build/zarf/cloud/manifests/infra-phase1/*.yaml`
- `.build/zarf/cloud/manifests/databases.yaml`
- `.build/zarf/cloud/manifests/infra-phase2.yaml`
- `.build/zarf/cloud/manifests/infra-phase3.yaml`
- `.build/zarf/cloud/manifests/monitoring.yaml`
- `.build/zarf/cloud/manifests/opendefence.yaml`
- `.build/zarf/cloud/manifests/opendefence-apps.yaml`
- `.build/zarf/cloud/zarf.yaml`
- `$(git rev-parse --show-toplevel)/zarf-package-opendefence-cloud-<architecture>-<version>.tar.zst`

If you need a different OCI architecture than the default `amd64`, override it
at invocation time:

```bash
task zarf:package:cloud ZARF_ARCHITECTURE=arm64
```

## Deploy the package

`zarf package deploy` uses the current kube context. For the cloud environment,
point `KUBECONFIG` at `k3s-azure.yaml` when deploying the package artifact. You
can either let Zarf prompt for `OPENDEFENCE_HOST` or provide it explicitly:

```bash
KUBECONFIG={target_k8s_context} zarf package deploy \
  "$(git rev-parse --show-toplevel)/zarf-package-opendefence-cloud-<architecture>-<version>.tar.zst" \
  --set OPENDEFENCE_HOST=example.solution.dev.pvarki.fi \
  --confirm
```

To issue certificates from the Let's Encrypt staging environment instead of
production, also pass `--set LETSENCRYPT_ENVIRONMENT=staging`. This is useful
while iterating on a deployment.

You can also deploy the signed package straight from GHCR:

```bash
KUBECONFIG={target_k8s_context} zarf package deploy \
  oci://ghcr.io/pvarki/opendefence-system/zarf-offline-full/opendefence-cloud:<version>-amd64 \
  --set OPENDEFENCE_HOST=example.solution.dev.pvarki.fi \
  --confirm
```

The online package embeds no images, so deploy it in connected mode. The
cluster does not need `zarf init`, and it pulls images from their original
registries:

```bash
KUBECONFIG={target_k8s_context} zarf package deploy \
  oci://ghcr.io/pvarki/opendefence-system/zarf-online-full/opendefence-cloud:<version>-amd64 \
  --set OPENDEFENCE_HOST=example.solution.dev.pvarki.fi \
  --connected \
  --confirm
```

The deploy order matches the current phased cloud workflow:

1. `infra-phase1` deploys first and waits for the CNPG, cert-manager,
   external-secrets, and Reloader controllers.
2. `databases` creates the namespaces and the CloudNativePG clusters and
   databases of the platform and the apps. It waits for nothing, so the
   databases initialise while the next phases deploy.
3. `infra-phase2` deploys next, applies the cloud `ClusterIssuer` resources, and
   waits for `trust-manager`.
4. `infra-phase3` deploys the PKI and Linkerd. It waits for the Linkerd
   injector, identity, and destination so later pods join the mesh on creation.
5. `monitoring` deploys Grafana, Loki, Alloy, and Prometheus into the
   `monitoring` namespace.
6. `opendefence` deploys Traefik and `opendefence-system`, and waits for the
   `public-tls` and `mtls-tls` certificates, `rmapi`, and `keycloak`.
7. `opendefence-apps` deploys the `app-*` integrations last.

## Talos on Azure

After a merge to main, the release workflow publishes both Zarf packages
and calls [the Talos image workflow](https://github.com/pvarki/talos-azure-base/blob/ea7dc83f29e05ca71051a8cc82106da8b0161e52/.github/workflows/publish.yml)
with the exact release and amd64 digests. The same workflow builds cached
previews for PRs from this repository and removes them on merge into main.
Preview versions are excluded from latest.

Use the private gallery ID in the job summary. The VHD caches the layers
from the verified offline package. Deploy the matching online package
with `--connected` and your site's settings. The gallery tags record the
source, Talos base and both package digests.

For a plain disk or to rebuild any published version, run **Publish Talos
VHDs** in `talos-azure-base`. The cached build defaults to the latest stable
platform release.
