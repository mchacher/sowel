import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuditLogger } from "../../core/audit-logger.js";
import type { UserManager } from "../../auth/user-manager.js";
import { requireAdmin } from "../../auth/auth-middleware.js";
import { probe } from "../../services/probe.js";
import { ServiceError } from "../../services/service-error.js";
import type { ServiceWiring } from "../../services/service-wiring.js";
import type { SetupRunner } from "../../services/setup-runner.js";
import type { CapabilityInfo, SetupRequest } from "../../shared/types.js";
import { buildActor } from "../audit-context.js";
import { answerServiceError } from "./services.js";

// Spec 243 — an integration set up with its services, and the services that run
// elsewhere. Administrators only, reads included.

const text = { type: "string", maxLength: 1024 };
const id = { type: "string", minLength: 1, maxLength: 64 };
const values = { type: "object", maxProperties: 20, additionalProperties: text };
const inputs = {
  type: "object",
  maxProperties: 50,
  additionalProperties: { type: ["string", "boolean"], maxLength: 1024 },
};
// One flat shape, not a `oneOf`: Fastify's validator drops the properties a branch
// does not know, on the very object the next branch then reads.
const when = (kind: string, then: object) => ({
  if: { required: ["kind"], properties: { kind: { const: kind } } },
  then,
});
const choice = {
  type: "object",
  required: ["kind"],
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["instance", "new", "external", "none"] },
    instanceIds: { type: "array", maxItems: 20, items: id },
    serviceId: id,
    name: { type: "string", minLength: 1, maxLength: 60 },
    inputs,
    keptData: { type: "string", minLength: 1, maxLength: 128 },
    key: id,
    values,
  },
  allOf: [
    when("instance", { required: ["instanceIds"] }),
    when("new", { required: ["serviceId"] }),
    when("external", { anyOf: [{ required: ["key"] }, { required: ["values"] }] }),
  ],
};
const setupSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    confirmed: { type: "boolean" },
    // A setting may hold a key or a certificate, longer than an input.
    settings: {
      type: "object",
      maxProperties: 100,
      additionalProperties: { type: "string", maxLength: 8192 },
    },
    sources: {
      type: "object",
      maxProperties: 10,
      additionalProperties: choice,
    },
    alsoFor: {
      type: "object",
      maxProperties: 10,
      additionalProperties: { type: "array", maxItems: 50, uniqueItems: true, items: id },
    },
  },
};
const externalSchema = {
  type: "object",
  required: ["values"],
  additionalProperties: false,
  properties: { values },
};
const probeSchema = {
  type: "object",
  additionalProperties: false,
  properties: { capability: id, values, key: id },
  anyOf: [{ required: ["key"] }, { required: ["capability", "values"] }],
};

export interface SetupRoutesDeps {
  setupRunner: SetupRunner;
  serviceWiring: ServiceWiring;
  capabilities: Record<string, CapabilityInfo>;
  auditLogger: AuditLogger;
  userManager: UserManager;
}

export function registerSetupRoutes(app: FastifyInstance, deps: SetupRoutesDeps): void {
  const { setupRunner, serviceWiring, capabilities, auditLogger, userManager } = deps;
  const options = {
    preHandler: async (request: FastifyRequest, reply: FastifyReply) => {
      requireAdmin(request, reply);
      if (reply.sent) return reply;
    },
    errorHandler: answerServiceError,
  };
  const audit = (
    request: FastifyRequest,
    action: string,
    targetId: string,
    meta: Record<string, unknown>,
  ) =>
    auditLogger.log({
      ...buildActor(request, userManager),
      action,
      targetType: "integration",
      targetId,
      ip: request.ip,
      meta,
    });

  app.get("/api/v1/integrations/setup", options, async () => ({ job: setupRunner.view() }));

  app.delete("/api/v1/integrations/setup", options, async (_, reply) => {
    setupRunner.dismiss();
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string }; Body: SetupRequest }>(
    "/api/v1/integrations/:id/setup",
    { ...options, schema: { body: setupSchema } },
    async (request, reply) => {
      const { settings, sources, alsoFor } = request.body;
      const job = await setupRunner.start(request.params.id, request.body, request.auth?.userId);
      if (job.steps.some((s) => s.kind === "package")) {
        audit(request, "plugin.install", request.params.id, { type: "integration" });
      }
      // Which settings and which kind of source, never a value: it may be a password.
      audit(request, "integration.setup", request.params.id, {
        settings: Object.keys(settings ?? {}),
        sources: Object.fromEntries(Object.entries(sources ?? {}).map(([k, c]) => [k, c.kind])),
        ...(alsoFor ? { alsoFor } : {}),
      });
      return reply.code(202).send(job);
    },
  );

  app.get("/api/v1/services/capabilities", options, async () => capabilities);

  app.get("/api/v1/services/external", options, async () => serviceWiring.externals());

  app.put<{ Params: { key: string }; Body: { values: Record<string, string> } }>(
    "/api/v1/services/external/:key",
    { ...options, schema: { body: externalSchema } },
    async (request, reply) => {
      const { capability } = serviceWiring.externalValues(request.params.key);
      const job = await setupRunner.changeExternal(
        request.params.key,
        request.body.values,
        request.auth?.userId,
      );
      audit(request, "service.external.update", request.params.key, {
        capability,
        fields: Object.keys(request.body.values),
      });
      return reply.code(202).send(job);
    },
  );

  // With a key, the password in use completes what the browser never had.
  app.post<{ Body: { capability?: string; values?: Record<string, string>; key?: string } }>(
    "/api/v1/services/probe",
    { ...options, schema: { body: probeSchema } },
    async (request) => {
      const { key, values: typed = {} } = request.body;
      const capability = key
        ? serviceWiring.externalValues(key).capability
        : request.body.capability;
      if (!capability) throw new ServiceError(400, "invalid_requirement", "No capability given");
      const full = key ? serviceWiring.mergeExternal(key, typed) : typed;
      return { result: await probe(capabilities[capability], full) };
    },
  );
}
