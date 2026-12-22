# Spec 240: Host-network services and Sowel's address for services

## Context

Spec 238 shipped managed services (Mosquitto, Zigbee2MQTT). Its mechanism already allows `network: "host"`, but two gaps block a service that needs the host network and talks back to Sowel, like the Matter bridge `sowel-matter` (mDNS needs the host network; it sends orders through Sowel's API):

1. A host-network container has no Docker DNS name and binds no port. `addressForSowel` returned `<containerName>:<port>`, which neither the UI proxy nor `{{instance.address.<port>}}` can reach.
2. No template gives a service Sowel's URL.

## Requirements

- FR1: for a `network: "host"` instance, the address Sowel uses is the host as Sowel sees it: the gateway of Sowel's network when Sowel is in a bridge network, `127.0.0.1` when Sowel is on the host network or outside Docker. Bridge-network services are unchanged. Until Sowel has learned that address (first answer of Docker about its own container), it gives none and refuses (`host_unknown`, 503) instead of guessing `127.0.0.1`; a Docker that does not answer is logged and asked again.
- FR2: a manifest may set `"sowelApi": true`, meaning "this service calls Sowel's API". Only then does `{{sowel.url}}` exist, and only in `env` and `files` (never `provides`, which Sowel and plugins read outside any container). Elsewhere, manifest validation refuses it with a reason.
- FR3: `{{sowel.url}}`:
  - host-network service: `http://127.0.0.1:<port>`, where `<port>` is Sowel's own API port when Sowel is on the host network or outside Docker, or the host port published for it. A published port bound to `0.0.0.0`, `::`, `127.0.0.1` or no address counts; a port bound to another address only, or no published port at all, is refused (`sowel_unreachable`).
  - bridge-network service: `http://<Sowel's container name>:<port>`. Refused (`sowel_unreachable`) when Sowel is outside Docker or on the host network (it is on none of the services' networks).
- FR4: in a manual install (no Docker socket), the placeholder becomes the address the admin reached Sowel by, or `<sowel-url>` to fill by hand.

## Documented limits

- A host-network service's interface must listen on all interfaces to be reached through the gateway, so the LAN can reach it without the proxy's authentication: such an entry should set `ui.tokenSecret`.
- A host firewall that drops incoming traffic by default (UFW, firewalld) may need a rule letting the Docker bridge reach the service's port.
- `{{instance.address.<port>}}` between a bridge service and a host service, in either direction, is not covered.

## Not covered

- An API token for services. The first version of this branch made one, but tokens carry their owner's role (administrator), so it was removed. A restricted "assistant" token (read equipment and intents only), stacked on the intents API (PR #1458), will come in a later spec.
- The Matter catalog entry, `services/registry.json`, UI changes.
