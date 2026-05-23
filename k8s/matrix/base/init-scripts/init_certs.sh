#!/usr/bin/env bash
set -euo pipefail

CERT_DIR="${CERT_DIR:-/data/certs}"
mkdir -p "$CERT_DIR"

SERVER_CRT="$CERT_DIR/${SERVER_DOMAIN}.crt"
SERVER_KEY="$CERT_DIR/${SERVER_DOMAIN}.key"

if [[ ! -f "$SERVER_CRT" || ! -f "$SERVER_KEY" ]]; then
    echo "Generating self-signed cert for $SERVER_DOMAIN..."
    openssl req -x509 -newkey rsa:2048 -keyout "$SERVER_KEY" -out "$SERVER_CRT" \
        -days 3650 -nodes -subj "/CN=${SERVER_DOMAIN}"
    echo "Self-signed cert created."
fi
