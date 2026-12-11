-- Migration: acknowledge dashboard exceptions that had no "acknowledge" yet (owner request, Dec 2026).
--
-- In plain words: Spectro exceptions (no Final report before casting), Plan vs Actual exceptions
-- (charged kg off the batch plan) and dispatch shortages are worked out by the app and stayed on
-- the dashboard for good. This adds one small list of acknowledgements: when the Plant Head or
-- Owner taps "Acknowledge", the item is recorded here (who, when, optional note) and leaves the
-- dashboard. Nothing on the floor is blocked or changed; nothing is deleted.

CREATE TABLE IF NOT EXISTS furnace.exception_acks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN ('spectro_final', 'plan_variance', 'dispatch_shortage')),
  ref              text NOT NULL,          -- the item: heat id, heat id + material, or dispatch id
  heat_id          uuid REFERENCES furnace.heats (id),
  acknowledged_by  uuid NOT NULL REFERENCES common.users (id),
  acknowledged_at  timestamptz NOT NULL DEFAULT now(),
  note             text,
  idempotency_key  uuid NOT NULL UNIQUE,
  UNIQUE (kind, ref)
);

ALTER TABLE furnace.exception_acks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exception_acks_select ON furnace.exception_acks;
CREATE POLICY exception_acks_select ON furnace.exception_acks FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['plant_head', 'admin_owner']));

DROP POLICY IF EXISTS exception_acks_insert ON furnace.exception_acks;
CREATE POLICY exception_acks_insert ON furnace.exception_acks FOR INSERT TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['plant_head', 'admin_owner']) AND acknowledged_by = auth.uid());

GRANT SELECT, INSERT ON furnace.exception_acks TO authenticated;
