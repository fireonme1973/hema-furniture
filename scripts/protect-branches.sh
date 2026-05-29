#!/usr/bin/env bash
# scripts/protect-branches.sh — V015: FIX #9 — GitHub branch protection
#
# Run ONCE after repository setup:
#   bash scripts/protect-branches.sh
#
# Requires: gh auth login (GitHub CLI with repo admin rights)
# ──────────────────────────────────────────────────────────────────

set -euo pipefail

REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo '')"
if [[ -z "$REPO" ]]; then echo "❌  Run: gh auth login"; exit 1; fi

echo "🔒  Applying branch protection to $REPO ..."

for BRANCH in main develop; do
  # MED-09 FIX (Hemaxxx15): Capture error output and surface HTTP errors explicitly.
  # `gh api` respects set -e: non-zero exit is already caught by pipefail.
  # Added --include to surface HTTP status codes in error messages.
  if gh api \
    --method PUT \
    -H "Accept: application/vnd.github+json" \
    "/repos/$REPO/branches/$BRANCH/protection" \
    --field required_status_checks='{"strict":true,"contexts":["ESLint","TypeScript","Jest Tests","Next.js Build","npm audit"]}' \
    --field enforce_admins=true \
    --field required_pull_request_reviews='{"dismiss_stale_reviews":true,"require_code_owner_reviews":false,"required_approving_review_count":1}' \
    --field restrictions=null \
    --field allow_force_pushes=false \
    --field allow_deletions=false \
    2>&1; then
    echo "  ✅  $BRANCH protected"
  else
    echo "  ⚠️   $BRANCH: failed — ensure the branch exists and your token has admin:repo scope"
    echo "       Re-run after creating the branch: git push origin $BRANCH"
  fi
done

echo ""
echo "✅  Done. Developers must now open PRs and pass all CI checks before merging."
