-- Migration: the Gate corrects his own bill until the Office has checked it (owner decision, Dec 2026).
--
-- Before: a saved bill could only be corrected by Office / Plant Head / Owner at the office check.
-- Now:    the Gate login that entered a bill may also correct it, with a reason, as long as the
--         Office has not verified it yet and the Owner has not removed it. Verified = locked, as
--         before (only the Owner can still correct a verified bill).
-- Every change is logged in material.inward_corrections exactly like an office correction
-- (old -> new, who, when, why), so the Office sees "corrected by Gate" when it checks.
--
-- The correction rules themselves move into one shared routine, material.apply_bill_changes, used
-- by both office_check_bill and the new gate_correct_bill, so both follow identical rules.
-- office_check_bill behaves exactly as before. Nothing is deleted.

-- Shared routine: applies and logs the changes; returns how many fields changed.
-- Not callable by app users directly; only through the two checked functions below.
CREATE OR REPLACE FUNCTION material.apply_bill_changes(p_entry_id uuid, p_changes jsonb, p_reason text)
RETURNS int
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
  v_n      int := 0;
  v_text   text;
  v_num    numeric;
  v_uuid   uuid;
  v_docs   text[];
BEGIN
  SELECT * INTO e FROM material.inward_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bill not found';
  END IF;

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

  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION material.apply_bill_changes(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.apply_bill_changes(uuid, jsonb, text) FROM anon;
REVOKE ALL ON FUNCTION material.apply_bill_changes(uuid, jsonb, text) FROM authenticated;

-- Office check: unchanged behaviour, now using the shared routine.
CREATE OR REPLACE FUNCTION material.office_check_bill(p_entry_id uuid, p_changes jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  e       material.inward_entries%ROWTYPE;
  v_owner boolean := material.has_role(ARRAY['admin_owner']);
  v_n     int;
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

  v_n := material.apply_bill_changes(p_entry_id, p_changes, p_reason);

  IF e.verified_at IS NULL THEN
    UPDATE material.inward_entries SET verified_by = auth.uid(), verified_at = now() WHERE id = e.id;
  ELSIF v_n = 0 THEN
    RAISE EXCEPTION 'Nothing was changed';
  END IF;
END;
$$;

-- Gate correction: own bill, not yet office-checked, not removed. Does not verify the bill.
CREATE OR REPLACE FUNCTION material.gate_correct_bill(p_entry_id uuid, p_changes jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  e   material.inward_entries%ROWTYPE;
  v_n int;
BEGIN
  IF NOT material.has_role(ARRAY['rm_gate']) THEN
    RAISE EXCEPTION 'Only the Gate can use this correction' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO e FROM material.inward_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bill not found';
  END IF;
  IF e.entered_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You can only correct bills you entered yourself' USING ERRCODE = '42501';
  END IF;
  IF e.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This bill was removed by the Owner';
  END IF;
  IF e.verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'The Office has already checked this bill. Ask the Office or Owner to correct it.';
  END IF;

  v_n := material.apply_bill_changes(p_entry_id, p_changes, p_reason);
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Nothing was changed';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION material.gate_correct_bill(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.gate_correct_bill(uuid, jsonb, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.gate_correct_bill(uuid, jsonb, text) TO authenticated;
