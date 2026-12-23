-- Migration: professional document numbers, ARS/<type>/<financial year>/<4-digit running no.>
-- (owner decision, 23 Dec 2026). Examples: ARS/GP/26-27/0001, ARS/GRN/26-27/0053.
--
--   GP  = Maintenance gate pass          (maintenance.gate_passes,   dated by created_at)
--   MT  = Maintenance breakdown ticket   (maintenance.tickets,       dated by reported_at)
--   GRN = Gate entry / goods receipt     (material.inward_entries,   dated by entered_at)
--   LOT = Inward QC lot                  (material.iqc_lots,         dated by opened_at)
--   DSP = Dispatch                       (furnace.dispatches,        dated by created_at)
--
-- Financial year runs 1 April to 31 March (India time); the running number restarts at 0001 each
-- April. Four digits (0001-9999); past 9999 it simply grows to five digits. Numbers are given by the
-- database when the record reaches the server, in arrival order, so they never clash between phones.
-- The old internal numbers (pass_no, ticket_no, lot_no) stay as they are: the gate-pass QR link and
-- existing lookups keep working. Existing records get their ARS number in the order they were made.
-- A record already on the server (same idempotency_key, e.g. a phone re-sending) never uses up a number.

CREATE TABLE IF NOT EXISTS common.doc_counters (
  doc_type  text NOT NULL,
  fy        text NOT NULL,
  last_no   int  NOT NULL,
  PRIMARY KEY (doc_type, fy)
);
ALTER TABLE common.doc_counters ENABLE ROW LEVEL SECURITY;   -- no policies: only the routines below touch it
REVOKE ALL ON common.doc_counters FROM anon, authenticated;

CREATE OR REPLACE FUNCTION common.fy_label(p_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT to_char(y % 100, 'FM00') || '-' || to_char((y + 1) % 100, 'FM00')
    FROM (SELECT CASE WHEN extract(month FROM (p_at AT TIME ZONE 'Asia/Kolkata')) >= 4
                      THEN extract(year FROM (p_at AT TIME ZONE 'Asia/Kolkata'))::int
                      ELSE extract(year FROM (p_at AT TIME ZONE 'Asia/Kolkata'))::int - 1 END AS y) s
$$;

CREATE OR REPLACE FUNCTION common.next_doc_no(p_type text, p_fy text)
RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  INSERT INTO common.doc_counters (doc_type, fy, last_no) VALUES (p_type, p_fy, 1)
  ON CONFLICT (doc_type, fy) DO UPDATE SET last_no = common.doc_counters.last_no + 1
  RETURNING last_no
$$;
REVOKE ALL ON FUNCTION common.next_doc_no(text, text) FROM PUBLIC, anon, authenticated;

-- One trigger routine for all five tables. Arguments: doc type, name of the date column.
CREATE OR REPLACE FUNCTION common.assign_doc_no()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_at     timestamptz := coalesce((to_jsonb(NEW) ->> TG_ARGV[1])::timestamptz, now());
  v_exists boolean;
BEGIN
  IF NEW.doc_seq IS NOT NULL THEN RETURN NEW; END IF;
  -- A re-sent record (same idempotency_key) is dropped by ON CONFLICT DO NOTHING: don't spend a number.
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE idempotency_key = $1)', TG_TABLE_SCHEMA, TG_TABLE_NAME)
     INTO v_exists USING NEW.idempotency_key;
  IF v_exists THEN RETURN NEW; END IF;
  NEW.doc_fy  := common.fy_label(v_at);
  NEW.doc_seq := common.next_doc_no(TG_ARGV[0], NEW.doc_fy);
  RETURN NEW;
END;
$$;

