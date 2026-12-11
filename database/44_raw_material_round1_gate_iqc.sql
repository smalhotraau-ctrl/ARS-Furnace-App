-- Migration 44: Raw Material app — Round 1: Gate Entry, IQC, opening stock
--
-- Plain-language summary (for the owner):
--   * The Raw Material floor roles become two: Gate Entry (rm_gate) and IQC Supervisor (rm_iqc).
--     The earlier RM Supervisor and Store Person roles are removed (no login ever used them).
--   * Gate Entry records each bill: party, bill number, vehicle, and one line per billed item
--     (billed as, kg, rate). Consumable lines name their item and go straight into stock.
--     Gate can add a new billed item on the spot (needs sorting, or a consumable); it can be used
--     at once and waits for Plant Head approval.
--   * IQC sorts a bill either all together (one lot) or line by line (one lot per billed line).
--     Each lot is weighed in one or more weighments (material + kg), saved one by one; a lot can
--     be continued later and is closed with "Finish IQC". Each lot gets a running lot number.
--     A weighment typed wrongly can be cancelled by the person who made it while the lot is open.
--   * IQC can add a new material type while sorting; it waits for Plant Head approval.
--   * Plant Head can club a duplicate (material type or billed item) into an existing one; that
--     goes to Owner for approval.
--   * Plant Head checks each finished lot (this allows the print). Checking never holds up stock:
--     each weighment counts in stock as soon as it is saved.
--   * Opening stock: one figure per material, saved once by Plant Head or Owner.
--   * Nothing is deleted; saved rows are never edited (only the open/finished/checked marks).
--
-- Separation: only material.* objects (plus the shared login role list). Nothing reads, writes
-- or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 41_raw_material_list_approvals.sql (numbered after 42 and 43 from the Furnace app; independent of them)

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

ALTER TABLE material.list_change_requests DROP CONSTRAINT IF EXISTS list_change_requests_target_check;
ALTER TABLE material.list_change_requests ADD CONSTRAINT list_change_requests_target_check
  CHECK (target IN ('party', 'material_type', 'billing_type'));

ALTER TABLE material.list_change_requests DROP CONSTRAINT IF EXISTS list_change_requests_club_only_for_types;
ALTER TABLE material.list_change_requests ADD CONSTRAINT list_change_requests_club_only_for_types
  CHECK (action <> 'club' OR target IN ('material_type', 'billing_type'));

-- Billed items ("Billed as" on a bill line) can now be added from the gate and clubbed.
-- They get an id so a club request can point at them like any other list item.
ALTER TABLE material.billing_types
  ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS approval text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS clubbed_into text REFERENCES material.billing_types (code),
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE material.billing_types DROP CONSTRAINT IF EXISTS billing_types_id_key;
ALTER TABLE material.billing_types ADD CONSTRAINT billing_types_id_key UNIQUE (id);
ALTER TABLE material.billing_types DROP CONSTRAINT IF EXISTS billing_types_approval_check;
ALTER TABLE material.billing_types ADD CONSTRAINT billing_types_approval_check CHECK (approval IN ('approved', 'pending'));
ALTER TABLE material.billing_types DROP CONSTRAINT IF EXISTS billing_types_not_clubbed_into_self;
ALTER TABLE material.billing_types ADD CONSTRAINT billing_types_not_clubbed_into_self
  CHECK (clubbed_into IS NULL OR clubbed_into <> code);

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

