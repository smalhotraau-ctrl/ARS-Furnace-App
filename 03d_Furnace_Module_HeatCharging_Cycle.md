# Module — Heat Charging & Cycle Log
### One combined screen (not two separate tabs) · Tables: `furnace.heats`, `furnace.charge_lines`,
### `furnace.cycle_log`, `furnace.heat_cancel_requests`, `furnace.heat_no_corrections`

> **UI note:** Charging and Cycle Log are one continuous flow for Supervisor, not two screens
> to navigate between. Before a heat is active, show the "Start New Heat" form. Once a heat
> is active, show the 9-stage cycle tap grid and the charge-line entry form together on one
> screen for that heat — charge lines can be added at any point while the heat is active, not
> gated to a specific stage, since mid-heat additions can happen during melting, alloying,
> etc. QA's Spectro screen (03e) stays fully separate — this only merges Supervisor's own two
> screens into one.

> Build from this file + `03a_Furnace_DataModel.md` + `03b_Furnace_Roles_Permissions.md`.
> This is the most control-heavy module in the app — read it fully before writing any code
> here, especially the heat-number generation logic and the one true [GATE].

## 1. Heat-number generation

Format: `{FurnaceLetter}{MonthLetter}{YY}-{Seq}` — e.g. `AH26-10` = Furnace with
`heat_code_letter = A`, August (`H`, the 8th letter), year 2026, 10th heat run on that
furnace that month.

- **Furnace letter** — from `furnaces.heat_code_letter`, assigned once per furnace in Master
  Admin when it's added.
- **Month letter** — computed from the heat's start date: A=Jan … L=Dec.
- **Year** — two digits, from the heat's start date.
- **Sequence** — resets to 1 on the 1st of each month, per furnace. Normally two digits; if a
  furnace somehow exceeds 99 heats in a month, roll to three digits rather than erroring.

This code is **never typed by any user.** It is always system-generated.

### Connectivity requirement

Starting a new heat requires a live connection, by design — the server needs to safely
confirm and reserve the next sequence number, which two offline devices cannot safely agree
on independently. This is the one deliberate exception to this app's offline-first
architecture; everything that happens *during* an already-started heat (charging, cycle taps,
temps, output, bundling) stays fully offline-capable.

**Emergency offline start:** if there is genuinely no connectivity, Supervisor sees an
"Emergency Start — No Connection" option, requiring one explicit tap to acknowledge. This
creates the heat locally with a temporary placeholder code (clearly marked, e.g.
`PENDING-SYNC-<device-local-id>`), fully usable offline from that point on exactly like a
normal heat. The moment the device reconnects, the server assigns the real `AH26-10`-style
code automatically and every screen referencing that heat updates — no re-entry required.

### Heat-number correction

If a generated code is wrong or confusing (e.g., wrong furnace was selected before any
material was charged), Plant Head can request a manual correction via
`furnace.heat_no_corrections` — maker/checker, Owner approves, `original_heat_no` preserved
permanently for audit. The displayed code only changes on approval.

## 2. The one true [GATE] — one active heat per furnace

**[GATE]** At most one heat with status not in (`Closed`, `Cancelled`) may exist per
`furnace_code` at any time. Enforced by a partial unique index (see `03a`), not just a UI
check — attempting to start a second heat on an already-active furnace must fail at the
database layer.

This is the only hard block in the entire app. Everything else described below is either a
[FLAG] or a maker-checker approval — neither of which prevents the floor from working.

## 3. Heat lifecycle & cancellation

`Planned -> Charging -> Melting -> Casting -> Output Entered -> Closed`, or `Cancelled` at any
point before Closed.

**Status must advance from either trigger that proves progress, not just one.** A charge line
being saved advances status (`Planned` → `Charging`), but so does starting a cycle stage — a
Supervisor can legitimately start Preheating/Charging before the first charge line is saved, or
vice versa. Status is derived from whichever signal is furthest along (charge lines *or*
cycle_log stage taps), never left stuck on `Planned` while either shows real activity. On every
fetch of the heats list, reconcile status against actual cycle_log/charge_lines state for any
active heat and backfill if it's behind — this must be self-healing, not something that requires
a manual fix each time it drifts.

