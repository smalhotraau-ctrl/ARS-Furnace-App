-- Migration 62: breakdown tickets for the whole company, and Maintenance can add machines
--
-- Plain-language summary (for the owner):
--   1. Every login can report a breakdown and see breakdown tickets (before: only Production
--      Supervisor, Maintenance, Plant Manager, Admin).
--   2. A new group "Office and building" with 9 common items (air conditioner, EPABX, computers...).
--      No daily check for these. A ticket can say where the item is.
--   3. Maintenance can add a machine at once. Taking a machine off the list and changing daily checks
--      stay with Plant Manager and Admin. A machine without a painted code gets the next free code.
--
-- Existing tickets, machines and checks are not changed. Nothing is deleted. Safe to run more than once.
-- Five functions of migration 60 are replaced; the rest of them stays as it was.

ALTER TABLE maintenance.machine_types ADD COLUMN IF NOT EXISTS facility boolean NOT NULL DEFAULT false;
ALTER TABLE maintenance.tickets ADD COLUMN IF NOT EXISTS place text;
-- The reporter's department at that moment (their login's role). Empty on older tickets.
ALTER TABLE maintenance.tickets ADD COLUMN IF NOT EXISTS reported_role text;
ALTER TABLE maintenance.list_change_requests ADD COLUMN IF NOT EXISTS by_maintenance boolean NOT NULL DEFAULT false;

INSERT INTO maintenance.machine_types (code, name, name_hi, sort_order, daily_check, facility) VALUES
  ('OTHER', 'Other machine', 'दूसरी मशीन', 130, false, false),
  ('OFFICE', 'Office and building', 'ऑफ़िस और बिल्डिंग', 140, false, true)
ON CONFLICT DO NOTHING;

INSERT INTO maintenance.machines (code, name, name_hi, type_code, sort_order) VALUES
  ('OFF-AC', 'Air conditioner', 'एयर कंडीशनर', 'OFFICE', 5010),
  ('OFF-TEL', 'EPABX / telephone', 'ईपीएबीएक्स / टेलीफ़ोन', 'OFFICE', 5020),
  ('OFF-PC', 'Computer / printer', 'कंप्यूटर / प्रिंटर', 'OFFICE', 5030),
  ('OFF-NET', 'Internet / Wi-Fi', 'इंटरनेट / वाई-फ़ाई', 'OFFICE', 5040),
  ('OFF-CCTV', 'CCTV camera', 'सीसीटीवी कैमरा', 'OFFICE', 5050),
  ('OFF-ELEC', 'Lights, fans, switches', 'लाइट, पंखे, स्विच', 'OFFICE', 5060),
  ('OFF-WATER', 'Water, plumbing, toilet', 'पानी, प्लंबिंग, टॉयलेट', 'OFFICE', 5070),
  ('OFF-BLDG', 'Door, furniture, building', 'दरवाज़ा, फ़र्नीचर, बिल्डिंग', 'OFFICE', 5080),
  ('OFF-ANY', 'Something else', 'कुछ और', 'OFFICE', 5900)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION maintenance.ticket_json(k maintenance.tickets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'key', k.idempotency_key, 'no', k.ticket_no, 'machine', k.machine_code, 'problem', k.problem,
    'stopped', k.stopped, 'safety', k.safety, 'big', k.big, 'fromCheck', k.from_check,
    'pointEn', p.label_en, 'pointHi', p.label_hi,
    'place', k.place, 'dept', k.reported_role, 'facility', y.facility,
    'by', maintenance.username(k.reported_by), 'at', k.reported_at, 'status', maintenance.ticket_status(k.id),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('key', e.idempotency_key, 'kind', e.kind, 'note', e.note,
                 'parts', e.parts, 'by', maintenance.username(e.done_by), 'at', e.done_at) ORDER BY e.seq)
                 FROM maintenance.ticket_events e WHERE e.ticket_id = k.id), '[]'::jsonb))
    FROM (SELECT 1) one LEFT JOIN maintenance.check_points p ON p.id = k.point_id
    JOIN maintenance.machines m ON m.code = k.machine_code JOIN maintenance.machine_types y ON y.code = m.type_code
$$;

CREATE OR REPLACE FUNCTION maintenance.apply_change(p_action text, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p ->> 'code', '')));
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_type text := btrim(coalesce(p ->> 'type_code', ''));
  v_en   text := btrim(coalesce(p ->> 'label_en', ''));
  v_old  maintenance.check_points%ROWTYPE;
  v_pre  text;
