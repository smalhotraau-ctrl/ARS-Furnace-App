# PRD — APP: Raw Material (v1) · DRAFT FOR DISCUSSION
### Standalone app · Auto Recycling Systems Pvt Ltd · App 2 of 3

> **Status: draft.** Nothing here is built. This file exists to agree the design with the
> owner before any code, database or deployment work. Open questions are in section 10 —
> anything marked **[ASSUMED]** is a guess that needs a yes/no from the owner.
>
> Visual prototype: "ARS Raw Material App — Prototype v1" (claude.ai design canvas, 7 screens).
> All numbers in the prototype are sample figures that add up correctly.

---

## 1. Purpose

Know, at any moment, how many kilograms of each material type are in the factory — and
know, for every truck that came in, what the supplier billed versus what was actually
received after sorting.

Stock is **never typed in**. It is always calculated:

```
Current stock (per material type) =
    Opening stock
  + QC-accepted receipts
  − Furnace consumption
  ± Owner-approved stock-count adjustments
```

## 2. Scope

**In v1**
1. One-time opening stock count (per material type), Owner-approved, then locked.
2. Inward invoice at the gate: supplier, invoice no./date, vehicle, "billed as" lines with kg
   (and rate), weighbridge gross/tare/net, photos of bill and kanta slip.
3. Inward QC lot: one lot per invoice **[ASSUMED]**. QC person segregates, weighs each pile,
   records the material type of each pile (including iron, plastic/rubber, dust/dirt).
   Submitting the lot adds the usable piles to stock.
4. Inward QC report: billed vs weighbridge vs sorted, usable %, shareable PDF.
5. Stock dashboard: per material type — opening, received, used, current, days of cover.
   "Awaiting QC" list (invoices not yet sorted).
6. Material ledger: every kg in and out per material type, in time order, with running balance.
7. Furnace consumption in v1: a daily "issued to furnace" slip in this app **[ASSUMED —
   see Q1]**.
8. Monthly physical stock count → adjustment lines (Plant Head proposes, Owner approves).
9. Supplier quality flags (Plant Head/Owner only).

**Not in v1 (Stage 2)**
- Automatic deduction from Furnace app charge lines.
- Lot rate feeding Furnace costing (`furnace.rate_master.source_ref_id` is already reserved).
- Purchase orders, supplier payments, GST/accounts. This app is about kilograms, not money
  **[ASSUMED]**.

## 3. Roles

| Role | Device | Does |
|---|---|---|
| Gate / Store person | Phone | Creates inward invoices, attaches photos |
| Inward QC | Phone | Weighs and sorts lots, submits QC report |
| Plant Head | Desktop | Opening stock (maker), issue-to-furnace slips, stock counts (maker), sees flags |
| Owner | Desktop | Approves opening stock and adjustments (checker), sets flag limits, sees everything |

Whether these are new people or the same Supervisor/QA logins from the Furnace app is
Q3. Logins are shared across apps either way (`common.users`).

## 4. Screens

| # | Screen | Who | Prototype board |
|---|---|---|---|
| 1 | Overview / how it runs | — | 1 |
| 2 | Inward invoice entry | Gate | 2 |
| 3 | QC lot — weigh & segregate | Inward QC | 3 |
| 4 | QC report (billed vs received) | Inward QC, Plant Head, Owner | 4 |
| 5 | Stock dashboard | Plant Head, Owner | 5 |
| 6 | Material ledger | Plant Head, Owner | 6 |
| 7 | Opening stock (one-time) | Plant Head → Owner | 7 |
| 8 | Issue to furnace (daily slip) | Plant Head / Supervisor | not drawn yet |
| 9 | Physical stock count | Plant Head → Owner | not drawn yet |
| 10 | Masters: suppliers, material types, "billed as" names | Plant Head → Owner | not drawn yet |

## 5. Key rules (same spirit as the Furnace app)

1. **Saved records are never edited or deleted** — invoices, QC lots, ledger lines. A mistake
   is fixed by a new correction entry, Plant Head proposes, Owner approves.
