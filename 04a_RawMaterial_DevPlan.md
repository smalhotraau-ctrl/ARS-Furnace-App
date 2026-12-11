# Raw Material App — Development Plan (v1)
### Built inside the existing Furnace app setup · kept fully separate from Furnace data

> Companion to `04_APP_RawMaterial_PRD_v1.md`. Status: **plan, not started.** No code,
> database change or deployment happens until the owner approves this plan, and every
> database change is still explained and approved one by one (CLAUDE.md rule 5).

---

## 1. The decision

The Raw Material (RM) app is built **inside the existing setup**: same code, same website on
Render, same Supabase project, same login screen. This is the cheapest option and makes the
Stage 2 connection easy later.

**But at this stage the two apps share no data and have no connection in use.** (Owner
decision, 09 Dec 2026.) Nobody should be able to confuse a Furnace number with an RM
number.

## 2. How the two apps are kept apart

| Area | Furnace app | Raw Material app | Connection now |
|---|---|---|---|
| Database | `furnace` schema | new, separate `material` schema | **None.** RM never reads or writes Furnace tables, and Furnace never reads RM tables. No triggers or links between them. |
| Material list | `furnace.materials` | its own list (`material.material_types`) | **None.** Same names are allowed, but they are not linked. |
| Heat number on an issue slip | — | typed as plain text | **Not checked** against Furnace heats. It is a reference note only. |
| Floor users | Supervisor, QA | new roles: RM Supervisor, Store person, IQC | Each floor user sees **only their own app**. |
| Plant Head / Owner | sees Furnace | sees RM | One login, with a clear **Furnace / Raw Material switch** at the top. Each app has its own dashboard, reports and exports. |
| Costing | Furnace costing (rate master) | RM cost per usable kg | **None.** RM rates do not feed Furnace costing yet. |
| Offline uploads | Furnace queues | RM queues | Only shared "plumbing": Sign out uploads both apps' pending entries first (required, because queues are per device). |

To make it visually obvious which app you are in, the RM app gets its own header label
"Raw Material / कच्चा माल" and a different accent colour on the header strip.

**Stage 2** (later, separate approval) is the only place a connection is ever made.

## 3. What has to be added to the shared setup

These are the only changes touching shared parts. All are small and leave the Furnace
screens unchanged:

1. **Three new roles** on the login list: `rm_supervisor`, `rm_store`, `rm_iqc`. Plant Head
   and Owner keep their existing roles and simply get the RM switch. The Owner's
   role-switch-for-testing (migration 36) is extended to the new roles.
2. **User management** (Owner) can create RM logins with the new roles.
3. **App switch** in the top bar for Plant Head and Owner. Furnace Supervisor/QA never see it.
4. **Sign out** checks the RM offline queues too (`src/lib/pendingUploads.ts`).
5. **Photo storage**: a new Supabase Storage bucket for bill, weighbridge-slip and IQC photos.
   This is new to the setup; the Furnace app has no photos today.

## 4a. Simplified build (owner decision, 11 Dec 2026) — replaces the phases below

- **Round 1** (migration 44): roles Gate Entry + IQC Supervisor; Gate screen; IQC screen with new
  material types (Plant Head approves, clubbing via Owner); Plant Head "Today" with Check and print;
  printable IQC report; opening stock; stock table.
- **Round 2**: issue to furnace (heat number typed, not linked to the Furnace app) and iron sale /
  waste disposal, both subtracted on the stock table.
- Later, only if wanted: photos, flag limits, cost per usable kg, monthly physical count.

## 4. Build phases

Each phase is a small, separate change: built, checked in light and dark mode,
`npm run build` passing, then shown to the owner before going live. Each database change is
a new numbered migration (`database/40_…` onward), run only after the owner says yes.

| Phase | What gets built | Who can use it after this phase | Database change |
|---|---|---|---|
| **0 · Foundation** | New roles; `material` schema; masters for parties, billing types (Aluminium Scrap / Aluminium Ingot / Consumables) and material types with the "counts as usable" switch; RM header; app switch (Owner only to begin with) | Owner (testing only) | Yes: roles, schema, masters |
| **1 · Masters & users** | Masters screen (Plant Head proposes, Owner approves); Owner creates RM logins | Owner, Plant Head | Small (approval flow) |
| **2 · Opening stock & ledger** | One-time opening stock (Plant Head enters, Owner approves, then locked); stock movement ledger (insert-only); stock dashboard and material ledger screens | Plant Head, Owner | Yes: opening stock, stock movements |
| **3 · Gate inward** | Inward invoice on the phone: party, invoice no., vehicle, billing type lines with kg and rate, own or outside weighbridge; works offline; "Awaiting IQC" list | RM Supervisor, Store person | Yes: invoices, invoice lines |
| **4 · IQC** | IQC lot: weigh and sort piles, one IQC per invoice; IQC report with PDF; usable aluminium added to stock on submit; by-products recorded | IQC | Yes: IQC lots, piles |
| **5 · Store, issue, by-products** | Consumables inward (no IQC); issue to furnace with typed heat number (Aluminium and Consumables); by-product sale/disposal | RM Supervisor, Store person | Yes: issue slips, consumables, by-product out |
| **6 · Photos** | Photos of bill, weighbridge slip and IQC piles. Offline photos are kept on the phone and uploaded when back online. | RM Supervisor, Store person, IQC | Yes: storage bucket and rules |
| **7 · Flags, cost & counts** | Flag limits tab (Owner); flags highlighted on the dashboard; real cost per usable kg; monthly physical stock count with corrections (Plant Head proposes, Owner approves); PDF/Excel exports | Plant Head, Owner | Yes: flag limits, stock counts |
| **8 · Go-live** | Real party list and starting flag limits entered; RM logins created; opening stock counted on go-live day; staff trained; RM switch turned on for Plant Head | Everyone in RM | Data only |

**Suggested pilot:** run the app alongside the current paper/register for **2 weeks**. Compare
the app's stock with a physical count at the end, then drop the paper.

## 5. Rules carried over from the Furnace app (CLAUDE.md)

- Saved records are never edited or deleted. Corrections are new entries with Owner approval.
- Offline-first through the shared idempotent helpers in `src/lib/offlineQueueSync.ts`.
- Phone layout for RM Supervisor, Store person and IQC; desktop layout for Plant Head and Owner.
- English + हिन्दी everywhere; readable in light and dark mode; readable error messages.
- Flags only for Plant Head and Owner; nothing ever blocks the floor.
- Every count badge opens to exactly those items.
- No raw data or ids on screen.

## 6. Risks and how they are handled

| Risk | Handling |
|---|---|
| RM code goes live on the same website while it is still being built | RM screens are invisible to Furnace users: they need an RM role or the switch. The switch stays Owner-only until go-live. |
| A Furnace user is confused by RM screens | Separate roles; Furnace Supervisor/QA never see RM; different header label and colour. |
| Typed heat numbers have mistakes | Accepted for now (no connection by design). Stage 2 replaces typing with automatic links. |
| Photos are the heaviest part on weak network | Built as its own phase (6) so the core entry screens are not held up by it. |
| Opening stock is partly estimated | Marked "Estimated" and corrected at the first monthly physical count. |
