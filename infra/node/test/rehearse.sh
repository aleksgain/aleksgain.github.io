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
  while iptables -D OUTPUT -p tcp --dport 5000 -m comment --comment alexkri-drill -j REJECT 2>/dev/null; do :; done
  umount "$work/node" 2>/dev/null || true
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

# The same image as on the VM, started the way release-api.yml does.
docker run -d --name alexkri-cloudrun -p 127.0.0.1:8082:8080 --memory 128m --cpus 0.08 -e K_SERVICE=alexkri-api -e NODE_NAME=gcp -e REGION=us-east1 "$release" >/dev/null

# Its own small disk, so that a drill can fill it.
mkdir "$work/node"
mount -t tmpfs -o size=16m tmpfs "$work/node"
cp "$here"/../{compose.yaml,scrape.yml,lib.sh,update.sh,drill.sh} "$here/compose.test.yaml" "$work/node/"
cat > "$work/node/node.env" <<ENV
OCI_REGION=rehearsal
API_RELEASE=$release
EDGE_URL=$worker
DRILL_OUTAGE_SECONDS=12
DRILL_REBOOT=$work/reboot
ENV
# Everything dies, and the timer that runs at boot starts it again.
cat > "$work/reboot" <<SH
#!/usr/bin/env bash
docker compose kill && sleep 8 && ./update.sh
SH
chmod +x "$work/reboot"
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

order() { # order ID KIND: tell the Worker what is due in 32 s
  at=$(($(date +%s) + 32))
  curl -fsS "$worker/tick?id=$1&kind=$2&at=$(date -u -d "@$at" +%FT%TZ)" >/dev/null
}
over() { while (($(date +%s) < at + 54)); do sleep 1; done; }

planned=()
drill() { # drill ID KIND
  order "$1" "$2"
  planned+=("$1 $2")
  DRILL_PLAN="$1 $2 $at" "$work/node/drill.sh" >> "$work/log" 2>&1 || echo "  $2: the drill script failed"
  over
  curl -fsS "$worker/tick" >/dev/null # collect
  echo "ran  $2"
}

verdict() { # verdict ID KIND EXPECTED
  # shellcheck disable=SC2016
  check "$2: $3" 'any(.drills[]; .id == $id and .kind == $kind and .verdict == $want)' --arg id "$1" --arg kind "$2" --arg want "$3"
  # shellcheck disable=SC2016
  curl -fsS "$worker/tick" | jq -r --arg id "$1" '.drills[] | select(.id == $id) | "     \(.reason // "ok"), gone for \(.observation.longestGapSeconds // "-") s\n     \(.observation.timeline // "")"'
}

check "the Worker sees the node" '.backends.oci.up and .backends.oci.version == "rehearsal"'
check "the Worker sees Cloud Run" '.backends.gcp.up and .backends.gcp.version == "rehearsal"'
n=0
for kind in connector-kill api-crash reboot disk-full slow registry-gone worker-gone; do
  n=$((n + 1))
  drill "2000-01-0$n" "$kind"
done
drill "$(date -u +%F)" bad-release # its rollback is matched by date
for p in "${planned[@]}"; do verdict "${p% *}" "${p#* }" passed; done

# What a drill puts in place must not outlive it.
if [[ -e "$work/node/.ballast" ]] || [[ "$(iptables -S OUTPUT)" == *alexkri-drill* ]]; then
  echo "FAIL a drill left something behind"
  failed=1
fi

docker stop alexkri-cloudrun >/dev/null
check "the Worker notices that Cloud Run is gone" '.backends.gcp.up == false and .backends.oci.up'

echo "a drill nobody is watching"
DRILL_PLAN="2000-01-20 api-crash $(($(date +%s) + 27))" "$work/node/drill.sh" >> "$work/log" 2>&1
check "it is called off" 'any(.drills[]; .id == "2000-01-20" and .verdict == "skipped" and .reason == "the Worker was not watching")'

echo "a rebuild that finds no new machine"
order 2000-01-21 rebuild
while (($(date +%s) < at)); do sleep 1; done
(cd "$work/node" && docker compose down -v) >/dev/null 2>&1
over
verdict 2000-01-21 rebuild failed
check "the Worker says the node is gone" '.backends.oci.up == false'
check "the Worker still answers, history included" '.source == "edge" and (.drills | length) == 10'
rm -rf "$work/node"/{data,image.current}
"$work/node/update.sh" >> "$work/log" 2>&1
check "a node built from nothing is back" '.backends.oci.up and (.drills | length) == 10'
check "and the drill says how long that took" 'any(.drills[]; .id == "2000-01-21" and .observation.restoredAfterSeconds > 50)'

if ((failed)); then exit 1; fi
echo "all drills behaved as predicted"
