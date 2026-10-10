# mumble

Voice for the OpenDefence platform: Murmur (Mumble server) with certificate-only authentication.

`murmur-agent` runs as a sidecar next to Murmur and talks to it over Ice on localhost. It:

- authenticates every connection by its TAK client certificate: the chain must lead to the platform CA,
  the certificate must not be revoked (rmapi OCSP), and the callsign in the Mumble username must equal the
  certificate CN
- keeps the channel tree in place: `Units/` from a channel plan, plus `Teams/` and `Roles/` for the ATAK
  team colours and roles
- disconnects users whose certificate has been revoked

The design is in `VOICE-PLAN.md` in `markdown-opendefence-pm`.

## Development

```bash
uv sync
uv run pytest
uv run mypy src tests
```

The Ice bindings come from the container image (Ubuntu's `python3-zeroc-ice`, Ice 3.7, the same Ice that
Murmur links). Everything except `agent.py` is plain Python and is unit tested without Ice.

## Licence

GPL-2.0-only: `murmur-agent` uses ZeroC Ice, which is GPL-2.0-only. `MumbleServer.ice` is the Mumble
server's interface definition, under Mumble's BSD licence.
