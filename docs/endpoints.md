# External endpoints

Domains and ports the cloud deployment exposes. `<domain>` is the per-deployment domain,
used via the Zarf variable `###ZARF_VAR_OPENDEFENCE_HOST###` in the k8s manifests.

## Domains

Resolve to the cluster external IP. Served by Traefik on 443, except `kc` (own TLS on 9443) and `mumble`. Names but `mumble` are SANs of one of two certificates: `mtls-tls` for the hosts that request a client certificate on 443 (`mtls`, `bl`, `mtx`, `tak`, `tak-ephemeral`, `cryptpad`, `sandbox.cryptpad`, `rmcryptpad`, `matrix`), `public-tls` for the rest. All hosts of `mtls-tls` use the TLS option `mtls-optional`; the middleware chain `mtls-chain` on each route refuses a request without a valid client certificate. A browser can use one HTTP/2 connection for all hosts of a certificate, and Traefik answers 421 when the TLS options of two such hosts are different. `tests/policy/check_ingress_mtls.py` checks both rules.

| FQDN | Usage |
|------|-------|
| `<domain>`            | RASENMAEHER UI + API, matrix `.well-known`; under `/cryptpad_websocket`: the CryptPad WebSocket (see below) |
| `mtls.<domain>`       | mTLS UI/API; under `/ui/mumble`: voice UI remote, admin API, voice tickets and the browser voice WebSocket (voice-gateway) |
| `bl.<domain>`         | Battlelog integration |
| `mtx.<domain>`        | MediaMTX integration API |
| `mumble.<domain>`     | Voice: Murmur on TCP 64738 with its own deployment-CA certificate |
| `tak.<domain>`        | TAK integration API / Admin UI |
| `tak-ephemeral.<domain>`    | TAK ephemeral API |
| `cryptpad.<domain>`         | CryptPad app; a page load (`Sec-Fetch-Dest: document`) without a valid certificate gets the `od-open.html` page (from the RASENMAEHER UI image) in place of the 403. The page can open the link in the OpenDefence app |
| `sandbox.cryptpad.<domain>` | CryptPad sandbox |
| `rmcryptpad.<domain>`       | CryptPad integration API / OIDC issuer |
| `kc.<domain>`         | Keycloak (on 9443); the password form shows the sign-in handoff link (login theme `opendefence`), except for the MAS client |
| `matrix.<domain>`     | Matrix integration API |
| `synapse.<domain>`    | Synapse homeserver |
| `mas.<domain>`        | Matrix Authentication Service; `/authorize` returns the sign-in handoff page (from the RASENMAEHER UI image) unless the request has the `od_skip_handoff` cookie |
| `matrix-rtc.<domain>` | Element Call (LiveKit) |
| `grafana.<domain>`    | Grafana |

### CryptPad WebSocket

WebKitGTK (Linux desktop app) cannot answer a client certificate request on a WebSocket, so CryptPad opens its WebSocket at `wss://<domain>/cryptpad_websocket` (`CRYPTPAD_WEBSOCKET_URL`), on `public-tls` without a certificate request. Every request to `cryptpad.<domain>/api/config` that passes `mtls-chain` also passes the middleware `cryptpad-ws-ticket`, which has rmapi (`/api/v1/internal/cryptpad-ws/ticket`) set the cookie `od_cpws`: a ticket for the certificate, valid 24 h. On `<domain>/cryptpad_websocket` the middleware `cryptpad-ws-check` has rmapi (`/api/v1/internal/cryptpad-ws/check`) refuse with 403 a connection without a valid ticket, with an `Origin` other than `https://cryptpad.<domain>`, or whose certificate is no longer `GOOD`. On success rmapi returns `X-Cryptpad-Ws-Serial` and `X-Cryptpad-Ws-Not-After`, which Traefik passes to CryptPad (`strip-identity-headers` drops client copies on every route). Every 59 s CryptPad asks rmapi (`/api/v1/internal/cryptpad-ws/status/<serial>`, `CRYPTPAD_WS_STATUS_URL`; linkerd lets only the `cryptpad` ServiceAccount call it) whether the certificate is still `GOOD`. A healthy socket stays open, a revoked certificate's socket closes within about a minute, and an expired one closes at `notAfter`. `wss://cryptpad.<domain>/cryptpad_websocket` behind `mtls-chain` stays as before.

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

mumble (`app-mumble/murmur`), on `mumble.<domain>`
| Port | Proto | Usage |
|------|-------|-------|
| 64738 | TCP | Mumble control and voice (TLS, TAK client certificate required). No UDP: Mumble's UDP crypto is OCB2 |

tak (`app-tak/tak-server-external`)
| Port | Proto | Usage |
|------|-------|-------|
| 8089 | TCP | CoT streaming / config |
| 8443 | TCP | secure (client cert) |
| 9000 | TCP | federation v1 |
| 9001 | TCP | federation v2 |
| 9002 | TCP | federation auth |
| 8090–8094 | TCP | data feeds 1–5 |
