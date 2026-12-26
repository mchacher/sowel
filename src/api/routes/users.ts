import type { FastifyInstance } from "fastify";
import type { AuthService } from "../../auth/auth-service.js";
import type { UserManager } from "../../auth/user-manager.js";
import type { MfaService } from "../../auth/mfa-service.js";
import type { Logger } from "../../core/logger.js";
import type { AuditLogger } from "../../core/audit-logger.js";
import type { UserRole } from "../../shared/types.js";
import { pathIsUnder, requireAdmin } from "../../auth/auth-middleware.js";
import { buildActor } from "../audit-context.js";
import { newUsername, nonEmptyString } from "../schemas.js";

// Input schema (issue #452) for POST /users. Old guards: `!username ||
// !password || !displayName` (bare, no trim), `password.length < 6`, and an
// optional-role enum check. nonEmptyString matches the truthiness guards,
// except for the username, which must not be blank (#1580);
// password gets minLength 6. `role` is optional and enum-checked. The 409
// unique-username check and admin gating (onRequest hook) stay as-is, both
// running in the same order as before (403 hook -> body 400 -> 409).
const createUserBodySchema = {
  type: "object",
  required: ["username", "password", "displayName"],
  properties: {
    username: newUsername,
    password: { type: "string", minLength: 6 },
    displayName: nonEmptyString,
    role: { enum: ["admin", "standard"] },
  },
};

// PUT /users/:id (issue #482). All fields optional; the role enum reproduces the
// old `role && role !== "admin" && role !== "standard"` check. The unknown-id
// 404 must beat the body 400, so it runs in a preValidation hook (before schema
// validation); the last-admin business rules stay in the handler after the body,
// exactly as before.
const updateUserBodySchema = {
  type: "object",
  properties: {
    displayName: { type: "string" },
    role: { enum: ["admin", "standard"] },
    enabled: { type: "boolean" },
  },
};

interface UsersDeps {
  userManager: UserManager;
  authService: AuthService;
  mfaService: MfaService;
  auditLogger: AuditLogger;
  logger: Logger;
}

