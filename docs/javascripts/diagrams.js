// Draws the ```mermaid blocks of a page. Mermaid is served by the site itself
// (vendor/) and fetched only by a page that has a diagram. The colours come from
// technical.css, so a diagram follows the light and the dark theme without being drawn
// again. A left-to-right diagram is drawn top to bottom on a narrow screen.
(function () {
  "use strict";
  var library = new URL("vendor/mermaid-13.0.0.min.js", document.currentScript.src).href;
  var NARROW = 640;
  // Under this share of its natural size a label is too small: the block scrolls instead.
  var SMALLEST = 0.78;
  var drawing = 0;

  function load() {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = library;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  function configure(narrow) {
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: { fontFamily: "Inter, sans-serif", fontSize: "14px" },
      flowchart: {
        useMaxWidth: false,
        nodeSpacing: narrow ? 14 : 24,
        rankSpacing: narrow ? 34 : 38,
        padding: narrow ? 7 : 11,
        wrappingWidth: narrow ? 150 : 230,
        minNodeWidth: 0,
      },
    });
  }

  function draw(block) {
    var narrow = block.clientWidth < NARROW;
    if (narrow === block.sowelNarrow) return Promise.resolve();
    block.sowelNarrow = narrow;
    var source = block.sowelSource;
    if (narrow) source = source.replace(/\b(flowchart|direction) LR\b/g, "$1 TB");
    configure(narrow);
    drawing += 1;
    return window.mermaid.render("sowel-diagram-" + drawing, source).then(function (result) {
      block.innerHTML = result.svg;
      var svg = block.querySelector("svg");
      var width = svg.viewBox.baseVal.width;
      svg.removeAttribute("height");
      svg.style.width = "100%";
      svg.style.maxWidth = width + "px";
      svg.style.minWidth = Math.round(width * SMALLEST) + "px";
      block.dataset.ready = "drawn";
    });
  }

  function start() {
    var blocks = Array.prototype.slice.call(document.querySelectorAll(".sowel-diagram"));
    if (blocks.length === 0) return;
    blocks.forEach(function (block) {
      block.sowelSource = block.textContent;
    });
    function drawAll() {
      return blocks.reduce(function (before, block) {
        return before.then(function () {
          return draw(block);
        });
      }, Promise.resolve());
    }
    // The boxes are measured with the page's font: it has to be there first.
    Promise.all([
      load(),
      document.fonts.load("500 14px Inter"),
      document.fonts.load("600 14px Inter"),
    ])
      .then(function () {
        return drawAll();
      })
      .then(function () {
        var waiting;
        window.addEventListener("resize", function () {
          clearTimeout(waiting);
          waiting = setTimeout(drawAll, 200);
        });
      })
      .catch(function () {
        blocks.forEach(function (block) {
          if (block.dataset.ready === "drawn") return;
          block.textContent = block.sowelSource;
          block.dataset.ready = "failed";
        });
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
