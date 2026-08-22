# TAK Server Pod Migration Plan

## Execution update — 2026-08-22

The exact local image `ghcr.io/pvarki/tak-server:5.7.43-260728` was inspected read-only. Its digest was `sha256:c90842d7d16396fdf085fd1db8039c761e471b80ebcdd56b840f5b5a4b8299f8`.

Confirmed from the image:

- `/opt/templates/TAKIgniteConfig.tpl` is an empty `TAKIgniteConfiguration` root.
- `start-tak.sh` regenerates common and process-specific CoreConfig files and `TAKIgniteConfig.xml` on every start.
- `start-tak.sh` runs Java without `exec`; the current containers therefore have Bash as PID 1 and Java as a child.
- The exact TAK Server bytecode configures Kubernetes discovery with Service `takserver-ignite` and namespace `takserver` in its cluster discovery path.
- The exact TAKCL/UserManager bytecode also configures a Kubernetes discovery client with Service `takserver-ignite`, namespace `takserver`, and Ignite client mode.
- The image includes Ignite Kubernetes discovery classes and Ignite 2.17.0 artifacts.
- Exact cluster startup scripts use `exec java`; the ordinary `start-tak.sh` path does not.
- Exact readiness scripts exist for configuration, messaging, and API. The API readiness script is dependency-sensitive because it also waits for PostgreSQL.

Disposable kind observations:

- The unmodified current deployment reached `8/8 Running` on `kind-opendefence-kind`.
- Current standalone Ignite topology showed one server and multiple client nodes using loopback, with server ports including 47500 and 47100 and client ports including 47101.
- Current cgroup snapshots were approximately 264MiB configuration, 718MiB messaging, 647MiB API, 265MiB retention, 257MiB plugin manager, 246MiB `takrmapi`, and 11MiB nginx. These are snapshots, not a steady-state budget.
- Ignite logs reported approximately 0.5GiB off-heap allocation and topology heap values ranging from 0.75GiB to 2.1GiB during startup and client joins.
- Metrics Server was unavailable, so `kubectl top` measurements could not be collected.
- Port attribution remains limited by the shared network namespace; socket inode/PID correlation confirms Java ownership for some listeners but does not produce container-level ownership in the current Pod.

Metrics Server was subsequently added under `k8s/monitoring-metrics-server` and validated in the disposable kind workflow. The Metrics API became available and `kubectl top` succeeded. A ready current-Pod snapshot reported approximately:

| Container | Memory |
|---|---:|
| `takapi` | 610–625MiB |
| `takmsg` | 655–692MiB |
| `takconfig` | 341MiB |
| `takreten` | 221–251MiB |
| `takplug` | 222–241MiB |
| `takrmapi` | 235–268MiB |
| `tak-ui-nginx` | 7MiB |
| Linkerd proxy | 4–6MiB |

The current combined TAK Pod therefore measured approximately 2.3–2.4GiB across containers during this snapshot. This is a baseline, not a target budget or acceptance threshold. It excludes the future dedicated Ignite JVM and additional Linkerd proxies and needs longer steady-state and peak observations.

The follow-up disposable-kind run validated the proposed cross-namespace authorization shape: a temporary ServiceAccount in `app-tak`, bound through a RoleBinding in temporary namespace `takserver`, was authorized for `get/list/watch` on Pods, Services, Endpoints, and EndpointSlices. Every check returned `yes`. The test resources were deleted afterward. Exact Ignite bytecode inspection subsequently narrowed the confirmed resolver requirement to authenticated `get` on `endpoints` for `takserver-ignite`; the broader disposable permission test remains conservative evidence only.

A second `kubectl top` snapshot after the stack stabilized reported approximately:

| Container | Memory |
|---|---:|
| `takapi` | 635MiB |
| `takmsg` | 618MiB |
| `takconfig` | 344MiB |
| `takplug` | 288MiB |
| `takreten` | 302MiB |
| `takrmapi` | 196MiB |
| `tak-ui-nginx` | 7MiB |
| Linkerd proxy | 4MiB |

