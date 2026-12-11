#!/bin/bash
# Stop: terraform fmt/validate/test for infra/terraform (INFRA-001), mirroring the CI
# `terraform` job. Exit 2 feeds the failure back to Claude.
#
# Two no-ops by design, not loopholes:
#   - terraform not installed: best-effort locally; CI is the backstop regardless.
#   - no uncommitted change under infra/terraform: once this session's infra work is
#     committed there is nothing new to catch here, and re-running init+validate+test
#     across 8 directories on every unrelated stop (e.g. a src/ only session) is not
#     worth the latency `bun run validate` doesn't have to pay.
#
# Loop guard: after 3 consecutive failures, let the stop through so the session cannot hang
# (same pattern as validate-on-stop.sh).
cd "$(dirname "$0")/../.." || exit 0
command -v terraform >/dev/null 2>&1 || exit 0
git status --porcelain -- infra/terraform 2>/dev/null | grep -q . || exit 0

state=".claude/.cache/stop-terraform-attempts"

run_all() {
  terraform -chdir=infra/terraform fmt -recursive -check -diff || return 1
  for dir in infra/terraform/bootstrap infra/terraform/modules/* infra/terraform/envs/*; do
    (
      cd "$dir" || exit 1
      terraform init -backend=false -input=false >/dev/null &&
        terraform validate &&
        { [ -d tests ] && terraform test || true; }
    ) || return 1
  done
}

if out=$(run_all 2>&1); then
  rm -f "$state"
  exit 0
fi

mkdir -p "$(dirname "$state")"
attempts=$(($(cat "$state" 2>/dev/null || echo 0) + 1))
echo "$attempts" >"$state"

if [ "$attempts" -ge 3 ]; then
  rm -f "$state"
  echo "terraform fmt/validate/test still fails after $attempts attempts; loop guard released the stop. Fix manually."
  exit 0
fi

printf '%s\n' "$out" | tail -c 4000 >&2
exit 2
