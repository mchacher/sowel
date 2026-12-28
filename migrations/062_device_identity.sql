-- Spec 265: a device keeps its identity when its integration renames it, and a
-- device or a key an equipment uses is kept when the integration drops it.

-- When the integration stopped announcing a device that equipments use. NULL for
-- every device it announces.
ALTER TABLE devices ADD COLUMN missing_since TEXT;

-- The device this one may be under a new source id: same address, same model.
-- Kept here until the integration says whether the former source id is gone, which
-- may take a restart when several networks have to answer.
ALTER TABLE devices ADD COLUMN renamed_from TEXT;

-- The source id the device had when its integration last said which devices are
-- gone, if it has taken another one since. Going back to it needs no waiting.
ALTER TABLE devices ADD COLUMN settled_source_id TEXT;

-- When the device was last announced (ms). Of two names of one device, the later
-- one is its name now.
ALTER TABLE devices ADD COLUMN announced_at INTEGER;

-- Whether the device announces the key: 'announced', the ISO date since when it
-- does not while an equipment is bound to it, 'reports' for a value that arrives
-- without being announced (some batteries), NULL not known (a row from before).
ALTER TABLE device_data ADD COLUMN announcement TEXT;
ALTER TABLE device_orders ADD COLUMN announcement TEXT;
