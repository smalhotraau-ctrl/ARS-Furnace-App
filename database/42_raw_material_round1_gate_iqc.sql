-- Migration 42: Raw Material app — Round 1: Gate Entry, IQC, opening stock
--
-- Plain-language summary (for the owner):
--   * The Raw Material floor roles become two: Gate Entry (rm_gate) and IQC Supervisor (rm_iqc).
--     The earlier RM Supervisor and Store Person roles are removed (no login ever used them).
--   * Gate Entry records each truck's bill: party, bill number, vehicle, "billed as", kg on bill,
--     rate. Consumables (silicon, flux, ...) name their item and go straight into stock.
--   * IQC Supervisor sorts each truck once (one bill = one IQC lot) and records what came out of
--     it, kg per material. Every lot gets a running lot number for the printed report.
--     IQC can add a new material type while sorting; it can be used at once and waits for
--     Plant Head approval. Plant Head can instead club it into an existing type, which goes to
--     Owner for approval (the old kg are then counted under the type it was clubbed into).
--   * Plant Head checks each IQC lot (this allows the print). Checking never holds up stock.
--   * Opening stock: one figure per material, saved once by Plant Head or Owner.
--   * Nothing here can be edited or deleted after saving.
--
-- Separation: only material.* objects (plus the shared login role list). Nothing reads, writes
-- or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 41_raw_material_list_approvals.sql

-- ---------------------------------------------------------------------------
-- 1. Roles: rm_gate + rm_iqc (rm_supervisor and rm_store removed; no users hold them)
-- ---------------------------------------------------------------------------

ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE common.users ADD CONSTRAINT users_role_check CHECK (role IN (
  'supervisor', 'qa', 'plant_head', 'admin_owner',
  'rm_gate', 'rm_iqc'
));

CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF new_role NOT IN (
    'supervisor', 'qa', 'plant_head', 'admin_owner',
    'rm_gate', 'rm_iqc'
  ) THEN
    RAISE EXCEPTION 'Unknown role: %', new_role;
  END IF;

  UPDATE common.users
     SET role = new_role
   WHERE id = auth.uid()
     AND can_switch_role
     AND active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Role switching is not allowed for this login' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION common.switch_my_role(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION common.switch_my_role(text) FROM anon;
GRANT EXECUTE ON FUNCTION common.switch_my_role(text) TO authenticated;

-- The lists are readable by the new roles.
DROP POLICY IF EXISTS billing_types_select_rm ON material.billing_types;
CREATE POLICY billing_types_select_rm ON material.billing_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS material_types_select_rm ON material.material_types;
CREATE POLICY material_types_select_rm ON material.material_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS parties_select_rm ON material.parties;
CREATE POLICY parties_select_rm ON material.parties FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- ---------------------------------------------------------------------------
-- 2. Material types: pending approval, and clubbing
-- ---------------------------------------------------------------------------

ALTER TABLE material.material_types
  ADD COLUMN IF NOT EXISTS approval text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS clubbed_into uuid REFERENCES material.material_types (id);

ALTER TABLE material.material_types DROP CONSTRAINT IF EXISTS material_types_approval_check;
ALTER TABLE material.material_types ADD CONSTRAINT material_types_approval_check
  CHECK (approval IN ('approved', 'pending'));

ALTER TABLE material.material_types DROP CONSTRAINT IF EXISTS material_types_not_clubbed_into_self;
ALTER TABLE material.material_types ADD CONSTRAINT material_types_not_clubbed_into_self
  CHECK (clubbed_into IS NULL OR clubbed_into <> id);

-- 'club' joins the list-change actions: target_id = the type being clubbed,
-- payload {into_id} = the type it is counted under from now on.
ALTER TABLE material.list_change_requests DROP CONSTRAINT IF EXISTS list_change_requests_action_check;
ALTER TABLE material.list_change_requests ADD CONSTRAINT list_change_requests_action_check
  CHECK (action IN ('add', 'switch_off', 'switch_on', 'set_usable', 'club'));

ALTER TABLE material.list_change_requests DROP CONSTRAINT IF EXISTS list_change_requests_club_only_for_types;
ALTER TABLE material.list_change_requests ADD CONSTRAINT list_change_requests_club_only_for_types
  CHECK (action <> 'club' OR target = 'material_type');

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
      INSERT INTO material.parties (name, created_by) VALUES (v_name, r.requested_by);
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

  ELSIF r.action = 'club' THEN
    v_into := nullif(r.payload ->> 'into_id', '')::uuid;
    IF v_into IS NULL OR v_into = r.target_id THEN
      RAISE EXCEPTION 'Choose a different material to club it into';
    END IF;
    -- The target must itself be a live type (never clubbed), so stock never needs two hops.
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
    -- Anything already clubbed into the old type now points at the new one.
    UPDATE material.material_types
       SET clubbed_into = v_into, updated_by = r.requested_by, updated_at = now()
     WHERE clubbed_into = r.target_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM anon;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM authenticated;

