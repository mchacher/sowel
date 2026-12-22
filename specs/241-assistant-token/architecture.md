# Spec 241: Architecture

- `migrations/054_api_token_scope.sql`: `api_tokens.scope TEXT`, nullable.
- `AuthService`: `createApiToken(..., scope)`, `createAssistantToken`, `verifyApiToken` puts `scope` on the `JwtPayload` it returns, `getUserApiTokens` lists it.
- `auth-middleware.ts`: `ASSISTANT_ALLOWLIST` (method + path regex, fail-closed), checked right after bearer verification and before the role gate.
- `websocket.ts`: `ClientState.scope`; `resolveSubscribedTopics(requested, role, scope)` keeps only `equipments` for `assistant`.
- `me.ts`: body schema accepts `scope: "assistant"`.
