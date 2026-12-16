-- Spec 236 — equipments exposed to voice assistants through the Matter bridge.
-- A row exists only once an admin has touched the equipment's Matter row:
-- no row means hidden. The pairing identity (fabrics, keys, endpoint numbers)
-- is NOT here: matter.js keeps it in its own storage directory, outside backups.
CREATE TABLE matter_exposures (
  equipment_id TEXT PRIMARY KEY REFERENCES equipments(id) ON DELETE CASCADE,
  exposed INTEGER NOT NULL DEFAULT 0,
  voice_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
