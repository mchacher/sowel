# Interface { #frontend-architecture }

How the web interface gets its data, loads its pages and looks the way it does.
{ .sowel-lead }

It is a React application in `ui/`, a Vite project of its own, installable on a phone (PWA).

## State { #state-management }

One **Zustand** store per domain (devices, equipments, zones, modes, recipes) holds the data. The WebSocket updates them as events arrive. When it reconnects, the stores catch up, with what changed or with everything.

## Styling { #styling }

- Tailwind utility classes, without custom CSS files.
- Designed for the phone first, with breakpoints at 640 and 1024 px.
- A dark mode, through Tailwind's `class` strategy, for a dashboard read at night.

## Languages { #internationalization }

English and French, in `ui/src/i18n/locales/en.json` and `fr.json`. A recipe carries its own translations, in its `i18n` field ([how to](../recipe-development.md#translations-i18n)).

## Code splitting { #code-splitting-1187 }

Issue #1187. The first load has the public pages, the layout, Dashboard and Home. Every other page is a chunk of its own (`lazyPage` in `ui/src/lib/lazy-page.ts`), fetched at the first visit.

- **While a chunk loads**, a direct visit shows a spinner inside the layout. A click inside the application keeps the previous page on screen, because React Router navigates in a transition.
- **A tab opened before an update** may ask for a chunk the server no longer has. `lazyPage` then reloads the page, once per 10 s at most, and after that the page's error boundary takes over. When the server does not answer at all, it does not reload: it tries again when the browser is back online, or every 5 s.
- **A page that fails** leaves the top bar and the menu usable, since each page has its own error boundary, reset on navigation.
- `hls.js` loads when a camera's live view starts. Plugin icons come from the closed set of `ui/src/lib/plugin-icons.ts`. A lint rule refuses a namespace import of `lucide-react` and a static import of `hls.js`.
- **Offline**, an installed PWA opens any page: the service worker keeps every chunk, within Workbox's limit of 2 MiB a file.
- **The CI checks the size of the first load** (`npm run check:bundle` in `ui/`): 1,300,000 bytes at most for the entry chunk, 1,400,000 with the chunks loaded with it.

## Opening the app { #startup }

Spec 276. What happens between the launch and a usable dashboard, in order:

1. `public/splash.js` decides before the first paint whether the opening animation shows. It reads this device's copy of the account's choice (`sowel_startup_animation`), written by `useAuth`.
2. A browser with a session restores it with one call, `POST /auth/refresh`. `GET /auth/status` is read only without a session, or when that call fails.
3. The layout and the page read their lists. Identical reads sent together share one request (`fetchJSON`).
4. What the page does not show waits for them (`ui/src/lib/first-load.ts`): the devices, the update counters, and the full read made when the WebSocket opens.

Nothing is asked of another server: the wordmark's font is inline in `ui/index.html`, and the interface's font is kept by the service worker.

## Design system { #design-system }

The full rules are in [`design-system/`](https://github.com/mchacher/sowel/tree/main/design-system) in the repository.

| Property           | Value                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| **Body font**      | Inter, with `tabular-nums` for numbers                                                                                        |
| **Monospace font** | JetBrains Mono, for logs, JSON, ids, versions and code only                                                                   |
| **Primary color**  | `#1A4F6E` (ocean blue), hover `#144159`, light `#EEF5F8`. `bg-primary-fill` carries text, `bg-primary` (the ink) never does   |
| **Color roles**    | Amber `#F2C035` means on or running, nothing else. The others are in `design-system/tokens.md`, section 1.2                   |
| **Spacing**        | Multiples of 4 px                                                                                                             |
| **Radius**         | 6 px for controls (`rounded-sm`), 10 px for cards (`rounded-md`), 16 px for modals and sheets (`rounded-lg`), or full         |
| **Cards**          | Class `card`: no border, a soft shadow in light, a lighter tone in dark. A group inside a card is a well (`bg-background`)    |
| **Type scale**     | `text-micro` 11, `caption` 12, `small` 13, `body` 14, `lead` 16, `title` 20, `display` 28, `value` 40 px. Lint refuses others |
| **Controls**       | Fields and secondary buttons keep `border border-border` and a focus ring. `shadow-lg` is for modals, sheets and popovers     |
| **Icons**          | Lucide React, 1.5 px stroke                                                                                                   |
