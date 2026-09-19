#!/bin/bash -l
set -e

# TODO: Remove this script + the one in python-mediamtx-rmmtxauthz once
# docker-rasenmaeher-integration is deprecated.

echo "No container init required :D"

# LE staging roots; staging deployments only. The Bundle only ever carries the roots of the
# deployment's own ACME environment, so production cannot pick up a staging root here.
if [ "$LETSENCRYPT_ENVIRONMENT" = staging ] && [ -f /le-trust/letsencrypt-ca.pem ]; then
    cp /le-trust/letsencrypt-ca.pem /usr/local/share/ca-certificates/letsencrypt-staging.crt
    update-ca-certificates
fi