BEGIN
  IF p_action = 'add_machine' THEN
    IF v_name = '' THEN RAISE EXCEPTION 'A machine name is required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM maintenance.machine_types WHERE code = v_type) THEN
      RAISE EXCEPTION 'Choose the type of machine';
    END IF;
    -- No code painted on it: the next free number for this type, e.g. FL-04 after FL-03.
    IF v_code = '' THEN
      LOCK TABLE maintenance.machines IN SHARE ROW EXCLUSIVE MODE;
      v_pre := coalesce((SELECT split_part(code, '-', 1) FROM maintenance.machines WHERE type_code = v_type ORDER BY sort_order, code LIMIT 1), left(v_type, 3));
      v_code := v_pre || '-' || lpad((SELECT coalesce(max(substring(code FROM '-([0-9]{1,4})$')::int), 0) + 1 FROM maintenance.machines
                                       WHERE code ~ ('^' || v_pre || '-[0-9]{1,4}$'))::text, 2, '0');
    END IF;
    IF v_code !~ '^[A-Z0-9][A-Z0-9-]{1,14}$' THEN
      RAISE EXCEPTION 'The machine code needs 2 to 15 letters, numbers or dashes, like FL-04';
    END IF;
    IF EXISTS (SELECT 1 FROM maintenance.machines WHERE code = v_code OR lower(name) = lower(v_name)) THEN
      RAISE EXCEPTION 'A machine with this code or name is already in the list';
    END IF;
    INSERT INTO maintenance.machines (code, name, name_hi, type_code, sort_order, check_from)
    VALUES (v_code, v_name, coalesce(nullif(btrim(coalesce(p ->> 'name_hi', '')), ''), v_name), v_type,
            (SELECT coalesce(max(sort_order), 0) + 10 FROM maintenance.machines), maintenance.today());

  ELSIF p_action IN ('machine_off', 'machine_on') THEN
    UPDATE maintenance.machines
       SET active = (p_action = 'machine_on'),
           check_from = CASE WHEN p_action = 'machine_on' THEN maintenance.today() ELSE check_from END
     WHERE code = v_code AND active <> (p_action = 'machine_on');
    IF NOT FOUND THEN RAISE EXCEPTION 'This machine is not in the list, or is already changed'; END IF;

  ELSIF p_action = 'add_point' THEN
    IF v_en = '' THEN RAISE EXCEPTION 'Write what to check'; END IF;
    IF NOT EXISTS (SELECT 1 FROM maintenance.machine_types WHERE code = v_type AND daily_check) THEN
      RAISE EXCEPTION 'This type of machine has no daily check yet';
    END IF;
    INSERT INTO maintenance.check_points (type_code, sort_order, label_en, label_hi, safety)
    VALUES (v_type, (SELECT coalesce(max(sort_order), 0) + 10 FROM maintenance.check_points WHERE type_code = v_type),
            v_en, coalesce(nullif(btrim(coalesce(p ->> 'label_hi', '')), ''), v_en), coalesce((p ->> 'safety')::boolean, false));

  ELSE
    UPDATE maintenance.check_points SET active = false
     WHERE id = (p ->> 'point_id')::uuid AND active RETURNING * INTO v_old;
    IF NOT FOUND THEN RAISE EXCEPTION 'This check point is not in the list, or is already changed'; END IF;
    IF p_action = 'edit_point' THEN
      IF v_en = '' THEN RAISE EXCEPTION 'Write what to check'; END IF;
      INSERT INTO maintenance.check_points (type_code, sort_order, label_en, label_hi, safety)
      VALUES (v_old.type_code, v_old.sort_order, v_en,
              coalesce(nullif(btrim(coalesce(p ->> 'label_hi', '')), ''), v_en), coalesce((p ->> 'safety')::boolean, false));
    ELSIF NOT EXISTS (SELECT 1 FROM maintenance.check_points WHERE type_code = v_old.type_code AND active) THEN
      RAISE EXCEPTION 'A machine needs at least one check point';
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role  text;
  v_today date := maintenance.today();
  v_full  boolean;
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance', 'supervisor', 'qa', 'fg_dispatch', 'rm_gate', 'rm_iqc', 'rm_office', 'plant_head', 'admin_owner'], 'This login cannot open Maintenance');
  SELECT role INTO v_role FROM common.users WHERE id = auth.uid();
  v_full := v_role IN ('maintenance', 'plant_head', 'admin_owner');
  RETURN jsonb_build_object(
    'today', v_today,
    'firstCheck', (SELECT min(check_date) FROM maintenance.check_runs),
    'types', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'nameHi', name_hi, 'daily', daily_check, 'facility', facility) ORDER BY sort_order, name) FROM maintenance.machine_types),
    'machines', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'nameHi', name_hi, 'type', type_code, 'active', active, 'checkFrom', check_from) ORDER BY sort_order, code) FROM maintenance.machines),
    'points', CASE WHEN NOT v_full THEN '[]'::jsonb ELSE
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'type', type_code, 'en', label_en, 'hi', label_hi, 'safety', safety) ORDER BY type_code, sort_order, created_at) FROM maintenance.check_points WHERE active) END,
    'runs', CASE WHEN NOT v_full THEN '[]'::jsonb ELSE coalesce(
      (SELECT jsonb_agg(maintenance.run_json(r) ORDER BY r.check_date DESC, r.filled_at DESC) FROM maintenance.check_runs r WHERE r.check_date >= v_today - 8), '[]'::jsonb) END,
    'tickets', coalesce(
      (SELECT jsonb_agg(maintenance.ticket_json(k) ORDER BY k.ticket_no DESC) FROM maintenance.tickets k
        WHERE k.reported_at > now() - interval '30 days' OR maintenance.ticket_status(k.id) NOT IN ('verified', 'cancelled')), '[]'::jsonb),
    'closedDays', coalesce((SELECT jsonb_agg(day) FROM maintenance.closed_days WHERE closed AND day >= v_today - 8), '[]'::jsonb),
    'requests', CASE WHEN v_role IN ('plant_head', 'admin_owner') THEN coalesce(
      (SELECT jsonb_agg(jsonb_build_object('id', q.id, 'action', q.action, 'payload', q.payload ||
                jsonb_build_object('old_en', p.label_en, 'old_hi', p.label_hi, 'point_type', p.type_code), 'status', q.status,
                'by', maintenance.username(q.requested_by), 'at', q.requested_at, 'byMaintenance', q.by_maintenance) ORDER BY q.requested_at DESC)
         FROM maintenance.list_change_requests q
         LEFT JOIN maintenance.check_points p ON p.id = (q.payload ->> 'point_id')::uuid
        WHERE q.status = 'pending' OR q.decided_at > now() - interval '14 days'), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_report_breakdown(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key  uuid := (p ->> 'idempotency_key')::uuid;
  v_text text := btrim(coalesce(p ->> 'problem', ''));
BEGIN
  PERFORM maintenance.require_role(ARRAY['supervisor', 'qa', 'fg_dispatch', 'rm_gate', 'rm_iqc', 'rm_office', 'maintenance', 'plant_head', 'admin_owner'], 'This login cannot report a breakdown');
  IF v_key IS NULL OR v_text = '' OR (p ->> 'stopped') IS NULL THEN RAISE EXCEPTION 'Choose the machine, say if it is stopped, and write what is wrong'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.tickets WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF NOT EXISTS (SELECT 1 FROM maintenance.machines WHERE code = p ->> 'machine_code') THEN
    RAISE EXCEPTION 'This machine is not in the list';
  END IF;
  INSERT INTO maintenance.tickets (idempotency_key, machine_code, problem, stopped, big, place, reported_role, reported_by, reported_at)
  VALUES (v_key, p ->> 'machine_code', v_text, (p ->> 'stopped')::boolean, coalesce((p ->> 'big')::boolean, false),
          nullif(btrim(coalesce(p ->> 'place', '')), ''), (SELECT role FROM common.users WHERE id = auth.uid()), auth.uid(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days'))
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_change_list(p_action text, p_payload jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := EXISTS (SELECT 1 FROM common.users WHERE id = auth.uid() AND active AND role = 'admin_owner');
  -- Maintenance adds a machine at once (owner decision, 22 Dec 2026). Everything else about the list
  -- stays with Plant Head and Owner.
  v_maint boolean := EXISTS (SELECT 1 FROM common.users WHERE id = auth.uid() AND active AND role = 'maintenance') AND p_action = 'add_machine';
  v_now   boolean := v_owner OR v_maint;
BEGIN
  IF NOT v_maint THEN
    PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can change the machine list');
  END IF;
  IF v_now THEN
    PERFORM maintenance.apply_change(p_action, p_payload);
  ELSIF EXISTS (SELECT 1 FROM maintenance.list_change_requests WHERE status = 'pending' AND action = p_action AND payload = p_payload) THEN
    RAISE EXCEPTION 'This change is already waiting for the Owner';
  END IF;
  INSERT INTO maintenance.list_change_requests (action, payload, by_maintenance, status, requested_by, decided_by, decided_at)
  VALUES (p_action, p_payload, v_maint, CASE WHEN v_now THEN 'approved' ELSE 'pending' END, auth.uid(),
          CASE WHEN v_now THEN auth.uid() END, CASE WHEN v_now THEN now() END);
  RETURN CASE WHEN v_now THEN 'applied' ELSE 'waiting' END;
END;
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'maintenance' OR (n.nspname = 'common' AND p.proname LIKE 'maintenance\_%') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.f);
    IF r.nspname = 'common' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.f); END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
