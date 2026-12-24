-- Migration: production shift handover and shift scores (owner decision, 24 Dec 2026).
--
-- Two 12-hour shifts, day 8 am – 8 pm and night 8 pm – 8 am (India time), rotating between the
-- Production Supervisors. A supervisor taps "Start my shift" (operators on the shift), works as
-- today, and at the end taps "Hand over" (problems from a list, a note for the next shift). The
-- handover is a reminder only for now (owner: compulsory after the first week).
--
-- Shift score, out of 100, worked out by the database from what the supervisor already records:
--   Output     40 = stages he finished in his shift, full marks at 12 stages.
--   On time    30 = share of those stages finished within their target time.
--   Discipline 30 = 10 taps made at the real time (not 3+ taps on one heat in one minute)
--                 +  5 heats he worked on that have a temperature from him this shift
--                 +  5 heats he cast that have a Spectro report
--                 +  5 heats he cast whose casting batches were weighed (full marks when he
--                      reported "scale not working" at handover)
--                 +  5 handed over within 30 minutes of the shift's end.
-- A stage counts for the supervisor who FINISHED it, so a heat running across both shifts is fair
-- to both. cycle_log gains finished_by, filled in by the database at the one write it allows (the
-- finish); nobody can set or change it. Older stages fall back to who started them.
-- Supervisors see only their own shifts and scores; only Admin sees every shift and the comparison.

-- Who finished each stage --------------------------------------------------------------------
ALTER TABLE furnace.cycle_log ADD COLUMN IF NOT EXISTS finished_by uuid REFERENCES common.users (id);

CREATE OR REPLACE FUNCTION furnace.cycle_log_finished_by() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.finished_by := CASE WHEN NEW.finish_ts IS NOT NULL THEN auth.uid() END;
  ELSIF OLD.finish_ts IS NULL AND NEW.finish_ts IS NOT NULL THEN
    NEW.finished_by := auth.uid();
  ELSE
    NEW.finished_by := OLD.finished_by;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS cycle_log_finished_by ON furnace.cycle_log;
CREATE TRIGGER cycle_log_finished_by BEFORE INSERT OR UPDATE ON furnace.cycle_log
  FOR EACH ROW EXECUTE FUNCTION furnace.cycle_log_finished_by();

-- Shifts -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.shifts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  uuid NOT NULL UNIQUE,
  supervisor_id    uuid NOT NULL REFERENCES common.users (id),
  shift_kind       text NOT NULL CHECK (shift_kind IN ('day', 'night')),
  shift_date       date NOT NULL,                 -- the date the shift began on
  planned_end      timestamptz NOT NULL,          -- 8 pm (day) or 8 am next day (night)
  started_at       timestamptz NOT NULL DEFAULT now(),
  operator_count   smallint CHECK (operator_count BETWEEN 0 AND 50),
  handed_over_at   timestamptz,
  problems         text[] NOT NULL DEFAULT '{}',
  note             text
);
CREATE UNIQUE INDEX IF NOT EXISTS shifts_one_open_per_supervisor ON furnace.shifts (supervisor_id) WHERE handed_over_at IS NULL;
CREATE INDEX IF NOT EXISTS shifts_started ON furnace.shifts (started_at);
ALTER TABLE furnace.shifts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON furnace.shifts FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION furnace.shift_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT role FROM common.users WHERE id = auth.uid() AND active
$$;

