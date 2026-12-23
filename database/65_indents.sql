-- Migration: Indents (purchase requests), round 1 (owner decision, 23 Dec 2026).
-- Needs migration 64 (ARS document numbers) first.
--
-- The paper Indent Requisition slip, in the app:
--   1. A department head raises an indent: items, part no., unit, qty, stock on hand, needed by,
--      purpose, and a rate only if it is known.                                   status: raised
--   2. Plant Manager approves each item with a rate, or as "rate not known, buy from market"
--      (rate pending). Above the Admin limit (a setting, off by default) it then waits for Admin.
--      Plant Manager or Admin can also send it back (with a reason) or reject it.
--                                                   status: approved / waiting_admin / sent_back / rejected
--   3. Commercial makes the PO in the ERP and types its number, date and vendor here, or, for a
--      market buy, enters the rate from the purchase bill.
--   4. Security & Gate receives the goods against the indent: one receipt per truck, with an
--      ARS/GRN number from the same series as raw-material gate entries.
--   5. The indent closes by itself when every item is received in full and has a rate. Plant
--      Manager or Admin can close one short.
-- Numbers: ARS/IND/<FY>/<0001>, continuing the paper book (last slip 082): the first is 0083.
-- Floor and gate never see rates or values. Nothing here blocks work: late or odd things are
-- listed for Plant Manager and Admin only.
--
-- Like Maintenance, the tables live in their own closed schema; the app works only through the
-- common.indent_* routines below.

CREATE SCHEMA IF NOT EXISTS purchase;
REVOKE ALL ON SCHEMA purchase FROM PUBLIC;
GRANT USAGE ON SCHEMA purchase TO service_role;

CREATE TABLE IF NOT EXISTS purchase.settings (
  id            int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  admin_limit   numeric CHECK (admin_limit IS NULL OR admin_limit >= 0),   -- NULL: Admin approval not needed
  updated_by    uuid REFERENCES common.users (id),
  updated_at    timestamptz
);
INSERT INTO purchase.settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS purchase.indents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  dept            text NOT NULL,
  needed_by       date,
  status          text NOT NULL DEFAULT 'raised'
                  CHECK (status IN ('raised', 'waiting_admin', 'approved', 'sent_back', 'rejected', 'closed')),
  raised_by       uuid NOT NULL REFERENCES common.users (id),
  raised_role     text,
  raised_at       timestamptz NOT NULL DEFAULT now(),
  approved_by     uuid REFERENCES common.users (id),
  approved_at     timestamptz,
  closed_at       timestamptz,
  short_closed    boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS purchase.pos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  po_no           text NOT NULL,
  po_date         date NOT NULL,
  vendor          text NOT NULL,
  created_by      uuid NOT NULL REFERENCES common.users (id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS purchase.indent_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  indent_id     uuid NOT NULL REFERENCES purchase.indents (id),
  line_no       int  NOT NULL,
  item          text NOT NULL,
  part_no       text,
  unit          text NOT NULL,
  qty           numeric NOT NULL CHECK (qty > 0),
  stock_qty     numeric CHECK (stock_qty IS NULL OR stock_qty >= 0),
  purpose       text,
  rate          numeric CHECK (rate IS NULL OR rate >= 0),
  rate_source   text CHECK (rate_source IN ('indent', 'approval', 'po', 'bill')),
  rate_pending  boolean NOT NULL DEFAULT false,   -- approved as "rate not known, buy from market"
  vendor        text,
  bill_no       text,                             -- market buy: the purchase bill the rate came from
  po_id         uuid REFERENCES purchase.pos (id),
  UNIQUE (indent_id, line_no)
);

CREATE TABLE IF NOT EXISTS purchase.receipts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  bill_no         text,
  vehicle_no      text,
  received_by     uuid NOT NULL REFERENCES common.users (id),
  received_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS purchase.receipt_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id  uuid NOT NULL REFERENCES purchase.receipts (id),
  item_id     uuid NOT NULL REFERENCES purchase.indent_items (id),
  qty         numeric NOT NULL CHECK (qty > 0)
);

