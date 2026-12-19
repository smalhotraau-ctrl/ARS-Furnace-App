-- Migration 51: Raw Material — bill photo, documents received, office check
--
-- Plain-language summary (for the owner):
--   * Gate Entry takes one photo of the paper bill with every truck entry. Photos are kept in a
--     private store that only Raw Material logins, Plant Head and Owner can open.
--   * Gate Entry ticks which documents came with the bill (Tax invoice, E-way bill, E-invoice,
--     Bill-T, Supplier weight slip, Supplier photo (GPS), Plant weight slip, Plant photo (GPS),
--     Toll slip, IQC). The list can grow later.
--   * A new login type, Office, checks each gate entry against the paper bill and its photo:
--     either Verify, or correct it on the spot (party, bill number, vehicle, documents, billed item,
--     kg, rate) with a short reason, then Verify. Plant Head and Owner can do the same.
--     Nothing is ever sent back to the gate. The gate cannot edit a saved entry.
--   * Verified bills are locked. Only the Owner can still correct one, and that is logged too.
--   * Every correction keeps the old value, the new value, who, when and why.
--   * The office check never holds up IQC or stock.
--
-- Separation: only material.* objects, the shared login role list and a private photo store.
-- Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 45_raw_material_party_gstin.sql (numbered after the Furnace app's 46-50; independent)

-- ---------------------------------------------------------------------------
-- 1. Role: rm_office
-- ---------------------------------------------------------------------------

ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE common.users ADD CONSTRAINT users_role_check CHECK (role IN (
  'supervisor', 'qa', 'plant_head', 'admin_owner',
  'rm_gate', 'rm_iqc', 'rm_office'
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
    'rm_gate', 'rm_iqc', 'rm_office'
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

-- Office reads everything in the Raw Material app (it never writes except through the check).
DROP POLICY IF EXISTS billing_types_select_rm ON material.billing_types;
CREATE POLICY billing_types_select_rm ON material.billing_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS material_types_select_rm ON material.material_types;
CREATE POLICY material_types_select_rm ON material.material_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS parties_select_rm ON material.parties;
CREATE POLICY parties_select_rm ON material.parties FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS inward_entries_select_rm ON material.inward_entries;
CREATE POLICY inward_entries_select_rm ON material.inward_entries FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS inward_lines_select_rm ON material.inward_lines;
CREATE POLICY inward_lines_select_rm ON material.inward_lines FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS iqc_lots_select_rm ON material.iqc_lots;
CREATE POLICY iqc_lots_select_rm ON material.iqc_lots FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS iqc_lot_lines_select_rm ON material.iqc_lot_lines;
CREATE POLICY iqc_lot_lines_select_rm ON material.iqc_lot_lines FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS iqc_weighments_select_rm ON material.iqc_weighments;
CREATE POLICY iqc_weighments_select_rm ON material.iqc_weighments FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));

-- ---------------------------------------------------------------------------
-- 2. Documents that come with a bill
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.bill_documents (
  code        text PRIMARY KEY,
  name        text NOT NULL,
  name_hi     text NOT NULL,
  sort_order  int NOT NULL,
  active      boolean NOT NULL DEFAULT true
);

INSERT INTO material.bill_documents (code, name, name_hi, sort_order) VALUES
  ('TAX_INVOICE',        'Tax invoice',            'टैक्स इनवॉइस',            1),
  ('EWAY_BILL',          'E-way bill',             'ई-वे बिल',                2),
  ('E_INVOICE',          'E-invoice',              'ई-इनवॉइस',               3),
  ('BILL_T',             'Bill-T',                 'बिल-टी',                  4),
  ('SUPPLIER_WEIGHT',    'Supplier weight slip',   'सप्लायर वज़न पर्ची',        5),
  ('SUPPLIER_PHOTO_GPS', 'Supplier photo (GPS)',   'सप्लायर फ़ोटो (जीपीएस)',    6),
  ('PLANT_WEIGHT',       'Plant weight slip',      'प्लांट वज़न पर्ची',         7),
  ('PLANT_PHOTO_GPS',    'Plant photo (GPS)',      'प्लांट फ़ोटो (जीपीएस)',     8),
  ('TOLL_SLIP',          'Toll slip',              'टोल पर्ची',               9),
  ('IQC',                'IQC',                    'आईक्यूसी',               10)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE material.bill_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bill_documents_select_rm ON material.bill_documents;
CREATE POLICY bill_documents_select_rm ON material.bill_documents FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));
GRANT SELECT ON material.bill_documents TO authenticated;
GRANT ALL ON material.bill_documents TO service_role;

-- ---------------------------------------------------------------------------
-- 3. On each bill: documents ticked, photo, office check
-- ---------------------------------------------------------------------------

ALTER TABLE material.inward_entries
  ADD COLUMN IF NOT EXISTS docs_received text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS photo_path text,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

CREATE INDEX IF NOT EXISTS inward_entries_unverified_idx ON material.inward_entries (entered_at) WHERE verified_at IS NULL;

-- The gate cannot mark its own entry verified.
DROP POLICY IF EXISTS inward_entries_insert_gate ON material.inward_entries;
CREATE POLICY inward_entries_insert_gate ON material.inward_entries FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner'])
    AND entered_by = auth.uid()
    AND verified_at IS NULL AND verified_by IS NULL
  );

CREATE TABLE IF NOT EXISTS material.inward_corrections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inward_entry_id  uuid NOT NULL REFERENCES material.inward_entries (id),
  inward_line_id   uuid REFERENCES material.inward_lines (id),
  field            text NOT NULL,
  old_value        text,
  new_value        text,
  reason           text NOT NULL,
  corrected_by     uuid NOT NULL REFERENCES common.users (id),
  corrected_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inward_corrections_entry_idx ON material.inward_corrections (inward_entry_id);

ALTER TABLE material.inward_corrections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inward_corrections_select_rm ON material.inward_corrections;
CREATE POLICY inward_corrections_select_rm ON material.inward_corrections FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));
GRANT SELECT ON material.inward_corrections TO authenticated;
GRANT ALL ON material.inward_corrections TO service_role;

-- Office check: apply any corrections (each logged), then mark the bill verified.
-- p_changes: {
--   "party_id": uuid, "bill_no": text, "vehicle_no": text, "docs_received": [codes],
--   "lines": [{"id": uuid, "kg": n, "rate_per_kg": n|null, "billing_type_code": text,
--              "consumable_type_id": uuid|null}]
-- } — any key may be left out. A reason is required when anything changes.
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
-- 4. Private photo store for bill photos
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('rm-bill-photos', 'rm-bill-photos', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS rm_bill_photos_insert ON storage.objects;
CREATE POLICY rm_bill_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'rm-bill-photos' AND material.has_role(ARRAY['rm_gate', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS rm_bill_photos_select ON storage.objects;
CREATE POLICY rm_bill_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'rm-bill-photos' AND material.has_role(ARRAY['rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner']));
