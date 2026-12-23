#!/usr/bin/env bash
# Runs every drill for real against two local nodes behind a stand-in edge, using
# the same scripts and compose file as production. Needs Docker, jq and root.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
export FAKE_BUCKET=$work/bucket
mkdir -p "$FAKE_BUCKET"

cleanup() {
  for n in a b; do (cd "$work/$n" 2>/dev/null && env NODE_NAME=$n COMPOSE_PROJECT_NAME="node-$n" COMPOSE_FILE=compose.yaml:compose.test.yaml docker compose down -v) >/dev/null 2>&1 || true; done
  docker rm -f alexkri-edge alexkri-registry >/dev/null 2>&1 || true
  docker network rm alexkri-edge >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

release=localhost:5000/telemetry:stable
docker network create alexkri-edge >/dev/null
docker run -d --name alexkri-registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
docker build -q -t alexkri-edge:test "$here" >/dev/null
docker build -q --build-arg "TARGETARCH=$(go env GOARCH 2>/dev/null || echo amd64)" --build-arg VERSION=rehearsal -t "$release" "$here/../../../services/telemetry-api" >/dev/null
until docker push -q "$release" >/dev/null 2>&1; do sleep 0.5; done
docker run -d --name alexkri-edge --network alexkri-edge alexkri-edge:test edge >/dev/null

for n in a b; do
  mkdir "$work/$n"
  cp "$here"/../{compose.yaml,scrape.yml,lib.sh,update.sh,sync.sh,drill.sh} "$here/compose.test.yaml" "$work/$n/"
  cat > "$work/$n/node.env" <<ENV
NODE_NAME=$n
OCI_REGION=rehearsal
API_RELEASE=$release
API_URL=http://alexkri-edge
REPORTS_NAMESPACE=ns
REPORTS_BUCKET=bucket
OCI_BIN=$here/fake-oci
COMPOSE_PROJECT_NAME=node-$n
COMPOSE_FILE=compose.yaml:compose.test.yaml
EGRESS_NETWORK=alexkri-edge
DRILL_LEAD_SECONDS=8
DRILL_DURATION=${REHEARSE_DURATION:-50s}
DRILL_OUTAGE_SECONDS=15
ENV
  echo TUNNEL_TOKEN=unused > "$work/$n/tunnel.env"
  ALEXKRI_DIR=$work/$n "$work/$n/update.sh" > "$work/$n/log" 2>&1 || { cat "$work/$n/log"; exit 1; }
done

both() { # both ID KIND VICTIM
  local plan pids=()
  plan="$1 $2 $3 $(($(date +%s) + 40))"
  for n in a b; do
    (cd "$work/$n" && ALEXKRI_DIR=$work/$n DRILL_PLAN=$plan ./drill.sh >> log 2>&1) &
    pids+=($!)
  done
  for p in "${pids[@]}"; do wait "$p" || echo "  a node's drill script failed"; done
}

failed=0
expect() { # expect ID VERDICT
  (cd "$work/a" && ALEXKRI_DIR=$work/a ./sync.sh >> log 2>&1)
  local got
  got=$(docker exec node-a-telemetry-api-1 /telemetry-api -evidence | jq -r --arg id "$1" '.drills[] | select(.id == $id)
    | "\(.verdict)|\(.kind) on \(.victim): \(.reason // "ok"), gap \(.observation.longestGapSeconds // "-") s, failed \(.observation.failed // "-")/\(.observation.probes // "-"), back after \(.victimBackSeconds // "-") s\n  \(.observation.timeline // "")"')
  echo "$1 ${got#*|}"
  if [[ "${got%%|*}" != "$2" ]]; then
    echo "  FAILED: expected $2, got ${got%%|*}"
    tail -n 8 "$work"/{a,b}/log
    failed=1
  fi
}

today=$(date -u +%F)
both 2000-01-01 connector-kill a
expect 2000-01-01 passed
both 2000-01-02 api-crash b
expect 2000-01-02 passed
both "$today" bad-release a
expect "$today" passed

mkdir -p "$FAKE_BUCKET/control" && touch "$FAKE_BUCKET/control/drills-off"
both 2000-01-04 connector-kill b
expect 2000-01-04 skipped
rm "$FAKE_BUCKET/control/drills-off"

echo "rebuilding node a from nothing"
(cd "$work/a" && NODE_NAME=a COMPOSE_PROJECT_NAME=node-a COMPOSE_FILE=compose.yaml:compose.test.yaml docker compose down -v) >/dev/null 2>&1
rm -rf "$work"/a/{data,image.current}
ALEXKRI_DIR=$work/a "$work/a/update.sh" >> "$work/a/log" 2>&1
expect 2000-01-01 passed

if ((failed)); then exit 1; fi
echo "all drills behaved as predicted"
