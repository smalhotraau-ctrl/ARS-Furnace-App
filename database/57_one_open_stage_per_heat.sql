-- Migration: a stage can be running only once at a time on a heat (owner request, Dec 2026).
--
-- Duplicate stage taps (e.g. Preheating tapped twice, 7 seconds apart on CL26-38) slipped past the
-- app's own checks. The database now refuses a second running (unfinished) entry for the same
-- stage on the same heat. Starting the same stage again after it was finished is still allowed.
-- The app drops a refused duplicate instead of retrying it.
--
-- Applies to stages started from 1 Dec 2026: the August test heat AH26-01 holds hundreds of old
-- duplicate entries, and cycle_log records are never edited or deleted. Nothing is changed or deleted.

CREATE UNIQUE INDEX IF NOT EXISTS one_open_stage_per_heat
  ON furnace.cycle_log (heat_id, stage)
  WHERE finish_ts IS NULL AND start_ts >= '2026-12-01 00:00:00+00';
