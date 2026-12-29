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

note() { # note OUTCOME [REASON] [EXTRA-JSON]
  # shellcheck disable=SC2016
  record --arg id "$id" --arg kind "$kind" --arg outcome "$1" --arg reason "${2:-}" --argjson extra "${3:-null}" \
    '{type: "drill", $at, $id, $kind, $outcome} + if $reason == "" then {} else {$reason} end + $extra'
}

# Never break this node unless the Worker is up to cover for it and is watching.
why_not() {
  local worker
  if [[ ! -s image.current ]]; then echo "the server has no known good release"; return; fi
  worker=$(curl -fsS --max-time 10 "$EDGE_URL/api/evidence") || { echo "the Worker was not there to cover"; return; }
  if ! jq -e '.drillsEnabled' <<< "$worker" >/dev/null; then echo "drills are switched off"; return; fi
  if ! jq -e --arg id "$id" '.watching == $id' <<< "$worker" >/dev/null; then echo "the Worker was not watching"; fi
}

# From outside, by .github/workflows/terraform.yml: this machine is deleted at $at.
# If it is still here later, find out why.
if [[ "$kind" == rebuild ]]; then
  sleep_until $((at + 600))
  # shellcheck disable=SC2016
  why=$(curl -fsS --max-time 5 -H "Authorization: Bearer Oracle" http://169.254.169.254/opc/v2/instance/ \
    | jq -r --arg id "$id" '.freeformTags | select(.drill == $id) | .why') || true
  note skipped "${why:-the rebuild job did not run}"
  exit 0
fi

sleep_until $((at - 25))
reason=$(why_not)
if [[ -n "$reason" ]]; then
  log "$id: skipped, $reason"
  note skipped "$reason"
  exit 0
fi

restore() {
  undo
  compose up -d --remove-orphans >/dev/null 2>&1 || true
}
trap restore EXIT

# The hourly update must not repair anything while a drill is on.
hold() {
  exec 9>.update.lock
  flock -w 30 9
}

# From 20 s before the fault until a minute after the Worker is due back.
watch_worker() {
  local i start=$((at - 20)) line=''
  for ((i = 0; i < 20 + outage * 3; i++)); do
    while (($(date +%s) < start + i)); do sleep 0.1; done
    # A second that came and went while the last request was out was not checked.
    if (($(date +%s) > start + i)); then line+='?'; continue; fi
    if curl -fsS --max-time 0.9 -A alexkri-drill "$EDGE_URL/api/trace" 2>/dev/null | jq -e '.node == "edge"' >/dev/null 2>&1; then line+=o; else line+=x; fi
  done
  echo "$line"
}

if [[ "$kind" == worker-gone ]]; then
  # The Worker turns everybody away by itself. This node does what the Worker does
  # on other nights: check once a second, and tell.
  log "$id: $kind"
  note ran "" "{\"timeline\": \"$(watch_worker)\", \"faultAtProbe\": 20}"
  exit 0
fi

sleep_until "$at"
log "$id: $kind"
# That one only counts if the registry really is out of reach.
if [[ "$kind" != registry-gone ]]; then note ran; fi
case "$kind" in
  connector-kill)
    hold
    compose kill --signal KILL cloudflared
    sleep "$outage"
    ;;
  api-crash)
    # Kill the process, not the container, so Docker's restart policy has to act.
    kill -KILL "$(api_pid)"
    ;;
  bad-release)
    IN_DRILL=1 DRILL_BROKEN=1 ./update.sh
    ;;
  reboot)
    trap - EXIT # nothing to restore: starting by itself is the point
    sync
    ${DRILL_REBOOT:-systemctl reboot}
    ;;
  disk-full)
    hold
    # All of it, including the part that is reserved for root.
    fallocate -l "$(stat -f -c '%f %S' . | awk '{printf "%d", $1 * $2}')" .ballast 2>/dev/null || true
    dd if=/dev/zero bs=64K status=none >> .ballast 2>/dev/null || true
    log "$(df --output=avail . | tail -1 | tr -d ' ') blocks left"
    sleep "$outage"
    ;;
  slow)
    hold
    pid=$(api_pid)
    while (($(date +%s) < at + outage)); do
      kill -STOP "$pid"
      sleep 5
      kill -CONT "$pid"
      sleep 0.2
    done
    ;;
  registry-gone)
    iptables -I "${cut[@]}"
    if docker pull --quiet "$API_RELEASE" >/dev/null 2>&1; then
      note skipped "the registry could not be cut off"
      exit 0
    fi
    note ran
    IN_DRILL=1 timeout 240 ./update.sh
    ;;
  *)
    log "no such drill: $kind"
    exit 1
    ;;
esac
