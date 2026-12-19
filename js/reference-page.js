(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  if (params.get("embedded") === "1" && window.self !== window.top) {
    document.documentElement.classList.add("reference-embedded");
  }

  var destinations = {
    home: { href: "index.html", label: "← Back to main screen" },
    studio: { href: "host.html", label: "← Back to Game Master Studio" },
    "game-studio": { href: "game-host.html", label: "← Back to Game Master Studio" },
    player: { href: "story.html", label: "← Back to player page" },
    "game-player": { href: "game-player.html", label: "← Back to the game" },
    "draw-studio": { href: "draw-host.html", label: "Back to Draw Studio" },
    "draw-player": { href: "draw-player.html", label: "Back to drawing" }
  };
  var source = params.get("from");
  var destination = Object.prototype.hasOwnProperty.call(destinations, source) ? destinations[source] : destinations.home;
  document.querySelectorAll(".reference-return").forEach(function (link) {
    link.href = destination.href;
    link.textContent = destination.label;
  });
  if (source === "studio" || source === "game-studio") {
    document.querySelectorAll(".reference-studio-link").forEach(function (link) { link.classList.add("hidden"); });
  }
}());
