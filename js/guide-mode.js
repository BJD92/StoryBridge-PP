(function () {
  "use strict";
  var mode = new URLSearchParams(window.location.search).get("mode");
  if (mode === "story" || mode === "game") document.documentElement.dataset.guideMode = mode;
}());