export function registerUserRoutes(app: FastifyInstance, deps: UsersDeps): void {
  const { userManager, authService, mfaService, auditLogger } = deps;

  // "Last admin" always means the last *enabled* admin (issue #1308): a
  // disabled admin cannot log in, so it does not keep the instance manageable.
  const isEnabledAdmin = (u: { role: UserRole; enabled: boolean }): boolean =>
    u.role === "admin" && u.enabled;
  const countEnabledAdmins = (): number => userManager.getAll().filter(isEnabledAdmin).length;

  // All user management routes require admin role
  app.addHook("onRequest", async (request, reply) => {
    if (pathIsUnder(request, "/api/v1/users")) {
      requireAdmin(request, reply);
    }
  });

  // GET /api/v1/users — List all users
  app.get("/api/v1/users", async () => {
    return userManager.getAll();
  });

  // POST /api/v1/users — Create user
  app.post<{
    Body: {
      username: string;
      password: string;
      displayName: string;
      role: UserRole;
    };
  }>("/api/v1/users", { schema: { body: createUserBodySchema } }, async (request, reply) => {
    const { username, password, displayName, role } = request.body;

    // Check unique username
    if (userManager.getByUsername(username)) {
      return reply.code(409).send({ error: "Username already exists" });
    }

    const user = await userManager.createUser({
      username,
      password,
      displayName,
      role: role ?? "standard",
    });

    auditLogger.log({
      ...buildActor(request, userManager),
      action: "user.create",
      targetType: "user",
      targetId: user.id,
      ip: request.ip,
      meta: { username: user.username, role: role ?? "standard" },
    });

    return reply.code(201).send(user);
  });

  // PUT /api/v1/users/:id — Update user
  app.put<{
    Params: { id: string };
    Body: { displayName?: string; role?: UserRole; enabled?: boolean };
  }>(
    "/api/v1/users/:id",
    {
      // Unknown-id 404 must beat the body 400, so it runs before schema
      // validation (issue #482).
      preValidation: async (request, reply) => {
        if (!userManager.getById(request.params.id)) {
          reply.code(404).send({ error: "User not found" });
        }
      },
      schema: { body: updateUserBodySchema },
    },
    async (request, reply) => {
      const existing = userManager.getById(request.params.id)!;
      const { displayName, role, enabled } = request.body;

      const nextRole = role ?? existing.role;
      const nextEnabled = enabled ?? existing.enabled;

      // Issue #1308 — since #1305 a disable ends every session at once, so an
      // admin disabling their own account locks themselves out on the spot.
      if (enabled === false && request.auth?.userId === request.params.id) {
        return reply.code(400).send({ error: "Cannot disable your own account" });
      }

      // Prevent removing the last enabled admin, by a role change, a disable,
      // or both in one request (issue #1308).
      if (
        isEnabledAdmin(existing) &&
        !(nextRole === "admin" && nextEnabled) &&
        countEnabledAdmins() <= 1
      ) {
        return reply.code(400).send({
          error:
            nextRole !== "admin" ? "Cannot remove the last admin" : "Cannot disable the last admin",
        });
      }

      const updated = userManager.updateUser(request.params.id, {
        displayName: displayName ?? existing.displayName,
        role: nextRole,
        enabled: nextEnabled,
      });

      // Issue #1305 — what a session may do was decided at login. A disabled
      // account, or one whose role moved either way, starts again from a
      // fresh login.
      const roleChanged = role !== undefined && role !== existing.role;
      const enabledChanged = enabled !== undefined && enabled !== existing.enabled;
      const sessionsRevoked =
        roleChanged || enabledChanged ? authService.revokeUserSessions(request.params.id) : 0;

      auditLogger.log({
        ...buildActor(request, userManager),
        action: "user.update",
        targetType: "user",
        targetId: request.params.id,
        ip: request.ip,
        meta: {
          username: existing.username,
          roleChange:
            role && role !== existing.role ? { from: existing.role, to: role } : undefined,
          enabledChange:
            enabled !== undefined && enabled !== existing.enabled
              ? { from: existing.enabled, to: enabled }
              : undefined,
          displayNameChanged: displayName !== undefined && displayName !== existing.displayName,
          sessionsRevoked,
        },
      });

      return updated;
    },
  );

  // DELETE /api/v1/users/:id — Delete user
  app.delete<{
    Params: { id: string };
  }>("/api/v1/users/:id", async (request, reply) => {
    const existing = userManager.getById(request.params.id);
    if (!existing) return reply.code(404).send({ error: "User not found" });

    // Prevent self-delete
    if (request.auth?.userId === request.params.id) {
      return reply.code(400).send({ error: "Cannot delete your own account" });
    }

    // Prevent deleting the last enabled admin. A disabled admin does not
    // count, so deleting one never leaves the instance without an admin.
    if (isEnabledAdmin(existing) && countEnabledAdmins() <= 1) {
      return reply.code(400).send({ error: "Cannot delete the last admin" });
    }

    // First: it also closes what a session holds open (WebSocket, service pages).
    authService.revokeUserSessions(request.params.id);
    userManager.deleteUser(request.params.id);
    auditLogger.log({
      ...buildActor(request, userManager),
      action: "user.delete",
      targetType: "user",
      targetId: request.params.id,
      ip: request.ip,
      meta: { username: existing.username, role: existing.role },
    });
    return reply.code(204).send();
  });

  // DELETE /api/v1/users/:id/mfa — Spec 151 FR6: admin-assisted MFA reset.
  // No password/code challenge from the admin — same trust level already
  // granted over other accounts (e.g. disabling a user). Recovery path for a
  // user who lost both their TOTP device and backup codes.
  app.delete<{
    Params: { id: string };
  }>("/api/v1/users/:id/mfa", async (request, reply) => {
    const existing = userManager.getById(request.params.id);
    if (!existing) return reply.code(404).send({ error: "User not found" });

    mfaService.disable(request.params.id);
    // Issue #1305 — this is the lost-device path, and a lost phone may still
    // hold a live session. The user logs in again with their password.
    const sessionsRevoked = authService.revokeUserSessions(request.params.id);
    auditLogger.log({
      ...buildActor(request, userManager),
      action: "mfa.disabled.by_admin",
      targetType: "user",
      targetId: request.params.id,
      ip: request.ip,
      meta: { username: existing.username, sessionsRevoked },
    });
    return reply.code(204).send();
  });
}
