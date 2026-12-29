(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  if (params.get("embedded") === "1" && window.self !== window.top) {
    document.documentElement.classList.add("reference-embedded");
  }

  var destinations = {
    home: { href: "personal.html", label: "← Back to main screen" },
    welcome: { href: "index.html", label: "Back to mode selection" },
    "educational-home": { href: "education/index.html", label: "Back to Educational Mode" },
    studio: { href: "host.html", label: "← Back to Story Master Studio" },
    "game-studio": { href: "game-host.html", label: "← Back to Game Master Studio" },
    "chess-studio": { href: "chess-host.html", label: "← Back to Chess Master Studio" },
    player: { href: "player.html", label: "← Back to player page" },
    "game-player": { href: "game-player.html", label: "← Back to the game" },
    "chess-player": { href: "chess-player.html", label: "← Back to Chess" },
    "chess-host-player": { href: "chess-player.html?host=1", label: "← Back to Chess" },
    "draw-studio": { href: "draw-host.html", label: "Back to Draw Master Studio" },
    "draw-player": { href: "draw-player.html", label: "Back to drawing" }
  };
  var source = params.get("from");
  var destination = Object.prototype.hasOwnProperty.call(destinations, source) ? destinations[source] : destinations.home;
  document.querySelectorAll(".reference-return").forEach(function (link) {
    link.href = destination.href;
    link.textContent = destination.label;
  });
  var mode = params.get("mode");
  var studios = { story: "host.html", game: "game-host.html", draw: "draw-host.html", chess: "chess-host.html" };
  document.querySelectorAll(".reference-studio-link").forEach(function (link) {
    if (Object.prototype.hasOwnProperty.call(studios, mode)) link.href = studios[mode];
    if (source === "studio" || source === "game-studio" || source === "draw-studio" || source === "chess-studio" ||
        source === "player" || source === "game-player" || source === "draw-player" ||
        source === "chess-player" || source === "chess-host-player") link.classList.add("hidden");
  });
  document.querySelectorAll("a[data-guide-link]").forEach(function (link) {
    var url = new URL(link.href, window.location.href);
    url.searchParams.set("from", Object.prototype.hasOwnProperty.call(destinations, source) ? source : "home");
    if (params.get("embedded") === "1" && window.self !== window.top) url.searchParams.set("embedded", "1");
    link.href = url.href;
  });
}());
