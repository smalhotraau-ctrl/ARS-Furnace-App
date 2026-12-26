# PRD — APP: Raw Material (v1) · DRAFT FOR DISCUSSION
### Standalone app · Auto Recycling Systems Pvt Ltd · App 2 of 3

> **Status: draft.** Nothing here is built. This file exists to agree the design with the
> owner before any code, database or deployment work. Open questions are in section 10 —
> anything marked **[ASSUMED]** is a guess that needs a yes/no from the owner.
>
> Visual prototype: "ARS Raw Material App — Prototype v1" (claude.ai design canvas, 11 screens).
> **Rounds 1–3 (09 Dec 2026):** owner answered 15 questions — see section 11. Design is
> ready for a development plan.
> All numbers in the prototype are sample figures that add up correctly.

---

## 1. Purpose

Know, at any moment, how many kilograms of each material type are in the factory — and
know, for every truck that came in, what the supplier billed versus what was actually
received after sorting, and what each usable kilogram really cost.

Long term, this app holds the **full material stock of the factory**: purchased scrap and
ingots now; ingots made in the furnaces and returns (runners, rejects) in Stage 2.

Stock is **never typed in**. It is always calculated:

```
Current stock (per material type) =
    Opening stock
  + QC-accepted receipts
  − Issued to furnace (with heat number)
  − Sold / disposed (iron, plastic, dust)
  ± Owner-approved stock-count adjustments
```

## 2. Scope

**In v1**
1. One-time opening stock count (per material type), Owner-approved, then locked.
2. Inward invoice at the gate (RM Supervisor): material from (party), invoice no./date,
   vehicle, billing type line(s) — Aluminium Scrap or Aluminium Ingot — with kg and
   **rate per kg** (value auto-calculated), weighbridge gross/tare/net, photos of bill and
   kanta slip. Weighbridge can be **our own kanta or an outside kanta** (slip no. recorded) —
   both happen.
3. IQC lot: **exactly one IQC per invoice** (confirmed). IQC segregates, weighs each pile,
   records the material type of each pile (including iron, plastic/rubber, dust/dirt).
   Submitting the lot adds the usable piles to stock.
4. IQC report: billed vs weighbridge vs sorted, usable %, shareable PDF.
   **Real cost per usable kg** = invoice value ÷ usable kg (Plant Head/Owner only).
5. Stock dashboard: per material type — opening, received, used, current, days of cover.
   "Awaiting QC" list (invoices not yet sorted).
6. Material ledger: every kg in and out per material type, in time order, with running balance.
6a. **Consumables** (third billing type): silicon, copper, magnesium, flux, degasser.
   Managed by a **separate Store person**: inward with party, invoice, items, kg, rate.
   No IQC sorting (confirmed) — counted/weighed by the store and straight into stock.
   Store person also issues consumables to a heat number.
6b. **By-products** (iron, plastic & rubber, dust & dirt) found by IQC are all kept in stock
   and leave only through a **sale** (buyer, kg, rate, value) or **disposal** entry.
7. Issue to furnace (RM Supervisor): furnace + **heat number** + material type lines with kg
   (confirmed). Time taken from the phone automatically.
8. Monthly physical stock count → adjustment lines (Plant Head proposes, Owner approves).
9. **Flag limits tab** (Owner sets, Plant Head views). Limits per party (with party-specific
   overrides) and per material type:
   - non-aluminium % of billed kg; weighbridge net vs billed kg; IQC sorted vs weighbridge;
     real cost per usable kg above bill rate;
   - minimum days of cover per material type (or per billing type as a default);
   - stock below zero (always).
   Crossed limits are **highlighted on the material row** in the stock dashboard and listed
   under Flags (Plant Head/Owner only). Every limit change is logged with who and when.

**Not in v1 (Stage 2)**
- Automatic deduction from Furnace app charge lines (replaces the issue slip).
- Ingots produced by the furnaces and returns (runners, rejected ingots) come back into this
  app's stock (confirmed direction — full material stock lives here).
- Lot rate feeding Furnace costing (`furnace.rate_master.source_ref_id` is already reserved).
- Purchase orders, supplier payments, GST/accounts. Rates are captured for cost analysis
  only, not for accounting **[ASSUMED]**.

