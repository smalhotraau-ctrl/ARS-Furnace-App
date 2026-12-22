# Maintenance app prototype v1

Saved 22 Dec 2026 from the Claude design canvas "ARS Maintenance App — Prototype v1".
31 screens, one file each (12 gate pass and warranty screens added 22 Dec 2026); `canvas.json` holds their order and titles.

- Design reference only. Not part of the live app or its build (`src/mnt` is the real app).
- All names, dates and readings are sample data.
- The files open on the Claude canvas, not by double-clicking them here.

| Who | Screens |
|---|---|
| Maintenance (phone) | Main (today's work), MachineCheck, Repairs, RepairDetail, PlannedJob, ScaleCheck, GeneratorLog, GatePasses, GatePassNew, GatePassBack, Warranties, WarrantyAdd |
| Gate Entry (phone, Raw Material app) | GateList, GateOut, GateIn |
| Supervisor (phone) | SupBreakdowns, ReportBreakdown, SupTicket |
| Plant Head and Owner | PlantHead, VerifyRepair, Owner, GatePassApprove, GatePassPrint, GatePassRegister, WarrantyRegister |
| Lists and records | PmCalendar, MachineHistory, MachineList, NcTracker, Spares, Reports |

Round 1 (already built) covers daily checks and breakdowns. Planned maintenance, scale check and
generator are Round 2; NC tracker and spares are Round 3. See `05_APP_Maintenance_Round1_Plan.md`.

## Returnable gate pass and warranty: decided by the owner, 22 Dec 2026

- Returnable passes only. The non-returnable pass is on hold.
- Maintenance fills the pass. Plant Head **or** Owner approves it; one approval is enough.
- No signature needed. After approval, either print the pass or tell the gate to check it in the app.
- The gate uses the existing Gate Entry login. It lets an item out only when the app shows Approved.
- Maintenance enters each warranty, including its start date, and sees all live warranties in one list.

Not built in the real app yet. It needs a database change, so the owner's approval comes first.
