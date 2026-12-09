-- Migration 40: Raw Material app — Phase 1: approvals for the lists
--
-- Plain-language summary (for the owner):
--   * Changes to the Raw Material lists (parties and material types) now go through one
--     "change request" log:
--       - Plant Head proposes (add a party, add a material type, switch one on or off,
--         change whether an aluminium type counts as usable). It waits for Owner.
--       - Owner approves or rejects. On approval the change is made in the same step.
--       - Owner's own changes are applied at once, and are still written to the log.
--   * Nobody can change the lists directly any more, only through this log, so every change
--     has a who / when / why record. Nothing can be deleted.
--
-- Separation: only material.* objects. Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once.
--
-- Apply after: 39_raw_material_foundation.sql

-- ---------------------------------------------------------------------------
-- 1. The change request log
-- ---------------------------------------------------------------------------
--   target: party | material_type
--   action: add        payload {name} for party;
--                      payload {name, billing_type_code | null, category} for material_type
--           switch_off / switch_on   target_id = the row
--           set_usable              target_id = the row, payload {counts_as_usable}

CREATE TABLE IF NOT EXISTS material.list_change_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target        text NOT NULL CHECK (target IN ('party', 'material_type')),
  action        text NOT NULL CHECK (action IN ('add', 'switch_off', 'switch_on', 'set_usable')),
  target_id     uuid,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason        text,
  requested_by  uuid NOT NULL REFERENCES common.users (id),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by    uuid REFERENCES common.users (id),
  decided_at    timestamptz,
  decision_note text,
  CONSTRAINT list_change_requests_target_id_needed CHECK (
    (action = 'add' AND target_id IS NULL) OR (action <> 'add' AND target_id IS NOT NULL)
  ),
  CONSTRAINT list_change_requests_usable_only_for_types CHECK (
    action <> 'set_usable' OR target = 'material_type'
  )
);

CREATE INDEX IF NOT EXISTS list_change_requests_pending_idx
  ON material.list_change_requests (requested_at) WHERE status = 'pending';

ALTER TABLE material.list_change_requests ENABLE ROW LEVEL SECURITY;

-- Plant Head and Owner see the log. No direct insert/update/delete: everything goes through the
-- two functions below.
DROP POLICY IF EXISTS list_change_requests_select_office ON material.list_change_requests;
CREATE POLICY list_change_requests_select_office ON material.list_change_requests FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['plant_head', 'admin_owner']));

GRANT SELECT ON material.list_change_requests TO authenticated;
GRANT ALL ON material.list_change_requests TO service_role;

-- ---------------------------------------------------------------------------
-- 2. The lists can no longer be written directly (migration 39 let Owner write them)
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS material_types_insert_owner ON material.material_types;
DROP POLICY IF EXISTS material_types_update_owner ON material.material_types;
DROP POLICY IF EXISTS parties_insert_owner ON material.parties;
DROP POLICY IF EXISTS parties_update_owner ON material.parties;
REVOKE INSERT, UPDATE ON material.material_types FROM authenticated;
REVOKE INSERT, UPDATE ON material.parties FROM authenticated;

-- ---------------------------------------------------------------------------
-- 3. Applying one change (internal; called only by the two functions below)
-- ---------------------------------------------------------------------------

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
      -- Short internal code made from the name, e.g. "Car Wheel Scrap" -> CAR_WHEEL_SCRAP.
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
        -- Owner decision: every aluminium type counts as usable unless switched off later.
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
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM anon;
REVOKE ALL ON FUNCTION material.apply_list_change(uuid) FROM authenticated;

-- ---------------------------------------------------------------------------
-- 4. Propose a change (Plant Head: waits for Owner; Owner: applied at once)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION material.propose_list_change(
  p_target    text,
  p_action    text,
  p_target_id uuid,
  p_payload   jsonb,
  p_reason    text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id       uuid;
  v_is_owner boolean := material.has_role(ARRAY['admin_owner']);
BEGIN
  IF NOT (v_is_owner OR material.has_role(ARRAY['plant_head'])) THEN
    RAISE EXCEPTION 'Only Plant Head or Owner can change the Raw Material lists' USING ERRCODE = '42501';
  END IF;

  INSERT INTO material.list_change_requests (target, action, target_id, payload, reason, requested_by)
  VALUES (p_target, p_action, p_target_id, coalesce(p_payload, '{}'::jsonb), nullif(btrim(p_reason), ''), auth.uid())
  RETURNING id INTO v_id;

  IF v_is_owner THEN
    PERFORM material.apply_list_change(v_id);
    UPDATE material.list_change_requests
       SET status = 'approved', decided_by = auth.uid(), decided_at = now()
     WHERE id = v_id;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION material.propose_list_change(text, text, uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.propose_list_change(text, text, uuid, jsonb, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.propose_list_change(text, text, uuid, jsonb, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Owner decides a pending change
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION material.decide_list_change(p_request_id uuid, p_approve boolean, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT material.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only Owner can approve or reject list changes' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM material.list_change_requests WHERE id = p_request_id AND status = 'pending') THEN
    RAISE EXCEPTION 'This change has already been decided';
  END IF;

  IF p_approve THEN
    PERFORM material.apply_list_change(p_request_id);
  END IF;

  UPDATE material.list_change_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '')
   WHERE id = p_request_id;
END;
$$;

REVOKE ALL ON FUNCTION material.decide_list_change(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.decide_list_change(uuid, boolean, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.decide_list_change(uuid, boolean, text) TO authenticated;