## 3. Roles

| Role | Device | Does |
|---|---|---|
| RM Supervisor | Phone | Inward invoices (incl. rate), photos, issue-to-furnace slips |
| Store person | Phone | Consumables inward and issue to heat |
| IQC (Inward QC) | Phone | Weighs and sorts lots, submits IQC report |
| Plant Head | Desktop | Opening stock (maker), stock counts (maker), new material types (maker), sees flags and cost |
| Owner | Desktop | Approves opening stock and adjustments (checker), sets flag limits, sees everything |

Existing staff (confirmed). RM Supervisor, Store person and IQC are **different people
from the Furnace Supervisor and Furnace QA**, so the RM app needs its own roles; a login can
hold roles in both apps (`common.users`).

**RM Supervisor and Store person can make each other's entries** (leave cover, confirmed):
both roles get the same entry screens — inward invoice, consumables inward, issue to
furnace, by-product out. Every record stores *who* entered it, so the ledger still shows
the actual person.

## 4. Screens

| # | Screen | Who | Prototype board |
|---|---|---|---|
| 1 | Overview / how it runs | — | 1 |
| 2 | Inward invoice entry | RM Supervisor | 2 |
| 3 | IQC lot — weigh & sort | IQC | 3 |
| 4 | IQC report (billed vs received) | IQC, Plant Head, Owner | 4 |
| 5 | Stock dashboard (+ cost per usable kg) | Plant Head, Owner | 6 |
| 6 | Material ledger | Plant Head, Owner | 7 |
| 7 | Opening stock (one-time) | Plant Head → Owner | 8 |
| 8 | Issue to furnace (with heat no.) | RM Supervisor | 5 |
| 8b | Consumables inward | Store person | 5b |
| 8c | By-product sale / disposal | RM Supervisor | 5c |
| 9 | Physical stock count | Plant Head → Owner | not drawn yet |
| 10 | Masters: parties, material types | Plant Head → Owner | not drawn yet |
| 11 | Flag limits | Owner (Plant Head views) | 9 |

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

## 6. Three names on every kilogram (confirmed by owner)

1. **Material from** — the party / supplier on the invoice, entered at stock inward.
2. **Billing type** — what the bill says. Fixed list of three: **Aluminium Scrap**,
   **Aluminium Ingot**, **Consumables**.
3. **Material received (IQC)** — what IQC actually finds. Starting list:
   Aluminium Tense, Compressor Scrap, Bike Wheel Scrap, Car Wheel Scrap, Correction Ingots,
   Mix Metal, High Zinc Material, Choora Material. **New types can be added later**
   (Plant Head proposes, Owner approves — no code change).

Stock is held and shown by #3, grouped under #2. Each material type is also tagged:
*goes to furnace* / *by-product* (iron, plastic & rubber, dust & dirt — all kept in stock
until sold or disposed), and has a **"counts as usable" switch**. For now **every aluminium
type counts as usable** (owner decision); Owner can switch a type off later, which changes
usable % and cost per usable kg from then on.

**This must be the same list the Furnace app charges with** (`furnace.materials` today has
only 3 test rows: ALIN, SCRAP, SI). Before Stage 2 the two lists are merged into one shared
master.

## 7. Data model (sketch — schema `material`)

