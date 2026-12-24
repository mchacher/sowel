/* Spec 127 — Web Push handlers, imported into the generated service worker.
 * The backend sends a JSON payload { title, body, url? }. */
/* global self, clients */

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_e) {
    data = { body: event.data && event.data.text ? event.data.text() : "" };
  }
  const title = data.title || "Sowel";
  const options = {
    body: data.body || "",
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    // No tag: a shared one made each notification replace the one before.
    data: { url: data.url },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        // The page already open goes where the notification points, if anywhere.
        if ("focus" in client) {
          return client.focus().then((c) => (url && c && "navigate" in c ? c.navigate(url) : c));
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url || "/dashboard");
      return undefined;
    }),
  );
});
