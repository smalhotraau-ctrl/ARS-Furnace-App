# Maintenance App: Round 1 Build Plan
### Daily checks + breakdown tickets · third tab beside Furnace and Raw Material

> **Status: Round 1 built 22 Dec 2026** (code in `src/mnt/`, migration 60).
> Each later database change is still explained and approved separately (CLAUDE.md rule 5).
> `01_APP_Maintenance_PRD.md` is the older June version. Where the two differ, follow this file.

## 1. Decisions

**Decided by the owner, 22 Dec 2026**

| Topic | Decision |
|---|---|
| Daily machine checks | Filled by **Maintenance** (replaces July's "supervisor-filled") |
| Breakdown tickets | **Supervisor reports, Maintenance fixes** |
| Machines per supervisor | Everyone covers all machines, so no machine-to-person assignment |
| Round 1 | Daily checks + breakdowns only |

**Built this way unless the owner says otherwise**

| Topic | Proposal |
|---|---|
| Where it lives | Same website, logins and Supabase project as Furnace and Raw Material, in its own separate `maintenance` data area |
| Who closes a ticket | Plant Head verifies (the July decision) |
| Safety checks marked ⚠ | A Problem shows a red "Do not use" warning to every supervisor. The app warns; it does not lock anything |
| Check deadline | 9 PM, same day |
| Plant closed day | Plant Head marks it with one tap, so holidays do not count as missed |

## 2. Who sees what

| Login | Sees | Does |
|---|---|---|
| **Maintenance** (new role, phone) | Today's checks, open tickets | Fills checks, starts and finishes repairs |
| **Supervisor** (existing, phone) | New **Breakdown** tab in the present menu | Reports a breakdown, follows its status |
| **Plant Head** (existing) | Maintenance tab: missed checks, open tickets, tickets to verify | Verifies repairs, proposes machine and check changes |
| **Owner** (existing) | Same, plus tickets open over 24 hours | Approves machine and check changes |

## 3. How it works

### Daily check
1. Maintenance opens a machine and taps each point: **OK / Problem / Not running**.
2. Machine idle all day: one tap marks the whole machine Not running.
3. **Problem** needs a one-line note and opens a breakdown ticket by itself.
4. One check per machine per day. Every point must be answered before saving.
5. Not done by 9 PM: shows to Plant Head as missed. It can be filled the next day only, marked late, with a reason. Still missing after that day: shows to Owner.

### Breakdown ticket
**Reported → Repair started → Fixed → Verified**

1. Supervisor picks the machine, writes one line, and chooses *stopped* or *running with a problem*.
2. Maintenance taps **Start repair**, then **Fixed**, with what was done and any parts used (text only).
3. Plant Head taps **Verified**, or sends it back with a reason.
4. Open more than 24 hours: flagged to Owner automatically. The supervisor can also mark it as big when reporting.
5. Opened by mistake: Plant Head cancels it with a reason. It stays on record, and the check it came from is marked as corrected.
6. If the machine already has an open ticket, the app shows it first, to avoid duplicates.

Each machine keeps a simple list of its past tickets. That replaces the breakdown slip, breakdown record and machine history card.

## 4. Draft daily checks: please correct

**15 machines, 63 different checks, 102 taps on a day when everything runs.**
The machine types come from your July paper sheets. The check points are standard ones I drafted, **not copied from your sheets**. Your maintenance person must confirm them before go-live, especially the 24 safety points marked ⚠.

### 4.1 Melting furnace (SF-01, SF-02, SF-03; paper sheet had about 8)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Burner flame steady, no smoke or smell of fuel | बर्नर की लौ स्थिर, धुआँ या ईंधन की गंध नहीं | ⚠ |
| 2 | No fuel leak at pipes, valves, joints | पाइप, वाल्व, जोड़ से ईंधन लीक नहीं | ⚠ |
| 3 | Blower running, no unusual noise | ब्लोअर चालू, असामान्य आवाज़ नहीं |  |
| 4 | Drive motor and gearbox: no noise or overheating | ड्राइव मोटर व गियरबॉक्स: आवाज़ या ज़्यादा गर्मी नहीं |  |
| 5 | Chain, rollers and bearings greased | चेन, रोलर, बेयरिंग में ग्रीस है |  |
| 6 | Lining: no crack or red-hot spot on the shell | लाइनिंग: दरार या बॉडी पर लाल गर्म जगह नहीं | ⚠ |
| 7 | Temperature display working | तापमान डिस्प्ले चालू |  |
| 8 | Emergency stop working | इमरजेंसी स्टॉप चालू | ⚠ |

### 4.2 Casting conveyor (1 machine; paper sheet had about 8)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Chain tight and not jumping | चेन टाइट, उछल नहीं रही |  |
| 2 | Moulds: no crack, no loose bolts | मोल्ड: दरार नहीं, बोल्ट ढीले नहीं |  |
| 3 | Motor and gearbox: no noise or overheating | मोटर व गियरबॉक्स: आवाज़ या ज़्यादा गर्मी नहीं |  |
| 4 | Bearings and rollers greased | बेयरिंग व रोलर में ग्रीस है |  |
| 5 | Cooling water flowing, no water near molten metal | कूलिंग पानी चालू, पिघली धातु के पास पानी नहीं | ⚠ |
| 6 | Speed control working | स्पीड कंट्रोल चालू |  |
| 7 | Chain and motor guards in place | चेन व मोटर के गार्ड लगे हैं | ⚠ |
| 8 | Emergency stop working | इमरजेंसी स्टॉप चालू | ⚠ |

### 4.3 Forklift (3 machines; paper sheet had about 11)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Brakes and hand brake hold | ब्रेक व हैंड ब्रेक सही पकड़ते हैं | ⚠ |
| 2 | Steering smooth | स्टीयरिंग ठीक | ⚠ |
| 3 | Forks and mast: no crack or bend | फोर्क व मास्ट: दरार या मुड़ाव नहीं | ⚠ |
| 4 | Lift chains equal and greased | लिफ्ट चेन बराबर व ग्रीस लगी | ⚠ |
| 5 | No hydraulic oil leak | हाइड्रोलिक तेल लीक नहीं |  |
| 6 | Tyres and wheel nuts fine | टायर व व्हील नट ठीक |  |
| 7 | Horn, lights and reverse alarm working | हॉर्न, लाइट, रिवर्स अलार्म चालू | ⚠ |
| 8 | Battery charge or fuel, and water/oil level fine | बैटरी/ईंधन व पानी/तेल का स्तर ठीक |  |
| 9 | Seat belt working | सीट बेल्ट ठीक | ⚠ |

### 4.4 EOT crane (2 machines; paper sheet had about 5)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Wire rope: no broken strands or kinks | वायर रोप: टूटे तार या मोड़ नहीं | ⚠ |
| 2 | Hook latch closes, hook not bent or cracked | हुक लैच बंद होती है, हुक मुड़ा या टूटा नहीं | ⚠ |
| 3 | Brake holds the load, no slipping | ब्रेक लोड रोकता है, फिसलन नहीं | ⚠ |
| 4 | Upper limit switch stops the hoist | ऊपरी लिमिट स्विच होइस्ट रोकता है | ⚠ |
| 5 | All pendant buttons and emergency stop working | पेंडेंट के सभी बटन व इमरजेंसी स्टॉप चालू | ⚠ |

### 4.5 Air compressor (1 machine; paper sheet had about 10)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Oil level between marks | तेल का स्तर निशान के बीच |  |
| 2 | Pressure normal on gauge | गेज पर प्रेशर सामान्य |  |
| 3 | Tank water drained | टैंक का पानी निकाला |  |
| 4 | Belt tight, no cuts | बेल्ट टाइट, कटी नहीं |  |
| 5 | No air or oil leak | हवा या तेल लीक नहीं |  |
| 6 | Air filter clean | एयर फिल्टर साफ |  |
| 7 | No unusual noise, vibration or heat | असामान्य आवाज़, कंपन या गर्मी नहीं |  |
| 8 | Safety valve present, not blocked or tied | सेफ्टी वाल्व लगा है, बंद या बँधा नहीं | ⚠ |

### 4.6 Pollution control unit (APCM) (1 machine; paper sheet had about 6)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Suction fan running, no vibration | सक्शन फैन चालू, कंपन नहीं |  |
| 2 | Suction good at the hood, no smoke in the shed | हुड पर खिंचाव ठीक, शेड में धुआँ नहीं |  |
| 3 | Filter bags: no dust from the chimney | फिल्टर बैग: चिमनी से धूल नहीं |  |
| 4 | Bag cleaning (pulse jet) working | बैग सफाई (पल्स जेट) चालू |  |
| 5 | Dust hopper emptied | डस्ट हॉपर खाली किया |  |
| 6 | Duct: no leak or hole | डक्ट: लीक या छेद नहीं |  |

### 4.7 Ball mill (1 machine; paper sheet had about 5)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | No unusual noise or vibration | असामान्य आवाज़ या कंपन नहीं |  |
| 2 | Motor and gearbox: no overheating or oil leak | मोटर व गियरबॉक्स: ज़्यादा गर्मी या तेल लीक नहीं |  |
| 3 | Bearings greased | बेयरिंग में ग्रीस है |  |
| 4 | Shell bolts tight, no dust leak | बॉडी के बोल्ट टाइट, धूल लीक नहीं |  |
| 5 | Guards in place, emergency stop working | गार्ड लगे हैं, इमरजेंसी स्टॉप चालू | ⚠ |

### 4.8 Polishing machine (1 machine; paper sheet had about 5)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Belt or wheel: no cuts or wear | बेल्ट/व्हील: कटा या घिसा नहीं |  |
| 2 | Motor: no noise or overheating | मोटर: आवाज़ या ज़्यादा गर्मी नहीं |  |
| 3 | Dust suction working | धूल का सक्शन चालू | ⚠ |
| 4 | Cable and earthing fine | केबल व अर्थिंग ठीक | ⚠ |
| 5 | Guard in place, stop switch working | गार्ड लगा है, स्टॉप स्विच चालू | ⚠ |

### 4.9 Piston machine (1 machine; paper sheet had about 5)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | No hydraulic oil leak | हाइड्रोलिक तेल लीक नहीं |  |
| 2 | Oil level fine | तेल का स्तर ठीक |  |
| 3 | Pressure normal on gauge | गेज पर प्रेशर सामान्य |  |
| 4 | Motor: no noise or overheating | मोटर: आवाज़ या ज़्यादा गर्मी नहीं |  |
| 5 | Guard in place, emergency stop working | गार्ड लगा है, इमरजेंसी स्टॉप चालू | ⚠ |

### 4.10 RO water plant (1 machine; paper sheet count not known)

| # | Check | जाँच | Safety |
|---|---|---|---|
| 1 | Pump running, no leak | पंप चालू, लीक नहीं |  |
| 2 | Pressure normal on gauge | गेज पर प्रेशर सामान्य |  |
| 3 | Filter clean | फिल्टर साफ |  |
| 4 | Water output normal | पानी की मात्रा सामान्य |  |

### On the machine list, but no daily check in Round 1
DG-01 and weighing scales WS-01, WS-02, WS-03. Supervisors can still report breakdowns on them. Their checks come in Round 2, so **keep the paper scale calibration and DG logbook going until then**.

## 5. To confirm on the machine list

| Point | Why |
|---|---|
| Is SF-03 running? | July sheets showed 2 furnaces; the Furnace app has 3 |
| What is the "Piston" machine? | The old notes give only the name. I assumed it is hydraulic |
| Forklifts: battery or diesel? | Changes the battery/fuel check |
| Anything bought, sold or scrapped since July? | The list must match the floor |
| Codes painted on forklifts, cranes and other machines | The app should use the same codes |

## 6. Build steps

| Step | What gets built | Database change |
|---|---|---|
| 1 | Maintenance role, separate `maintenance` data area, machine list, check list | Yes: next free migration number (60 today) |
| 2 | Daily check screen, offline, English + Hindi | No |
| 3 | Breakdown tickets: Supervisor tab, Maintenance screen, Plant Head verify | No |
| 4 | Plant Head and Owner view, missed and 24-hour flags, PDF/Excel export | No |
| 5 | Two-week trial beside the paper, then stop the paper for these forms | Data only |

### As built
- The `maintenance` tables are closed to every login. The app uses only the functions `common.maintenance_*` (migration 60), which check the role and save all or nothing. No Furnace or Raw Material rule was changed.
- Ticket steps are only ever added to `ticket_events`; a ticket's status is its latest step.
- The same fault found again on the same check point joins its open ticket instead of opening another.
- Missed checks are counted only from the first check ever saved.
- "Do not use" shows while a stopped or safety ticket is open, and clears when Maintenance marks it fixed.
- Offline queue: `mnt:queue`, listed in `src/lib/pendingUploads.ts`.

## 6a. Returnable gate pass and warranty (owner decisions, 22 Dec 2026)

Returnable passes only. Non-returnable passes are on hold.

| Step | Who | Rule |
|---|---|---|
| Fill | Maintenance | Item(s), fault, vendor, return date, photo. Can start from a breakdown ticket |
| Approve or reject | Plant Head **or** Owner | One approval is enough. No ink signature needed |
| Go out | Gate Entry (Raw Material app, "Gate pass" tab) | Only an approved pass. Item matched, vehicle number or person, photo. One trip per pass |
| Stop | Gate Entry | Item does not match. Needs approval again |
| Come back | Gate Entry | Full or part. Photo of the item, and the vendor bill or "no bill" |
| Check | Maintenance | Repaired: cost, and warranty if given. Not repaired: pass closes, a new one needs new approval |

- **Second hard stop in the app** (after one heat per furnace): no approval, no gate out.
- **Print:** Plant Head, Owner, Maintenance and Gate, once approved. Signature lines are optional. The code on the page opens the live pass.
- **Warranties:** Maintenance enters start date and months; the end date is worked out. Ending within 30 days on top. A machine with a live warranty shows the vendor to call on its open ticket and new gate pass.
- **Late** = still outside after the return date. Shown in red, and on Today for Plant Head and Owner.

### As built
- Migration 61. Tables closed to every login; the app uses only `common.maintenance_pass_*`, `maintenance_warranty_*` and `maintenance_set_company`. Pass steps are only ever added.
- Approve, reject, cancel and "go out" need the internet, so the gate never uses an old approval stored on the phone. Everything else is kept on the phone first (`mnt:queue`).
- The gate login gets no repair cost and no warranties.
- Photos: private store `maintenance-photos`, uploaded by the shared photo queue in `src/rm/lib/rmPhotoStore.ts`.
- The factory address and GST number live only in the database (Owner: Gate pass, "Company details on the pass"). Never write them in this repository, it is public.

## 6b. Maintenance for the whole company (owner request, 22 Dec 2026)

- **Every login can report a breakdown** and follow it: a "Breakdown" tab for Supervisor, QA, Dispatch, Gate Entry, IQC and Office; a button on Repairs for Maintenance, Plant Head and Owner.
- **Office and building** is a group of its own (air conditioner, EPABX, computers, internet, CCTV, lights, water, building, something else). No daily check. The ticket must say where the item is. It never shows "Do not use".
- Each ticket keeps the reporter's department. Repair and cancel stay as they were.
- **Maintenance can add a machine at once.** Plant Head and Owner see what was added for 14 days on Today. Taking a machine off the list and changing daily checks stay with them. No painted code: the app gives the next free one.
- **Who confirms a repair:** plant machine, Plant Head or Owner. Office item, the person who reported it (number on their Breakdown tab), or the Owner if they are away.
- Migrations 62 and 63.

## 7. Later rounds (July decisions still stand)

**Round 2**
- **PM calendar:** plan date set by hand; app asks for the next date on completion; overdue after 2 days.
- **Scale calibration:** 50 kg standard weight; result is OK, adjusted, or could not fix. Three "could not fix" days in a row alerts whoever calls the engineer. The scale stays in use.
- **DG:** daily look, readiness PM, and hours + diesel log.
- **Poka-yoke:** working / not working / not running. Not working opens a ticket.

**Round 3**
- **NC tracker:** open / in progress / closed, with owner and due date.
- **Critical spares:** reference list only, no live stock count.

**Not planned:** MTTR/MTBF, trend charts, full audit module, WhatsApp/SMS alerts.

## Stock (migration 67, owner decision 24 Dec 2026)

- **Stock = last count + received at the gate + brought back − given out.** Nobody types a stock figure
  except as a count. No line is ever changed or deleted; a mistake is corrected with a new line.
- **One item list.** Maintenance can add items; the minimum, rate, buying unit and later changes are for
  Plant Manager and Admin. "CoverFlux" and "Cover flux" cannot both exist.
- **Indent link (the only link).** An indent item picked from the list adds to stock when the gate receives
  it. An item typed by hand is shown to Plant Manager and Admin after receipt: match it, or "not a stock item".
- **Issue register.** What, how much, for which machine or repair ticket (a label only), who took it. Giving
  out more than the book shows is allowed, with a caution: it never blocks the floor.
- **Night.** Security holds the key and gives out material on a paper slip. Maintenance enters the slip next
  morning as "At night, by Security"; it counts as that night, so a morning count compares correctly.
- **Weekly count.** 5 items, longest-uncounted first. Maintenance does not see the book figure of an item
  that is due, nor the difference afterwards. Shortages show only to Plant Manager and Admin, who answer:
  used but not written / spilled or damaged / count again / record as loss.
- **LSHS.** One tank reading a day with photo. Used = last reading + received − reading today. Kept in kg,
  with 1 litre taken as 1 kg for now, also when heats are linked later (owner decision). Not linked to heats.
- **Later, only when the owner asks:** consumption patterns, and linking to heats and Raw Material after a full
  inventory check. Suggested test: daily LSHS readings, weekly counts done and most matching, 4 weeks in a row.
