(function () {
  "use strict";
  var mode = new URLSearchParams(window.location.search).get("mode");
  if (mode === "story" || mode === "game" || mode === "draw" || mode === "chess") document.documentElement.dataset.guideMode = mode;
}());
