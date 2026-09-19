#!/bin/bash -l
set -e
# Make sure the persistent directories exist
test -d /data/persistent/private || ( mkdir -p /data/persistent/private && chmod og-rwx /data/persistent/private )
test -d /data/persistent/public || mkdir -p /data/persistent/public

# Match docker takintegration/container-init.sh: TAKCL UserManager.jar discovers
# CoreConfig.xml and TAKIgniteConfig.xml under /opt/tak when env vars are unset.
TR=/opt/tak
mkdir -p "${TR}"
if [[ ! -L "${TR}/certs" ]]; then
  ln -f -s "${TR}/data/certs/" "${TR}/certs"
fi
if [[ ! -L "${TR}/TAKIgniteConfig.xml" ]]; then
  ln -f -s "${TR}/data/TAKIgniteConfig.xml" "${TR}/TAKIgniteConfig.xml"
fi
if [[ ! -L "${TR}/CoreConfig.xml" ]]; then
  ln -f -s "${TR}/data/CoreConfig.xml" "${TR}/CoreConfig.xml"
fi

# Handle external JWT public key if provided
if [ -n "$EXTERNAL_JWT_PUBKEY_B64" ]; then
    echo "$EXTERNAL_JWT_PUBKEY_B64" | base64 -d > ${JWT_PUBKEY_PATH:-/data/persistent/public}/external.pub
fi

# Copy JWT public keys
if [ -d /pvarki/publickeys ]
then
  cp /pvarki/publickeys/*.pub ${JWT_PUBKEY_PATH:-/data/persistent/public}/
fi

# CA trust comes from the trust-manager-synced opendefence-bundle ConfigMap
# mounted at /pvarki-ca (concatenated root + intermediate PEM in one file).
if [ -f /pvarki-ca/opendefence-ca-cert.pem ]; then
    cp /pvarki-ca/opendefence-ca-cert.pem /usr/local/share/ca-certificates/opendefence-ca.crt
fi

# LE staging roots; staging deployments only, otherwise the image store already suffices.
if [ "$LETSENCRYPT_ENVIRONMENT" = staging ] && [ -f /le-trust/letsencrypt-ca.pem ]; then
    cp /le-trust/letsencrypt-ca.pem /usr/local/share/ca-certificates/letsencrypt-staging.crt
fi

update-ca-certificates
