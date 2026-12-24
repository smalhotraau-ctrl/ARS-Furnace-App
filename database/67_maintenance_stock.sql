-- Migration 67: Maintenance stock (owner decision, 24 Dec 2026)
--
-- Plain-language summary (for the owner):
--   1. One stock list (consumables, spares, LSHS). Stock = last count + received at the gate - given out.
--      Nobody can type a new stock figure, and no entry can be changed or deleted.
--   2. An issue register: what was given out, how much, for which machine or repair, and who took it.
--   3. Counting: 5 items a week, chosen by the app. Maintenance does not see the expected figure first.
--      A shortage is shown only to Plant Manager and Admin, who write what happened.
--   4. LSHS: a daily tank reading, in kg. 1 litre is taken as 1 kg for now (owner decision, 24 Dec 2026).
--      Used = last reading + received - reading today. Not linked to heats.
--   5. The one link: an indent item picked from the stock list adds to stock when the gate receives it.
--
-- Not linked to furnace heats or Raw Material stock (to be linked later, after a full inventory check).
-- Existing indents, receipts, tickets and machines are not changed. Nothing is deleted. Safe to run twice.
-- Two indent routines of migration 65 are replaced (saving and showing items), only to carry the link.
--
-- Differences are worked out when the page opens, never stored: an issue uploaded late from a phone
-- without internet corrects the difference by itself.

CREATE SCHEMA IF NOT EXISTS stock;
REVOKE ALL ON SCHEMA stock FROM PUBLIC;
GRANT USAGE ON SCHEMA stock TO service_role;

CREATE TABLE IF NOT EXISTS stock.items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid UNIQUE,
  name        text NOT NULL CHECK (btrim(name) <> ''),
  name_hi     text,
  unit        text NOT NULL CHECK (btrim(unit) <> ''),
  kind        text NOT NULL DEFAULT 'count' CHECK (kind IN ('count', 'tank')),
  -- Bought in another unit, e.g. bolts in boxes: buy_factor = stock units in one bought unit.
  buy_unit    text,
  buy_factor  numeric CHECK (buy_factor > 0),
  min_qty     numeric CHECK (min_qty >= 0),
  rate        numeric CHECK (rate >= 0),      -- only used while no indent gives a rate
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES common.users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- "CoverFlux" and "Cover flux" are the same item.
CREATE UNIQUE INDEX IF NOT EXISTS items_same_name ON stock.items (lower(regexp_replace(name, '[\s._/-]+', '', 'g')));

CREATE TABLE IF NOT EXISTS stock.issues (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  item_id         uuid NOT NULL REFERENCES stock.items (id),
  qty             numeric NOT NULL CHECK (qty > 0),
  machine_code    text REFERENCES maintenance.machines (code),
  ticket_id       uuid REFERENCES maintenance.tickets (id),
  taken_by        text NOT NULL CHECK (btrim(taken_by) <> ''),
  -- Given out by Security at night; Maintenance enters it from their slip the next morning.
  from_night_slip boolean NOT NULL DEFAULT false,
  done_by         uuid NOT NULL REFERENCES common.users (id),
  done_at         timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (machine_code IS NOT NULL OR ticket_id IS NOT NULL)
);

-- Goods that came back unused, or an issue entered by mistake. The issue itself is never touched.
CREATE TABLE IF NOT EXISTS stock.returns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  issue_id        uuid NOT NULL REFERENCES stock.issues (id),
  kind            text NOT NULL CHECK (kind IN ('came_back', 'mistake')),
  qty             numeric NOT NULL CHECK (qty > 0),
  done_by         uuid NOT NULL REFERENCES common.users (id),
  done_at         timestamptz NOT NULL,        -- a mistake counts from the time of its issue
  saved_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock.counts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  item_id         uuid NOT NULL REFERENCES stock.items (id),
  counted         numeric NOT NULL CHECK (counted >= 0),
  photo_path      text,
  replaces        uuid REFERENCES stock.counts (id),   -- counted again: the earlier count no longer matters
  done_by         uuid NOT NULL REFERENCES common.users (id),
  done_at         timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now()
);

