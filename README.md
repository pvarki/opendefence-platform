# OpenDefence Platform (alpha)

This repository converts
[docker-rasenmaeher-integration](https://github.com/pvarki/docker-rasenmaeher-integration)
into a Kubernetes-compatible deployment using
[Kustomize](https://kustomize.io/).

Each application is split into `base/` and `overlays/<env>/` folders.
`base/` contains essential, environment-agnostic configuration. Overlays
override environment-specific parts: image registries, pull secrets,
hostnames, certificates, and ingress.

Naming is kept consistent across the repo: integration folders use an
`app-` prefix, manifests are named `<name>.<kind>.yaml`, only
namespaces carry an `app-`/`opendefence-` prefix.

## Getting Started

This project uses [Taskfile](https://taskfile.dev/) to manage common
development tasks and [mise](https://mise.jdx.dev/) for tool version
management.

### Prerequisites

- [Docker](https://docs.docker.com/engine/install/) - runs the kind nodes and the UI test image
- [kind](https://kind.sigs.k8s.io/) - Kubernetes in Docker
- [kubectl](https://kubernetes.io/docs/tasks/tools/) - Kubernetes CLI
- [mise](https://mise.jdx.dev/getting-started.html) - Tool version manager (recommended)

> **Note:** Once you have mise installed, it will automatically use the
> correct version of every tool when you enter the project directory. Run
> `mise install` to install all required tools and `mise trust` to trust
> local configuration. To use the tools, run `eval "$(mise activate <SHELL>)"`,
> `<SHELL>` being your active shell such as bash, zsh etc.

### Quick Start

```bash
task up        # start the shared registries, create a kind cluster and deploy all resources
task down      # delete the cluster, keep the registries and their cached images
task reset     # delete the cluster and the registries
task status    # show the cluster and the registries
task           # list all available tasks
```

### Shared registries

The local dev cluster uses local registries. The registries and the tasks that create the cluster are configured in the `opendefence/base` repository.

With `CI=true`, `task up` skips the registries and the nodes pull images straight from the upstream registries.

## First admin

A fresh deployment has no users. Get a single-use login code:

```bash
kubectl exec -n opendefence-system deployment/rmapi -c rmapi -- rasenmaeher_api addcode
```

Or use a script to import an admin certificate straight into a Firefox profile:

```bash
scripts/setup-firefox.sh --list             # list profiles
scripts/setup-firefox.sh <callsign>         # pick one, import, open the UI
scripts/setup-firefox.sh -p <id> <callsign> # skip the prompt, use that profile
scripts/setup-firefox.sh --clear[=NAME]     # remove OpenDefence certificates, or one deployment's
```

### DNS

The `*.localmaeher.dev.pvarki.fi` names resolve to `127.0.0.1`. When developing a
product whose hostname is not in DNS yet, add it to `/etc/hosts`:

```text
127.0.0.1   <product>.localmaeher.dev.pvarki.fi
```

Current domains and ports in use: [`docs/endpoints.md`](docs/endpoints.md).

## Grafana

The admin password is generated at deploy time. Log in as `admin` at
`https://grafana.<domain>` with:

```bash
kubectl get secret -n monitoring grafana-admin-password -o jsonpath='{.data.password}' | base64 -d
```

## Service mesh

Internal service-to-service communication is secured with
[Linkerd](https://linkerd.io/) mTLS. The viz extension is deployed with the
monitoring phase; `linkerd viz dashboard` opens a web UI with information
about the mesh.

## Cloud packaging

Build a Zarf package from the cloud overlays and deploy it to an external
cluster:

```bash
task zarf:package:cloud
KUBECONFIG=k3s-azure.yaml zarf package deploy \
  zarf-package-opendefence-cloud-amd64-<version>.tar.zst \
  --set OPENDEFENCE_HOST=example.dev.pvarki.fi --confirm
```

See [`zarf/cloud/README.md`](zarf/cloud/README.md) for build details, and
[`docs/endpoints.md`](docs/endpoints.md) for the domains and ports the deployment
uses.

## Versioning and releases

Releases use CalVer `YYYY.MM.patch` (e.g. `2026.06.1`). Tags drive the releases:

- A push to `main` auto-creates a `vYYYY.MM.patch` git tag
  ([`.github/workflows/tag.yml`](.github/workflows/tag.yml)).
- The same workflow then dispatches the release workflow
  ([`.github/workflows/release.yml`](.github/workflows/release.yml)), which builds
  the cloud package and publishes signed online and offline OCI artifacts
  to GHCR. No version bump commits are created.

Verify a release before deploying it (needs Zarf 0.77.0 or newer):

```bash
zarf package verify \
  oci://ghcr.io/pvarki/opendefence-system/zarf-offline-full/opendefence-cloud:<version>-amd64 \
  --certificate-identity-regexp '^https://github.com/pvarki/opendefence-platform/\.github/workflows/release\.yml@refs/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

[`zarf/cloud/README.md`](zarf/cloud/README.md#verify-a-release) explains the
identity pattern.

Inspect versions locally:

```bash
task version:show       # current version (latest release tag)
task version:preview    # next version (patch bump for today)
```

## Linting

Pre-commit hooks run via [prek](https://github.com/j178/prek) (installed
by `mise`).

```bash
task lint     # run all hooks against every file
prek install  # install the git hooks locally
```

## Testing

Python API tests live in `tests/api/` and are managed with `uv`. Run them
against a fresh cluster. They first run `test:setup`, which extracts required
variables for tests.

Traefik plugin unit tests live next to each plugin in
`k8s/traefik/base/plugins/`. `task test:go` fails below
75% coverage per plugin.

Playwright UI tests live in `tests/ui/` and run in a container built from
`tests/ui/Dockerfile`. To work on the suite itself, install its dependencies
with `pnpm -C tests/ui install`.

```bash
task test              # Run all tests
task test:api          # Python API tests only
task test:go           # Traefik plugin tests only
task test:ui           # Playwright UI tests only
task test:api -- -k invite_code -v   # args after -- go to pytest
task test:ui -- --project chromium   # args after -- go to playwright
```

The screenshot specs are excluded unless `SCREENSHOTS=1` is set:
`SCREENSHOTS=1 task test:ui` captures authenticated and unauthenticated pages in English,
Finnish and Swedish to `tests/ui/results/screenshots/`.

## Local development with DevSpace

[DevSpace](https://www.devspace.sh/) live-edits a deployed service against the
running cluster: `devspace dev` swaps in a local `dev` image and syncs your
source into the pod. Each repo needs its own `devspace.yaml`.

Install the CLI globally with mise — it's needed in every repo:

```bash
mise use -g devspace
```

Bring the cluster up here, then run DevSpace from the cloned repo:

```bash
task up

cd path/to/repo
devspace dev         # replace with dev container
devspace reset pods  # restore original containers
```

Agent contributors: see [`AGENTS.md`](AGENTS.md) for the full working
contract under `k8s/`.
