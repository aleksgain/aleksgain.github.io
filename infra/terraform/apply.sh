#!/usr/bin/env bash
# Applies environments/prod without ever taking both nodes down. Run it from
# that directory, after terraform init.
#
# A change to infra/node/ is baked into cloud-init, so it replaces both nodes.
# Missing nodes are created first. Then nodes are replaced one at a time, and
# only while the other one is proved to be serving.
set -euo pipefail

API_URL="${API_URL:-https://api.alexkri.net}"
WAIT_SECONDS="${WAIT_SECONDS:-2700}"  # first boot, plus two report exchanges
SILENT_SECONDS="${SILENT_SECONDS:-300}"
POLL_SECONDS="${POLL_SECONDS:-15}"

# Succeeds once node $1 has sent a report made after this call, with its tunnel
# connected. If nothing answers at all, there is no service left to protect.
require_serving() {
  local node="$1" since began=$SECONDS answered=false body
  since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Waiting for node $node to prove it is serving"
  while ((SECONDS - began < WAIT_SECONDS)); do
    if body="$(curl -fsS --max-time 10 "$API_URL/api/evidence" 2>/dev/null)"; then
      answered=true
      if jq -e --arg n "$node" --arg t "$since" \
        'any(.nodes[]; .node == $n and .generatedAt > $t and (.tunnel.connections // 0) > 0)' <<<"$body" >/dev/null; then
        echo "Node $node is serving"
        return 0
      fi
    elif [[ $answered == false ]] && ((SECONDS - began >= SILENT_SECONDS)); then
      echo "Nothing is serving, so there is nothing to protect"
      return 0
    fi
    sleep "$POLL_SECONDS"
  done
  echo "::error::Node $node is not serving. Not replacing the other node."
  return 1
}

# The dynamic group depends on its node. Without it, the new node may not read
# the tunnel token and would never come up.
apply_node() {
  terraform apply -no-color -auto-approve "-target=module.compute.oci_identity_dynamic_group.node[\"$1\"]"
}

for _ in 1 2 3 4; do
  terraform plan -no-color -out=tfplan
  changes="$(terraform show -json tfplan | jq -r '
    .resource_changes[]?
    | select(.address | startswith("module.compute.oci_core_instance.node["))
    | select(.change.actions | (index("create") or index("delete")))
    | "\(if (.change.actions | index("delete")) then "replace" else "create" end) \(.index)"')"
  mapfile -t create < <(awk '$1 == "create" { print $2 }' <<<"$changes")
  mapfile -t replace < <(awk '$1 == "replace" { print $2 }' <<<"$changes")

  if ((${#replace[@]} == 0)); then
    terraform apply -no-color tfplan
    exit 0
  fi
  if ((${#create[@]} > 0)); then
    apply_node "${create[0]}"
    continue
  fi
  node="${replace[0]}"
  other=a
  [[ $node == a ]] && other=b
  require_serving "$other"
  if ((${#replace[@]} == 1)); then
    terraform apply -no-color tfplan
    exit 0
  fi
  apply_node "$node"
done
echo "::error::The plan did not settle"
exit 1
