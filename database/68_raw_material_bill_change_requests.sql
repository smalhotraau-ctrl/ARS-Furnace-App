-- Migration 68: Raw Material — change a verified bill, with Admin approval
--
-- Plain-language summary (owner decision, 26 Dec 2026):
--   * Once Commercial has verified a bill it stays locked, as before.
--   * If a mistake is found later, Commercial (or the Plant Manager) can REQUEST a change:
--     the new values plus a reason. Nothing changes in the bill yet.
--   * The Admin sees the request (old value → new value, who asked, why) and approves or
--     rejects it. Only on approval are the changes applied, each one logged old → new in the
--     bill's correction history, exactly like an office correction.
--   * One open request per bill at a time. Requests are never deleted; rejected ones are kept.
--   * The Admin can still correct a verified bill directly, as today.
--
-- Separation: only material.* objects. Nothing reads, writes or links to furnace.*.
-- Safe to run more than once.
-- Apply after: 67_maintenance_stock.sql (independent of it)

CREATE TABLE IF NOT EXISTS material.bill_change_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inward_entry_id uuid NOT NULL REFERENCES material.inward_entries (id),
  changes         jsonb NOT NULL,
  reason          text NOT NULL CHECK (btrim(reason) <> ''),
  requested_by    uuid NOT NULL REFERENCES common.users (id),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by      uuid REFERENCES common.users (id),
  decided_at      timestamptz,
  decision_note   text
);

CREATE UNIQUE INDEX IF NOT EXISTS bill_change_requests_one_open
  ON material.bill_change_requests (inward_entry_id) WHERE status = 'pending';

ALTER TABLE material.bill_change_requests ENABLE ROW LEVEL SECURITY;

-- Read: the people who ask and the Admin who decides. Writes only through the two routines below.
DROP POLICY IF EXISTS bill_change_requests_select ON material.bill_change_requests;
CREATE POLICY bill_change_requests_select ON material.bill_change_requests FOR SELECT TO authenticated
  USING (material.has_role(ARRAY['rm_office', 'plant_head', 'admin_owner']));

GRANT SELECT ON material.bill_change_requests TO authenticated;
GRANT ALL ON material.bill_change_requests TO service_role;

-- Commercial / Plant Manager ask for a change to a VERIFIED bill.
CREATE OR REPLACE FUNCTION material.request_bill_change(p_entry_id uuid, p_changes jsonb, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  e material.inward_entries%ROWTYPE;
BEGIN
  IF NOT material.has_role(ARRAY['rm_office', 'plant_head', 'admin_owner']) THEN
    RAISE EXCEPTION 'Only Commercial or the Plant Manager can ask for a change' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO e FROM material.inward_entries WHERE id = p_entry_id;
  IF NOT FOUND OR e.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Bill not found, or removed';
  END IF;
  IF e.verified_at IS NULL THEN
    RAISE EXCEPTION 'This bill is not verified yet: correct it directly on the Commercial check screen';
  END IF;
  IF nullif(btrim(coalesce(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Give a short reason for the change';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' OR p_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Nothing was changed';
  END IF;
  IF EXISTS (SELECT 1 FROM material.bill_change_requests WHERE inward_entry_id = p_entry_id AND status = 'pending') THEN
    RAISE EXCEPTION 'A change for this bill is already waiting for Admin approval';
  END IF;
  INSERT INTO material.bill_change_requests (inward_entry_id, changes, reason, requested_by)
  VALUES (p_entry_id, p_changes, btrim(p_reason), auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION material.request_bill_change(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.request_bill_change(uuid, jsonb, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.request_bill_change(uuid, jsonb, text) TO authenticated;

-- Admin approves (changes applied and logged) or rejects (nothing changes).
CREATE OR REPLACE FUNCTION material.decide_bill_change(p_request_id uuid, p_approve boolean, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r   material.bill_change_requests%ROWTYPE;
  v_n int;
BEGIN
  IF NOT material.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only the Admin can approve a change to a verified bill' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM material.bill_change_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RAISE EXCEPTION 'This request was already decided';
  END IF;
  IF p_approve THEN
    IF EXISTS (SELECT 1 FROM material.inward_entries WHERE id = r.inward_entry_id AND removed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'This bill was removed';
    END IF;
    v_n := material.apply_bill_changes(r.inward_entry_id, r.changes, r.reason || ' (asked by '
             || coalesce((SELECT username FROM common.users WHERE id = r.requested_by), 'Commercial')
             || ', approved by Admin)');
    IF v_n = 0 THEN
      RAISE EXCEPTION 'The bill already has these values: nothing to change. Reject the request instead.';
    END IF;
  END IF;
  UPDATE material.bill_change_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   WHERE id = r.id;
END;
$$;

REVOKE ALL ON FUNCTION material.decide_bill_change(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION material.decide_bill_change(uuid, boolean, text) FROM anon;
GRANT EXECUTE ON FUNCTION material.decide_bill_change(uuid, boolean, text) TO authenticated;