-- What Plant Manager or Admin found out about a shortage. The latest one stands.
CREATE TABLE IF NOT EXISTS stock.decisions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  count_id    uuid NOT NULL REFERENCES stock.counts (id),
  decision    text NOT NULL CHECK (decision IN ('used', 'damaged', 'recount', 'loss')),
  note        text,
  decided_by  uuid NOT NULL REFERENCES common.users (id),
  decided_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS issues_item ON stock.issues (item_id, done_at);
CREATE INDEX IF NOT EXISTS returns_issue ON stock.returns (issue_id);
CREATE INDEX IF NOT EXISTS counts_item ON stock.counts (item_id, done_at);
CREATE INDEX IF NOT EXISTS counts_replaces ON stock.counts (replaces);
CREATE INDEX IF NOT EXISTS decisions_count ON stock.decisions (count_id);

-- The link with indents. stock_skip: looked at, not a stock item (a service, a one-off tool).
ALTER TABLE purchase.indent_items ADD COLUMN IF NOT EXISTS stock_item_id uuid REFERENCES stock.items (id);
ALTER TABLE purchase.indent_items ADD COLUMN IF NOT EXISTS stock_factor numeric CHECK (stock_factor > 0);
ALTER TABLE purchase.indent_items ADD COLUMN IF NOT EXISTS stock_skip boolean NOT NULL DEFAULT false;
-- The received quantity in the stock unit, fixed at the time of receipt.
ALTER TABLE purchase.receipt_lines ADD COLUMN IF NOT EXISTS stock_qty numeric;
CREATE INDEX IF NOT EXISTS indent_items_stock ON purchase.indent_items (stock_item_id);

