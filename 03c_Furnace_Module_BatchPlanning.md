# Module — Batch Planning
### Screen 2 · Table: `furnace.batch_plans`

> Build from this file + `03a_Furnace_DataModel.md` (batch_plans table) +
> `03b_Furnace_Roles_Permissions.md`. Do not reference other module files.

## Purpose

Plant Head plans a heat before it runs: which grade, what materials at what planned
quantities. **A plan is not tied to a specific furnace** — Plant Head often can't know in
advance which furnace will actually be free when the plan gets run, so furnace choice happens
later, at heat-start, by whichever Supervisor picks it up (see `03d`). The plant then charges
against this plan on the shop floor, on whatever furnace was actually free at the time.

## Who does what

- **Plant Head** — sole author. Creates and edits batch plans. This is not a maker-checker
  flow — a saved plan is immediately live and usable by the floor.
- **Supervisor / QA** — read-only. They see the plan to know what material to prepare, per
  Plant Head's instruction. No edit capability.
- **Owner** — read-only, plus one extra action: mark the plan reviewed (`owner_reviewed`),
  optionally with a note. This is purely for Owner's own costing assessment. **It does not
  gate anything** — Supervisor can start charging against an unreviewed plan exactly as
  freely as a reviewed one.

## Screen behavior

1. Plant Head selects grade, adds planned material lines (`material_code`, `planned_kg`) one
   at a time. No furnace field on this screen.
2. As lines are added, the screen live-computes `expected_composition` from
   `material_std_composition` and flags any element outside the grade's `grade_specs` band —
   advisory only, color-coded (green/red per `03k_Furnace_UX_Guidelines.md`), never blocks
   saving.
3. Save writes `batch_plans` with `created_by = plant_head`, `status` set to whatever the
   initial workflow state is (define as a single default state in v1 — this app has no
   multi-stage plan approval, just "planned" and implicitly "in use" once a heat references
   it).
4. Owner sees a list of plans with an "Acknowledge for costing" action → sets
   `owner_reviewed = true`, `owner_reviewed_by`, `owner_reviewed_at`, optional
   `owner_review_note`. No effect on plan usability.

## 5. Estimated costing & recovery — the point of planning ahead

The reason to plan a batch before running it is to know, roughly, whether it's worth running —
not just what materials to prepare. As planned lines are added, the screen also live-computes,
advisory only, never blocking:

- **Estimated material cost** — `Σ(planned_kg × current rate_master rate)` per material, same
  "latest `effective_from` ≤ today" rate lookup already used for actual heat costing (`03i`),
  with a subtotal.
- **Estimated recovery** — the same kg-weighted blend of `material_yield_standards.ingot_pct`
  (min/max) across the planned materials used for the actual Yield Exceptions calc (`03f`,
  section 4), applied here predictively instead of against actuals. Shown as a range (e.g.
  "91–94%"), plus a single estimated ingot kg using the midpoint of that range against total
  planned kg.
- **Estimated process cost** — total planned kg × the current Process Cost Standards rates
  (see `03i`, new Master Admin entry) for fuel, manpower, consumables, and electrical/transport
  combined — a standing planning assumption, not this specific heat's real cost.
- **Estimated cost/kg** — `(estimated material cost + estimated process cost) / estimated ingot
  kg` — the single number that answers "is this batch worth running," before a single kg has
  been charged.

This entire panel is a planning estimate, clearly labeled as such, and has no bearing on the
real `heat_costing` figures computed after the heat actually runs and closes (`03i`) — those
stay based on real charge lines, real output, and real (possibly overridden) costs.

## Business rules (advisory, non-blocking, unchanged from v1 intent)

- **Batch plan is soft-required for a heat, not hard-required.** A heat can reference
  `batch_plan_id` or leave it NULL (unplanned heat) — either is allowed. If a heat charges
  without a plan, that's a [FLAG] on the dashboard, not a block.
- **Furnace is chosen at heat-start, not at planning time.** On the "Start New Heat" screen
  (`03d`), Supervisor picks whichever furnace is actually free (respecting the one-active-heat
  [GATE]), then optionally links an open batch plan — the plan list offered there is filtered
  by grade only, not furnace, since the plan was never tied to one.
- **A batch plan is reusable, not single-use.** Linking a plan to a heat does not remove it from
  future selection — the same plan (e.g. a standard recipe for a grade) can be linked to as many
  heats, across as many days, as Plant Head wants to keep running it. The plan picker at
  heat-start always shows every plan matching the selected grade, whether or not it's already
  been used by earlier heats. There is no v1 concept of archiving/retiring an old plan — if the
  list gets cluttered with plans no longer in use, that's a future refinement, not a v1 concern.
- **Plan-vs-actual variance** (planned_kg vs. sum of `charge_lines.net_kg` per material) is
  shown on the Charging screen (see `03d`), computed live, never blocking.
- Composition math here is pure arithmetic against `grade_specs` — no AI, no external calls.

## Acceptance criteria

- [ ] Only Plant Head can create/edit a batch plan.
- [ ] Supervisor and QA can view but not edit.
- [ ] Owner's review flag is visible but never blocks charging against the plan.
- [ ] Live expected-composition calc with spec flags, advisory only.
- [ ] A heat can start with or without a linked batch plan.
- [ ] Estimated material cost, estimated recovery/ingot kg, estimated process cost, and
      estimated cost/kg all live-compute as planned lines are added, clearly labeled as
      estimates, never blocking save.
