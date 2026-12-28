-- Spec 263: 1 = the device's readings are used, its commands are never bound.
ALTER TABLE devices ADD COLUMN measures_only INTEGER NOT NULL DEFAULT 0;
