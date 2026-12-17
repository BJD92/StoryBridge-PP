(function () {
  "use strict";

  var icons = { leaf: "🍃", shell: "🐚", gem: "💎", star: "⭐", gear: "⚙️", pebble: "🪨" };
  var palettes = ["forest", "ocean", "cosmic", "sunset", "royal"];
  var appearances = { girl: "👧", boy: "👦", woman: "👩", man: "👨" };
  var pieces = ["🦊", "🐼", "🐸", "🐰", "🦁", "🦋", "🐙", "🦄", "🐢", "🐱"];

  function playerLabel(player, slot) {
    var marker = Object.prototype.hasOwnProperty.call(appearances, player.appearance) ? appearances[player.appearance] + " " : "";
    return pieces[slot] + " " + marker + player.name;
  }

  function addPieces(container, players) {
    players.forEach(function (entry) {
      var piece = document.createElement("span");
      piece.className = "game-piece";
      piece.textContent = pieces[entry.slot];
      piece.title = entry.player.name;
      piece.setAttribute("aria-label", playerLabel(entry.player, entry.slot));
      container.appendChild(piece);
    });
  }

  function validTheme(theme) {
    return Boolean(theme && typeof theme.title === "string" &&
      Object.prototype.hasOwnProperty.call(icons, theme.stone) && palettes.indexOf(theme.palette) !== -1);
  }

  function render(stones, state, trail, start) {
    if (!validTheme(state.theme)) throw new Error("The game theme is invalid.");
    stones.dataset.stone = state.theme.stone;
    stones.dataset.palette = state.theme.palette;
    stones.replaceChildren();
    var columns = 10;
    var rows = Math.ceil(state.boardSize / columns);
    stones.style.gridTemplateRows = "repeat(" + rows + ", 1fr)";
    var atStart = state.players.map(function (player, slot) { return { player: player, slot: slot }; })
      .filter(function (entry) { return entry.player.position === 0; });
    start.replaceChildren();
    start.classList.toggle("hidden", !atStart.length);
    if (atStart.length) {
      var startLabel = document.createElement("strong");
      startLabel.textContent = "START";
      start.appendChild(startLabel);
      var startPieces = document.createElement("span");
      startPieces.className = "game-start-pieces";
      addPieces(startPieces, atStart);
      start.appendChild(startPieces);
    }
    var xOffsets = [-8, 10, -5, 8, -9, 6, 0, -6];
    var yOffsets = [5, -8, 7, -3, 8, -6, 4, -2];
    var points = [];
    for (var stone = 1; stone <= state.boardSize; stone++) {
      var tile = document.createElement("li");
      var row = Math.floor((stone - 1) / columns);
      var offset = (stone - 1) % columns;
      var column = row % 2 === 0 ? offset : columns - 1 - offset;
      var x = 50 + xOffsets[(stone - 1) % xOffsets.length];
      var y = 50 + yOffsets[(stone - 1) % yOffsets.length];
      tile.style.gridRow = String(row + 1);
      tile.style.gridColumn = String(column + 1);
      points.push([column * 100 + x, row * 100 + y]);
      var marker = document.createElement("div");
      marker.className = "game-stone-marker";
      marker.style.left = x + "%";
      marker.style.top = y + "%";
      var title = document.createElement("strong");
      title.textContent = (stone === state.boardSize ? "🏁 " : "") + stone +
        (state.cardStones.indexOf(stone) !== -1 ? " ✦" : "");
      marker.appendChild(title);
      var players = state.players.map(function (player, slot) { return { player: player, slot: slot }; })
        .filter(function (entry) { return entry.player.position === stone; });
      if (players.length) {
        tile.className = "game-stone-occupied";
        var names = document.createElement("span");
        names.className = "game-stone-players";
        if (row === rows - 1) names.className += " game-stone-players-above";
        if (column === 0) names.className += " game-stone-players-left";
        if (column === columns - 1) names.className += " game-stone-players-right";
        addPieces(names, players);
        marker.appendChild(names);
      }
      tile.setAttribute("aria-label", "Stone " + stone + (stone === state.boardSize ? ", finish" : "") +
        (state.cardStones.indexOf(stone) !== -1 ? ", card" : "") +
        (players.length ? ", " + players.map(function (entry) { return playerLabel(entry.player, entry.slot); }).join(", ") : ""));
      tile.appendChild(marker);
      stones.appendChild(tile);
    }
    trail.setAttribute("viewBox", "0 0 " + columns * 100 + " " + rows * 100);
    trail.firstElementChild.setAttribute("d", points.map(function (point, index) {
      return (index ? "L " : "M ") + point[0] + " " + point[1];
    }).join(" "));
  }

  function createCamera(viewport, board, stones, fullButton, followButton) {
    var seen = null;
    var latest = null;
    var following = false;

    function draw() {
      var width = viewport.clientWidth;
      var height = viewport.clientHeight;
      if (!width || !height) return;
      var fit = Math.min(width / 1200, height / 800);
      var scale = following && latest ? fit * 2.5 : fit;
      var x = (width - 1200 * scale) / 2;
      var y = (height - 800 * scale) / 2;
      if (following && latest) {
        var tile = stones.children[Math.max(1, latest.position) - 1];
        var marker = tile && tile.firstElementChild;
        if (marker) {
          x = Math.max(width - 1200 * scale, Math.min(0, width / 2 - (tile.offsetLeft + marker.offsetLeft) * scale));
          y = Math.max(height - 800 * scale, Math.min(0, height / 2 - (tile.offsetTop + marker.offsetTop) * scale));
        }
      }
      board.style.transform = "translate(" + x + "px, " + y + "px) scale(" + scale + ")";
      fullButton.disabled = !following;
      followButton.disabled = !latest || following;
    }

    fullButton.addEventListener("click", function () { following = false; draw(); });
    followButton.addEventListener("click", function () { if (latest) { following = true; draw(); } });
    return {
      reset: function () { seen = null; latest = null; following = false; },
      update: function (state) {
        var move = state.lastMove;
        var valid = move && Number.isSafeInteger(move.number) && move.number > 0 &&
          Number.isInteger(move.slot) && move.slot >= 0 && move.slot < state.players.length &&
          Number.isInteger(move.position) && move.position >= 0 && move.position <= state.boardSize;
        if (valid) {
          latest = move;
          if (seen !== null && move.number > seen) following = true;
          seen = move.number;
        } else if (seen === null) {
          seen = 0;
        }
        draw();
      },
      draw: draw,
    };
  }

  window.StoryBridgeBoard = { validTheme: validTheme, render: render, playerLabel: playerLabel, createCamera: createCamera };
}());
