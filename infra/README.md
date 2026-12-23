# Control plane runbook

Two Always Free A1 nodes (1 OCPU / 6 GB each) behind one Cloudflare Tunnel, serving `api.alexkri.net`. The website is on Cloudflare Pages and does not depend on anything here: no apply or destroy can take it down.

## First deployment

**1. State bucket**, once, from your machine:

```bash
cd infra/terraform/bootstrap
cp terraform.tfvars.example terraform.tfvars   # fill in
terraform init && terraform apply
```

Its own state stays local; the bucket is the only thing in it.

**2. Merge to `main`.** Pages publishes the site, which shows the control plane as offline for now. `Release telemetry API` builds the image.

**3. Make the image public.** GitHub → Packages → `alexkri-telemetry` → visibility: public. Nodes pull anonymously.

**4. GitHub environment `production`.** Limit it to `main` and `refs/pull/*/merge`, leave required reviewers off (the merge is the approval), and put the secrets there, not at repository level:

| Kind | Name |
|---|---|
| Secret | `CLOUDFLARE_API_TOKEN`: Account › Cloudflare Tunnel › Edit, and Zone › DNS › Edit for this zone only |
| Secret | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID` |
| Secret | `OCI_TENANCY_OCID`, `OCI_USER_OCID`, `OCI_FINGERPRINT`, `OCI_PRIVATE_KEY_PEM`, `OCI_COMPARTMENT_ID` |
| Variable | `OCI_NAMESPACE` (bootstrap output), `OCI_SSH_PUBLIC_KEY`, `OCI_REGION`, `TF_STATE_BUCKET` |

**5. Terraform.** A pull request that touches `infra/` gets a comment with its plan. Merging it applies. To try again without a change, run Actions → Terraform on `main`. Or locally, from `environments/prod`:

```bash
terraform init -backend-config=bucket=alexkri-tfstate \
  -backend-config=namespace=<ns> -backend-config=region=eu-frankfurt-1
../../apply.sh
```

"Out of host capacity" means that availability domain has no free A1. `hunt.yml` then tries all of them every five minutes until both nodes exist, opens an issue and switches itself off. Start it again with `gh workflow enable hunt.yml`, then `gh workflow run hunt.yml`. Afterwards, set each node's `ad_index` to where it landed, so a rebuild returns there. To see where there is room, run this in the OCI Cloud Shell:

```bash
for ad in $(oci iam availability-domain list --query "join(' ', data[].name)" --raw-output); do
  oci compute compute-capacity-report create --compartment-id "$OCI_TENANCY" --availability-domain "$ad" \
    --shape-availabilities '[{"instanceShape":"VM.Standard.A1.Flex","instanceShapeConfig":{"ocpus":1,"memoryInGBs":6}}]' \
    --query 'data."shape-availabilities"[0]."availability-status"' --raw-output | sed "s/^/$ad  /"
done
```

**6. Check.** Allow about ten minutes for first boot, then `curl https://api.alexkri.net/api/trace`. The Cloudflare dashboard should list two connectors.

**7. Publish the article:** remove `draft: true`.

## Day to day

| Task | How |
|---|---|
| Release the API | Merge to `main`. Node A updates at :05, node B at :35 |
| Roll back | Automatic if unhealthy. Otherwise revert and release again |
| Freeze releases | Set `api_release` to a digest |
| Rotate the tunnel token | Rotate in Cloudflare, then run the Terraform workflow. Nodes fetch it within the hour |
| Change anything in `infra/node/` | It is baked into cloud-init, so nodes are **replaced**. `apply.sh` does one at a time and stops if the other one is not serving |

Do not run a bare `terraform apply` when the plan replaces both nodes: they would go down together. A replaced node gives up its host first, so if Oracle has no free A1 at that moment, you run on one node until a later run succeeds.

## Nightly drills

At 02:20 UTC one node breaks for real while the other watches through `api.alexkri.net`. Node and fault rotate, so six nights cover everything. Results appear on the home page.

| Fault | What happens | Prediction |
|---|---|---|
| `connector-kill` | SIGKILL `cloudflared`, stay down 90 s | No gap over 30 s |
| `api-crash` | SIGKILL the API process | No gap over 10 s |
| `bad-release` | The current image restarts with a flag that fails its health check | Rolled back, never served, no gap over 5 s |

A drill is skipped if the other node has not reported healthy within 15 minutes. If the drill script itself dies, systemd runs the updater, which repairs the node.

Switch drills off, and on again:

```bash
echo off | oci os object put -ns <ns> -bn alexkri-cp-reports --name control/drills-off --file -
oci os object delete -ns <ns> -bn alexkri-cp-reports --name control/drills-off
```

To change a prediction, edit `maxGapSeconds` in `services/telemetry-api/drill.go` and `PREDICTED_GAP` in `src/lib/evidence.ts`. A test keeps them in step.

The nodes exchange reports every 10 minutes, about 17,500 Object Storage requests a month out of the free 50,000. A rebuilt node restores its own history from there.

## Break glass

There is no SSH by design. Use the OCI serial console, or set `admin_ssh_cidrs = ["<your ip>/32"]`, apply, and remove it afterwards. Then `journalctl -u alexkri-update` on the node.

## Known limits

- **Idle reclaim.** Oracle may reclaim Always Free VMs that stay under 20% CPU, network and memory for 7 days. These nodes will. Check whether a Pay As You Go account exempts you; if not, expect to rebuild now and then.
- **Same region.** Always Free compute only exists in the home region.
- **The observer sits in Frankfurt too.** Drills measure failover as seen from there, not from everywhere.
- **State contains the tunnel token.** Keep the bucket private.
- **Tunnel routing.** Cloudflare picks the replica. There is no weighting, and a hung API that does not crash is only withdrawn at the next hourly check.
