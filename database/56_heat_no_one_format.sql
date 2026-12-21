-- Migration: one heat number style for every heat (owner decision, Dec 2026).
--
-- Style: furnace letter + month letter + year, a dash, then the heat's number in 2-3 digits,
-- e.g. AL26-07. The app suggests it; the Supervisor may change only the number part.
--
-- 1. The 5 heats typed in other styles keep the Supervisor's own number, written in this style:
--      "CL-28 " -> CL26-28, AL-07 -> AL26-07, CL37 -> CL26-37, CL-38 -> CL26-38, AL-08 -> AL26-08
--    Each rename is logged in heat_no_corrections (checked by the Owner).
-- 2. The database refuses any new heat number in another style (offline "PENDING-SYNC-…"
--    placeholders are still allowed until the phone uploads).
-- Nothing is deleted.

WITH renames(old_no, new_no) AS (
  VALUES ('CL-28 ', 'CL26-28'), ('AL-07', 'AL26-07'), ('CL37', 'CL26-37'), ('CL-38', 'CL26-38'), ('AL-08', 'AL26-08')
), changed AS (
  UPDATE furnace.heats h
     SET heat_no = r.new_no, updated_at = now()
    FROM renames r
   WHERE h.heat_no = r.old_no
  RETURNING h.id, r.old_no, r.new_no
)
INSERT INTO furnace.heat_no_corrections
  (heat_id, original_heat_no, requested_heat_no, requested_by, reason, status, decided_by, decided_at, idempotency_key)
SELECT c.id, c.old_no, c.new_no, u.id, 'One heat number style (Owner decision)', 'acknowledged', u.id, now(), gen_random_uuid()
  FROM changed c
 CROSS JOIN (SELECT id FROM common.users WHERE username = 'sarthak') u;

ALTER TABLE furnace.heats DROP CONSTRAINT IF EXISTS heats_heat_no_format;
ALTER TABLE furnace.heats ADD CONSTRAINT heats_heat_no_format
  CHECK (heat_no ~ '^[A-Z]{2}[0-9]{2}-[0-9]{2,3}$' OR heat_no LIKE 'PENDING-SYNC-%');
