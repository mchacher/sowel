# Spec 265: Architecture

- `secrets.ts`: the token, its id and owner are secrets under `$sowel.*` keys, which a manifest
  cannot declare. `serviceSecrets` keeps them out of templates, `revealSecrets` and rollbacks;
  whenever older settings are written back, the current token is kept.
- `service-manager.ts`: `createContainer` asks `sowelToken`; `operate` records who asked.
- `auth-service.ts`: `holdsAssistantToken`, `assistantTokenOwner`.
- Routes and `setup-runner.ts` pass the request user down.
- No migration.
