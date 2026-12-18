# Kubernetes manifests (`k8s/`)

## Layout

```text
k8s/
  <service>/
    base/                  kustomization.yaml + resources/
    overlays/<env>/        one per environment: local, cloud
  _shared/<component>/     Kustomize Components, included via `components:`
  main/<env>/<phase>/      per-environment aggregators
```

Follow these as models: `app-battlelog/` (an integration),
`opendefence-pki/` (platform), `traefik/` (Helm chart in Kustomize).

## Phases

`k8s/main/<env>/` composes the service overlays into phases, applied in this
order:

1. `infra-phase1`: operators and CRDs
2. `infra-phase2`: trust-manager
3. `infra-phase3`: Linkerd
4. `monitoring`: monitoring stack, linkerd-viz
5. `opendefence`: Traefik runtime, middleware, `opendefence-system`
6. `opendefence-apps`: the `app-*` integrations

`task deploy` gates each phase on the previous one's rollouts (`deploy:_apply`
in `taskfile.yaml`). `k8s/main/cloud/` mirrors this, plus
`infra-phase1/bundles/<bundle>/`, which `task zarf:package:cloud` renders into
one manifest file each.

The cloud `opendefence` and `opendefence-apps` aggregators include the component
`k8s/_shared/deploy-stage-databases`. It labels each CloudNativePG `Cluster` and
`Database` and each `Namespace` with `opendefence.fi/deploy-stage: databases`.
Zarf deploys these resources after `infra-phase1`. The databases start while
the later phases deploy. `task deploy` and `task deploy:cloud` ignore the label.

## Base and overlays

- `base/` holds portable defaults: core resources, generators, placeholder images. Hostnames, certificates, routes and image registry/tag pins go in `overlays/<env>/`, along with env-specific patches.
- Each overlay builds on `../../base`. Every environment gets its own `overlays/<env>/kustomization.yaml`.
- The namespace is set once and stays the same across base and overlays. An overlay overrides it only when the component requires it.
- A new logical service gets its own `k8s/<service>/` with `base/` and `overlays/<env>/`, composed into the right phase in both `main/local` and `main/cloud`. One service per folder; unrelated workloads get their own.
- Generators, ConfigMaps and Secrets belong to one service. Shared logic goes in a `_shared/` Component.
- Kustomizations with `helmCharts` build only with `--enable-helm`.

## Naming

- Integration folders carry an `app-` prefix (`app-tak/`); platform and operator folders keep plain names (`opendefence-system/`).
- Manifests are named `<name>.<kind>.yaml`, kind lowercase (PVCs use `.pvc.yaml`).
- Only namespaces carry an `app-`/`opendefence-` prefix; name other resources directly.
- Resource names, labels and selectors stay stable. Change them only as an intentional migration.

## Certificates

- Each deployment has two public `Certificate`s, both in `opendefence-system`. `public-tls` lists the hostnames whose routes use the default TLS options. `mtls-tls` lists the hostnames whose routes request a client certificate (`mtls-optional`, `mtls-strict`). Each hostname goes on exactly one of them: browsers reuse a connection for any name on the certificate, and Traefik answers a TLS option mismatch with 421.
- Routes carry no `tls.secretName`. A pod that terminates its own public TLS includes `_shared/public-tls-mirror` or `_shared/mtls-tls-mirror`, whichever lists its hostname, instead of declaring a Certificate.
- A pod that calls a public hostname mounts the `trust-bundle` ConfigMap in its base. `external-ca-bundle` decides which client certificates are accepted, so never add other CAs to it.
- A pod that reads a certificate only at startup carries `secret.reloader.stakater.com/reload: <secret>` on its Deployment, so Reloader restarts it when the certificate renews.

## Cloud and the Zarf package

- Cloud overlays take deploy-time values as Zarf tokens (`###ZARF_VAR_OPENDEFENCE_HOST###`). The variables are declared in `zarf/cloud/zarf.template.yaml`.
- Cloud aggregators include `_shared/strip-helm-metadata`, so rendered Helm output carries no Helm ownership metadata.
- The template's `healthChecks` gate each component the way the `deploy:_apply` rollout waits gate each phase. Change both together.
- A new `infra-phase1/bundles/<bundle>/` needs a matching manifest entry under the `infra-phase1` component in the template.

## Adding an integration

An `app-*` integration touches more than `k8s/`:

- its overlay in `main/local/opendefence-apps` and `main/cloud/opendefence-apps`
- its namespace in the wait loop in `.github/workflows/pull_request.yml`
- its integration API host in `PRODUCT_API_HOSTS` in `tests/api/conftest.py`
- its hostnames in `docs/endpoints.md` and on the right certificate (see Certificates)

## `opendefence-system/` is legacy

`opendefence-system/` (formerly `pvarki-keycloak`) bundles Keycloak, OpenLDAP,
RM API and RM UI in one base. It is not a template for new work. Keep it to
Keycloak and the auth dependencies tightly coupled to it; new services go in
their own folders.

## Verify

Build each overlay you touched
(`kubectl kustomize --enable-helm k8s/<service>/overlays/<env>`), then run
`task kustomize:build`, which renders every aggregator under `k8s/main`. Diff
the rendered output to confirm only the intended services and environments
changed.
