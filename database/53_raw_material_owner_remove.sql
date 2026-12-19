-- Migration 53: Raw Material — Owner can remove a wrong bill or a wrong IQC lot
--
-- Plain-language summary (for the owner):
--   * Owner request, 19 Dec 2026, for the testing stage: the Owner (only) can remove
--       - a whole bill (vehicle entry): it disappears from every list and from stock, together
--         with its IQC lots and their weighments;
--       - one IQC lot: it disappears from lists and stock, and the bill lines it covered go back
--         to "Waiting for IQC", so they can be sorted again correctly.
--   * A short reason is required. Removed items are not wiped: they are kept on record with who
--     removed them, when and why (so a mistake in removing can be traced), but they never count
--     anywhere again.
--   * A phone that still has unsent weighments for a removed lot drops them with a message.
--
-- Separation: only material.* objects. Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 52_raw_material_mark_pre_photo_bills.sql

-- ---------------------------------------------------------------------------
-- 1. Marks
-- ---------------------------------------------------------------------------

ALTER TABLE material.inward_entries
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_by uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS removed_reason text;

ALTER TABLE material.iqc_lots
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_by uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS removed_reason text;

-- A bill line freed by removing its lot can be sorted again: "one lot per line" now counts
-- only lines not released.
ALTER TABLE material.iqc_lot_lines ADD COLUMN IF NOT EXISTS released boolean NOT NULL DEFAULT false;
ALTER TABLE material.iqc_lot_lines DROP CONSTRAINT IF EXISTS iqc_lot_lines_inward_line_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS iqc_lot_lines_line_once ON material.iqc_lot_lines (inward_line_id) WHERE NOT released;

-- ---------------------------------------------------------------------------
-- 2. Nothing new can be added to a removed bill or lot
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS inward_lines_insert_gate ON material.inward_lines;
CREATE POLICY inward_lines_insert_gate ON material.inward_lines FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner'])
    AND entered_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM material.inward_entries e
       WHERE e.id = inward_entry_id AND e.entered_by = auth.uid() AND e.removed_at IS NULL
    )
  );

DROP POLICY IF EXISTS iqc_lots_insert_iqc ON material.iqc_lots;
CREATE POLICY iqc_lots_insert_iqc ON material.iqc_lots FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND opened_by = auth.uid()
    AND finished_at IS NULL AND finished_by IS NULL AND checked_at IS NULL AND checked_by IS NULL
    AND removed_at IS NULL
    AND EXISTS (SELECT 1 FROM material.inward_entries e WHERE e.id = inward_entry_id AND e.removed_at IS NULL)
  );

DROP POLICY IF EXISTS iqc_lot_lines_insert_iqc ON material.iqc_lot_lines;
CREATE POLICY iqc_lot_lines_insert_iqc ON material.iqc_lot_lines FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND NOT released
    AND EXISTS (
      SELECT 1
        FROM material.iqc_lots l
        JOIN material.inward_lines il ON il.inward_entry_id = l.inward_entry_id
       WHERE l.id = lot_id
         AND il.id = inward_line_id
         AND l.finished_at IS NULL
         AND l.removed_at IS NULL
         AND il.billing_type_code <> 'CONSUMABLES'
    )
  );

DROP POLICY IF EXISTS iqc_weighments_insert_iqc ON material.iqc_weighments;
CREATE POLICY iqc_weighments_insert_iqc ON material.iqc_weighments FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND cancelled_at IS NULL AND cancelled_by IS NULL
    AND EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.id = lot_id AND l.finished_at IS NULL AND l.removed_at IS NULL)
    AND EXISTS (
      SELECT 1 FROM material.material_types m
       WHERE m.id = material_type_id AND m.billing_type_code IS DISTINCT FROM 'CONSUMABLES'
    )
  );

CREATE OR REPLACE FUNCTION material.finish_iqc_lot(p_lot_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lot material.iqc_lots%ROWTYPE;
BEGIN
  IF NOT material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only IQC, Plant Head or Owner can finish an IQC lot' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_lot FROM material.iqc_lots WHERE idempotency_key = p_lot_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'IQC lot not found';
  END IF;
  IF v_lot.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This IQC lot was removed by the Owner' USING ERRCODE = 'P0002';
  END IF;
  IF v_lot.finished_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM material.iqc_weighments WHERE lot_id = v_lot.id AND cancelled_at IS NULL) THEN
    RAISE EXCEPTION 'Add at least one weighment before finishing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM material.iqc_lot_lines WHERE lot_id = v_lot.id AND NOT released) THEN
    RAISE EXCEPTION 'This lot covers no bill line';
  END IF;
  UPDATE material.iqc_lots SET finished_by = auth.uid(), finished_at = now() WHERE id = v_lot.id;
