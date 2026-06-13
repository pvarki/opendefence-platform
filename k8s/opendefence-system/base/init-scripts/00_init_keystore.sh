#!/usr/bin/env -S /bin/bash
KCI_SERVER_KEY_FILENAME="${KCI_SERVER_KEY_FILENAME:-/le_certs/rasenmaeher/privkey.pem}"
KCI_SERVER_CERT_FILENAME="${KCI_SERVER_CERT_FILENAME:-/le_certs/rasenmaeher/fullchain.pem}"
DATADIR="/bitnami/keycloak"

pushd $DATADIR >> /dev/null

openssl list -providers 2>&1 | grep "\(invalid command\|unknown option\)" >/dev/null
if [ $? -ne 0 ] ; then
  echo "Using legacy provider"
  LEGACY_PROVIDER="-legacy"
fi


echo "(re)Add TLS keys to keystore"
# We have to do this pkcs12 song and dance because keytool can't import private keys directly
# Create kcserver.p12 using certificates from RM
openssl pkcs12 ${LEGACY_PROVIDER} -export -out kcserver.p12 \
  -inkey "${KCI_SERVER_KEY_FILENAME}" \
  -in "${KCI_SERVER_CERT_FILENAME}" \
  -name "${KCI_SERVER_HOSTNAME}" \
  -passout pass:${KC_HTTPS_KEY_STORE_PASSWORD}

# Remove the old key (if exists)
echo "LE server cert & key"
keytool -delete \
  -alias "${KCI_SERVER_HOSTNAME}" \
  -keystore kcserver-keys.jks \
  -storepass "${KC_HTTPS_KEY_STORE_PASSWORD}"
# Create the Java keystore and import kcserver.p12
keytool -importkeystore -srcstoretype PKCS12 \
  -destkeystore kcserver-keys.jks \
  -srckeystore kcserver.p12 \
  -alias "${KCI_SERVER_HOSTNAME}" \
  -srcstorepass "${KC_HTTPS_KEY_STORE_PASSWORD}" \
  -deststorepass "${KC_HTTPS_KEY_STORE_PASSWORD}" \
  -destkeypass "${KC_HTTPS_KEY_STORE_PASSWORD}"

# NOTE: the HTTPS truststore (KC_HTTPS_TRUST_STORE_FILE) is no longer generated here.
# It is the trust-manager `ca-bundle` ConfigMap (bundle.jks) mounted at /trust by the
# deployment, which already contains the root + intermediate CA. This removes the
# dependency on the /ca_public hostPath, which is not populated in the cloud deployment.

popd
