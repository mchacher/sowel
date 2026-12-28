import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuditLogger } from "../../core/audit-logger.js";
import type { UserManager } from "../../auth/user-manager.js";
import { requireAdmin } from "../../auth/auth-middleware.js";
import type { ServiceCatalog } from "../../services/service-catalog.js";
import type {
  InstallRequest,
  ReconfigureRequest,
  ServiceManager,
  UpdateRequest,
} from "../../services/service-manager.js";
import type { ServiceWiring } from "../../services/service-wiring.js";
import { buildManualInstall } from "../../services/manual-install.js";
import { OperationInProgressError } from "../../services/operation-lock.js";
import { LOG_TIME } from "../../services/log-entries.js";
import { ServiceError } from "../../services/service-error.js";
import { buildActor } from "../audit-context.js";

// Spec 238 — managed services. Administrators only, reads included: they carry
// logs, addresses and, on request, credentials.

const BASE = "/api/v1/services";
const LOG_LINES = 500;
const logEntriesQuery = {
  type: "object",
  properties: { since: { type: "string", format: "date-time", pattern: LOG_TIME.source } },
};

const valuesSchema = {
  type: "object",
  maxProperties: 50,
  additionalProperties: { type: ["string", "boolean"], maxLength: 1024 },
};
const requiresSchema = {
  type: "object",
  maxProperties: 10,
  additionalProperties: {
    type: "object",
    required: ["kind"],
    additionalProperties: false,
    properties: {
      kind: { type: "string", enum: ["instance", "external"] },
      instanceId: { type: "string", maxLength: 64 },
      values: {
        type: "object",
        maxProperties: 20,
        additionalProperties: { type: "string", maxLength: 1024 },
      },
    },
    if: { properties: { kind: { const: "instance" } } },
    then: { required: ["instanceId"] },
    else: { required: ["values"] },
  },
};
const nameSchema = { type: "string", minLength: 1, maxLength: 60 };

const installSchema = {
  type: "object",
  required: ["serviceId", "name"],
  additionalProperties: false,
  properties: {
    serviceId: { type: "string", maxLength: 40 },
    name: nameSchema,
    inputs: valuesSchema,
    requires: requiresSchema,
    start: { type: "boolean" },
    keptData: { type: "string", minLength: 1, maxLength: 128 },
    plugins: { type: "array", maxItems: 10, items: { type: "string", maxLength: 64 } },
  },
};
const reconfigureSchema = {
  type: "object",
  additionalProperties: false,
  properties: { name: nameSchema, inputs: valuesSchema, requires: requiresSchema },
};
const updateSchema = {
  type: ["object", "null"],
  additionalProperties: false,
  properties: { inputs: valuesSchema, requires: requiresSchema },
};
const uninstallSchema = {
  type: ["object", "null"],
  additionalProperties: false,
  properties: { deleteData: { type: "boolean" }, confirmName: { type: "string", maxLength: 60 } },
};
const recreateSchema = {
  type: ["object", "null"],
  additionalProperties: false,
  properties: { newData: { type: "boolean" } },
};
const linkSchema = {
  type: "object",
  required: ["instanceIds"],
  additionalProperties: false,
  properties: {
    instanceIds: { type: "array", maxItems: 20, items: { type: "string", maxLength: 64 } },
  },
};
const manualSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    inputs: valuesSchema,
    external: {
      type: "object",
      maxProperties: 10,
      additionalProperties: {
        type: "object",
        maxProperties: 20,
        additionalProperties: { type: "string", maxLength: 1024 },
      },
    },
  },
};

export interface ServiceRoutesDeps {
  serviceManager: ServiceManager;
  serviceCatalog: ServiceCatalog;
  serviceWiring: ServiceWiring;
  auditLogger: AuditLogger;
  userManager: UserManager;
}

type Id = { Params: { id: string } };