-- IQC (or Plant Head / Owner) adds a new material type while sorting. Usable at once.
-- From IQC it waits for Plant Head approval; from Plant Head or Owner it is approved at once.
CREATE OR REPLACE FUNCTION material.add_material_type_from_iqc(p_name text, p_group text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name   text := btrim(coalesce(p_name, ''));
  v_code   text;
  v_id     uuid;
  v_office boolean := material.has_role(ARRAY['plant_head', 'admin_owner']);
BEGIN
  IF NOT (v_office OR material.has_role(ARRAY['rm_iqc'])) THEN
    RAISE EXCEPTION 'Only IQC Supervisor, Plant Head or Owner can add a material type' USING ERRCODE = '42501';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'A name is required';
  END IF;
  IF p_group NOT IN ('aluminium', 'not_aluminium') THEN
    RAISE EXCEPTION 'Choose Aluminium or Not aluminium';
  END IF;
  IF EXISTS (SELECT 1 FROM material.material_types WHERE lower(name) = lower(v_name)) THEN
    RAISE EXCEPTION 'A material with this name already exists';
  END IF;

  v_code := btrim(upper(regexp_replace(v_name, '[^A-Za-z0-9]+', '_', 'g')), '_');
  IF v_code = '' OR EXISTS (SELECT 1 FROM material.material_types WHERE code = v_code) THEN
    v_code := coalesce(nullif(v_code, ''), 'TYPE') || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO material.material_types
    (code, name, billing_type_code, category, counts_as_usable, sort_order, approval, created_by)
  VALUES (
    v_code, v_name,
    CASE WHEN p_group = 'aluminium' THEN 'AL_SCRAP' END,
    CASE WHEN p_group = 'aluminium' THEN 'furnace' ELSE 'by_product' END,
    p_group = 'aluminium',
    coalesce((SELECT max(sort_order) + 1 FROM material.material_types), 1),
    CASE WHEN v_office THEN 'approved' ELSE 'pending' END,
    auth.uid()
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION material.add_material_type_from_iqc(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.add_material_type_from_iqc(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.add_material_type_from_iqc(text, text) TO authenticated;

-- Plant Head (or Owner) approves a material type IQC added.
CREATE OR REPLACE FUNCTION material.approve_material_type(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Plant Head or Owner can approve a material type' USING ERRCODE = '42501';
  END IF;
  UPDATE material.material_types
     SET approval = 'approved', updated_by = auth.uid(), updated_at = now()
   WHERE id = p_id AND approval = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This material type is not waiting for approval';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.approve_material_type(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.approve_material_type(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION material.approve_material_type(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Gate Entry: one row per truck / bill
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.inward_entries (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key     text NOT NULL UNIQUE,
  entry_date          date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  party_id            uuid NOT NULL REFERENCES material.parties (id),
  bill_no             text NOT NULL CHECK (btrim(bill_no) <> ''),
  vehicle_no          text,
  billing_type_code   text NOT NULL REFERENCES material.billing_types (code),
  consumable_type_id  uuid REFERENCES material.material_types (id),
  bill_kg             numeric(12, 2) NOT NULL CHECK (bill_kg > 0),
  rate_per_kg         numeric(12, 2) CHECK (rate_per_kg IS NULL OR rate_per_kg >= 0),
  entered_by          uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  entered_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inward_entries_consumable_item CHECK (
    (billing_type_code = 'CONSUMABLES') = (consumable_type_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS inward_entries_entered_at_idx ON material.inward_entries (entered_at DESC);

ALTER TABLE material.inward_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inward_entries_select_rm ON material.inward_entries;
CREATE POLICY inward_entries_select_rm ON material.inward_entries FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS inward_entries_insert_gate ON material.inward_entries;
CREATE POLICY inward_entries_insert_gate ON material.inward_entries FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner'])
    AND entered_by = auth.uid()
  );

GRANT SELECT, INSERT ON material.inward_entries TO authenticated;
GRANT ALL ON material.inward_entries TO service_role;

-- ---------------------------------------------------------------------------
-- 4. IQC: one lot per bill, with its lines (kg per material)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.iqc_lots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  text NOT NULL UNIQUE,
  lot_no           bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  inward_entry_id  uuid NOT NULL UNIQUE REFERENCES material.inward_entries (id),
  sorted_by        uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  sorted_at        timestamptz NOT NULL DEFAULT now(),
  checked_by       uuid REFERENCES common.users (id),
  checked_at       timestamptz
);

CREATE INDEX IF NOT EXISTS iqc_lots_unchecked_idx ON material.iqc_lots (sorted_at) WHERE checked_at IS NULL;

CREATE TABLE IF NOT EXISTS material.iqc_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key   text NOT NULL UNIQUE,
  lot_id            uuid NOT NULL REFERENCES material.iqc_lots (id),
  material_type_id  uuid NOT NULL REFERENCES material.material_types (id),
  kg                numeric(12, 2) NOT NULL CHECK (kg > 0),
  created_by        uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS iqc_lines_lot_idx ON material.iqc_lines (lot_id);

ALTER TABLE material.iqc_lots  ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.iqc_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS iqc_lots_select_rm ON material.iqc_lots;
CREATE POLICY iqc_lots_select_rm ON material.iqc_lots FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- Consumables never go through IQC.
DROP POLICY IF EXISTS iqc_lots_insert_iqc ON material.iqc_lots;
CREATE POLICY iqc_lots_insert_iqc ON material.iqc_lots FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND sorted_by = auth.uid()
    AND checked_by IS NULL AND checked_at IS NULL
    AND EXISTS (
      SELECT 1 FROM material.inward_entries e
       WHERE e.id = inward_entry_id AND e.billing_type_code <> 'CONSUMABLES'
    )
  );

DROP POLICY IF EXISTS iqc_lines_select_rm ON material.iqc_lines;
CREATE POLICY iqc_lines_select_rm ON material.iqc_lines FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- Lines only on a lot the same person sorted, and never after Plant Head has checked it.
DROP POLICY IF EXISTS iqc_lines_insert_iqc ON material.iqc_lines;
CREATE POLICY iqc_lines_insert_iqc ON material.iqc_lines FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM material.iqc_lots l
       WHERE l.id = lot_id AND l.sorted_by = auth.uid() AND l.checked_at IS NULL
    )
  );

GRANT SELECT, INSERT ON material.iqc_lots  TO authenticated;
GRANT SELECT, INSERT ON material.iqc_lines TO authenticated;
GRANT ALL ON material.iqc_lots  TO service_role;
GRANT ALL ON material.iqc_lines TO service_role;

-- Plant Head (or Owner) checks a lot. Allows the print; stock was already added at IQC save.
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
  IF NOT EXISTS (SELECT 1 FROM material.iqc_lines WHERE lot_id = p_lot_id) THEN
    RAISE EXCEPTION 'This IQC report has no materials yet';
  END IF;
  UPDATE material.iqc_lots
     SET checked_by = auth.uid(), checked_at = now()
   WHERE id = p_lot_id AND checked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This IQC report is already checked';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.check_iqc_lot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.check_iqc_lot(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION material.check_iqc_lot(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Opening stock: one figure per material, saved once
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.opening_stock (
  material_type_id  uuid PRIMARY KEY REFERENCES material.material_types (id),
  kg                numeric(12, 2) NOT NULL CHECK (kg >= 0),
  entered_by        uuid NOT NULL REFERENCES common.users (id),
  entered_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE material.opening_stock ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS opening_stock_select_office ON material.opening_stock;
CREATE POLICY opening_stock_select_office ON material.opening_stock FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['plant_head', 'admin_owner']));

GRANT SELECT ON material.opening_stock TO authenticated;
GRANT ALL ON material.opening_stock TO service_role;

-- p_lines: [{"material_type_id": "...", "kg": 1234.5}, ...]. Only once: refused if any opening
-- figure already exists.
CREATE OR REPLACE FUNCTION material.save_opening_stock(p_lines jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Plant Head or Owner can enter opening stock' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM material.opening_stock) THEN
    RAISE EXCEPTION 'Opening stock is already saved';
  END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Enter at least one material';
  END IF;

  INSERT INTO material.opening_stock (material_type_id, kg, entered_by)
  SELECT (x ->> 'material_type_id')::uuid, (x ->> 'kg')::numeric, auth.uid()
    FROM jsonb_array_elements(p_lines) AS x
   WHERE (x ->> 'kg')::numeric > 0;
END;
$$;

REVOKE ALL ON FUNCTION material.save_opening_stock(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.save_opening_stock(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION material.save_opening_stock(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Stock received, per material (sums only; the screen adds opening and applies clubbing)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW material.stock_received
WITH (security_invoker = true) AS
SELECT material_type_id, sum(kg) AS kg
  FROM (
    SELECT l.material_type_id, l.kg FROM material.iqc_lines l
    UNION ALL
    SELECT e.consumable_type_id, e.bill_kg FROM material.inward_entries e
     WHERE e.billing_type_code = 'CONSUMABLES'
  ) x
 GROUP BY material_type_id;

GRANT SELECT ON material.stock_received TO authenticated;
GRANT SELECT ON material.stock_received TO service_role;
