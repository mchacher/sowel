-- Spec 258: the energy a charge session took from the home battery. A window
-- estimate like `est_grid_hp_wh`, scaled to the charger's meter when it is read.
-- Not to be confused with `battery_start` / `battery_end`, the car's own level.
ALTER TABLE ev_charge_sessions ADD COLUMN battery_wh REAL NOT NULL DEFAULT 0;
