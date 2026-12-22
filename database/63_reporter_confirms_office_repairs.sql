-- Migration 63: the person who reported an office item confirms its repair
--
-- Plain-language summary (for the owner):
--   Office and building items: the person who reported it says "working" or sends it back. The Admin
--   can also do it, for when that person is away or has left. The Plant Manager no longer has to.
--   Plant machines: unchanged, Plant Manager or Admin.
--
-- One function is replaced. No record is changed. Safe to run more than once.

CREATE OR REPLACE FUNCTION common.maintenance_ticket_step(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key    uuid := (p ->> 'idempotency_key')::uuid;
  v_kind   text := p ->> 'kind';
  v_note   text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_ticket maintenance.tickets%ROWTYPE;
  v_status text;
  v_last   timestamptz;
  v_office boolean;
BEGIN
  IF v_kind IN ('started', 'fixed') THEN
    PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can start or finish a repair');
  ELSIF v_kind = 'cancelled' THEN
    PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can cancel a ticket');
  ELSIF v_kind NOT IN ('verified', 'sent_back') THEN
    RAISE EXCEPTION 'Unknown step';
  END IF;
  IF v_key IS NULL THEN RAISE EXCEPTION 'The step is incomplete'; END IF;

  SELECT * INTO v_ticket FROM maintenance.tickets WHERE idempotency_key = (p ->> 'ticket_key')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_kind IN ('verified', 'sent_back') THEN
    -- Plant machine: Plant Head or Owner. Office item: whoever reported it, or the Owner if they are away.
    SELECT y.facility INTO v_office FROM maintenance.machines m JOIN maintenance.machine_types y ON y.code = m.type_code WHERE m.code = v_ticket.machine_code;
    IF NOT v_office THEN
      PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can confirm a plant machine');
    ELSIF v_ticket.reported_by = auth.uid() THEN
      PERFORM maintenance.require_role(ARRAY['supervisor', 'qa', 'fg_dispatch', 'rm_gate', 'rm_iqc', 'rm_office', 'maintenance', 'plant_head', 'admin_owner'], 'This login cannot confirm a repair');
    ELSE
      PERFORM maintenance.require_role(ARRAY['admin_owner'], 'Only the person who reported it, or the Admin, can confirm this repair');
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM maintenance.ticket_events WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF v_note IS NULL AND v_kind = 'fixed' THEN RAISE EXCEPTION 'Write what work was done'; END IF;
  IF v_note IS NULL AND v_kind IN ('sent_back', 'cancelled') THEN RAISE EXCEPTION 'Write the reason'; END IF;

  v_status := maintenance.ticket_status(v_ticket.id);
  IF NOT (CASE v_kind
    WHEN 'started'   THEN v_status = 'reported'
    WHEN 'fixed'     THEN v_status = 'started'
    WHEN 'verified'  THEN v_status = 'fixed'
    WHEN 'sent_back' THEN v_status = 'fixed'
    WHEN 'cancelled' THEN v_status IN ('reported', 'started', 'fixed')
  END) THEN
    RETURN 'stale';
  END IF;

  SELECT coalesce(max(done_at), v_ticket.reported_at) INTO v_last FROM maintenance.ticket_events WHERE ticket_id = v_ticket.id;
  INSERT INTO maintenance.ticket_events (idempotency_key, ticket_id, kind, note, parts, done_by, done_at)
  VALUES (v_key, v_ticket.id, v_kind, v_note, nullif(btrim(coalesce(p ->> 'parts', '')), ''), auth.uid(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), v_last));
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION common.maintenance_ticket_step(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION common.maintenance_ticket_step(jsonb) TO authenticated;
