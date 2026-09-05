# External endpoints

Domains and ports the cloud deployment exposes. `<domain>` is the per-deployment domain,
used via the Zarf variable `###ZARF_VAR_OPENDEFENCE_HOST###` in the k8s manifests.

## Domains

Resolve to the cluster external IP. Served by Traefik on 443, except `kc` (own TLS on 9443).

| FQDN | Usage |
|------|-------|
| `<domain>`            | RASENMAEHER UI + API, matrix `.well-known` |
| `mtls.<domain>`       | mTLS UI/API |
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

tak (`app-tak/tak-server-external`)
| Port | Proto | Usage |
|------|-------|-------|
| 8089 | TCP | CoT streaming / config |
| 8443 | TCP | secure (client cert) |
| 9000 | TCP | federation v1 (listener disabled: `v1enabled="false"`) |
| 9001 | TCP | federation v2 — **must be open inbound for federation to work** |
| 9002 | TCP | federation token auth |
| 8090–8094 | TCP | data feeds 1–5 |

Federation (9001) is mutual TLS against the *deployment* CA, not Let's Encrypt: the
identity comes from the `tak-federation` Certificate, and Let's Encrypt no longer issues
the `clientAuth` EKU that the dialing side needs. Peers are named by
`TAK_FEDERATION_PEERS`; see `k8s/app-tak/base/scripts/federation-init.sh`.
