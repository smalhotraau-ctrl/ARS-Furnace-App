-- Migration: Action Taken Report (ATR) on batch costing sheets (owner decision, Dec 2026).
--
-- In plain words: when a costing sheet has figures outside their approved limit (output % off
-- expected, fuel or a process cost over target, composition outside the grade range, or a loss),
-- they are listed together at the bottom of the sheet and the Plant Head writes one report on the
-- action taken, before completing the sheet. This adds four boxes to each costing sheet: the list
-- of figures, the report, who wrote it and when. The Owner reads it when acknowledging the sheet.
-- Plant Head and Owner only, like the rest of the sheet. If the Plant Head changes the report after
-- the Owner acknowledged, the sheet waits for the Owner again (existing rule). Nothing is deleted;
-- existing sheets get an empty report.

ALTER TABLE furnace.batch_costing_sheets
  ADD COLUMN IF NOT EXISTS atr_issues  jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS atr_text    text,
  ADD COLUMN IF NOT EXISTS atr_by      uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS atr_at      timestamptz;
