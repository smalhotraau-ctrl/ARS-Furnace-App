-- Migration: Plant Head can correct output figures at verification; the Owner acknowledges
-- the correction (owner decision, Dec 2026).
--
-- In plain words:
--   * Each heat output gets a few new boxes: who corrected it, when, why, the Supervisor's
--     original figures, and the Owner's acknowledgement.
--   * Only the Plant Head (or the Owner) can change ingot / dross / rejection / iron figures,
--     and only before the heat is verified and closed. The first correction keeps the
--     Supervisor's original figures, so the Owner always sees "before → after".
--   * A correction by the Plant Head waits for the Owner's acknowledgement. Only the Owner can
--     acknowledge. A correction made by the Owner counts as acknowledged.
--   * The Owner gets permission to update an output row (needed to acknowledge).
-- Nothing is deleted. Existing outputs are untouched. Nothing on the floor is blocked.

ALTER TABLE furnace.heat_output
  ADD COLUMN IF NOT EXISTS edited_by             uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS edited_at             timestamptz,
  ADD COLUMN IF NOT EXISTS edit_note             text,
  ADD COLUMN IF NOT EXISTS original_values       jsonb,
  ADD COLUMN IF NOT EXISTS edit_acknowledged_by  uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS edit_acknowledged_at  timestamptz;

DROP POLICY IF EXISTS heat_output_update_owner ON furnace.heat_output;
CREATE POLICY heat_output_update_owner ON furnace.heat_output FOR UPDATE TO authenticated
  USING (furnace.has_role(ARRAY['admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['admin_owner']));

CREATE OR REPLACE FUNCTION furnace.heat_output_edit_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  is_owner boolean := furnace.has_role(ARRAY['admin_owner']);
BEGIN
  IF (NEW.ingot_kg, NEW.dross_kg, NEW.rejection_kg, NEW.iron_kg, NEW.exceptional_kg, NEW.exceptional_label)
     IS DISTINCT FROM
     (OLD.ingot_kg, OLD.dross_kg, OLD.rejection_kg, OLD.iron_kg, OLD.exceptional_kg, OLD.exceptional_label) THEN
    IF NOT furnace.has_role(ARRAY['plant_head', 'admin_owner']) THEN
      RAISE EXCEPTION 'Only the Plant Head can correct output figures.' USING ERRCODE = '42501';
    END IF;
    IF OLD.verified_at IS NOT NULL AND NOT is_owner THEN
      RAISE EXCEPTION 'This heat is already verified and closed, so its output can no longer be corrected.'
        USING ERRCODE = '42501';
    END IF;
    NEW.original_values := COALESCE(OLD.original_values, jsonb_build_object(
      'ingot_kg', OLD.ingot_kg, 'dross_kg', OLD.dross_kg, 'rejection_kg', OLD.rejection_kg,
      'iron_kg', OLD.iron_kg, 'exceptional_kg', OLD.exceptional_kg, 'exceptional_label', OLD.exceptional_label));
    NEW.edited_by := auth.uid();
    NEW.edited_at := now();
    IF is_owner THEN
      NEW.edit_acknowledged_by := auth.uid();
      NEW.edit_acknowledged_at := now();
    ELSE
      NEW.edit_acknowledged_by := NULL;
      NEW.edit_acknowledged_at := NULL;
    END IF;
  ELSIF NOT is_owner THEN
    -- Anyone but the Owner leaves the correction record and its acknowledgement as they were.
    NEW.edited_by := OLD.edited_by;
    NEW.edited_at := OLD.edited_at;
    NEW.edit_note := OLD.edit_note;
    NEW.original_values := OLD.original_values;
    NEW.edit_acknowledged_by := OLD.edit_acknowledged_by;
    NEW.edit_acknowledged_at := OLD.edit_acknowledged_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS heat_output_edit_guard ON furnace.heat_output;
CREATE TRIGGER heat_output_edit_guard
  BEFORE UPDATE ON furnace.heat_output
  FOR EACH ROW EXECUTE FUNCTION furnace.heat_output_edit_guard();
