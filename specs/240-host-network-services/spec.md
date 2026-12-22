# Spec 240: Host-network services and the Sowel API for services

## Context

Spec 238 shipped managed services (Mosquitto, Zigbee2MQTT). Its mechanism already allows `network: "host"`, but two gaps block a service that needs the host network and talks back to Sowel, like the Matter bridge `sowel-matter` (mDNS needs the host network; it sends orders through Sowel's API):

1. A host-network container has no Docker DNS name and binds no port. `addressForSowel` returned `<containerName>:<port>`, which neither the UI proxy nor `{{instance.address.<port>}}` can reach.
2. No template gives a service Sowel's URL and an API token.

## Requirements

- FR1: for a `network: "host"` instance, the address Sowel uses is the host as Sowel sees it: the gateway of Sowel's network when Sowel is in a bridge network, `127.0.0.1` when Sowel is on the host network or outside Docker. Bridge-network services are unchanged.
- FR2: a manifest may set `"sowelApi": true`. Only then, `{{sowel.url}}` and `{{sowel.token}}` exist; without the flag they are refused by manifest validation, so Mosquitto and Zigbee2MQTT never get a token.
- FR3: `{{sowel.url}}`: host-network service, `http://127.0.0.1:<port>` (Sowel's published host port for its API port, or its own port on the host network); bridge-network service, `http://<Sowel's container name>:<port>`. Sowel outside Docker with a bridge-network service: install refused (`sowel_unreachable`).
- FR4: `{{sowel.token}}`: an API token (`swl_`) created when the container is first made, named `service: <instance name>`. Same token across recreate, update and restore; made again if it no longer exists (restore from a different moment, owner deleted); revoked at uninstall and when an install fails.
- FR5: never in the instance view, in the revealed secrets, or in logs.

## Decisions

- API tokens carry the role of their owner; there is no per-token role. Orders need `standard`, but no system or standard service account exists, so the token belongs to the first enabled administrator. A restricted assistant token (intents only, exposed equipment only) is a later spec; no permission system is invented here.
- The token is kept in the instance's `secrets` under `$sowel.token` and `$sowel.tokenId` (the `$` cannot collide with a manifest secret, and hides them from `revealSecrets`). Secrets already ride in the backup with the instances, as does `api_tokens`.

## Not in scope

The Matter catalog entry, `services/registry.json`, the intents API (#1458), UI changes.
