import type { FastifyInstance } from "fastify";
import type { AnnexManager } from "../../annexes/annex-manager.js";
import { AnnexError } from "../../annexes/annex-manager.js";
import type { AnnexDiscovery } from "../../annexes/annex-discovery.js";
import { pathIsUnder, requireAdmin } from "../../auth/auth-middleware.js";
import type { UserManager } from "../../auth/user-manager.js";

// Spec 230 — annexes: Solite boxes attached to this Sowel. Reads for any
// session, writes for the administrators (the global mutation gate already
// refuses them to a standard user; the hook below says it here too). The token
// is never in an answer: `Annex` has no field for it.

const nameSchema = { type: "string", minLength: 1, maxLength: 64, pattern: "\\S" };
const addressSchema = { type: "string", minLength: 1, maxLength: 255 };
const zoneIdSchema = { type: "string", minLength: 1, maxLength: 64 };

const attachBodySchema = {
  type: "object",
  required: ["address", "code", "name", "parentZoneId"],
  additionalProperties: false,
  properties: {
    address: addressSchema,
    code: { type: "string", pattern: "^[0-9]{6}$" },
    name: nameSchema,
    parentZoneId: zoneIdSchema,
  },
};

const updateBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: { address: addressSchema, name: nameSchema, parentZoneId: zoneIdSchema },
};

interface AnnexesDeps {
  annexManager: AnnexManager;
  /** The session user's language, for the names of what runs on a box. Absent: English. */
  userManager?: Pick<UserManager, "getById">;
  /** The boxes heard on the network (slice E). Absent: the list is empty. */
  discovery?: Pick<AnnexDiscovery, "list">;
}

export function registerAnnexRoutes(app: FastifyInstance, deps: AnnexesDeps): void {
  const { annexManager, userManager, discovery } = deps;

  app.addHook("onRequest", async (request, reply) => {
    if (pathIsUnder(request, "/api/v1/annexes") && request.method !== "GET") {
      requireAdmin(request, reply);
    }
  });

  const refuse = (
    err: unknown,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  ) => {
    if (err instanceof AnnexError) return reply.code(err.status).send({ error: err.message });
    throw err;
  };

  // GET /api/v1/annexes
  app.get("/api/v1/annexes", async () => annexManager.getAll());

  // GET /api/v1/annexes/discovered — the Solite boxes heard on the network in
  // the last minute (FR13), for the attach form. Administrators only: the hook
  // above lets every GET through. Empty when Sowel hears no multicast (a bridge
  // network), in shadow mode, or when the mDNS socket could not open. Declared
  // before `/:id`; Fastify matches the static path first in any case.
  app.get("/api/v1/annexes/discovered", async (request, reply) => {
    requireAdmin(request, reply);
    if (reply.sent) return reply;
    return discovery ? discovery.list() : [];
  });

  // GET /api/v1/annexes/:id
  app.get<{ Params: { id: string } }>("/api/v1/annexes/:id", async (request, reply) => {
    const annex = annexManager.getById(request.params.id);
    if (!annex) return reply.code(404).send({ error: "Annex not found" });
    return annex;
  });

  // GET /api/v1/annexes/:id/automations — what runs on the box (FR12), any
  // session; the last known while the annex is not connected. `?lang=`: the
  // interface's language, for the box's recipe names; else the user's
  // preferred language; else the box's own names.
  app.get<{ Params: { id: string }; Querystring: { lang?: string } }>(
    "/api/v1/annexes/:id/automations",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { lang: { type: "string", pattern: "^[a-z]{2}$" } },
        },
      },
    },
    async (request, reply) => {
      const userId = request.auth?.userId;
      const lang =
        request.query.lang ||
        (userId && userManager?.getById(userId)?.preferences?.language) ||
        "en";
      const automations = annexManager.getAutomations(request.params.id, lang);
      if (!automations) return reply.code(404).send({ error: "Annex not found" });
      return automations;
    },
  );

  // POST /api/v1/annexes — 201 for a new annex, 200 for the same box attached again.
  app.post<{ Body: { address: string; code: string; name: string; parentZoneId: string } }>(
    "/api/v1/annexes",
    { schema: { body: attachBodySchema } },
    async (request, reply) => {
      try {
        const origin = request.headers.origin;
        const { annex, created } = await annexManager.attach({
          ...request.body,
          sowelUrl: typeof origin === "string" ? origin : undefined,
        });
        return reply.code(created ? 201 : 200).send(annex);
      } catch (err) {
        return refuse(err, reply);
      }
    },
  );

  // PUT /api/v1/annexes/:id
  app.put<{
    Params: { id: string };
    Body: { address?: string; name?: string; parentZoneId?: string };
  }>("/api/v1/annexes/:id", { schema: { body: updateBodySchema } }, async (request, reply) => {
    try {
      return annexManager.update(request.params.id, request.body ?? {});
    } catch (err) {
      return refuse(err, reply);
    }
  });

  // DELETE /api/v1/annexes/:id
  app.delete<{ Params: { id: string } }>("/api/v1/annexes/:id", async (request, reply) => {
    try {
      await annexManager.remove(request.params.id);
      return reply.code(204).send();
    } catch (err) {
      return refuse(err, reply);
    }
  });
}
