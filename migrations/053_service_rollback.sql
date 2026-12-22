-- Spec 238 — an update in progress (JSON): what to go back to, with the copy of
-- the data, until the new version is known to work. NULL the rest of the time.
ALTER TABLE managed_service_instances ADD COLUMN rollback TEXT;
