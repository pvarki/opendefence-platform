#!/usr/bin/env bash
# Run only the cloud package's variable actions, without contacting a cluster.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export KUBECONFIG=/dev/null
cp zarf/cloud/letsencrypt-staging.pem "$tmp/staging.pem"
yq '
  (.variables[] | select(.name == "LE_STAGING_ROOTS_B64")).default = (load_str("zarf/cloud/letsencrypt-staging.pem") | @base64) |
  .components |= map(select(.name == "infra-phase2" or .name == "infra-phase3")) |
  del(.components[].manifests, .components[].healthChecks, .components[].actions.onDeploy.after) |
  .components[1].actions.onDeploy.after = [{"cmd":"echo \"$ZARF_VAR_ACME_DIRECTORY\" > directory; echo \"$ZARF_VAR_SERVER_CA_BUNDLE_B64\" > roots"}]
' zarf/cloud/zarf.template.yaml > "$tmp/zarf.yaml"
cd "$tmp"
zarf package create . --confirm --skip-sbom
deploy() {
  zarf package deploy ./zarf-package-*.tar.zst --confirm --set-variables "OPENDEFENCE_HOST=test.invalid$1" >/dev/null
}
for variable in DOCS_BASE_URL DOWNLOADS_BASE_URL; do
  deploy ",$variable=https://mirror.example:8443/files/docs"
  for invalid in 'https://mirror.example/files?rev=2' 'https://mirror.example/files#top' 'https:///files'; do
    if deploy ",$variable=$invalid" 2>/dev/null; then
      echo "Accepted invalid $variable: $invalid" >&2
      exit 1
    fi
  done
done
prod=https://acme-v02.api.letsencrypt.org/directory
staging=https://acme-staging-v02.api.letsencrypt.org/directory
for option in ",LETSENCRYPT_ENVIRONMENT=staging" ",ACME_SERVER_URL=$staging"; do
  deploy "$option"
  [[ $(cat directory) == "$staging" ]]
  base64 -d < roots | cmp staging.pem -
done
for option in "" ",LETSENCRYPT_ENVIRONMENT=production"; do
  deploy "$option"
  [[ $(cat directory) == "$prod" && -z $(cat roots) ]]
done
custom=https://private.invalid/directory
deploy ",ACME_SERVER_URL=$custom"
[[ $(cat directory) == "$custom" && -z $(cat roots) ]]
openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=test -keyout key.pem -out ca.pem 2>/dev/null
deploy ",ACME_SERVER_URL=$custom,ACME_CA_BUNDLE=ca.pem"
base64 -d < roots | cmp ca.pem -
if deploy ",ACME_SERVER_URL=$custom,LETSENCRYPT_ENVIRONMENT=staging" 2>/dev/null; then
  exit 1
fi
