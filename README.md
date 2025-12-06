# kubernetes-test
Kubernetes testing

## Getting Started

This project uses [Taskfile](https://taskfile.dev/) to manage common development tasks and [mise](https://mise.jdx.dev/) for tool version management.

### Prerequisites

- [kind](https://kind.sigs.k8s.io/) - Kubernetes in Docker
- [kubectl](https://kubernetes.io/docs/tasks/tools/) - Kubernetes CLI
- [mise](https://mise.jdx.dev/getting-started.html) - Tool version manager (recommended)

> **Note:** If you have mise installed, it will automatically install the correct version of `task` when you enter the project directory. Run `mise install` to install all required tools.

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
