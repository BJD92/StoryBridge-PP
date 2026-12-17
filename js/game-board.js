(function () {
  "use strict";

  var icons = { leaf: "🍃", shell: "🐚", gem: "💎", star: "⭐", gear: "⚙️", pebble: "🪨" };
  var palettes = ["forest", "ocean", "cosmic", "sunset", "royal"];
  var appearances = { girl: "👧", boy: "👦", woman: "👩", man: "👨" };

  function playerLabel(player) {
    var marker = Object.prototype.hasOwnProperty.call(appearances, player.appearance) ? appearances[player.appearance] + " " : "";
    return marker + player.name;
  }

  function validTheme(theme) {
    return Boolean(theme && typeof theme.title === "string" &&
      Object.prototype.hasOwnProperty.call(icons, theme.stone) && palettes.indexOf(theme.palette) !== -1);
  }

  function render(stones, state) {
    if (!validTheme(state.theme)) throw new Error("The game theme is invalid.");
    stones.dataset.stone = state.theme.stone;
    stones.dataset.palette = state.theme.palette;
    stones.replaceChildren();
    var columns = window.matchMedia("(max-width: 480px)").matches ? 2 :
      window.matchMedia("(max-width: 900px)").matches ? 4 : 5;
    for (var stone = 1; stone <= state.boardSize; stone++) {
      var tile = document.createElement("li");
      var row = Math.floor((stone - 1) / columns);
      var offset = (stone - 1) % columns;
      tile.style.gridRow = String(row + 1);
      tile.style.gridColumn = String(row % 2 === 0 ? offset + 1 : columns - offset);
      if (stone < state.boardSize) tile.dataset.path = offset === columns - 1 ? "down" : row % 2 === 0 ? "right" : "left";
      var title = document.createElement("strong");
      title.textContent = icons[state.theme.stone] + " " + stone + (state.cardStones.indexOf(stone) !== -1 ? " ✦" : "") +
        (stone === state.boardSize ? " · Finish" : "");
      tile.appendChild(title);
      var players = state.players.filter(function (player) { return player.position === stone; });
      if (players.length) {
        var names = document.createElement("span");
        names.textContent = players.map(playerLabel).join(", ");
        tile.appendChild(names);
      }
      stones.appendChild(tile);
    }
  }

  window.StoryBridgeBoard = { validTheme: validTheme, render: render, playerLabel: playerLabel };
}());
