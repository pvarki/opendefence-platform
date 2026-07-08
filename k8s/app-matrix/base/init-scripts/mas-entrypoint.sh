#!/usr/bin/env bash
set -euo pipefail

# Install the trust-manager CA bundle (root + intermediate) into the OS trust store.
if [[ -d "/trust" ]]; then
  echo "Installing custom CAs from /trust into OS trust store..."
  mkdir -p /usr/local/share/ca-certificates/

  for pem in /trust/*.pem; do
    [[ -f "$pem" ]] || continue
    base=$(basename "$pem" .pem)
    echo "  -> installing $pem as ${base}.crt"
    cp "$pem" "/usr/local/share/ca-certificates/${base}.crt"
  done

  update-ca-certificates --fresh
  echo "CA store updated."
else
  echo "WARNING: /trust directory not found."
fi

# mas-cli's HTTP client (rustls) honours SSL_CERT_FILE before the system store
export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
export SSL_CERT_DIR=/etc/ssl/certs

DATA_DIR="/data"
CONFIG_TEMPLATE="/opt/mas/templates/config.yaml"
CONFIG_FILE="$DATA_DIR/config.yaml"

# Register OIDC client in Keycloak on first boot
MANIFEST="/pvarki/kraftwerk-init.json"
OIDC_FILE="$DATA_DIR/oidc/registration.json"
if [[ ! -f "$OIDC_FILE" ]]; then
  [[ -f "$MANIFEST" ]] || { echo "FATAL: $MANIFEST not found"; exit 1; }
  mkdir -p "$DATA_DIR/public" "$DATA_DIR/oidc"
  /kc_client_init get_jwt --datapath "$DATA_DIR" "$MANIFEST"
  /kc_client_init register_oidc --datapath "$DATA_DIR" "$MANIFEST"
fi

KC_CLIENT_ID=$(jq -r '.client_id' "$OIDC_FILE")
KC_CLIENT_SECRET=$(jq -r '.client_secret' "$OIDC_FILE")
export KC_CLIENT_ID KC_CLIENT_SECRET

: "${MAS_CLIENT_ID:?MAS_CLIENT_ID must be set}"
export MAS_CLIENT_SECRET="${MAS_ADMIN_CLIENT_SECRET:?MAS_ADMIN_CLIENT_SECRET must be set}"

: "${MAS_PUBLIC_BASE:?MAS_PUBLIC_BASE must be set}"
: "${KC_ISSUER:?KC_ISSUER must be set}"

# Generate signing keys on first boot; persisted in the /data volume.
mkdir -p "$DATA_DIR/keys"

if [[ ! -f "$DATA_DIR/keys/rsa.pem" ]]; then
  echo "Generating RSA signing key..."
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$DATA_DIR/keys/rsa.pem"
  chmod 600 "$DATA_DIR/keys/rsa.pem"
fi
if [[ ! -f "$DATA_DIR/keys/ec-p256.pem" ]]; then
  echo "Generating EC P-256 signing key..."
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$DATA_DIR/keys/ec-p256.pem"
  chmod 600 "$DATA_DIR/keys/ec-p256.pem"
fi

# 32 bytes of hex; must never change after first start
: "${MAS_ENCRYPTION_SECRET:?MAS_ENCRYPTION_SECRET must be set}"

: "${MAS_WEB_BIND:?MAS_WEB_BIND must be set}"
: "${MAS_SYNAPSE_ENDPOINT:?MAS_SYNAPSE_ENDPOINT must be set}"

echo "Rendering MAS config..."
envsubst <"$CONFIG_TEMPLATE" >"$CONFIG_FILE"
chmod 600 "$CONFIG_FILE"

wait-for-it.sh "${POSTGRES_HOST}:5432" --timeout=30 -- echo "Postgres is up!"

mas-cli config check --config "$CONFIG_FILE"

echo "Starting MAS..."
exec mas-cli server --config "$CONFIG_FILE"
