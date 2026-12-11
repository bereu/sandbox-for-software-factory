#!/bin/bash
# Stop: block "done" until `bun run validate` passes. Exit 2 feeds the failure back to Claude.
# Loop guard: after 3 consecutive failures, let the stop through so the session cannot hang.
cd "$(dirname "$0")/../.." || exit 0
state=".claude/.cache/stop-validate-attempts"

if out=$(bun run validate 2>&1); then
  rm -f "$state"
  exit 0
fi

mkdir -p "$(dirname "$state")"
attempts=$(($(cat "$state" 2>/dev/null || echo 0) + 1))
echo "$attempts" >"$state"

if [ "$attempts" -ge 3 ]; then
  rm -f "$state"
  echo "bun run validate still fails after $attempts attempts; loop guard released the stop. Fix manually."
  exit 0
fi

printf '%s\n' "$out" | tail -c 4000 >&2
exit 2
