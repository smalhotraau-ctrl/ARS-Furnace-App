-- Migration 52: Raw Material — mark the bills entered before bill photos started as checked
--
-- Plain-language summary (for the owner):
--   * Owner decision, 19 Dec 2026: the 40 trial bills entered at the gate before the bill photo
--     and office check went live (19 Dec 2026, 10:14 UTC) are marked as checked in one go,
--     without an office check, because they have no photo to check against.
--   * Each of them gets one line in its correction record saying exactly that, so anyone opening
--     the bill later can see it was not checked by the office. No kg, rate or party is changed.
--   * They are marked as checked by the Owner's login (the owner made this decision).
--   * Bills entered after the go-live time are not touched.
--
-- Separation: only material.* rows. Nothing reads, writes or links to furnace.*.
--
-- Safe to run more than once (only bills not yet verified are marked).
--
-- Apply after: 51_raw_material_office_check_photos_docs.sql

WITH owner_login AS (
  SELECT id FROM common.users WHERE can_switch_role AND active ORDER BY created_at LIMIT 1
),
marked AS (
  UPDATE material.inward_entries e
     SET verified_at = now(), verified_by = (SELECT id FROM owner_login)
   WHERE e.verified_at IS NULL
     AND e.photo_path IS NULL
     AND e.entered_at < '2026-12-19T10:14:41Z'
     AND EXISTS (SELECT 1 FROM owner_login)
  RETURNING e.id
)
INSERT INTO material.inward_corrections (inward_entry_id, field, old_value, new_value, reason, corrected_by)
SELECT m.id, 'note', NULL, NULL,
       'Entered before bill photos started. Marked as checked without an office check (Owner decision, 19 Dec 2026).',
       (SELECT id FROM owner_login)
  FROM marked m;
