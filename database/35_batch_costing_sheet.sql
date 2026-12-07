-- Migration: Batch Costing Sheet (replaces the old per-heat costing inputs).
--
-- Mirrors the plant's Excel "Heat Wise Batch Sheet" (F/PPC/02). Formulas live in the app
-- (src/lib/batchCosting.ts); this stores the inputs.
--
-- 1. material_loss_standards — per material: standard dross %, iron %, melt loss % (blue in the
--    Excel). Composition per material stays in material_std_composition.
-- 2. costing_standards — one row: standard process costs ₹/kg, targets, fuel rates, dross / iron
--    credit rates (blue in the Excel; the ₹100 dross and ₹35 iron were hidden inside a formula).
-- 3. batch_costing_sheets — one per heat: the per-batch (red) inputs plus any blue values the
--    Plant Head changed for that batch only. Materials and kg come from charge_lines; output,
--    dross and iron from heat_output — never retyped.
-- 4. Material standards (composition + loss %) become directly editable by Plant Head and Owner
--    (no maker-checker), since the Plant Head may change them per batch anyway.
--
-- Access: Plant Head and Owner only. Supervisor and QA get zero rows (RLS).
-- Apply after: 34_drop_self_role_change.sql

-- ---------------------------------------------------------------------------
-- 1. material_loss_standards
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.material_loss_standards (
  material_code  text PRIMARY KEY REFERENCES furnace.materials (code),
  dross_pct      numeric NOT NULL DEFAULT 0 CHECK (dross_pct BETWEEN 0 AND 100),
  iron_pct       numeric NOT NULL DEFAULT 0 CHECK (iron_pct BETWEEN 0 AND 100),
  melt_loss_pct  numeric NOT NULL DEFAULT 0 CHECK (melt_loss_pct BETWEEN 0 AND 100),
  updated_by     uuid REFERENCES common.users (id),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE furnace.material_loss_standards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS material_loss_standards_all_plant_head_owner ON furnace.material_loss_standards;
CREATE POLICY material_loss_standards_all_plant_head_owner
  ON furnace.material_loss_standards FOR ALL
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

-- ---------------------------------------------------------------------------
-- 2. costing_standards (single row, id = 1)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.costing_standards (
  id                          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  manpower_per_kg             numeric NOT NULL DEFAULT 0,
  consumables_per_kg          numeric NOT NULL DEFAULT 0,
  electrical_per_kg           numeric NOT NULL DEFAULT 0,
  transport_per_kg            numeric NOT NULL DEFAULT 0,
  fuel_target_per_kg          numeric NOT NULL DEFAULT 0,
  manpower_target_per_kg      numeric NOT NULL DEFAULT 0,
  consumables_target_per_kg   numeric NOT NULL DEFAULT 0,
  electrical_target_per_kg    numeric NOT NULL DEFAULT 0,
  transport_target_per_kg     numeric NOT NULL DEFAULT 0,
  lshs_rate_per_litre         numeric,
  png_rate_per_scm            numeric,
  good_dross_credit_per_kg    numeric NOT NULL DEFAULT 0,
  mix_dross_credit_per_kg     numeric NOT NULL DEFAULT 0,
  iron_credit_per_kg          numeric NOT NULL DEFAULT 0,
  output_variance_alert_pct   numeric NOT NULL DEFAULT 2,
  updated_by                  uuid REFERENCES common.users (id),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

-- Starting values taken from the sample Excel sheet (Plant Head can change them any time).
INSERT INTO furnace.costing_standards (
  id, manpower_per_kg, consumables_per_kg, electrical_per_kg, transport_per_kg,
  fuel_target_per_kg, manpower_target_per_kg, consumables_target_per_kg,
  electrical_target_per_kg, transport_target_per_kg,
  png_rate_per_scm, good_dross_credit_per_kg, mix_dross_credit_per_kg, iron_credit_per_kg
) VALUES (1, 4, 0.5, 0.5, 1.5, 8, 3.65, 0.5, 0.5, 0.5, 90, 100, 100, 35)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE furnace.costing_standards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS costing_standards_select_plant_head_owner ON furnace.costing_standards;
CREATE POLICY costing_standards_select_plant_head_owner
  ON furnace.costing_standards FOR SELECT
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

DROP POLICY IF EXISTS costing_standards_update_plant_head_owner ON furnace.costing_standards;
CREATE POLICY costing_standards_update_plant_head_owner
  ON furnace.costing_standards FOR UPDATE
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

-- ---------------------------------------------------------------------------
-- 3. batch_costing_sheets (one per heat)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.batch_costing_sheets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  heat_id              uuid NOT NULL UNIQUE REFERENCES furnace.heats (id),
  current_rate         numeric,
  selling_price        numeric,
  lshs_litres          numeric,
  lshs_rate            numeric,
  png_scm              numeric,
  png_rate             numeric,
  manpower_per_kg      numeric NOT NULL DEFAULT 0,
  consumables_per_kg   numeric NOT NULL DEFAULT 0,
  electrical_per_kg    numeric NOT NULL DEFAULT 0,
  transport_per_kg     numeric NOT NULL DEFAULT 0,
  targets              jsonb NOT NULL DEFAULT '{}'::jsonb,
  good_dross_credit    numeric NOT NULL DEFAULT 0,
  mix_dross_credit     numeric NOT NULL DEFAULT 0,
  iron_credit          numeric NOT NULL DEFAULT 0,
  mix_dross_kg         numeric,
  -- Per material for this batch: rate (mode + value) and any blue values changed for this batch.
  lines                jsonb NOT NULL DEFAULT '[]'::jsonb,
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'complete')),
  -- Key results stored when the sheet is completed, for dashboard alerts and reports.
  final_cost_per_kg    numeric,
  savings_per_kg       numeric,
  output_variance_pct  numeric,
  fuel_per_kg          numeric,
  prepared_by          uuid REFERENCES common.users (id),
  completed_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  idempotency_key      uuid NOT NULL UNIQUE
);

