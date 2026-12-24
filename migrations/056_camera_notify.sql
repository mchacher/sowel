-- Spec 251: the detections of a camera that notify, as JSON
-- {"kinds":["person"],"throttleMs":300000}. NULL = none, the default.
ALTER TABLE equipments ADD COLUMN camera_notify TEXT;
