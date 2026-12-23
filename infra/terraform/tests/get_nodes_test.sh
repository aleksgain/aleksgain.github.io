#!/usr/bin/env bash
# Runs get-nodes.sh against a stand-in for terraform. The state is one file per
# node, holding its availability domain; "room" lists the domains with a host.
set -euo pipefail

script="$(cd "$(dirname "$0")/.." && pwd)/get-nodes.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"

cat > "$tmp/bin/terraform" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
if [[ $1 == show ]]; then
  for f in state/*; do
    [[ -e $f ]] || continue
    n="${f#state/}"
    echo "{\"address\":\"module.compute.oci_core_instance.node[\\\"$n\\\"]\",\"index\":\"$n\",\"values\":{\"availability_domain\":\"x:EU-AD-$(($(<"$f") + 1))\"}}"
  done | jq -s 'if . == [] then {} else {values: {root_module: {child_modules: [{resources: .}]}}} end'
  exit
fi
node="$(jq -r 'keys[0]' <<<"$TF_VAR_ad_override")"
ad="$(jq -r '.[]' <<<"$TF_VAR_ad_override")"
[[ $* == *"node[\"$node\"]"* ]] || exit 9
echo "$node$ad" >> log
[[ -s fail ]] && { cat fail >&2; exit 1; }
grep -q "$ad" room || { echo "Error: 500-InternalError, Out of host capacity." >&2; exit 1; }
echo "$ad" > "state/$node"
FAKE
chmod +x "$tmp/bin/terraform"

# scenario <name> <a in> <b in> <room in> <other error> <exit code> <launches>
scenario() {
  local dir="$tmp/$RANDOM$RANDOM" code=0 log
  mkdir -p "$dir/state"
  [[ $2 == - ]] || echo "$2" > "$dir/state/a"
  [[ $3 == - ]] || echo "$3" > "$dir/state/b"
  echo "$4" > "$dir/room"
  printf '%s' "$5" > "$dir/fail"
  touch "$dir/log"
  (cd "$dir" && PATH="$tmp/bin:$PATH" "$script" > out 2>&1) || code=$?
  log="$(paste -sd, "$dir/log")"
  if [[ $code != "$6" || $log != "$7" ]]; then
    echo "FAIL $1: exit $code, $log"
    cat "$dir/out"
    exit 1
  fi
  echo "ok   $1"
}

scenario "region is full"                       - - ""    ""                         75 "a0,a1,a2"
scenario "room everywhere"                      - - "012" ""                         0  "a0,b1"
scenario "room in one domain: one node"         - - "2"   ""                         75 "a0,a1,a2,b0,b1"
scenario "second node avoids the first"         2 - "12"  ""                         0  "b0,b1"
scenario "only the first one missing"           - 0 "2"   ""                         0  "a1,a2"
scenario "both exist: launches nothing"         0 2 "012" ""                         0  ""
scenario "rate limited: stops for now"          - - "012" "Error: 429-TooManyRequests" 75 "a0"
scenario "network blip: stops for now"          - - "012" "Error: net/http: TLS handshake timeout" 75 "a0"
scenario "real error: stops for good"           - - "012" "Error: 400-LimitExceeded" 1  "a0"