ALTER TABLE furnace.batch_costing_sheets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS batch_costing_sheets_select_plant_head_owner ON furnace.batch_costing_sheets;
CREATE POLICY batch_costing_sheets_select_plant_head_owner
  ON furnace.batch_costing_sheets FOR SELECT
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

DROP POLICY IF EXISTS batch_costing_sheets_insert_plant_head_owner ON furnace.batch_costing_sheets;
CREATE POLICY batch_costing_sheets_insert_plant_head_owner
  ON furnace.batch_costing_sheets FOR INSERT
  TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

DROP POLICY IF EXISTS batch_costing_sheets_update_plant_head_owner ON furnace.batch_costing_sheets;
CREATE POLICY batch_costing_sheets_update_plant_head_owner
  ON furnace.batch_costing_sheets FOR UPDATE
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

-- No DELETE policy: a costing sheet is never deleted.

-- ---------------------------------------------------------------------------
-- 4. Material composition standards: direct edit for Plant Head and Owner
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS material_std_composition_insert_gated ON furnace.material_std_composition;
DROP POLICY IF EXISTS material_std_composition_insert_plant_head_owner ON furnace.material_std_composition;
CREATE POLICY material_std_composition_insert_plant_head_owner
  ON furnace.material_std_composition FOR INSERT
  TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

DROP POLICY IF EXISTS material_std_composition_update_gated ON furnace.material_std_composition;
DROP POLICY IF EXISTS material_std_composition_update_plant_head_owner ON furnace.material_std_composition;
CREATE POLICY material_std_composition_update_plant_head_owner
  ON furnace.material_std_composition FOR UPDATE
  TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

GRANT SELECT, INSERT, UPDATE ON furnace.material_loss_standards,
  furnace.costing_standards, furnace.batch_costing_sheets TO authenticated;
