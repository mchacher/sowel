-- Spec 230, slice A — annexes: Solite boxes attached to this Sowel. One row per
-- box, keyed in Sowel by its own id and on the box's side by `box_name` (the
-- box's network name, the same after a reset). `token` is the box's token for
-- this Sowel: never sent in an API answer, an event or a log line. The status
-- of the link lives in memory, not here. `zone_id` is the grafted zone, set by
-- the mirror (slice B).
CREATE TABLE annexes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  box_name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  token TEXT NOT NULL,
  version TEXT,
  parent_zone_id TEXT NOT NULL REFERENCES zones(id),
  zone_id TEXT REFERENCES zones(id) ON DELETE SET NULL,
  attached_at TEXT NOT NULL
);
