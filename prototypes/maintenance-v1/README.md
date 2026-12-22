# Maintenance app prototype v1

Saved 22 Dec 2026 from the Claude design canvas "ARS Maintenance App — Prototype v1".
19 screens, one file each; `canvas.json` holds their order and titles.

- Design reference only. Not part of the live app or its build (`src/mnt` is the real app).
- All names, dates and readings are sample data.
- The files open on the Claude canvas, not by double-clicking them here.

| Who | Screens |
|---|---|
| Maintenance (phone) | Main (today's work), MachineCheck, Repairs, RepairDetail, PlannedJob, ScaleCheck, GeneratorLog |
| Supervisor (phone) | SupBreakdowns, ReportBreakdown, SupTicket |
| Plant Head and Owner | PlantHead, VerifyRepair, Owner |
| Lists and records | PmCalendar, MachineHistory, MachineList, NcTracker, Spares, Reports |

Round 1 (already built) covers daily checks and breakdowns. Planned maintenance, scale check and
generator are Round 2; NC tracker and spares are Round 3. See `05_APP_Maintenance_Round1_Plan.md`.
