#!/usr/bin/env bash
# One-time setup, run by the project's owner in Google Cloud Shell:
#   infra/gcp/setup.sh PROJECT_ID
# Safe to run again. It creates the service, and lets GitHub deploy new images to
# it without any stored key: only this repository, only main, only from the
# "production" environment, and only to this one service.
set -euo pipefail
cd "$(dirname "$0")"

export PROJECT_ID=${1:?usage: setup.sh PROJECT_ID}
export CLOUDSDK_CORE_PROJECT=$PROJECT_ID CLOUDSDK_CORE_DISABLE_PROMPTS=1
repo_id=475877554 # aleksgain/aleksgain.github.io; a renamed or copied repo does not match
region=$(jq -r .region project.json)
service=$(jq -r .service project.json)
image=ghcr.io/aleksgain/alexkri-telemetry:stable
run_sa=alexkri-run@$PROJECT_ID.iam.gserviceaccount.com
deploy_sa=alexkri-deploy@$PROJECT_ID.iam.gserviceaccount.com

step() { printf '\n== %s\n' "$*"; }
# A new service account can take a few seconds to be visible everywhere.
retry() { for _ in 1 2 3 4 5; do "$@" && return; sleep 5; done; return 1; }

step "Checking the project"
number=$(gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')
billing=$(gcloud billing projects describe "$PROJECT_ID" --format 'value(billingAccountName)')
[[ -n "$billing" ]] || { echo "No billing account is linked to $PROJECT_ID. Link one and run this again."; exit 1; }

step "Enabling APIs"
gcloud services enable run.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com billingbudgets.googleapis.com

step "Creating service accounts"
for name in alexkri-run alexkri-deploy; do
  gcloud iam service-accounts describe "$name@$PROJECT_ID.iam.gserviceaccount.com" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$name"
done

step "Deploying the service"
retry ./deploy.sh "$image"
gcloud run services add-iam-policy-binding "$service" --region "$region" --member allUsers --role roles/run.invoker >/dev/null

step "Letting GitHub deploy"
gcloud iam workload-identity-pools describe github --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create github --location global
provider=(--location global --workload-identity-pool github
  --issuer-uri https://token.actions.githubusercontent.com
  --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id"
  --attribute-condition "assertion.repository_id == '$repo_id' && assertion.ref == 'refs/heads/main' && assertion.environment == 'production'")
if gcloud iam workload-identity-pools providers describe site --location global --workload-identity-pool github >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc site "${provider[@]}"
else
  retry gcloud iam workload-identity-pools providers create-oidc site "${provider[@]}"
fi
retry gcloud iam service-accounts add-iam-policy-binding "$deploy_sa" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/github/attribute.repository_id/$repo_id" >/dev/null
retry gcloud iam service-accounts add-iam-policy-binding "$run_sa" --role roles/iam.serviceAccountUser --member "serviceAccount:$deploy_sa" >/dev/null
retry gcloud run services add-iam-policy-binding "$service" --region "$region" --role roles/run.developer --member "serviceAccount:$deploy_sa" >/dev/null

step "Creating a budget alert"
account=${billing#billingAccounts/}
budgets=$(gcloud billing budgets list --billing-account "$account" --format 'value(displayName)')
if ! grep -qx alexkri-free <<< "$budgets"; then
  # One unit of the billing account's own currency. It warns by email; it does not stop anything.
  gcloud billing budgets create --billing-account "$account" --display-name alexkri-free --budget-amount 1 \
    --filter-projects "projects/$PROJECT_ID" --threshold-rule percent=0.5 --threshold-rule percent=1.0 ||
    echo "Could not create the budget. Add one by hand under Billing > Budgets."
fi

step "Checking the service"
url=https://$service-$number.$region.run.app
curl -fsS --retry 5 --retry-all-errors "$url/api/trace"
printf '\n\nDone. Send me these two lines:\n  project ID:     %s\n  project number: %s\n' "$PROJECT_ID" "$number"