END;
$$;

REVOKE ALL ON FUNCTION material.finish_iqc_lot(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.finish_iqc_lot(text) FROM anon;
GRANT EXECUTE ON FUNCTION material.finish_iqc_lot(text) TO authenticated;

CREATE OR REPLACE FUNCTION material.cancel_weighment(p_idempotency_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only IQC, Plant Head or Owner can cancel a weighment' USING ERRCODE = '42501';
  END IF;
  -- The lot was removed by the Owner: its weighments no longer count anyway.
  IF EXISTS (
    SELECT 1 FROM material.iqc_weighments w JOIN material.iqc_lots l ON l.id = w.lot_id
     WHERE w.idempotency_key = p_idempotency_key AND l.removed_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;
  UPDATE material.iqc_weighments w
     SET cancelled_by = auth.uid(), cancelled_at = now()
   WHERE w.idempotency_key = p_idempotency_key
     AND w.cancelled_at IS NULL
     AND (w.created_by = auth.uid() OR material.has_role(ARRAY['plant_head', 'admin_owner']))
     AND EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.id = w.lot_id AND l.finished_at IS NULL);
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM material.iqc_weighments WHERE idempotency_key = p_idempotency_key AND cancelled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'This weighment cannot be cancelled (the lot is finished, or it is someone else''s)';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.cancel_weighment(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.cancel_weighment(text) FROM anon;
GRANT EXECUTE ON FUNCTION material.cancel_weighment(text) TO authenticated;

CREATE OR REPLACE FUNCTION material.check_iqc_lot(p_lot_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Plant Head or Owner can check an IQC report' USING ERRCODE = '42501';
  END IF;
  UPDATE material.iqc_lots
     SET checked_by = auth.uid(), checked_at = now()
   WHERE id = p_lot_id AND finished_at IS NOT NULL AND checked_at IS NULL AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This IQC report is not finished yet, is already checked, or was removed';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.check_iqc_lot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.check_iqc_lot(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION material.check_iqc_lot(uuid) TO authenticated;

-- Office check refuses a removed bill (otherwise as in migration 51).
CREATE OR REPLACE FUNCTION material.office_check_bill(p_entry_id uuid, p_changes jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  e        material.inward_entries%ROWTYPE;
  l        material.inward_lines%ROWTYPE;
  ch       jsonb := coalesce(p_changes, '{}'::jsonb);
  x        jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_owner  boolean := material.has_role(ARRAY['admin_owner']);
  v_n      int := 0;
  v_text   text;
  v_num    numeric;
  v_uuid   uuid;
  v_docs   text[];
BEGIN
  IF NOT material.has_role(ARRAY['rm_office', 'plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Office, Plant Head or Owner can check a bill' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO e FROM material.inward_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bill not found';
  END IF;
  IF e.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This bill was removed by the Owner';
  END IF;
  IF e.verified_at IS NOT NULL AND NOT v_owner THEN
    RAISE EXCEPTION 'This bill is already verified and locked. Only the Owner can still correct it.';
  END IF;

  -- Party
  IF ch ? 'party_id' THEN
    v_uuid := (ch ->> 'party_id')::uuid;
    IF v_uuid IS DISTINCT FROM e.party_id THEN
      IF NOT EXISTS (SELECT 1 FROM material.parties WHERE id = v_uuid AND active) THEN
        RAISE EXCEPTION 'Choose an active party';
      END IF;
      IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
      INSERT INTO material.inward_corrections (inward_entry_id, field, old_value, new_value, reason, corrected_by)
      VALUES (e.id, 'party',
              (SELECT name || coalesce(' · ' || gstin, '') FROM material.parties WHERE id = e.party_id),
              (SELECT name || coalesce(' · ' || gstin, '') FROM material.parties WHERE id = v_uuid),
              v_reason, auth.uid());
      UPDATE material.inward_entries SET party_id = v_uuid WHERE id = e.id;
      v_n := v_n + 1;
    END IF;
  END IF;

  -- Bill number
  IF ch ? 'bill_no' THEN
    v_text := btrim(ch ->> 'bill_no');
    IF v_text IS NULL OR v_text = '' THEN RAISE EXCEPTION 'The bill number cannot be empty'; END IF;
    IF v_text IS DISTINCT FROM e.bill_no THEN
      IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
      INSERT INTO material.inward_corrections (inward_entry_id, field, old_value, new_value, reason, corrected_by)
      VALUES (e.id, 'bill_no', e.bill_no, v_text, v_reason, auth.uid());
      UPDATE material.inward_entries SET bill_no = v_text WHERE id = e.id;
      v_n := v_n + 1;
    END IF;
  END IF;

  -- Vehicle
  IF ch ? 'vehicle_no' THEN
    v_text := nullif(btrim(coalesce(ch ->> 'vehicle_no', '')), '');
    IF v_text IS DISTINCT FROM e.vehicle_no THEN
      IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
      INSERT INTO material.inward_corrections (inward_entry_id, field, old_value, new_value, reason, corrected_by)
      VALUES (e.id, 'vehicle_no', e.vehicle_no, v_text, v_reason, auth.uid());
      UPDATE material.inward_entries SET vehicle_no = v_text WHERE id = e.id;
      v_n := v_n + 1;
    END IF;
  END IF;

  -- Documents received
  IF ch ? 'docs_received' THEN
    SELECT coalesce(array_agg(d ORDER BY d), '{}') INTO v_docs
      FROM (SELECT DISTINCT jsonb_array_elements_text(ch -> 'docs_received') AS d) s
     WHERE d IN (SELECT code FROM material.bill_documents);
    IF v_docs IS DISTINCT FROM (SELECT coalesce(array_agg(d ORDER BY d), '{}') FROM unnest(e.docs_received) d) THEN
      IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
      INSERT INTO material.inward_corrections (inward_entry_id, field, old_value, new_value, reason, corrected_by)
      VALUES (e.id, 'docs_received', array_to_string(e.docs_received, ', '), array_to_string(v_docs, ', '), v_reason, auth.uid());
      UPDATE material.inward_entries SET docs_received = v_docs WHERE id = e.id;
      v_n := v_n + 1;
    END IF;
  END IF;

  -- Lines
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(ch -> 'lines', '[]'::jsonb)) LOOP
    SELECT * INTO l FROM material.inward_lines WHERE id = (x ->> 'id')::uuid AND inward_entry_id = e.id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A bill line was not found';
    END IF;
    IF x ? 'kg' THEN
      v_num := (x ->> 'kg')::numeric;
      IF v_num IS NULL OR v_num <= 0 THEN RAISE EXCEPTION 'Kg must be more than 0'; END IF;
      IF v_num IS DISTINCT FROM l.kg THEN
        IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
        INSERT INTO material.inward_corrections (inward_entry_id, inward_line_id, field, old_value, new_value, reason, corrected_by)
        VALUES (e.id, l.id, 'kg', l.kg::text, v_num::text, v_reason, auth.uid());
        UPDATE material.inward_lines SET kg = v_num WHERE id = l.id;
        v_n := v_n + 1;
      END IF;
    END IF;

    IF x ? 'rate_per_kg' THEN
      v_num := (x ->> 'rate_per_kg')::numeric;
      IF v_num IS NOT NULL AND v_num < 0 THEN RAISE EXCEPTION 'Rate cannot be negative'; END IF;
      IF v_num IS DISTINCT FROM l.rate_per_kg THEN
        IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
        INSERT INTO material.inward_corrections (inward_entry_id, inward_line_id, field, old_value, new_value, reason, corrected_by)
        VALUES (e.id, l.id, 'rate_per_kg', l.rate_per_kg::text, v_num::text, v_reason, auth.uid());
        UPDATE material.inward_lines SET rate_per_kg = v_num WHERE id = l.id;
        v_n := v_n + 1;
      END IF;
    END IF;

    IF x ? 'billing_type_code' THEN
      v_text := x ->> 'billing_type_code';
      v_uuid := nullif(x ->> 'consumable_type_id', '')::uuid;
      IF v_text IS DISTINCT FROM l.billing_type_code OR v_uuid IS DISTINCT FROM l.consumable_type_id THEN
        IF NOT EXISTS (SELECT 1 FROM material.billing_types WHERE code = v_text) THEN
          RAISE EXCEPTION 'Unknown billed item';
        END IF;
        -- A line keeps its kind: a consumable stays a consumable (straight to stock), a sorted
        -- item stays a sorted item. Switching kind would undo stock or IQC already recorded.
        IF (v_text = 'CONSUMABLES') <> (l.billing_type_code = 'CONSUMABLES') THEN
          RAISE EXCEPTION 'A consumable line cannot become a sorted item, or the other way round. Tell the Owner if this is needed.';
        END IF;
        IF (v_text = 'CONSUMABLES') <> (v_uuid IS NOT NULL) THEN
          RAISE EXCEPTION 'A consumable line needs its item, and only consumable lines have one';
        END IF;
        IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a short reason for the correction'; END IF;
        INSERT INTO material.inward_corrections (inward_entry_id, inward_line_id, field, old_value, new_value, reason, corrected_by)
        VALUES (e.id, l.id, 'billed_as',
                (SELECT name FROM material.billing_types WHERE code = l.billing_type_code)
                  || coalesce(' · ' || (SELECT name FROM material.material_types WHERE id = l.consumable_type_id), ''),
                (SELECT name FROM material.billing_types WHERE code = v_text)
                  || coalesce(' · ' || (SELECT name FROM material.material_types WHERE id = v_uuid), ''),
                v_reason, auth.uid());
        UPDATE material.inward_lines SET billing_type_code = v_text, consumable_type_id = v_uuid WHERE id = l.id;
        v_n := v_n + 1;
      END IF;
    END IF;
  END LOOP;

  IF e.verified_at IS NULL THEN
    UPDATE material.inward_entries SET verified_by = auth.uid(), verified_at = now() WHERE id = e.id;
  ELSIF v_n = 0 THEN
    RAISE EXCEPTION 'Nothing was changed';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.office_check_bill(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.office_check_bill(uuid, jsonb, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.office_check_bill(uuid, jsonb, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Removing (Owner only, with a reason)
-- ---------------------------------------------------------------------------

-- One IQC lot: its weighments stop counting and its bill lines go back to "Waiting for IQC".
CREATE OR REPLACE FUNCTION material.remove_iqc_lot(p_lot_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF NOT material.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only the Owner can remove an IQC lot' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Give a short reason for removing it';
  END IF;
  UPDATE material.iqc_lots
     SET removed_at = now(), removed_by = auth.uid(), removed_reason = v_reason
   WHERE id = p_lot_id AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This IQC lot was not found, or is already removed';
  END IF;
  UPDATE material.iqc_lot_lines SET released = true WHERE lot_id = p_lot_id;
END;
$$;

REVOKE ALL ON FUNCTION material.remove_iqc_lot(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.remove_iqc_lot(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.remove_iqc_lot(uuid, text) TO authenticated;

-- A whole bill, with all its IQC lots.
CREATE OR REPLACE FUNCTION material.remove_bill(p_entry_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF NOT material.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only the Owner can remove a bill' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Give a short reason for removing it';
  END IF;
  UPDATE material.inward_entries
     SET removed_at = now(), removed_by = auth.uid(), removed_reason = v_reason
   WHERE id = p_entry_id AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This bill was not found, or is already removed';
  END IF;
  UPDATE material.iqc_lots
     SET removed_at = now(), removed_by = auth.uid(), removed_reason = 'Bill removed: ' || v_reason
   WHERE inward_entry_id = p_entry_id AND removed_at IS NULL;
  UPDATE material.iqc_lot_lines SET released = true
   WHERE lot_id IN (SELECT id FROM material.iqc_lots WHERE inward_entry_id = p_entry_id);
END;
$$;

REVOKE ALL ON FUNCTION material.remove_bill(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.remove_bill(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.remove_bill(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Stock never counts removed bills or lots
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW material.stock_received
WITH (security_invoker = true) AS
SELECT material_type_id, sum(kg) AS kg
  FROM (
    SELECT w.material_type_id, w.kg
      FROM material.iqc_weighments w
      JOIN material.iqc_lots l ON l.id = w.lot_id
      JOIN material.inward_entries e ON e.id = l.inward_entry_id
     WHERE w.cancelled_at IS NULL AND l.removed_at IS NULL AND e.removed_at IS NULL
    UNION ALL
    SELECT il.consumable_type_id, il.kg
      FROM material.inward_lines il
      JOIN material.inward_entries e ON e.id = il.inward_entry_id
     WHERE il.billing_type_code = 'CONSUMABLES' AND e.removed_at IS NULL
  ) x
 GROUP BY material_type_id;

GRANT SELECT ON material.stock_received TO authenticated;
GRANT SELECT ON material.stock_received TO service_role;
