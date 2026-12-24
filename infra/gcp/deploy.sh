#!/usr/bin/env bash
# Deploys one image of services/telemetry-api to Cloud Run: deploy.sh IMAGE
# Used by setup.sh once and by the release workflow after that. A revision that
# fails its startup probe never gets traffic, so the previous one keeps serving.
#
# One instance with 0.08 vCPU and 128 MiB: even busy all month, that is about
# what the free tier covers. Only requests beyond 2 million a month cost money.
set -euo pipefail

config=$(dirname "$0")/project.json
project=${PROJECT_ID:-$(jq -r .projectId "$config")}
region=$(jq -r .region "$config")

gcloud run deploy "$(jq -r .service "$config")" --quiet \
  --project "$project" --region "$region" --image "$1" \
  --service-account "alexkri-run@$project.iam.gserviceaccount.com" \
  --execution-environment gen1 --cpu 0.08 --memory 128Mi --cpu-boost \
  --concurrency 1 --max 1 --min 0 --timeout 10 \
  --startup-probe httpGet.path=/api/trace,periodSeconds=2,timeoutSeconds=2,failureThreshold=15 \
  --set-env-vars "NODE_NAME=gcp,REGION=$region"
