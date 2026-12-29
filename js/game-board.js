(function () {
  "use strict";

  var icons = { leaf: "🍃", shell: "🐚", gem: "💎", star: "⭐", gear: "⚙️", pebble: "🪨" };
  var palettes = ["forest", "ocean", "cosmic", "sunset", "royal"];
  var floatLayouts = new WeakMap();
  var routeLayouts = new WeakMap();
  var appearances = { girl: "👧", boy: "👦", woman: "👩", man: "👨" };
  var pieces = ["🦊", "🐼", "🐸", "🐰", "🦁", "🦋", "🐙", "🦄", "🐢", "🐱"];
  var characterColours = ["#ffab70", "#6be9ff", "#ff79b8", "#a8ed71", "#ce9aff",
    "#ffe06b", "#789fff", "#ff716b", "#68e5bd", "#f0eaff"];
  var adultColours = ["#f4bf56", "#b58bff", "#98c2e8", "#87a467", "#53bce5",
    "#ed8d50", "#abdcff", "#e48da6", "#46b599", "#c7a574"];
  var tokenSets = {
    "children-v1": [
      { name: "Fox", symbol: "🦊" }, { name: "Whale", symbol: "🐋" },
      { name: "Monkey", symbol: "🐵" }, { name: "Otter", symbol: "🦦" },
      { name: "Elephant", symbol: "🐘" }, { name: "Robot", symbol: "🤖" },
      { name: "Planet", symbol: "🪐" }, { name: "Kite", symbol: "🪁" },
      { name: "Toy car", symbol: "🚗" }, { name: "Yo-yo", symbol: "🪀" },
    ],
    "adult-v1": [
      { name: "Compass", symbol: "🧭" }, { name: "Owl", symbol: "🦉" },
      { name: "Wolf", symbol: "🐺" }, { name: "Mountain", symbol: "⛰️" },
      { name: "Sailboat", symbol: "⛵" }, { name: "Lantern", symbol: "🏮" },
      { name: "Telescope", symbol: "🔭" }, { name: "Key", symbol: "🗝️" },
      { name: "Globe", symbol: "🌍" }, { name: "Horse", symbol: "🐎" },
    ],
  };

  function tokensForAudience(audience) {
    var tokens = tokenSets[audience + "-v1"];
    return tokens ? tokens.map(function (token, index) {
      return { name: token.name, symbol: token.symbol, colour: (audience === "adult" ? adultColours : characterColours)[index] };
    }) : [];
  }

  function pieceColour(slot, state) {
    var index = state.tokenSet ? state.tokenSlots[slot] :
      state.theme.characters ? state.characterSlots[slot] : slot;
    return (state.tokenSet === "adult-v1" ? adultColours : characterColours)[index];
  }

  function playerLabel(player, slot, theme, characterSlots, tokenSet, tokenSlots) {
    if (tokenSet && tokenSets[tokenSet] && Array.isArray(tokenSlots)) {
      return tokenSets[tokenSet][tokenSlots[slot]].symbol + " " + player.name;
    }
    if (theme && Array.isArray(theme.characters) && Array.isArray(characterSlots)) {
      return player.name + " · " + theme.characters[characterSlots[slot]];
    }
    var themed = theme && Array.isArray(theme.pieces);
    var marker = !themed && Object.prototype.hasOwnProperty.call(appearances, player.appearance) ? appearances[player.appearance] + " " : "";
    return (themed ? theme.pieces[slot] : pieces[slot]) + " " + marker + player.name;
  }

  function createPiece(player, slot, state) {
    var theme = state.theme;
    var piece = document.createElement("span");
    piece.className = "game-piece";
    piece.style.setProperty("--game-piece-colour", pieceColour(slot, state));
    if (state.tokenSet) {
      piece.textContent = tokenSets[state.tokenSet][state.tokenSlots[slot]].symbol;
    } else if (theme.characters) {
      var index = state.characterSlots[slot];
      piece.className += " game-character-piece";
      piece.textContent = Array.from(theme.characters[index])[0];
      piece.style.backgroundImage = "var(--game-character-" + index + ", none)";
      piece.style.color = "var(--game-character-" + index + "-text, white)";
    } else {
      piece.textContent = theme.pieces ? theme.pieces[slot] : pieces[slot];
    }
    piece.title = player.name;
    piece.setAttribute("data-game-slot", String(slot));
    piece.setAttribute("aria-label", playerLabel(player, slot, theme, state.characterSlots, state.tokenSet, state.tokenSlots));
    return piece;
  }

  function addPieces(container, players, state) {
    players.forEach(function (entry) {
      container.appendChild(createPiece(entry.player, entry.slot, state));
    });
  }

  function validTheme(theme) {
    return Boolean(theme && typeof theme.title === "string" &&
      Object.prototype.hasOwnProperty.call(icons, theme.stone) && palettes.indexOf(theme.palette) !== -1 &&
      (theme.pieces === undefined || (Array.isArray(theme.pieces) && theme.pieces.length === 10 &&
        theme.pieces.every(function (piece) { return typeof piece === "string" && piece.trim() && piece.length <= 16; }) &&
        new Set(theme.pieces).size === 10)) &&
      (theme.characters === undefined || (Array.isArray(theme.characters) && theme.characters.length === 10 &&
        theme.characters.every(function (name) { return typeof name === "string" && name.trim() && name.length <= 40; }) &&
        new Set(theme.characters.map(function (name) { return name.trim().toLowerCase(); })).size === 10 &&
        typeof theme.characterVersion === "string" && /^[0-9a-f-]{36}$/i.test(theme.characterVersion))));
  }

  function validCharacters(state) {
    if (state.tokenSet !== undefined || state.tokenSlots !== undefined) {
      return Object.prototype.hasOwnProperty.call(tokenSets, state.tokenSet) && Array.isArray(state.tokenSlots) &&
        state.tokenSlots.length === state.players.length &&
        state.tokenSlots.every(function (index) { return Number.isInteger(index) && index >= 0 && index < 10; }) &&
        new Set(state.tokenSlots).size === state.tokenSlots.length;
    }
    if (!state.theme.characters) return true;
    return Array.isArray(state.characterSlots) && state.characterSlots.length === state.players.length &&
      state.characterSlots.every(function (index) { return Number.isInteger(index) && index >= 0 && index < 10; }) &&
      new Set(state.characterSlots).size === state.characterSlots.length;
  }

  function render(stones, state, trail, start) {
    if (!validTheme(state.theme) || !validCharacters(state)) throw new Error("The game theme is invalid.");
    stones.dataset.stone = state.theme.stone;
    stones.dataset.palette = state.theme.palette;
    stones.classList.toggle("game-stones-long", state.boardSize >= 100);
    stones.classList.toggle("game-stones-extra-long", state.boardSize >= 200);
    stones.replaceChildren();
    var columns = state.boardSize >= 100 ? 20 : 10;
    stones.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
    var rows = Math.ceil(state.boardSize / columns);
    stones.style.gridTemplateRows = "repeat(" + rows + ", 1fr)";
    // Group once rather than scanning every player for every board stone.
    var playersByPosition = new Map();
    state.players.forEach(function (player, slot) {
      var position = player.position;
      if (!playersByPosition.has(position)) playersByPosition.set(position, []);
      playersByPosition.get(position).push({ player: player, slot: slot });
    });
    var atStart = playersByPosition.get(0) || [];
    start.replaceChildren();
    start.classList.toggle("hidden", !atStart.length);
    addPieces(start, atStart, state);
    var xOffsets = [-8, 10, -5, 8, -9, 6, 0, -6];
    var yOffsets = [5, -8, 7, -3, 8, -6, 4, -2];
    for (var stone = 1; stone <= state.boardSize; stone++) {
      var tile = document.createElement("li");
      var row = Math.floor((stone - 1) / columns);
      var offset = (stone - 1) % columns;
      var column = row % 2 === 0 ? offset : columns - 1 - offset;
      var x = 50 + xOffsets[(stone - 1) % xOffsets.length];
      var y = 50 + yOffsets[(stone - 1) % yOffsets.length];
      tile.style.gridRow = String(row + 1);
      tile.style.gridColumn = String(column + 1);
      var marker = document.createElement("div");
      marker.className = "game-stone-marker";
      marker.style.left = x + "%";
      marker.style.top = y + "%";
      var title = document.createElement("strong");
      var isCard = state.cardStones.indexOf(stone) !== -1;
      var isChallenge = Array.isArray(state.challengeStones) && state.challengeStones.indexOf(stone) !== -1;
      if (isCard) marker.className += " game-card-stone";
      if (isChallenge) marker.className += " game-challenge-stone";
      title.textContent = (stone === state.boardSize ? "🏁 " : "") + stone;
      marker.appendChild(title);
      if (isCard || isChallenge) {
        var symbol = document.createElement("span");
        symbol.className = isCard ? "game-stone-symbol" : "game-challenge-symbol";
        if (isCard && row === rows - 1) symbol.className += " game-stone-symbol-below";
        symbol.setAttribute("aria-hidden", "true");
        if (isCard) {
          var picture = document.createElement("img");
          picture.src = "images/game-card-deck.svg";
          picture.alt = "";
          picture.width = 24;
          picture.height = 24;
          symbol.appendChild(picture);
        } else {
          symbol.textContent = "!";
        }
        marker.appendChild(symbol);
      }
      var players = playersByPosition.get(stone) || [];
      var mainPlayers = players.filter(function (entry) { return !entry.player.trail || !entry.player.trail.step; });
      if (players.length) {
        marker.className += " has-player-colours";
        if (!mainPlayers.length) marker.className = marker.className.replace(" has-player-colours", "");
        marker.style.setProperty("--game-stone-colours", mainPlayers.map(function (entry, index) {
          return pieceColour(entry.slot, state) + " " + (index * 360 / mainPlayers.length) + "deg " +
            ((index + 1) * 360 / mainPlayers.length) + "deg";
        }).join(", "));
        tile.className = "game-stone-occupied";
        var names = document.createElement("span");
        names.className = "game-stone-players";
        if (row === rows - 1) names.className += " game-stone-players-above";
        if (column === 0) names.className += " game-stone-players-left";
        if (column === columns - 1) names.className += " game-stone-players-right";
        addPieces(names, players, state);
        marker.appendChild(names);
      }
      tile.setAttribute("aria-label", "Stone " + stone + (stone === state.boardSize ? ", finish" : "") +
        (state.routes && state.routes.some(function (route) { return route.junction === stone; }) ? ", route junction" : "") +
        (isCard ? ", card" : isChallenge ? ", challenge" : "") +
        (players.length ? ", " + players.map(function (entry) {
          return playerLabel(entry.player, entry.slot, state.theme, state.characterSlots, state.tokenSet, state.tokenSlots);
        }).join(", ") : ""));
      tile.appendChild(marker);
      stones.appendChild(tile);
    }
    positionTokens(stones, start, state);
    positionSymbols(stones);
  }

  function boardGeometry(stones) {
    if (!stones.querySelectorAll || !stones.parentElement) return null;
    var artwork = stones.parentElement;
    var board = { left: 0, top: 0, right: artwork.clientWidth, bottom: artwork.clientHeight };
    if (!artwork.getBoundingClientRect().width) return null;
    function bounds(item) {
      var outer = artwork.getBoundingClientRect();
      var box = item.getBoundingClientRect();
      var scaleX = outer.width / artwork.clientWidth;
      var scaleY = outer.height / artwork.clientHeight;
      return {
        left: (box.left - outer.left) / scaleX, right: (box.right - outer.left) / scaleX,
        top: (box.top - outer.top) / scaleY, bottom: (box.bottom - outer.top) / scaleY,
      };
    }
    return { artwork: artwork, board: board, bounds: bounds };
  }

  function createFloatGrid(width, height, size, obstacles, clearance) {
    var step = 4;
    if (clearance === undefined) clearance = 6;
    var inset = size / 2 + 2;
    var columns = Math.floor((width - inset * 2) / step) + 1;
    var rows = Math.floor((height - inset * 2) / step) + 1;
    var blocked = new Uint8Array(columns * rows);
    function point(index) { return { x: inset + index % columns * step, y: inset + Math.floor(index / columns) * step }; }
    obstacles.forEach(function (box) {
      var padding = size / 2 + clearance;
      var left = Math.max(0, Math.ceil((box.left - padding - inset) / step));
      var right = Math.min(columns - 1, Math.floor((box.right + padding - inset) / step));
      var top = Math.max(0, Math.ceil((box.top - padding - inset) / step));
      var bottom = Math.min(rows - 1, Math.floor((box.bottom + padding - inset) / step));
      for (var y = top; y <= bottom; y++) for (var x = left; x <= right; x++) blocked[y * columns + x] = 1;
    });
    function neighbours(index) {
      var result = [];
      var x = index % columns, y = Math.floor(index / columns);
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= columns || y + dy < 0 || y + dy >= rows) continue;
        var next = index + dy * columns + dx;
        if (!blocked[next] && (!dx || !dy || (!blocked[index + dx] && !blocked[index + dy * columns]))) result.push(next);
      }
      return result;
    }
    // Resting positions share a clear region so every journey can avoid stone outlines.
    var root = blocked.indexOf(0);
    if (root === -1) throw new Error("There is no clear space for the game characters.");
    var reachable = new Uint8Array(blocked.length), available = [root];
    reachable[root] = 1;
    for (var head = 0; head < available.length; head++) {
      neighbours(available[head]).forEach(function (next) {
        if (!reachable[next]) { reachable[next] = 1; available.push(next); }
      });
    }
    function nearest(target, occupied, region) {
      var best = -1, distance = Infinity;
      available.forEach(function (index) {
        var candidate = point(index);
        if (region && (candidate.y < region.top || candidate.y > region.bottom)) return;
        var score = Math.pow(candidate.x - target.x, 2) + Math.pow(candidate.y - target.y, 2);
        if (score >= distance || occupied.some(function (other) {
          return Math.abs(candidate.x - other.x) < size + 2 && Math.abs(candidate.y - other.y) < size + 2;
        })) return;
        best = index; distance = score;
      });
      if (best === -1) throw new Error("There is not enough clear space for the game characters.");
      return point(best);
    }
    function route(from, to) {
      function indexOf(value) { return Math.round((value.y - inset) / step) * columns + Math.round((value.x - inset) / step); }
      var first = indexOf(from), last = indexOf(to);
      var previous = new Int32Array(blocked.length);
      previous.fill(-1);
      previous[first] = first;
      var queue = [first];
      for (var head = 0; head < queue.length && previous[last] === -1; head++) {
        neighbours(queue[head]).forEach(function (next) {
          if (previous[next] === -1) { previous[next] = queue[head]; queue.push(next); }
        });
      }
      if (previous[last] === -1) throw new Error("The character's floating route is unavailable.");
      var path = [point(last)];
      for (var index = last; index !== first;) { index = previous[index]; path.push(point(index)); }
      return path.reverse();
    }
    return { nearest: nearest, route: route };
  }

  function positionTokens(stones, start, state) {
    var geometry = boardGeometry(stones);
    if (!geometry) { floatLayouts.delete(stones); return; }
    var markers = Array.from(stones.querySelectorAll(".game-stone-marker"));
    var boxes = markers.map(geometry.bounds);
    var routes = drawRoutes(stones, state, geometry, boxes);
    var size = state.boardSize >= 200 ? 16 : state.boardSize >= 100 ? 18 : 34;
    var grid = createFloatGrid(geometry.board.right, geometry.board.bottom, size, boxes.concat(routes.boxes),
      state.boardSize >= 100 ? 2 : 6);
    var occupied = [], positions = [];
    function anchor(position) {
      if (!position) return { x: 20, y: 20 };
      var box = boxes[position - 1];
      var above = position > state.boardSize - (state.boardSize >= 100 ? 20 : 10);
      return { x: (box.left + box.right) / 2, y: above ? box.top - size / 2 - 8 : box.bottom + size / 2 + 8 };
    }
    state.players.forEach(function (player, slot) {
      var routePoint = player.trail && routes.points[player.trail.junction + ":" + player.trail.kind + ":" + player.trail.step];
      var point = grid.nearest(routePoint || anchor(player.position), occupied);
      occupied.push(point); positions[slot] = point;
      var container = player.position ? markers[player.position - 1].querySelector(".game-stone-players") : start;
      var piece = container.querySelector('[data-game-slot="' + slot + '"]');
      var box = player.position ? boxes[player.position - 1] : geometry.bounds(start);
      if (player.position) {
        container.style.cssText = "position:absolute;left:50%;top:50%;right:auto;bottom:auto;width:0;height:0;transform:none";
      }
      piece.style.position = "absolute";
      piece.style.left = (point.x - (player.position ? (box.left + box.right) / 2 : box.left) - size / 2) + "px";
      piece.style.top = (point.y - (player.position ? (box.top + box.bottom) / 2 : box.top) - size / 2) + "px";
      piece.style.width = size + "px";
      piece.style.height = size + "px";
      piece.style.fontSize = Math.round(size * 0.68) + "px";
    });
    floatLayouts.set(stones, { grid: grid, positions: positions, size: size, anchor: anchor,
      routePoints: routes.points, artwork: geometry.artwork });
  }

  function drawRoutes(stones, state, geometry, boxes) {
    var previous = routeLayouts.get(stones);
    if (previous) previous.remove();
    var result = { boxes: [], points: {} };
    if (state.adventureVersion !== 1 || !Array.isArray(state.routes) || !state.routes.length) return result;
    var layer = document.createElement("div");
    layer.className = "game-route-layer";
    layer.setAttribute("role", "group");
    layer.setAttribute("aria-label", state.routes.some(function (route) { return route.safeSteps > 0; }) ?
      "Branching safe and adventure trails" : "Adventure shortcuts between rows");
    var grid = createFloatGrid(geometry.board.right, geometry.board.bottom, 20, boxes, state.boardSize >= 100 ? 2 : 6);
    var occupied = [];
    state.routes.forEach(function (route) {
      var entry = boxes[route.junction - 1], exit = boxes[route.exit - 1];
      if (!entry || !exit) throw new Error("The branching route is invalid.");
      var first = { x: (entry.left + entry.right) / 2, y: (entry.top + entry.bottom) / 2 };
      var last = { x: (exit.left + exit.right) / 2, y: (exit.top + exit.bottom) / 2 };
      (route.safeSteps === 0 ? ["adventure"] : ["safe", "adventure"]).forEach(function (kind) {
        var length = kind === "safe" ? route.safeSteps : route.adventureSteps;
        var colour = kind === "safe" ? "#68e5bd" : "#ffbc6b";
        for (var step = 1; step < length; step++) {
          var fraction = route.safeSteps === 0 ? (step - 0.5) / (route.adventureSteps - 1) : step / length;
          var region;
          var y = first.y + (last.y - first.y) * fraction + (kind === "safe" ? 50 : -50);
          if (route.safeSteps === 0) {
            var columns = state.boardSize >= 100 ? 20 : 10;
            var row = Math.floor((route.junction - 1) / columns) + step - 1;
            region = {
              top: Math.max.apply(null, boxes.slice(row * columns, (row + 1) * columns).map(function (box) { return box.bottom; })) + 14,
              bottom: Math.min.apply(null, boxes.slice((row + 1) * columns, (row + 2) * columns).map(function (box) { return box.top; })) - 14,
            };
            y = (region.top + region.bottom) / 2;
          }
          var point = grid.nearest({ x: first.x + (last.x - first.x) * fraction,
            y: y }, occupied, region);
          occupied.push(point);
          result.points[route.junction + ":" + kind + ":" + step] = point;
          var marker = document.createElement("span");
          marker.className = "game-route-stone";
          marker.textContent = (kind === "safe" ? "S" : "A") + step;
          marker.style.left = point.x + "px";
          marker.style.top = point.y + "px";
          marker.style.borderColor = colour;
          marker.setAttribute("aria-label", kind + " trail at stone " + route.junction + ", step " + step);
          var players = state.players.map(function (player, slot) { return { player: player, slot: slot }; })
            .filter(function (entry) { return entry.player.trail && entry.player.trail.junction === route.junction &&
              entry.player.trail.kind === kind && entry.player.trail.step === step; });
          if (players.length) {
            marker.className += " has-player-colours";
            marker.style.setProperty("--route-player-colour", pieceColour(players[0].slot, state));
            marker.style.background = "conic-gradient(" + players.map(function (entry, index) {
              return pieceColour(entry.slot, state) + " " + index * 360 / players.length + "deg " +
                (index + 1) * 360 / players.length + "deg";
            }).join(",") + ")";
          }
          layer.appendChild(marker);
          result.boxes.push({ left: point.x - 12, right: point.x + 12, top: point.y - 12, bottom: point.y + 12 });
        }
      });
    });
    geometry.artwork.appendChild(layer);
    routeLayouts.set(stones, layer);
    return result;
  }

  function positionSymbols(stones) {
    var geometry = boardGeometry(stones);
    if (!geometry) return;
    var artwork = geometry.artwork, board = geometry.board, bounds = geometry.bounds;
    var obstacles = Array.from(artwork.querySelectorAll(".game-stone-marker, .game-piece")).map(bounds);
    Array.from(stones.querySelectorAll(".game-stone-symbol")).forEach(function (symbol) {
      var marker = symbol.parentElement;
      var belowFirst = symbol.classList.contains("game-stone-symbol-below");
      var placed = false;
      for (var pass = 0; pass < 2 && !placed; pass++) {
        var offsets = pass ? [-48, 48, -66, 66, -84, 84] : [0, -18, 18, -30, 30];
        for (var gap = 6; gap <= 180 && !placed; gap += 6) {
          for (var attempt = 0; attempt < offsets.length * 2; attempt++) {
            var side = attempt % 2;
            var offset = offsets[Math.floor(attempt / 2)];
            var below = side === 0 ? belowFirst : !belowFirst;
            symbol.style.left = "calc(50% + " + offset + "px)";
            symbol.style.top = below ? marker.clientHeight + gap + "px" : -symbol.offsetHeight - gap + "px";
            symbol.style.bottom = "auto";
            var box = bounds(symbol);
            if (box.left < board.left || box.right > board.right || box.top < board.top || box.bottom > board.bottom) continue;
            if (obstacles.some(function (other) {
              return box.left < other.right + 2 && box.right > other.left - 2 &&
                box.top < other.bottom + 2 && box.bottom > other.top - 2;
            })) continue;
            obstacles.push(box);
            placed = true;
            break;
          }
        }
      }
      if (!placed) console.warn("Could not find clear space for the symbol on " + marker.parentElement.getAttribute("aria-label"));
    });
  }

  function createCharacterArt(board, fetchImage, onUpdate) {
    var version = "";
    var images = [];
    var pending = [];
    var failures = [];
    var generation = 0;

    function reset() {
      version = "";
      generation++;
      images = [];
      pending = [];
      failures = [];
      for (var index = 0; index < 10; index++) {
        board.style.removeProperty("--game-character-" + index);
        board.style.removeProperty("--game-character-" + index + "-text");
      }
    }

    function ensure(state, indexes, context) {
      if (!state.theme.characters) {
        if (version) reset();
        return;
      }
      if (version !== state.theme.characterVersion) {
        reset();
        version = state.theme.characterVersion;
      }
      var requestedVersion = version;
      var requestedGeneration = generation;
      indexes.forEach(function (index) {
        if (images[index] || pending[index] || failures[index]) return;
        pending[index] = true;
        Promise.resolve().then(function () { return fetchImage(index, context); }).then(function (result) {
          if (result.error) throw result.error;
          var image = typeof result.data === "string" ? result.data.replace(/\s/g, "") : "";
          if (!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image)) throw new Error("Invalid character artwork.");
          if (version !== requestedVersion || generation !== requestedGeneration) return;
          images[index] = "data:image/jpeg;base64," + image;
          board.style.setProperty("--game-character-" + index, 'url("' + images[index] + '")');
          board.style.setProperty("--game-character-" + index + "-text", "transparent");
        }).catch(function (error) {
          if (version !== requestedVersion || generation !== requestedGeneration) return;
          console.error("Could not load character artwork", error);
          failures[index] = true;
        }).finally(function () {
          if (version !== requestedVersion || generation !== requestedGeneration) return;
          pending[index] = false;
          onUpdate();
        });
      });
    }

    return {
      ensure: ensure,
      get: function (index) { return images[index] || ""; },
      failed: function () { return failures.some(Boolean); },
      loading: function () { return pending.some(Boolean); },
      retry: function (state, indexes, context) { failures = []; ensure(state, indexes, context); },
      reset: reset,
    };
  }

  function createCamera(viewport, board, stones, fullButton, followButton, options) {
    var seen = null;
    var latest = null;
    var following = false;
    var floatingPoint = null;

    function draw() {
      var width = viewport.clientWidth;
      var height = viewport.clientHeight;
      if (!width || !height) return;
      var fit = Math.min(width / 1200, height / 800);
      var scale = following && latest ? fit * 2.5 : fit;
      if (following && latest && options && options.fillFocus) scale = Math.max(scale, width / 1200, height / 800);
      var x = (width - 1200 * scale) / 2;
      var y = (height - 800 * scale) / 2;
      if (following && latest) {
        var tile = stones.children[Math.max(1, latest.position) - 1];
        var marker = tile && tile.firstElementChild;
        if (marker) {
          x = Math.max(width - 1200 * scale, Math.min(0, width / 2 - (floatingPoint ? floatingPoint.x : tile.offsetLeft + marker.offsetLeft) * scale));
          y = Math.max(height - 800 * scale, Math.min(0, height / 2 - (floatingPoint ? floatingPoint.y : tile.offsetTop + marker.offsetTop) * scale));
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
      float: function (point) { floatingPoint = point; board.classList.add("is-floating"); draw(); },
      endFloat: function () { floatingPoint = null; board.classList.remove("is-floating"); },
    };
  }

  function movementWaypoints(move, state, previousTrail, nextTrail, from, landed) {
    var path = [];
    function addPath(begin, end) {
      var direction = Math.sign(end - begin);
      for (var position = begin + direction; direction && position !== end + direction; position += direction) {
        path.push({ stone: position });
      }
    }
    var trailPath = move.trailPath;
    var route = trailPath && Array.isArray(state.routes) && state.routes.find(function (item) {
      return item.junction === trailPath.junction;
    });
    var length = route && (trailPath.kind === "safe" ? route.safeSteps :
      trailPath.kind === "adventure" ? route.adventureSteps : 0);
    if (length && Number.isInteger(trailPath.fromStep) && Number.isInteger(trailPath.toStep) &&
        trailPath.fromStep >= 0 && trailPath.toStep > trailPath.fromStep && trailPath.toStep <= length) {
      for (var step = trailPath.fromStep + 1; step <= trailPath.toStep; step++) {
        path.push(step === length ? { stone: route.exit } :
          { trail: trailPath.junction + ":" + trailPath.kind + ":" + step });
      }
      if (trailPath.toStep === length) {
        var afterExit = landed >= route.exit ? landed : route.exit;
        addPath(route.exit, afterExit);
        addPath(afterExit, move.position);
      }
      return path;
    }
    addPath(from, landed);
    if (move.travel === "jump") { if (move.position !== landed) path.push({ stone: move.position }); }
    else addPath(landed, move.position);
    if (!nextTrail && move.travel === "trail" && (previousTrail || Number.isInteger(move.trailExit))) {
      var exit = Number.isInteger(move.trailExit) ? move.trailExit :
        state.routes.find(function (item) { return item.junction === previousTrail.junction; }).exit;
      path = [{ stone: exit }];
      addPath(exit, move.position);
    }
    if (!path.length && JSON.stringify(previousTrail) !== JSON.stringify(nextTrail) &&
        (previousTrail || !nextTrail || nextTrail.step !== 0)) path.push({ stone: move.position });
    return path;
  }

  function createPlayback(stones, trail, start, camera, onReady) {
    var displayed = null;
    var pending = null;
    var playing = false;
    var generation = 0;
    var animationFrame = null;
    var floatingPiece = null;

    function draw(state) {
      render(stones, state, trail, start);
      camera.update(state);
    }

    function update(state) {
      if (playing) {
        pending = state;
        return;
      }
      var move = state.lastMove;
      var previous = displayed && displayed.lastMove;
      var previousNumber = previous && previous.number || 0;
      var isNew = Boolean(displayed && move && Number.isSafeInteger(move.number) && move.number > previousNumber);
      var from = move && move.from;
      var landed = move && move.landed;
      if (isNew && !Number.isInteger(from) && move.number === previousNumber + 1 &&
          displayed.players[move.slot]) {
        from = displayed.players[move.slot].position;
        landed = Number.isInteger(move.roll) && from + move.roll <= state.boardSize ? from + move.roll : from;
        if (move.roll === null) landed = move.position;
      }
      var valid = isNew && Number.isInteger(move.slot) && state.players[move.slot] &&
        Number.isInteger(from) && from >= 0 && from <= state.boardSize &&
        Number.isInteger(landed) && landed >= 0 && landed <= state.boardSize &&
        Number.isInteger(move.position) && move.position >= 0 && move.position <= state.boardSize &&
        state.players[move.slot].position === move.position &&
        (Math.abs(landed - from) <= 6 || move.travel === "trail") &&
        (Math.abs(move.position - landed) <= 8 || (move.kind === "card" && move.travel === "jump"));
      var previousTrail = displayed && displayed.players[move && move.slot] && displayed.players[move.slot].trail;
      var nextTrail = move && state.players[move.slot] && state.players[move.slot].trail;
      var path = valid ? movementWaypoints(move, state, previousTrail, nextTrail, from, landed) : [];
      displayed = state;
      if (!path.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        draw(state);
        onReady(state, isNew);
        return;
      }
      playing = true;
      var activeGeneration = generation;
      var step = 0;
      function drawPosition(position, trailState) {
        var animated = Object.assign({}, state, {
          players: state.players.map(function (player, slot) {
            return slot === move.slot ? Object.assign({}, player, { position: position,
              trail: trailState || (position === from ? previousTrail : player.trail) }) : player;
          }),
          lastMove: Object.assign({}, move, { position: position }),
        });
        draw(animated);
      }
      if (floatLayouts.has(stones)) {
        playing = false;
        draw(state);
        var destination = floatLayouts.get(stones).positions[move.slot];
        drawPosition(from);
        var layout = floatLayouts.get(stones);
        var origin = layout.positions[move.slot];
        var segments = [];
        path.forEach(function (waypoint, index) {
          var anchor = waypoint.trail ? layout.routePoints[waypoint.trail] : layout.anchor(waypoint.stone);
          if (!anchor) throw new Error("The character's adventure trail is unavailable.");
          var target = index === path.length - 1 ? destination : layout.grid.nearest(anchor, []);
          var route = layout.grid.route(origin, target);
          var distances = [0];
          for (var i = 1; i < route.length; i++) {
            distances.push(distances[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y));
          }
          var length = distances[distances.length - 1];
          segments.push({ route: route, distances: distances, length: length,
            duration: Math.max(700, Math.min(4000, 600 + length * 2.2)) });
          origin = target;
        });
        floatingPiece = createPiece(state.players[move.slot], move.slot, state);
        floatingPiece.className += " game-floating-piece";
        floatingPiece.setAttribute("aria-hidden", "true");
        floatingPiece.style.width = layout.size + "px";
        floatingPiece.style.height = layout.size + "px";
        floatingPiece.style.fontSize = Math.round(layout.size * 0.68) + "px";
        floatingPiece.style.left = "0";
        floatingPiece.style.top = "0";
        function transform(point) { return "translate3d(" + point.x + "px, " + point.y + "px, 0) translate(-50%, -50%)"; }
        floatingPiece.style.transform = transform(segments[0].route[0]);
        layout.artwork.appendChild(floatingPiece);
        [stones, start].forEach(function (container) {
          Array.from(container.querySelectorAll('[data-game-slot="' + move.slot + '"]')).forEach(function (piece) { piece.style.visibility = "hidden"; });
        });
        var begun = null, currentSegment = 0;
        function floatFrame(time) {
          if (generation !== activeGeneration) return;
          if (begun === null) begun = time;
          var segment = segments[currentSegment];
          var progress = Math.min(1, (time - begun) / segment.duration);
          var travelled = (1 - Math.cos(progress * Math.PI)) / 2 * segment.length;
          var index = 1;
          while (index < segment.distances.length - 1 && segment.distances[index] < travelled) index++;
          var before = segment.route[Math.max(0, index - 1)], after = segment.route[Math.min(index, segment.route.length - 1)];
          var span = (segment.distances[index] || 0) - segment.distances[Math.max(0, index - 1)];
          var fraction = span ? (travelled - segment.distances[index - 1]) / span : 1;
          var point = { x: before.x + (after.x - before.x) * fraction, y: before.y + (after.y - before.y) * fraction };
          floatingPiece.style.transform = transform(point);
          camera.float(point);
          if (progress === 1 && currentSegment < segments.length - 1 && time - begun >= segment.duration + 140) {
            currentSegment++;
            begun = time;
            progress = 0;
          }
          if (progress < 1 || currentSegment < segments.length - 1) animationFrame = window.requestAnimationFrame(floatFrame);
          else {
            animationFrame = null;
            floatingPiece.remove(); floatingPiece = null;
            camera.endFloat();
            playing = false;
            draw(state);
            onReady(state, true);
            if (pending) { var next = pending; pending = null; update(next); }
          }
        }
        playing = true;
        animationFrame = window.requestAnimationFrame(floatFrame);
        return;
      }
      drawPosition(from);
      function advance() {
        if (generation !== activeGeneration) return;
        var waypoint = path[step++];
        var parts = waypoint.trail && waypoint.trail.split(":");
        drawPosition(parts ? Number(parts[0]) : waypoint.stone,
          parts ? { junction: Number(parts[0]), kind: parts[1], step: Number(parts[2]) } : null);
        if (step < path.length) {
          window.setTimeout(advance, 450);
        } else {
          playing = false;
          onReady(state, true);
          if (pending) {
            var next = pending;
            pending = null;
            update(next);
          }
        }
      }
      window.setTimeout(advance, 450);
    }
    return {
      update: update,
      isPlaying: function () { return playing; },
      reset: function () {
        generation++;
        if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
        animationFrame = null;
        if (floatingPiece) floatingPiece.remove();
        floatingPiece = null;
        floatLayouts.delete(stones);
        camera.endFloat();
        displayed = null;
        pending = null;
        playing = false;
        camera.reset();
      },
      redraw: function () { camera.draw(); },
    };
  }

  function createNotices(onAnswer, onNotice, onCompleteCard, ownsCard, onVisibility, isHostPreview, onBegin) {
    var dialog = document.getElementById("game-notice");
    var title = document.getElementById("game-notice-title");
    var text = document.getElementById("game-notice-text");
    var answers = document.getElementById("game-notice-answers");
    var reopen = document.getElementById("game-challenge-reopen");
    var seen = "";
    var active = "";
    var completeCard = false;
    var cardOwned = false;
    var closeButton = document.getElementById("game-notice-close");
    var currentKey = "";
    var sequenceKey = "";
    var sequence = [];
    closeButton.textContent = "Close";

    function close() {
      if (dialog.open) dialog.close();
      active = "";
    }
    function requestClose() {
      if (active === "card") {
        if (isHostPreview) { close(); return; }
        if (!cardOwned || closeButton.disabled) return;
        if (completeCard) { onCompleteCard(); return; }
      }
      if (onVisibility && currentKey) onVisibility(currentKey, false);
      else close();
    }
    closeButton.addEventListener("click", requestClose);
    dialog.addEventListener("cancel", function (event) {
      if (active === "card" || (onVisibility && currentKey)) {
        event.preventDefault();
        requestClose();
      }
    });
    dialog.addEventListener("close", function () {
      if (!dialog.open) {
        active = "";
        if (onNotice) onNotice(null);
      }
    });
    reopen.addEventListener("click", function () {
      if (onVisibility && currentKey) { onVisibility(currentKey, true); return; }
      if (!dialog.open) dialog.showModal();
      active = "challenge";
      if (onNotice) onNotice({ text: text.textContent + " Choices: " +
        Array.from(answers.children).map(function (button) { return button.textContent; }).join(". ") });
    });
    return {
      update: function (state, isNew, canAnswer) {
        var wasComplete = completeCard;
        completeCard = Boolean(onCompleteCard && state.phase === "card" && state.cardRevealed);
        if (wasComplete && !completeCard && active === "card") close();
        var challenge = state.phase === "challenge" && state.challenge;
        var move = state.lastMove;
        var card = move && move.kind === "card" && typeof move.event === "string";
        cardOwned = Boolean(card && ownsCard && ownsCard());
        closeButton.textContent = card && isHostPreview ? "Back to studio" : "Close";
        closeButton.classList.toggle("hidden", Boolean(card && !isHostPreview && !cardOwned));
        closeButton.disabled = Boolean(card && !isHostPreview && (!cardOwned || (completeCard && !canAnswer)));
        currentKey = challenge ? "challenge:" + (move && move.number || challenge.text) :
          card ? "card:" + move.number : "";
        reopen.textContent = "View challenge";
        reopen.classList.toggle("hidden", !challenge);
        var visibility = state.noticeVisibility;
        var matching = visibility && visibility.key === currentKey;
        var hidden = matching && visibility.open === false;
        var visibilityKey = currentKey + ":" + (matching ? visibility.version : 0);
        if (hidden) { seen = visibilityKey; close(); return; }
        if (challenge) {
          dialog.classList.remove("is-adventure-card");
          if (active && active !== "challenge") close();
          title.textContent = "Challenge";
          text.textContent = challenge.text;
          answers.replaceChildren();
          var interaction = challenge.interaction;
          if (sequenceKey !== currentKey) { sequenceKey = currentKey; sequence = []; }
          if (interaction && interaction.mode === "memory" && !challenge.memoryHidden) {
            var preview = document.createElement("p");
            preview.textContent = (interaction.preview || (isHostPreview && interaction.solution ?
              interaction.solution.map(function (index) { return challenge.answers[index]; }) : [])).join(" - ");
            preview.className = "game-puzzle-preview";
            answers.appendChild(preview);
            var ready = document.createElement("button");
            ready.type = "button";
            ready.className = "button button-primary";
            ready.textContent = canAnswer ? "Ready - hide the symbols" : "Waiting for the player to press Ready";
            ready.disabled = !canAnswer || !onBegin;
            ready.addEventListener("click", function () { onBegin(); });
            answers.appendChild(ready);
          } else {
          var selected;
          var submit;
          if (interaction) {
            selected = document.createElement("p");
            selected.className = "game-puzzle-preview";
            selected.textContent = sequence.map(function (index) { return challenge.answers[index]; }).join(" - ") || "Tap the symbols in order";
            if (Number.isInteger(challenge.hint)) selected.textContent += ". First: " + challenge.answers[challenge.hint];
            answers.appendChild(selected);
          }
          challenge.answers.forEach(function (answer, index) {
            var button = document.createElement("button");
            button.type = "button";
            button.className = "button button-outline content-choice";
            button.textContent = answer;
            button.disabled = !canAnswer || (challenge.eliminated || []).indexOf(index) !== -1;
            if (onAnswer) button.addEventListener("click", function () {
              if (!interaction) { onAnswer(index); return; }
              if (sequence.length >= interaction.length) return;
              sequence.push(index);
              selected.textContent = sequence.map(function (value) { return challenge.answers[value]; }).join(" - ");
              submit.disabled = sequence.length !== interaction.length;
            });
            answers.appendChild(button);
          });
          if (interaction) {
            var clear = document.createElement("button");
            clear.type = "button";
            clear.className = "button button-outline";
            clear.textContent = "Clear";
            clear.disabled = !canAnswer;
            clear.addEventListener("click", function () { sequence = []; selected.textContent = "Tap the symbols in order"; submit.disabled = true; });
            submit = document.createElement("button");
            submit.type = "button";
            submit.className = "button button-primary";
            submit.textContent = "Submit answer";
            submit.disabled = !canAnswer || sequence.length !== interaction.length;
            submit.addEventListener("click", function () { onAnswer(sequence.slice()); });
            answers.appendChild(clear);
            answers.appendChild(submit);
          }
          }
          if (seen !== visibilityKey) {
            seen = visibilityKey;
            active = "challenge";
            if (!dialog.open) dialog.showModal();
            if (onNotice) onNotice({ text: challenge.text + " Choices: " + challenge.answers.join(". ") });
          }
        } else {
          if (active === "challenge") close();
          if (card && seen !== visibilityKey &&
              (isNew || (typeof state.lastEvent === "string" && state.lastEvent.indexOf(move.event) !== -1))) {
            seen = visibilityKey;
            dialog.classList.add("is-adventure-card");
            title.textContent = "Adventure card";
            text.textContent = move.event;
            answers.replaceChildren();
            active = "card";
            if (!dialog.open) dialog.showModal();
            if (onNotice) onNotice({ text: move.event });
          } else if (active === "card" && move && seen !== visibilityKey) {
            close();
          } else if (active === "card" && state.phase === "offer") {
            close();
          }
        }
      },
      close: close,
      reset: function () { close(); seen = ""; sequenceKey = ""; sequence = []; reopen.classList.add("hidden"); },
    };
  }

  window.StoryBridgeBoard = { validTheme: validTheme, validCharacters: validCharacters, createCharacterArt: createCharacterArt,
    render: render, playerLabel: playerLabel, createPiece: createPiece, tokensForAudience: tokensForAudience, pieceColour: pieceColour,
    createCamera: createCamera, createPlayback: createPlayback, createNotices: createNotices };
}());