There is no "abandoned heat" state by policy — cancellation is the only exit path for a heat
that can't reach a normal close. Cancellation is a **fixed maker-checker flow**, never
configurable to auto-approve:

- Plant Head submits a cancel request (`furnace.heat_cancel_requests`) with a reason. Heat
  status is untouched while pending.
- Only Owner can approve or reject. Approval flips `heats.status` to `Cancelled`.
- Rejected requests leave the heat exactly as it was — the floor keeps working on it.
- The "Request Heat Cancellation" and "Request Heat Number Correction" forms are **hidden by
  default** on the Charging screen — a small button/link opens each one on demand. These are
  rare actions; the screen a Supervisor sees dozens of times a shift should not carry two
  permanently-expanded forms for things that happen once in a while.

### Heats list — active by default, history separate

The main Heats list on this screen shows **active heats only** (anything not `Closed` or
`Cancelled`). Closed and cancelled heats move to a separate "View history" toggle/link, not the
default view — a Supervisor scanning this list mid-shift needs to see what's running, not scroll
past weeks of finished heats to find it.

## 4. Charging

`furnace.charge_lines` — Supervisor enters material and a single net weight (kg) per pickup,
including mid-heat additions (`is_mid_heat_addition = true`) on the same table, timestamped
via `added_at`. Numeric-only entry, see `03k_Furnace_UX_Guidelines.md`.

- **Simplified from the original gross/tare/bin design** (floor feedback): bin/bay and
  gross/tare are optional detail, never required to save a line. The one mandatory number is
  `net_kg` — whatever the scale shows for that material. `bin_bay`/`gross_kg`/`tare_kg` stay in
  the schema for anyone who wants to log the full breakdown later, but the UI must never block
  a save on them being empty.
- Plan-vs-actual variance (against `batch_plans.planned_lines`, if a plan is linked) is shown
  live as a [FLAG], never blocking a save. **Tolerance band: ±5% of planned quantity is green
  (in spec), not a strict exact-match.** Only a material genuinely outside ±5% flags red — and
  a genuine out-of-tolerance variance also surfaces as an active flag on the Plant Head/Owner
  dashboard (see `03j`, Plan vs Actual Exceptions), not just as passive color on this screen.
  A material charged with no corresponding planned line at all is always out-of-spec/flagged,
  regardless of quantity.
- QA has view-only access to this screen (they don't enter charges, but can see what was
  charged).
- No RM stock-availability check in v1 — this app doesn't read the `material` schema (see
  master PRD, standalone-scope note).

## 5. Cycle log — fully immutable

`furnace.cycle_log` — Supervisor taps start/finish per stage (preheating, charging, melting,
drossing, iron_removal, alloying, degassing, casting, cleaning). `start_ts`/`finish_ts` are
captured **automatically from the device clock at the instant of the tap** — never a manual
time-entry field.

**There is no correction mechanism for this table. None. Not for Supervisor, not for Plant
Head, not for Owner.** Once written, a row is permanent. If a stage was tapped at the wrong
moment, that is the recorded history — there is no edit, no soft-delete, no amendment row.
This is a deliberate, explicit product decision, not an oversight: flag it back to the product
owner if a future request asks for any kind of cycle-log editing, since it directly
contradicts this rule.

QA can view the cycle log and temperature readings read-only (owner decision, Dec 2026 —
migration 33). Only Supervisor taps Start/Finish or records temperatures.

Cursor implementation note: do not build an edit button, an "amend" flow, or an
`edited_by`/`edited_at` field for this table under any circumstance without an explicit,
separate sign-off.

### Designated stage time — a nudge, not a gate

