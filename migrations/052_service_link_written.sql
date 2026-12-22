-- Spec 238 — settings a link last gave to its plugin (JSON), to take them back
-- out of a list the admin also types in.
ALTER TABLE managed_service_links ADD COLUMN written TEXT NOT NULL DEFAULT '{}';
