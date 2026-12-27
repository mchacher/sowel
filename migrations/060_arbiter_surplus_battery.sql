-- Spec 258: the home battery's power beside each sample of the arbiter's surplus
-- series. The daily metrics need it to tell a surplus nobody took from one that a
-- battery ranked above the waiting load was storing.
--
-- NULL on every sample without a home battery, past ones included.

ALTER TABLE arbiter_surplus_log ADD COLUMN battery_w REAL;
