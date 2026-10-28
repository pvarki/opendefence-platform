#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="/data"
CERT_DIR="$DATA_DIR/certs"
CONFIG_TEMPLATE="/opt/synapse/templates/homeserver.yaml"
CONFIG_FILE="$DATA_DIR/homeserver.yaml"
REGISTRATION_TEMPLATE="/opt/synapse/templates/lk-jwt-registration.yaml"
REGISTRATION_FILE="$DATA_DIR/lk-jwt-registration.yaml"

/opt/synapse/scripts/init_certs.sh

: "${SYNAPSE_PUBLIC_BASEURL:?SYNAPSE_PUBLIC_BASEURL must be set}"
: "${DEPLOYMENT_NAME:?DEPLOYMENT_NAME must be set}"
: "${MAS_ENDPOINT:?MAS_ENDPOINT must be set}"
: "${LIVEKIT_JWT_URL:?LIVEKIT_JWT_URL must be set}"
: "${LIVEKIT_AS_TOKEN:?LIVEKIT_AS_TOKEN must be set}"
: "${LIVEKIT_HS_TOKEN:?LIVEKIT_HS_TOKEN must be set}"

if [[ ! -f "$CONFIG_FILE" ]]; then
  echo "Creating homeserver.yaml..."

  case "${SYNAPSE_FEDERATION:-*}" in
    off|false|no)
      echo "Federation: disabled"
      export SYNAPSE_FEDERATION_CONFIG="# Federation disabled — no server-to-server traffic allowed.
federation_domain_whitelist: []"
      ;;
    "*"|"")
      echo "Federation: open (all servers)"
      export SYNAPSE_FEDERATION_CONFIG="# Federation open — this server can communicate with any Matrix server."
      ;;
    *)
      echo "Federation: allowlist — ${SYNAPSE_FEDERATION}"
      DOMAIN_LINES=$(echo "${SYNAPSE_FEDERATION}" | tr ',' '\n' | sed 's/^[[:space:]]*/  - /' | sed 's/[[:space:]]*$//')
      export SYNAPSE_FEDERATION_CONFIG="# Federation restricted to listed servers only.
federation_domain_whitelist:
${DOMAIN_LINES}"
      ;;
  esac

  mkdir -p "$DATA_DIR"
  envsubst < "$CONFIG_TEMPLATE" > "$CONFIG_FILE"
  chmod 600 "$CONFIG_FILE"

  envsubst < "$REGISTRATION_TEMPLATE" > "$REGISTRATION_FILE"
  chmod 600 "$REGISTRATION_FILE"
fi

# In Kubernetes, postgres hostname comes from POSTGRES_HOST env var set by CNPG secret
wait-for-it.sh "${POSTGRES_HOST}:5432" --timeout=60 -- echo "Postgres is up!"

echo "Starting Synapse..."
python -m synapse.app.homeserver --config-path "$CONFIG_FILE"