-- Scores one supervisor's work between two times ------------------------------------------
CREATE OR REPLACE FUNCTION furnace.shift_stats(p_sup uuid, p_from timestamptz, p_to timestamptz, p_problems text[],
                                               p_handed timestamptz, p_planned_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_done int; v_heats_finished int; v_timed int; v_ontime int; v_taps int; v_burst int;
  v_touched int; v_temp_heats int; v_cast int; v_cast_spectro int; v_cast_weighed int;
  v_kg numeric; v_temps int; v_spectro int;
  v_out int; v_on int; v_disc int; v_real numeric; v_temp numeric; v_spec numeric; v_cw numeric; v_ho int;
BEGIN
  -- Stages he finished in the window (older rows: whoever started them).
  WITH f AS (
    SELECT c.heat_id, c.stage, extract(epoch FROM c.finish_ts - c.start_ts) / 60 AS mins, st.target_minutes AS target
      FROM furnace.cycle_log c LEFT JOIN furnace.cycle_stage_time_standards st ON st.stage = c.stage
     WHERE coalesce(c.finished_by, c.recorded_by) = p_sup AND c.finish_ts >= p_from AND c.finish_ts < p_to)
  SELECT count(*), count(*) FILTER (WHERE stage = 'cleaning'), count(target), count(*) FILTER (WHERE target IS NOT NULL AND mins <= target),
         count(*) FILTER (WHERE stage = 'casting'),
         count(*) FILTER (WHERE stage = 'casting' AND EXISTS (SELECT 1 FROM furnace.spectro_reports sp WHERE sp.heat_id = f.heat_id)),
         count(*) FILTER (WHERE stage = 'casting' AND EXISTS (SELECT 1 FROM furnace.casting_weighments w WHERE w.heat_id = f.heat_id AND w.removed_at IS NULL))
    INTO v_done, v_heats_finished, v_timed, v_ontime, v_cast, v_cast_spectro, v_cast_weighed FROM f;

  -- Taps (starts and finishes) and catch-up bursts: 3+ taps on one heat in one minute.
  WITH t AS (
    SELECT heat_id, date_trunc('minute', start_ts) m FROM furnace.cycle_log WHERE recorded_by = p_sup AND start_ts >= p_from AND start_ts < p_to
    UNION ALL
    SELECT heat_id, date_trunc('minute', finish_ts) FROM furnace.cycle_log
     WHERE coalesce(finished_by, recorded_by) = p_sup AND finish_ts >= p_from AND finish_ts < p_to
  ), g AS (SELECT heat_id, m, count(*) n FROM t GROUP BY 1, 2)
  SELECT coalesce(sum(n), 0), coalesce(sum(n) FILTER (WHERE n >= 3), 0), count(DISTINCT heat_id) INTO v_taps, v_burst, v_touched FROM g;

  SELECT count(DISTINCT r.heat_id) INTO v_temp_heats FROM furnace.temp_readings r
   WHERE r.recorded_by = p_sup AND r.recorded_at >= p_from AND r.recorded_at < p_to
     AND r.heat_id IN (SELECT heat_id FROM furnace.cycle_log WHERE (recorded_by = p_sup AND start_ts >= p_from AND start_ts < p_to)
                          OR (coalesce(finished_by, recorded_by) = p_sup AND finish_ts >= p_from AND finish_ts < p_to));
  SELECT coalesce(sum(net_kg), 0) INTO v_kg FROM furnace.charge_lines WHERE created_by = p_sup AND created_at >= p_from AND created_at < p_to;
  SELECT count(*) INTO v_temps FROM furnace.temp_readings WHERE recorded_by = p_sup AND recorded_at >= p_from AND recorded_at < p_to;
  SELECT count(*) INTO v_spectro FROM furnace.spectro_reports WHERE recorded_by = p_sup AND recorded_at >= p_from AND recorded_at < p_to;

  v_out  := least(40, round(v_done * 40.0 / 12));
  v_on   := CASE WHEN v_timed > 0 THEN round(30.0 * v_ontime / v_timed) ELSE 0 END;
  v_real := CASE WHEN v_taps > 0 THEN 1 - v_burst::numeric / v_taps ELSE 1 END;
  v_temp := CASE WHEN v_touched > 0 THEN v_temp_heats::numeric / v_touched ELSE 1 END;
  v_spec := CASE WHEN v_cast > 0 THEN v_cast_spectro::numeric / v_cast ELSE 1 END;
  v_cw   := CASE WHEN 'scale' = ANY (p_problems) OR v_cast = 0 THEN 1 ELSE v_cast_weighed::numeric / v_cast END;
  v_ho   := CASE WHEN p_handed IS NOT NULL AND p_handed <= p_planned_end + interval '30 minutes' THEN 5 ELSE 0 END;
  v_disc := round(10 * v_real + 5 * v_temp + 5 * v_spec + 5 * v_cw) + v_ho;

  RETURN jsonb_build_object(
    'score', v_out + v_on + v_disc, 'output', v_out, 'onTime', v_on, 'discipline', v_disc,
    'stagesDone', v_done, 'stagesTimed', v_timed, 'stagesOnTime', v_ontime, 'heatsFinished', v_heats_finished,
    'kgCharged', v_kg, 'taps', v_taps, 'burstTaps', v_burst, 'heatsTouched', v_touched, 'heatsWithTemp', v_temp_heats,
    'temps', v_temps, 'spectro', v_spectro, 'heatsCast', v_cast, 'castWithSpectro', v_cast_spectro,
    'castWeighed', v_cast_weighed, 'handoverOnTime', v_ho = 5);
END;
$$;

CREATE OR REPLACE FUNCTION furnace.shift_json(s furnace.shifts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'key', s.idempotency_key, 'supervisor', (SELECT username FROM common.users WHERE id = s.supervisor_id),
    'supervisorId', s.supervisor_id, 'kind', s.shift_kind, 'date', s.shift_date, 'plannedEnd', s.planned_end,
    'startedAt', s.started_at, 'operators', s.operator_count, 'handedOverAt', s.handed_over_at,
    'problems', to_jsonb(s.problems), 'note', s.note,
    'stats', furnace.shift_stats(s.supervisor_id, s.started_at,
               coalesce(s.handed_over_at, least(now(), s.planned_end + interval '2 hours')),
               s.problems, s.handed_over_at, s.planned_end))
$$;

-- Start and hand over (saved on the phone first, sent with an idempotency_key) ---------------
CREATE OR REPLACE FUNCTION common.shift_start(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key  uuid := (p ->> 'idempotency_key')::uuid;
  v_at   timestamptz := greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '12 hours');
  v_ist  timestamp := v_at AT TIME ZONE 'Asia/Kolkata';
  v_h    int := extract(hour FROM v_ist);
  v_kind text := CASE WHEN v_h >= 6 AND v_h < 18 THEN 'day' ELSE 'night' END;
  v_date date := CASE WHEN v_kind = 'night' AND v_h < 6 THEN v_ist::date - 1 ELSE v_ist::date END;
BEGIN
  IF coalesce(furnace.shift_role(), '') <> 'supervisor' THEN
    RAISE EXCEPTION 'Only a Production Supervisor can start a shift' USING ERRCODE = '42501';
  END IF;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Missing key'; END IF;
  IF EXISTS (SELECT 1 FROM furnace.shifts WHERE idempotency_key = v_key) THEN RETURN 'saved'; END IF;
  -- An earlier shift never handed over: it ends where the new one starts (no note).
  UPDATE furnace.shifts SET handed_over_at = least(v_at, planned_end + interval '12 hours')
   WHERE supervisor_id = auth.uid() AND handed_over_at IS NULL;
  INSERT INTO furnace.shifts (idempotency_key, supervisor_id, shift_kind, shift_date, planned_end, started_at, operator_count)
  VALUES (v_key, auth.uid(), v_kind, v_date,
          CASE WHEN v_kind = 'day' THEN (v_date + time '20:00') AT TIME ZONE 'Asia/Kolkata'
               ELSE (v_date + 1 + time '08:00') AT TIME ZONE 'Asia/Kolkata' END,
          v_at, (p ->> 'operator_count')::smallint);
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION common.shift_handover(p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key uuid := (p ->> 'shift_key')::uuid;
  v_at  timestamptz := greatest(least(coalesce((p ->> 'at')::timestamptz, now()), now()), now() - interval '24 hours');
BEGIN
  IF coalesce(furnace.shift_role(), '') <> 'supervisor' THEN
    RAISE EXCEPTION 'Only a Production Supervisor can hand over a shift' USING ERRCODE = '42501';
  END IF;
  UPDATE furnace.shifts
     SET handed_over_at = greatest(v_at, started_at),
         problems = coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'problems', '[]'::jsonb))), '{}'),
         note = nullif(btrim(coalesce(p ->> 'note', '')), '')
   WHERE idempotency_key = v_key AND supervisor_id = auth.uid() AND handed_over_at IS NULL;
  RETURN 'saved';   -- already handed over (a re-send): nothing to change
