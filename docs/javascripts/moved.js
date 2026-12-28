// A section that went to another page leaves a link behind, which carries the
// section's former id and the class `sowel-moved`. Arriving on that id, from an
// old link or a bookmark, leads straight to the section.
(function () {
  "use strict";
  function follow() {
    var id = decodeURIComponent(window.location.hash.slice(1));
    var link = id && document.getElementById(id);
    if (link && link.classList.contains("sowel-moved")) window.location.replace(link.href);
  }
  window.addEventListener("hashchange", follow);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", follow);
  } else {
    follow();
  }
})();
