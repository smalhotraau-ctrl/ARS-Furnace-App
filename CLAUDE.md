# ARS Furnace App — project rules

React + TypeScript + Tailwind PWA, Supabase backend (Postgres, Auth, RLS, Edge Functions),
deployed to Render from `main`. The owner is a factory owner, not a developer: explain changes
in plain language and keep each change small and clear.

## Specs

Product specs live in the repo root: `03_APP_Furnace_PRD_v2.md` (master index) and the module
files `03a`–`03l`. Read the relevant module file before changing a screen.
Raw Material (`src/rm`): `04_…`, `04a_…`. Maintenance (`src/mnt`): `05_APP_Maintenance_Round1_Plan.md`.
The three apps share logins and this website, but no data (two agreed links: the Gate Entry login
handles Maintenance's returnable gate passes, and every login can report a breakdown).
Maintenance stock (`src/stock`, migration 67) is separate from furnace heats and Raw Material stock
(owner decision, 24 Dec 2026); its only link is that an indent item picked from the stock list adds to
stock when the gate receives it.

## Rules

1. **`cycle_log` rows are immutable.** Never add edit, amend, or delete for them, in the UI or
   the database. (Finishing an open stage is the only write after insert.)
2. **Offline-first.** All inserts go through the shared idempotent helpers in
   `src/lib/offlineQueueSync.ts`. Never send an explicit `id` on insert; dedup runs on
   `idempotency_key`.
   Every offline queue must also be listed in `src/lib/pendingUploads.ts`, so Sign out uploads
   it first and warns if anything is still unsent (queues are per device, not per user).
3. **Layout by role.** Supervisor and QA screens are mobile-only, phone-width. Plant Head and
   Owner screens are desktop-friendly (see `src/lib/pageLayout.ts`).
4. **Light and dark mode.** Text must be readable in both. Check both before finishing.
5. **Database changes need a migration.** Any change that touches the database gets a new
   numbered SQL file in `database/` (next number after the highest existing one, e.g.
   `34_...sql`). Claude runs migrations on Supabase, but **only after the owner says yes**:
   before running one, explain in plain language what it changes and wait for approval.
6. **Readable errors.** Show errors as readable messages, never `[object Object]`.
7. **Flags never block the floor.** Flags and exceptions only show to Plant Head or Owner.
   The only hard blocks in the app are one active heat per furnace, and no gate-out without an
   approved gate pass (owner decision, 22 Dec 2026).
8. **Build before done.** Run `npm run build` and make sure it passes before reporting a task
   as done.
9. Bilingual (English + Hindi) on every user-facing string, using `t(en, hi)` from
   `LanguageContext`.
10. **Every count badge must lead to its items.** If a tab or button shows a number (e.g.
    "Approvals 8"), opening it must show exactly those items at the top, under a clear heading.
    If the viewer can't act on them, say who can (e.g. "Waiting for Owner approval").
11. **No raw data on screen.** Never show JSON, ids or code-like text to users; describe
    records in plain words (e.g. "Furnace B — Active: Yes", not `{"active":true}`).
12. **Never report a number you have not calculated.** Any figure given to the owner (totals,
    differences, percentages, "more/less than") must come from an actual calculation or query,
    not from reading or estimating — and say which way a difference goes only after computing it.
13. **A role that saves a record must be able to read it back** (inserts read the row back, and the
    duplicate check needs read access). If a role may write but must not read (e.g. flags shown
    only to Plant Head / Owner), save with `insertWriteOnly` in `src/lib/offlineQueueSync.ts`.
    After any change to row-level security, run `database/checks/write_without_read.sql`.
14. **A new status or rule must also fix records already part-way.** When a release changes how a
    heat moves between statuses, heats that are mid-way at deploy time must move too (the app's
    self-correction on load, or a one-off fix in the migration). Check open heats after deploying.
15. **One tap, one record.** Buttons that save (Start, Finish, Add, Save) are disabled while the
    save runs, so a double tap can never record twice.
