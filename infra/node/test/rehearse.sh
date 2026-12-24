#!/usr/bin/env bash
# Runs every drill for real: the same scripts and compose file as production on
# one side, the real Worker (in wrangler dev) watching on the other. Only
# Cloudflare's tunnel is a stand-in. Needs Docker, jq, Node, root and
# `npm ci` in services/edge.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME=alexkri-rehearsal COMPOSE_FILE=compose.yaml:compose.test.yaml ALEXKRI_DIR=$work/node
worker=http://127.0.0.1:8787

cleanup() {
  [[ -z "${wrangler:-}" ]] || kill -- "-$wrangler" 2>/dev/null || true
  (cd "$work/node" 2>/dev/null && docker compose down -v) >/dev/null 2>&1 || true
  docker rm -f alexkri-edge alexkri-registry alexkri-cloudrun >/dev/null 2>&1 || true
  docker network rm alexkri-edge >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

release=localhost:5000/telemetry:stable
docker network create alexkri-edge >/dev/null
docker run -d --name alexkri-registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
docker build -q -t alexkri-edge:test "$here" >/dev/null
docker build -q --build-arg VERSION=rehearsal -t "$release" "$repo/services/telemetry-api" >/dev/null
until docker push -q "$release" >/dev/null 2>&1; do sleep 0.5; done
docker run -d --name alexkri-edge --network alexkri-edge -p 127.0.0.1:8081:80 alexkri-edge:test edge >/dev/null

# The same image as on the VM, started the way infra/gcp/deploy.sh does.
docker run -d --name alexkri-cloudrun -p 127.0.0.1:8082:8080 --memory 128m --cpus 0.08 -e K_SERVICE=alexkri-api -e NODE_NAME=gcp -e REGION=us-east1 "$release" >/dev/null

mkdir "$work/node"
cp "$here"/../{compose.yaml,scrape.yml,lib.sh,update.sh,drill.sh} "$here/compose.test.yaml" "$work/node/"
cat > "$work/node/node.env" <<ENV
OCI_REGION=rehearsal
API_RELEASE=$release
EDGE_URL=$worker
DRILL_OUTAGE_SECONDS=15
ENV
echo TUNNEL_TOKEN=unused > "$work/node/tunnel.env"
"$work/node/update.sh" > "$work/log" 2>&1 || { cat "$work/log"; exit 1; }

setsid bash -c "cd '$repo/services/edge' && exec npx wrangler dev test/rehearsal.ts --port 8787 --persist-to '$work/state' --var OCI_URL:http://127.0.0.1:8081 --var GCP_URL:http://127.0.0.1:8082" > "$work/wrangler.log" 2>&1 &
wrangler=$!
until curl -fsS "$worker/tick" >/dev/null 2>&1; do
  kill -0 "$wrangler" 2>/dev/null || { cat "$work/wrangler.log"; exit 1; }
  sleep 1
done

failed=0
check() { # check WHAT JQ-FILTER [ARGS]
  local what=$1 filter=$2 body
  shift 2
  # The node publishes what it did once a minute.
  for _ in $(seq 16); do
    body=$(curl -fsS "$worker/tick")
    if jq -e "$@" "$filter" <<< "$body" >/dev/null; then
      echo "ok   $what"
      return
    fi
    sleep 5
  done
  echo "FAIL $what"
  jq -c "$@" '{backends: (.backends | map_values({up, version})), watching, drills, releases}' <<< "$body"
  tail -n 12 "$work/log"
  failed=1
}

drill() { # drill ID KIND EXPECTED-VERDICT
  local at=$(($(date +%s) + 52))
  curl -fsS "$worker/tick?id=$1&kind=$2&at=$(date -u -d "@$at" +%FT%TZ)" >/dev/null
  DRILL_PLAN="$1 $2 $at" "$work/node/drill.sh" >> "$work/log" 2>&1 || echo "  the drill script failed"
  while (($(date +%s) < at + 64)); do sleep 1; done
  # shellcheck disable=SC2016
  check "$2: $3" 'any(.drills[]; .id == $id and .verdict == $want)' --arg id "$1" --arg want "$3"
  # shellcheck disable=SC2016
  curl -fsS "$worker/tick" | jq -r --arg id "$1" '.drills[] | select(.id == $id) | "     \(.reason // "ok"), gone for \(.observation.longestGapSeconds // "-") s\n     \(.observation.timeline // "")"'
}

today=$(date -u +%F)
check "the Worker sees the node" '.backends.oci.up and .backends.oci.version == "rehearsal"'
check "the Worker sees Cloud Run" '.backends.gcp.up and .backends.gcp.version == "rehearsal"'
drill 2000-01-01 connector-kill passed
drill 2000-01-02 api-crash passed
drill "$today" bad-release passed

docker stop alexkri-cloudrun >/dev/null
check "the Worker notices that Cloud Run is gone" '.backends.gcp.up == false and .backends.oci.up'

echo "a drill nobody is watching"
DRILL_PLAN="2000-01-04 api-crash $(($(date +%s) + 12))" "$work/node/drill.sh" >> "$work/log" 2>&1
check "it is called off" 'any(.drills[]; .id == "2000-01-04" and .verdict == "skipped" and .reason == "the Worker was not watching")'

echo "losing the node for good"
(cd "$work/node" && docker compose down -v) >/dev/null 2>&1
check "the Worker says so" '.backends.oci.up == false'
check "the Worker still answers, history included" '.source == "edge" and (.drills | length) == 4'
rm -rf "$work/node"/{data,image.current}
"$work/node/update.sh" >> "$work/log" 2>&1
check "a node rebuilt from nothing is back" '.backends.oci.up and (.drills | length) == 4'

if ((failed)); then exit 1; fi
echo "all drills behaved as predicted"