```
material.suppliers(id, name, active, ...)
material.billing_types(code, name)          -- AL_SCRAP | AL_INGOT | CONSUMABLES
material.material_types(code, name, billing_type, category: furnace|by_product,
   counts_as_usable boolean default true, active)
   -- shares codes with furnace.materials (see Q2)

material.opening_stock(id, material_code, kg, how_counted, location, status, maker, checker)
material.inward_invoices(id, supplier_id, invoice_no, invoice_date, vehicle_no,
   gross_kg, tare_kg, net_kg, photos, created_by, created_at, idempotency_key)
material.invoice_billed_lines(id, invoice_id, billing_type, kg, rate_per_kg, value)
material.qc_lots(id, invoice_id UNIQUE, lot_no,   -- one IQC per invoice
   submitted_by, submitted_at, idempotency_key)
material.qc_lot_piles(id, lot_id, material_code, kg)
material.stock_movements(id, material_code, kg_signed, source_type, source_id,
   recorded_by, recorded_at)
   -- source_type: opening | qc_lot | furnace_issue (heat_no) | furnace_charge (Stage 2) |
   --    byproduct_sale | byproduct_disposal | consumable_inward |
   --    furnace_output / return (Stage 2) | count_adjustment | correction
   -- the ledger IS this table; current stock = SUM(kg_signed) per material.
   -- insert-only. No update, no delete.
material.flag_limits(id, check_type, scope: all|party|material|billing_type, scope_id NULL,
   limit_value, set_by, set_at)   -- insert-only; latest row per check+scope is live
material.furnace_issue_slips(...), material.byproduct_out(id, material_code, kind: sale|disposal,
   buyer NULL, kg, rate NULL, value NULL, ...), material.stock_counts(...)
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

## 10. Open questions

None blocking. Still to collect before go-live (data, not design):
- Real party (supplier) list, and the real starting flag limits.
- Names of the people for RM Supervisor, Store person and IQC logins.
- Opening stock count on go-live day.

## 11. Decisions log

| # | Question | Owner's answer (09 Dec 2026) |
|---|---|---|
| 1 | Furnace usage in v1 | Issue slip in this app, **with heat number** |
| 2 | Material types | Material from → Billing type (Al Scrap / Al Ingot) → IQC material type; list above, more added later |
| 3 | People | Existing staff; RM Supervisor separate from Furnace Supervisor |
| 4 | Lots | One invoice = one IQC |
| 5 | Rates | Yes, capture rate per kg |
| 6 | Returns & furnace ingots | Come into this app in future — full material stock managed here |
| 7 | Rates on the phone | Fine; cost-per-usable-kg analysis Plant Head/Owner only |
| 8 | Mix Metal, High Zinc | All aluminium types count as usable for now; option to change later |
| 9 | Alloying materials | Yes — third billing type "Consumables", separate Store person |
| 10 | Iron, plastic, dust | Record all; iron (and others) sold/disposed through this app |
| 11 | Weighbridge | Both own kanta and outside kanta slip |
| 12 | Consumables and IQC | Correct — no IQC; store counts and stocks directly |
| 13 | Who does IQC | Different staff (not Furnace QA) |
| 14 | Flag limits | A tab to set limits; flags highlighted on the material |
| 15 | Leave cover | RM Supervisor and Store person can make each other's entries |
| 16 | Where to build | Inside the existing Furnace setup (same code, website, database project, login) — but **no data connection** between the two apps at this stage. See `04a_RawMaterial_DevPlan.md`. |

## Simplification — 11 Dec 2026 (supersedes the earlier role and screen plan where they differ)

The owner found the first build confusing and asked for a much simpler app. Clickable mock-up:
"ARS Raw Material, simple flow" artifact.

| # | Topic | Owner decision |
|---|---|---|
| 17 | Floor roles | Two only: **Gate Entry** (bill details only, never the IQC material types) and **IQC Supervisor** (2–3 people may each have a login). RM Supervisor and Store Person are dropped. |
| 18 | Process line | Gate Entry → IQC → Stock is the front screen. Lists and logins move to the back. |
| 19 | Weighbridge | Not recorded at the gate. Difference shown is IQC sorted kg vs kg on bill. |
| 20 | Consumables | Entered by Gate Entry, straight into stock, no IQC. |
| 21 | Issue to furnace, iron sale | IQC Supervisor for now (who does furnace issue can change later). Round 2. |
| 22 | New material type at IQC | IQC can add one while sorting and use it at once; Plant Head approves. Plant Head can club two similar types; clubbing goes to Owner. |
| 23 | IQC report | Plant Head checks each IQC; a printable, proud one-page report is attached to the bill. Stock is added when IQC saves, not held for the check. |
| 24 | Opening stock | One figure per material from purchase records, entered once by Plant Head. Trial start day = day one. |
| 25 | Stock screen | Opening, received, issued to furnace, sold/disposed, in stock (last two from Round 2). |
| 26 | Cut from version 1 | Store person, photos, flag-limit settings, cost per usable kg, monthly count. |
| 27 | Several billed items per bill | One truck entry = one bill with one line per billed item (kg, rate). Consumable lines straight to stock. |
| 28 | New billed item | Gate can add one while entering a bill ("needs sorting" or "consumable, straight to stock"); usable at once, Plant Head approves; duplicates clubbed via Owner. |
| 29 | Sorting and weighing | IQC chooses per bill: sort all together (one lot) or line by line (one lot per line). Each lot has one or more weighments, saved one by one, can be continued later; "Finish IQC" closes it. A wrong weighment can be cancelled while the lot is open. Each weighment counts in stock when saved. |
| 30 | Parties | Gate Entry adds a party directly (name + GST number), no approval. The GST number is unique, so a party is never entered twice; names may repeat (same firm, different states). The gate picks from a searchable list of existing parties. |
| 31 | Unregistered suppliers | None: every supplier has a GST number, so the GST number stays required. |
| 32 | Real cost per kg of aluminium | Bill value ÷ aluminium recovered at IQC, per lot and per supplier (last 30 days), cheapest first. Owner only (changed 12 Dec 2026); never on the printed IQC report. Lots with a billed line without a rate are left out and counted. |
| 33 | Office check of gate entries | One way only: the gate cannot edit a saved bill; a new Office login checks each bill against the paper bill and its photo, and either Verifies it or corrects it on the spot with a reason (old → new, who, when, logged), then Verifies. Verified = locked; only the Owner can still correct. Never holds up IQC or stock. Real cost per kg counts only verified bills. |
| 34 | Bill photo | One photo of the paper bill is compulsory with every gate entry; shrunk on the phone, uploads when there is signal. |
| 35 | Documents received | Gate ticks which of 10 documents came with the bill (Tax invoice, E-way bill, E-invoice, Bill-T, Supplier weight slip, Supplier photo (GPS), Plant weight slip, Plant photo (GPS), Toll slip, IQC). Shown on the printed IQC report. Photos of these documents come later with OCR. |
| 36 | Bills entered before photos | The 40 trial bills entered before 19 Dec 2026 10:14 UTC were marked as checked without an office check (Owner decision); each carries a note saying so, and screens show 'Before photos: not office-checked'. |
| 37 | Removing wrong entries (testing stage) | Owner only can remove a whole bill (with its IQC lots) or one IQC lot (its bill lines go back to Waiting for IQC), with a reason. Removed items leave every list and stock but are kept on record (who, when, why) and listed on Today under 'Removed by Owner'. |
| 38 | Gate corrects his own bill | Changed Dec 2026 (owner decision, migration 55): the Gate login that entered a bill may correct it (party, bill no., vehicle, line kg and rate) with a reason until the Office verifies it. Each change is logged old → new like an office correction and shown to the Office as 'corrected by Gate'. Verified bills stay locked (only the Owner can still correct). |
| 39 | Engine blocks and bike kits (iron sleeves) | New aluminium material 'Aluminium Tense (Engine blocks)'. IQC weighs the blocks (one weighment or several, e.g. per block type) and counts them by 2/3/4/6/8-cylinder and bike kits (1 sleeve each). Sleeves = blocks × cylinders. The Owner enters the kg of one sleeve (one figure for all types, or per type) before the lot can be checked and printed. Stock is NOT split: blocks go into the furnace whole and the iron comes out there as burnt iron. Sleeve iron is subtracted only from the aluminium recovered % and the real cost per kg (migration 56). |
| 40 | Changing a verified bill | Owner decision 26 Dec 2026 (migration 69): verified bills stay locked. Commercial or the Plant Manager can ask for a change (new values + reason); the Admin approves (applied and logged old → new, noting who asked) or rejects (nothing changes). One open request per bill. The Admin can still correct directly. |
| 41 | Commercial sees bill value | The Commercial check screen shows each line's value (kg × rate), the bill total, the average ₹/kg, and the party's usual rate for that item (kg-weighted, verified bills of the last 60 days); a rate more than 10% away from usual is marked "check this rate". Never blocks. |
| 42 | Dates on the Inward QC list | Bills waiting for Inward QC are listed oldest first under a heading per day (Today / Yesterday / date), and each bill shows its date and time. |
