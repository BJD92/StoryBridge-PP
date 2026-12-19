(function () {
  "use strict";

  var icons = { leaf: "🍃", shell: "🐚", gem: "💎", star: "⭐", gear: "⚙️", pebble: "🪨" };
  var palettes = ["forest", "ocean", "cosmic", "sunset", "royal"];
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
    stones.replaceChildren();
    var columns = state.boardSize >= 100 ? 20 : 10;
    stones.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
    var rows = Math.ceil(state.boardSize / columns);
    stones.style.gridTemplateRows = "repeat(" + rows + ", 1fr)";
    var atStart = state.players.map(function (player, slot) { return { player: player, slot: slot }; })
      .filter(function (entry) { return entry.player.position === 0; });
    start.replaceChildren();
    start.classList.toggle("hidden", !atStart.length);
    addPieces(start, atStart, state);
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
      var players = state.players.map(function (player, slot) { return { player: player, slot: slot }; })
        .filter(function (entry) { return entry.player.position === stone; });
      if (players.length) {
        marker.className += " has-player-colours";
        marker.style.setProperty("--game-stone-colours", players.map(function (entry, index) {
          return pieceColour(entry.slot, state) + " " + (index * 360 / players.length) + "deg " +
            ((index + 1) * 360 / players.length) + "deg";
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
        (isCard ? ", card" : isChallenge ? ", challenge" : "") +
        (players.length ? ", " + players.map(function (entry) {
          return playerLabel(entry.player, entry.slot, state.theme, state.characterSlots, state.tokenSet, state.tokenSlots);
        }).join(", ") : ""));
      tile.appendChild(marker);
      stones.appendChild(tile);
    }
    trail.setAttribute("viewBox", "0 0 " + columns * 100 + " " + rows * 100);
    trail.firstElementChild.setAttribute("d", points.map(function (point, index) {
      return (index ? "L " : "M ") + point[0] + " " + point[1];
    }).join(" "));
    positionSymbols(stones);
  }

  function positionSymbols(stones) {
    if (!stones.querySelectorAll || !stones.parentElement) return;
    var artwork = stones.parentElement;
    var board = { left: 0, top: 0, right: artwork.clientWidth, bottom: artwork.clientHeight };
    if (!artwork.getBoundingClientRect().width) return;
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
    var obstacles = Array.from(artwork.querySelectorAll(".game-stone-marker, .game-piece")).map(bounds);
    Array.from(stones.querySelectorAll(".game-stone-symbol")).forEach(function (symbol) {
      var marker = symbol.parentElement;
      var belowFirst = symbol.classList.contains("game-stone-symbol-below");
      var placed = false;
      for (var gap = 6; gap <= 180 && !placed; gap += 6) {
        for (var attempt = 0; attempt < 10; attempt++) {
          var side = attempt % 2;
          var offset = [0, -18, 18, -30, 30][Math.floor(attempt / 2)];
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

  function createPlayback(stones, trail, start, camera, onReady) {
    var displayed = null;
    var pending = null;
    var playing = false;
    var generation = 0;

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
        Math.abs(landed - from) <= 6 &&
        (Math.abs(move.position - landed) <= 8 || (move.kind === "card" && move.travel === "jump"));
      var path = [];
      function addPath(begin, end) {
        var direction = Math.sign(end - begin);
        for (var position = begin + direction; direction && position !== end + direction; position += direction) {
          path.push(position);
        }
      }
      if (valid) {
        addPath(from, landed);
        if (move.travel === "jump") { if (move.position !== landed) path.push(move.position); }
        else addPath(landed, move.position);
      }
      displayed = state;
      if (!path.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        draw(state);
        onReady(state, isNew);
        return;
      }
      playing = true;
      var activeGeneration = generation;
      var step = 0;
      function drawPosition(position) {
        var animated = Object.assign({}, state, {
          players: state.players.map(function (player, slot) {
            return slot === move.slot ? Object.assign({}, player, { position: position }) : player;
          }),
          lastMove: Object.assign({}, move, { position: position }),
        });
        draw(animated);
      }
      drawPosition(from);
      function advance() {
        if (generation !== activeGeneration) return;
        drawPosition(path[step++]);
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
        displayed = null;
        pending = null;
        playing = false;
        camera.reset();
      },
      redraw: function () { camera.draw(); },
    };
  }

  function createNotices(onAnswer, onNotice, onCompleteCard, ownsCard, onVisibility) {
    var dialog = document.getElementById("game-notice");
    var title = document.getElementById("game-notice-title");
    var text = document.getElementById("game-notice-text");
    var answers = document.getElementById("game-notice-answers");
    var reopen = document.getElementById("game-challenge-reopen");
    var seen = "";
    var active = "";
    var completeCard = false;
    var canComplete = false;
    var closeButton = document.getElementById("game-notice-close");
    var completeButton = document.getElementById("game-card-complete");
    var currentKey = "";
    closeButton.textContent = "Close";
    if (completeButton) completeButton.textContent = "Complete card";

    function close() {
      if (dialog.open) dialog.close();
      active = "";
    }
    closeButton.addEventListener("click", function () {
      if (onVisibility && currentKey) onVisibility(currentKey, false);
      else close();
    });
    if (completeButton) completeButton.addEventListener("click", function () {
      if (canComplete) onCompleteCard();
    });
    dialog.addEventListener("cancel", function (event) {
      if (onVisibility && currentKey) {
        event.preventDefault();
        onVisibility(currentKey, false);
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
        completeCard = Boolean(onCompleteCard && state.phase === "card" && state.cardRevealed && ownsCard());
        if (wasComplete && !completeCard && active === "card") close();
        canComplete = completeCard && canAnswer;
        closeButton.disabled = false;
        if (completeButton) {
          completeButton.classList.toggle("hidden", !completeCard);
          completeButton.disabled = !canComplete;
        }
        var challenge = state.phase === "challenge" && state.challenge;
        var move = state.lastMove;
        var card = move && move.kind === "card" && typeof move.event === "string";
        currentKey = challenge ? "challenge:" + (move && move.number || challenge.text) :
          card ? "card:" + move.number : "";
        reopen.textContent = challenge ? "View challenge" : "View card";
        reopen.classList.toggle("hidden", !challenge && !(card && state.phase === "card"));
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
          challenge.answers.forEach(function (answer, index) {
            var button = document.createElement("button");
            button.type = "button";
            button.className = "button button-outline";
            button.textContent = answer;
            button.disabled = !canAnswer;
            if (onAnswer) button.addEventListener("click", function () { onAnswer(index); });
            answers.appendChild(button);
          });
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
      reset: function () { close(); seen = ""; reopen.classList.add("hidden"); },
    };
  }

  window.StoryBridgeBoard = { validTheme: validTheme, validCharacters: validCharacters, createCharacterArt: createCharacterArt,
    render: render, playerLabel: playerLabel, createPiece: createPiece, tokensForAudience: tokensForAudience, pieceColour: pieceColour,
    createCamera: createCamera, createPlayback: createPlayback, createNotices: createNotices };
}());
