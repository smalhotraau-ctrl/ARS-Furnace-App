-- Migration 61: returnable gate passes and warranties (Maintenance app)
--
-- Plain-language summary (for the owner):
--   1. New lists inside the separate "maintenance" section: gate passes, their items, their steps,
--      warranties, and the company details printed on a pass.
--   2. A private photo store for gate pass and warranty photos.
--   3. New functions the app calls. The Gate Entry login may now see gate passes (nothing else of
--      Maintenance): this is the one agreed link between the Raw Material and Maintenance apps.
--
-- Who does what (owner decision, 22 Dec 2026). On screen: Plant Head = Plant Manager, Owner = Admin,
-- Gate Entry = Security & Gate.
--   Maintenance fills the pass, checks the item when it is back, and enters warranties.
--   Plant Head OR Owner approves. Gate Entry lets it out (only if approved) and takes it back.
--
-- No existing table, function or record is changed. Nothing is deleted. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Tables (closed to every login, like the rest of this section)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS maintenance.company (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  name     text NOT NULL,
  address  text,
  gstin    text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  phone    text
);
-- The address and GST number are entered in the app (or directly in the database), never in this
-- file: the project's code is readable by others.
INSERT INTO maintenance.company (name) VALUES ('Auto Recycling Systems Limited')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS maintenance.gate_passes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  pass_no         int  NOT NULL UNIQUE GENERATED ALWAYS AS IDENTITY,
  ticket_id       uuid REFERENCES maintenance.tickets (id),
  machine_code    text REFERENCES maintenance.machines (code),
  fault           text NOT NULL,
  vendor          text NOT NULL,
  vendor_phone    text,
  due_date        date NOT NULL,
  value_rs        numeric(12, 2) CHECK (value_rs >= 0),
  challan_no      text,
  photo_path      text NOT NULL,
  created_by      uuid NOT NULL REFERENCES common.users (id),
  created_at      timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gate_passes_ticket_idx ON maintenance.gate_passes (ticket_id);
CREATE INDEX IF NOT EXISTS gate_passes_machine_idx ON maintenance.gate_passes (machine_code);

CREATE TABLE IF NOT EXISTS maintenance.gate_pass_items (
  pass_id   uuid NOT NULL REFERENCES maintenance.gate_passes (id),
  line_no   int  NOT NULL,
  name      text NOT NULL,
  serial_no text,
  qty       int  NOT NULL CHECK (qty > 0),
  PRIMARY KEY (pass_id, line_no)
);

