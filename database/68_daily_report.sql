-- Migration 68: Daily report for the Admin (owner decision, 25 Dec 2026).
--
-- One report per calendar day, 12:00 am to 12:00 am India time. A heat counts on the day its
-- Cleaning finished, so a heat that runs past midnight is counted once. Today's report is live;
-- a past day's report is saved the first time anyone opens it and never changes after that
-- (a correction made later shows in the later day's figures, not the saved one).
-- No payment tracking (owner decision): the bills section shows only the value of bills checked.
-- Admin only. Reads only; the one write is the saved copy in furnace.daily_reports.

CREATE TABLE IF NOT EXISTS furnace.daily_reports (
  day      date PRIMARY KEY,
  data     jsonb NOT NULL,
  made_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE furnace.daily_reports ENABLE ROW LEVEL SECURITY;   -- no policies: closed to the app
REVOKE ALL ON furnace.daily_reports FROM anon, authenticated;

CREATE OR REPLACE FUNCTION furnace.daily_report_build(p_day date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
WITH d AS (
  SELECT (p_day::timestamp AT TIME ZONE 'Asia/Kolkata') AS f,
         ((p_day + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') AS t
),
hs AS (   -- heats whose Cleaning finished in the day
  SELECT h.id, h.heat_no, h.furnace_code, h.grade_code, h.cycle_completed_at, h.lshs_litres,
         h.png_start_reading, h.png_end_reading, h.operator_count,
         (SELECT min(c.start_ts) FROM furnace.cycle_log c WHERE c.heat_id = h.id) AS started_at,
         (SELECT u.username FROM furnace.cycle_log c JOIN common.users u ON u.id = coalesce(c.finished_by, c.recorded_by)
            WHERE c.heat_id = h.id AND c.stage = 'cleaning' ORDER BY c.finish_ts DESC LIMIT 1) AS finished_by,
         (SELECT u.username FROM common.users u WHERE u.id = h.created_by) AS started_by,
         (SELECT coalesce(sum(cl.net_kg), 0) FROM furnace.charge_lines cl WHERE cl.heat_id = h.id) AS charged_kg,
         o.ingot_kg, o.dross_kg, o.casting_skip_reason, o.id AS output_id,
         s.final_cost_per_kg, s.selling_price,
         EXISTS (SELECT 1 FROM furnace.casting_weighments w WHERE w.heat_id = h.id AND w.removed_at IS NULL) AS cast_weighed,
         (SELECT count(*) FROM furnace.temp_readings r WHERE r.heat_id = h.id) AS temps,
         (SELECT count(*) FROM furnace.spectro_reports r WHERE r.heat_id = h.id) AS spectro
  FROM furnace.heats h
  LEFT JOIN furnace.heat_output o ON o.heat_id = h.id
  LEFT JOIN furnace.batch_costing_sheets s ON s.heat_id = h.id AND s.status = 'complete'
  , d
  WHERE h.cycle_completed_at >= d.f AND h.cycle_completed_at < d.t AND h.status <> 'Cancelled'
)
SELECT jsonb_build_object(
  'day', p_day,
  'heatsStarted', (SELECT count(*) FROM furnace.heats h, d WHERE h.created_at >= d.f AND h.created_at < d.t AND h.status <> 'Cancelled'),
  'heats', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'heatNo', heat_no, 'furnace', furnace_code, 'grade', grade_code,
      'startedBy', started_by, 'finishedBy', finished_by,
      'cycleHours', round((extract(epoch FROM cycle_completed_at - started_at) / 3600)::numeric, 1),
      'chargedKg', round(charged_kg), 'ingotKg', round(ingot_kg), 'drossKg', round(dross_kg),
      'costPerKg', round(final_cost_per_kg, 2), 'sellPerKg', round(selling_price, 2),
      'margin', CASE WHEN final_cost_per_kg IS NOT NULL AND ingot_kg IS NOT NULL
                     THEN round((selling_price - final_cost_per_kg) * ingot_kg) END,
      'castWeighed', cast_weighed, 'castSkipReason', casting_skip_reason,
      'fuelLitres', lshs_litres, 'pngScm', png_end_reading - png_start_reading,
      'operators', operator_count, 'temps', temps, 'spectro', spectro
    ) ORDER BY cycle_completed_at) FROM hs), '[]'::jsonb),
  'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', name, 'kg', kg) ORDER BY kg DESC) FROM (
      SELECT coalesce(m.name, cl.material_code) AS name, round(sum(cl.net_kg)) AS kg
      FROM furnace.charge_lines cl JOIN hs ON hs.id = cl.heat_id
      LEFT JOIN furnace.materials m ON m.code = cl.material_code
      GROUP BY 1) z), '[]'::jsonb),
  'trucks', (SELECT jsonb_build_object('count', count(*), 'kg',
      coalesce(round(sum((SELECT sum(l.kg) FROM material.inward_lines l WHERE l.inward_entry_id = e.id))), 0))
      FROM material.inward_entries e, d WHERE e.entered_at >= d.f AND e.entered_at < d.t AND e.removed_at IS NULL),
  'iqcLots', (SELECT jsonb_build_object('count', count(*), 'kg',
      coalesce(round((SELECT sum(w.kg) FROM material.iqc_weighments w JOIN material.iqc_lots l2 ON l2.id = w.lot_id, d
                       WHERE l2.finished_at >= d.f AND l2.finished_at < d.t AND l2.removed_at IS NULL AND w.cancelled_at IS NULL)), 0))
      FROM material.iqc_lots l, d WHERE l.finished_at >= d.f AND l.finished_at < d.t AND l.removed_at IS NULL),
  'billsChecked', (SELECT jsonb_build_object('count', count(DISTINCT e.id),
      'value', coalesce(round(sum(l.kg * l.rate_per_kg)), 0),
      'grns', coalesce(jsonb_agg(DISTINCT e.doc_no), '[]'::jsonb))
      FROM material.inward_entries e LEFT JOIN material.inward_lines l ON l.inward_entry_id = e.id, d
      WHERE e.verified_at >= d.f AND e.verified_at < d.t AND e.removed_at IS NULL),
  'breakdowns', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'machine', coalesce(m.name, k.machine_code), 'problem', k.problem,
      'status', maintenance.ticket_status(k.id)) ORDER BY k.reported_at)
      FROM maintenance.tickets k LEFT JOIN maintenance.machines m ON m.code = k.machine_code, d
      WHERE k.reported_at >= d.f AND k.reported_at < d.t), '[]'::jsonb),
  'machineChecks', (SELECT count(*) FROM maintenance.check_runs r, d WHERE r.filled_at >= d.f AND r.filled_at < d.t),
  'gatePasses', (SELECT count(*) FROM maintenance.gate_passes g, d WHERE g.created_at >= d.f AND g.created_at < d.t),
  'indents', (SELECT count(*) FROM purchase.indents i, d WHERE i.raised_at >= d.f AND i.raised_at < d.t),
  'dispatches', (SELECT jsonb_build_object('count', count(*), 'kg', coalesce(round(sum(x.kg_dispatched)), 0))
      FROM furnace.dispatches x, d WHERE x.created_at >= d.f AND x.created_at < d.t),
  'open', jsonb_build_object(
      'weightsPending', (SELECT count(*) FROM furnace.heats WHERE status = 'Awaiting Weighment'),
      'verifyPending', (SELECT count(*) FROM furnace.heats WHERE status = 'Output Entered'),
      'costingToAck', (SELECT count(*) FROM furnace.batch_costing_sheets WHERE status = 'complete' AND acknowledged_at IS NULL),
      'trucksWaitingIqc', (SELECT count(*) FROM material.inward_entries e WHERE e.removed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM material.iqc_lots l WHERE l.inward_entry_id = e.id AND l.removed_at IS NULL AND l.finished_at IS NOT NULL)))
)
$$;
REVOKE ALL ON FUNCTION furnace.daily_report_build(date) FROM PUBLIC, anon, authenticated;

-- What the app calls. Admin only. Today (or a future day): live, not saved. A past day: saved copy,
-- made the first time it is opened.
CREATE OR REPLACE FUNCTION common.daily_report(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  saved furnace.daily_reports%ROWTYPE;
  built jsonb;
BEGIN
  IF NOT furnace.has_role(ARRAY['admin_owner']) THEN
    RAISE EXCEPTION 'Only the Admin can see the daily report.';
  END IF;
  IF p_day >= today THEN
    RETURN furnace.daily_report_build(p_day) || jsonb_build_object('live', true, 'madeAt', now());
  END IF;
  SELECT * INTO saved FROM furnace.daily_reports WHERE day = p_day;
  IF FOUND THEN
    RETURN saved.data || jsonb_build_object('live', false, 'madeAt', saved.made_at);
  END IF;
  built := furnace.daily_report_build(p_day);
  INSERT INTO furnace.daily_reports (day, data) VALUES (p_day, built) ON CONFLICT (day) DO NOTHING;
  RETURN built || jsonb_build_object('live', false, 'madeAt', now());
END
$$;
REVOKE ALL ON FUNCTION common.daily_report(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION common.daily_report(date) TO authenticated;
