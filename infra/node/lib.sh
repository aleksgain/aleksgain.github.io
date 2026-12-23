# shellcheck shell=bash
# Shared by update.sh, sync.sh and drill.sh.
set -euo pipefail

cd "${ALEXKRI_DIR:-/opt/alexkri}"
set -a
# shellcheck disable=SC1091
source ./node.env
set +a
mkdir -p data
chmod 755 data # the API container reads it as another user

log() { echo "alexkri-$(basename "$0" .sh): $*"; }

# oci runs the CLI with this instance's own identity, installing it on first use.
oci() {
  if [[ -n "${OCI_BIN:-}" ]]; then
    "$OCI_BIN" "$@"
    return
  fi
  if [[ ! -x /opt/oci-cli/bin/oci ]]; then
    python3 -m venv /opt/oci-cli
    /opt/oci-cli/bin/pip install --quiet "oci-cli==${OCI_CLI_VERSION}"
  fi
  /opt/oci-cli/bin/oci --auth instance_principal --region "$OCI_REGION" "$@"
}

bucket() { oci os object "$1" --namespace "$REPORTS_NAMESPACE" --bucket-name "$REPORTS_BUCKET" "${@:2}"; }

# record appends one event. Arguments are passed to jq, ending in its filter.
record() {
  jq -nc --arg node "$NODE_NAME" --arg at "$(date -u +%FT%TZ)" "$@" >> data/events.jsonl
  chmod 644 data/events.jsonl
}

# compose always starts the image this node last found healthy.
compose() { API_IMAGE="${API_IMAGE:-$(cat image.current 2>/dev/null || echo none)}" docker compose "$@"; }
