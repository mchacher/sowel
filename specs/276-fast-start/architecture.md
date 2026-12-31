# Architecture: Spec 276

## Startup, after

```
index.html
  splash.js            reads sowel_startup_animation, then the #976 / #1340 rules
  font of the wordmark inline, 1.1 KB
main.tsx
  checkStatus()        refresh token stored -> POST /auth/refresh
                       refused or no answer -> GET /auth/status, then as before
AppLayout + page       zones, equipments, aggregation, widgets, recipes (one request each)
  first load settled -> devices, plugin counters
WebSocket open         alarms at once; full read after the first load
```

## The preference

`UserPreferences.startupAnimation?: boolean` in `src/shared/types.ts` and `ui/src/types.ts`. No migration: preferences are a JSON column and `PUT /me/preferences` stores the object as sent.

`ui/src/lib/startup-animation.ts` owns the device copy (`localStorage.sowel_startup_animation`, `off` or absent). `useAuth` writes it whenever its `user` changes, so login, restore and the switch share one path. Signing out keeps the copy.

`ui/public/splash.js` reads the key and adds `no-splash`, the class it already uses.

## Compression

An `onSend` hook in `src/api/compression.ts`, registered before the routes. Gzip only (Brotli costs more CPU for little on this size), from 1024 bytes, on a closed list: JSON, text, JavaScript, CSS, SVG and the web manifest. A stream is compressed only when its length is known, so a live one goes out as it comes. Partial, unchanged and already compressed answers are left alone, and so are requests.

`@fastify/compress` was tried first and dropped: it adds types of its own to the list (`application/octet-stream`, which some cameras use for their video) and decompresses requests by default.

## Shared reads

`fetchJSON` keeps the promise of a `GET` without options until the next microtask. The effects of one React commit run together, so they share it. No answer from the network can be handled before that, so a read that follows a write is always a new request. This is why it needs no invalidation.

## First load

`ui/src/lib/first-load.ts` holds one promise, resolved by default. `AppLayout` sets it to the settled reads of zones, equipments and aggregation. `useWebSocket` and `usePluginUpdates` wait for it, five seconds at most. The alarms do not wait. The devices are read by the WebSocket's full read, or by `AppLayout` when the socket is not open by then.

## Files

| File                                                            | Change                                         |
| --------------------------------------------------------------- | ---------------------------------------------- |
| `src/shared/types.ts`, `ui/src/types.ts`                        | `startupAnimation`                             |
| `ui/public/splash.js`                                           | Reads the device copy                          |
| `ui/src/lib/startup-animation.ts`                               | New                                            |
| `ui/src/store/useAuth.ts`                                       | Device copy; one-call restore                  |
| `ui/src/pages/SettingsPage.tsx`                                 | The switch                                     |
| `src/api/compression.ts`                                        | New                                            |
| `src/api/server.ts`                                             | Compression, content security policy           |
| `ui/src/api/client.ts`                                          | Shared reads                                   |
| `ui/src/lib/first-load.ts`                                      | New                                            |
| `ui/src/components/layout/AppLayout.tsx`                        | Order of the first reads                       |
| `ui/src/store/useWebSocket.ts`                                  | Full read after the first load                 |
| `ui/src/components/layout/use{Plugin,Service,Solite}Updates.ts` | Waits for the first load                       |
| `ui/index.html`, `ui/vite.config.ts`                            | Inline wordmark font, interface font precached |
