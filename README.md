# DrinkBring Command Centre

Internal dashboard for drinkbring.com (Bulgarian online shop on CloudCart). UI in Bulgarian.

- **Team, not developers:** start with `docs/START-TUK.md`.
- **AI agents and developers:** start with `CLAUDE.md`. The traps of each area are in `.claude/rules/`.
- **Taking over, what is left to do:** `docs/PRODALZHI-OT-TUK.md`.
- **What the database looks like:** `docs/db-schema.md`.

```bash
pnpm install
cp .env.example .env.local   # ask the hosting admin for the values
pnpm dev                     # http://localhost:3000
pnpm check                   # must pass after every change
```

`main` deploys to the live dashboard, and the app writes to a live shop. Work on a branch and open a pull request.