END;
$$;

-- What a supervisor sees: his open shift (with score so far), the last handover, his streak.
CREATE OR REPLACE FUNCTION common.shift_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_streak int := 0;
  r record;
BEGIN
  IF coalesce(furnace.shift_role(), '') NOT IN ('supervisor', 'plant_head', 'admin_owner') THEN
    RAISE EXCEPTION 'This login has no shifts' USING ERRCODE = '42501';
  END IF;
  FOR r IN SELECT s FROM furnace.shifts s WHERE supervisor_id = auth.uid() AND handed_over_at IS NOT NULL ORDER BY started_at DESC LIMIT 30 LOOP
    EXIT WHEN (furnace.shift_json(r.s) -> 'stats' ->> 'score')::int < 75;
    v_streak := v_streak + 1;
  END LOOP;
  RETURN jsonb_build_object(
    'open', (SELECT furnace.shift_json(s) FROM furnace.shifts s WHERE supervisor_id = auth.uid() AND handed_over_at IS NULL),
    'last', (SELECT furnace.shift_json(s) FROM furnace.shifts s WHERE supervisor_id = auth.uid() AND handed_over_at IS NOT NULL ORDER BY started_at DESC LIMIT 1),
    'lastHandover', (SELECT jsonb_build_object('supervisor', (SELECT username FROM common.users WHERE id = s.supervisor_id),
                       'at', s.handed_over_at, 'problems', to_jsonb(s.problems), 'note', s.note)
                       FROM furnace.shifts s WHERE s.handed_over_at IS NOT NULL ORDER BY s.handed_over_at DESC LIMIT 1),
    'streak', v_streak);