-- Gate (or Plant Head / Owner) adds a billed item while entering a bill. Usable at once.
--   p_kind = 'sortable'   -> a new "Billed as" choice that goes to IQC; returns its code
--   p_kind = 'consumable' -> a new consumable item, straight to stock; returns its material id
-- From Gate it waits for Plant Head approval; from Plant Head or Owner it is approved at once.
CREATE OR REPLACE FUNCTION material.add_billed_item(p_name text, p_kind text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name   text := btrim(coalesce(p_name, ''));
  v_code   text;
  v_id     uuid;
  v_office boolean := material.has_role(ARRAY['plant_head', 'admin_owner']);
  v_status text;
BEGIN
  IF NOT (v_office OR material.has_role(ARRAY['rm_gate'])) THEN
    RAISE EXCEPTION 'Only Gate Entry, Plant Head or Owner can add a billed item' USING ERRCODE = '42501';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'A name is required';
  END IF;
  v_status := CASE WHEN v_office THEN 'approved' ELSE 'pending' END;
  v_code := btrim(upper(regexp_replace(v_name, '[^A-Za-z0-9]+', '_', 'g')), '_');

  IF p_kind = 'sortable' THEN
    IF EXISTS (SELECT 1 FROM material.billing_types WHERE lower(name) = lower(v_name)) THEN
      RAISE EXCEPTION 'A billed item with this name already exists';
    END IF;
    IF v_code = '' OR EXISTS (SELECT 1 FROM material.billing_types WHERE code = v_code) THEN
      v_code := coalesce(nullif(v_code, ''), 'BILLED') || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    END IF;
    INSERT INTO material.billing_types (code, name, name_hi, sort_order, approval, created_by)
    VALUES (v_code, v_name, v_name, coalesce((SELECT max(sort_order) + 1 FROM material.billing_types), 1), v_status, auth.uid());
    RETURN v_code;
  ELSIF p_kind = 'consumable' THEN
    IF EXISTS (SELECT 1 FROM material.material_types WHERE lower(name) = lower(v_name)) THEN
      RAISE EXCEPTION 'A material with this name already exists';
    END IF;
    IF v_code = '' OR EXISTS (SELECT 1 FROM material.material_types WHERE code = v_code) THEN
      v_code := coalesce(nullif(v_code, ''), 'TYPE') || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    END IF;
    INSERT INTO material.material_types
      (code, name, billing_type_code, category, counts_as_usable, sort_order, approval, created_by)
    VALUES (v_code, v_name, 'CONSUMABLES', 'furnace', false,
            coalesce((SELECT max(sort_order) + 1 FROM material.material_types), 1), v_status, auth.uid())
    RETURNING id INTO v_id;
    RETURN v_id::text;
  ELSE
    RAISE EXCEPTION 'Choose: needs sorting at IQC, or consumable straight to stock';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.add_billed_item(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.add_billed_item(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.add_billed_item(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION material.approve_billing_type(p_code text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Plant Head or Owner can approve a billed item' USING ERRCODE = '42501';
  END IF;
  UPDATE material.billing_types SET approval = 'approved' WHERE code = p_code AND approval = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This billed item is not waiting for approval';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.approve_billing_type(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.approve_billing_type(text) FROM anon;
GRANT EXECUTE ON FUNCTION material.approve_billing_type(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Gate Entry: one bill (inward_entries) with one or more billed lines (inward_lines)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.inward_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  text NOT NULL UNIQUE,
  entry_date       date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
  party_id         uuid NOT NULL REFERENCES material.parties (id),
  bill_no          text NOT NULL CHECK (btrim(bill_no) <> ''),
  vehicle_no       text,
  entered_by       uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  entered_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inward_entries_entered_at_idx ON material.inward_entries (entered_at DESC);

CREATE TABLE IF NOT EXISTS material.inward_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key     text NOT NULL UNIQUE,
  inward_entry_id     uuid NOT NULL REFERENCES material.inward_entries (id),
  line_no             int NOT NULL CHECK (line_no > 0),
  billing_type_code   text NOT NULL REFERENCES material.billing_types (code),
  consumable_type_id  uuid REFERENCES material.material_types (id),
  kg                  numeric(12, 2) NOT NULL CHECK (kg > 0),
  rate_per_kg         numeric(12, 2) CHECK (rate_per_kg IS NULL OR rate_per_kg >= 0),
  entered_by          uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  entered_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inward_lines_consumable_item CHECK (
    (billing_type_code = 'CONSUMABLES') = (consumable_type_id IS NOT NULL)
  ),
  CONSTRAINT inward_lines_line_no_unique UNIQUE (inward_entry_id, line_no)
);

CREATE INDEX IF NOT EXISTS inward_lines_entry_idx ON material.inward_lines (inward_entry_id);

ALTER TABLE material.inward_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.inward_lines   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inward_entries_select_rm ON material.inward_entries;
CREATE POLICY inward_entries_select_rm ON material.inward_entries FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS inward_entries_insert_gate ON material.inward_entries;
CREATE POLICY inward_entries_insert_gate ON material.inward_entries FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner'])
    AND entered_by = auth.uid()
  );

DROP POLICY IF EXISTS inward_lines_select_rm ON material.inward_lines;
CREATE POLICY inward_lines_select_rm ON material.inward_lines FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- Lines only on a bill the same person entered.
DROP POLICY IF EXISTS inward_lines_insert_gate ON material.inward_lines;
CREATE POLICY inward_lines_insert_gate ON material.inward_lines FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner'])
    AND entered_by = auth.uid()
    AND EXISTS (SELECT 1 FROM material.inward_entries e WHERE e.id = inward_entry_id AND e.entered_by = auth.uid())
  );

GRANT SELECT, INSERT ON material.inward_entries TO authenticated;
GRANT SELECT, INSERT ON material.inward_lines   TO authenticated;
GRANT ALL ON material.inward_entries TO service_role;
GRANT ALL ON material.inward_lines   TO service_role;

-- ---------------------------------------------------------------------------
-- 4. IQC: lots (one per bill, or one per billed line), the bill lines each lot covers,
--    and the weighments
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.iqc_lots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  text NOT NULL UNIQUE,
  lot_no           bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  inward_entry_id  uuid NOT NULL REFERENCES material.inward_entries (id),
  opened_by        uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  opened_at        timestamptz NOT NULL DEFAULT now(),
  finished_by      uuid REFERENCES common.users (id),
  finished_at      timestamptz,
  checked_by       uuid REFERENCES common.users (id),
  checked_at       timestamptz,
  CONSTRAINT iqc_lots_checked_after_finished CHECK (checked_at IS NULL OR finished_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS iqc_lots_open_idx ON material.iqc_lots (opened_at) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS iqc_lots_unchecked_idx ON material.iqc_lots (finished_at) WHERE checked_at IS NULL;

-- Each billed line is sorted in exactly one lot.
CREATE TABLE IF NOT EXISTS material.iqc_lot_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  text NOT NULL UNIQUE,
  lot_id           uuid NOT NULL REFERENCES material.iqc_lots (id),
  inward_line_id   uuid NOT NULL UNIQUE REFERENCES material.inward_lines (id),
  created_by       uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS iqc_lot_lines_lot_idx ON material.iqc_lot_lines (lot_id);

CREATE TABLE IF NOT EXISTS material.iqc_weighments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key   text NOT NULL UNIQUE,
  lot_id            uuid NOT NULL REFERENCES material.iqc_lots (id),
  material_type_id  uuid NOT NULL REFERENCES material.material_types (id),
  kg                numeric(12, 2) NOT NULL CHECK (kg > 0),
  created_by        uuid NOT NULL DEFAULT auth.uid() REFERENCES common.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  cancelled_by      uuid REFERENCES common.users (id),
  cancelled_at      timestamptz
);

CREATE INDEX IF NOT EXISTS iqc_weighments_lot_idx ON material.iqc_weighments (lot_id);

ALTER TABLE material.iqc_lots       ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.iqc_lot_lines  ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.iqc_weighments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS iqc_lots_select_rm ON material.iqc_lots;
CREATE POLICY iqc_lots_select_rm ON material.iqc_lots FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS iqc_lots_insert_iqc ON material.iqc_lots;
CREATE POLICY iqc_lots_insert_iqc ON material.iqc_lots FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND opened_by = auth.uid()
    AND finished_at IS NULL AND finished_by IS NULL AND checked_at IS NULL AND checked_by IS NULL
  );

DROP POLICY IF EXISTS iqc_lot_lines_select_rm ON material.iqc_lot_lines;
CREATE POLICY iqc_lot_lines_select_rm ON material.iqc_lot_lines FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- A lot covers only sortable lines (never consumables) of its own bill, while it is open.
DROP POLICY IF EXISTS iqc_lot_lines_insert_iqc ON material.iqc_lot_lines;
CREATE POLICY iqc_lot_lines_insert_iqc ON material.iqc_lot_lines FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1
        FROM material.iqc_lots l
        JOIN material.inward_lines il ON il.inward_entry_id = l.inward_entry_id
       WHERE l.id = lot_id
         AND il.id = inward_line_id
         AND l.finished_at IS NULL
         AND il.billing_type_code <> 'CONSUMABLES'
    )
  );

