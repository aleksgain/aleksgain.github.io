#!/usr/bin/env bash
# Runs apply.sh against stand-ins for terraform and the API. The state is one
# file per node, holding the version it was built from; "new" is wanted.
set -euo pipefail

apply="$(cd "$(dirname "$0")/.." && pwd)/apply.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"

cat > "$tmp/bin/terraform" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
actions() {
  if [[ ! -e state/$1 ]]; then echo '"create"'
  elif [[ $(<"state/$1") != new ]]; then echo '"delete","create"'
  else echo '"no-op"'; fi
}
build() {
  [[ $(actions "$1") == '"no-op"' ]] && return
  [[ $(actions "$1") == *delete* ]] && { rm "state/$1"; echo "destroy $1" >> log; }
  [[ -e full ]] && { echo "Out of host capacity" >&2; exit 1; }
  echo new > "state/$1"; echo "create $1" >> log
}
case "$1" in
  plan) ;;
  show)
    for n in a b; do
      echo "{\"address\":\"module.compute.oci_core_instance.node[\\\"$n\\\"]\",\"index\":\"$n\",\"change\":{\"actions\":[$(actions $n)]}}"
    done | jq -s '{resource_changes: .}' ;;
  apply)
    case "$*" in
      *'node["a"]'*) build a ;;
      *'node["b"]'*) build b ;;
      *tfplan) build a; build b; echo "apply all" >> log ;;
      *) exit 9 ;;
    esac ;;
esac
FAKE

# A node serves if it exists and is not listed in "broken".
cat > "$tmp/bin/curl" <<'FAKE'
#!/usr/bin/env bash
nodes=()
for n in a b; do
  [[ -e state/$n ]] && ! grep -qs "$n" broken &&
    nodes+=("{\"node\":\"$n\",\"generatedAt\":\"2999-01-01T00:00:00Z\",\"tunnel\":{\"connections\":4}}")
done
((${#nodes[@]})) || exit 22
(IFS=,; echo "{\"nodes\":[${nodes[*]}]}")
FAKE
chmod +x "$tmp"/bin/*

# scenario <name> <a> <b> <broken nodes> <out of capacity> <exit code> <log>
scenario() {
  local dir="$tmp/$RANDOM$RANDOM" code=0 log
  mkdir -p "$dir/state"
  [[ $2 == - ]] || echo "$2" > "$dir/state/a"
  [[ $3 == - ]] || echo "$3" > "$dir/state/b"
  echo "$4" > "$dir/broken"
  [[ $5 == full ]] && touch "$dir/full"
  touch "$dir/log"
  (cd "$dir" && PATH="$tmp/bin:$PATH" WAIT_SECONDS=5 SILENT_SECONDS=1 POLL_SECONDS=1 "$apply" > out 2>&1) || code=$?
  log="$(paste -sd, "$dir/log")"
  if [[ $code != "$6" || $log != "$7" ]]; then
    echo "FAIL $1: exit $code, $log"
    cat "$dir/out"
    exit 1
  fi
  echo "ok   $1"
}

scenario "first deployment creates both"          -   -   "" ok   0 "create a,create b,apply all"
scenario "nothing to do"                          new new "" ok   0 "apply all"
scenario "replaces one at a time"                 old old "" ok   0 "destroy a,create a,destroy b,create b,apply all"
scenario "creates the missing node first"         -   old "" ok   0 "create a,destroy b,create b,apply all"
scenario "same, the other way round"              old -   "" ok   0 "create b,destroy a,create a,apply all"
scenario "keeps b when the new a does not serve"  old old a  ok   1 "destroy a,create a"
scenario "keeps a when b is already broken"       old old b  ok   1 ""
scenario "stops when there is no host for a"      old old "" full 1 "destroy a"
scenario "next run after that touches b last"     -   old "" full 1 ""
scenario "nothing serves, so nothing to protect"  old old ab ok   0 "destroy a,create a,destroy b,create b,apply all"
