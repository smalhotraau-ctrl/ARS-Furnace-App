-- Migration: number of furnace operators on each heat (owner request, Dec 2026).
--
-- In plain words: adds one box to each heat, "furnace operators on this heat" (usually 6-7),
-- filled in by the Supervisor on the heat screen and printed on the heat sheet under
-- Man Power / Crew. Whole number from 1 to 50. Nothing else changes; existing heats start empty.

ALTER TABLE furnace.heats
  ADD COLUMN IF NOT EXISTS operator_count smallint CHECK (operator_count BETWEEN 1 AND 50);
