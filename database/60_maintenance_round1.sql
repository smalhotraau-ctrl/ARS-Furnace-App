-- Migration 60: Maintenance app, Round 1 (daily machine checks + breakdown tickets)
--
-- Plain-language summary (for the owner):
--   1. One new login role is allowed: Maintenance. Existing logins are not changed.
--   2. A new, separate database section "maintenance" is created, with the machine list, the
--      daily check points, saved checks, breakdown tickets and their steps.
--   3. The app reaches it only through the functions at the end of this file. The tables
--      themselves are closed to every login.
--
-- Separation (same idea as Raw Material, owner decision 09 Dec 2026):
--   * Nothing here reads, writes or links to any furnace.* or material.* table, and no existing
--     rule on them is changed. Machine codes SF-01.. are typed the same, not linked.
--   * The new role is named in no Furnace or Raw Material rule, so it can see neither.
--
-- Nothing is deleted. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. New role on common.users (same lists as migration 58, plus 'maintenance')
-- ---------------------------------------------------------------------------

ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE common.users ADD CONSTRAINT users_role_check CHECK (role = ANY (ARRAY[
  'supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch', 'maintenance']));
ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_assigned_roles_valid;
ALTER TABLE common.users ADD CONSTRAINT users_assigned_roles_valid CHECK (assigned_roles <@ ARRAY[
  'supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch', 'maintenance']::text[]);

CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF new_role NOT IN ('supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch', 'maintenance') THEN
    RAISE EXCEPTION 'Unknown role: %', new_role;
  END IF;
  UPDATE common.users SET role = new_role
   WHERE id = auth.uid() AND active AND (can_switch_role OR new_role = ANY (assigned_roles));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This role is not assigned to your login' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION common.set_user_roles(target uuid, roles text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller common.users%ROWTYPE;
  person common.users%ROWTYPE;
  clean text[];
BEGIN
  SELECT * INTO caller FROM common.users WHERE id = auth.uid();
  IF caller.id IS NULL OR NOT caller.active
     OR NOT (caller.role = 'admin_owner' OR 'admin_owner' = ANY (caller.assigned_roles)) THEN
    RAISE EXCEPTION 'Only the Owner can change roles' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT r ORDER BY r) INTO clean FROM unnest(roles) AS r;
  IF clean IS NULL OR cardinality(clean) = 0 THEN RAISE EXCEPTION 'Pick at least one role'; END IF;
  IF NOT clean <@ ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch', 'maintenance']::text[] THEN
    RAISE EXCEPTION 'Unknown role in list';
  END IF;
  SELECT * INTO person FROM common.users WHERE id = target;
  IF person.id IS NULL OR NOT person.active THEN RAISE EXCEPTION 'This login is not active'; END IF;
  IF target = caller.id AND NOT ('admin_owner' = ANY (clean)) THEN
    RAISE EXCEPTION 'You cannot remove Owner from your own login';
  END IF;
  UPDATE common.users
     SET assigned_roles = clean, role = CASE WHEN role = ANY (clean) THEN role ELSE clean[1] END
   WHERE id = target;
  INSERT INTO common.user_change_requests (action, target_id, payload, requested_by, status, decided_by, decided_at)
  VALUES ('roles_change', target,
          jsonb_build_object('username', person.username, 'role', (SELECT role FROM common.users WHERE id = target),
                             'roles', to_jsonb(clean), 'previous_roles', to_jsonb(person.assigned_roles)),
          caller.id, 'approved', caller.id, now());
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. The maintenance section: closed to every login, reached only by the functions below
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS maintenance;
REVOKE ALL ON SCHEMA maintenance FROM PUBLIC;
GRANT USAGE ON SCHEMA maintenance TO service_role;

