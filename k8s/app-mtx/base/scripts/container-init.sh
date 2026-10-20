#!/bin/bash -l
set -e

# TODO: Remove this script + the one in python-mediamtx-rmmtxauthz once
# docker-rasenmaeher-integration is deprecated.

echo "No container init required"

# LE staging roots; staging deployments only.
if [ "$LETSENCRYPT_ENVIRONMENT" = staging ] && [ -f /le-trust/letsencrypt-ca.pem ]; then
    cp /le-trust/letsencrypt-ca.pem /usr/local/share/ca-certificates/letsencrypt-staging.crt
    update-ca-certificates
fi
