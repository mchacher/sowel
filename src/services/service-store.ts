import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { ServiceInstance } from "../shared/types.js";

interface InstanceRow {
  id: string;
  service_id: string;
  name: string;
  container_name: string;
  entry: string;
  previous_entry: string | null;
  rollback: string | null;
  inputs: string;
  secrets: string;
  external: string;
  host_ports: string;
  desired: string;
  has_data: number;
  state: string;
  state_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceLink {
  instanceId: string;
  consumerKind: "plugin" | "instance";
  consumerId: string;
  capability: string;
  /** Settings last written to a plugin, to take them back out of a list. */
  written: Record<string, string>;
}

type LinkKey = Omit<ServiceLink, "written">;

const COLUMNS = {
  name: "name",
  entry: "entry",
  previousEntry: "previous_entry",
  rollback: "rollback",
  inputs: "inputs",
  secrets: "secrets",
  external: "external",
  hostPorts: "host_ports",
  desired: "desired",
  hasData: "has_data",
  state: "state",
  stateReason: "state_reason",
} as const;

export type InstancePatch = Partial<Pick<ServiceInstance, keyof typeof COLUMNS>>;

const toInstance = (row: InstanceRow): ServiceInstance => ({
  id: row.id,
  serviceId: row.service_id,
  name: row.name,
  containerName: row.container_name,
  entry: JSON.parse(row.entry) as ServiceInstance["entry"],
  previousEntry: row.previous_entry
    ? (JSON.parse(row.previous_entry) as ServiceInstance["entry"])
    : null,
  rollback: row.rollback ? (JSON.parse(row.rollback) as ServiceInstance["rollback"]) : null,
  inputs: JSON.parse(row.inputs) as ServiceInstance["inputs"],
  secrets: JSON.parse(row.secrets) as ServiceInstance["secrets"],
  external: JSON.parse(row.external) as ServiceInstance["external"],
  hostPorts: JSON.parse(row.host_ports) as ServiceInstance["hostPorts"],
  desired: row.desired as ServiceInstance["desired"],
  hasData: row.has_data === 1,
  state: row.state as ServiceInstance["state"],
  stateReason: row.state_reason,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** The two tables of managed services (migration 051). */
export class ServiceStore {
  constructor(private db: Database.Database) {}

  list(): ServiceInstance[] {
    const rows = this.db
      .prepare("SELECT * FROM managed_service_instances ORDER BY created_at, name")
      .all() as InstanceRow[];
    return rows.map(toInstance);
  }

  get(id: string): ServiceInstance | null {
    const row = this.db.prepare("SELECT * FROM managed_service_instances WHERE id = ?").get(id) as
      InstanceRow | undefined;
    return row ? toInstance(row) : null;
  }

  insert(instance: ServiceInstance, requires: Record<string, string>): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO managed_service_instances
             (id, service_id, name, container_name, entry, previous_entry, inputs, secrets,
              external, host_ports, desired, has_data, state, state_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          instance.id,
          instance.serviceId,
          instance.name,
          instance.containerName,
          JSON.stringify(instance.entry),
          instance.previousEntry ? JSON.stringify(instance.previousEntry) : null,
          JSON.stringify(instance.inputs),
          JSON.stringify(instance.secrets),
          JSON.stringify(instance.external),
          JSON.stringify(instance.hostPorts),
          instance.desired,
          instance.hasData ? 1 : 0,
          instance.state,
          instance.stateReason,
          instance.createdAt,
          instance.updatedAt,
        );
      this.setRequires(instance.id, requires);
    })();
  }

  update(id: string, patch: InstancePatch): void {
    const keys = (Object.keys(patch) as Array<keyof typeof COLUMNS>).filter(
      (key) => patch[key] !== undefined,
    );
    if (keys.length === 0) return;
    const values = keys.map((key) => {
      const value = patch[key];
      if (typeof value === "boolean") return value ? 1 : 0;
      return typeof value === "object" && value !== null ? JSON.stringify(value) : value;
    });
    this.db
      .prepare(
        `UPDATE managed_service_instances
         SET ${keys.map((key) => `${COLUMNS[key]} = ?`).join(", ")}, updated_at = ?
         WHERE id = ?`,
      )
      .run(...values, new Date().toISOString(), id);
  }

  delete(id: string): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          "DELETE FROM managed_service_links WHERE consumer_kind = 'instance' AND consumer_id = ?",
        )
        .run(id);
      this.db.prepare("DELETE FROM managed_service_instances WHERE id = ?").run(id);
    })();
  }

  links(): ServiceLink[] {
    const rows = this.db
      .prepare(
        `SELECT instance_id AS instanceId, consumer_kind AS consumerKind,
                consumer_id AS consumerId, capability, written
         FROM managed_service_links ORDER BY created_at, rowid`,
      )
      .all() as Array<LinkKey & { written: string }>;
    return rows.map((row) => ({
      ...row,
      written: JSON.parse(row.written) as Record<string, string>,
    }));
  }

  addLink(link: LinkKey): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO managed_service_links
           (id, instance_id, consumer_kind, consumer_id, capability, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        link.instanceId,
        link.consumerKind,
        link.consumerId,
        link.capability,
        new Date().toISOString(),
      );
  }

  setWritten(link: LinkKey, written: Record<string, string>): void {
    this.db
      .prepare(
        `UPDATE managed_service_links SET written = ?
         WHERE instance_id = ? AND consumer_kind = ? AND consumer_id = ? AND capability = ?`,
      )
      .run(
        JSON.stringify(written),
        link.instanceId,
        link.consumerKind,
        link.consumerId,
        link.capability,
      );
  }

  removeLink(link: LinkKey): void {
    this.db
      .prepare(
        `DELETE FROM managed_service_links
         WHERE instance_id = ? AND consumer_kind = ? AND consumer_id = ? AND capability = ?`,
      )
      .run(link.instanceId, link.consumerKind, link.consumerId, link.capability);
  }

  /** What an instance takes from others: capability → provider instance. */
  requiresOf(instanceId: string): Record<string, string> {
    const requires: Record<string, string> = {};
    for (const link of this.links()) {
      if (link.consumerKind === "instance" && link.consumerId === instanceId) {
        requires[link.capability] = link.instanceId;
      }
    }
    return requires;
  }

  setRequires(instanceId: string, requires: Record<string, string>): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          "DELETE FROM managed_service_links WHERE consumer_kind = 'instance' AND consumer_id = ?",
        )
        .run(instanceId);
      for (const [capability, provider] of Object.entries(requires)) {
        this.addLink({
          instanceId: provider,
          consumerKind: "instance",
          consumerId: instanceId,
          capability,
        });
      }
    })();
  }
}