The snapshots vary materially by process and time, reinforcing that requests and limits must be based on a longer steady-state/peak observation window. A later repository `task up` run recreated `kind-opendefence-kind` and reached the existing TAK deployment successfully. Its current snapshot was: `takapi` 596MiB, `takmsg` 676MiB, `takconfig` 337MiB, `takplug` 285MiB, `takreten` 293MiB, `takrmapi` 215MiB, nginx 7MiB, and Linkerd 5MiB. This remains baseline-only and does not include a dedicated Ignite JVM or extra proxies.

The minimum discovery prerequisite was then added as a standalone cross-namespace component under `k8s/tak-ignite-discovery/base`. It creates namespace `takserver`, a namespace-scoped Role with only `get` on core `endpoints`, and a RoleBinding for `app-tak/tak`. It is composed by both local and cloud app aggregators rather than the namespace-transformed `app-tak` overlay. The app-tak overlay and both app aggregators render successfully.

No TAK workload split has been applied. The full split remains gated by the dedicated-Ignite/UserManager functional test and a representative measured memory baseline that includes a dedicated Ignite JVM and additional Linkerd proxies. Exact 5.7.43 image inspection has confirmed both TAK Server and TAKCL/UserManager use `takserver-ignite` and namespace `takserver` in their Kubernetes discovery paths; functional compatibility across separated Pods is still unproven.

## Executive conclusion

The split is technically plausible, and the exact local `5.7.43-260728` image has now been inspected. Its digest is `sha256:c90842d7d16396fdf085fd1db8039c761e471b80ebcdd56b840f5b5a4b8299f8`. The image confirms the empty Ignite template, foreground Java without `exec`, regeneration of shared files by each TAK container, unusual `java -jar -Xmx...` ordering in `start-tak.sh`, Ignite 2.17.0, and hardcoded Kubernetes discovery Service `takserver-ignite`/namespace `takserver` in both TAK Server and TAKCL/UserManager paths.

Proceed independently with deterministic startup, `exec`, probe work, runtime port ownership, and memory measurement. Do not begin the full Pod split until TAK Server discovery, TAKCL/UserManager discovery, and a measured memory budget are resolved.

Only supporting monitoring and discovery-RBAC resources have been added so far. No TAK workload split, TAK configuration change, production configuration change, or production deployment has been performed.

## 1. Current state

The authoritative local composition is:

```text
k8s/main/local/opendefence-apps
  -> k8s/app-tak/overlays/local
  -> k8s/app-tak/base
```

Current resources:

- One `Deployment/tak-server`, one replica, `Recreate` strategy.
- Seven main containers: configuration, messaging, API, retention, plugin manager, `takrmapi`, and nginx.
- Three init containers: CA splitting, TAK first-run initialization, and `takrmapi` directory setup.
- One internal `ClusterIP` Service.
- One local `NodePort` / cloud `LoadBalancer` Service.
- Five RWO PVCs.
- Two ServiceAccounts.
- No Role, RoleBinding, NetworkPolicy, PDB, or Ignite resource.
- Linkerd injection enabled.
- Inbound interception skipped for `8089–8094`, `8443`, and `9000–9002`.
- `takrmapi` calls `https://127.0.0.1:8443`.
- Pod-level memory request and limit: `4Gi`.
- Configured Java heap total: `256 + 512 + 256 + 128 + 128 = 1,280MiB`.

The current messaging TCP probe on 8089 is not container-specific because another container in the same Pod may own that socket. It becomes meaningful after messaging receives its own Pod.

## 2. Current Ignite topology

The likely current topology is:

```text
TAK messaging JVM
  └─ embedded Ignite server

TAK configuration JVM ── default/loopback Ignite connection
TAK API JVM           ── default/loopback Ignite connection
TAK retention JVM     ── requires artifact verification
TAK plugin manager    ── requires artifact verification
UserManager.jar       ── launched by takrmapi; discovery/configuration requires artifact verification
```

