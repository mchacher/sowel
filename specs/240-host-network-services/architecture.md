# Spec 240: Architecture

- `shared/types.ts`: `ServiceManifest.sowelApi?: boolean`.
- `manifest.ts`: validates the flag (boolean) and adds `sowel.url` and `sowel.token` to the known placeholders only when it is true.
- `docker-host.ts`: `DockerSelf.name`, Sowel's container name.
- `container-spec.ts`: `templateValues` takes an optional `{ url }`, reads the token from `secrets["$sowel.token"]`, and no longer exposes `$`-prefixed secrets as `secrets.*`.
- `service-manager.ts`:
  - `learnHost(self)` caches how Sowel reaches the host (gateway or `127.0.0.1`), refreshed by `start`, `availability` and `placement`; `addressForSowel` returns it for host-network instances (kept synchronous for the UI proxy and plugin wiring).
  - `sowelUrl(manifest)` and `ensureToken(instance)` are used by `createContainer`, the single place where every install, recreate, update and restore builds a container. `revokeToken` runs at uninstall and on a failed install.
  - `ServiceTokens` (`create`, `isValid`, `revoke`) is attached from `index.ts` on top of `AuthService.createApiToken`, `verifyApiToken` and a delete on `api_tokens`; `sowelPort` is `config.api.port`.

Limit: if the owning administrator is deleted, the token goes with it (cascade); the next container creation makes a new one under another administrator, but a running service keeps the dead token until recreated.
