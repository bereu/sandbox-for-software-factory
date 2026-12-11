#!/bin/bash
# PostToolUse (Edit|Write): lint the edited file. Exit 2 feeds the tool's output back to Claude.
f=$(jq -r '.tool_input.file_path // empty')
case "$f" in
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.tf | *.tftest.hcl) ;;
  *) exit 0 ;;
esac
cd "$(dirname "$0")/../.." || exit 0

case "$f" in
  *.tf | *.tftest.hcl)
    # Best-effort: a teammate without terraform installed isn't blocked; CI's
    # `terraform` job (INFRA-001) is the backstop regardless.
    command -v terraform >/dev/null 2>&1 || exit 0
    cmd=(terraform fmt -check -diff "$f")
    ;;
  *)
    cmd=(bunx oxlint "$f")
    ;;
esac

if ! out=$("${cmd[@]}" 2>&1); then
  printf '%s\n' "$out" >&2
  exit 2
fi
