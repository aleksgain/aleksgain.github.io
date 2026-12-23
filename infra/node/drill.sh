#!/usr/bin/env bash
# Breaks one node on purpose while the other watches through the public URL.
# Both nodes run this at the same minute; the API's planner says who does what.
#
# To stop all drills without touching the nodes:
#   echo | oci os object put -ns <ns> -bn <bucket> --name control/drills-off --file -
# shellcheck source=infra/node/lib.sh
source "$(dirname "$0")/lib.sh"

outage=${DRILL_OUTAGE_SECONDS:-90}
lead=${DRILL_LEAD_SECONDS:-60}

plan=${DRILL_PLAN:-$(compose exec -T telemetry-api /telemetry-api -plan)}
read -r id kind victim at <<< "$plan"
if ((at <= $(date +%s) || at > $(date +%s) + 300)); then
  log "not drill time"
  exit 0
fi

sleep_until() {
  local s=$(($1 - $(date +%s)))
  if ((s > 0)); then sleep "$s"; fi
}

./sync.sh || log "sync failed"

if [[ "$victim" != "$NODE_NAME" ]]; then
  log "$id: watching $kind on node $victim"
  sleep_until $((at - lead))
  docker run --rm --network "${EGRESS_NETWORK:-alexkri_egress}" \
    --read-only --cap-drop ALL --security-opt no-new-privileges --memory 64m \
    -e NODE_NAME -e DRILL_ID="$id" -e DRILL_KIND="$kind" -e DRILL_VICTIM="$victim" \
    -e DRILL_AT="$(date -u -d "@$at" +%FT%TZ)" -e DRILL_DURATION="${DRILL_DURATION:-5m}" \
    "$(cat image.current)" -observe "${API_URL}/api/trace" > data/.observation.json
  jq -ce 'select(.type == "observation")' data/.observation.json >> data/events.jsonl
  chmod 644 data/events.jsonl
  ./sync.sh
  exit 0
fi

note() {
  # shellcheck disable=SC2016
  record --arg id "$id" --arg kind "$kind" --arg outcome "$1" --arg reason "${2:-}" \
    '{type: "drill", $node, $at, $id, $kind, $outcome} + if $reason == "" then {} else {$reason} end'
}

# Never break this node unless the other one can carry the load.
why_not() {
  local off
  off=$(bucket list --prefix control/drills-off --query 'length(data)' --raw-output 2>/dev/null) || { echo "could not check the off switch"; return; }
  if [[ "${off:-0}" -gt 0 ]]; then echo "drills are switched off"; return; fi
  if [[ ! -s image.current ]]; then echo "this node has no known good release"; return; fi
  if ! jq -e '.healthy and (.generatedAt | sub("\\.[0-9]+"; "") | fromdateiso8601) > now - 900' data/peer.json >/dev/null 2>&1; then
    echo "the other node has not reported healthy in the last 15 minutes"
  fi
}

# Wait for the peer's own pre-drill report to land before judging it.
sleep_until $((at - 15))
./sync.sh || true
reason=$(why_not)
if [[ -n "$reason" ]]; then
  log "$id: skipped, $reason"
  note skipped "$reason"
  ./sync.sh || true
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
restore
trap - EXIT
./sync.sh
