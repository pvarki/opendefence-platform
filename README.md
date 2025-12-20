# kubernetes-test

This repository aims to convert [docker-rasenmaeher-integration](https://github.com/pvarki/docker-rasenmaeher-integration) into a k8s kompatible format using [Kustomize](https://kustomize.io/).

Each application is split into _base_ and _overlay_ folders. _Base_ contains essential application configuration that should be set in every environment that the application runs on. _Overlays_ override specific parts, for instance change image registries, add pullsecrets, configure hostnames, etc.

## Getting Started

This project uses [Taskfile](https://taskfile.dev/) to manage common development tasks and [mise](https://mise.jdx.dev/) for tool version management.

### Prerequisites

- [kind](https://kind.sigs.k8s.io/) - Kubernetes in Docker
- [kubectl](https://kubernetes.io/docs/tasks/tools/) - Kubernetes CLI
- [mise](https://mise.jdx.dev/getting-started.html) - Tool version manager (recommended)

> **Note:** Once you have mise installed, it will automatically use the correct version of every tool when you enter the project directory. Run `mise install` to install all required tools and `mise trust` to trust local configuration.

### Quick Start

Create a kind cluster and deploy all resources:

```bash
task up
```

Tear down the cluster when done:

```bash
task down
```

List all available tasks:

```bash
task 
```

## Developing using mirrord

Currently many things are broken because the apps rely on hostmounts, but just fetch the files/folders from the cluster yourself and set paths locally. Life is life...

```bash
mirrord exec --steal --target-namespace pvarki-keycloak --target deployment/pvarki-rmapi -- bash -c 'JWT_PRIVKEY_PATH=./locadir/private/rm_jwtsign.key JWT_PUBKEY_PATH=./locadir/public poetry run uvicorn --reload --factory rasenmaeher_api.web.application:get_app'
```
