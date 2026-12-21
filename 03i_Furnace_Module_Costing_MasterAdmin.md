# Module — Costing & Master Admin
### Screens 10–11 · Tables: `furnace.rate_master`, `furnace.rate_consumption_log`,
### `furnace.heat_costing`, `furnace.approval_settings`, `furnace.master_admin_change_requests`,
### `furnace.grade_specs`, `furnace.material_yield_standards`, `furnace.furnaces`

> Build from this file + `03a_Furnace_DataModel.md` + `03b_Furnace_Roles_Permissions.md`.
> Build this module **last** — it's the most sensitive (financial data, system config) and
> the smallest audience (Plant Head + Owner only). See `03l` build guide.

## 1. Access — enforced at the database, not just the screen

**Supervisor and QA have zero access to this entire module.** Not "hidden tab" zero access —
RLS-enforced zero rows returned, even on a direct API call. Only Plant Head and Owner can see
or touch anything here.

## 2. Rate master — current rate per material (simplified from FIFO lots)

**Revised from the original FIFO-lot design** (floor feedback, confirmed impractical in real
use): true FIFO lot tracking only makes sense when a real procurement/inventory system feeds
purchase-lot data in automatically. This app was explicitly scoped without that dependency (see
master PRD, standalone-scope note), so requiring Plant Head to manually log every purchase as a
distinct lot before it can be charged doesn't reflect how the floor actually operates — weigh
it, melt it, move on.

`furnace.rate_master` is now **one row per material representing its current rate/kg**,
versioned by `effective_from` — same treatment for every material, lot or otherwise. Plant Head
updates the rate whenever it actually changes (maker), Owner approves (checker). A heat's
material cost uses whichever rate was in effect for each charged material — latest
`effective_from <= heat close date` — the same logic already used for flat-rate items, now
applied uniformly. No `quantity_kg`/`remaining_qty_kg` bookkeeping, no FIFO draw across lots, no
`rate_consumption_log` writes.

`rate_master.source_ref_id` stays reserved and empty in v1 — if the future Raw Material app is
ever built and starts feeding real purchase-lot data automatically, true FIFO costing can be
reintroduced then, driven by that system's own data rather than manual re-entry here.

## 3. Direct cost override — the everyday tool, not an edge case

- `heat_costing.material_cost_computed` — always the current-rate-derived figure, calculated
  fresh, never overwritten.
- `heat_costing.material_cost_final` — what the rest of the costing math actually uses.
  Defaults to `material_cost_computed`. **Plant Head can override it directly with a reason at
  any time** — this is the practical, everyday path when the actual cost for a specific heat is
  known precisely (e.g. a same-day purchase), not just a rare correction mechanism.
- Whether the override applies immediately or needs Owner sign-off depends on
  `approval_settings.requires_owner_approval` for `rate_override` — gated by default at
  launch, configurable by Owner later.

## 4. Full costing

`furnace.heat_costing` — material, fuel, manpower, consumables, electrical, transport →
cost/kg → selling price → savings. All computed fields except `material_cost_final`
(overridable per above) and the base cost inputs are read-only outputs, not hand-entered.

## 5. Master Admin

Covers: `rate_master` (base entries), `grade_specs`, `furnaces` (add/remove,
`heat_code_letter` assignment), `material_std_composition`, `material_yield_standards`.

- **Plant Head** proposes changes via `master_admin_change_requests` (maker).
- **Owner** approves/rejects (checker) — or, if Owner has set
  `approval_settings.requires_owner_approval = false` for `master_admin_change`, the change
  applies immediately and the request row is auto-marked approved for audit.
- Default at launch: gated (`true`) for this action type, same as rate override.

### Grade specs — immutability rule

`grade_specs` rows are **never edited in place.** A customer re-spec always creates a brand
new `grade_code` — old heats keep pointing at the original, untouched, so historical spec
flags never silently change meaning. Use `active`/`superseded_by` to show "replaced by X" in
the UI rather than mutating history.

### Process cost standards — new, feeds Batch Plan's estimate only

`furnace.process_cost_standards` — a single current set of standing per-kg assumptions for
`fuel_cost_per_kg`, `manpower_cost_per_kg`, `consumables_cost_per_kg`, and
`electrical_transport_cost_per_kg`, versioned by `effective_from` exactly like `rate_master`
(one active row, Plant-Head-maker/Owner-checker, same `master_admin_change` gate). These are
planning-time assumptions only — "roughly what it costs us to run a kg of metal through" — not
tied to any specific furnace or heat. They exist solely to power the estimated cost/kg shown on
Batch Plan (`03c`, section 5) before a heat runs. They have no effect on and no connection to
the real `heat_costing` figures computed after a heat actually closes — those stay fully
independent, driven by real inputs.

### Cycle stage time standards — new, feeds the cycle-log nudge and its dashboard flag

`furnace.cycle_stage_time_standards(stage, target_minutes)` — one row per cycle stage
(preheating through cleaning), Plant-Head-maker/Owner-checker via the same `master_admin_change`
flow as everything else here. Powers the designated-time nudge on the cycle log and the
over-time deviation flag on the Plant Head/Owner dashboard (`03d`, `03j`).

### Cycle stage time standards — new, feeds the cycle-log nudge and its dashboard flag

`furnace.cycle_stage_time_standards(stage, target_minutes)` — one row per cycle stage
(preheating through cleaning), Plant-Head-maker/Owner-checker via the same `master_admin_change`
flow as everything else here. Powers the designated-time nudge on the cycle log and the
over-time deviation flag on the Plant Head/Owner dashboard (`03d`, `03j`).