The official TAK README states that configuration, messaging, and API are separate processes, and that API may connect to Ignite hosted by messaging when a separate Ignite server is not configured:

- [Official TAK Server README](https://github.com/TAK-Product-Center/Server/blob/main/README.md)

After Pod separation, loopback cannot reach the messaging Pod. A dedicated Ignite server or explicitly networked Ignite topology is therefore required.

The official TAK issue on Kubernetes clustering reports that the Kubernetes discovery finder uses:

```text
Service: takserver-ignite
Namespace: takserver
```

- [Official TAK issue #43](https://github.com/TAK-Product-Center/Server/issues/43)

This is a critical compatibility concern because this repository uses namespace `app-tak`, not `takserver`. The exact 5.7.43 implementation must be inspected before relying on:

```xml
<TAKIgniteConfiguration
    xmlns="http://bbn.com/marti/xml/config"
    clusterEnabled="true"
    clusterKubernetes="true"
    igniteClusterNamespace="app-tak"/>
```

Changing `TAKIgniteConfig.xml` alone must not be assumed sufficient. TAK Server's `IgniteConfigurationHolder` and TAKCL/UserManager may not use the same discovery configuration. The public issue evidence about a hardcoded `takserver` namespace must not be generalized from UserManager to TAK Server without checking both implementations in 5.7.43.

### Separate TAK Server versus UserManager discovery gate

The exact 5.7.43 artifacts must be inspected separately for:

- TAK Server `IgniteConfigurationHolder`: confirm whether `igniteClusterNamespace` is honored and whether the Service name remains hardcoded.
- TAKCL/UserManager classes and launch scripts: confirm namespace, Service name, discovery mode, Ignite ports, and whether they read `TAKIgniteConfig.xml` or use independent defaults.
- `UserManager.jar` invocation from `takrmapi`: confirm working directory, mounted `CoreConfig.xml`, `TAKIgniteConfig.xml`, certificates, truststore, and database configuration.
- `enable_user.sh`: run it from the separated `takrmapi` Pod and verify it reaches the same Ignite topology and database.

Until this is proven, UserManager connectivity is a release blocker for the split. A dedicated Ignite Service named `takserver-ignite` is the required default; `tak-ignite` must not be used unless 5.7.43 proves otherwise.

## 3. Evidence classification

| Finding | Classification |
|---|---|
| TAK has separate configuration, messaging, and API processes | Confirmed by official TAK source |
| Messaging can host embedded Ignite | Confirmed by official TAK README |
| API may connect to messaging-hosted Ignite | Confirmed by official TAK README |
| Kubernetes discovery uses `takserver-ignite` | Evidence from an official TAK issue/source version; unverified for 5.7.43 |
| Kubernetes namespace may be hardcoded as `takserver` | Evidence from an official TAK issue/source version; unverified for 5.7.43 |
| Dedicated Ignite is needed after Pod separation | Source-supported inference |
| Retention and plugin-manager cluster support | Unresolved for 5.7.43 |
| Discovery uses Pods, Endpoints, or EndpointSlices | Unresolved; inspect bundled Ignite classes |
| Exact Ignite discovery and communication ports | Unresolved for 5.7.43 |
| Ignite Kubernetes dependencies are in the image | Unresolved |
| `start-tak.sh` uses `exec` and makes Java PID 1 | Supplied 5.7.43 artifact fact says false; exact deployed-image option ordering remains unresolved |
| Official startup markers and health scripts | Unresolved for deployed image |
| `TAKIgniteConfig.tpl` is an empty root element | Confirmed artifact fact supplied for this assessment |
| `start-tak.sh` runs Java foreground without `exec` | Confirmed artifact fact supplied for this assessment |
| Each TAK container regenerates shared files | Confirmed artifact fact supplied for this assessment |
| TAK Server and UserManager use the same namespace/discovery settings | Unresolved; must verify independently in 5.7.43 |
| `enable_user.sh` works from separated `takrmapi` Pod | Unresolved |

Public official source exposes 5.7-RELEASE-14, not the deployed build 43:

- [Official TAK releases](https://github.com/TAK-Product-Center/Server/releases)

## 4. Target topology

```text
app-tak namespace

tak-ignite                 Deployment or single-replica StatefulSet
takserver-ignite           headless Service; required default name

tak-configuration           Deployment
tak-messaging               Deployment
tak-api                     Deployment
tak-retention               Deployment
tak-plugin-manager          Deployment
tak-user-manager            not necessarily a separate workload; UserManager.jar remains invoked by takrmapi

tak-api                     ClusterIP Service
tak-messaging               ClusterIP Service
tak-configuration           ClusterIP only if required
takrmapi + nginx             Deployment, initially together

PostgreSQL                  existing CNPG Cluster
```

Use one Ignite replica initially. This is not high availability: loss of that Pod may interrupt TAK components that depend on distributed state. Do not add replicas until behavior and memory are measured. UserManager is included in the target topology as an explicit client of this Ignite topology even if its Java process remains short-lived inside the `takrmapi` Pod.

Do not expose configuration, retention, plugin-manager, or Ignite interfaces externally.

## 5. Storage and ownership

| Volume | Current use | Mode | Split assessment |
|---|---|---:|---|
| `tak-data` | TAK configuration, generated files, logs, state | RWO | Cannot be mounted concurrently by independent Pods across nodes |
| `ca-public` | CA files written by `split-ca.sh` | RWO | One owner; later expose read-only |
| `le-certs` | Certificate material | RWO | Prefer Secrets or one owner |
| `shared-tak` | `/pvarki` shared state/configuration | RWO | Highest migration risk; ownership must be separated |
| `takrmapi-data` | Integration persistent state | RWO | Keep with `takrmapi` |
| `ui-files` | Generated UI files | `emptyDir` | Keep `takrmapi` and nginx together initially |
| Secret volumes | TLS/admin credentials | read-only | Suitable for split Pods |

Before implementation, inventory all files under `/opt/tak/data`, `/pvarki`, `/ca_public`, `/le_certs`, and `/opt/tak/logs`.

Recommended ownership:

- Configuration owns generated central configuration.
- Ignite owns only its runtime data.
- TAK processes read immutable configuration and certificates.
- `takrmapi` owns `takrmapi-data` and writes UI files.
- nginx mounts UI files read-only.
- Logs go to stdout/stderr where possible; do not share process log files across Pods.
- Do not mount current RWO claims into multiple Deployments.
- Do not modify Ignite caches, TAK authentication files, or PostgreSQL directly.

## 6. Runtime port ownership and network plan

Kubernetes `containerPort` declarations are documentation, not proof that a process owns a socket. Containers in one Pod share one network namespace, so `ss` output alone does not prove ownership. Before designing Services, NetworkPolicies, or Linkerd skips, capture runtime evidence from the current Pod:

```bash
kubectl -n app-tak exec deploy/tak-server -c takconfig -- ss -ltnp
kubectl -n app-tak exec deploy/tak-server -c takmsg -- ss -ltnp
kubectl -n app-tak exec deploy/tak-server -c takapi -- ss -ltnp
kubectl -n app-tak exec deploy/tak-server -c takreten -- ss -ltnp
kubectl -n app-tak exec deploy/tak-server -c takplug -- ss -ltnp
```

If `ss` is absent, use the image's equivalent or inspect `/proc/net/tcp` together with process IDs. Record PID, process name, local address, and listener port. Repeat after startup stabilization and after a restart. This evidence is a prerequisite for deciding which ports belong to API, messaging, configuration, or embedded Ignite.

For each listener, correlate:

- socket inode from `ss -ltnp` or `/proc/net/tcp*`;
- the inode against every visible `/proc/<pid>/fd` entry;
- PID and process command line;
- container identity and process start time;
- fresh startup logs for that process.

If the shared PID namespace or image tooling prevents attribution, label the result unresolved and do not use it to design a Service or policy. The port table above is therefore a table of declared/exposed ports, with ownership TBD until measured.

| Flow | Port / destination |
|---|---:|
| TAK client messaging | 8089 |
| Configuration/data feeds | 8089–8094 |
| TAK HTTPS API | 8443 |
| Federation | 9000–9002 |
| `takrmapi` | 8003 |
| nginx UI | 8080 |
| PostgreSQL | CNPG-generated Service |

`takrmapi` must eventually replace loopback with the API Service DNS name, for example:

```text
https://tak-api.app-tak.svc.cluster.local:8443
```

The exact hostname must match the TAK certificate SAN and trust configuration; do not assume this name is immediately usable.

Ignite discovery and communication ports must be extracted from the exact bundled Ignite version. NetworkPolicy and Linkerd changes must cover the complete range, not only a single discovery port.

Required network flows:

- TAK components to Ignite.
- TAK components to PostgreSQL.
- `takrmapi` to API.
- Required configuration-service flows.
- Ignite to Kubernetes API.
- External access only to required API, messaging, and federation ports.

Keep TAK binary/TLS listener ports skipped inbound in Linkerd until verified. Initially skip Ignite discovery and communication ports from Linkerd inbound and outbound interception. Do not disable TLS on externally exposed TAK interfaces.

## 7. RBAC

Use namespace-scoped RBAC unless exact source inspection proves otherwise.

Kubernetes discovery may be performed by every TAK JVM and by UserManager/TAKCL, not only by the Ignite server. Each discovery client must therefore be assigned an explicit ServiceAccount and independently verified Kubernetes API egress.

The exact Ignite 2.17.0 Kubernetes service resolver in the 5.7.43 image constructs an authenticated Kubernetes API request to:

```text
/api/v1/namespaces/<namespace>/endpoints/<service>
```

The confirmed minimum permission for this resolver is `get` on the core `endpoints` resource in the discovery namespace. The resolver does not query Pods, Services, or EndpointSlices in this path. Pods, Services, or EndpointSlices must be added only if another client demonstrably queries them.

For each client, document:

- workload and container;
- ServiceAccount;
- namespace used by discovery;
- Kubernetes API URL and port;
- required verbs and resource types;
- NetworkPolicy egress to the Kubernetes API;
- whether the target namespace is `app-tak` or `takserver`.

If discovery targets namespace `takserver` while workloads run in `app-tak`, create the minimum required RoleBindings in `takserver` for the specific `app-tak` ServiceAccounts, subject to Kubernetes authorization semantics. For the confirmed resolver this means namespace-scoped `get endpoints` access, plus NetworkPolicy egress to the Kubernetes API Service. Do not grant broad cluster-wide permissions based on examples from another TAK version.

## 8. Probes and startup

Do not use the current probes as the final design.

| Process | Startup | Readiness | Liveness |
|---|---|---|---|
| Configuration | Fresh startup marker or official endpoint | Functional configuration check | Conservative process/official health check |
| Messaging | Process plus 8089 and Ignite-connected marker | Container-specific 8089 plus Ignite readiness | Conservative process check |
| API | HTTPS listener and fresh startup marker | Functional API check | HTTPS endpoint with generous budget |
| Retention | Process plus fresh startup marker | Initialization only; never gate API/messaging routing | Conservative process check |
| Plugin manager | Process plus fresh startup marker | Initialization only; never gate API/messaging routing | Conservative process check |
| Ignite | Official readiness script or joined-server state | Discovery/connection readiness | Conservative process check |
| `takrmapi` | Existing `takrmapi healthcheck` | Existing healthcheck after API DNS migration | Existing HTTP healthcheck |
| nginx | HTTP `/` | HTTP `/` | HTTP `/` |

For endpointless processes, use a startup marker recreated on every container start, preferably on an `emptyDir`, and tied to the current process PID/start time. A persistent log file or stale marker must not be sufficient to satisfy a new startup probe.

The exact TAK startup script must be inspected to confirm whether it ends with `exec java ...`. Java should become PID 1 so SIGTERM and exit status are handled directly.

Liveness must test that the process itself is alive and making local progress. It must not fail merely because Ignite, PostgreSQL, configuration, or another dependency is unavailable. Dependency-sensitive checks belong in readiness; otherwise transient dependency outages can cause restart loops.

## 9. Measured memory gate

Configured Java heaps currently total 1,280MiB. A split adds a dedicated Ignite JVM and multiple Pod runtimes and Linkerd proxies. Removing embedded Ignite from messaging may offset some of that cost, but total memory is still likely to increase.

The current heap values are not a memory budget. Before cluster migration, capture at least:

- per-container working set and RSS from `kubectl top pod --containers`;
- JVM heap, native memory, direct buffers, and thread counts using `jcmd` where available;
- Ignite heap/off-heap or data-region usage from runtime metrics/logs;
- Linkerd proxy RSS for the current Pod and projected additional proxies;
- peak usage during startup, UserManager operations, API polling, and representative TAK message traffic.

Record a baseline over a representative observation window, not a single sample. Then model the target as five TAK JVMs, one dedicated Ignite JVM, the `takrmapi`/nginx Pod, PostgreSQL, and one Linkerd proxy per injected Pod. Set requests below observed steady-state plus justified headroom and limits below the node budget with at least 25–35% native/operational headroom.

Illustrative initial target, pending measurement:

| Component | Initial heap/limit guidance |
|---|---:|
| Configuration | 256MiB |
| Messaging | 384–512MiB |
| API | 256MiB |
| Retention | 128MiB |
| Plugin manager | 128MiB |
| Dedicated Ignite | 256–512MiB |
| `takrmapi` + nginx | 256–384MiB |
| Linkerd proxies | Measure; approximately 20–80MiB each |
| Native/headroom | At least 25–35% |

The 3–4GiB figure is illustrative only, not an acceptance threshold or capacity claim. Requests must be based on measured steady-state usage plus justified headroom. Limits must be selected separately from requests, based on peak behavior, node allocatable memory, and acceptable OOM/restart risk. JVM `-Xmx` is only the Java heap ceiling; it is not equivalent to either the container request or container limit. Account separately for JVM native memory, direct buffers, thread stacks, Ignite off-heap/data regions, Linkerd, Python, nginx, and filesystem/cache effects.

## 10. File/resource change matrix

No implementation changes are approved by this plan.

| Area | Planned change |
|---|---|
| `k8s/app-tak/base` | Split aggregate Deployment into service-owned bases |
| Overlays | Add environment-specific Services, certificates, images, and Linkerd patches |
| Ignite | Add workload, headless Service, ConfigMap, ServiceAccount, Role, RoleBinding |
| Configuration | Add deterministic generation owner and immutable read-only config |
| PVCs | Remove cross-Pod RWO sharing; retain only single-owner claims |
| Services | Separate API, messaging, and required internal listeners |
| Ingress | Route external traffic only to required API/messaging services |
| NetworkPolicy | Add after connectivity is proven |
| Taskfile | Update only if phase composition or validation tasks change |
| Helm | Do not introduce Helm; preserve Kustomize conventions |

## 11. Phased migration

### Phase 0 — Exact artifact verification and UserManager gate definition

Obtain the exact image digest and inspect:

- `start-tak.sh`
- `firstrun_rm.sh`
- `TAKIgniteConfig.example.cluster.xml`
- `TAKIgniteConfig.xsd`
- `IgniteConfigurationHolder.java` or compiled equivalent
- TAKCL/UserManager discovery classes or compiled equivalent
- `UserManager.jar`, `enable_user.sh`, and the exact `takrmapi` invocation path
- bundled Ignite version and dependencies
- official cluster startup/readiness scripts
- retention and plugin-manager cluster behavior

Acceptance: exact JVM option ordering, `exec`, signal handling, profiles, runtime ports, RBAC resources, namespace/Service behavior, TAK Server versus UserManager discovery differences, mounted-file requirements, and cluster support are documented. No functional `enable_user.sh` test is required in Phase 0; that test belongs to Phase 4 after a disposable dedicated-Ignite topology exists.

Rollback: none; no production change.

### Phase 1 — Deterministic startup

Remove concurrent shared-file generation and assign one owner to generated configuration and CA files.

Acceptance: repeated restarts produce identical files with no races; current single-Pod behavior remains functional.

Rollback: restore prior image/configuration.

### Phase 2 — Runtime port and memory baseline

Capture per-container `ss -ltnp` ownership and the measured memory baseline before changing Ignite topology. Include JVM native/off-heap usage, embedded Ignite usage, and Linkerd proxy overhead.

Acceptance: every proposed Service port has a runtime owner; every proposed NetworkPolicy flow has a measured listener; the target memory model includes the dedicated Ignite JVM and additional proxies and supports an explicit capacity decision against the available node budget.

Rollback: none; measurement only.

### Phase 3 — PID 1 and probes

Make Java PID 1 with `exec` and add conservative process-specific probes.

Acceptance: Java is PID 1, SIGTERM produces clean shutdown, and probes cannot be satisfied by another container.

Rollback: restore prior startup script/probes.

### Phase 4 — Dedicated Ignite and UserManager proof

Add one Ignite workload and a headless Service named `takserver-ignite`. Enable cluster mode only after Phase 0 confirms the exact TAK Server and UserManager semantics. Do not rename the Service to `tak-ignite` based on repository naming preferences.

Acceptance:

- Ignite Pod is ready.
- RBAC is minimal and correct.
- TAK processes join Ignite.
- Discovery retries stop.
- UserManager/TAKCL operations, including `enable_user.sh`, succeed from `takrmapi`.
- Messaging and API functional tests pass.

This is the first phase that performs the functional UserManager test against dedicated Ignite. Phase 0 is static verification only unless a separate disposable test topology is deliberately created.

Rollback: restore empty standalone Ignite configuration and remove Ignite resources.

### Phase 5 — API separation and atomic `takrmapi` migration

Move API to its own Deployment and Service and switch `takrmapi` to the API Service DNS in the same release. `takrmapi` cannot retain `https://127.0.0.1:8443` after API leaves the Pod.

If atomic migration is not operationally possible, introduce a temporary proxy inside the `takrmapi` Pod that preserves the loopback endpoint and forwards to the API Service. The proxy must validate the API certificate, have its own readiness check, and be removed only after the DNS path is proven. The rollback path is then either the previous aggregate Pod or the proxy configuration, not a return to loopback with no local API.

Acceptance: HTTPS works, certificate validation succeeds, `takrmapi` healthcheck and API polling pass through the new path, and external API routing is correct.

Rollback: restore API to the aggregate Pod.

### Phase 6 — Messaging separation

Move messaging to its own Deployment and Service.

Acceptance: external TAK message flow works, 8089 is container-specific, and Ignite communication works across Pod IPs.

Rollback: restore messaging to the aggregate Pod.

### Phase 7 — Configuration separation

Move configuration to its own Deployment and keep it internal.

Acceptance: dependent services retrieve centralized configuration and no configuration interface is externally exposed.

Rollback: restore configuration to the aggregate Pod.

### Phase 8 — Retention and plugin manager

Move each optional process independently.

Acceptance: each starts independently and failure does not remove API or messaging endpoints from routing.

Rollback: restore the affected process to the aggregate Pod or temporarily disable only that optional component.

### Phase 9 — NetworkPolicy and Linkerd hardening

Add only verified flows and exact Ignite port exclusions.

Acceptance: allowed flows work, denied flows are denied, TAK TLS/mTLS remains intact, and Linkerd metrics are normal.

Rollback: remove only the new policies/annotations.

### Phase 10 — Synthetic monitoring

Add external API, certificate, UI, and synthetic TAK message-flow monitoring. Keep synthetic monitoring separate from Kubernetes liveness.

## 12. Kind validation

Task commands inspected:

```text
task --list
task cluster:create
task cluster:wait
task check-kubecontext
task deploy:local
task deploy
task cluster:delete
task kustomize:build
```

Repository kind context:

```text
kind-opendefence-kind
```

Commands used during planning:

```bash
kind create cluster --name opendefence-kind --config kind-config.yaml
kubectl config current-context
kubectl cluster-info --context kind-opendefence-kind
kubectl kustomize --enable-helm k8s/app-tak/overlays/local
kubectl apply --dry-run=client -f /tmp/app-tak-local.yaml
kubectl apply --dry-run=server -f /tmp/app-tak-local.yaml
kind delete cluster --name opendefence-kind
```

Observed:

- Kustomize rendering succeeded.
- Client-side dry-run recognized core resources.
- Server-side dry-run recognized core resources after creating only the disposable `app-tak` namespace.
- Admission could not validate cert-manager, External Secrets, CNPG, or Traefik custom resources because their CRDs were not installed.
- No Pods were started.
- Private images, credentials, certificates, PostgreSQL, Linkerd, and external DNS were unavailable for functional validation.
- The disposable cluster was destroyed successfully.
- The later RBAC prerequisite change was rendered and checked statically; no application workload was deployed or split.

This validates rendering and partial admission only. It does not validate startup, Ignite discovery, TAK inter-process communication, or end-to-end operation.

## 13. Risks

| Risk | Likelihood | Impact |
|---|---:|---:|
| 5.7.43 hardcodes incompatible namespace/service | High | Critical |
| RWO PVCs cannot be shared across Pods/nodes | High | Critical |
| Shared startup-generation races | High | High |
| Total memory exceeds cluster budget after dedicated Ignite and proxies | High | High |
| Incomplete Ignite port exclusions | Medium | Critical |
| Retention/plugin behavior differs in cluster mode | Medium | High |
| UserManager/TAKCL hardcodes incompatible namespace or Service | High | Critical |
| `enable_user.sh` loses required files or connectivity after separation | High | Critical |
| API certificate hostname mismatch | Medium | High |
| Missing Ignite Kubernetes RBAC | Medium | High |
| Optional readiness accidentally gates main traffic | Medium | Medium |
| Single Ignite replica failure | Certain | High |

## 14. Human decisions required

1. Can the exact 5.7.43 image, TAKCL/UserManager artifacts, and startup scripts be inspected?
2. Does TAK Server honor `igniteClusterNamespace` while UserManager/TAKCL hardcodes `takserver`?
3. Is namespace `app-tak` fixed, or may TAK use the namespace expected by UserManager?
4. What memory budget is actually available, and what baseline observation window is representative?
5. Is one-Ignite availability acceptable?
6. Which TAK listeners must remain externally reachable?
7. Is federation in scope?
8. Can configuration and certificate state be converted from RWO files to Secrets/ConfigMaps?
9. Can logs move from shared files to stdout?
10. Is controlled downtime acceptable for migration phases?

## Recommendation

Proceed with artifact verification, deterministic startup, `exec`, improved probes, runtime port ownership measurement, and memory baseline collection in a disposable or non-production environment. These phases may proceed independently.

Do not begin the full Pod split until exact 5.7.43 TAK Server and UserManager/Ignite behavior, the required `takserver-ignite` Service/namespace handling, `enable_user.sh` from the separated `takrmapi` Pod, storage ownership, runtime port ownership, measured memory capacity, and Linkerd/NetworkPolicy connectivity are proven.

The smallest supportable target is one Pod per TAK process, one Ignite server, and `takrmapi` plus nginx together—but only after those prerequisites are satisfied.
