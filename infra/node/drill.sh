#!/usr/bin/env bash
# Breaks this node on purpose, for real, every night. The Worker on Cloudflare
# watches from outside, covers for the node meanwhile and passes the verdict.
#
# To stop all drills, set DRILLS to "off" in services/edge/wrangler.jsonc.
# shellcheck source=infra/node/lib.sh
source "$(dirname "$0")/lib.sh"

outage=${DRILL_OUTAGE_SECONDS:-60}

plan=${DRILL_PLAN:-$(compose exec -T telemetry-api /telemetry-api -plan)}
read -r id kind at <<< "$plan"
if ((at <= $(date +%s) || at > $(date +%s) + 300)); then
  log "not drill time"
  exit 0
fi

sleep_until() {
  local s=$(($1 - $(date +%s)))
  if ((s > 0)); then sleep "$s"; fi
}

note() {
  # shellcheck disable=SC2016
  record --arg id "$id" --arg kind "$kind" --arg outcome "$1" --arg reason "${2:-}" \
    '{type: "drill", $at, $id, $kind, $outcome} + if $reason == "" then {} else {$reason} end'
}

# Never break this node unless the Worker is up to cover for it and is watching.
why_not() {
  local worker
  if [[ ! -s image.current ]]; then echo "the server has no known good release"; return; fi
  worker=$(curl -fsS --max-time 10 "$EDGE_URL/api/evidence") || { echo "the Worker was not there to cover"; return; }
  if ! jq -e '.drillsEnabled' <<< "$worker" >/dev/null; then echo "drills are switched off"; return; fi
  if ! jq -e --arg id "$id" '.watching == $id' <<< "$worker" >/dev/null; then echo "the Worker was not watching"; fi
}

sleep_until $((at - 10))
reason=$(why_not)
if [[ -n "$reason" ]]; then
  log "$id: skipped, $reason"
  note skipped "$reason"
  exit 0
fi

restore() { compose up -d --remove-orphans >/dev/null 2>&1 || true; }
trap restore EXIT

sleep_until "$at"
log "$id: $kind"
note ran
case "$kind" in
  connector-kill)
    exec 9>.update.lock
    flock -w 30 9
    compose kill --signal KILL cloudflared
    sleep "$outage"
    ;;
  api-crash)
    # Kill the process, not the container, so Docker's restart policy has to act.
    kill -KILL "$(docker inspect --format '{{.State.Pid}}' "$(compose ps -q telemetry-api)")"
    ;;
  bad-release)
    DRILL_BROKEN=1 ./update.sh
    ;;
esac
