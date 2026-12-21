-- Migration 56: Raw Material — engine blocks and bike kits with iron sleeves
--
-- Plain-language summary (for the owner, decisions of 21 Dec 2026):
--   * New material "Aluminium Tense (Engine blocks)", part of Aluminium. Blocks and bike kits go
--     into the furnace whole; their iron sleeves come out there as burnt iron. So stock is NEVER
--     split: the full weighed kg count as Aluminium Tense (Engine blocks) straight away.
--   * When IQC weighs this material, it also counts the blocks: how many 2, 3, 4, 6 and
--     8-cylinder blocks, and how many bike kits (one sleeve each). IQC may weigh all blocks
--     together, or each type separately; every weighment carries its own counts.
--   * At the final check the Owner enters the weight of one iron sleeve: one figure for all, or
--     one per block type. The IQC report then shows the iron in the sleeves and the aluminium
--     content (weighed kg minus sleeve iron); recovery % and real cost use the aluminium content.
--   * An IQC lot with engine blocks can only be checked and printed after the Owner has entered
--     the sleeve weight. Nothing else waits: IQC, stock and the furnace carry on.
--
-- Separation: only material.* objects. Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 55_raw_material_gate_correction.sql

-- ---------------------------------------------------------------------------
-- 1. The material, and which materials are counted in blocks
-- ---------------------------------------------------------------------------

ALTER TABLE material.material_types ADD COLUMN IF NOT EXISTS iron_sleeves boolean NOT NULL DEFAULT false;

INSERT INTO material.material_types
  (code, name, billing_type_code, category, counts_as_usable, sort_order, iron_sleeves)
VALUES ('AL_TENSE_BLOCKS', 'Aluminium Tense (Engine blocks)', 'AL_SCRAP', 'furnace', true,
        coalesce((SELECT sort_order FROM material.material_types WHERE code = 'AL_TENSE'), 10) + 1, true)
ON CONFLICT (code) DO NOTHING;

UPDATE material.material_types SET iron_sleeves = true WHERE code = 'AL_TENSE_BLOCKS';

-- ---------------------------------------------------------------------------
-- 2. Block counts on a weighment: {"2": 10, "4": 10, "bike": 5} (only the types counted)
-- ---------------------------------------------------------------------------

ALTER TABLE material.iqc_weighments ADD COLUMN IF NOT EXISTS block_counts jsonb;

-- Counts are whole numbers, 0 or more, only for the known block types.
CREATE OR REPLACE FUNCTION material.valid_block_counts(p jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p IS NULL OR (
    jsonb_typeof(p) = 'object'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(p) AS c(k, v)
       WHERE k NOT IN ('2', '3', '4', '6', '8', 'bike')
          OR jsonb_typeof(v) <> 'number'
          OR (v #>> '{}')::numeric < 0
          OR (v #>> '{}')::numeric <> floor((v #>> '{}')::numeric)
    )
  );
$$;

ALTER TABLE material.iqc_weighments DROP CONSTRAINT IF EXISTS iqc_weighments_block_counts_shape;
ALTER TABLE material.iqc_weighments ADD CONSTRAINT iqc_weighments_block_counts_shape
  CHECK (material.valid_block_counts(block_counts));

-- A blocks weighment must carry its counts; any other material must not.
DROP POLICY IF EXISTS iqc_weighments_insert_iqc ON material.iqc_weighments;
CREATE POLICY iqc_weighments_insert_iqc ON material.iqc_weighments FOR INSERT TO authenticated
  WITH CHECK (
    material.has_role(ARRAY['rm_iqc', 'plant_head', 'admin_owner'])
    AND created_by = auth.uid()
    AND cancelled_at IS NULL AND cancelled_by IS NULL
    AND EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.id = lot_id AND l.finished_at IS NULL AND l.removed_at IS NULL)
    AND EXISTS (
      SELECT 1 FROM material.material_types m
       WHERE m.id = material_type_id
         AND m.billing_type_code IS DISTINCT FROM 'CONSUMABLES'
         AND m.iron_sleeves = (block_counts IS NOT NULL)
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Sleeve weight, entered by the Owner at the final check
-- ---------------------------------------------------------------------------

ALTER TABLE material.iqc_lots
  ADD COLUMN IF NOT EXISTS sleeve_kg jsonb,
  ADD COLUMN IF NOT EXISTS sleeve_set_by uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS sleeve_set_at timestamptz;

-- p_kg: kg of ONE sleeve per block type, e.g. {"2": 2.5, "4": 2.5, "bike": 0.8}.
-- Every type counted in the lot needs a figure. Can be changed until the lot is checked.
CREATE OR REPLACE FUNCTION material.set_sleeve_weights(p_lot_id uuid, p_kg jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lot     material.iqc_lots%ROWTYPE;
  v_missing text;
BEGIN
  IF NOT material.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only the Owner can enter the sleeve weight' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_lot FROM material.iqc_lots WHERE id = p_lot_id FOR UPDATE;
  IF NOT FOUND OR v_lot.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'IQC lot not found, or removed';
  END IF;
  IF v_lot.finished_at IS NULL THEN
    RAISE EXCEPTION 'The IQC Supervisor has not finished this lot yet';
  END IF;
  IF v_lot.checked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This IQC report is already checked and locked';
  END IF;
  IF jsonb_typeof(p_kg) <> 'object' OR EXISTS (
    SELECT 1 FROM jsonb_each(p_kg) AS c(k, v)
     WHERE k NOT IN ('2', '3', '4', '6', '8', 'bike') OR jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric < 0
  ) THEN
    RAISE EXCEPTION 'Each sleeve weight must be a number of kg, 0 or more';
  END IF;
  SELECT string_agg(DISTINCT c.k, ', ') INTO v_missing
    FROM material.iqc_weighments w, jsonb_each(w.block_counts) AS c(k, v)
   WHERE w.lot_id = p_lot_id AND w.cancelled_at IS NULL AND (c.v #>> '{}')::numeric > 0
     AND NOT (p_kg ? c.k);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Enter the sleeve weight for every block type in this lot';
  END IF;
  UPDATE material.iqc_lots
     SET sleeve_kg = p_kg, sleeve_set_by = auth.uid(), sleeve_set_at = now()
   WHERE id = p_lot_id;
END;
$$;

REVOKE ALL ON FUNCTION material.set_sleeve_weights(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.set_sleeve_weights(uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION material.set_sleeve_weights(uuid, jsonb) TO authenticated;

-- Check and print: a lot with engine blocks needs the Owner's sleeve weight first.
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
  IF EXISTS (
    SELECT 1 FROM material.iqc_lots l
     WHERE l.id = p_lot_id AND l.sleeve_kg IS NULL
       AND EXISTS (SELECT 1 FROM material.iqc_weighments w WHERE w.lot_id = l.id AND w.cancelled_at IS NULL AND w.block_counts IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'This lot has engine blocks: the Owner must enter the sleeve weight first';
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