/** A refusal of the services, with the code the UI words it from. */
export function answerServiceError(err: unknown, _: FastifyRequest, reply: FastifyReply) {
  if (err instanceof ServiceError) {
    return reply.code(err.status).send({ error: err.message, code: err.code, ...err.details });
  }
  if (err instanceof OperationInProgressError) {
    return reply.code(409).send({ error: err.message, code: "busy", holder: err.holder });
  }
  throw err;
}

export function registerServiceRoutes(app: FastifyInstance, deps: ServiceRoutesDeps): void {
  const { serviceManager, serviceCatalog, serviceWiring, auditLogger, userManager } = deps;

  // On each route rather than on a path prefix: nothing to bypass by encoding.
  const preHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    requireAdmin(request, reply);
    if (reply.sent) return reply;
  };

  const audit = (
    request: FastifyRequest,
    action: string,
    targetId: string,
    meta: Record<string, unknown>,
  ): void => {
    auditLogger.log({
      ...buildActor(request, userManager),
      action: `service.${action}`,
      targetType: "service",
      targetId,
      ip: request.ip,
      meta,
    });
  };

  const options = { preHandler, errorHandler: answerServiceError };

  app.get(`${BASE}/availability`, options, async () => serviceManager.availability());

  // `refresh`: read the published catalogue now. In words: nothing is coerced (#452).
  // Unreachable, the one known is given.
  app.get<{ Querystring: { refresh?: "true" | "false" } }>(
    `${BASE}/catalog`,
    {
      ...options,
      schema: {
        querystring: { type: "object", properties: { refresh: { enum: ["true", "false"] } } },
      },
    },
    async (request) => {
      if (request.query.refresh === "true") await serviceCatalog.refresh();
      return serviceCatalog
        .list()
        .map((entry) => ({ ...entry, compatible: serviceCatalog.isCompatible(entry) }));
    },
  );

  app.get(`${BASE}/host/serial-devices`, options, async () => serviceManager.serialDevices());

  app.get(`${BASE}/instances`, options, async () => serviceManager.list());

  app.get<Id>(`${BASE}/instances/:id`, options, async (request) =>
    serviceManager.get(request.params.id),
  );

  app.post<{ Body: InstallRequest }>(
    `${BASE}/instances`,
    { ...options, schema: { body: installSchema } },
    async (request, reply) => {
      const { instance } = await serviceManager.install(request.body, request.auth?.userId);
      audit(request, "install", instance.id, {
        service: instance.serviceId,
        name: instance.name,
        start: request.body.start !== false,
      });
      return reply.code(202).send(instance);
    },
  );

  app.put<Id & { Body: ReconfigureRequest }>(
    `${BASE}/instances/:id`,
    { ...options, schema: { body: reconfigureSchema } },
    async (request, reply) => {
      const { instance } = await serviceManager.reconfigure(
        request.params.id,
        request.body,
        request.auth?.userId,
      );
      // Which inputs, not their values: a source may carry a password.
      audit(request, "reconfigure", instance.id, {
        name: instance.name,
        inputs: Object.keys(request.body.inputs ?? {}),
        requires: Object.keys(request.body.requires ?? {}),
      });
      return reply.code(202).send(instance);
    },
  );

  app.delete<Id & { Body: { deleteData?: boolean; confirmName?: string } | null }>(
    `${BASE}/instances/:id`,
    { ...options, schema: { body: uninstallSchema } },
    async (request, reply) => {
      const body = request.body ?? {};
      const { instance } = await serviceManager.uninstall(request.params.id, body);
      audit(request, "uninstall", instance.id, {
        name: instance.name,
        deleteData: body.deleteData === true,
      });
      return reply.code(202).send(instance);
    },
  );

  const actions = {
    start: (id: string, userId?: string) => serviceManager.startInstance(id, userId),
    stop: (id: string) => serviceManager.stopInstance(id),
    restart: (id: string, userId?: string) => serviceManager.restartInstance(id, userId),
  };
  for (const [action, run] of Object.entries(actions)) {
    app.post<Id>(`${BASE}/instances/:id/${action}`, options, async (request) => {
      const instance = await run(request.params.id, request.auth?.userId);
      audit(request, action, instance.id, { name: instance.name });
      return instance;
    });
  }

  app.post<Id & { Body: { newData?: boolean } | null }>(
    `${BASE}/instances/:id/recreate`,
    { ...options, schema: { body: recreateSchema } },
    async (request, reply) => {
      const newData = request.body?.newData === true;
      const { instance } = await serviceManager.recreate(
        request.params.id,
        { newData },
        request.auth?.userId,
      );
      audit(request, "recreate", instance.id, { name: instance.name, newData });
      return reply.code(202).send(instance);
    },
  );

  app.post<Id & { Body: UpdateRequest | null }>(
    `${BASE}/instances/:id/update`,
    { ...options, schema: { body: updateSchema } },
    async (request, reply) => {
      const { instance } = await serviceManager.update(
        request.params.id,
        request.body ?? {},
        request.auth?.userId,
      );
      audit(request, "update", instance.id, {
        name: instance.name,
        from: instance.version,
        to: instance.updateVersion,
      });
      return reply.code(202).send(instance);
    },
  );

  // What the page shows, then asks again from its last line to follow it.
  app.get<Id & { Querystring: { since?: string } }>(
    `${BASE}/instances/:id/log-entries`,
    { ...options, schema: { querystring: logEntriesQuery } },
    async (request) => serviceManager.logEntries(request.params.id, request.query.since),
  );

  // The last lines as the service wrote them; all of it with `?all=true`, as a file.
  app.get<Id & { Querystring: { all?: string } }>(
    `${BASE}/instances/:id/logs`,
    options,
    async (request, reply) => {
      const all = request.query.all === "true";
      const text = await serviceManager.logs(request.params.id, all ? "all" : LOG_LINES);
      reply.type("text/plain; charset=utf-8").header("X-Content-Type-Options", "nosniff");
      if (all) {
        const { containerName } = serviceManager.get(request.params.id);
        reply.header("Content-Disposition", `attachment; filename="${containerName}.log"`);
      }
      return text;
    },
  );

  app.post<Id>(`${BASE}/instances/:id/secrets/reveal`, options, async (request, reply) => {
    const secrets = serviceManager.revealSecrets(request.params.id);
    audit(request, "reveal", request.params.id, {});
    reply.header("Cache-Control", "no-store");
    return secrets;
  });

  app.post<Id & { Body: { inputs?: object; external?: Record<string, Record<string, string>> } }>(
    `${BASE}/:id/manual`,
    { ...options, schema: { body: manualSchema } },
    async (request, reply) => {
      const entry = serviceCatalog.get(request.params.id);
      if (!entry) throw new ServiceError(404, "unknown_service", "Unknown service");
      reply.header("Cache-Control", "no-store");
      return buildManualInstall(
        entry,
        (request.body.inputs ?? {}) as Record<string, unknown>,
        request.body.external ?? {},
        // The address the admin reached Sowel by; the Host header is theirs, not a secret.
        request.headers.host ? `${request.protocol}://${request.headers.host}` : undefined,
      );
    },
  );

  // ── What a plugin needs (FR7) ──
  app.get<Id>("/api/v1/plugins/:id/requirements", options, async (request) =>
    serviceWiring.requirements(request.params.id),
  );

  app.put<{ Params: { id: string; capability: string }; Body: { instanceIds: string[] } }>(
    "/api/v1/plugins/:id/requirements/:capability",
    { ...options, schema: { body: linkSchema } },
    async (request) => {
      const { id, capability } = request.params;
      const { instanceIds } = request.body;
      await serviceWiring.link(id, capability, instanceIds);
      audit(request, instanceIds.length > 0 ? "link" : "detach", id, { capability, instanceIds });
      return serviceWiring.requirements(id);
    },
  );
}
