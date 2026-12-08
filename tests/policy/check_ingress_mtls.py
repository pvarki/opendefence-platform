"""Static checks of the Traefik routes that use a client certificate.

Run it from the repository root: uv run --with pyyaml python tests/policy/check_ingress_mtls.py

Check 1: all hosts of one certificate use one TLS option. A browser can send a
request for one host on an open HTTP/2 connection to another host of the same
certificate. Traefik answers such a request with 421 when the TLS options of the
two hosts are different, and WebKit does not try again on a new connection.

Check 2: each route with the client certificate TLS option has the certificate
middleware chain. The TLS option only asks for a certificate, so the chain is
what refuses a request without a valid one.

shortcut: reads the source files, not the kustomize output; change this when a
kustomize patch starts to edit an IngressRoute or a Certificate.
"""

import re
import sys
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2] / "k8s"
MTLS_OPTION = "mtls-optional"
CHAIN_PREFIX = "mtls-chain"
# Routes that are open without a client certificate on purpose:
# (IngressRoute name, text in the match rule).
OPEN_ROUTES = {
    ("tak-ephemeral", "Host(`tak-ephemeral."),
    ("rmui-mtls", "PathPrefix(`/ca`)"),
}
HOST = re.compile(r"Host\(`([^`]+)`\)")


def documents() -> Iterator[tuple[str, Path, dict[str, Any]]]:
    """The IngressRoute and Certificate documents, each with its overlay name ("" for a base)."""
    for path in sorted(ROOT.rglob("*.yaml")):
        parts = path.relative_to(ROOT).parts
        if "charts" in parts or "crds" in parts:
            continue
        text = path.read_text(encoding="utf-8")
        if "kind: IngressRoute" not in text and "kind: Certificate" not in text:
            continue
        overlay = parts[parts.index("overlays") + 1] if "overlays" in parts else ""
        for doc in yaml.safe_load_all(text):
            if isinstance(doc, dict) and doc.get("kind") in (
                "IngressRoute",
                "Certificate",
            ):
                yield overlay, path, doc


def check() -> list[str]:
    """Return one message for each problem."""
    errors: list[str] = []
    # overlay -> host -> TLS option names, and overlay -> certificate -> hosts
    options: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    certificates: dict[str, dict[str, list[str]]] = defaultdict(dict)
    for overlay, path, doc in documents():
        name = doc["metadata"]["name"]
        spec = doc.get("spec") or {}
        if doc["kind"] == "Certificate":
            certificates[overlay][name] = spec.get("dnsNames") or []
            continue
        if "websecure" not in (spec.get("entryPoints") or ["websecure"]):
            continue
        option = ((spec.get("tls") or {}).get("options") or {}).get("name", "default")
        for route in spec.get("routes") or []:
            match = route.get("match", "")
            for host in HOST.findall(match):
                options[overlay][host].add(option)
            if option != MTLS_OPTION:
                continue
            chained = any(
                m.get("name", "").startswith(CHAIN_PREFIX)
                for m in route.get("middlewares") or []
            )
            allowed = any(
                name == route_name and text in match for route_name, text in OPEN_ROUTES
            )
            if not chained and not allowed:
                errors.append(
                    f"{path.relative_to(ROOT.parent)}: route `{match}` of IngressRoute {name} uses {MTLS_OPTION} "
                    f"but has no {CHAIN_PREFIX} middleware. Add the chain, or add the route to OPEN_ROUTES "
                    "if it must be open without a client certificate."
                )
    for overlay, by_certificate in certificates.items():
        # A base route counts for each overlay.
        hosts = {**options[""], **options[overlay]}
        for certificate, names in by_certificate.items():
            used = {host: sorted(hosts[host]) for host in names if host in hosts}
            if len({option for found in used.values() for option in found}) > 1:
                errors.append(
                    f"overlay {overlay or 'base'}: the hosts of certificate {certificate} use different TLS options "
                    f"({used}). Use one option for all of them, or browsers get 421 Misdirected Request."
                )
    if not any(options.values()) or not any(certificates.values()):
        errors.append(
            "found no IngressRoute or no Certificate; the check reads the wrong files"
        )
    return errors


if __name__ == "__main__":
    problems = check()
    for problem in problems:
        print(problem, file=sys.stderr)
    sys.exit(1 if problems else 0)
