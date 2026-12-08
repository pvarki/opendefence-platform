# OpenDefence Platform

OpenDefence is an FDF-serving national defence open-source project that aims to offer multi-domain-operation-capable C2 services to soldiers in an easy and interoperable way.

The cornerstone of the project is Deploy App, which accepts product integrations, defines how to spin up servers with them, and lets soldiers easily use them. This repository bundles each individual
product with the Deploy App into single air-gap compatible release.

## Background

This is the continuation of previous Docker compose -based platform at
[docker-rasenmaeher-integration](https://github.com/pvarki/docker-rasenmaeher-integration).
This repository converts existing featureset into a Kubernetes-compatible deployment using
[Kustomize](https://kustomize.io/) and [zarf](https://zarf.dev).

This repository is intentionally structured in similar way as the previous integration repository –
the release will include the platform and all integrations in single "monolithic" artifact. The
fully modular release of OpenDefence Platform is still being developed. You may follow the work at
[https://github.com/opendefence/](https://github.com/opendefence/)

## Getting started

This project uses [Taskfile](https://taskfile.dev/) to manage common
development tasks and [mise](https://mise.jdx.dev/) for tool version
management.

### Prerequisites

- [Docker](https://docs.docker.com/engine/install/) - runs the kind nodes and the UI test image
- [kind](https://kind.sigs.k8s.io/) - Kubernetes in Docker
- [kubectl](https://kubernetes.io/docs/tasks/tools/) - Kubernetes CLI
- [mise](https://mise.jdx.dev/getting-started.html) - Tool version manager (recommended)

> Once mise is installed, it uses the correct version of every tool when
> you enter the project directory. Run `mise install` to install the
> required tools and `mise trust` to trust the local configuration. To use
> the tools, run `eval "$(mise activate <SHELL>)"`, where `<SHELL>` is your
> shell (bash, zsh and so on).

### Quick start

```bash
task up        # create a kind cluster and deploy all resources
task down      # tear the cluster down
task           # list all available tasks
```

### Folder structure

Each application is split into `base/` and `overlays/<env>/` folders.
`base/` holds the environment-agnostic configuration. Overlays
override environment-specific parts: image registries, pull secrets,
hostnames, certificates, and ingress.

Integration folders use an `app-` prefix and manifests are named
`<name>.<kind>.yaml`. Among resources, only namespaces carry an
`app-`/`opendefence-` prefix.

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

Releases use CalVer `YYYY.MM.patch` (e.g. `2026.06.1`), managed by
[bump-my-version](https://github.com/callowayproject/bump-my-version)
(see [`.bumpversion.toml`](.bumpversion.toml)). Tags drive the releases:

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
task version:show       # current version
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

Playwright UI tests live in `tests/ui/` and run in a container built from
`tests/ui/Dockerfile`. To work on the suite itself, install its dependencies
with `pnpm -C tests/ui install`.

```bash
task test              # Run all tests
task test:api          # Python API tests only
task test:ui           # Playwright UI tests only
task test:api -- -k invite_code -v   # args after -- go to pytest
task test:ui -- --project chromium   # args after -- go to playwright
```

The screenshot specs are excluded unless `SCREENSHOTS=1` is set:
`SCREENSHOTS=1 task test:ui` captures authenticated and unauthenticated pages in English,
Finnish and Swedish to `tests/ui/results/screenshots/`.

## Integration development with DevSpace against this cluster

[DevSpace](https://www.devspace.sh/) live-edits a deployed service against the
running cluster: `devspace dev` swaps in a local `dev` image and syncs your
source into the pod. Each repo needs its own `devspace.yaml`.

Install the CLI globally with mise, since every repo needs it:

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

Agent contributors: see [`AGENTS.md`](AGENTS.md), which points to
[`k8s/AGENTS.md`](k8s/AGENTS.md) and [`tests/AGENTS.md`](tests/AGENTS.md).
