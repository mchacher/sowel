-- Spec 265: a device keeps its identity when its integration renames it, and a
-- device or a key an equipment uses is kept when the integration drops it.

-- When the integration stopped announcing a device that equipments use. NULL for
-- every device it announces.
ALTER TABLE devices ADD COLUMN missing_since TEXT;

-- Whether the device's last announcement listed the key: 1 yes, 0 no while an
-- equipment is bound to it, NULL not known (a row from before this migration, or
-- a value that arrives without ever being announced, as some batteries do).
ALTER TABLE device_data ADD COLUMN announced INTEGER;
ALTER TABLE device_orders ADD COLUMN announced INTEGER;