2. **Stock is calculated, never typed.** No screen lets anyone type a stock balance.
3. **Only QC-submitted material counts as stock.** Invoiced-but-unsorted material shows as
   "Awaiting QC" — it is in the yard but not yet any material type.
4. **Flags never block the floor.** Gate and QC are never stopped. Flags (high impurity, large
   kanta-vs-bill difference, large sorted-vs-kanta difference) show only to Plant Head/Owner.
5. **Stock can go negative** **[ASSUMED]** — the floor is never stopped because the app thinks
   there is no material. A negative balance is a flag for Plant Head/Owner.
6. **Offline-first** on phones, bilingual English + हिन्दी, readable in light and dark mode,
   PDF + Excel export on report screens. Same login and look as the Furnace app.

## 6. Two kinds of "material name"

- **Billed as** — what is written on the supplier's bill ("Aluminium scrap — mixed").
  Free-ish list, grows with suppliers.
- **Material type** — what QC actually finds and what the furnace uses ("Cast scrap",
  "Utensil scrap", "Sections", "Ingot", "Silicon", "Copper", "Flux", "Iron"). A short,
  controlled list. **This must be the same list the Furnace app charges with**
  (`furnace.materials`), otherwise Stage 2 cannot deduct automatically.

Each material type is also tagged: *goes to furnace* / *held for sale* (iron) /
*waste* (plastic, dust — recorded for the QC report but not kept in stock).

## 7. Data model (sketch — schema `material`)

```
material.suppliers(id, name, active, ...)
material.billed_as_names(id, name, active)
material.material_types(code, name, category: furnace|sale|waste, active)
   -- shares codes with furnace.materials (see Q2)

material.opening_stock(id, material_code, kg, how_counted, location, status, maker, checker)
material.inward_invoices(id, supplier_id, invoice_no, invoice_date, vehicle_no,
   gross_kg, tare_kg, net_kg, photos, created_by, created_at, idempotency_key)
material.invoice_billed_lines(id, invoice_id, billed_as_id, kg, rate_per_kg NULL)
material.qc_lots(id, invoice_id, lot_no, submitted_by, submitted_at, idempotency_key)
material.qc_lot_piles(id, lot_id, material_code, kg)
material.stock_movements(id, material_code, kg_signed, source_type, source_id,
   recorded_by, recorded_at)
   -- source_type: opening | qc_lot | furnace_issue | furnace_charge (Stage 2) |
   --    count_adjustment | correction
   -- the ledger IS this table; current stock = SUM(kg_signed) per material.
   -- insert-only. No update, no delete.
material.furnace_issue_slips(...), material.stock_counts(...)
```

## 8. Stage 2 integration (no work now)

- Each `furnace.charge_lines` insert writes a matching `furnace_charge` row into
  `material.stock_movements` (or the ledger reads charge lines directly).
- The v1 "issue to furnace" slip is switched off on the same day, so nothing is counted twice.
- QC lot → rate per usable kg → `furnace.rate_master` (`source_ref_id` = lot id).

## 9. Success measures

- Every truck that enters has an invoice and a QC report the same day.
- Monthly physical count differs from app stock by less than an agreed % (owner to set).
- Owner can answer "how much cast scrap do we have, and how many days will it last?" in
  one screen.

## 10. Open questions for the owner

1. **Furnace usage in v1:** a daily "issued to furnace" slip in this app (my recommendation),
   or connect to the Furnace app from day one?
2. **Material types:** is the list in section 6 right? Must it match the Furnace app's
   material list exactly?
3. **People:** who is the Gate person and who is Inward QC — new logins, or existing
   Supervisor/QA?
4. **Lots:** always one QC lot per invoice, or can one truck/invoice be split into several
   lots (or one lot cover two invoices)?
5. **Rates:** capture rate per kg on the invoice now (useful for real cost per usable kg), or
   kilograms only in v1?
6. **Weighbridge:** own kanta at the gate, or outside kanta slip?
7. **Iron and waste:** keep iron as stock "held for sale"? Track sale of iron/dross here or
   elsewhere?
8. **Other inward material:** do returns from your own process (runners, rejected ingots)
   come back into raw-material stock, or stay in the Furnace app?
9. **Flag limits:** what impurity % per supplier should raise a flag?