-- No entry is ever changed or deleted, not even from the database side.
CREATE OR REPLACE FUNCTION stock.never_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'Stock entries are never changed or deleted. Add a new entry instead.'; END;
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'stock' LOOP
    EXECUTE format('ALTER TABLE stock.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('REVOKE ALL ON stock.%I FROM PUBLIC, anon, authenticated', r.tablename);
    EXECUTE format('GRANT SELECT ON stock.%I TO service_role', r.tablename);
    IF r.tablename <> 'items' THEN
      EXECUTE format('DROP TRIGGER IF EXISTS never_change ON stock.%I', r.tablename);
      EXECUTE format('CREATE TRIGGER never_change BEFORE UPDATE OR DELETE ON stock.%I FOR EACH ROW EXECUTE FUNCTION stock.never_change()', r.tablename);
    END IF;
  END LOOP;
END $$;

INSERT INTO stock.items (name, name_hi, unit, kind)
SELECT 'LSHS', 'एलएसएचएस', 'kg', 'tank' WHERE NOT EXISTS (SELECT 1 FROM stock.items WHERE kind = 'tank');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION stock.plain_unit(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN u IN ('kg', 'kgs', 'kilo') THEN 'kg' WHEN u IN ('l', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters') THEN 'l'
              WHEN u IN ('pc', 'pcs', 'piece', 'pieces', 'no', 'nos') THEN 'pcs' ELSE u END
    FROM (SELECT lower(btrim(coalesce(p, ''), ' .')) u) x
$$;

-- How many stock units one bought unit is. NULL: not known yet.
CREATE OR REPLACE FUNCTION stock.factor_for(p_item uuid, p_unit text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN stock.plain_unit(p_unit) = stock.plain_unit(unit) THEN 1
              -- LSHS: 1 litre = 1 kg for now (owner decision, 24 Dec 2026)
              WHEN kind = 'tank' AND stock.plain_unit(p_unit) IN ('kg', 'l') AND stock.plain_unit(unit) IN ('kg', 'l') THEN 1
              WHEN stock.plain_unit(p_unit) = stock.plain_unit(buy_unit) THEN buy_factor END
    FROM stock.items WHERE id = p_item
$$;

-- What should be there at a moment: the last count before it, plus received and returned, less given out.
-- NULL until the item has been counted once. p_skip: leave this count out (to compare it with the book).
CREATE OR REPLACE FUNCTION stock.book(p_item uuid, p_at timestamptz, p_skip uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.counted
       - coalesce((SELECT sum(i.qty) FROM stock.issues i WHERE i.item_id = p_item AND i.done_at > b.done_at AND i.done_at <= p_at), 0)
       + coalesce((SELECT sum(r.qty) FROM stock.returns r JOIN stock.issues i ON i.id = r.issue_id
                    WHERE i.item_id = p_item AND r.done_at > b.done_at AND r.done_at <= p_at), 0)
       + coalesce((SELECT sum(l.stock_qty) FROM purchase.receipt_lines l JOIN purchase.receipts c ON c.id = l.receipt_id
                     JOIN purchase.indent_items x ON x.id = l.item_id
                    WHERE x.stock_item_id = p_item AND c.received_at > b.done_at AND c.received_at <= p_at), 0)
    FROM (SELECT c.counted, c.done_at FROM stock.counts c
           WHERE c.item_id = p_item AND c.done_at <= p_at AND c.id IS DISTINCT FROM p_skip
             AND NOT EXISTS (SELECT 1 FROM stock.counts n WHERE n.replaces = c.id AND n.done_at <= p_at)
           ORDER BY c.done_at DESC, c.saved_at DESC LIMIT 1) b
$$;

-- Price of one stock unit: the latest known indent rate, else the rate written on the item.
CREATE OR REPLACE FUNCTION stock.price(p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT x.rate / coalesce(x.stock_factor, stock.factor_for(p_item, x.unit))
                     FROM purchase.indent_items x JOIN purchase.indents d ON d.id = x.indent_id
                    WHERE x.stock_item_id = p_item AND x.rate IS NOT NULL AND d.status IN ('approved', 'closed')
                      AND coalesce(x.stock_factor, stock.factor_for(p_item, x.unit)) IS NOT NULL
                    ORDER BY d.approved_at DESC NULLS LAST LIMIT 1),
                  (SELECT rate FROM stock.items WHERE id = p_item))
$$;

CREATE OR REPLACE FUNCTION stock.last_decision(p_count uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT decision FROM stock.decisions WHERE count_id = p_count ORDER BY id DESC LIMIT 1
$$;

-- The items to count now: those sent back for a second count, then 5 a week, longest-uncounted first.
CREATE OR REPLACE FUNCTION stock.due_items() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH week AS (SELECT (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata' AS starts),
  latest AS (
    SELECT DISTINCT ON (c.item_id) c.item_id, c.id, c.done_at FROM stock.counts c JOIN stock.items i ON i.id = c.item_id
     WHERE i.active AND i.kind = 'count' ORDER BY c.item_id, c.done_at DESC, c.saved_at DESC),
  again AS (SELECT item_id FROM latest WHERE stock.last_decision(id) = 'recount'),
  done AS (
    SELECT count(DISTINCT c.item_id) n FROM stock.counts c, week JOIN stock.items i ON true
     WHERE i.id = c.item_id AND i.kind = 'count' AND c.done_at >= week.starts AND c.replaces IS NULL
       AND EXISTS (SELECT 1 FROM stock.counts p WHERE p.item_id = c.item_id AND p.done_at < c.done_at))
  SELECT item_id FROM again
  UNION ALL
  (SELECT l.item_id FROM latest l, week WHERE l.done_at < week.starts AND l.item_id NOT IN (SELECT item_id FROM again)
    ORDER BY l.done_at, l.item_id LIMIT (SELECT greatest(0, 5 - n) FROM done))
$$;

-- When it happened, from the phone's clock, but never in the future and at most 7 days back.
CREATE OR REPLACE FUNCTION stock.moment(p jsonb) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days')
$$;

-- ---------------------------------------------------------------------------
-- Goods received at the gate: put the quantity in the stock unit
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION stock.on_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  SELECT round(NEW.qty * coalesce(x.stock_factor, stock.factor_for(x.stock_item_id, x.unit)), 2) INTO NEW.stock_qty
    FROM purchase.indent_items x WHERE x.id = NEW.item_id AND x.stock_item_id IS NOT NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS stock_qty ON purchase.receipt_lines;
CREATE TRIGGER stock_qty BEFORE INSERT ON purchase.receipt_lines FOR EACH ROW EXECUTE FUNCTION stock.on_receipt();

-- ---------------------------------------------------------------------------
-- Saving from the phone (queued offline, sent with an idempotency_key)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION common.stock_issue(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key    uuid := (p ->> 'idempotency_key')::uuid;
  v_item   stock.items;
  v_ticket maintenance.tickets;
  v_code   text := nullif(p ->> 'machine_code', '');
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot give out stock');
  IF v_key IS NULL THEN RAISE EXCEPTION 'Missing key'; END IF;
  IF EXISTS (SELECT 1 FROM stock.issues WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  SELECT * INTO v_item FROM stock.items WHERE id = (p ->> 'item_id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an item from the stock list'; END IF;
  IF v_item.kind = 'tank' THEN RAISE EXCEPTION '% is read from the tank, it is not given out by hand', v_item.name; END IF;
  IF coalesce((p ->> 'qty')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'Write how much was given out'; END IF;
  IF btrim(coalesce(p ->> 'taken_by', '')) = '' THEN RAISE EXCEPTION 'Write who took it'; END IF;
  IF nullif(p ->> 'ticket_key', '') IS NOT NULL THEN
    SELECT * INTO v_ticket FROM maintenance.tickets WHERE idempotency_key = (p ->> 'ticket_key')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'This repair ticket is not in the app'; END IF;
    v_code := v_ticket.machine_code;
  END IF;
  IF v_code IS NULL OR NOT EXISTS (SELECT 1 FROM maintenance.machines WHERE code = v_code) THEN
    RAISE EXCEPTION 'Choose where it is going';
  END IF;
  INSERT INTO stock.issues (idempotency_key, item_id, qty, machine_code, ticket_id, taken_by, from_night_slip, done_by, done_at)
  VALUES (v_key, v_item.id, (p ->> 'qty')::numeric, v_code, v_ticket.id, btrim(p ->> 'taken_by'),
          coalesce((p ->> 'night')::boolean, false), auth.uid(), stock.moment(p))
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.stock_return(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key   uuid := (p ->> 'idempotency_key')::uuid;
  v_issue stock.issues;
  v_left  numeric;
  v_qty   numeric := (p ->> 'qty')::numeric;
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot change stock');
  IF v_key IS NULL THEN RAISE EXCEPTION 'Missing key'; END IF;
  IF EXISTS (SELECT 1 FROM stock.returns WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  SELECT * INTO v_issue FROM stock.issues WHERE idempotency_key = (p ->> 'issue_key')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This entry is not in the issue register'; END IF;
  IF coalesce(p ->> 'kind', '') NOT IN ('came_back', 'mistake') THEN RAISE EXCEPTION 'Choose what happened'; END IF;
  v_left := v_issue.qty - coalesce((SELECT sum(qty) FROM stock.returns WHERE issue_id = v_issue.id), 0);
  IF v_left <= 0 THEN RAISE EXCEPTION 'All of this has already been taken back'; END IF;
  IF p ->> 'kind' = 'mistake' THEN v_qty := v_left; END IF;
  IF coalesce(v_qty, 0) <= 0 THEN RAISE EXCEPTION 'Write how much came back'; END IF;
  IF v_qty > v_left THEN RAISE EXCEPTION 'Only % can come back from this entry', trim_scale(v_left); END IF;
  INSERT INTO stock.returns (idempotency_key, issue_id, kind, qty, done_by, done_at)
  VALUES (v_key, v_issue.id, p ->> 'kind', v_qty, auth.uid(),
          CASE WHEN p ->> 'kind' = 'mistake' THEN v_issue.done_at ELSE greatest(stock.moment(p), v_issue.done_at) END);
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.stock_count(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key  uuid := (p ->> 'idempotency_key')::uuid;
  v_item stock.items;
  v_last uuid;
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot count stock');
  IF v_key IS NULL THEN RAISE EXCEPTION 'Missing key'; END IF;
  IF EXISTS (SELECT 1 FROM stock.counts WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  SELECT * INTO v_item FROM stock.items WHERE id = (p ->> 'item_id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an item from the stock list'; END IF;
  IF (p ->> 'counted') IS NULL OR (p ->> 'counted')::numeric < 0 THEN RAISE EXCEPTION 'Write what is there. Write 0 if there is none.'; END IF;
  -- Counted again because Plant Manager or Admin asked: this one takes the place of the earlier count.
  SELECT id INTO v_last FROM stock.counts WHERE item_id = v_item.id AND done_at <= stock.moment(p) ORDER BY done_at DESC, saved_at DESC LIMIT 1;
  INSERT INTO stock.counts (idempotency_key, item_id, counted, photo_path, replaces, done_by, done_at)
  VALUES (v_key, v_item.id, (p ->> 'counted')::numeric, nullif(p ->> 'photo', ''),
          CASE WHEN stock.last_decision(v_last) = 'recount' THEN v_last END, auth.uid(), stock.moment(p))
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN 'saved';
END;
$$;

-- ---------------------------------------------------------------------------
-- The list and the answers (online only)
-- ---------------------------------------------------------------------------

-- Add or change an item. Maintenance can add; the minimum, rate and later changes are for Plant Manager and Admin.
CREATE OR REPLACE FUNCTION common.stock_item_save(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id     uuid := nullif(p ->> 'id', '')::uuid;
  v_key    uuid := nullif(p ->> 'idempotency_key', '')::uuid;
  v_name   text := btrim(coalesce(p ->> 'name', ''));
  v_unit   text := btrim(coalesce(p ->> 'unit', ''));
  v_buy    text := nullif(btrim(coalesce(p ->> 'buy_unit', '')), '');
  v_factor numeric := (p ->> 'buy_factor')::numeric;
  v_office boolean := coalesce(purchase.my_role(), '') IN ('plant_head', 'admin_owner');
  v_same   text;
  v_old    stock.items;
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot change the stock list');
  IF v_id IS NOT NULL AND NOT v_office THEN RAISE EXCEPTION 'Only Plant Manager or Admin can change an item' USING ERRCODE = '42501'; END IF;
  IF v_name = '' OR v_unit = '' THEN RAISE EXCEPTION 'Write the item name and its unit'; END IF;
  IF v_id IS NULL AND v_key IS NOT NULL AND EXISTS (SELECT 1 FROM stock.items WHERE idempotency_key = v_key) THEN
    RETURN (SELECT id::text FROM stock.items WHERE idempotency_key = v_key);
  END IF;
  SELECT name INTO v_same FROM stock.items
   WHERE lower(regexp_replace(name, '[\s._/-]+', '', 'g')) = lower(regexp_replace(v_name, '[\s._/-]+', '', 'g')) AND id IS DISTINCT FROM v_id;
  IF v_same IS NOT NULL THEN RAISE EXCEPTION '% is already in the stock list', v_same; END IF;
  IF v_buy IS NULL OR stock.plain_unit(v_buy) = stock.plain_unit(v_unit) THEN v_buy := NULL; v_factor := NULL;
  ELSIF v_factor IS NULL OR v_factor <= 0 THEN RAISE EXCEPTION 'Write how the two units compare'; END IF;
  IF (p ->> 'min_qty')::numeric < 0 OR (p ->> 'rate')::numeric < 0 THEN RAISE EXCEPTION 'A figure cannot be below 0'; END IF;

  IF v_id IS NULL THEN
    INSERT INTO stock.items (idempotency_key, name, name_hi, unit, buy_unit, buy_factor, min_qty, rate, created_by)
    VALUES (v_key, v_name, nullif(btrim(coalesce(p ->> 'name_hi', '')), ''), v_unit, v_buy, v_factor,
            CASE WHEN v_office THEN (p ->> 'min_qty')::numeric END, CASE WHEN v_office THEN (p ->> 'rate')::numeric END, auth.uid())
    RETURNING id INTO v_id;
    RETURN v_id::text;
  END IF;

  SELECT * INTO v_old FROM stock.items WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This item is not in the stock list'; END IF;
  IF stock.plain_unit(v_unit) <> stock.plain_unit(v_old.unit)
     AND (EXISTS (SELECT 1 FROM stock.counts WHERE item_id = v_id) OR EXISTS (SELECT 1 FROM stock.issues WHERE item_id = v_id)
          OR EXISTS (SELECT 1 FROM purchase.indent_items WHERE stock_item_id = v_id)) THEN
    RAISE EXCEPTION 'The unit cannot change once the item is in use';
  END IF;
  UPDATE stock.items SET name = v_name, name_hi = nullif(btrim(coalesce(p ->> 'name_hi', '')), ''), unit = v_unit, buy_unit = v_buy,
         buy_factor = v_factor, min_qty = (p ->> 'min_qty')::numeric, rate = (p ->> 'rate')::numeric,
         active = coalesce((p ->> 'active')::boolean, active)
   WHERE id = v_id;
  -- Receipts that were waiting for this conversion. Those already converted keep their figure.
  UPDATE purchase.receipt_lines l SET stock_qty = round(l.qty * coalesce(x.stock_factor, stock.factor_for(v_id, x.unit)), 2)
    FROM purchase.indent_items x WHERE x.id = l.item_id AND x.stock_item_id = v_id AND l.stock_qty IS NULL;
  RETURN v_id::text;
END;
$$;

-- An indent item that was typed by hand: which stock item it is, or (p_item NULL) that it is not kept in stock.
CREATE OR REPLACE FUNCTION common.stock_link(p_indent_item uuid, p_item uuid, p_factor numeric) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_line purchase.indent_items;
BEGIN
  PERFORM purchase.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can do this');
  SELECT * INTO v_line FROM purchase.indent_items WHERE id = p_indent_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This item is not on any indent'; END IF;
  IF v_line.stock_item_id IS NOT NULL THEN RAISE EXCEPTION 'This item is already in stock'; END IF;
  IF p_item IS NULL THEN
    UPDATE purchase.indent_items SET stock_skip = true WHERE id = p_indent_item;
    RETURN 'saved';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stock.items WHERE id = p_item AND active) THEN RAISE EXCEPTION 'Choose an item from the stock list'; END IF;
  IF p_factor <= 0 THEN RAISE EXCEPTION 'Write how the two units compare'; END IF;
  IF p_factor IS NULL AND stock.factor_for(p_item, v_line.unit) IS NULL THEN RAISE EXCEPTION 'The indent and the stock use different units. Write how they compare.'; END IF;
  UPDATE purchase.indent_items SET stock_item_id = p_item, stock_skip = false, stock_factor = p_factor WHERE id = p_indent_item;
  UPDATE purchase.receipt_lines SET stock_qty = round(qty * coalesce(p_factor, stock.factor_for(p_item, v_line.unit)), 2) WHERE item_id = p_indent_item;
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.stock_decide(p_count uuid, p_decision text, p_note text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM purchase.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can answer this');
  SELECT id INTO v_id FROM stock.counts WHERE idempotency_key = p_count FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This count is not in the app'; END IF;
  IF p_decision NOT IN ('used', 'damaged', 'recount', 'loss') THEN RAISE EXCEPTION 'Choose what happened'; END IF;
  IF p_decision = 'recount' AND EXISTS (SELECT 1 FROM stock.counts c JOIN stock.counts n ON n.item_id = c.item_id AND n.done_at > c.done_at WHERE c.id = v_id) THEN
    RAISE EXCEPTION 'This item has already been counted again since then';
  END IF;
  IF stock.last_decision(v_id) IS DISTINCT FROM p_decision THEN
    INSERT INTO stock.decisions (count_id, decision, note, decided_by) VALUES (v_id, p_decision, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
  END IF;
  RETURN 'saved';
END;
$$;

-- ---------------------------------------------------------------------------
-- Loading. Maintenance never gets rates, differences, or the figure of an item it has to count.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION stock.events_json(p_from timestamptz, p_to timestamptz, p_office boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(q.e || jsonb_build_object('name', n.name, 'unit', n.unit) ORDER BY (q.e ->> 'at')::timestamptz DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('key', i.idempotency_key, 'item', i.item_id, 'kind', 'issue', 'qty', i.qty, 'at', i.done_at,
             'by', purchase.username(i.done_by), 'machine', i.machine_code, 'takenBy', i.taken_by, 'night', i.from_night_slip,
             'ticketNo', (SELECT doc_no FROM maintenance.tickets k WHERE k.id = i.ticket_id),
             'back', coalesce((SELECT sum(qty) FROM stock.returns r WHERE r.issue_id = i.id), 0)) e
      FROM stock.issues i WHERE i.done_at >= p_from AND i.done_at < p_to
    UNION ALL
    SELECT jsonb_build_object('key', r.idempotency_key, 'item', i.item_id, 'kind', r.kind, 'qty', r.qty, 'at', r.done_at,
             'by', purchase.username(r.done_by), 'machine', i.machine_code, 'takenBy', i.taken_by)
      FROM stock.returns r JOIN stock.issues i ON i.id = r.issue_id WHERE r.done_at >= p_from AND r.done_at < p_to
    UNION ALL
    SELECT jsonb_build_object('key', l.id, 'item', x.stock_item_id, 'kind', 'receipt', 'qty', l.stock_qty, 'at', c.received_at,
             'by', purchase.username(c.received_by), 'docNo', c.doc_no, 'boughtQty', l.qty, 'boughtUnit', x.unit)
      FROM purchase.receipt_lines l JOIN purchase.receipts c ON c.id = l.receipt_id JOIN purchase.indent_items x ON x.id = l.item_id
     WHERE x.stock_item_id IS NOT NULL AND c.received_at >= p_from AND c.received_at < p_to
    UNION ALL
    SELECT jsonb_build_object('key', c.idempotency_key, 'item', c.item_id, 'kind', 'count', 'qty', c.counted, 'at', c.done_at,
             'by', purchase.username(c.done_by), 'photo', c.photo_path,
             'replaced', EXISTS (SELECT 1 FROM stock.counts n WHERE n.replaces = c.id),
             'tank', t.kind = 'tank')
           || CASE WHEN p_office OR t.kind = 'tank' THEN jsonb_build_object('expected', stock.book(c.item_id, c.done_at, c.id)) ELSE '{}'::jsonb END
           || CASE WHEN p_office THEN coalesce((SELECT jsonb_build_object('decision', d.decision, 'note', d.note, 'decidedBy', purchase.username(d.decided_by), 'decidedAt', d.decided_at)
                FROM stock.decisions d WHERE d.count_id = c.id ORDER BY d.id DESC LIMIT 1), '{}'::jsonb) ELSE '{}'::jsonb END
      FROM stock.counts c JOIN stock.items t ON t.id = c.item_id WHERE c.done_at >= p_from AND c.done_at < p_to) q
    JOIN stock.items n ON n.id = (q.e ->> 'item')::uuid
$$;

CREATE OR REPLACE FUNCTION common.stock_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role   text := purchase.my_role();
  v_office boolean;
  v_keeper boolean;
  v_due    uuid[];
BEGIN
  PERFORM purchase.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner', 'rm_office', 'qa'], 'This login cannot open Stock');
  v_office := v_role IN ('plant_head', 'admin_owner');
  v_keeper := v_office OR v_role = 'maintenance';
  v_due := ARRAY(SELECT stock.due_items());
  RETURN jsonb_build_object(
    'role', v_role,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'nameHi', coalesce(i.name_hi, i.name), 'unit', i.unit, 'kind', i.kind,
        'buyUnit', i.buy_unit, 'buyFactor', i.buy_factor, 'min', i.min_qty, 'active', i.active,
        'due', i.id = ANY (v_due), 'counted', lc.at IS NOT NULL, 'lastCount', lc.at,
        'book', CASE WHEN i.id = ANY (v_due) AND v_role = 'maintenance' THEN NULL ELSE stock.book(i.id, now(), NULL) END,
        'low', CASE WHEN i.min_qty IS NULL OR lc.at IS NULL THEN false ELSE stock.book(i.id, now(), NULL) < i.min_qty END,
        'onOrder', coalesce((SELECT sum(greatest(x.qty - purchase.received_qty(x.id), 0) * coalesce(x.stock_factor, stock.factor_for(i.id, x.unit)))
                               FROM purchase.indent_items x JOIN purchase.indents d ON d.id = x.indent_id
                              WHERE x.stock_item_id = i.id AND d.status IN ('raised', 'waiting_admin', 'approved')), 0),
        'lastOrdered', (SELECT max(d.raised_at) FROM purchase.indent_items x JOIN purchase.indents d ON d.id = x.indent_id
                         WHERE x.stock_item_id = i.id AND d.status NOT IN ('rejected', 'sent_back')),
        'price', CASE WHEN v_office THEN stock.price(i.id) END, 'rate', CASE WHEN v_office THEN i.rate END,
        'waitingUnits', EXISTS (SELECT 1 FROM purchase.receipt_lines l JOIN purchase.indent_items x ON x.id = l.item_id
                                 WHERE x.stock_item_id = i.id AND l.stock_qty IS NULL)) ORDER BY i.kind DESC, lower(i.name))
      FROM stock.items i LEFT JOIN LATERAL (SELECT max(c.done_at) AS at FROM stock.counts c WHERE c.item_id = i.id) lc ON true
     WHERE i.active OR v_office), '[]'::jsonb),
    'events', CASE WHEN v_keeper THEN stock.events_json(now() - CASE WHEN v_office THEN interval '365 days' ELSE interval '60 days' END, 'infinity', v_office) ELSE '[]'::jsonb END,
    'takers', CASE WHEN v_keeper THEN coalesce((SELECT jsonb_agg(x.taken_by ORDER BY x.n DESC, x.taken_by) FROM (
        SELECT taken_by, count(*) n FROM stock.issues WHERE done_at > now() - interval '60 days' GROUP BY taken_by ORDER BY n DESC, taken_by LIMIT 8) x), '[]'::jsonb) ELSE '[]'::jsonb END,
    'unlinked', CASE WHEN v_office THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'item', x.item, 'unit', x.unit,
          'received', purchase.received_qty(x.id), 'docNo', d.doc_no, 'dept', d.dept) ORDER BY d.raised_at)
        FROM purchase.indent_items x JOIN purchase.indents d ON d.id = x.indent_id
       WHERE x.stock_item_id IS NULL AND NOT x.stock_skip AND purchase.received_qty(x.id) > 0), '[]'::jsonb) ELSE '[]'::jsonb END);
END;
$$;

CREATE OR REPLACE FUNCTION common.stock_report(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM purchase.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Manager or Admin can download this');
  RETURN stock.events_json(p_from::timestamp AT TIME ZONE 'Asia/Kolkata', (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Indents (migration 65): the same two routines, now carrying the stock item
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION purchase.write_items(p_indent uuid, p_items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_it jsonb;
  v_n  int := 0;
  v_stock stock.items;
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
    -- Picked from the stock list: its own name and buying unit, and the stock figure from the book, not typed.
    v_stock := NULL;
    IF nullif(v_it ->> 'stock_item_id', '') IS NOT NULL THEN
      SELECT * INTO v_stock FROM stock.items WHERE id = (v_it ->> 'stock_item_id')::uuid;
      IF NOT FOUND THEN RAISE EXCEPTION 'Item %: this item is not in the stock list', v_n; END IF;
    END IF;
    INSERT INTO purchase.indent_items (indent_id, line_no, item, part_no, unit, qty, stock_qty, purpose, rate, rate_source, stock_item_id)
    VALUES (p_indent, v_n, coalesce(v_stock.name, btrim(v_it ->> 'item')), nullif(btrim(coalesce(v_it ->> 'part_no', '')), ''), coalesce(v_stock.buy_unit, v_stock.unit, btrim(v_it ->> 'unit')),
            (v_it ->> 'qty')::numeric, CASE WHEN v_stock.id IS NULL THEN (v_it ->> 'stock_qty')::numeric
                 WHEN purchase.my_role() = 'maintenance' AND v_stock.id IN (SELECT stock.due_items()) THEN NULL   -- to be counted: not shown
                 ELSE round(greatest(stock.book(v_stock.id, now(), NULL), 0) / stock.factor_for(v_stock.id, coalesce(v_stock.buy_unit, v_stock.unit)), 2) END, nullif(btrim(coalesce(v_it ->> 'purpose', '')), ''),
            (v_it ->> 'rate')::numeric, CASE WHEN (v_it ->> 'rate') IS NOT NULL THEN 'indent' END, v_stock.id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION purchase.indent_json(d purchase.indents, p_rates boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', d.id, 'key', d.idempotency_key, 'docNo', d.doc_no, 'dept', d.dept, 'neededBy', d.needed_by,
    'status', d.status, 'shortClosed', d.short_closed, 'by', purchase.username(d.raised_by), 'byMe', d.raised_by = auth.uid(),
    'at', d.raised_at, 'closedAt', d.closed_at,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'line', i.line_no, 'item', i.item, 'partNo', i.part_no, 'unit', i.unit, 'qty', i.qty,
        'stockQty', i.stock_qty, 'stockItemId', i.stock_item_id, 'purpose', i.purpose,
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

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f, n.nspname AS s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname IN ('stock', 'purchase') OR (n.nspname = 'common' AND p.proname LIKE 'stock\_%') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.f);
    IF r.s = 'common' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.f); END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
