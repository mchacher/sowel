-- Spec 230, slice B — the annex mirrored. The rooms and equipments of a Solite
-- box become Sowel zones and equipments; these columns say whose they are
-- (`annex_id`) and which row of the box they mirror (`annex_remote_id`, the
-- box's own id). Both NULL for every row Sowel owns, so a database with no
-- annex reads exactly as before. A mirrored row is changed only by the mirror
-- (spec 230, FR9). Devices need no column: an annex's devices have
-- `integration_id = 'solite'` and `source_device_id = '<annexId>/<box device id>'`.
ALTER TABLE zones ADD COLUMN annex_id TEXT REFERENCES annexes(id);
ALTER TABLE zones ADD COLUMN annex_remote_id TEXT;
ALTER TABLE equipments ADD COLUMN annex_id TEXT REFERENCES annexes(id);
ALTER TABLE equipments ADD COLUMN annex_remote_id TEXT;
CREATE UNIQUE INDEX idx_zones_annex_remote ON zones(annex_id, annex_remote_id) WHERE annex_id IS NOT NULL;
CREATE UNIQUE INDEX idx_equipments_annex_remote ON equipments(annex_id, annex_remote_id) WHERE annex_id IS NOT NULL;
