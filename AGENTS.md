# Kubernetes Agent Guidance (`k8s/`)

This document is for AI/dev agents making changes under `k8s/`.
Use it as the default working contract for repository structure, Kustomize usage, and safe change patterns.

## Scope

- Work only inside `k8s/` unless explicitly asked otherwise.
- Prefer `task` as the default command interface for cluster lifecycle and deployment.
- Treat existing manifests as source of truth for local conventions.
- Prefer small, environment-safe changes that preserve base/overlay separation.
- Exception: updating root `taskfile.yaml` is allowed when `k8s/` build/deploy flow changes and tasks must stay in sync.

## Canonical Layout To Follow

```text
k8s/
  main/
    <env>/
      infra-phase1/
        bundles/<bundle>/
      infra-phase2/
      infra-phase3/
      monitoring/
      opendefence/
      opendefence-apps/
  <service>/
    base/
      kustomization.yaml
      resources/...
    overlays/
      <env>/
        kustomization.yaml
        (env-specific resources/patches)
```

Use these folders as the main reference model:

- `k8s/app-battlelog/base/kustomization.yaml`
- `k8s/app-battlelog/overlays/local/kustomization.yaml`
- `k8s/opendefence-pki/base/kustomization.yaml`
- `k8s/traefik/base/kustomization.yaml`

Top-level composition is done per environment from `k8s/main/<env>/`, applied in order:

- `infra-phase1` (operators and CRDs)
- `infra-phase2` (trust-manager)
- `infra-phase3` (Linkerd)
- `monitoring` (monitoring stack, linkerd-viz)
- `opendefence` (Traefik runtime, middleware, `opendefence-system`)
- `opendefence-apps` (the `app-*` integrations)

`task deploy` gates each phase on the previous one's rollouts (`deploy:_apply` in `taskfile.yaml`).

The `cloud` environment mirrors this under `k8s/main/cloud/`, plus
`infra-phase1/bundles/<bundle>/`, which `task zarf:package:cloud` renders one manifest
file each.

The cloud `opendefence` and `opendefence-apps` aggregators include the component
`k8s/_shared/deploy-stage-databases`. It labels every CloudNativePG `Cluster` and `Database`
and every `Namespace` with `opendefence.fi/deploy-stage: databases`. The Zarf package deploys
the labelled objects in a `databases` stage right after `infra-phase1`, so the databases
initialise while the later phases deploy. `task deploy` and `task deploy:cloud` ignore the label.

## Required Kustomize Rules

### 1) Keep `base/` environment-agnostic

`base/` contains portable defaults only:

- core resources (Deployment, Service, PVC, Namespace, etc.)
- generators (`configMapGenerator`, `secretGenerator`) when needed
- placeholder images (no environment registry/tag pinning)

Do not put environment-only hostnames, cert resources, or image overrides into `base/`.

### 2) Put environment-specific data in `overlays/<env>/`

Overlays are where environment customization belongs:

- image overrides (`images:`)
- ingress routes / certificates
- env-specific patches
- environment namespace overrides only when absolutely required by the component

Every new environment must have its own `overlays/<env>/kustomization.yaml`.

### 3) Compose services from `k8s/main/*`

Do not manually bundle unrelated services into one service folder.
Compose service overlays in phase kustomizations:

- infra first (`infra-phase1`, `infra-phase2`, `infra-phase3`)
- monitoring next (`monitoring`)
- platform components after infra (`opendefence`)
- integrations last (`opendefence-apps`)

### 4) Use `--enable-helm` for kustomizations that include `helmCharts`

Some bases (for example `traefik`, `trust-manager`, `external-secrets-operator`) rely on Helm charts in Kustomize.
Build/apply commands should include `--enable-helm`.

### 5) Prefer repository Taskfile automation

Use predefined tasks as the first choice for local operations:

- `task up` (start the shared registries, create kind cluster + deploy full stack)
- `task down` (delete the kind cluster, keep the registries)
- `task reset` (delete the kind cluster and the shared registries)
- `task deploy` (phased deploy of infra + apps with readiness gates between phases)
- `task deploy:cloud` (same phases against the k3s VM via `k3s-azure.yaml`)
- `task cluster:create`, `task cluster:wait`, `task check-kubecontext`, `task cluster:delete`

The `registries:*` tasks and most `cluster:*` tasks are included from `opendefence/base` at the commit pinned in `taskfile.yaml`; change them there, not by copying them here.
In a fresh checkout or worktree without a terminal, run `task --yes --list >/dev/null` once to trust the pinned base taskfiles; until then every `task` call fails with `not trusted by user`.

These tasks are ordered safety gates: they wait for critical deployments to become ready before applying the next manifest phase.
Do not bypass this sequencing unless you reproduce equivalent rollout checks.

When changing deployment phases, kustomization paths, or rollout dependencies under `k8s/`, keep `taskfile.yaml` updated in the same change.

## Naming And Resource Conventions

