-- Migration: Action Taken Report (ATR) on batch costing sheets (owner decision, Dec 2026).
--
-- In plain words: when a costing sheet has a figure outside its approved limit (output % off
-- expected, fuel or a process cost over target, composition outside the grade range, or a loss),
-- the Plant Head writes what action was taken for each one before completing the sheet. This adds
-- three boxes to each costing sheet: the report itself (one line per figure), who wrote it and when.
-- The Owner reads it when acknowledging the sheet. Plant Head and Owner only, like the rest of the
-- sheet. If the Plant Head changes the report after the Owner acknowledged, the sheet waits for
-- the Owner again (existing rule). Nothing is deleted; existing sheets get an empty report.

ALTER TABLE furnace.batch_costing_sheets
  ADD COLUMN IF NOT EXISTS atr     jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS atr_by  uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS atr_at  timestamptz;
