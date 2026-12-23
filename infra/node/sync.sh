#!/usr/bin/env bash
# Exchanges evidence with the other node through Object Storage. That keeps the
# "no ingress rules" promise, and lets a rebuilt node get its history back.
# shellcheck source=infra/node/lib.sh
source "$(dirname "$0")/lib.sh"
exec 8>.sync.lock
flock -w 60 8

peer=a
if [[ "$NODE_NAME" == a ]]; then peer=b; fi

# Before the first upload, recover what this node published in a previous life.
if [[ ! -e data/.restored ]]; then
  found=$(bucket list --prefix "reports/$NODE_NAME.json" --query 'length(data)' --raw-output) || {
    log "bucket unreachable, will retry"
    exit 1
  }
  if [[ "${found:-0}" -gt 0 ]]; then
    bucket get --name "reports/$NODE_NAME.json" --file data/.previous.json
    { jq -c '.events[]' data/.previous.json; cat data/events.jsonl 2>/dev/null || true; } > data/.events.new
    chmod 644 data/.events.new
    mv data/.events.new data/events.jsonl
    log "restored $(wc -l < data/events.jsonl) events"
  fi
  touch data/.restored
fi

# Bound the log; the API publishes the most recent 120 anyway.
if [[ -s data/events.jsonl ]] && (($(wc -l < data/events.jsonl) > 500)); then
  tail -n 200 data/events.jsonl > data/.events.new
  chmod 644 data/.events.new
  mv data/.events.new data/events.jsonl
fi

if compose exec -T telemetry-api /telemetry-api -report > data/.report.json && jq -e '.node' data/.report.json >/dev/null; then
  bucket put --name "reports/$NODE_NAME.json" --file data/.report.json --content-type application/json --force >/dev/null
else
  log "the API gave no report"
fi

if bucket get --name "reports/$peer.json" --file data/.peer.json 2>/dev/null && jq -e '.node' data/.peer.json >/dev/null; then
  chmod 644 data/.peer.json
  mv data/.peer.json data/peer.json
else
  log "no report from node $peer yet"
fi
