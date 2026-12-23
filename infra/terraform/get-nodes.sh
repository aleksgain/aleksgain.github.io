#!/usr/bin/env bash
# Tries once to create each missing node, in every availability domain the
# other node is not in. Run it from environments/prod, after terraform init,
# as often as needed.
#
# Exit 0: both nodes exist. Exit 75: no luck, try again later. Anything else is
# a real error that trying again will not fix.
set -euo pipefail

# "a 0" for a node that exists in the first availability domain.
existing() {
  terraform show -json | jq -r '
    .values.root_module.child_modules[]?.resources[]?
    | select(.address | startswith("module.compute.oci_core_instance.node["))
    | "\(.index) \((.values.availability_domain | capture("(?<n>[0-9]+)$").n | tonumber) - 1)"'
}

out="$(mktemp)"
trap 'rm -f "$out"' EXIT

for node in a b; do
  have="$(existing)"
  grep -q "^$node " <<<"$have" && continue
  created=false
  for ad in 0 1 2; do
    grep -q " $ad\$" <<<"$have" && continue
    echo "Node $node: trying availability domain $((ad + 1))"
    # The policy pulls in the node and its dynamic group.
    if TF_VAR_ad_override="{\"$node\":$ad}" terraform apply -no-color -auto-approve \
      "-target=module.compute.oci_identity_policy.node[\"$node\"]" >"$out" 2>&1; then
      echo "Node $node: created in availability domain $((ad + 1))"
      created=true
      break
    fi
    if grep -q 'Out of host capacity' "$out"; then
      echo "Node $node: no free host"
    elif grep -qiE 'TooManyRequests|Error acquiring the state lock|50[0234]-|timeout|connection re(set|fused)' "$out"; then
      echo "Rate limited, a brief outage, or another run is busy"
      exit 75
    else
      cat "$out"
      exit 1
    fi
  done
  # What has no room for this node has none for the other one either.
  [[ $created == true ]] || exit 75
done

echo "Both nodes exist:"
existing | awk '{ print "  node " $1 ": ad_index = " $2 }'
