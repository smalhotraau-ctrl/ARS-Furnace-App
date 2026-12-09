-- Migration 40: Raw Material app — Phase 0 foundation
--
-- Plain-language summary (for the owner):
--   1. Three new login roles are allowed: RM Supervisor, Store person, IQC.
--      Existing logins are not changed.
--   2. The Owner's test-mode role switch can also switch to the three new roles.
--   3. A new, separate database section "material" is created for the Raw Material app,
--      with three lists: billing types (fixed: Aluminium Scrap, Aluminium Ingot,
--      Consumables), material types (starting list from the PRD), and parties (empty).
--
-- Separation from the Furnace app (owner decision, 09 Dec 2026):
--   * Nothing in this file reads, writes or links to any furnace.* table.
--   * Furnace data rules (RLS) name their allowed roles explicitly
--     (supervisor, qa, plant_head, admin_owner), so the three new roles get NO access to
--     Furnace data. This file does not change any furnace rule.
--   * material.material_types is its own list, not linked to furnace.materials.
--
-- After running: in the Supabase dashboard, Project Settings → Data API → Exposed schemas,
-- add "material" next to "common" and "furnace" so the app can read it.
--
-- Safe to run more than once.
--
-- Apply after: 39_costing_premium_and_owner_ack.sql (numbered after it; independent of it)

-- ---------------------------------------------------------------------------
-- 1. New roles on common.users
-- ---------------------------------------------------------------------------

ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE common.users ADD CONSTRAINT users_role_check CHECK (role IN (
  'supervisor', 'qa', 'plant_head', 'admin_owner',
  'rm_supervisor', 'rm_store', 'rm_iqc'
));

-- ---------------------------------------------------------------------------
-- 2. Owner test-mode switch accepts the new roles (same function as migration 36,
--    only the allowed list changes)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF new_role NOT IN (
    'supervisor', 'qa', 'plant_head', 'admin_owner',
    'rm_supervisor', 'rm_store', 'rm_iqc'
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

-- ---------------------------------------------------------------------------
-- 3. The material schema and its own role check
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS material;

GRANT USAGE ON SCHEMA material TO authenticated;
GRANT USAGE ON SCHEMA material TO service_role;

CREATE OR REPLACE FUNCTION material.has_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM common.users u
     WHERE u.id = auth.uid()
       AND u.active
       AND u.role = ANY (allowed_roles)
  );
$$;