DROP POLICY IF EXISTS iqc_weighments_select_rm ON material.iqc_weighments;
CREATE POLICY iqc_weighments_select_rm ON material.iqc_weighments FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'plant_head', 'admin_owner']));

-- Any IQC person may add to an open lot (shifts change); never consumables, never after Finish.
DROP POLICY IF EXISTS iqc_weighments_insert_iqc ON material.iqc_weighments;
CREATE POLICY iqc_weighments_insert_iqc ON material.iqc_weighments FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND cancelled_at IS NULL AND cancelled_by IS NULL
    AND EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.id = lot_id AND l.finished_at IS NULL)
    AND EXISTS (
      SELECT 1 FROM material.material_types m
       WHERE m.id = material_type_id AND m.billing_type_code IS DISTINCT FROM 'CONSUMABLES'
    )
  );

GRANT SELECT, INSERT ON material.iqc_lots       TO authenticated;
GRANT SELECT, INSERT ON material.iqc_lot_lines  TO authenticated;
GRANT SELECT, INSERT ON material.iqc_weighments TO authenticated;
GRANT ALL ON material.iqc_lots       TO service_role;
GRANT ALL ON material.iqc_lot_lines  TO service_role;
GRANT ALL ON material.iqc_weighments TO service_role;

-- Cancel a weighment typed wrongly: only its own maker (or Plant Head / Owner), only while the
-- lot is open. The row stays, marked cancelled, and no longer counts.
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
  UPDATE material.iqc_weighments w
     SET cancelled_by = auth.uid(), cancelled_at = now()
   WHERE w.idempotency_key = p_idempotency_key
     AND w.cancelled_at IS NULL
     AND (w.created_by = auth.uid() OR material.has_role(ARRAY['plant_head', 'admin_owner']))
     AND EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.id = w.lot_id AND l.finished_at IS NULL);
  -- Already cancelled: nothing to do (safe to repeat from the phone's upload queue).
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

-- Finish IQC: closes the lot and sends it to Plant Head. Safe to repeat.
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
  IF v_lot.finished_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM material.iqc_weighments WHERE lot_id = v_lot.id AND cancelled_at IS NULL) THEN
    RAISE EXCEPTION 'Add at least one weighment before finishing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM material.iqc_lot_lines WHERE lot_id = v_lot.id) THEN
    RAISE EXCEPTION 'This lot covers no bill line';
  END IF;
  UPDATE material.iqc_lots SET finished_by = auth.uid(), finished_at = now() WHERE id = v_lot.id;
END;
$$;

REVOKE ALL ON FUNCTION material.finish_iqc_lot(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.finish_iqc_lot(text) FROM anon;
GRANT EXECUTE ON FUNCTION material.finish_iqc_lot(text) TO authenticated;

-- Plant Head (or Owner) checks a finished lot. Allows the print; stock was already counted.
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
   WHERE id = p_lot_id AND finished_at IS NOT NULL AND checked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This IQC report is not finished yet, or is already checked';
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

-- p_lines: [{"material_type_id": "...", "kg": 1234.5}, ...]. Only once.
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
-- 6. Stock received, per material: every live weighment, plus consumable bill lines
--    (the screen adds opening stock and applies clubbing)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW material.stock_received
WITH (security_invoker = true) AS
SELECT material_type_id, sum(kg) AS kg
  FROM (
    SELECT w.material_type_id, w.kg FROM material.iqc_weighments w WHERE w.cancelled_at IS NULL
    UNION ALL
    SELECT l.consumable_type_id, l.kg FROM material.inward_lines l
     WHERE l.billing_type_code = 'CONSUMABLES'
  ) x
 GROUP BY material_type_id;

GRANT SELECT ON material.stock_received TO authenticated;
GRANT SELECT ON material.stock_received TO service_role;