`furnace.cycle_stage_time_standards(stage, target_minutes)` — one row per cycle stage,
maintained in Master Admin (`03i`), Plant-Head-maker/Owner-checker like every other Master Admin
entry. While a stage is running, its card shows the designated target duration alongside the
live elapsed time (e.g. "Target: 45 min" next to "Running: 52:14") — purely a visual reminder
for the Supervisor to keep pace, never a block on tapping Finish whenever the stage actually
finishes.

**Deviation flag:** when a stage is finished, if its actual duration exceeded
`target_minutes` for that stage, write a row to `furnace.cycle_stage_time_flags` (heat_id,
stage, actual_minutes, target_minutes, flagged at finish time). Finishing at or under target
raises no flag — this is about catching stages that ran long, not penalizing efficiency.

- **[FLAG] only — never blocks the Finish tap or anything downstream.**
- Visible exclusively on the Plant Head/Owner dashboard, in a **Cycle Time Exceptions** panel
  (`03j`) alongside Yield Exceptions and Plan vs Actual Exceptions — never on Supervisor/QA
  screens, enforced via RLS.
- Stays open until Plant Head or Owner acknowledges it (optional note), same pattern as Yield
  Exceptions — review expected, not a hard approval gate on the heat itself.

## Acceptance criteria

- [ ] Heat numbers are system-generated in the `AH26-10` format, never manually typed.
  - **Changed Dec 2026 (owner decision, migration 51):** the app suggests the next number in this
    format and the Supervisor confirms or changes it when starting the heat (to match the paper heat
    sheet). Supervisor (heat not closed), Plant Head and Owner can also change it later on the heat.
    Every change is logged and checked (acknowledged) by the Plant Head or Owner, never by the person
    who made it. Numbers must be unique; a change needs a connection so duplicates are caught.
  - **One style (owner decision, Dec 2026, migration 56):** every heat number is furnace letter + month
    letter + year, a dash, and a 2–3 digit number (AL26-07). Only the number part can be typed or changed;
    the database refuses any other style.
- [ ] Starting a heat requires connectivity except via the explicit Emergency Start path,
      which uses a placeholder code auto-upgraded on sync.
- [ ] Database-level constraint prevents a second active heat on the same furnace.
- [ ] Heat cancellation is Plant-Head-maker / Owner-checker, always, no exceptions.
- [ ] Heat-number correction is Plant-Head-maker / Owner-checker, original code preserved.
- [ ] Cycle log timestamps are auto-captured on tap and cannot be edited by any role, ever.
- [ ] Charge-line entry is Supervisor-only; QA has view access; no live RM stock check.
- [ ] Heat status reflects real progress from either charge lines or cycle_log activity —
      never stuck on `Planned` while either shows the heat is underway; self-heals on refresh.
- [ ] Heats list defaults to active heats only; Closed/Cancelled live behind a history toggle.
- [ ] Plan-vs-actual variance uses a ±5% tolerance band; genuine breaches also flag to the
      Plant Head/Owner dashboard, not just this screen.
- [ ] Cancellation and heat-number-correction forms are collapsed by default, opened on demand.
- [ ] Running stage cards show the designated target duration as a nudge, never blocking Finish.
- [ ] A stage finished over its target duration flags to Plant Head/Owner dashboard only,
      open until acknowledged, never blocking the heat.

## Furnace operators per heat (owner decision, Dec 2026)

The Supervisor records how many furnace operators / labour worked on the heat (usually 6-7) at the bottom of the heat screen. It prints on the heat sheet under Man Power / Crew. Whole number 1-50; a reminder shows once Cleaning is finished if it is still empty. Never blocks.

### One running entry per stage (owner request, Dec 2026, migration 57)

A stage can be running only once at a time on a heat: the database refuses a second unfinished entry
for the same heat and stage (starting it again after it was finished is allowed), and the app checks
both the screen and the phone's saved copy before starting. A refused duplicate is dropped by the app,
not retried. Applies to stages started from 1 Dec 2026 (older test records are never edited).
