#!/usr/bin/env bash
# Turns your Pass Type ID .p12 into a SOPS-encrypted Kubernetes secret for GitOps repos
# (the Helm chart's signer.existingSecret). Run it yourself: it prompts for the .p12
# password, which never touches disk unencrypted. The output directory must be covered by
# a .sops.yaml creation rule. Set NAMESPACE (default passmint) and SECRET_NAME as needed.
#   scripts/seal-signer.sh ~/Downloads/passmint.p12 ../my-gitops/apps/passmint/signer-secret.yaml
#
# Without SOPS: kubectl -n passmint create secret generic passmint-signer \
#   --from-file=signer.p12=passmint.p12 --from-literal=password='...'

set -euo pipefail
SOPS=(sops); sops --version >/dev/null 2>&1 || SOPS=(mise x sops@3.13.3 -- sops)
P12="${1:?usage: seal-signer.sh <file.p12> <out signer-secret.yaml>}"
OUT="${2:?usage: seal-signer.sh <file.p12> <out signer-secret.yaml>}"
read -r -s -p "Password for $(basename "$P12"): " PASSWORD; echo
# Check the password and show which identity this is before sealing it.
openssl pkcs12 -in "$P12" -passin "pass:$PASSWORD" -nokeys -clcerts -legacy 2>/dev/null \
  | openssl x509 -noout -subject -enddate \
  || openssl pkcs12 -in "$P12" -passin "pass:$PASSWORD" -nokeys -clcerts | openssl x509 -noout -subject -enddate
cat > "$OUT" <<YAML
apiVersion: v1
kind: Secret
metadata:
  name: ${SECRET_NAME:-passmint-signer}
  namespace: ${NAMESPACE:-passmint}
type: Opaque
data:
  signer.p12: $(base64 < "$P12" | tr -d '\n')
  password: $(printf '%s' "$PASSWORD" | base64)
YAML
unset PASSWORD
(cd "$(dirname "$OUT")" && "${SOPS[@]}" --encrypt --in-place "$(basename "$OUT")")
grep -q '^sops:' "$OUT"
KUST="$(dirname "$OUT")/kustomization.yaml"
if [ -f "$KUST" ]; then
  sed -i.bak 's|^  #   - signer-secret.yaml.*|  - signer-secret.yaml|' "$KUST" && rm -f "$KUST.bak"
fi
echo "sealed -> $OUT"