REVOKE ALL ON FUNCTION material.has_role(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.has_role(text[]) FROM anon;
GRANT EXECUTE ON FUNCTION material.has_role(text[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Billing types — fixed list of three
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.billing_types (
  code       text PRIMARY KEY,
  name       text NOT NULL,
  name_hi    text NOT NULL,
  sort_order int  NOT NULL
);

INSERT INTO material.billing_types (code, name, name_hi, sort_order) VALUES
  ('AL_SCRAP',    'Aluminium Scrap', 'एल्युमिनियम स्क्रैप', 1),
  ('AL_INGOT',    'Aluminium Ingot', 'एल्युमिनियम इनगॉट',  2),
  ('CONSUMABLES', 'Consumables',     'उपभोग्य सामग्री',    3)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. Material types — what IQC finds / what the store holds
-- ---------------------------------------------------------------------------
--   category: furnace     = goes to the furnace (aluminium types and consumables)
--             by_product  = iron, plastic & rubber, dust & dirt (sold or disposed)
--   billing_type_code: required for furnace types; empty for by-products, which come out of
--             any scrap lot.
--   counts_as_usable: owner decision — every aluminium type counts as usable for now;
--             Owner can switch one off later.

CREATE TABLE IF NOT EXISTS material.material_types (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text NOT NULL UNIQUE,
  name              text NOT NULL UNIQUE,
  billing_type_code text REFERENCES material.billing_types (code),
  category          text NOT NULL CHECK (category IN ('furnace', 'by_product')),
  counts_as_usable  boolean NOT NULL DEFAULT true,
  sort_order        int NOT NULL DEFAULT 100,
  active            boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES common.users (id) DEFAULT auth.uid(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES common.users (id),
  updated_at        timestamptz,
  CONSTRAINT material_types_billing_type_by_category CHECK (
    (category = 'furnace' AND billing_type_code IS NOT NULL)
    OR (category = 'by_product' AND billing_type_code IS NULL)
  )
);

-- created_by is empty on these starting rows: they come from the agreed PRD list, not from a
-- person's entry in the app.
INSERT INTO material.material_types (code, name, billing_type_code, category, counts_as_usable, sort_order) VALUES
  ('AL_TENSE',      'Aluminium Tense',    'AL_SCRAP',    'furnace',    true,  10),
  ('COMPRESSOR',    'Compressor Scrap',   'AL_SCRAP',    'furnace',    true,  20),
  ('BIKE_WHEEL',    'Bike Wheel Scrap',   'AL_SCRAP',    'furnace',    true,  30),
  ('CAR_WHEEL',     'Car Wheel Scrap',    'AL_SCRAP',    'furnace',    true,  40),
  ('MIX_METAL',     'Mix Metal',          'AL_SCRAP',    'furnace',    true,  50),
  ('HIGH_ZINC',     'High Zinc Material', 'AL_SCRAP',    'furnace',    true,  60),
  ('CHOORA',        'Choora Material',    'AL_SCRAP',    'furnace',    true,  70),
  ('CORR_INGOT',    'Correction Ingots',  'AL_INGOT',    'furnace',    true,  80),
  ('SILICON',       'Silicon',            'CONSUMABLES', 'furnace',    false, 110),
  ('COPPER',        'Copper',             'CONSUMABLES', 'furnace',    false, 120),
  ('MAGNESIUM',     'Magnesium',          'CONSUMABLES', 'furnace',    false, 130),
  ('FLUX',          'Flux',               'CONSUMABLES', 'furnace',    false, 140),
  ('DEGASSER',      'Degasser',           'CONSUMABLES', 'furnace',    false, 150),
  ('IRON',          'Iron',               NULL,          'by_product', false, 210),
  ('PLASTIC_RUBBER','Plastic & Rubber',   NULL,          'by_product', false, 220),
  ('DUST_DIRT',     'Dust & Dirt',        NULL,          'by_product', false, 230)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. Parties (Material from) — starts empty; real list entered before go-live
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS material.parties (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES common.users (id) DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES common.users (id),
  updated_at timestamptz
);

-- ---------------------------------------------------------------------------
-- 7. Row-level security
--    Read: the three RM roles plus Plant Head and Owner (Furnace Supervisor/QA: no access).
--    Write: Owner only for now. Phase 1 adds the Plant Head-proposes / Owner-approves flow.
--    No delete for anyone: an unused entry is switched off (active = false).
-- ---------------------------------------------------------------------------

ALTER TABLE material.billing_types  ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.material_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE material.parties        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_types_select_rm ON material.billing_types;
CREATE POLICY billing_types_select_rm ON material.billing_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_supervisor', 'rm_store', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS material_types_select_rm ON material.material_types;
CREATE POLICY material_types_select_rm ON material.material_types FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_supervisor', 'rm_store', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS material_types_insert_owner ON material.material_types;
CREATE POLICY material_types_insert_owner ON material.material_types FOR INSERT TO authenticated
  WITH CHECK (material.has_role(ARRAY['admin_owner']));

DROP POLICY IF EXISTS material_types_update_owner ON material.material_types;
CREATE POLICY material_types_update_owner ON material.material_types FOR UPDATE TO authenticated
  USING (material.has_role(ARRAY['admin_owner']))
  WITH CHECK (material.has_role(ARRAY['admin_owner']));

DROP POLICY IF EXISTS parties_select_rm ON material.parties;
CREATE POLICY parties_select_rm ON material.parties FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_supervisor', 'rm_store', 'rm_iqc', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS parties_insert_owner ON material.parties;
CREATE POLICY parties_insert_owner ON material.parties FOR INSERT TO authenticated
  WITH CHECK (material.has_role(ARRAY['admin_owner']));

DROP POLICY IF EXISTS parties_update_owner ON material.parties;
CREATE POLICY parties_update_owner ON material.parties FOR UPDATE TO authenticated
  USING (material.has_role(ARRAY['admin_owner']))
  WITH CHECK (material.has_role(ARRAY['admin_owner']));

-- Table privileges: RLS above decides who actually gets rows. No DELETE grant at all.
GRANT SELECT ON material.billing_types TO authenticated;
GRANT SELECT, INSERT, UPDATE ON material.material_types TO authenticated;
GRANT SELECT, INSERT, UPDATE ON material.parties TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA material TO service_role;
