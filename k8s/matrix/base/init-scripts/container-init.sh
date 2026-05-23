#!/bin/bash -l
set -e
TRAEFIK_IP="$(getent ahostsv4 traefik.traefik-system | awk '{ print $1 }' | head -1)"
KC_IP="$(getent ahostsv4 opendefense-keycloak.opendefense-system | awk '{ print $1 }' | head -1)"

awk '!/.*localmaeher.*/' /etc/hosts >/etc/hosts.new && cat /etc/hosts.new >/etc/hosts
echo "$TRAEFIK_IP localmaeher.dev.pvarki.fi" >>/etc/hosts
echo "$TRAEFIK_IP mtls.localmaeher.dev.pvarki.fi" >>/etc/hosts
echo "$TRAEFIK_IP matrix.localmaeher.dev.pvarki.fi" >>/etc/hosts
echo "$TRAEFIK_IP synapse.localmaeher.dev.pvarki.fi" >>/etc/hosts
echo "$KC_IP kc.localmaeher.dev.pvarki.fi" >>/etc/hosts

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

cp /ca_public/intermediate_ca.pem /usr/local/share/ca-certificates/ica.crt
cp /ca_public/root_ca.pem /usr/local/share/ca-certificates/ca.crt
update-ca-certificates

if [ -f /data/persistent/public/mtlsclient.pem ]; then
  echo "mTLS certificates exist, skipping kw_product_init."
else
  /kw_product_init init /pvarki/kraftwerk-init.json
  sleep 2
fi

if [ "${NGINX_HTTPS_PORT}" == "443" ]; then
  export MTLS_BASEURL="mtls.${SERVER_DOMAIN}"
else
  export MTLS_BASEURL="mtls.${SERVER_DOMAIN}:${NGINX_HTTPS_PORT}"
fi

cat <<EOF > /tmp/manifest.json
{
  "rasenmaeher": {
    "mtls": {
      "base_uri": "${MTLS_BASEURL}"
    },
    "kc": {
      "base_uri": "${KCDOMAIN}",
      "realm": "${KCREALM}"
    }
  },
  "oidc": {
    "client_registration": {
      "client_name": "Synapse"
    }
  }
}
EOF

MAX_RETRIES=5
COUNT=0
until /kc_client_init get_jwt /tmp/manifest.json || [ $COUNT -eq $MAX_RETRIES ]; do
  echo "JWT fetch failed, retrying in 2s..."
  sleep 2
  ((COUNT++))
done

/kc_client_init register_oidc /tmp/manifest.json

if [ -f /data/persistent/firstrun.done ]; then
  echo "First run already done"
else
  date -u +"%Y%m%dT%H%M" >/data/persistent/firstrun.done
fi
