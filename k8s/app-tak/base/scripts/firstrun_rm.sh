#!/usr/bin/env -S /bin/bash
set -euo pipefail
TR=/opt/tak

mkdir -p "${TR}/data/logs" "${TR}/data/certs/files"

if [[ ! -f "${TR}/data/certs/files/fed-truststore.jks" ]]; then
  cp /tak-truststore/truststore.jks "${TR}/data/certs/files/fed-truststore.jks"
fi

openssl pkcs12 -export -in /mtls-tls/tls.crt -inkey /mtls-tls/tls.key \
  -out /tak-https-keystore/takserver-https.p12 -passout env:TAKSERVER_CERT_PASS

if [[ -f "${TR}/data/firstrun.done" ]]; then
  exit 0
fi

PGPASSWORD="${POSTGRES_PASSWORD:?}" psql -v ON_ERROR_STOP=1 -h "${POSTGRES_ADDRESS:?}" \
  -U "${POSTGRES_USER:?}" "${POSTGRES_DB:?}" --single-transaction --file /opt/scripts/takdb_base.sql
java -jar "${TR}/db-utils/SchemaManager.jar" \
  -url "jdbc:postgresql://${POSTGRES_ADDRESS}:5432/${POSTGRES_DB}" \
  -user "${POSTGRES_USER}" -password "${POSTGRES_PASSWORD}" upgrade
date -u +"%Y%m%dT%H%M" >"${TR}/data/firstrun.done"
