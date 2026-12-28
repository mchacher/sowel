# Spec 240: Architecture

- `shared/types.ts`: `ServiceManifest.sowelApi?: boolean`.
- `manifest.ts`: validates the flag; `sowel.url` is known to `env` and `files` templates only when it is true, and refused in `provides` whatever the flag.
- `docker-host.ts`: `DockerSelf.name` (Sowel's container name) and `PublishedPort.hostIp`.
- `container-spec.ts`: `templateValues` takes an optional Sowel URL.
- `manual-install.ts`: takes the address the admin reached Sowel by (the route passes the request's origin), else `<sowel-url>`.
- `service-manager.ts`:
  - `hostAddress` is `null` until `availability` (called by `start` once its timer is set, so that a Docker that hangs is asked again), `placement`, `sowelUrl` or `refreshHost()` learn it from `docker.self()`; it stays `null` on a bridge network without a gateway. `addressForSowel` throws `host_unknown` while it is null and triggers a refresh; failures of `self()` are logged.
  - `sowelUrl(manifest)` is called by `createContainer`, the single place where every install, recreate, update and restore builds a container. It throws `sowel_unreachable` as in FR3.
  - `sowelPort` is `config.api.port`.
