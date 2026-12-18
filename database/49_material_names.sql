-- Migration: clear, distinct names for furnace materials (owner decision, 18 Dec 2026).
--
-- Many materials shared generic names ("Aluminium Scrap", "Scrap"), so the charge tiles were
-- indistinguishable. Only NAMES change: codes stay the same, so past heats, costing sheets and
-- reports are unaffected. Adds Car Wheel Scrap, which also goes into the furnace.
-- SCRAP ("Scrap Aluminium") is left as it is here; merging it into LOCAL TENSE is a separate step.

UPDATE furnace.materials AS m
SET name = v.name, updated_at = now()
FROM (VALUES
  ('ALIN',            'Aluminium Ingot (Purchased / Correction)'),
  ('ALTERNATOR',      'Alternator Scrap'),
  ('LOCAL TENSE',     'Aluminium Tense (Local)'),
  ('BREAKSHOE',       'Brake Shoe Scrap'),
  ('LOCAL TT',        'Taint Tabor Scrap (Local TT)'),
  ('COPPER',          'Copper'),
  ('RADIATOR',        'Radiator Scrap'),
  ('WHEEL',           'Bike Wheel Scrap'),
  ('LIGHT COVER',     'Light Cover Scrap'),
  ('HIZN',            'High Zinc Material'),
  ('REJECTION INGOT', 'Rejection Ingot (own, re-melt)')
) AS v(code, name)
WHERE m.code = v.code;

INSERT INTO furnace.materials (code, name, active, created_by)
SELECT 'CAR WHEEL', 'Car Wheel Scrap', true, u.id
FROM common.users u
WHERE u.username = 'sarthak'
  AND NOT EXISTS (SELECT 1 FROM furnace.materials WHERE code = 'CAR WHEEL');
