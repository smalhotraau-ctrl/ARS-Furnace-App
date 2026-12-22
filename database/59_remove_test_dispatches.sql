-- Migration: remove the three test dispatches from August 2026 (owner request, 22 Dec 2026).
--
--   Sandhar  · invoice 1    · 13 Aug · AH26-01 5,000 kg
--   ABC      · invoice 1010 · 17 Aug · BH26-01 7,000 kg
--   TEST1111 · invoice 1    · 29 Aug · BH26-02 7,500 kg
--
-- Deleting a dispatch line gives its kg back to that heat's finished-goods stock (existing trigger
-- trg_decrement_fg_stock_on_dispatch), so AH26-01 returns to 5,500 kg, BH26-01 to 7,200 kg and
-- BH26-02 to 7,500 kg. Any dashboard acknowledgement of these dispatches is removed with them.
-- Only these three rows (by id) are touched.

DELETE FROM furnace.exception_acks
 WHERE ref IN ('f10061ae-3f90-4057-b2cc-8d20df7df038', 'f34f068a-36a8-4654-b1b9-e48ac5c144e3', 'f3fd3bf6-7a13-48b7-ab57-4ede2f9eaea0');
DELETE FROM furnace.dispatch_lines
 WHERE dispatch_id IN ('f10061ae-3f90-4057-b2cc-8d20df7df038', 'f34f068a-36a8-4654-b1b9-e48ac5c144e3', 'f3fd3bf6-7a13-48b7-ab57-4ede2f9eaea0');
DELETE FROM furnace.dispatches
 WHERE id IN ('f10061ae-3f90-4057-b2cc-8d20df7df038', 'f34f068a-36a8-4654-b1b9-e48ac5c144e3', 'f3fd3bf6-7a13-48b7-ab57-4ede2f9eaea0');
