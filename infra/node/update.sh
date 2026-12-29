#!/usr/bin/env bash
# Converges this node: fetches the tunnel token, pulls the released API image and
# rolls back if it does not become healthy. Run hourly by alexkri-update.timer. The
# Worker on Cloudflare serves visitors while this node is out of the tunnel.
#
# DRILL_BROKEN=1 starts the current image with a flag that makes its health check
# fail, to exercise the same rollback on purpose.
# shellcheck source=infra/node/lib.sh
source "$(dirname "$0")/lib.sh"
exec 9>.update.lock
flock -n 9 || exit 0

# A drill runs this script with its own fault in place.
if [[ -z "${IN_DRILL:-}" ]]; then undo; fi

broken=${DRILL_BROKEN:-}
unset DRILL_BROKEN

refresh_token() {
  [[ -n "${TUNNEL_SECRET_ID:-}" ]] || return 0
  local token
  token=$(oci secrets secret-bundle get --secret-id "$TUNNEL_SECRET_ID" \
    --query 'data."secret-bundle-content".content' --raw-output | base64 -d)
  [[ -n "$token" ]] || return 1
  (umask 077 && printf 'TUNNEL_TOKEN=%s\n' "$token" > tunnel.env.new)
  mv tunnel.env.new tunnel.env
}

# up IMAGE [BROKEN]
up() { API_IMAGE="$1" DRILL_BROKEN="${2:-}" docker compose up -d --remove-orphans --wait --wait-timeout 120 telemetry-api; }
digest() { local d=${1##*sha256:}; echo "${d:0:12}"; }

current=$(cat image.current 2>/dev/null || true)
bad=$(cat image.bad 2>/dev/null || true)
target=$current

if [[ -n "$broken" ]]; then
  [[ -n "$current" ]] || { log "nothing to roll back to, refusing the drill"; exit 1; }
else
  if ! refresh_token; then
    [[ -s tunnel.env ]] || { log "no tunnel token yet, will retry"; exit 1; }
    log "vault unreachable, keeping the current tunnel token"
  fi
  if docker pull --quiet "$API_RELEASE" >/dev/null; then
    target=$(docker image inspect --format '{{index .RepoDigests 0}}' "$API_RELEASE")
  else
    log "registry unreachable, keeping the current image"
  fi
  [[ -n "$target" ]] || { log "no image available yet, will retry"; exit 1; }
  if [[ "$target" == "$bad" ]]; then
    log "release $target already failed here, keeping $current"
    target=$current
    [[ -n "$target" ]] || exit 1
  fi
fi

changing=false
if [[ -n "$broken" || "$target" != "$current" ]]; then changing=true; fi

drain=0
if $changing && [[ -n "$current" ]]; then
  # Leave the tunnel first, so nobody reaches a release that was never checked.
  log "draining for $target"
  start=$SECONDS
  compose stop --timeout 30 cloudflared
  drain=$((SECONDS - start))
fi

healthy=false
status=0
outcome=ok
start=$SECONDS
if up "$target" "$broken" && [[ -z "$broken" ]]; then
  healthy=true
  waited=$((SECONDS - start))
  if $changing; then
    log "now running $target"
    echo "$target" > image.current
  fi
else
  waited=$((SECONDS - start))
  outcome=failed
  if [[ -z "$broken" ]]; then status=1; fi
  log "$target did not become healthy"
  if $changing; then
    if [[ -z "$broken" ]]; then echo "$target" > image.bad; fi
    target=$current
    if [[ -n "$current" ]]; then
      log "rolling back to $current"
      if up "$current"; then healthy=true outcome=rolled_back; fi
    fi
  fi
fi

if $changing; then
  to=$(digest "$(cat image.bad 2>/dev/null || true)")
  if [[ "$outcome" == ok ]]; then to=$(digest "$target"); fi
  if [[ -n "$broken" ]]; then to=drill; fi
  # shellcheck disable=SC2016
  record --arg from "$(digest "$current")" --arg to "$to" --arg outcome "$outcome" \
    --argjson drain "$drain" --argjson health "$waited" --arg drill "$broken" \
    '{type: "release", $at, $from, $to, $outcome, drill: ($drill != ""), drainSeconds: $drain, healthSeconds: $health}' || log "could not record the release"
fi

if $healthy; then
  # Rejoin the tunnel, and apply any change to the rest of the stack.
  API_IMAGE="$target" docker compose up -d --remove-orphans
  docker image prune --force >/dev/null
else
  # cloudflared does not check its origin, so an unhealthy node has to withdraw.
  log "no healthy API here, staying out of the tunnel"
  API_IMAGE="${target:-none}" docker compose stop --timeout 30 cloudflared || true
  status=1
fi
exit "$status"
