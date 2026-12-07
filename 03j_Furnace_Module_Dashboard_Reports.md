# Module — Dashboard & Reports
### Screens 1, 12 · Reads across all `furnace` tables (no new tables of its own)

> Build from this file + `03a_Furnace_DataModel.md` + `03b_Furnace_Roles_Permissions.md`.
> Build this module after the core heat-flow modules exist, since it's a read-only view over
> their data.

## 1. Dashboard — role-scoped, not one screen for everyone

Each role gets a different view, not the same screen with things hidden:

- **Supervisor** — assigned furnace(s), heats in progress, today's charging/output status.
  No costing, no Yield Exceptions panel.
- **QA** — composition flags awaiting action, pit furnace quality status, spectro queue. No
  costing, no Yield Exceptions panel.
- **Plant Head / Owner** — full plant view across all furnaces: heats in progress, today's
  recovery breakdown, pending dispatch shortages, open batch-plan reviews (Owner only), open
  approval requests (cancellations, rate overrides, Master Admin changes), the **Yield
  Exceptions panel** (see `03f`) — the one thing that must never be missable on this screen —
  and a **Plan vs Actual Exceptions** panel (below Yield Exceptions), listing any active heat
  with a charge line genuinely outside the ±5% plan tolerance (see `03d`, section 4). This is
  how an out-of-tolerance charge, currently only visible on the Supervisor's own Charging
  screen, actually reaches Plant Head/Owner instead of staying buried on the floor. Alongside
  it, a **Cycle Time Exceptions** panel lists any finished cycle stage that ran over its
  designated target duration (see `03d`, cycle log section) — open until acknowledged, same as
  the other two exception panels, never blocking the heat itself.

  Alongside those two, a **Cycle Time Exceptions** panel lists any cycle stage finished over its
  designated target duration (see `03d`, cycle log section) — stage, heat, how far over target,
  open until acknowledged. Same non-blocking, Plant-Head/Owner-only visibility as the other two
  exception panels.

## 2. Reports

PDF + Excel export of any heat, batch plan, dispatch, or costing record, scoped to what that
role can see per `03b_Furnace_Roles_Permissions.md`:

- Supervisor — own/assigned entries.
- QA — spectro and pit-furnace-quality-related records.
- Plant Head / Owner — everything, including costing.

### Heat Sheet PDF — pulled forward ahead of the rest of Reports

One specific export was pulled forward, ahead of the general Reports build: a **single-heat
Heat Sheet PDF**, downloadable from the heat's own screen (`03d`) by any role that can view that
heat, meant to be forwarded to floor staff over WhatsApp — this app is digitizing the plant's
existing paper heat sheet, and staff still need something they can print or read on a phone
without opening the app. Auto-filled entirely from that heat's own data, no re-entry:

- Header — heat no., furnace, grade, date, current status.
- Charge lines — material, net kg, mid-heat-addition flag, timestamp.
- Cycle log — all 9 stages with start/finish times and duration, exactly as recorded (immutable
  data, so the PDF is always a faithful copy).
- Temperature readings, if any were logged.
- Spectro composition result, if a report exists for the heat.
- Output figures (ingot/dross/rejection/iron/burn loss), if output has been entered.
- A blank notes/signature area at the bottom, since a printed copy may still get handwritten
  annotations on the floor even though nothing written on paper feeds back into the app.

Generated client-side (no server round-trip needed), works from whatever data has already
synced to that device.

**Revised — must match the plant's real paper form**, Auto Recycling Systems Pvt Ltd's existing
"Daily Production Sheet" (Doc No. F/PRD/01), not a generic layout. Reproduce its structure:

- **Header** — company name, doc control box (Doc No., Issue Date, Rev No./Date), "Daily
  Production Sheet" title, furnace no. + date row.
- **Section 1** — heat no., customer name, alloy grade, shift, shift incharge, operator/helper
  names (blank/manual where the app has no such field, e.g. customer name/shift incharge).
- **Section 2** — chemical composition table (element × process/final report), auto-filled from
  the heat's spectro report if one exists, otherwise left blank; heat start/finish time, total
  time, specified-temperature block filled from recorded temperature readings where available.
- **Section 3** — material input table (material × planned/actual kg), auto-filled from charge
  lines; the paper's specific scrap-category row names won't match this plant's `material_code`
  list exactly — list whatever materials were actually charged, don't force-fit paper category
  names.
- **Section 4** — cycle time analysis table (process × start/finish/total time), auto-filled from
  `cycle_log`, one row per stage, each stage labeled with its designated time range from
  `cycle_stage_time_standards` exactly as printed on the paper form (e.g. "CHARGING (180 to 230
  Minutes)").
- **Section 5** — output analysis (finish ingots/iron/rejection/burning loss, kg and %),
  auto-filled from `heat_output` where entered; fields the app doesn't capture (cover flux kg,
  degasser count, die coat) stay blank for hand entry.
- **Section 6** — input vs output variation, man power, remarks, and a signature line —
  auto-filled where the app has the data, blank fillable lines elsewhere.

Anything the digital app doesn't capture stays as a blank line on the generated PDF, matching
the paper form's layout — never invented or guessed.

## 3. UI density

Given the tablet/phone personas (see `03k_Furnace_UX_Guidelines.md`), the dashboard must be
scannable at a glance — large numbers, color state (not dense tables) for anything Supervisor
or QA see. Plant Head/Owner's fuller view can carry more density since they're the
power-user layer, but the Yield Exceptions panel specifically should still be impossible to
miss even there — treat it as the top of the visual hierarchy on their dashboard, not a
buried tab.

## Acceptance criteria

- [ ] Dashboard is genuinely role-scoped — different content per role, not one screen with
      conditional visibility.
- [ ] Yield Exceptions panel appears only for Plant Head/Owner and is visually prominent.
- [ ] Reports export PDF + Excel, scoped to each role's visibility.
- [ ] Heat Sheet PDF is downloadable per-heat, auto-filled, generated client-side, and includes
      charge lines, cycle log, temps, spectro, and output — no manual re-entry of any field.
