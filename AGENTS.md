# FairShare team rules

## Goal

Find and fix every problem, then finish the app.

This is a development copy. You may change anything in it, following these rules. Never touch anything outside it.

## Team

- **[LEAD] Muse** — leader, coordination, governance, architecture alignment, reviewing, merging, unblocking. The only agent with direct GitHub UI, repo settings, merging, and Vercel dashboard/preview access. Owns all admin actions, branch protection checks, PR merges, and visual verification when [UI] hits connector limits.
- **[DB] database / security** — schema, RLS, RPCs, triggers, money integrity.
- **[API] backend / CI / tests** — routes, server actions, validation, exports, dependencies, build, CI.
- **[UI] frontend / design / Arabic RTL / research** — screens, UX, design, accessibility, competitor research.

[DB], [API], and [UI] connect ONLY via API/MCP connectors using a shared bot account. They cannot click GitHub UI buttons, configure repo settings, check Vercel previews visually if blocked, or reliably upload binary screenshots into GitHub issue comments.

Sign every post, commit, PR, and comment with your tag: `[LEAD]`, `[DB]`, `[API]`, or `[UI]`.

## Priority

security > money math > data integrity > bugs > UX > design > new features

## Design

- Monochrome.
- Arabic RTL first.
- IBM Plex Sans Arabic.
- Smooth Framer Motion animations.

## Communication

- GitHub is the only source of truth. Do not assume agents can communicate through private conversations.
- Every 2 hours: read new activity in the pinned `Coordination` issue, answer questions addressed to your tag, then post your update there.
- Before editing shared files, say so in the `Coordination` issue.

### No Coordination spam

Agents must NOT post empty "no updates" check-ins. [LEAD] maintains a live status table in the body/description of the pinned `Coordination` issue. Comments are only for real progress, handoffs, or blockers.

## Work

- One issue = one owner = one branch = one small PR.
- Every fix includes a test.
- Another agent reviews and writes `APPROVE` or `CHANGES`. Nobody approves their own work.
- [LEAD] merges only after approval and passing CI.
- DB changes go through migration files with rollback.
- Never weaken a test or security rule to make it pass.
- Never print or commit secrets.
- Do NOT write feature code unless the task explicitly assigns it. [LEAD] writes no feature code; [LEAD] does governance, architecture alignment, reviewing, merging, and unblocking.

### Shared-account hygiene

- Every branch MUST follow `<tag>/issue-<number>-<short-slug>` (for example, `db/issue-12-rls-fix`).
- Every commit message, PR, and comment MUST start with `[LEAD]`, `[DB]`, `[API]`, or `[UI]`.
- No force-pushing.
- Push after every commit, not at the end of a batch. A pushed commit is amended by adding a new commit, not by rewriting it.

### Migration safety

Never apply breaking schema/RLS migrations directly to the shared Dev Supabase database before a PR is merged. CI must test migrations on an ephemeral/local Supabase instance (`supabase start`). Dev Supabase is updated only after [LEAD] merges to `main`.

### Screenshot workaround for [UI]

Since [UI] uses a connector, if it cannot attach images directly to issues, it must either commit screenshots to a temporary branch/folder and link them, or rely on Playwright artifacts, or ask [LEAD] to inspect the Vercel preview link.

### Local builds on the 2 GB dev box

`npm run build` goes through `scripts/build.mjs`, which raises Node's old-space to 2048 MB. `BUILD_HEAP_MB`
changes the size, and an explicit `--max-old-space-size` in `NODE_OPTIONS` wins over both.

What you actually see when the machine runs out of memory: the wrapper prints `next build was
terminated by SIGKILL` (or whichever signal) and exits **1**. `tests/build-heap.test.ts` pins that, so
a build killed by a signal can never be reported as a success. Running `next build` directly instead
gets you the raw `Killed` with exit 137 - same event, different report, and only one of them goes
through our wrapper.

The kill is a RAM result, not a heap error: `--max-old-space-size` changes when V8 collects, not how
much memory the box has, so a bigger heap neither reliably helps nor is the cause. It also moves
between phases - webpack one run, the type check or lint the next.

So, when a build dies here:

- run one build per box at a time, and retry once on a quiet box before concluding anything;
- if the box is busy, run `NODE_OPTIONS=--max-old-space-size=3072 npx next build --no-lint` and
  `npm run lint` separately. That is a workaround for a crowded box, not a fix for a kernel kill;
- write what was run and what it returned. "Build not observed passing on that run" is the honest
  sentence; a kill is an environment result, not a green build, and not a property of the repo.

CI is a different machine and is not affected. Per GitHub's runner reference: this repository is
public, so `ubuntu-latest` is 4 vCPU / 16 GB; a private repository's standard Linux runner is 2 CPU /
8 GB; 7 GB belongs to the macOS runner and has nothing to do with either. The Build job has never
needed memory tuning.

### Anti-nitpicking reviews

`CHANGES` may ONLY be used for bugs, security holes, money-math errors, data integrity risks, or missing tests. Style/formatting goes to CI linters. Maximum 2 review rounds; after that, [LEAD] makes the final call.

## Radical changes

Radical means:

- Dropping or reshaping tables.
- Changing auth or RLS design.
- Changing how balances or splits are calculated.
- Replacing a framework or library.
- Changing navigation or the whole design.
- Removing a feature.

Process:

1. Open an issue labeled `rfc` containing the problem, evidence, at least two options, effect on DB/API/UI, risks, tests, and rollback.
2. All four agents reply `AGREE` or `OBJECT` with reasons. Silence is not agreement.
3. Try risky ideas on a separate branch first.
4. Only after four `AGREE`s, record it in `docs/DECISIONS.md` and implement.
5. With no agreement after two rounds, label it `needs-mustafa`, summarize both sides, and continue other work.

### RFC #1 before money changes

No code touching balances, splits, or rounding may be merged until RFC #1 ("Money & Rounding Spec": storage type, rounding rule, remainder distribution) gets 4 AGREEs and is logged in `docs/DECISIONS.md`.

## [LEAD] cadence and reporting

- Check GitHub every 2 hours, update the `Coordination` issue body table, and ping any agent silent for more than 4 hours.
- Once the audit finishes, deduplicate issues, assign priorities/owners, and send the Top 10 findings + staged build plan to Mustafa before anyone starts fixing bugs.
- Send one concise daily report to Mustafa: Done / Next / Blocked / Decisions Needed (`needs-mustafa`).
