# Spec 241: Architecture

- `migrations/054_api_token_scope.sql`: `api_tokens.scope TEXT`, nullable.
- `AuthService`: `createApiToken(..., scope)`, `createAssistantToken`, `verifyApiToken` puts `scope` on the `JwtPayload` it returns, `getUserApiTokens` lists it.
- `auth-middleware.ts`: `ASSISTANT_ALLOWLIST` (`METHOD route-pattern`, matched on `request.routeOptions.url`, fail-closed; an unknown scope refuses everything), checked right after bearer verification and before the role gate. `optionalAuth` returns null for a scoped token (health answers anonymously).
- `websocket.ts`: `ClientState.scope`/`tokenId`; `resolveSubscribedTopics(requested, role, scope)` keeps only `equipments` for `assistant`; `canReceiveEvent` delivers only the `equipments` topic to a scoped client (the allowlist of `system` events is empty: `system` carries secrets), `redactForRole` treats it as non-admin; `AuthService.onApiTokenRevoked` closes its sockets on delete.
- Token prefix: a scoped token is `swa_…`. Sowel 1.100 and older only recognise `swl_`/`wch_`/`cbl_` as API tokens, so after a rollback to 1.100, or a 1.101 backup restored onto it, a `swa_` token is parsed as a JWT and answers 401, instead of silently becoming a token with the owner's full role (the `scope` column would be ignored by the old code). `verifyApiToken` also refuses `swa_` whose row has no scope.
- `me.ts`: body schema accepts `scope: "assistant"`.
