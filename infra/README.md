# Control plane runbook

One Always Free VM behind a Cloudflare Tunnel, serving `api.alexkri.net`. The website is on Cloudflare Pages and the other backend is a Worker (`services/edge`), so no apply or destroy here can take either down.

## First deployment

**1. State bucket**, once, from your machine:

```bash
cd infra/terraform/bootstrap
cp terraform.tfvars.example terraform.tfvars   # fill in
terraform init && terraform apply
```

Its own state stays local; the bucket is the only thing in it.

**2. Merge to `main`.** Pages publishes the site, `Deploy the Worker` brings up `edge.alexkri.net`, and `Release telemetry API` builds the image.

**3. Make the image public.** GitHub → Packages → `alexkri-telemetry` → visibility: public. The VM pulls anonymously.

**4. GitHub environment `production`.** Limit it to `main` and `refs/pull/*/merge`, leave required reviewers off (the merge is the approval), and put the secrets there, not at repository level:

| Kind | Name |
|---|---|
| Secret | `CLOUDFLARE_API_TOKEN`: Account › Cloudflare Tunnel › Edit, Account › Workers Scripts › Edit, Zone › Workers Routes › Edit, Zone › DNS › Edit; this account and zone only |
| Secret | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID` |
| Secret | `CLOUDFLARE_COSTS_TOKEN`: Account › Billing › Read, Account › Account Analytics › Read. The Worker gets a copy, so nothing more than that |
| Secret | `REBUILD_TOKEN`: a fine-grained GitHub token for this repository only, Actions › Read and write. The Worker starts the rebuild drill with it. Without it, or once it has expired, that drill is called off |
| Secret | `OCI_TENANCY_OCID`, `OCI_USER_OCID`, `OCI_FINGERPRINT`, `OCI_PRIVATE_KEY_PEM`, `OCI_COMPARTMENT_ID` |
| Variable | `OCI_NAMESPACE` (bootstrap output), `OCI_SSH_PUBLIC_KEY`, `OCI_REGION`, `TF_STATE_BUCKET` |

**5. Terraform.** A pull request that touches `infra/` gets a comment with its plan. Merging it applies. To try again without a change, run Actions → Terraform on `main`. Or locally, from `environments/prod`:

```bash
terraform init -backend-config=bucket=alexkri-tfstate \
  -backend-config=namespace=<ns> -backend-config=region=eu-frankfurt-1
terraform apply
```

"Out of host capacity" means Oracle has no free machine right now. `hunt.yml` tries again every few minutes until it gets one, opens an issue and switches itself off. To start it by hand: `gh workflow enable hunt.yml`, then `gh workflow run hunt.yml`. To see where there is room, run this in the OCI Cloud Shell:

```bash
for ad in $(oci iam availability-domain list --query "join(' ', data[].name)" --raw-output); do
  for shape in '{"instanceShape":"VM.Standard.E2.1.Micro"}' '{"instanceShape":"VM.Standard.A1.Flex","instanceShapeConfig":{"ocpus":1,"memoryInGBs":6}}'; do
    oci compute compute-capacity-report create --compartment-id "$OCI_TENANCY" --availability-domain "$ad" --shape-availabilities "[$shape]" \
      --query 'data."shape-availabilities"[0].["instance-shape","availability-status"] | join(`" "`, @)' --raw-output | sed "s/^/$ad  /"
  done
done
```

To use the Arm shape instead, set `shape` to `VM.Standard.A1.Flex` in `environments/prod/variables.tf`. Changing it later replaces the VM.

**6. Check.** Allow about ten minutes for first boot, then `curl https://api.alexkri.net/api/trace`. On the AMD shape, allow twenty.

## Day to day

| Task | How |
|---|---|
| Release the API | Merge to `main`. The VM picks it up at :05 |
| Release the Worker | Merge to `main` |
| Roll back | Automatic if unhealthy. Otherwise revert and release again |
| Freeze releases | Set `api_release` to a digest |
| Rotate the tunnel token | Rotate in Cloudflare, then run the Terraform workflow. The VM fetches it within the hour |
| Change anything in `infra/node/` | It is baked into cloud-init, so merging **replaces** the VM. The Worker covers. The old VM goes first, so if Oracle has nothing free, the hunt takes over |

## Nightly drills

At 02:20 UTC the VM breaks itself for real. The Worker asks for `/api/trace` once a second from two minutes before until five minutes after, and judges the result. The kind is drawn from the date: shuffled, each one once every nine nights.

