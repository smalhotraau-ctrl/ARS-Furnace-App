-- Migration: merge "Scrap Aluminium" (SCRAP) into "Aluminium Tense (Local)" (LOCAL TENSE).
-- Owner decision, 18 Dec 2026: they are the same material type.
--
-- 1. Charge lines on heats that are NOT closed or cancelled move from SCRAP to LOCAL TENSE.
--    These heats have no finished costing yet, so nothing already reported changes.
-- 2. Closed / cancelled heats, finished costing sheets and old batch plans keep SCRAP exactly as
--    recorded (the app still shows its name on those records).
-- 3. SCRAP is retired (active = false): no longer offered on the charge tiles or in new plans.
-- Nothing is deleted.

UPDATE furnace.charge_lines c
SET material_code = 'LOCAL TENSE'
FROM furnace.heats h
WHERE h.id = c.heat_id
  AND c.material_code = 'SCRAP'
  AND h.status NOT IN ('Closed', 'Cancelled');

UPDATE furnace.materials
SET active = false, updated_at = now()
WHERE code = 'SCRAP';