-- Steps are only ever added. A pass's status is worked out from its latest step.
CREATE TABLE IF NOT EXISTS maintenance.gate_pass_events (
  seq             bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  idempotency_key uuid NOT NULL UNIQUE,
  pass_id         uuid NOT NULL REFERENCES maintenance.gate_passes (id),
  kind            text NOT NULL CHECK (kind IN ('approved', 'rejected', 'cancelled', 'went_out', 'stopped', 'came_back', 'checked')),
  note            text,
  vehicle         text,
  person          text,
  photo_path      text,
  bill_photo_path text,
  repaired        boolean,
  cost_rs         numeric(12, 2) CHECK (cost_rs >= 0),
  done_by         uuid NOT NULL REFERENCES common.users (id),
  done_at         timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('rejected', 'cancelled', 'stopped') OR note IS NOT NULL),
  CHECK (kind <> 'went_out' OR (photo_path IS NOT NULL AND coalesce(vehicle, person) IS NOT NULL)),
  CHECK (kind <> 'came_back' OR photo_path IS NOT NULL),
  CHECK (kind <> 'checked' OR (repaired AND cost_rs IS NOT NULL) OR (NOT repaired AND note IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS gate_pass_events_pass_idx ON maintenance.gate_pass_events (pass_id, seq);
-- Whatever the app does: one trip out per pass, one final check per pass.
CREATE UNIQUE INDEX IF NOT EXISTS gate_pass_one_trip ON maintenance.gate_pass_events (pass_id) WHERE kind = 'went_out';
CREATE UNIQUE INDEX IF NOT EXISTS gate_pass_one_check ON maintenance.gate_pass_events (pass_id) WHERE kind = 'checked';

CREATE TABLE IF NOT EXISTS maintenance.gate_pass_returns (
  event_seq bigint NOT NULL REFERENCES maintenance.gate_pass_events (seq),
  pass_id   uuid   NOT NULL,
  line_no   int    NOT NULL,
  qty       int    NOT NULL CHECK (qty > 0),
  PRIMARY KEY (event_seq, line_no),
  FOREIGN KEY (pass_id, line_no) REFERENCES maintenance.gate_pass_items (pass_id, line_no)
);
CREATE INDEX IF NOT EXISTS gate_pass_returns_pass_idx ON maintenance.gate_pass_returns (pass_id, line_no);

CREATE TABLE IF NOT EXISTS maintenance.warranties (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  machine_code    text REFERENCES maintenance.machines (code),
  item            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('new', 'repair')),
  vendor          text NOT NULL,
  vendor_phone    text,
  covers          text,
  starts_on       date NOT NULL,
  months          int  NOT NULL CHECK (months BETWEEN 1 AND 240),
  ends_on         date NOT NULL,
  photo_path      text,
  pass_id         uuid UNIQUE REFERENCES maintenance.gate_passes (id),
  added_by        uuid NOT NULL REFERENCES common.users (id),
  added_at        timestamptz NOT NULL DEFAULT now(),
  -- Entered by mistake: taken off the list, but the record and the reason stay.
  removed_by      uuid REFERENCES common.users (id),
  removed_at      timestamptz,
  removed_reason  text,
  CHECK ((removed_at IS NULL) = (removed_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS warranties_machine_idx ON maintenance.warranties (machine_code);

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'maintenance' LOOP
    EXECUTE format('ALTER TABLE maintenance.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('REVOKE ALL ON maintenance.%I FROM PUBLIC, anon, authenticated', r.tablename);
    EXECUTE format('GRANT SELECT ON maintenance.%I TO service_role', r.tablename);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (not callable by any login)
-- ---------------------------------------------------------------------------

-- waiting, approved, rejected, cancelled, stopped, out, back (all of it is back), closed
CREATE OR REPLACE FUNCTION maintenance.pass_status(p_pass uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE coalesce((SELECT kind FROM maintenance.gate_pass_events WHERE pass_id = p_pass ORDER BY seq DESC LIMIT 1), 'waiting')
    WHEN 'went_out' THEN 'out'
    WHEN 'checked' THEN 'closed'
    WHEN 'came_back' THEN CASE WHEN EXISTS (
        SELECT 1 FROM maintenance.gate_pass_items i WHERE i.pass_id = p_pass
           AND i.qty > coalesce((SELECT sum(r.qty) FROM maintenance.gate_pass_returns r WHERE r.pass_id = i.pass_id AND r.line_no = i.line_no), 0))
      THEN 'out' ELSE 'back' END
    WHEN 'waiting' THEN 'waiting'
    ELSE (SELECT kind FROM maintenance.gate_pass_events WHERE pass_id = p_pass ORDER BY seq DESC LIMIT 1)
  END
$$;

CREATE OR REPLACE FUNCTION maintenance.pass_json(g maintenance.gate_passes, p_costs boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'key', g.idempotency_key, 'no', g.pass_no, 'machine', g.machine_code, 'fault', g.fault,
    'ticketKey', (SELECT idempotency_key FROM maintenance.tickets WHERE id = g.ticket_id),
    'ticketNo', (SELECT ticket_no FROM maintenance.tickets WHERE id = g.ticket_id),
    'vendor', g.vendor, 'vendorPhone', g.vendor_phone, 'due', g.due_date, 'value', g.value_rs, 'challan', g.challan_no,
    'photo', g.photo_path, 'by', maintenance.username(g.created_by), 'at', g.created_at, 'status', maintenance.pass_status(g.id),
    'items', (SELECT jsonb_agg(jsonb_build_object('line', i.line_no, 'name', i.name, 'serial', i.serial_no, 'qty', i.qty,
                'back', coalesce((SELECT sum(r.qty) FROM maintenance.gate_pass_returns r WHERE r.pass_id = i.pass_id AND r.line_no = i.line_no), 0)) ORDER BY i.line_no)
                FROM maintenance.gate_pass_items i WHERE i.pass_id = g.id),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('key', e.idempotency_key, 'kind', e.kind, 'note', e.note, 'vehicle', e.vehicle,
                'person', e.person, 'photo', e.photo_path, 'billPhoto', e.bill_photo_path, 'repaired', e.repaired,
                'cost', CASE WHEN p_costs THEN e.cost_rs END, 'qty', (SELECT sum(r.qty) FROM maintenance.gate_pass_returns r WHERE r.event_seq = e.seq),
                'by', maintenance.username(e.done_by), 'at', e.done_at) ORDER BY e.seq)
                FROM maintenance.gate_pass_events e WHERE e.pass_id = g.id), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION maintenance.warranty_json(w maintenance.warranties) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('key', w.idempotency_key, 'machine', w.machine_code, 'item', w.item, 'kind', w.kind, 'vendor', w.vendor,
    'vendorPhone', w.vendor_phone, 'covers', w.covers, 'starts', w.starts_on, 'months', w.months, 'ends', w.ends_on, 'photo', w.photo_path,
    'passNo', (SELECT pass_no FROM maintenance.gate_passes WHERE id = w.pass_id), 'by', maintenance.username(w.added_by), 'at', w.added_at)
$$;

-- Used by the Add a warranty screen and by the check of a returned item.
CREATE OR REPLACE FUNCTION maintenance.insert_warranty(p_key uuid, w jsonb, p_machine text, p_item text, p_kind text, p_vendor text, p_phone text, p_pass uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_start  date := (w ->> 'starts')::date;
  v_months int := (w ->> 'months')::int;
BEGIN
  IF p_item = '' OR p_vendor = '' THEN RAISE EXCEPTION 'Write the item and the vendor'; END IF;
  IF v_start IS NULL OR v_start NOT BETWEEN maintenance.today() - 7300 AND maintenance.today() + 366 THEN RAISE EXCEPTION 'Check the warranty start date'; END IF;
  IF v_months IS NULL OR v_months NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'Write the warranty in months, 1 to 240'; END IF;
  INSERT INTO maintenance.warranties (idempotency_key, machine_code, item, kind, vendor, vendor_phone, covers, starts_on, months, ends_on, photo_path, pass_id, added_by)
  VALUES (p_key, p_machine, p_item, p_kind, p_vendor, p_phone, nullif(btrim(coalesce(w ->> 'covers', '')), ''), v_start, v_months,
          (v_start + make_interval(months => v_months))::date, nullif(w ->> 'photo', ''), p_pass, auth.uid());
END;
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'maintenance' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. What the app may call
-- ---------------------------------------------------------------------------

-- Open passes, plus those of the last 90 days. The gate gets no repair cost and no warranties.
CREATE OR REPLACE FUNCTION common.maintenance_pass_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_gate boolean;
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance', 'rm_gate', 'plant_head', 'admin_owner'], 'This login cannot open gate passes');
  v_gate := EXISTS (SELECT 1 FROM common.users WHERE id = auth.uid() AND role = 'rm_gate');
  RETURN jsonb_build_object(
    'today', maintenance.today(),
    'company', (SELECT jsonb_build_object('name', name, 'address', address, 'gstin', gstin, 'phone', phone) FROM maintenance.company),
    'machines', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'nameHi', name_hi) ORDER BY sort_order, code) FROM maintenance.machines),
    'passes', coalesce((SELECT jsonb_agg(maintenance.pass_json(g, NOT v_gate) ORDER BY g.pass_no DESC) FROM maintenance.gate_passes g
      WHERE g.created_at > now() - interval '90 days' OR maintenance.pass_status(g.id) NOT IN ('rejected', 'cancelled', 'closed')), '[]'::jsonb),
    'warranties', CASE WHEN v_gate THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(maintenance.warranty_json(w) ORDER BY w.ends_on, w.item)
      FROM maintenance.warranties w WHERE w.removed_at IS NULL AND w.ends_on >= maintenance.today() - 90), '[]'::jsonb) END,
    'vendors', CASE WHEN v_gate THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('name', v.name, 'phone', v.phone) ORDER BY v.name)
      FROM (SELECT DISTINCT ON (lower(x.name)) x.name, x.phone FROM (
              SELECT vendor AS name, vendor_phone AS phone, saved_at AS at FROM maintenance.gate_passes
              UNION ALL SELECT vendor, vendor_phone, added_at FROM maintenance.warranties WHERE removed_at IS NULL) x
             ORDER BY lower(x.name), (x.phone IS NULL), x.at DESC) v), '[]'::jsonb) END);
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_pass_create(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key     uuid := (p ->> 'idempotency_key')::uuid;
  v_at      timestamptz := greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days');
  v_fault   text := btrim(coalesce(p ->> 'fault', ''));
  v_vendor  text := btrim(coalesce(p ->> 'vendor', ''));
  v_ticket  maintenance.tickets%ROWTYPE;
  v_machine text := nullif(p ->> 'machine_code', '');
  v_pass    uuid;
  v_items   int;
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can make a gate pass');
  IF v_key IS NULL OR v_fault = '' OR v_vendor = '' OR (p ->> 'due') IS NULL THEN RAISE EXCEPTION 'Fill the item, what must be repaired, the vendor and the return date'; END IF;
  IF nullif(p ->> 'photo', '') IS NULL THEN RAISE EXCEPTION 'Take a photo of the item'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.gate_passes WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF (p ->> 'due')::date < (v_at AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The return date cannot be in the past'; END IF;
  IF nullif(p ->> 'ticket_key', '') IS NOT NULL THEN
    SELECT * INTO v_ticket FROM maintenance.tickets WHERE idempotency_key = (p ->> 'ticket_key')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
    v_machine := v_ticket.machine_code;
  ELSIF v_machine IS NOT NULL AND NOT EXISTS (SELECT 1 FROM maintenance.machines WHERE code = v_machine) THEN
    RAISE EXCEPTION 'This machine is not in the list';
  END IF;
  INSERT INTO maintenance.gate_passes (idempotency_key, ticket_id, machine_code, fault, vendor, vendor_phone, due_date, value_rs, challan_no, photo_path, created_by, created_at)
  VALUES (v_key, v_ticket.id, v_machine, v_fault, v_vendor, nullif(btrim(coalesce(p ->> 'vendor_phone', '')), ''), (p ->> 'due')::date,
          (p ->> 'value')::numeric, nullif(btrim(coalesce(p ->> 'challan', '')), ''), p ->> 'photo', auth.uid(), v_at)
  ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_pass;
  IF v_pass IS NULL THEN RETURN 'saved'; END IF;
  INSERT INTO maintenance.gate_pass_items (pass_id, line_no, name, serial_no, qty)
  SELECT v_pass, x.n, btrim(x.i ->> 'name'), nullif(btrim(coalesce(x.i ->> 'serial', '')), ''), (x.i ->> 'qty')::int
    FROM jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) WITH ORDINALITY AS x (i, n) WHERE btrim(coalesce(x.i ->> 'name', '')) <> '';
  GET DIAGNOSTICS v_items = ROW_COUNT;
  IF v_items = 0 OR v_items <> jsonb_array_length(p -> 'items') THEN RAISE EXCEPTION 'Write the name of every item'; END IF;
  RETURN 'saved';
END;
$$;

-- One step on a pass. 'stale' = the pass has moved on meanwhile, nothing saved.
CREATE OR REPLACE FUNCTION common.maintenance_pass_step(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key    uuid := (p ->> 'idempotency_key')::uuid;
  v_kind   text := p ->> 'kind';
  v_note   text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_truck  text := nullif(upper(btrim(coalesce(p ->> 'vehicle', ''))), '');
  v_person text := nullif(btrim(coalesce(p ->> 'person', '')), '');
  v_photo  text := nullif(p ->> 'photo', '');
  v_bill   text := nullif(p ->> 'bill_photo', '');
  v_fixed  boolean := (p ->> 'repaired')::boolean;
  v_pass   maintenance.gate_passes%ROWTYPE;
  v_status text;
  v_last   timestamptz;
  v_seq    bigint;
  r        jsonb;
  v_left   int;
BEGIN
  CASE v_kind
    WHEN 'approved', 'rejected' THEN PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can approve a gate pass');
    WHEN 'cancelled' THEN PERFORM maintenance.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot cancel a gate pass');
    WHEN 'went_out', 'stopped', 'came_back' THEN PERFORM maintenance.require_role(ARRAY['rm_gate'], 'Only Security & Gate can do this');
    WHEN 'checked' THEN PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can check a returned item');
    ELSE RAISE EXCEPTION 'Unknown step';
  END CASE;
  IF v_key IS NULL THEN RAISE EXCEPTION 'The step is incomplete'; END IF;

  -- One change at a time per pass.
  SELECT * INTO v_pass FROM maintenance.gate_passes WHERE idempotency_key = (p ->> 'pass_key')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gate pass not found'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.gate_pass_events WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;

  v_status := maintenance.pass_status(v_pass.id);
  IF NOT (CASE v_kind
    WHEN 'approved'  THEN v_status IN ('waiting', 'stopped')
    WHEN 'rejected'  THEN v_status IN ('waiting', 'stopped')
    WHEN 'cancelled' THEN v_status IN ('waiting', 'approved', 'stopped')
    WHEN 'went_out'  THEN v_status = 'approved'
    WHEN 'stopped'   THEN v_status = 'approved'
    WHEN 'came_back' THEN v_status = 'out'
    WHEN 'checked'   THEN v_status = 'back'
  END) THEN
    RETURN 'stale';
  END IF;

  IF v_kind IN ('rejected', 'cancelled', 'stopped') AND v_note IS NULL THEN RAISE EXCEPTION 'Write the reason'; END IF;
  IF v_kind = 'went_out' AND coalesce(v_truck, v_person) IS NULL THEN RAISE EXCEPTION 'Write the vehicle number or who is taking it'; END IF;
  IF v_kind IN ('went_out', 'came_back') AND v_photo IS NULL THEN RAISE EXCEPTION 'Take a photo of the item'; END IF;
  IF v_kind = 'came_back' AND v_bill IS NULL AND NOT coalesce((p ->> 'no_bill')::boolean, false) THEN RAISE EXCEPTION 'Add the bill photo, or mark that no bill came'; END IF;
  IF v_kind = 'checked' AND v_fixed IS NULL THEN RAISE EXCEPTION 'Say if the item is repaired'; END IF;
  IF v_kind = 'checked' AND v_fixed AND (p ->> 'cost') IS NULL THEN RAISE EXCEPTION 'Write the repair cost, 0 if free'; END IF;
  IF v_kind = 'checked' AND NOT v_fixed AND v_note IS NULL THEN RAISE EXCEPTION 'Write what is still wrong'; END IF;

  SELECT coalesce(max(done_at), v_pass.created_at) INTO v_last FROM maintenance.gate_pass_events WHERE pass_id = v_pass.id;
  INSERT INTO maintenance.gate_pass_events (idempotency_key, pass_id, kind, note, vehicle, person, photo_path, bill_photo_path, repaired, cost_rs, done_by, done_at)
  VALUES (v_key, v_pass.id, v_kind, v_note, CASE WHEN v_kind = 'went_out' THEN v_truck END, CASE WHEN v_kind = 'went_out' THEN v_person END,
          CASE WHEN v_kind IN ('went_out', 'came_back') THEN v_photo END, CASE WHEN v_kind = 'came_back' THEN v_bill END,
          CASE WHEN v_kind = 'checked' THEN v_fixed END, CASE WHEN v_kind = 'checked' AND v_fixed THEN (p ->> 'cost')::numeric END, auth.uid(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), v_last))
  RETURNING seq INTO v_seq;

  IF v_kind = 'came_back' THEN
    FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'returned', '[]'::jsonb)) LOOP
      CONTINUE WHEN coalesce((r ->> 'qty')::int, 0) = 0;
      SELECT i.qty - coalesce((SELECT sum(b.qty) FROM maintenance.gate_pass_returns b WHERE b.pass_id = i.pass_id AND b.line_no = i.line_no), 0)
        INTO v_left FROM maintenance.gate_pass_items i WHERE i.pass_id = v_pass.id AND i.line_no = (r ->> 'line')::int;
      IF v_left IS NULL OR (r ->> 'qty')::int > v_left THEN RAISE EXCEPTION 'More items than went out. Check the count.'; END IF;
      INSERT INTO maintenance.gate_pass_returns (event_seq, pass_id, line_no, qty) VALUES (v_seq, v_pass.id, (r ->> 'line')::int, (r ->> 'qty')::int);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM maintenance.gate_pass_returns WHERE event_seq = v_seq) THEN RAISE EXCEPTION 'Write how many came back'; END IF;
  ELSIF v_kind = 'checked' AND v_fixed AND jsonb_typeof(p -> 'warranty') = 'object' THEN
    PERFORM maintenance.insert_warranty((p -> 'warranty' ->> 'key')::uuid, p -> 'warranty', v_pass.machine_code,
      (SELECT string_agg(name, ', ' ORDER BY line_no) FROM maintenance.gate_pass_items WHERE pass_id = v_pass.id), 'repair', v_pass.vendor, v_pass.vendor_phone, v_pass.id);
  END IF;
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_warranty_add(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key     uuid := (p ->> 'idempotency_key')::uuid;
  v_machine text := nullif(p ->> 'machine_code', '');
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can add a warranty');
  IF v_key IS NULL THEN RAISE EXCEPTION 'The warranty is incomplete'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.warranties WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF v_machine IS NOT NULL AND NOT EXISTS (SELECT 1 FROM maintenance.machines WHERE code = v_machine) THEN RAISE EXCEPTION 'This machine is not in the list'; END IF;
  IF coalesce(p ->> 'kind', '') NOT IN ('new', 'repair') THEN RAISE EXCEPTION 'Say if the item is new or repaired'; END IF;
  PERFORM maintenance.insert_warranty(v_key, p, v_machine, btrim(coalesce(p ->> 'item', '')), p ->> 'kind', btrim(coalesce(p ->> 'vendor', '')),
    nullif(btrim(coalesce(p ->> 'vendor_phone', '')), ''), NULL);
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_warranty_remove(p_key uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot remove a warranty');
  IF btrim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'Write the reason'; END IF;
  UPDATE maintenance.warranties SET removed_by = auth.uid(), removed_at = now(), removed_reason = btrim(p_reason)
   WHERE idempotency_key = p_key AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This warranty is already removed'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_set_company(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_gst text := nullif(upper(regexp_replace(coalesce(p ->> 'gstin', ''), '\s', '', 'g')), '');
BEGIN
  PERFORM maintenance.require_role(ARRAY['admin_owner'], 'Only the Admin can change the company details');
  IF btrim(coalesce(p ->> 'name', '')) = '' OR btrim(coalesce(p ->> 'address', '')) = '' THEN RAISE EXCEPTION 'Company name and address are required'; END IF;
  IF v_gst !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN RAISE EXCEPTION 'Check the GST number: it has 15 letters and numbers'; END IF;
  UPDATE maintenance.company SET name = btrim(p ->> 'name'), address = btrim(p ->> 'address'), gstin = v_gst, phone = nullif(btrim(coalesce(p ->> 'phone', '')), '') WHERE only_row;
END;
$$;

-- For PDF / Excel.
CREATE OR REPLACE FUNCTION common.maintenance_pass_report(p_kind text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can download reports');
  IF p_kind = 'warranties' THEN
    RETURN coalesce((SELECT jsonb_agg(maintenance.warranty_json(w) ORDER BY w.ends_on) FROM maintenance.warranties w
      WHERE w.removed_at IS NULL AND w.ends_on >= maintenance.today()), '[]'::jsonb);
  ELSIF p_kind = 'passes' THEN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN RAISE EXCEPTION 'Choose dates up to 1 year apart'; END IF;
    RETURN coalesce((SELECT jsonb_agg(maintenance.pass_json(g, true) ORDER BY g.pass_no) FROM maintenance.gate_passes g
      WHERE (g.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'Unknown report';
END;
$$;

-- Who may add or see gate pass photos (used by the photo store's rules below).
CREATE OR REPLACE FUNCTION common.maintenance_photo_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM common.users WHERE id = auth.uid() AND active AND role IN ('maintenance', 'rm_gate', 'plant_head', 'admin_owner'))
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'common' AND p.proname LIKE 'maintenance\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Photo store: private, add and view only (no change, no delete)
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('maintenance-photos', 'maintenance-photos', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS maintenance_photos_insert ON storage.objects;
CREATE POLICY maintenance_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'maintenance-photos' AND common.maintenance_photo_access());

DROP POLICY IF EXISTS maintenance_photos_select ON storage.objects;
CREATE POLICY maintenance_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'maintenance-photos' AND common.maintenance_photo_access());

NOTIFY pgrst, 'reload schema';
