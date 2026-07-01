#!/bin/bash -l
set -e
KC_IP="$(getent ahostsv4 keycloak.opendefence-system | awk '{ print $1 }' | head -1)"

# matrixrmapi only needs the OIDC issuer (kc) resolvable — it reaches synapse via the
# synapse-server Service and rmapi via in-cluster svc DNS. /etc/hosts is shared pod-wide and
# synapse-entrypoint.sh manages the matrix/synapse names, so touch ONLY the kc line here
# (surgical clear, not a blanket wipe of the deployment domain). $SERVER_DOMAIN keeps the name
# correct in cloud (kc.<real-host>) so it resolves to the internal Keycloak ClusterIP, not the LB.
awk -v h="kc.${SERVER_DOMAIN}" 'index($0, h) == 0' /etc/hosts >/etc/hosts.new && cat /etc/hosts.new >/etc/hosts
echo "$KC_IP kc.${SERVER_DOMAIN}" >>/etc/hosts

test -d /data/persistent/private || ( mkdir -p /data/persistent/private && chmod og-rwx /data/persistent/private )
test -d /data/persistent/public || mkdir -p /data/persistent/public

if [ -n "$EXTERNAL_JWT_PUBKEY_B64" ]; then
    echo "$EXTERNAL_JWT_PUBKEY_B64" | base64 -d > ${JWT_PUBKEY_PATH:-/data/persistent/public}/external.pub
fi

if [ -d /pvarki/publickeys ]; then
  for f in /pvarki/publickeys/*.pub; do
    [ -f "$f" ] && cp "$f" "${JWT_PUBKEY_PATH:-/data/persistent/public}/"
  done
fi

# Install the trust-manager CA bundle (root + intermediate) into the OS trust store.
# Mounted from the `ca-bundle` ConfigMap at /trust (replaces the /ca_public hostPath,
# which is not populated in the cloud deployment).
cp /trust/ca-cert.pem /usr/local/share/ca-certificates/opendefence-ca-bundle.crt
update-ca-certificates

MAX_RETRIES=5
COUNT=0
until /kc_client_init get_jwt /pvarki/kraftwerk-init.json || [ $COUNT -eq $MAX_RETRIES ]; do
  echo "JWT fetch failed, retrying in 2s..."
  sleep 2
  ((COUNT++))
done

/kc_client_init register_oidc /pvarki/kraftwerk-init.json

if [ -f /data/persistent/firstrun.done ]; then
  echo "First run already done"
else
  date -u +"%Y%m%dT%H%M" >/data/persistent/firstrun.done
fi
