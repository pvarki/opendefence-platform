#!/usr/bin/env bash
# Run via task test:files-mesh on a local kind deployment.
set -euo pipefail

namespace=$(kubectl create -f - -o jsonpath='{.metadata.name}' <<'YAML'
apiVersion: v1
kind: Namespace
metadata:
  generateName: files-test-
YAML
)
name="$namespace.bin"
host=files.localmaeher.dev.pvarki.fi
url="https://$host/published/$name"
upload_created=false
human() {
  curl --silent --show-error --fail --noproxy '*' \
    --resolve "$host:443:${FILES_TEST_ENTRYPOINT_IP:-127.0.0.1}" \
    --cacert tests/api/testcas/opendefence-ca.pem \
    --cert-type P12 --cert tests/ui/testcerts/PLAYWRIGHTADMIN.pfx:PLAYWRIGHTADMIN "$@"
}
cleanup() {
  local status=$?
  if [[ $upload_created == true ]]; then
    human --retry 4 -X DELETE "$url" >/dev/null || status=1
  fi
  kubectl delete namespace "$namespace" --wait=false >/dev/null || status=1
  exit "$status"
}
trap cleanup EXIT

image=$(kubectl -n app-files get deployment files -o jsonpath='{.spec.template.spec.containers[?(@.name=="read")].image}')
for mode in enabled disabled; do
  kubectl -n "$namespace" run "$mode" --image="$image" --restart=Never \
    --annotations="linkerd.io/inject=$mode" --command -- sleep 600 >/dev/null
done
kubectl -n "$namespace" wait --for=condition=Ready pod --all --timeout=180s >/dev/null
printf 'Files mesh transfer' | human --upload-file - "$url" >/dev/null
upload_created=true
human "https://$host/published/?ls" | jq -e '.acct == "PLAYWRIGHTADMIN"' >/dev/null
human "https://$host/guide/en.txt" | grep -q '^OpenDefence Files$'
for mode in enabled disabled; do
  kubectl -n "$namespace" exec -i "$mode" -c "$mode" -- python3 - "$mode" "$name" < k8s/app-files/tests/check_client.py
done
