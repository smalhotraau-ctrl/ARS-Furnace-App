-- Migration: Owner-set premium per grade, premium change requests, and Owner acknowledgement
-- of every batch costing sheet (owner decision, Dec 2026).
--
-- In plain words:
--   1. A new list "premium per grade" (₹/kg over today's scrap rate). Only the Owner can set it;
--      Plant Head and Owner can read it.
--   2. Each costing sheet gets its premium from that list. Selling price = current rate + premium,
--      worked out by the database. Plant Head cannot change the premium on a sheet; Plant Head can
--      only REQUEST a different premium (value + reason), which the Owner approves or rejects.
--   3. Each completed sheet can be acknowledged by the Owner. If the Plant Head changes a sheet
--      after it was acknowledged, the acknowledgement is cleared and it waits for the Owner again.
--   4. A switch in Approval Settings ("Costing acknowledgement"), on by default, so the Owner can
--      turn the acknowledgement step off later. Plant Head may read the switch (not change it).
-- Nothing is deleted. Existing sheets keep their selling price: their premium is back-filled as
-- selling price − current rate.

-- 1. Premium per grade ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.grade_premiums (
  grade_code      text PRIMARY KEY,
  premium_per_kg  numeric NOT NULL,
  updated_by      uuid REFERENCES common.users (id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE furnace.grade_premiums ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS grade_premiums_select ON furnace.grade_premiums;
CREATE POLICY grade_premiums_select ON furnace.grade_premiums FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']));
DROP POLICY IF EXISTS grade_premiums_write_owner ON furnace.grade_premiums;
CREATE POLICY grade_premiums_write_owner ON furnace.grade_premiums FOR ALL TO authenticated
  USING (furnace.has_role(ARRAY['admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['admin_owner']));
GRANT SELECT, INSERT, UPDATE, DELETE ON furnace.grade_premiums TO authenticated;

-- 2./3. Sheet columns -------------------------------------------------------------------------
ALTER TABLE furnace.batch_costing_sheets
  ADD COLUMN IF NOT EXISTS premium_per_kg        numeric,
  ADD COLUMN IF NOT EXISTS premium_requested     numeric,
  ADD COLUMN IF NOT EXISTS premium_request_note  text,
  ADD COLUMN IF NOT EXISTS premium_requested_by  uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS premium_requested_at  timestamptz,
  ADD COLUMN IF NOT EXISTS acknowledged_by       uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS acknowledged_at       timestamptz,
  ADD COLUMN IF NOT EXISTS ack_note              text;

UPDATE furnace.batch_costing_sheets
   SET premium_per_kg = selling_price - current_rate
 WHERE premium_per_kg IS NULL AND selling_price IS NOT NULL AND current_rate IS NOT NULL;

-- Enforced here, not only on screen:
--   * Plant Head cannot set the premium or the acknowledgement.
--   * Plant Head changing anything other than a premium request clears the acknowledgement.
--   * Selling price is always current rate + premium.
CREATE OR REPLACE FUNCTION furnace.batch_costing_sheet_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  is_owner boolean := furnace.has_role(ARRAY['admin_owner']);
  grade_premium numeric;
  ignore_keys text[] := ARRAY['premium_requested', 'premium_request_note', 'premium_requested_by',
    'premium_requested_at', 'acknowledged_by', 'acknowledged_at', 'ack_note', 'updated_at',
    'premium_per_kg', 'selling_price'];
BEGIN
  SELECT gp.premium_per_kg INTO grade_premium
    FROM furnace.grade_premiums gp
    JOIN furnace.heats h ON h.grade_code = gp.grade_code
   WHERE h.id = NEW.heat_id;

  IF NOT is_owner THEN
    IF TG_OP = 'INSERT' THEN
      NEW.premium_per_kg := grade_premium;
      NEW.acknowledged_by := NULL;
      NEW.acknowledged_at := NULL;
      NEW.ack_note := NULL;
    ELSE
      NEW.premium_per_kg := COALESCE(OLD.premium_per_kg, grade_premium);
      NEW.acknowledged_by := OLD.acknowledged_by;
      NEW.acknowledged_at := OLD.acknowledged_at;
      NEW.ack_note := OLD.ack_note;
      IF (to_jsonb(NEW) - ignore_keys) IS DISTINCT FROM (to_jsonb(OLD) - ignore_keys) THEN
        NEW.acknowledged_by := NULL;
        NEW.acknowledged_at := NULL;
        NEW.ack_note := NULL;
      END IF;
    END IF;
  ELSIF TG_OP = 'INSERT' AND NEW.premium_per_kg IS NULL THEN
    NEW.premium_per_kg := grade_premium;
  END IF;

  NEW.selling_price := CASE
    WHEN NEW.current_rate IS NOT NULL AND NEW.premium_per_kg IS NOT NULL
    THEN NEW.current_rate + NEW.premium_per_kg END;

  -- Only a completed sheet can stay acknowledged.
  IF NEW.status IS DISTINCT FROM 'complete' THEN
    NEW.acknowledged_by := NULL;
    NEW.acknowledged_at := NULL;
    NEW.ack_note := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS batch_costing_sheet_guard ON furnace.batch_costing_sheets;
CREATE TRIGGER batch_costing_sheet_guard
  BEFORE INSERT OR UPDATE ON furnace.batch_costing_sheets
  FOR EACH ROW EXECUTE FUNCTION furnace.batch_costing_sheet_guard();

-- 4. Approval setting -------------------------------------------------------------------------
ALTER TABLE furnace.approval_settings DROP CONSTRAINT IF EXISTS approval_settings_action_type_check;
ALTER TABLE furnace.approval_settings ADD CONSTRAINT approval_settings_action_type_check
  CHECK (action_type IN ('rate_override', 'master_admin_change', 'costing_ack'));

INSERT INTO furnace.approval_settings (action_type, requires_owner_approval, updated_by, updated_at)
SELECT 'costing_ack', true, u.id, now()
  FROM common.users u
 WHERE u.username = 'sarthak'
ON CONFLICT (action_type) DO NOTHING;

DROP POLICY IF EXISTS approval_settings_select_plant_head ON furnace.approval_settings;
CREATE POLICY approval_settings_select_plant_head ON furnace.approval_settings FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['plant_head']));
