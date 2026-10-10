# External endpoints

Domains and ports the cloud deployment exposes. `<domain>` is the per-deployment domain,
used via the Zarf variable `###ZARF_VAR_OPENDEFENCE_HOST###` in the k8s manifests.

## Domains

Resolve to the cluster external IP. Served by Traefik on 443, except `kc` (own TLS on 9443). All names are SANs of the single `public-tls` certificate.

| FQDN | Usage |
|------|-------|
| `<domain>`            | RASENMAEHER UI + API, matrix `.well-known` |
| `mtls.<domain>`       | mTLS UI/API; voice UI remote and admin API under `/ui/mumble` |
| `bl.<domain>`         | Battlelog integration |
| `mtx.<domain>`        | MediaMTX integration API |
| `tak.<domain>`        | TAK integration API / Admin UI |
| `tak-ephemeral.<domain>`    | TAK ephemeral API |
| `cryptpad.<domain>`         | CryptPad app |
| `sandbox.cryptpad.<domain>` | CryptPad sandbox |
| `rmcryptpad.<domain>`       | CryptPad integration API / OIDC issuer |
| `kc.<domain>`         | Keycloak (on 9443) |
| `matrix.<domain>`     | Matrix integration API |
| `synapse.<domain>`    | Synapse homeserver |
| `mas.<domain>`        | Matrix Authentication Service |
| `matrix-rtc.<domain>` | Element Call (LiveKit) |
| `grafana.<domain>`    | Grafana |

## Ports

### HTTP(S) — Traefik
| Port | Proto | Usage |
|------|-------|-------|
| 80  | TCP | HTTP redirect + ACME challenge |
| 443 | TCP | all app ingress |

### keycloak
| Port | Proto | Usage |
|------|-------|-------|
| 9443 | TCP | keycloak (own TLS, hostPort) |

### Raw TCP/UDP — direct LoadBalancer

matrix-rtc / livekit (`app-matrix/matrix-rtc-media`)
| Port | Proto | Usage |
|------|-------|-------|
| 7881 | TCP | ICE/TCP |
| 7882 | UDP | media / RTP |
| 3478 | UDP | TURN |
| 5349 | TCP | TURN/TLS |

mediamtx (`app-mtx/mtx-server`)
| Port | Proto | Usage |
|------|-------|-------|
| 1936 | TCP | RTMPS |
| 8322 | TCP | RTSPS |
| 8890 | TCP | SRT |
| 8890 | UDP | SRT |
| 9888 | TCP | HLS |
| 9889 | TCP | WebRTC |
| 9996 | TCP | playback |
| 9997 | TCP | control API |

mumble (`app-mumble/murmur`), on `tak.<domain>` where the TAK clients already point
| Port | Proto | Usage |
|------|-------|-------|
| 64738 | TCP | Mumble control (TLS, TAK client certificate required) |
| 64738 | UDP | Mumble voice |

tak (`app-tak/tak-server-external`)
| Port | Proto | Usage |
|------|-------|-------|
| 8089 | TCP | CoT streaming / config |
| 8443 | TCP | secure (client cert) |
| 9000 | TCP | federation v1 |
| 9001 | TCP | federation v2 |
| 9002 | TCP | federation auth |
| 8090–8094 | TCP | data feeds 1–5 |
