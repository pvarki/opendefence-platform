<p align="center">
  <img src="docs/images/defence-kube.png" alt="OpenDefence Platform logo" width="200">
</p>

# OpenDefence Platform

[![Release](https://github.com/pvarki/opendefence-platform/actions/workflows/release.yml/badge.svg)](https://github.com/pvarki/opendefence-platform/actions/workflows/release.yml) [![Latest release](https://img.shields.io/github/v/release/pvarki/opendefence-platform?display_name=tag)](https://github.com/pvarki/opendefence-platform/releases/latest) [![Docs](https://img.shields.io/badge/docs-docs.opendefence.fi-blue)](https://docs.opendefence.fi/)

OpenDefence is an open-source project serving the Finnish Defence Forces and
their allies. It gives soldiers command and control (C2) services for
multi-domain operations that are easy to use and work with each other.

This repository runs OpenDefence on Kubernetes: Deploy App plus every product
integrated with it.

## What it does

Deploy App gives a team one secure login for all the services it uses. An
operator brings up a server, creates the first admin, and invites and approves
users. Users then sign up for each service from the Deploy App home page, for
example by downloading a TAK client package.

Each product connects through a small integration API. When a user is added,
promoted, demoted or removed, the core API (`rmapi`) calls every integration
API over mTLS so the products stay in sync.

The release includes:

- [Official-flavored](https://github.com/pvarki/docker-atak-server) **TAK**, the U.S. government [product](tak.gov) that offers shared map for situational awareness via various clients (ATAK, TAKAware, iTAK, WinTAK, TAKX, TAK Tracker - our [TAK integration](https://github.com/pvarki/python-tak-rmapi) supports them all)
- [**Matrix chat**](https://github.com/pvarki/python-matrix-rmapi) for end-to-end encrypted modern instant messaging, that you can use via ElementX clients, or from within ATAK with the [OpenDefence Matrix plugin](https://github.com/pvarki/atak-kotlin-opendefence-matrix-plugin)
- [**MediaMTX**](https://github.com/pvarki/python-mediamtx-rmmtxauthz), low-latency live video from drones and phones
- [**CryptPad**](https://github.com/pvarki/cryptpad), end-to-end encrypted documents and file sharing
- [**OpenDefence Voice**](https://github.com/pvarki/python-mumble-rmapi), low-latency Mumble Murmur server as the backend that you can use with PTT buttons from within ATAK using our [OpenDefence Voice plugin](https://github.com/pvarki/atak-kotlin-opendefence-voiceplugin)
- [**BattleLog**](https://github.com/pvarki/typescript-liveloki-app), a searchable event log with map and timeline views

## Mission

With Deploy App, accessing each integrated product is few taps' work for a soldier, and you have one login to each. Make this possible, scalable and secure.
- **For a soldier**, the target is to make access as easy as possible.
- **For a system operator**, the target is to make a deployment as programmatic, automatic and mission critical-grade secure as possible.
- **For a product developer**, the target is to make you able to develop and deploy your product to soldiers, matching the organization quality and PX bars.
- **For an organization**, the target is to enable scalable deployment of decentralized defence/security services - -  with a platform, that sets up a quality, security and PX standard across the products.

## Guides and documentation

Guides for users and developers are at
[docs.opendefence.fi](https://docs.opendefence.fi/).

## Background

OpenDefence started as a Docker Compose stack on a single host,
[docker-rasenmaeher-integration](https://github.com/pvarki/docker-rasenmaeher-integration).
This repository brings the same features to Kubernetes:

- [Kustomize](https://kustomize.io/) manifests replace the Compose files and git submodules
- cert-manager and trust-manager issue certificates in place of miniwerk and CFSSL
- Traefik handles ingress, and Linkerd encrypts traffic between services with mTLS
- Operators run PostgreSQL, secrets and monitoring
- [Zarf](https://zarf.dev) packages install it in the cloud or air-gapped

As in the Compose repository, the platform and all products ship together in
one release that also works air-gapped. A fully modular OpenDefence platform is
being built at [github.com/opendefence](https://github.com/opendefence/).

### The old internal name

*RASENMAEHER* is the old internal name for Deploy App. It still shows
up in code and hostnames.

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
task up        # start the shared registries, create a kind cluster and deploy all resources
task down      # delete the cluster, keep the registries and their cached images
task reset     # delete the cluster and the registries
task status    # show the cluster and the registries
task           # list all available tasks
```

### Shared registries

The local dev cluster uses local registries. The registries and the tasks that create the cluster are configured in the `opendefence/base` repository.

With `CI=true`, `task up` skips the registries and the nodes pull images straight from the upstream registries.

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
task admin_code
```

It runs against the current kubecontext, which it prints on stderr, so piping gets you
just the code. Different claims can be passed through: `task admin_code -- '{...}'`.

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
  signed online and offline Zarf packages for `amd64` and `arm64`. It publishes
  all four to GHCR and attaches both online archives to one GitHub Release.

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

## Integration development

To work on rmapi, the Deploy App UI or a product integration, run your working
copy inside the local cluster with DevSpace. See
[`docs/integration-development-with-devspace.md`](docs/integration-development-with-devspace.md).

Agent contributors: see [`AGENTS.md`](AGENTS.md), which points to
[`k8s/AGENTS.md`](k8s/AGENTS.md) and [`tests/AGENTS.md`](tests/AGENTS.md).