END;
$$;

-- Admin only: every shift in a period, and the furnace timeline (who started each stage).
CREATE OR REPLACE FUNCTION common.shift_board(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF coalesce(furnace.shift_role(), '') <> 'admin_owner' THEN
    RAISE EXCEPTION 'Only Admin can see all shifts' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'shifts', coalesce((SELECT jsonb_agg(furnace.shift_json(s) ORDER BY s.started_at DESC) FROM furnace.shifts s
                        WHERE s.started_at < p_to AND coalesce(s.handed_over_at, now()) >= p_from), '[]'::jsonb),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('heatNo', h.heat_no, 'furnace', h.furnace_code, 'stage', c.stage,
                          'start', c.start_ts, 'finish', c.finish_ts, 'by', (SELECT username FROM common.users WHERE id = c.recorded_by),
                          'finishedBy', (SELECT username FROM common.users WHERE id = coalesce(c.finished_by, c.recorded_by))) ORDER BY c.start_ts)
                        FROM furnace.cycle_log c JOIN furnace.heats h ON h.id = c.heat_id
                       WHERE c.start_ts < p_to AND coalesce(c.finish_ts, now()) >= p_from), '[]'::jsonb));
END;
$$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f, n.nspname AS s FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'common' AND p.proname IN ('shift_start', 'shift_handover', 'shift_me', 'shift_board'))
               OR (n.nspname = 'furnace' AND p.proname IN ('shift_stats', 'shift_json', 'shift_role', 'cycle_log_finished_by')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.f);
    IF r.s = 'common' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.f);
    ELSE
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.f);
    END IF;
  END LOOP;
END $$;
