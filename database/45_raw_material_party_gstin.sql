-- Migration 45: Raw Material — parties carry a GST number; Gate Entry can add a party
--
-- Plain-language summary (for the owner):
--   * Every party (supplier) now has a GST number. The GST number is what makes a party unique:
--     the same GST number can never be entered twice. Two parties may share a name (for example
--     the same firm registered in two states) as long as their GST numbers differ.
--   * Gate Entry can add a new party directly while entering a bill: name + GST number. It is
--     ready at once, with no approval step (owner decision, 11 Dec 2026).
--   * If the GST number typed at the gate already exists, nothing new is created: the existing
--     party is used and the gate is told its name.
--   * Plant Head / Owner adding a party from the Lists screen also give the GST number.
--
-- Separation: only material.* objects. Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 44_raw_material_round1_gate_iqc.sql

ALTER TABLE material.parties ADD COLUMN IF NOT EXISTS gstin text;

-- Names no longer have to be unique; GST numbers do.
ALTER TABLE material.parties DROP CONSTRAINT IF EXISTS parties_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS parties_gstin_unique ON material.parties (gstin) WHERE gstin IS NOT NULL;

ALTER TABLE material.parties DROP CONSTRAINT IF EXISTS parties_gstin_format;
ALTER TABLE material.parties ADD CONSTRAINT parties_gstin_format
  CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');

