# SCEP device enrolment

An MDM enrols managed phones into the deployment over SCEP. The responder runs in
`opendefence-scep` and answers at `https://<domain>/scep`. Each device becomes a user under the
name its MDM gives it: the common name of its certificate request is its callsign. The responder
and the rmapi and UI changes it
needs are unmerged branches, pinned by digest except the cloud UI, whose image name follows the
theme. The design is described in `docker-rasenmaeher-integration` on branch
`feat/scep-integration`, in `docs/scep.rst`.

## Turn it on

Nothing to set at deploy time. Device enrolment starts closed: an admin opens it in the admin UI,
on the MDM page, with **Open for 2 hours**, and it closes itself when the time runs out. **Close
now** turns it off at once. While it is closed rmapi refuses every device before it looks at the
request.

The same page shows the SCEP URL and the challenge. rmapi makes the challenge and checks it; the
responder only passes each device's challenge on, so the cluster never holds it. It is not a
secret: the MDM hands it to every device. The open window is what gates enrolment: while it is
open, whoever holds the challenge can enrol a device under any free name, so open it only while
phones are being enrolled.

## Connect the MDM

Nothing in the cluster talks to an MDM, so the MDM's API token never enters the cluster. On the
MDM page, **Copy settings for the MDM connector** gives one line with the SCEP URL, the challenge
and the closing time. The odmdm-connector project, run on an operator's machine, takes that line
and configures the MDM. An MDM that can send a fixed SCEP challenge and put the device's name in
the certificate request's common name can also be set up by hand with the SCEP URL and the
challenge.

Open enrolment when the phones are ready to enrol. Every opening makes a new challenge, so give it
to the MDM again before they do. The MDM page lists the phones as they arrive.

## Limit /scep to the MDM server's addresses

Optional, cloud only, off by default. Leave it off when phones call `/scep` themselves, as some
MDMs have them do: the allow-list would refuse every phone. Switch it on only when the MDM server
makes every call from known addresses.

To switch it on, add the component to `k8s/opendefence-scep/overlays/cloud/kustomization.yaml`,
build the package, and give the range at deploy time:

```yaml
components:
- source-allowlist
```

```bash
zarf package deploy <package> --set OPENDEFENCE_HOST=example.fi --set SCEP_SOURCE_RANGE=198.51.100.0/24 --confirm
```

`SCEP_SOURCE_RANGE` takes one range in CIDR form. Traefik refuses any other source with 403
before the rate limit counts the request. With the component on and the variable unset, the
middleware is invalid and the route stops serving: it fails closed.

What Traefik sees as the source address, from the manifests:

- **Cloud:** the caller's own address. Traefik listens on the node's ports 80 and 443 through
  `hostPort` (its Service is `ClusterIP`, so no load balancer or `externalTrafficPolicy` is
  involved), and the Linkerd proxy skips inbound 80 and 443. There is no proxy protocol, and no
  `forwardedHeaders.trustedIPs`, so a client cannot claim another address in `X-Forwarded-For`;
  the allow-list and the rate limit both use the connection's address. This holds only while
  nothing in front of the VM rewrites source addresses. That part is outside this repository: a
  load balancer or proxy put in front would make every caller look the same.
- **Local (kind):** not the caller's address. Ports 80 and 443 are Docker port mappings bound to
  `127.0.0.1`, so every request comes from the same Docker-side address. The allow-list does not
  work there and is not offered.

The rate limit (`scep-ratelimit`: 5 requests a second, bursts of 20) counts per source address.
When the MDM server forwards the phones' requests, all of them share that server's one budget, so
a large batch can be slowed by it. Locally all callers share one budget too.
