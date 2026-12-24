# shellcheck shell=bash
# Shared by update.sh and drill.sh.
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

# record appends one event. Arguments are passed to jq, ending in its filter.
record() {
  jq -nc --arg at "$(date -u +%FT%TZ)" "$@" >> data/events.jsonl
  # The API publishes the last 120 and the Worker keeps them, so stay small.
  if (($(wc -l < data/events.jsonl) > 500)); then
    tail -n 200 data/events.jsonl > data/.events.new
    mv data/.events.new data/events.jsonl
  fi
  chmod 644 data/events.jsonl
}

# compose always starts the image this node last found healthy.
compose() { API_IMAGE="${API_IMAGE:-$(cat image.current 2>/dev/null || echo none)}" docker compose "$@"; }