CREATE TABLE IF NOT EXISTS maintenance.machine_types (
  code        text PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  name_hi     text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 1000,
  daily_check boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS maintenance.machines (
  code       text PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  name_hi    text NOT NULL,
  type_code  text NOT NULL REFERENCES maintenance.machine_types (code),
  sort_order int  NOT NULL DEFAULT 1000,
  active     boolean NOT NULL DEFAULT true,
  -- Daily checks are expected from this date (empty = since the app's first saved check).
  check_from date
);

-- A changed point is switched off and a new one added, so old checks keep the words they had.
CREATE TABLE IF NOT EXISTS maintenance.check_points (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type_code  text NOT NULL REFERENCES maintenance.machine_types (code),
  sort_order int  NOT NULL,
  label_en   text NOT NULL,
  label_hi   text NOT NULL,
  safety     boolean NOT NULL DEFAULT false,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS check_points_type_idx ON maintenance.check_points (type_code);

CREATE TABLE IF NOT EXISTS maintenance.check_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  machine_code    text NOT NULL REFERENCES maintenance.machines (code),
  check_date      date NOT NULL,
  not_running     boolean NOT NULL DEFAULT false,
  late            boolean NOT NULL DEFAULT false,
  late_reason     text,
  filled_by       uuid NOT NULL REFERENCES common.users (id),
  filled_at       timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (machine_code, check_date)
);
CREATE INDEX IF NOT EXISTS check_runs_date_idx ON maintenance.check_runs (check_date);

CREATE TABLE IF NOT EXISTS maintenance.tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  ticket_no       int  NOT NULL UNIQUE GENERATED ALWAYS AS IDENTITY,
  machine_code    text NOT NULL REFERENCES maintenance.machines (code),
  problem         text NOT NULL,
  stopped         boolean NOT NULL DEFAULT false,
  safety          boolean NOT NULL DEFAULT false,
  big             boolean NOT NULL DEFAULT false,
  point_id        uuid REFERENCES maintenance.check_points (id),
  from_check      boolean NOT NULL DEFAULT false,
  reported_by     uuid NOT NULL REFERENCES common.users (id),
  reported_at     timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tickets_machine_idx ON maintenance.tickets (machine_code);

CREATE TABLE IF NOT EXISTS maintenance.check_results (
  run_id    uuid NOT NULL REFERENCES maintenance.check_runs (id),
  point_id  uuid NOT NULL REFERENCES maintenance.check_points (id),
  state     text NOT NULL CHECK (state IN ('ok', 'problem')),
  note      text,
  ticket_id uuid REFERENCES maintenance.tickets (id),
  PRIMARY KEY (run_id, point_id),
  CHECK (state = 'ok' OR (note IS NOT NULL AND ticket_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS check_results_ticket_idx ON maintenance.check_results (ticket_id);
CREATE INDEX IF NOT EXISTS check_results_point_idx ON maintenance.check_results (point_id);

-- Steps are only ever added. A ticket's status is its latest step.
CREATE TABLE IF NOT EXISTS maintenance.ticket_events (
  seq             bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  idempotency_key uuid NOT NULL UNIQUE,
  ticket_id       uuid NOT NULL REFERENCES maintenance.tickets (id),
  kind            text NOT NULL CHECK (kind IN ('started', 'fixed', 'verified', 'sent_back', 'cancelled')),
  note            text,
  parts           text,
  done_by         uuid NOT NULL REFERENCES common.users (id),
  done_at         timestamptz NOT NULL,
  saved_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_events_ticket_idx ON maintenance.ticket_events (ticket_id, seq);

CREATE TABLE IF NOT EXISTS maintenance.closed_days (
  day       date PRIMARY KEY,
  closed    boolean NOT NULL,
  marked_by uuid NOT NULL REFERENCES common.users (id),
  marked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS maintenance.list_change_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action       text NOT NULL CHECK (action IN ('add_machine', 'machine_off', 'machine_on', 'add_point', 'edit_point', 'remove_point')),
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES common.users (id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by   uuid REFERENCES common.users (id),
  decided_at   timestamptz
);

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
-- 3. Starting lists (Round 1 plan, sections 4 and 5)
-- ---------------------------------------------------------------------------

INSERT INTO maintenance.machine_types (code, name, name_hi, sort_order, daily_check) VALUES
  ('FURNACE', 'Melting furnace', 'फर्नेस', 10, true),
  ('CONVEYOR', 'Casting conveyor', 'कास्टिंग कन्वेयर', 20, true),
  ('FORKLIFT', 'Forklift', 'फोर्कलिफ्ट', 30, true),
  ('EOT', 'EOT crane', 'ईओटी क्रेन', 40, true),
  ('COMPRESSOR', 'Air compressor', 'एयर कंप्रेसर', 50, true),
  ('APCM', 'Pollution control unit', 'प्रदूषण नियंत्रण यूनिट', 60, true),
  ('BALLMILL', 'Ball mill', 'बॉल मिल', 70, true),
  ('POLISH', 'Polishing machine', 'पॉलिशिंग मशीन', 80, true),
  ('PISTON', 'Piston machine', 'पिस्टन मशीन', 90, true),
  ('RO', 'RO water plant', 'आरओ प्लांट', 100, true),
  ('SCALE', 'Weighing scale', 'वज़न काँटा', 110, false),
  ('DG', 'Generator', 'जनरेटर', 120, false)
ON CONFLICT DO NOTHING;

INSERT INTO maintenance.machines (code, name, name_hi, type_code, sort_order) VALUES
  ('SF-01', 'Furnace 1', 'फर्नेस 1', 'FURNACE', 10),
  ('SF-02', 'Furnace 2', 'फर्नेस 2', 'FURNACE', 20),
  ('SF-03', 'Furnace 3', 'फर्नेस 3', 'FURNACE', 30),
  ('CC-01', 'Casting conveyor', 'कास्टिंग कन्वेयर', 'CONVEYOR', 40),
  ('FL-01', 'Forklift 1', 'फोर्कलिफ्ट 1', 'FORKLIFT', 50),
  ('FL-02', 'Forklift 2', 'फोर्कलिफ्ट 2', 'FORKLIFT', 60),
  ('FL-03', 'Forklift 3', 'फोर्कलिफ्ट 3', 'FORKLIFT', 70),
  ('EOT-01', 'EOT crane 1', 'ईओटी क्रेन 1', 'EOT', 80),
  ('EOT-02', 'EOT crane 2', 'ईओटी क्रेन 2', 'EOT', 90),
  ('AC-01', 'Air compressor', 'एयर कंप्रेसर', 'COMPRESSOR', 100),
  ('APCM-01', 'Pollution control unit', 'प्रदूषण नियंत्रण यूनिट', 'APCM', 110),
  ('BM-01', 'Ball mill', 'बॉल मिल', 'BALLMILL', 120),
  ('POL-01', 'Polishing machine', 'पॉलिशिंग मशीन', 'POLISH', 130),
  ('PST-01', 'Piston machine', 'पिस्टन मशीन', 'PISTON', 140),
  ('RO-01', 'RO water plant', 'आरओ प्लांट', 'RO', 150),
  ('WS-01', 'Weighing scale 1', 'वज़न काँटा 1', 'SCALE', 160),
  ('WS-02', 'Weighing scale 2', 'वज़न काँटा 2', 'SCALE', 170),
  ('WS-03', 'Weighing scale 3', 'वज़न काँटा 3', 'SCALE', 180),
  ('DG-01', 'Generator', 'जनरेटर', 'DG', 190)
ON CONFLICT DO NOTHING;

INSERT INTO maintenance.check_points (type_code, sort_order, label_en, label_hi, safety)
SELECT * FROM (VALUES
  ('FURNACE', 10, 'Burner flame steady, no smoke or smell of fuel', 'बर्नर की लौ स्थिर, धुआँ या ईंधन की गंध नहीं', true),
  ('FURNACE', 20, 'No fuel leak at pipes, valves, joints', 'पाइप, वाल्व, जोड़ से ईंधन लीक नहीं', true),
  ('FURNACE', 30, 'Blower running, no unusual noise', 'ब्लोअर चालू, असामान्य आवाज़ नहीं', false),
  ('FURNACE', 40, 'Drive motor and gearbox: no noise or overheating', 'ड्राइव मोटर व गियरबॉक्स: आवाज़ या ज़्यादा गर्मी नहीं', false),
  ('FURNACE', 50, 'Chain, rollers and bearings greased', 'चेन, रोलर, बेयरिंग में ग्रीस है', false),
  ('FURNACE', 60, 'Lining: no crack or red-hot spot on the shell', 'लाइनिंग: दरार या बॉडी पर लाल गर्म जगह नहीं', true),
  ('FURNACE', 70, 'Temperature display working', 'तापमान डिस्प्ले चालू', false),
  ('FURNACE', 80, 'Emergency stop working', 'इमरजेंसी स्टॉप चालू', true),
  ('CONVEYOR', 10, 'Chain tight and not jumping', 'चेन टाइट, उछल नहीं रही', false),
  ('CONVEYOR', 20, 'Moulds: no crack, no loose bolts', 'मोल्ड: दरार नहीं, बोल्ट ढीले नहीं', false),
  ('CONVEYOR', 30, 'Motor and gearbox: no noise or overheating', 'मोटर व गियरबॉक्स: आवाज़ या ज़्यादा गर्मी नहीं', false),
  ('CONVEYOR', 40, 'Bearings and rollers greased', 'बेयरिंग व रोलर में ग्रीस है', false),
  ('CONVEYOR', 50, 'Cooling water flowing, no water near molten metal', 'कूलिंग पानी चालू, पिघली धातु के पास पानी नहीं', true),
  ('CONVEYOR', 60, 'Speed control working', 'स्पीड कंट्रोल चालू', false),
  ('CONVEYOR', 70, 'Chain and motor guards in place', 'चेन व मोटर के गार्ड लगे हैं', true),
  ('CONVEYOR', 80, 'Emergency stop working', 'इमरजेंसी स्टॉप चालू', true),
  ('FORKLIFT', 10, 'Brakes and hand brake hold', 'ब्रेक व हैंड ब्रेक सही पकड़ते हैं', true),
  ('FORKLIFT', 20, 'Steering smooth', 'स्टीयरिंग ठीक', true),
  ('FORKLIFT', 30, 'Forks and mast: no crack or bend', 'फोर्क व मास्ट: दरार या मुड़ाव नहीं', true),
  ('FORKLIFT', 40, 'Lift chains equal and greased', 'लिफ्ट चेन बराबर व ग्रीस लगी', true),
  ('FORKLIFT', 50, 'No hydraulic oil leak', 'हाइड्रोलिक तेल लीक नहीं', false),
  ('FORKLIFT', 60, 'Tyres and wheel nuts fine', 'टायर व व्हील नट ठीक', false),
  ('FORKLIFT', 70, 'Horn, lights and reverse alarm working', 'हॉर्न, लाइट, रिवर्स अलार्म चालू', true),
  ('FORKLIFT', 80, 'Battery charge or fuel, and water/oil level fine', 'बैटरी/ईंधन व पानी/तेल का स्तर ठीक', false),
  ('FORKLIFT', 90, 'Seat belt working', 'सीट बेल्ट ठीक', true),
  ('EOT', 10, 'Wire rope: no broken strands or kinks', 'वायर रोप: टूटे तार या मोड़ नहीं', true),
  ('EOT', 20, 'Hook latch closes, hook not bent or cracked', 'हुक लैच बंद होती है, हुक मुड़ा या टूटा नहीं', true),
  ('EOT', 30, 'Brake holds the load, no slipping', 'ब्रेक लोड रोकता है, फिसलन नहीं', true),
  ('EOT', 40, 'Upper limit switch stops the hoist', 'ऊपरी लिमिट स्विच होइस्ट रोकता है', true),
  ('EOT', 50, 'All pendant buttons and emergency stop working', 'पेंडेंट के सभी बटन व इमरजेंसी स्टॉप चालू', true),
  ('COMPRESSOR', 10, 'Oil level between marks', 'तेल का स्तर निशान के बीच', false),
  ('COMPRESSOR', 20, 'Pressure normal on gauge', 'गेज पर प्रेशर सामान्य', false),
  ('COMPRESSOR', 30, 'Tank water drained', 'टैंक का पानी निकाला', false),
  ('COMPRESSOR', 40, 'Belt tight, no cuts', 'बेल्ट टाइट, कटी नहीं', false),
  ('COMPRESSOR', 50, 'No air or oil leak', 'हवा या तेल लीक नहीं', false),
  ('COMPRESSOR', 60, 'Air filter clean', 'एयर फिल्टर साफ', false),
  ('COMPRESSOR', 70, 'No unusual noise, vibration or heat', 'असामान्य आवाज़, कंपन या गर्मी नहीं', false),
  ('COMPRESSOR', 80, 'Safety valve present, not blocked or tied', 'सेफ्टी वाल्व लगा है, बंद या बँधा नहीं', true),
  ('APCM', 10, 'Suction fan running, no vibration', 'सक्शन फैन चालू, कंपन नहीं', false),
  ('APCM', 20, 'Suction good at the hood, no smoke in the shed', 'हुड पर खिंचाव ठीक, शेड में धुआँ नहीं', false),
  ('APCM', 30, 'Filter bags: no dust from the chimney', 'फिल्टर बैग: चिमनी से धूल नहीं', false),
  ('APCM', 40, 'Bag cleaning (pulse jet) working', 'बैग सफाई (पल्स जेट) चालू', false),
  ('APCM', 50, 'Dust hopper emptied', 'डस्ट हॉपर खाली किया', false),
  ('APCM', 60, 'Duct: no leak or hole', 'डक्ट: लीक या छेद नहीं', false),
  ('BALLMILL', 10, 'No unusual noise or vibration', 'असामान्य आवाज़ या कंपन नहीं', false),
  ('BALLMILL', 20, 'Motor and gearbox: no overheating or oil leak', 'मोटर व गियरबॉक्स: ज़्यादा गर्मी या तेल लीक नहीं', false),
  ('BALLMILL', 30, 'Bearings greased', 'बेयरिंग में ग्रीस है', false),
  ('BALLMILL', 40, 'Shell bolts tight, no dust leak', 'बॉडी के बोल्ट टाइट, धूल लीक नहीं', false),
  ('BALLMILL', 50, 'Guards in place, emergency stop working', 'गार्ड लगे हैं, इमरजेंसी स्टॉप चालू', true),
  ('POLISH', 10, 'Belt or wheel: no cuts or wear', 'बेल्ट/व्हील: कटा या घिसा नहीं', false),
  ('POLISH', 20, 'Motor: no noise or overheating', 'मोटर: आवाज़ या ज़्यादा गर्मी नहीं', false),
  ('POLISH', 30, 'Dust suction working', 'धूल का सक्शन चालू', true),
  ('POLISH', 40, 'Cable and earthing fine', 'केबल व अर्थिंग ठीक', true),
  ('POLISH', 50, 'Guard in place, stop switch working', 'गार्ड लगा है, स्टॉप स्विच चालू', true),
  ('PISTON', 10, 'No hydraulic oil leak', 'हाइड्रोलिक तेल लीक नहीं', false),
  ('PISTON', 20, 'Oil level fine', 'तेल का स्तर ठीक', false),
  ('PISTON', 30, 'Pressure normal on gauge', 'गेज पर प्रेशर सामान्य', false),
  ('PISTON', 40, 'Motor: no noise or overheating', 'मोटर: आवाज़ या ज़्यादा गर्मी नहीं', false),
  ('PISTON', 50, 'Guard in place, emergency stop working', 'गार्ड लगा है, इमरजेंसी स्टॉप चालू', true),
  ('RO', 10, 'Pump running, no leak', 'पंप चालू, लीक नहीं', false),
  ('RO', 20, 'Pressure normal on gauge', 'गेज पर प्रेशर सामान्य', false),
  ('RO', 30, 'Filter clean', 'फिल्टर साफ', false),
  ('RO', 40, 'Water output normal', 'पानी की मात्रा सामान्य', false)
) AS v (type_code, sort_order, label_en, label_hi, safety)
WHERE NOT EXISTS (SELECT 1 FROM maintenance.check_points);

-- ---------------------------------------------------------------------------
-- 4. Internal helpers (not callable by any login)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION maintenance.require_role(allowed text[], message text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM common.users u WHERE u.id = auth.uid() AND u.active AND u.role = ANY (allowed)) THEN
    RAISE EXCEPTION '%', message USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION maintenance.today() RETURNS date
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE OR REPLACE FUNCTION maintenance.ticket_status(p_ticket uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE e.kind WHEN 'sent_back' THEN 'reported' ELSE e.kind END
    FROM (SELECT coalesce((SELECT kind FROM maintenance.ticket_events WHERE ticket_id = p_ticket ORDER BY seq DESC LIMIT 1), 'reported') AS kind) e
$$;

CREATE OR REPLACE FUNCTION maintenance.username(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT username FROM common.users WHERE id = p_id $$;

CREATE OR REPLACE FUNCTION maintenance.ticket_json(k maintenance.tickets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'key', k.idempotency_key, 'no', k.ticket_no, 'machine', k.machine_code, 'problem', k.problem,
    'stopped', k.stopped, 'safety', k.safety, 'big', k.big, 'fromCheck', k.from_check,
    'pointEn', p.label_en, 'pointHi', p.label_hi,
    'by', maintenance.username(k.reported_by), 'at', k.reported_at, 'status', maintenance.ticket_status(k.id),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('key', e.idempotency_key, 'kind', e.kind, 'note', e.note,
                 'parts', e.parts, 'by', maintenance.username(e.done_by), 'at', e.done_at) ORDER BY e.seq)
                 FROM maintenance.ticket_events e WHERE e.ticket_id = k.id), '[]'::jsonb))
    FROM (SELECT 1) one LEFT JOIN maintenance.check_points p ON p.id = k.point_id
$$;

CREATE OR REPLACE FUNCTION maintenance.run_json(r maintenance.check_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'key', r.idempotency_key, 'machine', r.machine_code, 'date', r.check_date, 'notRunning', r.not_running,
    'late', r.late, 'lateReason', r.late_reason, 'by', maintenance.username(r.filled_by), 'at', r.filled_at,
    'problems', coalesce((SELECT jsonb_agg(jsonb_build_object('en', p.label_en, 'hi', p.label_hi, 'note', c.note,
                   'ticketNo', k.ticket_no, 'cancelled', maintenance.ticket_status(k.id) = 'cancelled') ORDER BY p.sort_order)
                   FROM maintenance.check_results c
                   JOIN maintenance.check_points p ON p.id = c.point_id
                   JOIN maintenance.tickets k ON k.id = c.ticket_id
                  WHERE c.run_id = r.id AND c.state = 'problem'), '[]'::jsonb))
$$;

-- Applies one machine-list or check-list change.
CREATE OR REPLACE FUNCTION maintenance.apply_change(p_action text, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p ->> 'code', '')));
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_type text := btrim(coalesce(p ->> 'type_code', ''));
  v_en   text := btrim(coalesce(p ->> 'label_en', ''));
  v_old  maintenance.check_points%ROWTYPE;
BEGIN
  IF p_action = 'add_machine' THEN
    IF v_code !~ '^[A-Z0-9][A-Z0-9-]{1,14}$' THEN
      RAISE EXCEPTION 'The machine code needs 2 to 15 letters, numbers or dashes, like FL-04';
    END IF;
    IF v_name = '' THEN RAISE EXCEPTION 'A machine name is required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM maintenance.machine_types WHERE code = v_type) THEN
      RAISE EXCEPTION 'Choose the type of machine';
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

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'maintenance' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. What the app may call
-- ---------------------------------------------------------------------------

-- Everything the Maintenance screens show. Supervisors get tickets and the machine list only.
CREATE OR REPLACE FUNCTION common.maintenance_load() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role  text;
  v_today date := maintenance.today();
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance', 'supervisor', 'plant_head', 'admin_owner'], 'This login cannot open Maintenance');
  SELECT role INTO v_role FROM common.users WHERE id = auth.uid();
  RETURN jsonb_build_object(
    'today', v_today,
    'firstCheck', (SELECT min(check_date) FROM maintenance.check_runs),
    'types', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'nameHi', name_hi, 'daily', daily_check) ORDER BY sort_order, name) FROM maintenance.machine_types),
    'machines', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'nameHi', name_hi, 'type', type_code, 'active', active, 'checkFrom', check_from) ORDER BY sort_order, code) FROM maintenance.machines),
    'points', CASE WHEN v_role = 'supervisor' THEN '[]'::jsonb ELSE
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'type', type_code, 'en', label_en, 'hi', label_hi, 'safety', safety) ORDER BY type_code, sort_order, created_at) FROM maintenance.check_points WHERE active) END,
    'runs', CASE WHEN v_role = 'supervisor' THEN '[]'::jsonb ELSE coalesce(
      (SELECT jsonb_agg(maintenance.run_json(r) ORDER BY r.check_date DESC, r.filled_at DESC) FROM maintenance.check_runs r WHERE r.check_date >= v_today - 8), '[]'::jsonb) END,
    'tickets', coalesce(
      (SELECT jsonb_agg(maintenance.ticket_json(k) ORDER BY k.ticket_no DESC) FROM maintenance.tickets k
        WHERE k.reported_at > now() - interval '30 days' OR maintenance.ticket_status(k.id) NOT IN ('verified', 'cancelled')), '[]'::jsonb),
    'closedDays', coalesce((SELECT jsonb_agg(day) FROM maintenance.closed_days WHERE closed AND day >= v_today - 8), '[]'::jsonb),
    'requests', CASE WHEN v_role IN ('plant_head', 'admin_owner') THEN coalesce(
      (SELECT jsonb_agg(jsonb_build_object('id', q.id, 'action', q.action, 'payload', q.payload ||
                jsonb_build_object('old_en', p.label_en, 'old_hi', p.label_hi, 'point_type', p.type_code), 'status', q.status,
                'by', maintenance.username(q.requested_by), 'at', q.requested_at) ORDER BY q.requested_at DESC)
         FROM maintenance.list_change_requests q
         LEFT JOIN maintenance.check_points p ON p.id = (q.payload ->> 'point_id')::uuid
        WHERE q.status = 'pending' OR q.decided_at > now() - interval '14 days'), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

-- One machine's daily check, all or nothing: the check, its answers and a ticket per new problem.
-- Repeats of the same save (weak network) change nothing.
CREATE OR REPLACE FUNCTION common.maintenance_save_check(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key     uuid := (p ->> 'idempotency_key')::uuid;
  v_date    date := (p ->> 'check_date')::date;
  v_idle    boolean := coalesce((p ->> 'not_running')::boolean, false);
  v_filled  timestamptz := least(coalesce((p ->> 'filled_at')::timestamptz, now()), now());
  v_day     date := (v_filled AT TIME ZONE 'Asia/Kolkata')::date;
  v_reason  text := nullif(btrim(coalesce(p ->> 'late_reason', '')), '');
  v_machine maintenance.machines%ROWTYPE;
  v_run     uuid;
  v_ticket  uuid;
  v_point   maintenance.check_points%ROWTYPE;
  v_note    text;
  a         jsonb;
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can save a machine check');
  IF v_key IS NULL OR v_date IS NULL THEN RAISE EXCEPTION 'The check is incomplete'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.check_runs WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;

  -- One save at a time per machine, so two phones cannot open the same ticket twice.
  SELECT * INTO v_machine FROM maintenance.machines WHERE code = p ->> 'machine_code' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This machine is not in the list'; END IF;
  IF v_date NOT IN (v_day, v_day - 1) THEN
    RAISE EXCEPTION 'A check can be filled only on the same day or the next day. Check the date on this phone.';
  END IF;
  IF v_date < v_day AND v_reason IS NULL THEN RAISE EXCEPTION 'Write why this check is late'; END IF;

  IF v_idle THEN
    IF jsonb_array_length(coalesce(p -> 'answers', '[]'::jsonb)) > 0 THEN
      RAISE EXCEPTION 'A machine that is not running has no answers';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM maintenance.check_points c
     WHERE c.type_code = v_machine.type_code AND c.active AND c.created_at <= v_filled - interval '12 hours'
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p -> 'answers', '[]'::jsonb)) x WHERE (x ->> 'point_id')::uuid = c.id)
       AND NOT EXISTS (SELECT 1 FROM maintenance.check_points o WHERE o.type_code = c.type_code AND NOT o.active
                         AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'answers') x WHERE (x ->> 'point_id')::uuid = o.id))
  ) OR jsonb_array_length(coalesce(p -> 'answers', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Answer every point before saving';
  END IF;

  INSERT INTO maintenance.check_runs (idempotency_key, machine_code, check_date, not_running, late, late_reason, filled_by, filled_at)
  VALUES (v_key, v_machine.code, v_date, v_idle, v_date < v_day, CASE WHEN v_date < v_day THEN v_reason END, auth.uid(), v_filled)
  ON CONFLICT DO NOTHING RETURNING id INTO v_run;

  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'answers', '[]'::jsonb)) LOOP
    SELECT * INTO v_point FROM maintenance.check_points WHERE id = (a ->> 'point_id')::uuid AND type_code = v_machine.type_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'A check point does not belong to this machine'; END IF;
    v_ticket := NULL;
    v_note := nullif(btrim(coalesce(a ->> 'note', '')), '');
    IF a ->> 'state' = 'problem' THEN
      IF v_note IS NULL THEN RAISE EXCEPTION 'Write what is wrong'; END IF;
      -- The same fault found again joins its open ticket instead of opening another.
      SELECT k.id INTO v_ticket FROM maintenance.tickets k
       WHERE k.machine_code = v_machine.code AND k.point_id = v_point.id
         AND maintenance.ticket_status(k.id) IN ('reported', 'started') ORDER BY k.ticket_no DESC LIMIT 1;
      IF v_ticket IS NULL THEN
        INSERT INTO maintenance.tickets (idempotency_key, machine_code, problem, safety, point_id, from_check, reported_by, reported_at)
        VALUES ((a ->> 'ticket_key')::uuid, v_machine.code, v_note, v_point.safety, v_point.id, true, auth.uid(), v_filled)
        RETURNING id INTO v_ticket;
      END IF;
    ELSIF a ->> 'state' IS DISTINCT FROM 'ok' THEN
      RAISE EXCEPTION 'Answer OK or Problem for every point';
    END IF;
    -- Another phone already saved this machine today: that check stands, but no fault is lost.
    IF v_run IS NOT NULL THEN
      INSERT INTO maintenance.check_results (run_id, point_id, state, note, ticket_id)
      VALUES (v_run, v_point.id, a ->> 'state', CASE WHEN a ->> 'state' = 'problem' THEN v_note END, v_ticket);
    END IF;
  END LOOP;
  RETURN CASE WHEN v_run IS NULL THEN 'already' ELSE 'saved' END;
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_report_breakdown(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key  uuid := (p ->> 'idempotency_key')::uuid;
  v_text text := btrim(coalesce(p ->> 'problem', ''));
BEGIN
  PERFORM maintenance.require_role(ARRAY['supervisor', 'maintenance', 'plant_head', 'admin_owner'], 'This login cannot report a breakdown');
  IF v_key IS NULL OR v_text = '' OR (p ->> 'stopped') IS NULL THEN RAISE EXCEPTION 'Choose the machine, say if it is stopped, and write what is wrong'; END IF;
  IF EXISTS (SELECT 1 FROM maintenance.tickets WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  IF NOT EXISTS (SELECT 1 FROM maintenance.machines WHERE code = p ->> 'machine_code') THEN
    RAISE EXCEPTION 'This machine is not in the list';
  END IF;
  INSERT INTO maintenance.tickets (idempotency_key, machine_code, problem, stopped, big, reported_by, reported_at)
  VALUES (v_key, p ->> 'machine_code', v_text, (p ->> 'stopped')::boolean, coalesce((p ->> 'big')::boolean, false), auth.uid(),
          greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '7 days'))
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN 'saved';
END;
$$;

-- One step on a ticket. 'stale' = the ticket has moved on meanwhile (e.g. cancelled), nothing saved.
CREATE OR REPLACE FUNCTION common.maintenance_ticket_step(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key    uuid := (p ->> 'idempotency_key')::uuid;
  v_kind   text := p ->> 'kind';
  v_note   text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_ticket maintenance.tickets%ROWTYPE;
  v_status text;
  v_last   timestamptz;
BEGIN
  IF v_kind IN ('started', 'fixed') THEN
    PERFORM maintenance.require_role(ARRAY['maintenance'], 'Only Maintenance can start or finish a repair');
  ELSIF v_kind IN ('verified', 'sent_back', 'cancelled') THEN
    PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Head or Owner can verify, send back or cancel');
  ELSE
    RAISE EXCEPTION 'Unknown step';
  END IF;
  IF v_key IS NULL THEN RAISE EXCEPTION 'The step is incomplete'; END IF;

  SELECT * INTO v_ticket FROM maintenance.tickets WHERE idempotency_key = (p ->> 'ticket_key')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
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

CREATE OR REPLACE FUNCTION common.maintenance_set_closed_day(p_day date, p_closed boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Head or Owner can mark the plant closed');
  IF p_day IS NULL OR p_closed IS NULL OR p_day NOT BETWEEN maintenance.today() - 7 AND maintenance.today() THEN
    RAISE EXCEPTION 'Only today or the last 7 days can be marked';
  END IF;
  INSERT INTO maintenance.closed_days (day, closed, marked_by) VALUES (p_day, p_closed, auth.uid())
  ON CONFLICT (day) DO UPDATE SET closed = excluded.closed, marked_by = excluded.marked_by, marked_at = now();
END;
$$;

-- Plant Head proposes, Owner approves; the Owner's own change applies at once.
CREATE OR REPLACE FUNCTION common.maintenance_change_list(p_action text, p_payload jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := EXISTS (SELECT 1 FROM common.users WHERE id = auth.uid() AND active AND role = 'admin_owner');
BEGIN
  PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Head or Owner can change the machine list');
  IF v_owner THEN
    PERFORM maintenance.apply_change(p_action, p_payload);
  ELSIF EXISTS (SELECT 1 FROM maintenance.list_change_requests WHERE status = 'pending' AND action = p_action AND payload = p_payload) THEN
    RAISE EXCEPTION 'This change is already waiting for the Owner';
  END IF;
  INSERT INTO maintenance.list_change_requests (action, payload, status, requested_by, decided_by, decided_at)
  VALUES (p_action, p_payload, CASE WHEN v_owner THEN 'approved' ELSE 'pending' END, auth.uid(),
          CASE WHEN v_owner THEN auth.uid() END, CASE WHEN v_owner THEN now() END);
  RETURN CASE WHEN v_owner THEN 'applied' ELSE 'waiting' END;
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_decide_change(p_id uuid, p_approve boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  q maintenance.list_change_requests%ROWTYPE;
BEGIN
  PERFORM maintenance.require_role(ARRAY['admin_owner'], 'Only the Owner can approve list changes');
  SELECT * INTO q FROM maintenance.list_change_requests WHERE id = p_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This change has already been decided'; END IF;
  IF p_approve THEN PERFORM maintenance.apply_change(q.action, q.payload); END IF;
  UPDATE maintenance.list_change_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = auth.uid(), decided_at = now()
   WHERE id = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION common.maintenance_history(p_machine text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM maintenance.require_role(ARRAY['maintenance', 'plant_head', 'admin_owner'], 'This login cannot open machine history');
  RETURN coalesce((SELECT jsonb_agg(maintenance.ticket_json(k) ORDER BY k.ticket_no DESC)
    FROM (SELECT * FROM maintenance.tickets WHERE machine_code = p_machine ORDER BY ticket_no DESC LIMIT 200) k), '[]'::jsonb);
END;
$$;

-- For PDF / Excel. Days nobody checked a machine are listed too.
CREATE OR REPLACE FUNCTION common.maintenance_report(p_kind text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_first date := (SELECT min(check_date) FROM maintenance.check_runs);
BEGIN
  PERFORM maintenance.require_role(ARRAY['plant_head', 'admin_owner'], 'Only Plant Head or Owner can download reports');
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 92 THEN
    RAISE EXCEPTION 'Choose dates up to 3 months apart';
  END IF;
  IF p_kind = 'tickets' THEN
    RETURN coalesce((SELECT jsonb_agg(maintenance.ticket_json(k) ORDER BY k.ticket_no) FROM maintenance.tickets k
      WHERE (k.reported_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to), '[]'::jsonb);
  ELSIF p_kind = 'checks' THEN
    RETURN jsonb_build_object(
      'runs', coalesce((SELECT jsonb_agg(maintenance.run_json(r) ORDER BY r.check_date, m.sort_order)
                 FROM maintenance.check_runs r JOIN maintenance.machines m ON m.code = r.machine_code
                WHERE r.check_date BETWEEN p_from AND p_to), '[]'::jsonb),
      'missed', coalesce((SELECT jsonb_agg(jsonb_build_object('machine', m.code, 'date', d::date) ORDER BY d, m.sort_order)
                 FROM generate_series(greatest(p_from, v_first)::timestamp, least(p_to, maintenance.today() - 1)::timestamp, interval '1 day') d
                 JOIN maintenance.machines m ON m.active AND d::date >= coalesce(m.check_from, v_first)
                 JOIN maintenance.machine_types y ON y.code = m.type_code AND y.daily_check
                WHERE EXISTS (SELECT 1 FROM maintenance.check_points c WHERE c.type_code = y.code AND c.active)
                  AND NOT EXISTS (SELECT 1 FROM maintenance.closed_days x WHERE x.day = d::date AND x.closed)
                  AND NOT EXISTS (SELECT 1 FROM maintenance.check_runs r WHERE r.machine_code = m.code AND r.check_date = d::date)), '[]'::jsonb));
  END IF;
  RAISE EXCEPTION 'Unknown report';
END;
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

NOTIFY pgrst, 'reload schema';