| Fault | What happens | It may be gone for |
|---|---|---|
| `connector-kill` | SIGKILL `cloudflared`, stay down 60 s | 120 s |
| `api-crash` | SIGKILL the API process | 20 s |
| `bad-release` | The current image restarts with a flag that fails its health check | 180 s, never served, rolled back |
| `reboot` | The whole VM restarts | 240 s |
| `disk-full` | The disk is filled to the last byte for 60 s | 5 s |
| `slow` | The API is frozen for 5 s at a time, for 60 s | 120 s |
| `registry-gone` | The image registry and the vault are cut off, then the updater runs | 5 s |
| `worker-gone` | The Worker answers 503 to everybody for 2 minutes. The VM watches it and reports | 150 s, and the VM must not miss 5 s |
| `rebuild` | The VM is deleted and Terraform orders a new one. Watched for an hour | 30 min |

**The rebuild** runs in GitHub Actions, as the job `rebuild` in `terraform.yml`. The Worker starts it as soon as it is watching. The job asks Oracle whether a machine is free. If not, the drill is called off. The answer is only a snapshot, so the order can still fail. Then `hunt.yml` keeps trying and opens an issue. The drill counts as failed, and the site shows how long it took to get the server back, whoever did it. To go through the motions without touching the VM, start the Terraform workflow by hand with **check the rebuild**.

The VM calls a drill off if the Worker does not answer or is not watching. If the drill script itself dies, systemd runs the updater, which takes back whatever the drill left behind.

To switch drills off, set `DRILLS` to `"off"` in `services/edge/wrangler.jsonc`. The limits are `LIMIT_SECONDS` in `src/lib/evidence.ts`; the Worker and the site both use them.

## Cloud Run

The understudy: the VM's API image, asleep on Google Cloud until a browser finds both other backends gone. The Worker calls it once a minute to prove that it wakes up.

The project and service are named in `infra/gcp/project.json`, and the service's address is in `connect-src` in `public/_headers`. A test fails if they differ.

`Release telemetry API` deploys every image. GitHub proves who it is with a short-lived token, so no key is stored anywhere. Google accepts it only from this repository's `main` branch in the `production` environment, and it can only touch this one service.

**Cost.** Google does not stop at the free limits. The service is capped at one instance with 0.08 vCPU, so compute stays about free even under constant load. Requests beyond 2 million a month cost $0.40 per million. Anybody can send those, so put a spend cap on it: Billing → Budgets & alerts → create a budget with **Spend cap enforcement**, this project, service Cloud Run. An alert alone stops nothing. If you change the cap or a plan, change what the site says about it: `PROVIDERS` in `src/lib/costs.ts`. To stop it all: `gcloud run services delete alexkri-api --region us-east1`.

## Costs

The Worker asks each provider once an hour what it has charged this month. If one does not answer, the site shows no total.

- **Cloudflare:** the billing and analytics APIs, with `CLOUDFLARE_COSTS_TOKEN`. `Deploy the Worker` passes it on.
- **Oracle:** the Usage API, as a user that can read cost reports and nothing else (`modules/costs`). The Terraform workflow stores its key in the Worker as `OCI_COSTS`, once. To rotate: `terraform apply -replace=module.costs.tls_private_key.costs`, delete the secret from the Worker, and run the workflow again.
- **Google:** has no API for this. Its billing export writes to the BigQuery dataset `billing`, and Cloud Run reads that as `alexkri-run`, at `/api/costs`, in dollars at the rate Google states in the bill. It needs `roles/bigquery.jobUser` and `roles/monitoring.viewer` on the project and `READER` on the dataset. Google can be days late with the first rows, also after the first of a month. If the table is readable but has nothing for this month, the page works the amount out from usage and says so.

Free allowances, list prices and the price of the domain are constants in `src/lib/costs.ts`. `npx wrangler tail alexkri-edge` shows what a provider said when it refused.

## Break glass

There is no SSH by design. Use the OCI serial console, or set `admin_ssh_cidrs = ["<your ip>/32"]`, apply, and remove it afterwards. Then `journalctl -u alexkri-update` on the node.

## Known limits

- **Idle reclaim.** Oracle may reclaim Always Free VMs that stay under 20% CPU and network for 7 days. This one will. Check whether a Pay As You Go account exempts you; if not, expect a rebuild now and then.
- **Same region.** Always Free compute only exists in the home region.
- **1 GB of memory.** The containers are capped at about 500 MB together. There is 2 GB of swap for updates.
- **Cloudflare is shared.** It carries the site, the Worker and the tunnel. Cloud Run would still answer, but no page would load to ask it.
- **The Worker's free plan** allows 100,000 requests a day. An open tab uses about 420 an hour.
- **State contains the tunnel token** and the key that reads Oracle's cost reports. Keep the bucket private.
