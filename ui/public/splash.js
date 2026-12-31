// Splash gate (#976). Loaded as a classic, render-blocking script from
// <head>, so it decides before the first paint and the splash never flashes.
// It lives in public/ rather than inline in index.html because the CSP is
// `script-src 'self'`.
//
// The splash is for a first landing, or a return after a long absence (the
// PWA's cold start in the morning). A refresh, a deep link opened in a new
// tab, a notification tap: straight to the app. localStorage, not
// sessionStorage, because a link opened in a new tab starts a fresh session.
// No storage (private mode, blocked site data): the splash shows, as before.
//
// Absence is measured from the last time a page was in use, not the last
// load: the stamp is refreshed whenever a page is hidden or closed, so a tab
// used all day and refreshed in the evening goes straight to the app.
//
// The installed app is the exception (#1340): it shows the splash on every
// launch, whatever the absence, and skips it on a refresh, a back/forward
// load or a return from an OAuth provider. A return from
// the background does not reload the page, so it never reaches this script.
// Under the 8-hour rule alone, someone who opens the app several times a day
// never saw the splash again.
//
// A user can turn it off (spec 276). The choice belongs to the account, but
// nobody is signed in yet here: lib/startup-animation.ts keeps a copy of it.
(function () {
  var KEY = "sowel_last_visit";
  var ABSENCE_MS = 8 * 60 * 60 * 1000;
  var root = document.documentElement;
  var now = Date.now();
  var last = null;

  function stamp() {
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch (e) {
      // no storage: every load shows the splash, as before
    }
  }

  try {
    last = Number(localStorage.getItem(KEY)) || null;
  } catch (e) {
    last = null;
  }
  stamp();
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") stamp();
  });
  window.addEventListener("pagehide", stamp);

  // Theme before first paint, so neither the splash nor the empty page
  // behind a skipped one flashes light for a dark-mode user. main.tsx
  // applies the same setting again through applyTheme (theme.ts).
  try {
    var theme = localStorage.getItem("sowel_theme");
    var dark =
      theme === "dark" ||
      (theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) root.classList.add("dark");
  } catch (e) {
    // theme.ts will apply it once the bundle runs
  }

  // The home-screen app: the manifest's display mode, or Safari's own flag.
  var standalone = false;
  try {
    standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
  } catch (e) {
    standalone = false;
  }
  // Not a launch: a refresh, a back/forward load, or the way back from an
  // OAuth provider (the callback lands on /settings/integrations?oauth_…).
  var notLaunch = false;
  try {
    var nav = performance.getEntriesByType("navigation")[0];
    notLaunch = !!nav && (nav.type === "reload" || nav.type === "back_forward");
  } catch (e) {
    notLaunch = false;
  }
  try {
    if (/[?&]oauth_/.test(window.location.search)) notLaunch = true;
  } catch (e) {
    // no location: judged by the navigation type alone
  }
  var recent = last !== null && now - last >= 0 && now - last < ABSENCE_MS;

  var off = false;
  try {
    off = localStorage.getItem("sowel_startup_animation") === "off";
  } catch (e) {
    off = false;
  }

  if (off || (standalone ? notLaunch : recent)) {
    root.classList.add("no-splash");
  } else {
    // main.tsx counts the splash's minimum from here, the first paint.
    root.dataset.splashTs = String(now);
  }
})();