-- Who did what and when: the indent's timeline.
CREATE TABLE IF NOT EXISTS purchase.events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  indent_id  uuid NOT NULL REFERENCES purchase.indents (id),
  kind       text NOT NULL CHECK (kind IN ('raised', 'resent', 'approved', 'admin_needed', 'sent_back', 'rejected',
                                           'ordered', 'rate_entered', 'received', 'closed', 'short_closed')),
  note       text,
  done_by    uuid REFERENCES common.users (id),   -- NULL: done by the app itself (closing on full receipt)
  done_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS indent_items_indent ON purchase.indent_items (indent_id);
CREATE INDEX IF NOT EXISTS receipt_lines_item ON purchase.receipt_lines (item_id);
CREATE INDEX IF NOT EXISTS events_indent ON purchase.events (indent_id);

-- Closed to the app: everything goes through the routines below.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'purchase' LOOP
    EXECUTE format('ALTER TABLE purchase.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('REVOKE ALL ON purchase.%I FROM PUBLIC, anon, authenticated', r.tablename);
    EXECUTE format('GRANT SELECT ON purchase.%I TO service_role', r.tablename);
  END LOOP;
END $$;

-- ARS numbers (migration 64): ARS/IND/26-27/0083 onwards, and receipts in the ARS/GRN series.
DO $$
BEGIN
  ALTER TABLE purchase.indents ADD COLUMN IF NOT EXISTS doc_fy text, ADD COLUMN IF NOT EXISTS doc_seq int;
  ALTER TABLE purchase.indents ADD COLUMN IF NOT EXISTS doc_no text GENERATED ALWAYS AS (
    CASE WHEN doc_seq IS NULL THEN NULL
         ELSE 'ARS/IND/' || doc_fy || '/' || CASE WHEN doc_seq < 10000 THEN lpad(doc_seq::text, 4, '0') ELSE doc_seq::text END END) STORED;
  ALTER TABLE purchase.receipts ADD COLUMN IF NOT EXISTS doc_fy text, ADD COLUMN IF NOT EXISTS doc_seq int;
  ALTER TABLE purchase.receipts ADD COLUMN IF NOT EXISTS doc_no text GENERATED ALWAYS AS (
    CASE WHEN doc_seq IS NULL THEN NULL
         ELSE 'ARS/GRN/' || doc_fy || '/' || CASE WHEN doc_seq < 10000 THEN lpad(doc_seq::text, 4, '0') ELSE doc_seq::text END END) STORED;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS indents_doc_no_unique ON purchase.indents (doc_fy, doc_seq);
CREATE UNIQUE INDEX IF NOT EXISTS receipts_doc_no_unique ON purchase.receipts (doc_fy, doc_seq);
DROP TRIGGER IF EXISTS assign_doc_no ON purchase.indents;
CREATE TRIGGER assign_doc_no BEFORE INSERT ON purchase.indents FOR EACH ROW EXECUTE FUNCTION common.assign_doc_no('IND', 'raised_at');
DROP TRIGGER IF EXISTS assign_doc_no ON purchase.receipts;
CREATE TRIGGER assign_doc_no BEFORE INSERT ON purchase.receipts FOR EACH ROW EXECUTE FUNCTION common.assign_doc_no('GRN', 'received_at');
-- Continue the paper book: the next indent this financial year is 0083.
INSERT INTO common.doc_counters (doc_type, fy, last_no) VALUES ('IND', common.fy_label(now()), 82)
ON CONFLICT (doc_type, fy) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION purchase.my_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT role FROM common.users WHERE id = auth.uid() AND active
$$;

CREATE OR REPLACE FUNCTION purchase.require_role(allowed text[], message text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF coalesce(purchase.my_role(), '') <> ALL (allowed) THEN
    RAISE EXCEPTION '%', message USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION purchase.username(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT username FROM common.users WHERE id = p_id $$;

CREATE OR REPLACE FUNCTION purchase.received_qty(p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(sum(qty), 0) FROM purchase.receipt_lines WHERE item_id = p_item
$$;

-- Closes an approved indent once every item is received in full and has its rate.
CREATE OR REPLACE FUNCTION purchase.close_if_done(p_indent uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM purchase.indents WHERE id = p_indent AND status = 'approved')
     AND NOT EXISTS (SELECT 1 FROM purchase.indent_items i WHERE i.indent_id = p_indent
                       AND (i.rate IS NULL OR purchase.received_qty(i.id) < i.qty)) THEN
    UPDATE purchase.indents SET status = 'closed', closed_at = now() WHERE id = p_indent;
    INSERT INTO purchase.events (indent_id, kind, done_by) VALUES (p_indent, 'closed', NULL);
  END IF;
END;
$$;

-- Writes an indent's items from the app's list (new indent, or one re-sent after "Send back").
CREATE OR REPLACE FUNCTION purchase.write_items(p_indent uuid, p_items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_it jsonb;
  v_n  int := 0;
BEGIN
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item';
  END IF;
  DELETE FROM purchase.indent_items WHERE indent_id = p_indent;
  FOR v_it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_n := v_n + 1;
    IF btrim(coalesce(v_it ->> 'item', '')) = '' OR btrim(coalesce(v_it ->> 'unit', '')) = ''
       OR coalesce((v_it ->> 'qty')::numeric, 0) <= 0 THEN
      RAISE EXCEPTION 'Item %: write what is needed, its unit and a quantity above 0', v_n;
    END IF;
    INSERT INTO purchase.indent_items (indent_id, line_no, item, part_no, unit, qty, stock_qty, purpose, rate, rate_source)
    VALUES (p_indent, v_n, btrim(v_it ->> 'item'), nullif(btrim(coalesce(v_it ->> 'part_no', '')), ''), btrim(v_it ->> 'unit'),
            (v_it ->> 'qty')::numeric, (v_it ->> 'stock_qty')::numeric, nullif(btrim(coalesce(v_it ->> 'purpose', '')), ''),
            (v_it ->> 'rate')::numeric, CASE WHEN (v_it ->> 'rate') IS NOT NULL THEN 'indent' END);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- Saving from the phone (queued offline, sent with an idempotency_key)
-- ---------------------------------------------------------------------------

-- Raise an indent, or send one back again after "Send back" (same key, same number).
CREATE OR REPLACE FUNCTION common.indent_save(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key uuid := (p ->> 'idempotency_key')::uuid;
  v_ind purchase.indents;
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'rm_office', 'qa', 'plant_head', 'admin_owner'], 'This login cannot raise an indent');
  IF v_key IS NULL OR btrim(coalesce(p ->> 'dept', '')) = '' THEN RAISE EXCEPTION 'Choose the department'; END IF;
  SELECT * INTO v_ind FROM purchase.indents WHERE idempotency_key = v_key;
  IF FOUND THEN
    -- Re-sent after "Send back": only its own raiser, only while it is sent back.
    IF coalesce((p ->> 'resend')::boolean, false) AND v_ind.status = 'sent_back' AND v_ind.raised_by = auth.uid() THEN
      PERFORM purchase.write_items(v_ind.id, p -> 'items');
      UPDATE purchase.indents SET status = 'raised', dept = btrim(p ->> 'dept'), needed_by = (p ->> 'needed_by')::date WHERE id = v_ind.id;
      INSERT INTO purchase.events (indent_id, kind, done_by) VALUES (v_ind.id, 'resent', auth.uid());
    END IF;
    RETURN 'saved';
  END IF;
  INSERT INTO purchase.indents (idempotency_key, dept, needed_by, raised_by, raised_role, raised_at)
  VALUES (v_key, btrim(p ->> 'dept'), (p ->> 'needed_by')::date, auth.uid(), purchase.my_role(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days'))
  RETURNING * INTO v_ind;
  PERFORM purchase.write_items(v_ind.id, p -> 'items');
  INSERT INTO purchase.events (indent_id, kind, done_by, done_at) VALUES (v_ind.id, 'raised', auth.uid(), v_ind.raised_at);
  RETURN 'saved';
END;
$$;

-- Goods received at the gate against approved indents: one receipt (one GRN) per truck.
CREATE OR REPLACE FUNCTION common.indent_receive(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key  uuid := (p ->> 'idempotency_key')::uuid;
  v_rec  uuid;
  v_line jsonb;
  v_item purchase.indent_items;
  v_ind  uuid;
  v_done uuid[] := '{}';
BEGIN
  PERFORM purchase.require_role(ARRAY['rm_gate', 'admin_owner'], 'Only Security & Gate can receive goods');
  IF v_key IS NULL THEN RAISE EXCEPTION 'Missing key'; END IF;
  IF EXISTS (SELECT 1 FROM purchase.receipts WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF jsonb_typeof(p -> 'lines') <> 'array' OR jsonb_array_length(p -> 'lines') = 0 THEN
    RAISE EXCEPTION 'Enter the quantity received for at least one item';
  END IF;
  INSERT INTO purchase.receipts (idempotency_key, bill_no, vehicle_no, received_by, received_at)
  VALUES (v_key, nullif(btrim(coalesce(p ->> 'bill_no', '')), ''), nullif(upper(btrim(coalesce(p ->> 'vehicle_no', ''))), ''), auth.uid(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days'))
  RETURNING id INTO v_rec;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p -> 'lines') LOOP
    SELECT * INTO v_item FROM purchase.indent_items WHERE id = (v_line ->> 'item_id')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'An item on this truck is not in any indent'; END IF;
    IF NOT EXISTS (SELECT 1 FROM purchase.indents WHERE id = v_item.indent_id AND status = 'approved') THEN
      RAISE EXCEPTION '% is not on an open, approved indent, so it cannot be received', v_item.item;
    END IF;
    IF coalesce((v_line ->> 'qty')::numeric, 0) <= 0 THEN CONTINUE; END IF;
    INSERT INTO purchase.receipt_lines (receipt_id, item_id, qty) VALUES (v_rec, v_item.id, (v_line ->> 'qty')::numeric);
    IF NOT v_item.indent_id = ANY (v_done) THEN
      v_done := v_done || v_item.indent_id;
      INSERT INTO purchase.events (indent_id, kind, done_by) VALUES (v_item.indent_id, 'received', auth.uid());
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM purchase.receipt_lines WHERE receipt_id = v_rec) THEN
    RAISE EXCEPTION 'Enter the quantity received for at least one item';
  END IF;
  FOREACH v_ind IN ARRAY v_done LOOP PERFORM purchase.close_if_done(v_ind); END LOOP;
  RETURN 'saved';
END;
$$;

-- ---------------------------------------------------------------------------
-- Office steps (online only)
-- ---------------------------------------------------------------------------

-- Plant Manager / Admin: approve (each item with a rate, or rate pending), send back or reject.
CREATE OR REPLACE FUNCTION common.indent_decide(p_indent uuid, p_decision text, p_note text, p_items jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role  text := purchase.my_role();
  v_ind   purchase.indents;
  v_it    jsonb;
  v_limit numeric;
  v_value numeric;
BEGIN
  PERFORM purchase.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can approve indents');
  SELECT * INTO v_ind FROM purchase.indents WHERE id = p_indent FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This indent is not in the app'; END IF;
  IF NOT (v_ind.status = 'raised' OR (v_ind.status = 'waiting_admin' AND v_role = 'admin_owner')) THEN
    RAISE EXCEPTION 'This indent has already been decided';
  END IF;
  IF p_decision IN ('sent_back', 'rejected') THEN
    IF btrim(coalesce(p_note, '')) = '' THEN RAISE EXCEPTION 'Write the reason, so the department knows what to change'; END IF;
    UPDATE purchase.indents SET status = p_decision WHERE id = p_indent;
    INSERT INTO purchase.events (indent_id, kind, note, done_by) VALUES (p_indent, p_decision, btrim(p_note), auth.uid());
    RETURN p_decision;
  END IF;
  IF p_decision <> 'approved' THEN RAISE EXCEPTION 'Unknown decision'; END IF;

  -- Rates and vendors from the approval screen. Every item needs a rate or "rate pending".
  FOR v_it IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    UPDATE purchase.indent_items
       SET rate = CASE WHEN coalesce((v_it ->> 'rate_pending')::boolean, false) THEN NULL ELSE (v_it ->> 'rate')::numeric END,
           rate_source = CASE WHEN coalesce((v_it ->> 'rate_pending')::boolean, false) OR (v_it ->> 'rate') IS NULL THEN NULL
                              WHEN (v_it ->> 'rate')::numeric IS NOT DISTINCT FROM rate THEN coalesce(rate_source, 'approval') ELSE 'approval' END,
           rate_pending = coalesce((v_it ->> 'rate_pending')::boolean, false),
           vendor = nullif(btrim(coalesce(v_it ->> 'vendor', '')), '')
     WHERE id = (v_it ->> 'id')::uuid AND indent_id = p_indent;
  END LOOP;
  IF EXISTS (SELECT 1 FROM purchase.indent_items WHERE indent_id = p_indent AND rate IS NULL AND NOT rate_pending) THEN
    RAISE EXCEPTION 'Give every item a rate, or tick "Rate not known yet"';
  END IF;

  SELECT admin_limit INTO v_limit FROM purchase.settings WHERE id = 1;
  SELECT coalesce(sum(qty * rate), 0) INTO v_value FROM purchase.indent_items WHERE indent_id = p_indent AND rate IS NOT NULL;
  IF v_role = 'plant_head' AND v_limit IS NOT NULL AND v_value > v_limit THEN
    UPDATE purchase.indents SET status = 'waiting_admin' WHERE id = p_indent;
    INSERT INTO purchase.events (indent_id, kind, note, done_by) VALUES (p_indent, 'admin_needed', NULL, auth.uid());
    RETURN 'waiting_admin';
  END IF;
  UPDATE purchase.indents SET status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = p_indent;
  INSERT INTO purchase.events (indent_id, kind, note, done_by) VALUES (p_indent, 'approved', nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
  RETURN 'approved';
END;
$$;

-- Commercial / Admin: a PO made in the ERP, for one or more approved items.
CREATE OR REPLACE FUNCTION common.indent_po(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key uuid := (p ->> 'idempotency_key')::uuid;
  v_po  uuid;
  v_ids uuid[];
  v_ind uuid;
BEGIN
  PERFORM purchase.require_role(ARRAY['rm_office', 'admin_owner'], 'Only Commercial or Admin can enter a PO');
  IF EXISTS (SELECT 1 FROM purchase.pos WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF btrim(coalesce(p ->> 'po_no', '')) = '' OR (p ->> 'po_date') IS NULL OR btrim(coalesce(p ->> 'vendor', '')) = '' THEN
    RAISE EXCEPTION 'Enter the ERP PO number, its date and the vendor';
  END IF;
  SELECT array_agg(x::uuid) INTO v_ids FROM jsonb_array_elements_text(coalesce(p -> 'item_ids', '[]'::jsonb)) x;
  IF coalesce(array_length(v_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Tick the items that are on this PO'; END IF;
  IF EXISTS (SELECT 1 FROM purchase.indent_items i JOIN purchase.indents d ON d.id = i.indent_id
              WHERE i.id = ANY (v_ids) AND (d.status <> 'approved' OR i.po_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'One of these items is not approved, or is already on a PO';
  END IF;
  INSERT INTO purchase.pos (idempotency_key, po_no, po_date, vendor, created_by)
  VALUES (v_key, btrim(p ->> 'po_no'), (p ->> 'po_date')::date, btrim(p ->> 'vendor'), auth.uid()) RETURNING id INTO v_po;
  UPDATE purchase.indent_items
     SET po_id = v_po, vendor = btrim(p ->> 'vendor'),
         rate = coalesce((p -> 'rates' ->> id::text)::numeric, rate),
         rate_source = CASE WHEN (p -> 'rates' ->> id::text) IS NOT NULL THEN 'po' ELSE rate_source END,
         rate_pending = CASE WHEN coalesce((p -> 'rates' ->> id::text)::numeric, rate) IS NOT NULL THEN false ELSE rate_pending END
   WHERE id = ANY (v_ids);
  FOR v_ind IN SELECT DISTINCT indent_id FROM purchase.indent_items WHERE id = ANY (v_ids) LOOP
    INSERT INTO purchase.events (indent_id, kind, note, done_by) VALUES (v_ind, 'ordered', 'PO ' || btrim(p ->> 'po_no'), auth.uid());
    PERFORM purchase.close_if_done(v_ind);
  END LOOP;
  RETURN 'saved';
END;
$$;

-- Commercial / Admin: a market buy's rate, from the purchase bill.
CREATE OR REPLACE FUNCTION common.indent_bill_rate(p_item uuid, p_rate numeric, p_bill_no text, p_vendor text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ind uuid;
BEGIN
  PERFORM purchase.require_role(ARRAY['rm_office', 'admin_owner'], 'Only Commercial or Admin can enter a rate');
  IF p_rate IS NULL OR p_rate < 0 THEN RAISE EXCEPTION 'Enter the rate from the bill'; END IF;
  UPDATE purchase.indent_items i SET rate = p_rate, rate_source = 'bill', rate_pending = false,
         bill_no = nullif(btrim(coalesce(p_bill_no, '')), ''), vendor = coalesce(nullif(btrim(coalesce(p_vendor, '')), ''), vendor)
    FROM purchase.indents d
   WHERE i.id = p_item AND d.id = i.indent_id AND d.status = 'approved'
  RETURNING i.indent_id INTO v_ind;
  IF v_ind IS NULL THEN RAISE EXCEPTION 'This item is not on an approved indent'; END IF;
  INSERT INTO purchase.events (indent_id, kind, note, done_by)
  VALUES (v_ind, 'rate_entered', (SELECT item FROM purchase.indent_items WHERE id = p_item), auth.uid());
  PERFORM purchase.close_if_done(v_ind);
  RETURN 'saved';
END;
$$;

-- Plant Manager / Admin: close an approved indent short (the rest is no longer needed).
CREATE OR REPLACE FUNCTION common.indent_short_close(p_indent uuid, p_note text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM purchase.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can close an indent');
  IF btrim(coalesce(p_note, '')) = '' THEN RAISE EXCEPTION 'Write why the rest is not needed'; END IF;
  UPDATE purchase.indents SET status = 'closed', short_closed = true, closed_at = now() WHERE id = p_indent AND status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only an approved, open indent can be closed'; END IF;
  INSERT INTO purchase.events (indent_id, kind, note, done_by) VALUES (p_indent, 'short_closed', btrim(p_note), auth.uid());
  RETURN 'saved';
END;
$$;

-- Admin: above what indent value Admin must approve too (NULL: never).
CREATE OR REPLACE FUNCTION common.indent_set_admin_limit(p_limit numeric) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM purchase.require_role(ARRAY['admin_owner'], 'Only Admin can change this');
  IF p_limit IS NOT NULL AND p_limit < 0 THEN RAISE EXCEPTION 'The limit cannot be below 0'; END IF;
  UPDATE purchase.settings SET admin_limit = p_limit, updated_by = auth.uid(), updated_at = now() WHERE id = 1;
  RETURN 'saved';
END;
$$;

-- ---------------------------------------------------------------------------
-- Loading: what each login may see. Gate and the floor never get rates or values.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION purchase.indent_json(d purchase.indents, p_rates boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', d.id, 'key', d.idempotency_key, 'docNo', d.doc_no, 'dept', d.dept, 'neededBy', d.needed_by,
    'status', d.status, 'shortClosed', d.short_closed, 'by', purchase.username(d.raised_by), 'byMe', d.raised_by = auth.uid(),
    'at', d.raised_at, 'closedAt', d.closed_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'line', i.line_no, 'item', i.item, 'partNo', i.part_no, 'unit', i.unit, 'qty', i.qty,
        'stockQty', i.stock_qty, 'purpose', i.purpose,
        'rate', CASE WHEN p_rates THEN i.rate END, 'rateSource', CASE WHEN p_rates THEN i.rate_source END,
        'ratePending', i.rate_pending, 'vendor', i.vendor, 'billNo', CASE WHEN p_rates THEN i.bill_no END,
        'poNo', o.po_no, 'poDate', o.po_date, 'received', purchase.received_qty(i.id)) ORDER BY i.line_no)
      FROM purchase.indent_items i LEFT JOIN purchase.pos o ON o.id = i.po_id WHERE i.indent_id = d.id), '[]'::jsonb),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'note', e.note,
        'by', purchase.username(e.done_by), 'at', e.done_at) ORDER BY e.done_at, e.id)
      FROM purchase.events e WHERE e.indent_id = d.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('docNo', r.doc_no, 'at', r.received_at, 'by', purchase.username(r.received_by),
        'billNo', r.bill_no, 'vehicleNo', r.vehicle_no,
        'lines', (SELECT jsonb_agg(jsonb_build_object('item', i2.item, 'unit', i2.unit, 'qty', l2.qty))
                    FROM purchase.receipt_lines l2 JOIN purchase.indent_items i2 ON i2.id = l2.item_id
                   WHERE l2.receipt_id = r.id AND i2.indent_id = d.id)) ORDER BY r.received_at)
      FROM purchase.receipts r
     WHERE EXISTS (SELECT 1 FROM purchase.receipt_lines l JOIN purchase.indent_items i ON i.id = l.item_id
                    WHERE l.receipt_id = r.id AND i.indent_id = d.id)), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION common.indent_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role  text := purchase.my_role();
  v_all   boolean;
  v_rates boolean;
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'rm_office', 'qa', 'plant_head', 'admin_owner', 'rm_gate'], 'This login cannot open Indents');
  v_all := v_role IN ('plant_head', 'admin_owner', 'rm_office');
  v_rates := v_role IN ('plant_head', 'admin_owner', 'rm_office');
  RETURN jsonb_build_object(
    'role', v_role,
    'adminLimit', CASE WHEN v_rates THEN (SELECT admin_limit FROM purchase.settings WHERE id = 1) END,
    'indents', coalesce((SELECT jsonb_agg(purchase.indent_json(d, v_rates OR d.raised_by = auth.uid()) ORDER BY d.raised_at DESC)
      FROM purchase.indents d
     WHERE (v_all OR d.raised_by = auth.uid() OR (v_role = 'rm_gate' AND d.status = 'approved'))
       AND (d.status <> 'closed' OR d.closed_at > now() - interval '60 days')), '[]'::jsonb));
END;
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f, n.nspname AS s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'purchase') OR (n.nspname = 'common' AND p.proname LIKE 'indent\_%') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.f);
    IF r.s = 'common' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.f);
    ELSE
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.f);
    END IF;
  END LOOP;
END $$;