-- Columns, backfill in creation order, then the trigger, per table.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('maintenance', 'gate_passes',    'GP',  'created_at'),
      ('maintenance', 'tickets',        'MT',  'reported_at'),
      ('material',    'inward_entries', 'GRN', 'entered_at'),
      ('material',    'iqc_lots',       'LOT', 'opened_at'),
      ('furnace',     'dispatches',     'DSP', 'created_at')) v(sch, tbl, code, at_col)
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS doc_fy text, ADD COLUMN IF NOT EXISTS doc_seq int', t.sch, t.tbl);
    EXECUTE format($f$ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS doc_no text GENERATED ALWAYS AS (
        CASE WHEN doc_seq IS NULL THEN NULL
             ELSE 'ARS/%s/' || doc_fy || '/' || CASE WHEN doc_seq < 10000 THEN lpad(doc_seq::text, 4, '0') ELSE doc_seq::text END
        END) STORED$f$, t.sch, t.tbl, t.code);

    -- Existing records: numbered in the order they were made, per financial year.
    EXECUTE format($f$UPDATE %I.%I x SET doc_fy = s.fy, doc_seq = s.n
        FROM (SELECT id, common.fy_label(%I) fy,
                     row_number() OVER (PARTITION BY common.fy_label(%I) ORDER BY %I, id) n
                FROM %I.%I) s
       WHERE x.id = s.id AND x.doc_seq IS NULL$f$, t.sch, t.tbl, t.at_col, t.at_col, t.at_col, t.sch, t.tbl);
    EXECUTE format($f$INSERT INTO common.doc_counters (doc_type, fy, last_no)
        SELECT %L, doc_fy, max(doc_seq) FROM %I.%I WHERE doc_seq IS NOT NULL GROUP BY doc_fy
        ON CONFLICT (doc_type, fy) DO UPDATE SET last_no = greatest(common.doc_counters.last_no, excluded.last_no)$f$,
        t.code, t.sch, t.tbl);

    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I.%I (doc_fy, doc_seq)', t.tbl || '_doc_no_unique', t.sch, t.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS assign_doc_no ON %I.%I', t.sch, t.tbl);
    EXECUTE format('CREATE TRIGGER assign_doc_no BEFORE INSERT ON %I.%I FOR EACH ROW EXECUTE FUNCTION common.assign_doc_no(%L, %L)',
                   t.sch, t.tbl, t.code, t.at_col);
  END LOOP;
END $$;

-- Maintenance screens read their records through these routines: add the ARS numbers.
CREATE OR REPLACE FUNCTION maintenance.pass_json(g maintenance.gate_passes, p_costs boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'key', g.idempotency_key, 'no', g.pass_no, 'docNo', g.doc_no, 'machine', g.machine_code, 'fault', g.fault,
    'ticketKey', (SELECT idempotency_key FROM maintenance.tickets WHERE id = g.ticket_id),
    'ticketNo', (SELECT ticket_no FROM maintenance.tickets WHERE id = g.ticket_id),
    'ticketDocNo', (SELECT doc_no FROM maintenance.tickets WHERE id = g.ticket_id),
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
$function$;

CREATE OR REPLACE FUNCTION maintenance.run_json(r maintenance.check_runs)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'key', r.idempotency_key, 'machine', r.machine_code, 'date', r.check_date, 'notRunning', r.not_running,
    'late', r.late, 'lateReason', r.late_reason, 'by', maintenance.username(r.filled_by), 'at', r.filled_at,
    'problems', coalesce((SELECT jsonb_agg(jsonb_build_object('en', p.label_en, 'hi', p.label_hi, 'note', c.note,
                   'ticketNo', k.ticket_no, 'ticketDocNo', k.doc_no, 'cancelled', maintenance.ticket_status(k.id) = 'cancelled') ORDER BY p.sort_order)
                   FROM maintenance.check_results c
                   JOIN maintenance.check_points p ON p.id = c.point_id
                   JOIN maintenance.tickets k ON k.id = c.ticket_id
                  WHERE c.run_id = r.id AND c.state = 'problem'), '[]'::jsonb))
$function$;

CREATE OR REPLACE FUNCTION maintenance.ticket_json(k maintenance.tickets)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'key', k.idempotency_key, 'no', k.ticket_no, 'docNo', k.doc_no, 'machine', k.machine_code, 'problem', k.problem,
    'stopped', k.stopped, 'safety', k.safety, 'big', k.big, 'fromCheck', k.from_check,
    'pointEn', p.label_en, 'pointHi', p.label_hi,
    'place', k.place, 'dept', k.reported_role, 'facility', y.facility,
    'by', maintenance.username(k.reported_by), 'at', k.reported_at, 'status', maintenance.ticket_status(k.id),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('key', e.idempotency_key, 'kind', e.kind, 'note', e.note,
                 'parts', e.parts, 'by', maintenance.username(e.done_by), 'at', e.done_at) ORDER BY e.seq)
                 FROM maintenance.ticket_events e WHERE e.ticket_id = k.id), '[]'::jsonb))
    FROM (SELECT 1) one LEFT JOIN maintenance.check_points p ON p.id = k.point_id
    JOIN maintenance.machines m ON m.code = k.machine_code JOIN maintenance.machine_types y ON y.code = m.type_code
$function$;

CREATE OR REPLACE FUNCTION maintenance.warranty_json(w maintenance.warranties)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('key', w.idempotency_key, 'machine', w.machine_code, 'item', w.item, 'kind', w.kind, 'vendor', w.vendor,
    'vendorPhone', w.vendor_phone, 'covers', w.covers, 'starts', w.starts_on, 'months', w.months, 'ends', w.ends_on, 'photo', w.photo_path,
    'passNo', (SELECT pass_no FROM maintenance.gate_passes WHERE id = w.pass_id),
    'passDocNo', (SELECT doc_no FROM maintenance.gate_passes WHERE id = w.pass_id), 'by', maintenance.username(w.added_by), 'at', w.added_at)
$function$;
