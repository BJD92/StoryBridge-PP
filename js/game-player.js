(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var token = "";
  var connection = "";
  var client;
  var current = null;
  var blocked = false;
  var connected = false;
  var loading = null;
  var busy = false;
  var rollPresentation = false;
  var seenRoll = null;
  var mapLoading = false;
  var mapLoaded = false;
  var mapFailed = false;
  var advanceRevision = null;
  var turnPauseKey = null;
  var turnPauseUntil = 0;
  var waitForTurnPlayback = false;
  var turnPaused = false;
  var scoreKey = null;
  var camera = window.StoryBridgeBoard.createCamera($("game-board-viewport"), $("game-board"), $("game-stones"),
    $("game-map-overview"), $("game-map-follow"), { fillFocus: true });
  var effects = window.StoryBridgeGameEffects.create(function (text) {
    if (blocked || !current || current.state.phase !== "finished") return;
    $("game-over-text").textContent = text;
    if (!$("game-over").open) $("game-over").showModal();
  });
  var notices = window.StoryBridgeBoard.createNotices(function (answer) { act({ type: "answer", answer: answer }); },
    effects.reveal, function () { act({ type: "complete_card" }); },
    function () { return current && connected && !busy && !blocked && current.state.lastMove &&
      current.state.lastMove.slot === current.slot; }, setNoticeVisibility, false,
    function () { act({ type: "begin_challenge" }); });
  var playback = window.StoryBridgeBoard.createPlayback($("game-stones"), null, $("game-board-start"), camera,
    function (state, isNew) {
      if (!current || blocked) return;
      var shownMove = state.lastMove && state.lastMove.number || 0;
      var latestMove = current.state.lastMove && current.state.lastMove.number || 0;
      if (shownMove === latestMove) {
        effects.update(current.state, current.slot);
        if (waitForTurnPlayback && state.turnReadyAt === turnPauseKey) {
          turnPauseUntil = Math.max(turnPauseUntil, Date.now() + 3000);
          waitForTurnPlayback = false;
        }
        notices.update(current.state, isNew, connected && !busy && current.state.turn === current.slot);
      }
      updateControls();
    });
  var characterArt = window.StoryBridgeBoard.createCharacterArt($("game-player-panel"), function (index) {
    return client.rpc("game_player_character_art", { p_token: token, p_connection: connection, p_slot: index });
  }, updateCharacterStatus);

  function updateCharacterStatus() {
    var failed = characterArt.failed();
    $("game-character-message").textContent = failed ? "Some character pictures couldn't load. You can retry." :
      characterArt.loading() ? "Loading character pictures…" : "";
    $("game-character-retry").classList.toggle("hidden", !failed);
  }

  function status(message) {
    var state = current && current.state;
    var text = message || (connected && !blocked && state && state.phase !== "finished" ?
      (state.turn === current.slot ? "It's your turn!" : "Waiting for " + state.players[state.turn].name + "'s turn.") : "");
    if ($("game-status").textContent !== text) $("game-status").textContent = text;
  }

  async function setNoticeVisibility(key, open) {
    if (busy || blocked || !connected || !current) return;
    var sessionId = current.id;
    busy = true;
    updateControls();
    try {
      var result = await client.rpc("game_player_notice", {
        p_token: token, p_connection: connection, p_key: key, p_open: open,
      });
      if (result.error) throw result.error;
      if (!validSnapshot(result.data) || result.data.id !== sessionId || result.data.slot !== current.slot) {
        throw new Error("The shared dialog update was invalid.");
      }
      if (result.data.revision >= current.revision) current = result.data;
      render();
      status("");
    } catch (error) {
      console.error("Could not update shared dialog", error);
      status("Couldn't " + (open ? "reopen" : "close") + " the dialog for everyone. Check your connection and retry.");
    } finally { busy = false; if (current && !blocked) render(); }
  }
  function newConnection() {
    connection = window.StoryBridge.makeToken();
    window.localStorage.setItem("storybridge.game-connection." + token, connection);
  }

  function validSnapshot(value) {
    var state = value && value.state;
    return Boolean(state && [20, 30, 40, 50, 100, 150, 200].indexOf(state.boardSize) !== -1 &&
      Array.isArray(state.players) && state.players.length >= 2 && state.players.length <= 10 &&
      state.players.every(function (player) {
        return player && typeof player.name === "string" && Number.isInteger(player.position) &&
          player.position >= 0 && player.position <= state.boardSize && Number.isInteger(player.points) && player.points >= 0;
      }) && Array.isArray(state.cardStones) &&
      (state.challengeStones === undefined || Array.isArray(state.challengeStones)) && Number.isSafeInteger(value.revision) &&
      Number.isInteger(value.slot) && value.slot >= 0 && value.slot < state.players.length &&
      Number.isInteger(state.turn) && state.turn >= 0 && state.turn < state.players.length &&
      window.StoryBridgeBoard.validTheme(state.theme) && window.StoryBridgeBoard.validCharacters(state) &&
      ["roll", "challenge", "card", "offer", "route", "finished"].indexOf(state.phase) !== -1 &&
      (state.adventureVersion === undefined || (state.adventureVersion === 1 && Array.isArray(state.routes) &&
        state.routes.every(function (route) {
          if (!Number.isInteger(route.junction) || !Number.isInteger(route.exit) ||
              route.junction <= 0 || route.exit >= state.boardSize) return false;
          if (route.safeSteps === 4) return route.exit === route.junction + 4 && route.adventureSteps === 2;
          var columns = state.boardSize >= 100 ? 20 : 10;
          var row = Math.floor((route.junction - 1) / columns), offset = (route.junction - 1) % columns;
          var ahead = Math.floor((route.exit - 1) / columns) - row;
          return route.safeSteps === 0 && (ahead === 1 || ahead === 2) && route.adventureSteps === ahead + 1 &&
            route.exit > route.junction + 4 &&
            route.exit === (row + ahead) * columns + (ahead === 2 ? offset : columns - 1 - offset) + 1;
        }))) &&
      state.players.every(function (player) { return player.trail === undefined ||
        (player.trail && state.routes && state.routes.some(function (route) { return route.junction === player.trail.junction &&
          player.position === route.junction && ["safe", "adventure"].indexOf(player.trail.kind) !== -1 &&
          Number.isInteger(player.trail.step) && player.trail.step >= 0 &&
          player.trail.step < (player.trail.kind === "safe" ? route.safeSteps : route.adventureSteps); })); }) &&
      state.players.every(function (player) { return player.inventory === undefined ||
        (Array.isArray(player.inventory) && player.inventory.length <= 3 && player.inventory.every(function (item) {
          return item && ["charm", "shield", "compass", "hint"].indexOf(item.id) !== -1 &&
            typeof item.name === "string" && typeof item.description === "string";
        })); }) &&
      (state.phase !== "route" || (state.routePending && Number.isInteger(state.routePending.junction) &&
        state.routes && state.routes.some(function (route) { return route.junction === state.routePending.junction; }) &&
        Number.isInteger(state.routePending.remaining) && state.routePending.remaining >= 0 && state.routePending.remaining <= 5)) &&
      (state.turnReadyAt === undefined || (Number.isSafeInteger(state.turnReadyAt) && state.turnReadyAt >= 0)) &&
      (state.phase !== "card" || state.cardRevealed === true || (Number.isInteger(state.pendingCard) && state.pendingCard >= 0)) &&
      (state.phase !== "finished" || (Number.isInteger(state.winner) && Boolean(state.players[state.winner]))) &&
      (state.phase !== "challenge" ||
        (state.challenge && typeof state.challenge.text === "string" &&
         Array.isArray(state.challenge.answers) && state.challenge.answers.length >= 2 &&
         state.challenge.answers.every(function (answer) { return typeof answer === "string"; }))));
  }

  function updateControls() {
    var state = current.state;
    if (window.StoryBridgePlayerTips) window.StoryBridgePlayerTips.update(connected && !blocked && state.phase !== "finished");
    var ownTurn = state.turn === current.slot && state.phase !== "finished";
    var remaining = Math.max(0, turnPauseUntil - Date.now());
    turnPaused = connected && !blocked && state.phase !== "finished" &&
      (waitForTurnPlayback || remaining > 0);
    var countdown = turnPaused ? (waitForTurnPlayback ? "Finishing the turn…" :
      "Next turn in " + Math.ceil(remaining / 1000) + "…") : "";
    if ($("game-turn-countdown").textContent !== countdown) $("game-turn-countdown").textContent = countdown;
    $("game-turn-countdown").classList.toggle("hidden", !turnPaused);
    $("game-roll").disabled = busy || turnPaused || rollPresentation || playback.isPlaying() || !connected ||
      !ownTurn || state.phase !== "roll";
    $("game-boost").disabled = busy || turnPaused || rollPresentation || playback.isPlaying() || !connected || !ownTurn ||
      ["roll", "offer"].indexOf(state.phase) === -1 ||
      state.boostUsed || state.players[current.slot].points < 6;
    if ($("game-advance-confirm").open && ($("game-boost").disabled || current.revision !== advanceRevision)) {
      $("game-advance-confirm").close();
    }
    var pendingCard = state.phase === "card" && !state.cardRevealed;
    $("game-card-deck").disabled = busy || turnPaused || rollPresentation || playback.isPlaying() || !connected || !ownTurn || !pendingCard;
    $("game-card-deck").classList.toggle("is-ready", !$("game-card-deck").disabled);
    $("game-card-deck-label").textContent = pendingCard ? (ownTurn ? "Pick a card!" : "Waiting for a card") : "Adventure cards";
    $("game-end-turn").classList.toggle("hidden", !ownTurn || state.phase !== "offer");
    $("game-end-turn").disabled = busy || turnPaused || rollPresentation || playback.isPlaying() || !connected;
    placeCloud("game-card-cloud", "game-card-deck", pendingCard && ownTurn && !$("game-card-deck").disabled);
    placeCloud("game-boost-cloud", "game-boost", state.phase === "offer" && ownTurn && !$("game-boost").disabled);
    updateAdventureControls(ownTurn && !busy && !turnPaused && !rollPresentation && !playback.isPlaying() && connected);
  }

  var inventoryKey = "";
  var itemChoice = null;
  function itemEligible(item) {
    var state = current.state;
    return item.id === "hint" ? state.phase === "challenge" &&
      !(state.challenge.interaction && state.challenge.interaction.mode === "memory" && !state.challenge.memoryHidden) :
      state.phase === "roll" || (item.id === "shield" && state.phase === "card" && !state.cardRevealed);
  }

  function updateAdventureControls(canAct) {
    var state = current.state;
    var inventory = $("game-inventory");
    inventory.classList.toggle("hidden", state.adventureVersion !== 1);
    var player = state.players[current.slot];
    var items = player.inventory || [];
    var key = JSON.stringify([items, canAct, state.phase, state.itemUsed, player.shield, state.cardRevealed, state.challenge]);
    if (inventoryKey !== key) {
      inventoryKey = key;
      inventory.replaceChildren();
      var heading = document.createElement("p");
      heading.className = "game-inventory-label";
      heading.textContent = "Your items (" + items.length + "/3)" + (player.shield ? " - Shield active" : "");
      inventory.appendChild(heading);
      var label = document.createElement("span");
      label.className = "game-inventory-title";
      label.textContent = "Items:";
      inventory.appendChild(label);
      items.forEach(function (item, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "button button-outline game-item-button";
        button.title = item.name + ": " + item.description;
        button.setAttribute("aria-label", item.name);
        button.setAttribute("aria-haspopup", "dialog");
        var picture = document.createElement("img");
        picture.src = "images/game-item-" + item.id + ".svg";
        picture.alt = "";
        picture.width = 32;
        picture.height = 32;
        button.appendChild(picture);
        button.disabled = !canAct || state.itemUsed || !itemEligible(item) || (item.id === "shield" && player.shield);
        button.addEventListener("click", function () {
          if (button.disabled || blocked || !connected) return;
          itemChoice = { index: index, id: item.id, revision: current.revision };
          $("game-item-title").textContent = "Use " + item.name + "?";
          $("game-item-description").textContent = item.description + " This will use up the item.";
          $("game-item-confirm").showModal();
        });
        inventory.appendChild(button);
      });
      for (var index = items.length; index < 3; index++) {
        var empty = document.createElement("span");
        empty.className = "game-item-slot";
        empty.setAttribute("aria-hidden", "true");
        inventory.appendChild(empty);
      }
    }
    if (itemChoice && $("game-item-confirm").open && (!canAct || current.revision !== itemChoice.revision ||
        state.itemUsed || !items[itemChoice.index] || items[itemChoice.index].id !== itemChoice.id ||
        !itemEligible(items[itemChoice.index]))) {
      $("game-item-confirm").close();
      status("Item use is no longer available. Check your items and whose turn it is.");
    }
    var route = $("game-route-choice");
    if (state.phase === "route") {
      var pending = state.routes.find(function (value) { return value.junction === state.routePending.junction; });
      $("game-route-player").textContent = state.players[state.turn].name + " is choosing a trail.";
      $("game-route-safe").textContent = pending.safeSteps === 0 ?
        "Safe route: keep following the main board" : "Safe trail: 4 steps, +2 points at the exit";
      $("game-route-adventure").textContent = pending.safeSteps === 0 ?
        "Adventure shortcut: solve a puzzle to jump ahead to stone " + pending.exit :
        "Adventure trail: solve a puzzle for a 2-step shortcut";
      $("game-route-description").textContent = pending.safeSteps === 0 ?
        "The adventure stones run between rows and lead ahead on the main board. Your remaining dice movement carries onto the route." :
        "Both trails have their own stepping stones and rejoin the numbered board. Your remaining dice movement carries onto the trail.";
      $("game-route-failure").textContent = pending.safeSteps === 0 ?
        "If the puzzle is incorrect, keep following the main board instead." :
        "If the puzzle is incorrect, take the safe trail instead.";
      $("game-route-safe").disabled = !canAct;
      $("game-route-adventure").disabled = !canAct;
      if (!route.open) route.showModal();
    } else if (route.open) route.close();
  }

  function placeCloud(id, buttonId, visible) {
    var cloud = $(id);
    cloud.classList.toggle("hidden", !visible);
    if (!visible) return;
    var button = $(buttonId).getBoundingClientRect();
    var layoutElement = document.querySelector(".game-play-layout");
    var layout = layoutElement.getBoundingClientRect();
    if (!layoutElement.clientWidth || !layoutElement.clientHeight) return;
    var scaleX = layout.width / layoutElement.clientWidth;
    var scaleY = layout.height / layoutElement.clientHeight;
    cloud.style.setProperty("--cloud-top", Math.max(0, (button.top - layout.top + button.height / 4) / scaleY) + "px");
    cloud.style.setProperty("--cloud-left", ((button.right - layout.left) / scaleX + 12) + "px");
  }

  function renderScores(state) {
    var key = JSON.stringify([state.players, state.theme, state.characterSlots, state.tokenSet,
      state.tokenSlots, state.turn, state.phase, state.winner, current.slot]);
    if (scoreKey === key) return;
    // A failed rebuild must not leave the previous signature attached to partial DOM.
    scoreKey = null;
    var ownPlayer = state.players[current.slot];
    $("game-own-player-token").replaceChildren();
    $("game-own-player-token").appendChild(window.StoryBridgeBoard.createPiece(ownPlayer, current.slot, state));
    $("game-own-player-name").textContent = ownPlayer.name;
    $("game-own-player-name").title = ownPlayer.name;
    $("game-own-player-points").textContent = "Points: " + String(ownPlayer.points).padStart(2, "0");
    $("game-players").replaceChildren();
    state.players.forEach(function (player, index) {
      var item = document.createElement("li");
      item.className = "game-score-card";
      var isCurrent = state.phase !== "finished" && index === state.turn;
      if (isCurrent) item.className += " is-current";
      if (state.phase === "finished" && index === state.winner) item.className += " is-winner";
      var avatar = window.StoryBridgeBoard.createPiece(player, index, state);
      avatar.className += " game-score-avatar";
      avatar.setAttribute("aria-hidden", "true");
      var info = document.createElement("div");
      info.className = "game-score-info";
      var name = document.createElement("strong");
      name.className = "game-score-name" + (index === current.slot ? " is-own-player" : "");
      name.textContent = player.name;
      name.title = name.textContent;
      var position = document.createElement("span");
      position.className = "game-score-position";
      position.textContent = player.trail ? (player.trail.kind === "safe" ? "Safe" : "Adventure") +
        " trail, step " + player.trail.step : "Stone " + player.position;
      info.appendChild(name);
      info.appendChild(position);
      var points = document.createElement("div");
      points.className = "game-score-points";
      var total = document.createElement("strong");
      total.textContent = String(player.points);
      var pointsLabel = document.createElement("span");
      pointsLabel.textContent = player.points === 1 ? "point" : "points";
      points.appendChild(total);
      points.appendChild(pointsLabel);
      item.appendChild(avatar);
      item.appendChild(info);
      item.appendChild(points);
      var badge = document.createElement("span");
      badge.className = "game-score-badge";
      badge.textContent = state.phase === "finished" && index === state.winner ? "Winner" : "Current Turn";
      if (!isCurrent && !(state.phase === "finished" && index === state.winner)) badge.setAttribute("aria-hidden", "true");
      item.appendChild(badge);
      $("game-players").appendChild(item);
    });
    for (var index = state.players.length; index < 10; index++) {
      var empty = document.createElement("li");
      empty.className = "game-score-card is-empty";
      empty.setAttribute("aria-label", "Unused player slot");
      var placeholder = document.createElement("span");
      placeholder.className = "game-score-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      placeholder.textContent = "👤";
      var label = document.createElement("span");
      label.textContent = "Player Slot";
      empty.appendChild(placeholder);
      empty.appendChild(label);
      $("game-players").appendChild(empty);
    }
    scoreKey = key;
  }

  function render() {
    var state = current.state;
    var roll = state.lastRoll || state.lastMove;
    var validRoll = roll && Number.isSafeInteger(roll.number) && Number.isInteger(roll.slot) &&
      state.players[roll.slot] && Number.isInteger(roll.roll) && roll.roll >= 1 && roll.roll <= 6;
    if (seenRoll === null) seenRoll = validRoll ? roll.number : 0;
    if (validRoll && roll.number > seenRoll && !rollPresentation) {
      seenRoll = roll.number;
      presentSharedDice(roll);
    }
    var readyAt = state.turnReadyAt || 0;
    if (turnPauseKey !== readyAt) {
      waitForTurnPlayback = turnPauseKey !== null && readyAt > 0 && state.phase !== "finished";
      turnPauseKey = readyAt;
      turnPauseUntil = readyAt;
    }
    $("game-content").classList.remove("hidden");
    $("game-theme-title").textContent = state.theme.title;
    $("game-own-player").classList.remove("hidden");
    renderScores(state);
    if (!rollPresentation) playback.update(state);
    if (connected && state.theme.characters) {
      characterArt.ensure(state, state.characterSlots);
      updateCharacterStatus();
    }
    updateControls();
  }

  function showDice(slot) {
    notices.close();
    effects.roll();
    $("game-dice-face").classList.remove("landed");
    $("game-dice-face").classList.add("rolling");
    $("game-dice-face").textContent = "🎲";
    $("game-dice-text").textContent = current.state.players[slot].name + " is rolling the dice…";
    $("game-dice-overlay").classList.remove("hidden");
  }

  function hideDice() { $("game-dice-overlay").classList.add("hidden"); }

  async function revealDice(move) {
    $("game-dice-face").classList.remove("rolling");
    $("game-dice-face").classList.add("landed");
    $("game-dice-face").textContent = String(move.roll);
    seenRoll = Math.max(seenRoll || 0, move.number);
    $("game-dice-text").textContent = current.state.players[move.slot].name + " rolled a " + move.roll + "!";
    await new Promise(function (resolve) { window.setTimeout(resolve, 3800); });
  }

  async function presentSharedDice(move) {
    rollPresentation = true;
    try {
      showDice(move.slot);
      await revealDice(move);
    } finally {
      hideDice();
      rollPresentation = false;
      if (current && !blocked) render();
    }
  }

  async function loadMap() {
    if (mapLoaded || mapLoading || mapFailed || blocked || !connected) return;
    mapLoading = true;
    $("game-map-message").textContent = "Loading your map…";
    try {
      var results = await Promise.all(["map", "stone"].map(function (kind) {
        return client.rpc("game_player_art", { p_token: token, p_connection: connection, p_kind: kind });
      }));
      if (results.some(function (result) { return result.error; })) throw new Error("The game art could not be loaded.");
      var images = results.map(function (result) { return typeof result.data === "string" ? result.data.replace(/\s/g, "") : ""; });
      if (images.some(function (image) { return !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image); })) throw new Error("The game art was invalid.");
      $("game-map").src = "data:image/jpeg;base64," + images[0];
      $("game-stones").style.setProperty("--game-stone-image", 'url("data:image/jpeg;base64,' + images[1] + '")');
      mapLoaded = true;
      $("game-map-retry").classList.add("hidden");
      $("game-map-message").textContent = "";
    } catch (error) {
      console.error("Could not load game map", error);
      mapFailed = true;
      $("game-map-message").textContent = "Couldn't load the map. You can retry without generating a new one.";
      $("game-map-retry").classList.remove("hidden");
    } finally { mapLoading = false; }
  }

  function refresh() {
    if (blocked || document.hidden) return Promise.resolve();
    if (loading) return loading;
    loading = refreshSnapshot().finally(function () { loading = null; });
    return loading;
  }

  function blockPlayerConnection() {
    blocked = true;
    connected = false;
    hideDice();
    playback.reset();
    notices.reset();
    effects.reset();
    if ($("game-advance-confirm").open) $("game-advance-confirm").close();
    if ($("game-item-confirm").open) $("game-item-confirm").close();
    characterArt.reset();
  }

  async function refreshSnapshot() {
    try {
      var result = await client.rpc("game_player_snapshot", { p_token: token, p_connection: connection });
      if (result.error) {
        var message = result.error.message || "";
        if (/Player link already in use|Player connection released/i.test(message)) {
          blockPlayerConnection();
          if (current) updateControls();
          $("game-retry").classList.remove("hidden");
          status("This player is already connected or was released. Ask the Game Master for help, or retry after the other device disconnects.");
          return;
        }
        if (/Game has ended|Game link not found|Game is saved and closed/i.test(message)) {
          blockPlayerConnection();
          $("game-content").classList.add("hidden");
          $("game-own-player").classList.add("hidden");
          $("game-join").classList.remove("hidden");
          status(/saved and closed/i.test(message) ?
            "The Game Master saved and closed this adventure. Your progress is safe. Rejoin with a new code when it is reactivated." :
            "This game has ended or the link is no longer available.");
          try {
            window.StoryBridge.clearCodePlayer(token);
            window.localStorage.removeItem("storybridge.game-connection." + token);
          } catch (error) {
            console.error("Could not clear the closed game connection", error);
            status("The game is closed, but its old connection couldn't be cleared. Allow browser storage before rejoining.");
          }
          return;
        }
        throw result.error;
      }
      if (!validSnapshot(result.data)) {
        throw new Error("The game server returned an invalid board.");
      }
      var wasConnected = connected;
      window.StoryBridge.updateHostIdleNotice(client, "game", token, connection);
      connected = true;
      if (!current || result.data.revision > current.revision) {
        current = result.data;
        render();
      } else if (!wasConnected) {
        render();
      }
      $("game-retry").classList.add("hidden");
      status("");
      loadMap();
    } catch (error) {
      console.error("Could not load game board", error);
      connected = false;
      if (current) render();
      status("Couldn't update the board. Check your internet; we'll keep trying. Ask your Game Master if you need help.");
    }
  }

  async function act(action) {
    if (busy || turnPaused || rollPresentation || playback.isPlaying() || !current || blocked || !connected) return;
    busy = true;
    rollPresentation = action.type === "roll";
    render();
    status("Sending your move…");
    var failed = false;
    var rollNotice = "";
    var sentRevision = current.revision;
    var sentSlot = current.slot;
    var gameId = current.id;
    var previousMove = current.state.lastMove && current.state.lastMove.number || 0;
    var rollDelay = action.type === "roll" ?
      new Promise(function (resolve) { window.setTimeout(resolve, 600); }) : Promise.resolve();
    if (action.type === "roll") showDice(sentSlot);
    try {
      var result = await client.functions.invoke("game-ai", {
        body: { token: token, connection: connection, revision: sentRevision, action: action }
      });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      await rollDelay;
      var next = Object.assign({ id: gameId }, result.data);
      if (!validSnapshot(next) || next.slot !== sentSlot || next.revision <= sentRevision) {
        throw new Error("The game server returned an invalid turn result.");
      }
      if (!current || (current.id === gameId && next.revision > current.revision)) current = next;
      if (action.type === "roll" && !blocked) {
        var move = next.state.lastMove;
        if (move && move.slot === sentSlot && Number.isSafeInteger(move.number) && move.number > previousMove &&
            Number.isInteger(move.roll) && move.roll >= 1 && move.roll <= 6) {
          await revealDice(move);
        } else {
          rollNotice = "Your move was saved, but the dice result could not be displayed.";
        }
      }
      if (!blocked) status("Move saved.");
    } catch (error) {
      console.error("Could not confirm game move", error);
      failed = true;
    } finally {
      if (action.type === "roll") hideDice();
      rollPresentation = false;
      busy = false;
      if (current && !blocked) render();
      var wasRefreshing = Boolean(loading);
      await refresh();
      if (wasRefreshing && !blocked) await refresh();
      if (current && !blocked) render();
      if (failed && !blocked) status("Couldn't confirm your move. Check the board after reconnecting before trying again.");
      else if (rollNotice && !blocked) status(rollNotice);
      if (action.type === "roll" && !failed && !blocked && window.matchMedia("(max-width: 700px)").matches) {
        $("game-board-viewport").scrollIntoView({ behavior: "auto", block: "nearest" });
      }
    }
  }

  $("game-roll").addEventListener("click", function () { act({ type: "roll" }); });
  $("game-item-confirm").addEventListener("close", function () { itemChoice = null; });
  $("game-item-no").addEventListener("click", function () { $("game-item-confirm").close(); });
  $("game-item-yes").addEventListener("click", function () {
    var choice = itemChoice;
    if (!$("game-item-confirm").open || !choice) return;
    var item = current && (current.state.players[current.slot].inventory || [])[choice.index];
    if (!current || blocked || !connected || busy || turnPaused || rollPresentation || playback.isPlaying() ||
        current.revision !== choice.revision || current.state.turn !== current.slot || current.state.itemUsed ||
        !item || item.id !== choice.id || !itemEligible(item)) {
      $("game-item-confirm").close();
      status("Item use is no longer available. Check your items and whose turn it is.");
      return;
    }
    $("game-item-confirm").close();
    act({ type: "use_item", index: choice.index });
  });
  $("game-route-choice").addEventListener("cancel", function (event) { event.preventDefault(); });
  $("game-route-safe").addEventListener("click", function () { act({ type: "choose_route", route: "safe" }); });
  $("game-route-adventure").addEventListener("click", function () { act({ type: "choose_route", route: "adventure" }); });
  $("game-boost").addEventListener("click", function () {
    if (!current || blocked || $("game-boost").disabled) return;
    advanceRevision = current.revision;
    $("game-advance-confirm").showModal();
  });
  $("game-advance-no").addEventListener("click", function () { $("game-advance-confirm").close(); });
  $("game-advance-yes").addEventListener("click", function () {
    if (!$("game-advance-confirm").open) return;
    $("game-advance-confirm").close();
    if (!current || blocked || $("game-boost").disabled || current.revision !== advanceRevision) {
      status("Advancing is no longer available. Check whose turn it is and your points.");
      return;
    }
    act({ type: "boost" });
  });
  $("game-card-deck").addEventListener("click", function () { act({ type: "draw_card" }); });
  $("game-end-turn").addEventListener("click", function () { act({ type: "end_turn" }); });
  $("game-over").addEventListener("cancel", function (event) { event.preventDefault(); });
  $("game-over-return").addEventListener("click", function () {
    try {
      window.StoryBridge.clearCodePlayer(token);
      window.localStorage.removeItem("storybridge.game-connection." + token);
      window.location.href = "player.html?join=1";
    } catch (error) {
      console.error("Could not clear finished player connection", error);
      $("game-over-text").textContent = "Couldn't clear your finished connection. Allow browser storage and retry.";
    }
  });
  $("game-map-retry").addEventListener("click", function () { mapFailed = false; loadMap(); });
  $("game-character-retry").addEventListener("click", function () {
    if (!current || !connected || !current.state.theme.characters) return;
    characterArt.retry(current.state, current.state.characterSlots);
    updateCharacterStatus();
  });
  $("game-map").addEventListener("error", function () {
    mapLoaded = false;
    mapFailed = true;
    $("game-map-message").textContent = "The saved map couldn't be displayed. Try loading it again.";
    $("game-map-retry").classList.remove("hidden");
  });
  $("game-retry").addEventListener("click", function () {
    try {
      newConnection();
      blocked = false;
      refresh();
    } catch (error) {
      status("Couldn't save this connection. Allow browser storage and try again.");
    }
  });
  function enableHostReturn() {
    if (!window.sessionStorage) return;
    var sessionId = window.sessionStorage.getItem("storybridge.host-player");
    if (!sessionId) return;
    var players = JSON.parse(window.localStorage.getItem("storybridge.game-tokens." + sessionId) || "[]");
    if (!Array.isArray(players) || !players[0] || !players[0].host || players[0].token !== token) return;
    var back = $("game-return-host");
    back.href = "game-host.html?session=" + encodeURIComponent(sessionId);
    back.classList.remove("hidden");
    var finishedBack = $("game-over-host");
    finishedBack.href = back.href;
    finishedBack.classList.remove("hidden");
    [back, finishedBack].forEach(function (link) {
      link.addEventListener("click", function (event) {
        try {
          window.sessionStorage.setItem("storybridge.host-return", sessionId);
          window.sessionStorage.removeItem("storybridge.host-player");
        } catch (error) {
          event.preventDefault();
          console.error("Could not save host return", error);
          status("Couldn't return to the studio. Allow browser storage and try again.");
        }
      });
    });
    var lastActivityWrite = 0;
    ["pointerdown", "keydown", "touchstart"].forEach(function (name) {
      document.addEventListener(name, function () {
        var now = Date.now();
        if (now - lastActivityWrite < 15000) return;
        try {
          window.localStorage.setItem("storybridge.host-last-active", String(now));
          lastActivityWrite = now;
        } catch (error) { console.error("Could not update host activity", error); }
      }, { passive: true });
    });
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });
  window.addEventListener("resize", function () {
    if (current) {
      playback.redraw();
      window.requestAnimationFrame(function () { if (current && !blocked) updateControls(); });
    }
  });
  document.querySelector(".game-play-info").addEventListener("scroll", function () {
    if (current) updateControls();
  }, { passive: true });
  if ("ResizeObserver" in window) {
    new window.ResizeObserver(function () {
      if (current) { playback.redraw(); updateControls(); }
    }).observe($("game-board-viewport"));
  }

  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "game", role: "player", getContext: function () {
      return client && token && connection && current && connected && !blocked && current.state.phase !== "finished" ?
        {client: client, id: current.id, token: token, connection: connection} : null;
    }
  });
  try {
    var rejectedLink = window.StoryBridge.rejectPrivatePlayerLink();
    var activePlayer = window.StoryBridge.readCodePlayer(true);
    token = !rejectedLink && activePlayer && activePlayer.mode === "game" ? activePlayer.token : "";
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      $("game-join").classList.remove("hidden");
      status(rejectedLink ? "Private links are no longer supported. Enter your player code to join." :
        "Enter your private player code to join a game.");
      return;
    }
    enableHostReturn();
    connection = window.localStorage.getItem("storybridge.game-connection." + token) || "";
    if (!/^[a-f0-9]{64}$/i.test(connection)) newConnection();
    client = window.StoryBridge.getClient();
    window.StoryBridge.watchSessionActivity(async function () {
      if (blocked || !connected || !current || current.state.phase === "finished") return;
      var result = await client.rpc("game_player_activity", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
    }, function (error) {
      console.error("Could not record player activity", error);
      status("Couldn't record player activity. " + (error.message || "Check your connection."));
    });
    window.addEventListener("online", refresh);
    refresh();
    window.setInterval(refresh, 3000);
    window.setInterval(function () {
      if (!document.hidden && current && !blocked && turnPaused) updateControls();
    }, 250);
  } catch (error) {
    console.error("Could not start game connection", error);
    status("Couldn't start your game. Check your connection and allow browser storage.");
  }
}());
