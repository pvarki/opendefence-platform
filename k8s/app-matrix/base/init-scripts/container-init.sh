#!/bin/bash -l
set -e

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

if [ -f /data/persistent/firstrun.done ]; then
  echo "First run already done"
else
  date -u +"%Y%m%dT%H%M" >/data/persistent/firstrun.done
fi
