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

The package also defines `ACME_SERVER_URL` (Let's Encrypt production by
default), the ACME server that issues the cloud `public-tls` and `mtls-tls`
Certificates, and `ACME_EMAIL` (the ACME account contact, empty by default).
`UI_THEME` (`default` by default)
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

### Pull request packages

The [PR checks](../../.github/workflows/pull_request.yml) build online and offline
packages for each architecture from the PR head. This includes stacked PRs
from the same repository. Forks do not publish previews.
Once the tests and both builds pass, a separate job signs and publishes the
packages to the same GHCR paths. The package version
uses the next CalVer and PR number, for example `2026.12.8-pr176`. The online and
offline packages each get `2026.12.8-pr176-amd64` and `2026.12.8-pr176-arm64`.
No Git tag or GitHub Release is created.

After all four pushes succeed, the workflow saves `preview.json` as a run
artifact. It records the PR commit, version and all four package digests.
Use the artifact from a successful run for that commit to select a complete set.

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

For a test deployment, add `LETSENCRYPT_ENVIRONMENT=staging` to
`--set-variables`. Setting the exact
`ACME_SERVER_URL=https://acme-staging-v02.api.letsencrypt.org/directory`
also selects staging. Both options use the four
[Let's Encrypt staging roots](https://letsencrypt.org/docs/staging-environment/#root-cas)
packaged in `letsencrypt-staging.pem`. Omit `ACME_CA_BUNDLE` for staging.

Only staging deployments add these roots to product server trust and TAK
data packages. The ACME directory still uses public TLS. The client certificate
CA remains separate. Browsers and devices may still reject staging certificates.
Use a fresh deployment for production and keep staging TAK packages on test devices.

To use your own ACME server, set `ACME_SERVER_URL` to its directory URL. The
server must be able to reach port 80 of the deployment.

If the server's CA is not publicly trusted, put its root CAs in one PEM file
(`cat root*.pem > acme-roots.pem`) and add `ACME_CA_BUNDLE=acme-roots.pem` to
the set option. The deploy stops if the file holds anything but certificates.

ATAK replaces its trust store on import. Include the HTTPS root used for the
first download in the private CA bundle so later downloads still work. TAK
loads these extra roots from `takrmapi/templates/ca/server-ca.pem` alongside
the image's ISRG Root X1. The internal TAK and HTTPS chains remain separate inputs.

Whichever server you use, set `ACME_EMAIL` so it has a contact address for the
account. It is empty by default.

Two variables move the links that leave the deployment, for a network that
cannot reach the public sites. `DOCS_BASE_URL` (default
`https://docs.opendefence.fi`) is the start of the guide links the products
show. `DOWNLOADS_BASE_URL` (default
`https://arkipublic.blob.core.windows.net/ohjelmistot`) is where the product
UIs find client installers, such as WinTAK. Give both without a slash at the
end. The copy of the docs must have its pages at the same paths as the public
site.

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

A release from `main` requests cached AMD64 and ARM64 VHDs after publishing
the signed Zarf packages. Each build uses the online and offline digests for
its architecture. PRs publish packages only. Pushing a tag or rebuilding a
release skips the VHDs by default.

To build manually, run [Publish Talos VHDs](https://github.com/pvarki/talos-azure-base/actions/workflows/publish.yml)
in `talos-azure-base`. The defaults build both cached disks. Set `architecture`
to `amd64` or `arm64` to build just one. Leave `platform_release` blank for
the latest stable release, enter a release such as `v2026.12.7`, or specify
a PR version such as `2026.12.9-pr181`. Previews require an open PR in this
repository. Wait for the PR workflow to publish all four packages for the
current commit. Talos reads their digests from that run's `preview.json`.
The gallery excludes previews from latest. A merge to `main` removes them.

Use the private gallery ID in the job summary. The VHD caches layers from
the verified offline package. Deploy the paired online package with
`--connected` and your site's settings. The gallery tags record the source,
Talos base and both package digests.
