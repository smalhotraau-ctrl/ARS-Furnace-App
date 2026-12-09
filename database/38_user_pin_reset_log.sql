-- Migration: log Owner PIN resets in common.user_change_requests.
--
-- PINs are never stored in readable form (only as the login password's one-way hash), so the
-- Owner cannot see a user's PIN. Instead the Owner can reset it: the Edge Function
-- reset-furnace-user-pin sets a new random 6-digit PIN, shows it to the Owner once, and writes a
-- row here with action = 'reset_pin' (already approved) so there is a record of who reset whose
-- PIN and when. Only this allowed-value list changes.
--
-- Apply after: 37_heat_fuel_and_charge_corrections.sql

ALTER TABLE common.user_change_requests DROP CONSTRAINT IF EXISTS user_change_requests_action_check;
ALTER TABLE common.user_change_requests ADD CONSTRAINT user_change_requests_action_check
  CHECK (action IN ('create', 'revoke', 'reset_pin'));
