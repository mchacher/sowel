-- Spec 257 — a `windows` zone widget drives a zone's motorised windows, and the
-- `awnings` one (spec 115), offered by the UI but refused until now, is let in.
--
-- The widget family is constrained by a CHECK, and SQLite cannot alter one: the
-- table is recreated and its rows copied, exactly as migration 029 did. Its
-- header holds the reasoning (no `PRAGMA foreign_keys = off`: the runner's
-- transaction makes it a no-op, and no table references dashboard_widgets).
--
-- The CHECK now holds every family the "Add widget" dialog offers. It stays
-- narrower than the WidgetFamily union in types.ts (029 reports it).

CREATE TABLE dashboard_widgets_new (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('equipment', 'zone', 'recipe')),
  label TEXT,
  icon TEXT,
  equipment_id TEXT,
  zone_id TEXT,
  recipe_instance_id TEXT,
  family TEXT CHECK(family IN ('lights', 'shutters', 'awnings', 'windows', 'heating', 'sensors')),
  display_order INTEGER NOT NULL DEFAULT 0,
  config TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (equipment_id) REFERENCES equipments(id) ON DELETE CASCADE,
  FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE,
  FOREIGN KEY (recipe_instance_id) REFERENCES recipe_instances(id) ON DELETE CASCADE
);

INSERT INTO dashboard_widgets_new
  (id, type, label, icon, equipment_id, zone_id, recipe_instance_id, family, display_order, config, created_at)
SELECT
  id, type, label, icon, equipment_id, zone_id, recipe_instance_id, family, display_order, config, created_at
FROM dashboard_widgets;

DROP TABLE dashboard_widgets;

ALTER TABLE dashboard_widgets_new RENAME TO dashboard_widgets;