- Integration folders carry an `app-` prefix (`app-tak/`); platform/operator folders keep plain names (`opendefence-system/`).
- Name manifests `<name>.<kind>.yaml` (kind lowercase; PVCs use `.pvc.yaml`).
- Only namespaces carry an `app-`/`opendefence-` prefix; name resources directly.
- Prefer one logical service per `k8s/<service>/`.
- Keep namespace naming explicit and consistent between base and overlay for that service.
- Keep resource selectors stable (`metadata.name`, labels/selectors, service name alignment).
- Keep generators scoped to the owning service only.
- Two public `Certificate`s per deployment, both in `opendefence-system`: `public-tls` lists the hostnames whose routes use the default TLS options, `mtls-tls` the hostnames whose routes request a client certificate (`mtls-optional`, `mtls-strict`). Never put a hostname from one group on the other certificate: browsers reuse a connection for any name on the certificate, and Traefik answers a TLS option mismatch with 421. Routes carry no `tls.secretName`; a pod terminating its own public TLS includes `_shared/public-tls-mirror` or `_shared/mtls-tls-mirror`, whichever lists its hostname, instead of declaring a Certificate.
- A pod that reads a certificate only at startup carries `secret.reloader.stakater.com/reload: <secret>` on its Deployment, so Reloader restarts it when the certificate renews.
- Linting must pass before any commit (`task lint`); Traefik plugin changes also need `task test:go` (75% coverage floor).

## Do / Do Not

### Do

- Add new workloads as a new `k8s/<service>/base + overlays/<env>` pair.
- Reference `../../base` from overlays.
- Put env ingress/certificate resources in overlays.
- Add the service overlay to the correct `k8s/main/*/kustomization.yaml` aggregator.
- Keep changes limited to one concern per PR (service config, routing, certificate, etc.).

### Do Not

- Do not add unrelated workloads into an existing service folder.
- Do not mix infrastructure and business app concerns in one base.
- Do not let overlays introduce accidental namespace drift.
- Do not place environment image/tag registry specifics in base.
- Do not create cross-service "god" ConfigMaps/Secrets that couple unrelated apps.
- Do not run ad-hoc multi-phase `kubectl apply` flows that skip readiness/rollout waits.

## Legacy reference infrastructure

Additional instructions: look at the legacy configuration (compose based) at `docker-rasenmaeher-integration/` folder.

Never use any compose / nginx based reference from this folder, but do check the reference architecture when in doubt how some part should work.

## Legacy Exception: `k8s/opendefence-system/` (Anti-Pattern Reference)

`k8s/opendefence-system/` (formerly `pvarki-keycloak`) is a legacy aggregate and **must not** be used as a template for new structure.

Why it is an anti-pattern:

- Base includes many distinct concerns in one folder (Keycloak, OpenLDAP, RM API, RM UI).
- Overlay introduces `rmui` routing while base namespace is `opendefence-system`, which increases coupling and drift risk.
- The folder has high resource volume and mixed ownership, making safe incremental changes harder.

Relevant files:

- `k8s/opendefence-system/base/kustomization.yaml`
- `k8s/opendefence-system/overlays/local/kustomization.yaml`
- `k8s/opendefence-system/overlays/local/rmui.ingressroute.yaml`
- `k8s/opendefence-system/overlays/local/public-tls.certificate.yaml`

Preferred direction for future work (documentation rule, not a required immediate refactor):

- Keep `k8s/opendefence-system/` focused on Keycloak (and only tightly coupled auth dependencies).
- Split unrelated concerns into dedicated folders (for example RM API/UI) with their own base/overlays.
- Compose those services from `k8s/main/*` instead of co-locating everything in one base.

## Agent Workflow Checklist

Before editing:

- Identify the target service folder and its `base/` + `overlays/<env>/`.
- Confirm which `k8s/main/*` kustomization composes it.
- Check whether the target path uses `helmCharts` (requires `--enable-helm`).

During editing:

- Keep base env-agnostic; put env-specific changes in overlays.
- Avoid changing resource names/selectors unless migration is intentional.
- Keep namespace decisions explicit and consistent.

After editing:

- Build impacted overlays with Kustomize.
- Build impacted `k8s/main/*` aggregators when composition changed.
- Validate and update `taskfile.yaml` if task workflow references changed kustomization paths or rollout waits.
- Validate that only intended services/environments changed.

## Command Examples

Preferred task-based workflow:

```bash
task up
task deploy
task cluster:delete
```

Build overlays/services:

```bash
kubectl kustomize --enable-helm k8s/app-battlelog/overlays/local
kubectl kustomize --enable-helm k8s/opendefence-system/overlays/local
```

Build phase aggregators:

```bash
for phase in infra-phase1 infra-phase2 infra-phase3 monitoring opendefence opendefence-apps; do
  kubectl kustomize --enable-helm "k8s/main/local/$phase" >/dev/null
done
```

Apply (server-side):

```bash
kubectl kustomize --enable-helm k8s/main/local/infra-phase1 | kubectl apply --server-side -f -
kubectl kustomize --enable-helm k8s/main/local/infra-phase2 | kubectl apply --server-side -f -
kubectl kustomize --enable-helm k8s/main/local/infra-phase3 | kubectl apply --server-side -f -
kubectl kustomize --enable-helm k8s/main/local/monitoring | kubectl apply --server-side -f -
kubectl kustomize --enable-helm k8s/main/local/opendefence | kubectl apply --server-side -f -
kubectl kustomize --enable-helm k8s/main/local/opendefence-apps | kubectl apply --server-side -f -
```

If executing phases manually, include rollout waits between phases to match `task deploy` safety behavior.

## Decision Rule For New Kubernetes Work

If a change introduces a new logical service or ownership boundary, create a new `k8s/<service>/` folder with `base/` and `overlays/<env>/`.
Do not extend `k8s/opendefence-system/` with new unrelated services.