### Furnace master

Adding a furnace requires assigning its `heat_code_letter` at creation time (see `03d` for how
this feeds heat-number generation). Removing a furnace should always be a soft-deactivate
(`active = false`), never a hard delete — existing heats must never be orphaned.

## 6. Approval settings (Owner-only)

`furnace.approval_settings` — one row per configurable `action_type`
(`rate_override`, `master_admin_change`). Owner toggles `requires_owner_approval` per type.
**Does not cover** heat cancellation or heat-number correction — those stay permanently fixed
maker-checker regardless of this table (see `03d`).

## 7. User management (add / revoke logins)

Covers `common.users` and `common.user_change_requests`. This lives in the shared `common`
schema, but the Furnace app builds and owns this screen in v1, since it goes live first.

- **Plant Head** proposes adding a new user (username + role) or revoking an existing one —
  always a maker request, never immediate.
- **Owner** approves or rejects. This is a **fixed rule**, not covered by
  `approval_settings` — unlike rate override or other Master Admin changes, this can never be
  configured to auto-approve. Access to the system is the one thing that always gets a second
  set of eyes.
- **On approval of a create request:** the system generates a random 6-digit PIN, creates the
  Supabase Auth user and the matching `common.users` row (identical UUID) in one step, and
  shows the PIN once on Owner's screen to relay to the new employee. Nothing about the PIN is
  stored anywhere except as the Auth password itself — it isn't held in the request record.
- **On approval of a revoke request:** `common.users.active` is set to `false`. That alone
  fully blocks the person from using the app (the login flow already rejects any inactive
  profile) — no change to their underlying Supabase Auth account is needed.
- **Why this needs a small server-side piece:** creating a new login requires Supabase's
  admin-level Auth API, which cannot run from the browser (it would expose a master key to
  anyone using the app). This one action needs a Supabase **Edge Function** — code that lives
  and runs entirely in Supabase's cloud, built and deployed through Supabase's own website,
  no local install required. Revoking a user does not need this — it's a normal update any
  already-authenticated Owner session can make under RLS.

## 8. Future — Optimized blend suggestion (v2, deferred, not in this build)

Captured now so the idea isn't lost, but deliberately **out of scope** for the current build. Depends
on Master Admin's composition and cost data actually being populated from real use first — an optimizer
trained on seed/test data would suggest garbage and erode trust, the same lesson learned from cleaning
up test data earlier in this project.

**Concept:** every material already gets a standard composition
(`furnace.material_std_composition`, editable any time via Master Admin), and every grade already
defines an acceptable composition range (`grade_specs`). Given that, the system can compute the
lowest-cost mix of currently-available materials (from `rate_master` lot quantities and costs) that
blends to a composition inside the target grade's range for every element — the same kg-weighted blend
math already used for yield-standard expected bands (see `03f`, section 4), extended from yield
percentages to element-by-element composition, then optimized for minimum total cost (a linear
programming problem, not just an averaged flag).

- If no combination of on-hand materials can hit the range, or the cheapest on-hand mix isn't good
  enough, suggest what to purchase — using historical `charge_lines` data (what's been used for this
  grade before, in what ratios) as a starting point, refined as more heats get logged.
- Surfaces as a suggested charge mix on Batch Plan, before Plant Head finalizes a plan — a
  recommendation Plant Head can always override, never a constraint that blocks planning.
- Build only after Master Admin and Costing are live and `material_std_composition`/`rate_master` hold
  real data from actual operation, not seed data.

## Acceptance criteria

- [ ] Supervisor and QA have zero access to costing or Master Admin, enforced via RLS.
- [ ] Lot materials costed FIFO; flat-rate items use latest effective rate.
- [ ] Rate override is Plant-Head-maker, gated by `approval_settings` (default: gated).
- [ ] Master Admin edits are Plant-Head-maker/Owner-checker, gated by `approval_settings`
      (default: gated).
- [ ] Grade re-specs always create a new grade_code; existing specs are immutable.
- [ ] Furnace removal is always a soft-deactivate, never a hard delete.
- [ ] Approval settings screen is Owner-only and does not expose heat-cancel,
      heat-number-correction, or user-management toggles, since those are permanently fixed.
- [ ] Adding a user is Plant-Head-maker / Owner-checker, always gated, never auto-approved.
- [ ] Approving a create request generates a random 6-digit PIN, creates matching Supabase
      Auth + common.users records, and shows the PIN once to Owner.
- [ ] Revoking a user sets `active = false`; login already rejects inactive profiles.
- [ ] Process cost standards are Plant-Head-maker/Owner-checker, versioned by `effective_from`
      like rate master, and feed Batch Plan's estimate only — no effect on real heat_costing.
- [ ] Cycle stage time standards are Plant-Head-maker/Owner-checker, one row per stage, feeding
      the cycle-log nudge and the over-time flag only — never blocks anything on the floor.

### Action Taken Report rules (owner decision, Dec 2026)

After reviewing the first 10 reports: manpower and transport are flagged only when a heat's figure is
above the plant standard (not against target); composition is not part of the report (Spectro is the
composition check); output says "loss % missing for …, fill Material Standards" when any charged
material has no loss %, otherwise it is flagged beyond the ± limit; fuel (above target), consumables and
electrical (above target) and loss (cost above selling price) are unchanged. Past reports stay as written.
Loss % is compulsory (owner decision, Dec 2026): on the costing sheet, every charged material without a
saved loss standard must have dross %, iron % and melt loss % each above 0 before the sheet can be
completed (empty boxes show red). The values typed are saved as that material's standard for next time.
