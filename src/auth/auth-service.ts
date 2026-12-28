import { randomUUID, randomBytes, createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { UserManager } from "./user-manager.js";
import type { MfaService } from "./mfa-service.js";
import type { User, UserRole, MfaChallenge } from "../shared/types.js";
import { toISOUtc } from "../core/database.js";

// ============================================================
// Types
// ============================================================

/**
 * Spec 151 — token purpose isolation. `"access"` is a normal bearer token,
 * legitimate on every protected route. `"mfa_pending"` is issued instead of
 * full tokens when a second factor is still required; it MUST be rejected by
 * `verifyAccessToken` (see below) or a replayed `mfaToken` would grant partial
 * API access before the second factor is ever checked. Omitted `purpose`
 * (tokens signed before this spec) is treated as `"access"`.
 */
export type ApiTokenScope = "assistant";

export type TokenPurpose = "access" | "mfa_pending";

export interface JwtPayload {
  userId: string;
  role: UserRole;
  purpose?: TokenPurpose;
  /** Issue #1305 — `users.token_version` at issue time. Absent = 0. */
  tv?: number;
  /** Spec 241 — set by an API token with a restricted scope; absent = the owner's full role. */
  scope?: ApiTokenScope;
  /** Set for an API token: lets the WebSocket close sockets opened with a token that is then deleted. */
  tokenId?: string;
}

interface MfaPendingPayload {
  userId: string;
  purpose: "mfa_pending";
}

const MFA_PENDING_TTL_S = 5 * 60;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
}

export interface AuthConfig {
  secret: string;
  accessTtl: number;
  refreshTtl: number;
}

// ============================================================
// AuthService — JWT & API token management
// ============================================================

export class AuthService {
  private userManager: UserManager;
  private mfaService: MfaService;
  private config: AuthConfig;
  private logger: Logger;
  private stmts: ReturnType<typeof this.prepareStatements>;
  private revocationListeners = new Set<(userId: string) => void>();
  private tokenRevocationListeners = new Set<(tokenId: string) => void>();

  constructor(
    db: Database.Database,
    userManager: UserManager,
    mfaService: MfaService,
    config: AuthConfig,
    logger: Logger,
  ) {
    this.userManager = userManager;
    this.mfaService = mfaService;
    this.config = config;
    this.logger = logger.child({ module: "auth-service" });
    this.stmts = this.prepareStatements(db);
  }

