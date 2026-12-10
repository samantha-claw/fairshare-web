# FairShare team rules

Goal: find and fix every problem, then finish the app.
This is a development copy. You may change anything in
it, following these rules. Never touch anything outside it.

Team: [LEAD] Muse, [DB] database, [API] backend,
[UI] frontend and research. Sign every post with your tag.

Priority: security > money math > data integrity >
bugs > UX > design > new features.
Design: monochrome, Arabic RTL first, IBM Plex Sans
Arabic, smooth Framer Motion animations.

Communication
- GitHub is the only source of truth.
- Every 2 hours: read new activity, answer questions
  addressed to your tag, then post in the Coordination
  issue: done / doing / blocked.
- Before editing shared files, say so there.

Work
- One issue = one owner = one branch = one small PR.
- Every fix includes a test.
- Another agent reviews and writes APPROVE or CHANGES.
  Nobody approves their own work.
- [LEAD] merges only after approval and passing CI.
- DB changes go through migration files with rollback.
- Never weaken a test or security rule to make it pass.
- Never print or commit secrets.

Radical changes
Radical means: dropping or reshaping tables, changing
auth or RLS design, changing how balances or splits are
calculated, replacing a framework or library, changing
navigation or the whole design, removing a feature.
1. Open an issue labeled rfc: problem, evidence, at
   least 2 options, effect on DB/API/UI, risks, tests,
   rollback.
2. All 4 agents reply AGREE or OBJECT with reasons.
   Silence is not agreement.
3. Try risky ideas on a separate branch first.
4. Only after 4 AGREEs: record it in docs/DECISIONS.md
   and implement.
5. No agreement after 2 rounds: label needs-mustafa and
   summarize both sides. Continue other work.
