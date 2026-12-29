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

# The host's way out to the image registry (and, on 443, to the vault). Containers
# are not affected: their traffic is forwarded, not sent by the host.
registry=${API_RELEASE%%/*}
port=443
if [[ "$registry" == *:* ]]; then port=${registry##*:}; fi
cut=(OUTPUT -p tcp --dport "$port" -m comment --comment alexkri-drill -j REJECT)

api_pid() { docker inspect --format '{{.State.Pid}}' "$(compose ps -q telemetry-api)"; }

# undo takes back whatever a drill left behind, also one that died half way.
undo() {
  local pid
  rm -f .ballast
  while iptables -D "${cut[@]}" 2>/dev/null; do :; done
  pid=$(api_pid 2>/dev/null || echo 0)
  if ((pid > 0)); then kill -CONT "$pid" 2>/dev/null || true; fi
}

# compose always starts the image this node last found healthy.
compose() { API_IMAGE="${API_IMAGE:-$(cat image.current 2>/dev/null || echo none)}" docker compose "$@"; }