-- One rule for cleaning a typed GST number: upper case, no spaces.
CREATE OR REPLACE FUNCTION material.clean_gstin(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(upper(regexp_replace(coalesce(p, ''), '\s', '', 'g')), '');
$$;

-- Gate Entry (or Plant Head / Owner) adds a party. Returns the party id, and whether it already
-- existed (same GST number), so the screen can say "already in the list as ...".
CREATE OR REPLACE FUNCTION material.add_party(p_name text, p_gstin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name  text := btrim(coalesce(p_name, ''));
  v_gstin text := material.clean_gstin(p_gstin);
  v_row   material.parties%ROWTYPE;
BEGIN
  IF NOT material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Gate Entry, Plant Head or Owner can add a party' USING ERRCODE = '42501';
  END IF;
  IF v_gstin IS NULL OR v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'The GST number is not valid. It has 15 characters, like 07ABCDE1234F1Z5.';
  END IF;

  SELECT * INTO v_row FROM material.parties WHERE gstin = v_gstin;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_row.id, 'name', v_row.name, 'existed', true, 'active', v_row.active);
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'A party name is required';
  END IF;
  INSERT INTO material.parties (name, gstin, created_by) VALUES (v_name, v_gstin, auth.uid())
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('id', v_row.id, 'name', v_row.name, 'existed', false, 'active', true);
END;
$$;

REVOKE ALL ON FUNCTION material.add_party(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.add_party(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.add_party(text, text) TO authenticated;

-- The Lists screen's "add a party" (Plant Head proposes, Owner approves) now carries the GST
-- number too. Only that branch changes; everything else is as in migration 44.
CREATE OR REPLACE FUNCTION material.apply_list_change(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r          material.list_change_requests%ROWTYPE;
  v_name     text;
  v_code     text;
  v_category text;
  v_billing  text;
  v_into     uuid;
  v_gstin    text;
BEGIN
  SELECT * INTO r FROM material.list_change_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Change request not found';
  END IF;

  IF r.action = 'add' THEN
    v_name := btrim(coalesce(r.payload ->> 'name', ''));
    IF v_name = '' THEN
      RAISE EXCEPTION 'A name is required';
    END IF;

    IF r.target = 'party' THEN
      v_gstin := material.clean_gstin(r.payload ->> 'gstin');
      IF v_gstin IS NULL OR v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
        RAISE EXCEPTION 'The GST number is not valid. It has 15 characters, like 07ABCDE1234F1Z5.';
      END IF;
      IF EXISTS (SELECT 1 FROM material.parties WHERE gstin = v_gstin) THEN
        RAISE EXCEPTION 'A party with this GST number is already in the list';
      END IF;
      INSERT INTO material.parties (name, gstin, created_by) VALUES (v_name, v_gstin, r.requested_by);
    ELSE
      v_category := coalesce(r.payload ->> 'category', 'furnace');
      v_billing  := nullif(r.payload ->> 'billing_type_code', '');
      v_code := upper(regexp_replace(v_name, '[^A-Za-z0-9]+', '_', 'g'));
      v_code := btrim(v_code, '_');
      IF v_code = '' THEN
        v_code := 'TYPE_' || substr(replace(r.id::text, '-', ''), 1, 8);
      END IF;
      IF EXISTS (SELECT 1 FROM material.material_types WHERE code = v_code) THEN
        v_code := v_code || '_' || substr(replace(r.id::text, '-', ''), 1, 4);
      END IF;
      INSERT INTO material.material_types
        (code, name, billing_type_code, category, counts_as_usable, sort_order, created_by)
      VALUES (
        v_code, v_name, v_billing, v_category,
        (v_category = 'furnace' AND v_billing IN ('AL_SCRAP', 'AL_INGOT')),
        coalesce((SELECT max(sort_order) + 1 FROM material.material_types), 1),
        r.requested_by
      );
    END IF;

  ELSIF r.action IN ('switch_off', 'switch_on') THEN
    IF r.target = 'party' THEN
      UPDATE material.parties
         SET active = (r.action = 'switch_on'), updated_by = r.requested_by, updated_at = now()
       WHERE id = r.target_id;
    ELSE
      UPDATE material.material_types
         SET active = (r.action = 'switch_on'), updated_by = r.requested_by, updated_at = now()
       WHERE id = r.target_id;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The item to change was not found';
    END IF;

  ELSIF r.action = 'set_usable' THEN
    UPDATE material.material_types
       SET counts_as_usable = coalesce((r.payload ->> 'counts_as_usable')::boolean, true),
           updated_by = r.requested_by, updated_at = now()
     WHERE id = r.target_id
       AND billing_type_code IN ('AL_SCRAP', 'AL_INGOT');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Only aluminium types can be counted as usable';
    END IF;

  ELSIF r.action = 'club' AND r.target = 'billing_type' THEN
    v_billing := nullif(r.payload ->> 'into_code', '');
    IF v_billing IS NULL OR NOT EXISTS (
      SELECT 1 FROM material.billing_types WHERE code = v_billing AND clubbed_into IS NULL AND active
    ) THEN
      RAISE EXCEPTION 'The billed item to club into is switched off or already clubbed';
    END IF;
    UPDATE material.billing_types
       SET clubbed_into = v_billing, active = false, approval = 'approved'
     WHERE id = r.target_id AND clubbed_into IS NULL AND code <> v_billing
       AND code NOT IN ('AL_SCRAP', 'AL_INGOT', 'CONSUMABLES');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This billed item cannot be clubbed';
    END IF;
    UPDATE material.billing_types SET clubbed_into = v_billing
     WHERE clubbed_into = (SELECT code FROM material.billing_types WHERE id = r.target_id);

  ELSIF r.action = 'club' THEN
    v_into := nullif(r.payload ->> 'into_id', '')::uuid;
    IF v_into IS NULL OR v_into = r.target_id THEN
      RAISE EXCEPTION 'Choose a different material to club it into';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM material.material_types WHERE id = v_into AND clubbed_into IS NULL AND active) THEN
      RAISE EXCEPTION 'The material to club into is switched off or already clubbed';
    END IF;
    UPDATE material.material_types
       SET clubbed_into = v_into, active = false, approval = 'approved',
           updated_by = r.requested_by, updated_at = now()
     WHERE id = r.target_id AND clubbed_into IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The item to club was not found, or is already clubbed';
    END IF;
    UPDATE material.material_types
       SET clubbed_into = v_into, updated_by = r.requested_by, updated_at = now()
     WHERE clubbed_into = r.target_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM anon;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM authenticated;
