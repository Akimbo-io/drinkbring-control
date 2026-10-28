#!/usr/bin/env bash
# Hard guard: Claude Code never puts anything live on its own.
# `main` auto-deploys to the live dashboard, so this blocks every way of changing
# it from a Claude Code session. Going live = a person presses "Merge" on GitHub.
input=$(cat)
cmd=$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null)
[ -z "$cmd" ] && exit 0

block() {
  echo "СПРЯНО: $1" >&2
  echo "Промените отиват на живо само когато човек натисне „Merge“ в GitHub. Отвори pull request и дай линка на потребителя." >&2
  exit 2
}

norm=$(printf '%s' "$cmd" | tr '\n' ' ')

# Merging a pull request from the terminal (gh pr merge, or the merge API).
# Allowed only when the terminal's GitHub login is listed in .claude/maintainers
# (Anchor Media). Everyone else merges by pressing "Merge" on GitHub.
is_maintainer() {
  local list="${CLAUDE_PROJECT_DIR:-.}/.claude/maintainers" login
  [ -f "$list" ] || return 1
  login=$(gh api user --jq .login 2>/dev/null) || return 1
  [ -n "$login" ] && grep -v '^#' "$list" | tr -d ' \r' | grep -Fxqi "$login"
}
if printf '%s' "$norm" | grep -Eq '(^|[;&| ])gh +pr +merge|gh +api .*(/merges|/pulls/[0-9]+/merge)'; then
  is_maintainer || block "сливането на pull request става само от човек в GitHub."
fi

if printf '%s' "$norm" | grep -Eq '(^|[;&| ])git +push'; then
  # Force pushes rewrite history.
  printf '%s' "$norm" | grep -Eq 'git +push[^;&|]*( --force| -f( |$)|--force-with-lease| \+[^ ]+)' && block "force push не е позволен."
  # Any refspec that lands on main/master, or deleting it.
  printf '%s' "$norm" | grep -Eq 'git +push[^;&|]*( |:)(refs/heads/)?(main|master)( |$|;|&|\|)' && block "директно качване в main не е позволено."
  # A bare `git push` while sitting on main.
  branch=$(git -C "${CLAUDE_PROJECT_DIR:-.}" rev-parse --abbrev-ref HEAD 2>/dev/null)
  if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
    printf '%s' "$norm" | grep -Eq 'git +push( +-u)?( +origin)?( *$|[;&|])' && block "в момента си на main; направи нов клон."
  fi
fi

# Committing straight onto main.
if printf '%s' "$norm" | grep -Eq '(^|[;&| ])git +commit'; then
  branch=$(git -C "${CLAUDE_PROJECT_DIR:-.}" rev-parse --abbrev-ref HEAD 2>/dev/null)
  if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
    block "не се правят промени директно в main; направи нов клон (git switch -c fix/<име>)."
  fi
fi

exit 0