  private prepareStatements(db: Database.Database) {
    return {
      insertRefresh: db.prepare(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, datetime('now', '+' || ? || ' seconds'))`,
      ),
      getRefresh: db.prepare(
        "SELECT * FROM refresh_tokens WHERE token_hash = ? AND expires_at > datetime('now')",
      ),
      deleteRefresh: db.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?"),
      deleteUserRefreshTokens: db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?"),
      // Issue #1305 — what an access token may do right now.
      getSessionState: db.prepare("SELECT role, enabled, token_version FROM users WHERE id = ?"),
      cleanExpiredRefresh: db.prepare(
        "DELETE FROM refresh_tokens WHERE expires_at <= datetime('now')",
      ),

      insertApiToken: db.prepare(
        `INSERT INTO api_tokens (id, user_id, name, token_hash, expires_at, scope)
         VALUES (@id, @userId, @name, @tokenHash, @expiresAt, @scope)`,
      ),
      getApiTokenByHash: db.prepare(
        "SELECT * FROM api_tokens WHERE token_hash = ? AND (expires_at IS NULL OR expires_at > datetime('now'))",
      ),
      getApiTokensByUser: db.prepare(
        "SELECT id, name, scope, last_used_at, expires_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY created_at",
      ),
      deleteApiToken: db.prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?"),
      updateApiTokenUsed: db.prepare(
        "UPDATE api_tokens SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?",
      ),
    };
  }

  // ============================================================
  // JWT Authentication
  // ============================================================

  async login(
    username: string,
    password: string,
    trustedDeviceToken?: string,
  ): Promise<AuthTokens | MfaChallenge> {
    const userWithHash = this.userManager.getByUsername(username);
    if (!userWithHash) {
      throw new AuthError("Invalid credentials", 401);
    }

    if (!userWithHash.enabled) {
      throw new AuthError("Account disabled", 403);
    }

    const valid = await this.userManager.verifyPassword(userWithHash.passwordHash, password);
    if (!valid) {
      this.logger.warn({ username }, "Login failed — invalid credentials");
      throw new AuthError("Invalid credentials", 401);
    }

    this.userManager.updateLastLogin(userWithHash.id);

    // Get clean user object without passwordHash
    const user = this.userManager.getById(userWithHash.id)!;

    if (this.mfaService.isMfaEnabled(user.id)) {
      const trusted = trustedDeviceToken
        ? this.mfaService.checkTrustedDevice(user.id, trustedDeviceToken)
        : false;
      if (!trusted) {
        this.logger.info({ userId: user.id, username }, "Login requires MFA");
        return this.generateMfaChallenge(user.id);
      }
    }

    this.logger.info({ userId: user.id, username, role: user.role }, "User logged in");
    return this.generateTokens(user);
  }

  /** Called by `/auth/mfa/verify` after the second factor has been checked. */
  completeMfaLogin(userId: string): AuthTokens {
    const user = this.userManager.getById(userId)!;
    this.logger.info({ userId, role: user.role }, "User logged in (MFA verified)");
    return this.generateTokens(user);
  }

  private generateMfaChallenge(userId: string): MfaChallenge {
    const payload: MfaPendingPayload = { userId, purpose: "mfa_pending" };
    const mfaToken = jwt.sign(payload, this.config.secret, { expiresIn: MFA_PENDING_TTL_S });
    return { mfaRequired: true, mfaToken };
  }

  /** Validates an `mfaToken` from `/auth/login`'s MFA challenge. */
  verifyMfaToken(mfaToken: string): { userId: string } {
    let payload: MfaPendingPayload;
    try {
      payload = jwt.verify(mfaToken, this.config.secret) as MfaPendingPayload;
    } catch {
      throw new AuthError("Invalid or expired MFA token", 401);
    }
    if (payload.purpose !== "mfa_pending") {
      throw new AuthError("Invalid or expired MFA token", 401);
    }
    return { userId: payload.userId };
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    const hash = sha256(refreshToken);
    const row = this.stmts.getRefresh.get(hash) as RefreshRow | undefined;
    if (!row) {
      throw new AuthError("Invalid refresh token", 401);
    }

    // Revoke old refresh token (rotation)
    this.stmts.deleteRefresh.run(hash);

    const user = this.userManager.getById(row.user_id);
    if (!user || !user.enabled) {
      throw new AuthError("User not found or disabled", 401);
    }

    this.logger.debug({ userId: user.id, username: user.username }, "Token refreshed");
    return this.generateTokens(user);
  }

  logout(refreshToken: string): void {
    const hash = sha256(refreshToken);
    this.stmts.deleteRefresh.run(hash);
  }

  /**
   * Issue #1305 — end a user's sessions by deleting all their refresh tokens.
   *
   * Access tokens already issued are not listed anywhere, but none outlives
   * this for long: `verifyAccessToken` re-reads the account on every request,
   * so a disable or a role change applies at once, and a password change
   * bumps `users.token_version`, which refuses every token issued before it.
   */
  revokeUserSessions(userId: string): number {
    const result = this.stmts.deleteUserRefreshTokens.run(userId);
    if (result.changes > 0) {
      this.logger.info({ userId, revoked: result.changes }, "User sessions revoked");
    }
    // Issue #1307 — told even when no refresh token was left: a socket opened
    // with an API token, or one whose refresh token already expired, still
    // carries the role it connected with.
    for (const listener of this.revocationListeners) {
      try {
        listener(userId);
      } catch (err) {
        this.logger.error({ err, userId }, "Session revocation listener failed");
      }
    }
    return result.changes;
  }

  /**
   * Issue #1307 — be told when a user's sessions are revoked, so a connection
   * authenticated once (the WebSocket) can end itself. Returns the unsubscribe.
   */
  onSessionsRevoked(listener: (userId: string) => void): () => void {
    this.revocationListeners.add(listener);
    return () => {
      this.revocationListeners.delete(listener);
    };
  }

  /** Be told when an API token is deleted, so a WebSocket opened with it can end itself. */
  onApiTokenRevoked(listener: (tokenId: string) => void): () => void {
    this.tokenRevocationListeners.add(listener);
    return () => {
      this.tokenRevocationListeners.delete(listener);
    };
  }

  /**
   * Issue #1305 — a fresh session for the caller after their own sessions were
   * revoked (password change), so the browser that made the change stays in
   * while every other one is out.
   */
  reissueSession(userId: string): AuthTokens {
    const user = this.userManager.getById(userId);
    if (!user || !user.enabled) {
      throw new AuthError("User not found or disabled", 401);
    }
    return this.generateTokens(user);
  }

  verifyAccessToken(token: string): JwtPayload {
    let payload: JwtPayload;
    try {
      payload = jwt.verify(token, this.config.secret) as JwtPayload;
    } catch {
      throw new AuthError("Invalid or expired token", 401);
    }
    // Spec 151 — an mfa_pending token (issued while a second factor is still
    // outstanding) must never be usable as a normal bearer token.
    if (payload.purpose === "mfa_pending") {
      throw new AuthError("Invalid or expired token", 401);
    }
    // Issue #1305 — the token proves who the caller was at issue time, not what
    // they may do now. A deleted or disabled account is refused, a token from
    // before the last password change (older `tv`) is refused, and the role is
    // the stored one, so a demotion takes effect on the next request rather
    // than when the token expires.
    const state = this.stmts.getSessionState.get(payload.userId) as
      { role: UserRole; enabled: number; token_version: number } | undefined;
    if (!state || !state.enabled || (payload.tv ?? 0) !== state.token_version) {
      throw new AuthError("Invalid or expired token", 401);
    }
    return { ...payload, role: state.role };
  }

  private generateTokens(user: User): AuthTokens {
    const version = this.stmts.getSessionState.get(user.id) as
      { token_version: number } | undefined;
    const payload: JwtPayload = {
      userId: user.id,
      role: user.role,
      purpose: "access",
      tv: version?.token_version ?? 0,
    };
    const accessToken = jwt.sign(payload, this.config.secret, {
      expiresIn: this.config.accessTtl,
    });

    const refreshToken = randomBytes(32).toString("hex");
    const refreshHash = sha256(refreshToken);

    this.stmts.insertRefresh.run(randomUUID(), user.id, refreshHash, this.config.refreshTtl);

    // Clean up expired refresh tokens periodically
    this.stmts.cleanExpiredRefresh.run();

    return {
      accessToken,
      refreshToken,
      expiresIn: this.config.accessTtl,
      user,
    };
  }

  // ============================================================
  // API Token Management
  // ============================================================

  createApiToken(
    userId: string,
    name: string,
    expiresAt: string | null,
    scope: ApiTokenScope | null = null,
  ): { token: string; id: string } {
    const id = randomUUID();
    // A scoped token gets its own prefix: Sowel 1.100 and older only know `swl_`, so after a
    // rollback (or a backup restored on an older version) `swa_` is refused instead of being
    // read as a token with the owner's full role.
    const rawToken = `${scope ? "swa_" : "swl_"}${randomBytes(32).toString("hex")}`;
    const tokenHash = sha256(rawToken);

    this.stmts.insertApiToken.run({
      id,
      userId,
      name,
      tokenHash,
      expiresAt,
      scope,
    });

    this.logger.info({ tokenId: id, userId, name, scope }, "API token created");
    return { token: rawToken, id };
  }

  /** Spec 241 — a token that can only read equipments and send intents (for a voice-assistant bridge). */
  createAssistantToken(userId: string, name: string): { token: string; id: string } {
    return this.createApiToken(userId, name, null, "assistant");
  }

  /** Spec 265 — whether a token still works as an assistant token. Does not mark it used. */
  holdsAssistantToken(token: string): boolean {
    const row = this.stmts.getApiTokenByHash.get(sha256(token)) as ApiTokenRow | undefined;
    return row?.scope === "assistant" && this.userManager.getById(row.user_id)?.enabled === true;
  }

  /**
   * Spec 265 — who owns the token Sowel makes for a service: the user who asked, or, when
   * nobody did (restore, startup), the first active administrator.
   */
  assistantTokenOwner(preferred: string | null): string | null {
    if (preferred && this.userManager.getById(preferred)?.enabled) return preferred;
    const admin = this.userManager.getAll().find((u) => u.enabled && u.role === "admin");
    return admin?.id ?? null;
  }

  verifyApiToken(token: string): JwtPayload | null {
    const hash = sha256(token);
    const row = this.stmts.getApiTokenByHash.get(hash) as ApiTokenRow | undefined;
    if (!row) return null;

    const user = this.userManager.getById(row.user_id);
    if (!user || !user.enabled) return null;

    // Update last used
    this.stmts.updateApiTokenUsed.run(row.id);

    // `swa_` always carries a scope; one whose row has none is refused. (A `swl_` token whose
    // row has a scope is simply treated by that scope.)
    if (token.startsWith("swa_") && !row.scope) return null;

    const payload: JwtPayload = { userId: user.id, role: user.role, tokenId: row.id };
    if (row.scope) payload.scope = row.scope;
    return payload;
  }

  getUserApiTokens(userId: string): Array<{
    id: string;
    name: string;
    scope: ApiTokenScope | null;
    lastUsedAt: string | null;
    expiresAt: string | null;
    createdAt: string;
  }> {
    const rows = this.stmts.getApiTokensByUser.all(userId) as Array<{
      id: string;
      name: string;
      scope: ApiTokenScope | null;
      last_used_at: string | null;
      expires_at: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      scope: r.scope,
      lastUsedAt: toISOUtc(r.last_used_at),
      expiresAt: toISOUtc(r.expires_at),
      createdAt: toISOUtc(r.created_at)!,
    }));
  }

  deleteApiToken(tokenId: string, userId: string): boolean {
    const result = this.stmts.deleteApiToken.run(tokenId, userId);
    if (result.changes === 0) return false;
    for (const listener of this.tokenRevocationListeners) {
      try {
        listener(tokenId);
      } catch (err) {
        this.logger.error({ err, tokenId }, "API token revocation listener failed");
      }
    }
    return true;
  }
}

// ============================================================
// AuthError
// ============================================================

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

// ============================================================
// Helpers
// ============================================================

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

interface RefreshRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
}

interface ApiTokenRow {
  id: string;
  user_id: string;
  name: string;
  token_hash: string;
  last_used_at: string | null;
  expires_at: string | null;
  scope: ApiTokenScope | null;
}
