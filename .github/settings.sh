#!/usr/bin/env bash
# The repository's settings, as code. Run by the owner, with gh signed in:
#   .github/settings.sh
# Safe to run again. Prints one line per setting.
set -uo pipefail
cd "$(dirname "$0")" || exit 1
repo=repos/aleksgain/aleksgain.github.io
failed=0

apply() { # apply WHAT METHOD PATH [JSON]
  local out
  if out=$(gh api --silent -X "$2" "$repo$3" ${4:+--input -} <<< "${4:-}" 2>&1); then
    echo "ok    $1"
  else
    echo "FAIL  $1: ${out%%$'\n'*}"
    failed=1
  fi
}

apply "secret scanning and push protection" PATCH "" '{"security_and_analysis": {"secret_scanning": {"status": "enabled"}, "secret_scanning_push_protection": {"status": "enabled"}}}'
apply "Dependabot alerts" PUT /vulnerability-alerts
apply "Dependabot security fixes" PUT /automated-security-fixes
apply "private vulnerability reports" PUT /private-vulnerability-reporting
apply "CodeQL code scanning" PATCH /code-scanning/default-setup '{"state": "configured", "query_suite": "default"}'

apply "merged branches are deleted, auto-merge is possible, no wiki or projects" PATCH "" '{"delete_branch_on_merge": true, "allow_auto_merge": true, "allow_rebase_merge": false, "has_wiki": false, "has_projects": false}'

apply "only known actions may run" PUT /actions/permissions '{"enabled": true, "allowed_actions": "selected"}'
apply "the list of known actions" PUT /actions/permissions/selected-actions '{"github_owned_allowed": true, "verified_allowed": false, "patterns_allowed": ["docker/*", "google-github-actions/*", "hashicorp/setup-terraform@*"]}'
apply "workflows are read-only unless they ask" PUT /actions/permissions/workflow '{"default_workflow_permissions": "read", "can_approve_pull_request_reviews": false}'
apply "strangers' pull requests wait for approval to run" PUT /actions/permissions/fork-pr-contributor-approval '{"approval_policy": "all_external_contributors"}'
apply "logs and artifacts are kept for 30 days" PUT /actions/permissions/artifact-and-log-retention '{"days": 30}'

if id=$(gh api "$repo/rulesets" --jq '.[] | select(.name == "main") | .id'); then
  if [[ -n "$id" ]]; then
    apply "rules for main (updated)" PUT "/rulesets/$id" "$(< rulesets/main.json)"
  else
    apply "rules for main (created)" POST /rulesets "$(< rulesets/main.json)"
  fi
else
  echo "FAIL  rules for main: could not list the existing ones"
  failed=1
fi

exit "$failed"
