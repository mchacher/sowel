-- Spec 238 — the services Sowel installs and runs beside itself.
CREATE TABLE managed_service_instances (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,              -- id in services/registry.json
  name TEXT NOT NULL UNIQUE,             -- the admin's name
  container_name TEXT NOT NULL UNIQUE,
  entry TEXT NOT NULL,                   -- JSON, the catalog entry it runs: the
                                         -- catalog may move on or drop it
  previous_entry TEXT,                   -- JSON, for the rollback of an update
  inputs TEXT NOT NULL DEFAULT '{}',     -- JSON
  secrets TEXT NOT NULL DEFAULT '{}',    -- JSON, never in an API answer
  external TEXT NOT NULL DEFAULT '{}',   -- JSON, capabilities met by hand
  host_ports TEXT NOT NULL DEFAULT '{}', -- JSON, ports bound on 127.0.0.1
  desired TEXT NOT NULL DEFAULT 'running', -- 'running' | 'stopped', the admin's choice
  has_data INTEGER NOT NULL DEFAULT 0,   -- 1 once its volumes were made
  state TEXT NOT NULL,
  state_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Who takes a capability from which instance.
CREATE TABLE managed_service_links (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES managed_service_instances(id) ON DELETE CASCADE,
  consumer_kind TEXT NOT NULL,           -- 'plugin' | 'instance'
  consumer_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  written TEXT NOT NULL DEFAULT '{}',    -- JSON, settings last given to a plugin
  created_at TEXT NOT NULL,
  UNIQUE (instance_id, consumer_kind, consumer_id, capability)
);
