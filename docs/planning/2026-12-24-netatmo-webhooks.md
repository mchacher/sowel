# Netatmo webhooks: cameras and weather station

Status: study, kept for a future improvement of the plugins. Written and decided on 2026-12-24.
Scope: `sowel-plugin-netatmo-camera`, `sowel-plugin-netatmo-weather`, the core.
Follows issue [#1355](https://github.com/mchacher/sowel/issues/1355), which covered the weather station only.
Not published on the docs site (`docs/planning/` is excluded in `mkdocs.yml`).

## 1. Conclusion

**Decision (2026-12-24): no webhooks for now.** The goal is the reliability of the Netatmo plugins, and
webhooks do not replace polling: a message can arrive late or be lost, so polling has to stay. For the
cameras they would be a second path beside it. Reopen the subject if camera 1.2.0 misses detections or
reports them too late in real use.

Webhooks are usable for both products, and Sowel can receive them wherever it has a public HTTPS address.
Two things matter more than the webhooks themselves.

**The number of calls: done.** Netatmo allows 100 calls per user per hour from 1 March 2027, down from 500.
With three cameras the camera plugin made 300. Camera 1.2.0 and weather 2.4.0, released on 2026-12-24, make
66 together with polling alone (section 3).

**What Sowel does with a detection.** Today a camera detection can turn on no light, and the same detection
twice in a row sends one notification (section 6). A faster detection would change almost nothing until that
is fixed. The fix would be useful with polling too.

If the subject is reopened, webhooks are worth building for the cameras only if a measurement shows that
Netatmo delivers quickly.
Users have reported delays from 16 seconds to 8 minutes. For the weather station alone the gain does not
justify the work.

## 2. What Netatmo delivers

Netatmo has two delivery systems behind the same registration endpoints.

|                  | New service (4 November 2026)                                | Legacy service                                              |
| ---------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| Products         | Weather station, thermostats, Legrand and BTicino gateways   | Cameras, doorbells, sirens, smoke and CO alarms             |
| Content          | `device_event` with the current values of every module       | One message per event, with picture links for a detection   |
| Failing endpoint | Suspended for up to 10 minutes; events of that time are lost | Whole application banned for 24 h after 5 failures in a row |
| Stated delay     | "Typically within a few seconds"                             | None stated                                                 |

The [webhook page](https://dev.netatmo.com/apidocumentation/webhooks) does not list any camera among the
products of the new service. The [security page](https://dev.netatmo.com/apidocumentation/security) does say
that `NACamera`, `NOC`, `NOC2` and `NPC` support webhooks. The split between the two systems, and the
legacy ban, come from Netatmo's answers quoted in the
[pyatmo guide](https://github.com/jabesq-org/pyatmo/blob/master/docs/home-assistant-webhook-integration.md) (section 9).

Rules common to both: one webhook URL per Netatmo application, an answer within 5 seconds, possible
duplicates, no guaranteed order. Each call is signed (HMAC-SHA256 of the raw body, keyed by the
`client_secret`, in `X-Netatmo-secret`).

### Cameras

| Event                              | Models            | Use in Sowel                                  |
| ---------------------------------- | ----------------- | --------------------------------------------- |
| `outdoor` (human, animal, vehicle) | `NOC`, `NOC2`     | `detection`                                   |
| `cluster` (human, animal)          | `NPC`             | `detection`                                   |
| `person`, `movement`               | `NACamera`, `NPC` | `detection`                                   |
| `on`, `off`                        | all               | monitoring changed from the Netatmo app       |
| `connection`, `disconnection`      | all               | camera online or offline                      |
| `sd`, `alim`                       | all               | SD card or power supply fault, not used today |

The documented `NOC-human` example carries `snapshot_url` and `vignette_url`, the picture of the detection.
Sowel does not have that picture today. No public capture of a `NOC2` or `NPC` detection was found: pyatmo
only knows their `connection` and `disconnection` messages. The `cluster` payload is not documented either.

### Weather station

Two openHAB developers have published real messages
([openhab-addons#22187](https://github.com/openhab/openhab-addons/issues/22187)). One message carries the
station and all its modules. It includes the rain gauge (`rain`) and the wind gauge (`windspeed`,
`gustspeed`, `windangle`), which #1355 had left open. It does not carry the hourly rain totals, so
`getmeasure` stays.

Delivery is irregular. One user received 30 messages in 22 hours. Another had gaps of more than 30 minutes
with two stations, confirmed in the web server log. The ioBroker author reported on 2 December that station
webhooks did not arrive at all
([ioBroker.netatmo#275](https://github.com/PArns/ioBroker.netatmo/issues/275)).

### Delays on cameras

In the [Netatmo help center thread](https://helpcenter.netatmo.com/hc/en-us/community/posts/25952656570898-Webhook-heavily-delayed),
users measured 1 to 5 minutes in 2025, and 16 seconds to 8 minutes on security events in March 2026.
Netatmo confirmed the problem, said it would not fix the current service, and planned a new one for summer 2026. That new service is the one that does not list cameras. No measurement more recent than March 2026
was found.

## 3. The new limit against what we use

Netatmo's email of 1 December says "100 calls / user / hour" and "across all API endpoints"
(screenshots in [home-assistant/core#190355](https://github.com/home-assistant/core/issues/190355)). It does
not say whether several applications of the same account share the quota. We should assume they do.

Calls per hour for three cameras, one station and one rain gauge, at the default intervals. The first two
columns are counted by the plugins' tests or from their code, the last one is a target:

|                              | Before (camera 1.1.3, weather 2.3.1) | Now (camera 1.2.0, weather 2.4.0) | With webhooks |
| ---------------------------- | -----------------------------------: | --------------------------------: | ------------: |
| Cameras: `homesdata`         |                                   60 |                                 1 |             1 |
| Cameras: `homestatus`        |                                   60 |                                13 |             6 |
| Cameras: `getevents`         |                                  180 |                                40 |             6 |
| Weather: `getstationsdata`   |                                   12 |                                 6 |             2 |
| Weather: `getmeasure` (rain) |                                   12 |                                 6 |             2 |
| **Total**                    |                              **324** |                            **66** |        **17** |

Orders come on top: one `setstate` and up to five `homestatus` reads each. The Legrand plugins use the same
API and are not counted.

A detection now arrives after 45 seconds on average, and a change made in the Netatmo app within 4 min 30 s.

## 4. What Home Assistant does

- For cameras it uses webhooks. Detections become events and automation triggers; `on`, `off`, `light_mode`,
  `connection` and `disconnection` change the state at once. The spotlight entity needs an active webhook.
- For the weather station it still polls. Its webhook code ignores `device_event`, and its
  [documentation](https://www.home-assistant.io/integrations/netatmo) excludes the station from instant updates.
- Polling never stops. A user with three cameras, a station and a working webhook measured 123 calls an hour,
  above the coming limit, because `getevents` is still polled. The users' proposal in #190355 is a target of
  40 to 60 calls.
- The public address comes from the paid Nabu Casa service or from the user's own domain. The documentation
  warns of known webhook problems when signing in through Home Assistant's shared Netatmo application and
  recommends a personal one, which is what Sowel already asks for.
- It does not check Netatmo's signature and relies on a secret URL.
- The work for the new service is an open pull request
  ([#196071](https://github.com/home-assistant/core/pull/196071), updated 20 December).

Gladys shows a mistake to avoid: each webhook triggered a full refresh of the account, so webhooks increased
the number of calls ([gladys-netatmo#89](https://github.com/Terdious/gladys-netatmo/issues/89)). The message
should be applied directly.

A separate Home Assistant project, [netatmo_camera_push](https://github.com/al3cor/netatmo_camera_push),
gets detections in real time without a public address. It signs in with the e-mail and password of the
account and listens to the private channel of Netatmo's own app. Sowel rules this out: it means posing as
the official app, and Netatmo can close that channel at any time.

## 5. What it would bring to Sowel

| Subject                                    | Gain from webhooks                                                          | Also needs                                    |
| ------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------- |
| A light that turns on when someone arrives | High if delivery takes seconds, none if it takes minutes                    | Detections that recipes can use (section 6)   |
| Notification "someone at the gate"         | Sooner                                                                      | A notification for each detection (section 6) |
| Picture of the detection in it             | The link comes with the message, documented for the `NOC` only              | Pictures in Sowel's notifications             |
| Camera offline, SD card, power supply      | Known at once. `homestatus` already reports SD card and power, unused today | New data in the plugin                        |
| Monitoring changed from the Netatmo app    | Visible at once, against up to 4 min 30 s                                   |                                               |
| Weather values                             | A few minutes fresher at best                                               |                                               |
| API quota                                  | About 17 calls an hour, against 66                                          |                                               |

## 6. What Sowel does with a detection today

Read in the code on 2026-12-24:

- **No light recipe can use it.** `motion-light` listens to data of category `motion`, and
  `state-trigger-light` to the alias `state` only. A camera publishes the text `detection`, of category
  `camera_detection`. Button actions listen to the alias `action` only.
- **A repeated detection is silent.** The value stays at `human` until another kind of detection. The event
  is emitted each time, but `shouldNotify` in `notification-publish-service.ts` drops a value equal to the
  previous one: two people an hour apart send one notification. `state-watch` keeps its
  alarm raised until another kind of detection arrives.
- **Notifications are text only.** The web push payload holds a title and a body, and Telegram uses
  `sendMessage`.

Proposed fix, useful with polling already:

1. The plugin also publishes `motion`, a boolean of category `motion`: true at a detection, false again after
   a minute without one. The camera then works like any motion sensor in the existing recipes, and each new
   visit is a new change, so it notifies.
2. Its binding stays opt-in, as spec 133 wants for every camera feature. Once bound, it also counts in the
   motion of its zone. Spec 133 left zone aggregation of camera events out, so it needs an amendment.
3. With polling, the light would come on 45 seconds late on average. That suits a notification or a
   "someone is outside" state. A light at the entrance needs webhooks.

## 7. What the webhooks need

1. **Core.** A public `POST /api/v1/plugins/:id/webhook`, next to the existing public
   `/oauth/callback`. The core hands the raw body and headers to an optional plugin method and answers at
   once. It needs a body size limit, a rate limit, and a 404 for a plugin without that method. The raw body
   matters, because Fastify parses JSON and the signature covers the original bytes.
2. **Public address.** Sowel has no general setting for it; only shared access stores one
   (`publicUrl()` in `shared-access-manager.ts`). The camera plugin's redirect URI also contains an address,
   which may be a local one. Without a public address, an instance stays on polling.
3. **Plugins.** Check the signature, drop duplicates by `event_id`, apply the values, register the URL, and
   record the time of the last message. Polling slows down only while messages arrive. Netatmo does not
   report a suspension, so silence is the only signal.

Two applications are needed if both plugins use webhooks, because Netatmo accepts one URL per application.
Behind a proxy or a tunnel, Netatmo's user agent (`webhooks-transporter`) must not be blocked: five refusals
in a row can ban the application for 24 hours. A request with that user agent went through a Cloudflare
tunnel without being blocked on 2026-12-24. It was sent from a home connection, so Netatmo's own addresses
remain to be tried.

## 8. Measuring the delays

`scripts/netatmo-webhook-delay.mjs` answers the open question without touching a Sowel instance. It signs in
to a separate Netatmo application, registers a webhook, and matches each message with the time of the same
event in `getevents`. It then prints the delay of each detection, those never received, and the median, and
removes the webhook. It was tried against a fake Netatmo only.

1. On dev.netatmo.com, create an application with the redirect URI `http://localhost:8799/callback`.
2. Install `cloudflared`, or give a public HTTPS address in `PUBLIC_URL`.
3. Run the script for an hour, open the address it prints, accept, and walk past each camera about ten times.

Around twenty detections are enough for a first verdict. If it is good, a longer run tells whether it holds.

## 9. Next steps

1. ~~Reduce the calls of both plugins.~~ Released on 2026-12-24.
2. **Watch both releases** for a few days on a real installation: errors, and each camera receiving its own
   detections.
3. **Stop there if nothing is missing or late.** Otherwise measure the webhook delay (section 8). If most
   detections arrive within 30 seconds, write the spec for the core route and the camera plugin, with polling
   kept. If not, stay on polling and measure again when Netatmo adds cameras to the new service.

Separate ideas, not planned: detections usable as motion (section 6, amends spec 133), pictures in
notifications, and webhooks for the weather station.

## 10. Open questions

- Is the quota shared between applications of one account, and do token refreshes count? When will cameras
  move to the new service? Both are for `contact-api@netatmo.com`.
- Do `NOC2` and `NPC` detections carry picture links, and are their `event_id` values the same as in
  `getevents`? The measurement answers both.
