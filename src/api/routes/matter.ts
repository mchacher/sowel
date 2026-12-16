import type { FastifyInstance } from "fastify";
import { decodedPath, pathIsUnder, requireAdmin } from "../../auth/auth-middleware.js";
import type { MatterBridgeManager } from "../../matter/matter-bridge-manager.js";
import { MatterExposureError } from "../../matter/matter-exposure-store.js";
import type { MatterExposureStore } from "../../matter/matter-exposure-store.js";

// Spec 236 — the Matter bridge: its status, on/off switch, reset, and the
// per-equipment exposure. Admin only, reads included: the status carries the
// pairing codes, which let a controller pair the bridge.

const enabledBodySchema = {
  type: "object",
  required: ["enabled"],
  additionalProperties: false,
  properties: { enabled: { type: "boolean" } },
};

// The length of the voice name is checked in bytes by the store (the Matter
// limit), with its own message; the schema only bounds what is read at all.
const exposureBodySchema = {
  type: "object",
  required: ["exposed"],
  additionalProperties: false,
  properties: {
    exposed: { type: "boolean" },
    voiceName: { type: ["string", "null"], maxLength: 200 },
  },
};

interface MatterRouteDeps {
  matterBridge: MatterBridgeManager;
  matterExposures: MatterExposureStore;
}

const EQUIPMENT_MATTER_PATH = /^\/api\/v1\/equipments\/[^/]+\/matter$/;

export function registerMatterRoutes(app: FastifyInstance, deps: MatterRouteDeps): void {
  const { matterBridge, matterExposures } = deps;

  app.addHook("onRequest", async (request, reply) => {
    // The router decodes the path before matching: test the decoded one (`%6datter`).
    if (
      pathIsUnder(request, "/api/v1/matter") ||
      EQUIPMENT_MATTER_PATH.test(decodedPath(request))
    ) {
      requireAdmin(request, reply);
    }
  });

  app.get("/api/v1/matter", async () => matterBridge.getStatus());

  app.put<{ Body: { enabled: boolean } }>(
    "/api/v1/matter",
    { schema: { body: enabledBodySchema } },
    async (request) => matterBridge.setEnabled(request.body.enabled),
  );

  app.post("/api/v1/matter/reset", async (_request, reply) => {
    const { state } = matterBridge.getStatus();
    if (state !== "waiting_pairing" && state !== "paired") {
      return reply
        .code(409)
        .send({ error: "Turn the Matter bridge on before resetting its pairing" });
    }
    return matterBridge.reset();
  });

  app.get("/api/v1/matter/exposures", async () => matterExposures.listViews());

  app.put<{ Params: { id: string }; Body: { exposed: boolean; voiceName?: string | null } }>(
    "/api/v1/equipments/:id/matter",
    { schema: { body: exposureBodySchema } },
    async (request, reply) => {
      try {
        return matterExposures.set(request.params.id, {
          exposed: request.body.exposed,
          voiceName: request.body.voiceName,
        });
      } catch (err) {
        if (err instanceof MatterExposureError) {
          return reply.code(err.status).send({ error: err.message, ...err.conflict });
        }
        throw err;
      }
    },
  );
}
