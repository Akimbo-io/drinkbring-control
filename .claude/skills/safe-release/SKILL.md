---
name: safe-release
description: Use for EVERY code or text change in this repo, from the first edit to going live, and whenever the user asks to publish, release, merge, "пусни го", "качи го на живо", "готово ли е", or to undo/revert a change ("върни", "отмени последната промяна", "счупи се"). Branch, build, tests, plain-Bulgarian summary, pull request; a person merges it on GitHub.
---

# Safe release (branch → check → explain → approve → merge)

`main` auto-deploys to the live dashboard (drinkbring-dashboard.vercel.app). Nothing reaches `main`
without a person merging the pull request on GitHub.

## 1. Start on a fresh branch

```bash
git fetch origin
git status                      # must be clean; if not, ask the user what the leftover changes are
git switch -c <type>/<short-name> origin/main   # type: fix | feat | copy | docs | chore
```

Never commit on `main`. One request = one branch = one small change.

## 2. Make the change

Use the matching skill if there is one (`add-competitor-shop`, `change-content-calendar`,
`change-blog-style`, `change-product-copy-style`, `change-product-image-style`, `add-digest-topic`).
Respect the safety rules in `CLAUDE.md` section 2 (no live-shop writes, no automatic price changes,
no deletes, no secrets, DB changes only as a new `db/0NN_*.sql`).

## 3. Check it

```bash
npx tsc --noEmit
pnpm build
npx tsx --test scripts/_*.test.mts
node --test scripts/_*.test.mjs
```

- Known failures on `main` (22 Oct 2026): `_image-gate.test.mts` (2) and `_studio-mirror.test.mts` (1).
  Anything else failing is yours: fix it, or explain why the test expectation must change and update it.
- UI change: run `pnpm dev`, open the page, look at it at desktop and phone width.
- Review your own diff:
  ```bash
  git diff origin/main --stat
  git diff origin/main | grep -inE "api[_-]?key|secret|password|token|sk-[a-z0-9]|re_[a-z0-9]" || echo "no secrets found"
  git diff origin/main --name-status -- db/   # only NEW files (A) are allowed here, never M or D
  ```

## 4. Commit, push the branch, open a pull request

```bash
git add <the files you changed>      # never `git add -A` blindly; never add .env* files
git commit -m "<English, imperative, what and why>"
git push -u origin HEAD
gh pr create --base main --title "<short English title>" --body "<Bulgarian summary from step 5>"
```

Vercel builds a preview for the branch. Its link appears on the pull request
(`gh pr checks` or `gh pr view --comments`). The preview uses the SAME database as the live dashboard.

## 5. Explain it to the user in Bulgarian and ask

Short, everyday words, no jargon, no long dashes. Use this shape:

```
Готово за преглед (още НЕ е на живо).

Какво промених: <1-3 изречения, на езика на потребителя>
Как проверих: <например: проверката на кода мина, тестовете минаха, отворих страницата локално>
Какво не можах да проверя: <честно; например "не генерирах истинска статия, за да не харча кредити">
Трябва ли нещо на ръка: <например "да, файл db/059_... трябва да се пусне в Supabase преди пускането" или "не">
Къде да го видиш: <линк към preview или "пусни pnpm dev и отвори /competitors">

Ако е наред, отвори линка и натисни „Merge pull request“. Ако не е, кажи какво да променя.
```

## 6. Going live: the person presses "Merge" on GitHub

A hard guard (`.claude/settings.json` + `.claude/hooks/guard-main.sh`) blocks Claude Code from
pushing to `main`, force-pushing and running `gh pr merge`. Do not try to work around it. Going live is
always a click by a person. (Exception: when the terminal is logged into GitHub as a login listed in
`.claude/maintainers`, the guard lets `gh pr merge` through, but only merge after that person has said to
merge that specific pull request.)

- If a `db/` file is part of the change: first confirm the person has run it in the Supabase SQL editor.
- Give the person the pull request link (`gh pr view --web` or the URL from `gh pr create`) and say, in
  Bulgarian: „Отвори линка, натисни зеления бутон „Merge pull request“, после „Confirm“. След 2-4 минути
  промяната е на живо.“
- When they say it's merged, check it reached production:
  ```bash
  git fetch origin
  gh pr view <number> --json state,mergeCommit --jq '.state + " " + .mergeCommit.oid'
  gh api "repos/{owner}/{repo}/deployments?environment=Production&per_page=1" --jq '.[0].sha'
  ```
  The merge commit should match the latest production deployment. Tell the user in one line that it is
  live and what to look at.

## Undo a change that is already live

```bash
git fetch origin
git log origin/main --oneline -10          # find the commit of the change (one squash commit per release)
git switch -c revert/<short-name> origin/main
git revert --no-edit <sha>
```

Then steps 3-6 again (check, push, PR, Bulgarian summary, the person merges on GitHub). A revert of code does
not undo a SQL file that was already run, and does not undo anything already sent to the shop, Buffer or
the blog: say so if it applies. For an emergency, the hosting admin can also roll back instantly in Vercel.
