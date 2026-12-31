# Spec 276: Opening the app faster

## Context

In the installed app, the winking house (#976, #1340) stays 1.2 s on every launch, plus a 0.4 s fade, even when the page behind it is ready. A user finds the app slow to open because of it.

Measured on the production house on 2026-12-31, from outside the home, on three launches in a phone-sized browser with the service worker active:

| Step                        | Time after launch |
| --------------------------- | ----------------- |
| Bar and menus drawn, hidden | 0.4 to 0.5 s      |
| Equipments on the dashboard | 0.9 to 1.8 s      |
| Splash gone                 | 1.7 s             |

What takes time behind the splash:

- **Answers leave the server uncompressed.** `GET /equipments` is computed in 37 ms but weighs 259 KB, `GET /devices` 343 KB. The house's upload link carries them, about 5 Mbit/s here, before any proxy can compress them.
- **The same data is asked for several times.** 40 API calls in the first two seconds: equipments three times, zones and settings three times, devices, plugins and version twice.
- **Two calls in a row before anything is drawn**: `/auth/status`, then `/auth/refresh`. The first says nothing useful to a browser that has a session.
- **The logo's font comes from Google** through a stylesheet that blocks the first paint. When it is not in the browser cache, the app waits for a server outside the house.

## Goals

1. Each user can turn the opening animation off.
2. The dashboard is usable sooner for everyone, at home and away.

## Non-Goals

- Showing the last known state before the server answers. A door shown closed while it is open is worse than a short wait. To be reopened only if this spec is not enough.
- A shorter animation for those who keep it.

## Functional Requirements

### FR1: The preference

**My account > Profile > Preferences** has an **Opening animation** switch, on by default, for every role. It is stored with the account (`preferences.startupAnimation`, absent means on).

The splash is decided before the app knows who is signed in, so each device keeps a copy of the choice. The copy is written when the switch moves and each time the session is restored or opened. A new device shows the animation once, then follows the account.

Off, no splash is drawn on any load. On, the rules of #976 and #1340 are unchanged.

### FR2: Compressed answers

The server compresses JSON and text answers of 1 KB or more when the client accepts it. Pictures, video segments and streams are left as they are.

### FR3: Session restored in one call

A browser that has a refresh token sends it at once. `/auth/status` is read only without a token or when the refresh fails, and the outcome is then the one of today: a server that does not answer never signs the user out.

### FR4: Each thing asked for once, the page first

- Identical reads sent in the same instant share one request.
- The dashboard's data goes first. The list of devices, which it does not show, and the update counters wait for it.
- The full read after the WebSocket opens stays, since it recovers what changed in between. On the first opening, it waits for the page's own data.

### FR5: No outside server at startup

The logo's font, cut down to the five letters of the wordmark (1.1 KB), is part of the page. The interface's own font is kept by the service worker. The content security policy no longer allows Google's font servers.

## Acceptance Criteria

- [x] AC1. With the switch off, a launch of the installed app shows no splash.
- [x] AC2. With the switch on or never touched, the splash behaves as before.
- [x] AC3. The choice follows the account to another device after its first launch.
- [x] AC4. `GET /equipments` is compressed for a client that accepts it, and unchanged for one that does not.
- [x] AC5. A launch with the server down keeps the session.
- [x] AC6. On the first load, no address is read twice before the dashboard shows its equipments.
- [x] AC7. No request leaves for another host at startup.
- [x] AC8. Before and after are measured on the same house and the same link, and the numbers are in `plan.md`.

## Edge Cases

- Storage unavailable (private mode): the splash shows, as before.
- Two accounts on one device: the last one signed in decides.
- The WebSocket never opens: devices are still read, after the page's data.
- A write followed by a read: never served by a read sent before the write.

## Docs Delta

| Page (EN and FR)                                     | Change                                 |
| ---------------------------------------------------- | -------------------------------------- |
| `docs/user/dashboard.md` + `.fr.md`                  | The opening animation and its switch   |
| `docs/technical/architecture/frontend.md` + `.fr.md` | What happens when the app opens        |
| `docs/technical/api-reference.md` + `.fr.md`         | `startupAnimation`, compressed answers |

No screenshot to retake.
