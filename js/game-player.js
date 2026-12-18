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
  var mapLoading = false;
  var mapLoaded = false;
  var mapFailed = false;
  var camera = window.StoryBridgeBoard.createCamera($("game-board-viewport"), $("game-board"), $("game-stones"),
    $("game-map-overview"), $("game-map-follow"));
  var notices = window.StoryBridgeBoard.createNotices(function (answer) { act({ type: "answer", answer: answer }); });
  var playback = window.StoryBridgeBoard.createPlayback($("game-stones"), $("game-board-path"), $("game-board-start"), camera,
    function (state, isNew) {
      if (!current || blocked) return;
      var shownMove = state.lastMove && state.lastMove.number || 0;
      var latestMove = current.state.lastMove && current.state.lastMove.number || 0;
      if (shownMove === latestMove) {
        notices.update(current.state, isNew, connected && !busy && current.state.turn === current.slot);
      }
      updateControls();
    });
  var characterArt = window.StoryBridgeBoard.createCharacterArt($("game-content"), function (index) {
    return client.rpc("game_player_character_art", { p_token: token, p_connection: connection, p_slot: index });
  }, updateCharacterStatus);

  function updateCharacterStatus() {
    var failed = characterArt.failed();
    $("game-character-message").textContent = failed ? "Some character pictures couldn't load. You can retry." :
      characterArt.loading() ? "Loading character pictures…" : "";
    $("game-character-retry").classList.toggle("hidden", !failed);
  }

  function status(message) { $("game-status").textContent = message; }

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
      ["roll", "challenge", "finished"].indexOf(state.phase) !== -1 &&
      (state.phase !== "finished" || (Number.isInteger(state.winner) && Boolean(state.players[state.winner]))) &&
      (state.phase !== "challenge" ||
        (state.challenge && typeof state.challenge.text === "string" &&
         Array.isArray(state.challenge.answers) && state.challenge.answers.length >= 2 &&
         state.challenge.answers.every(function (answer) { return typeof answer === "string"; }))));
  }

  function updateControls() {
    var state = current.state;
    var ownTurn = state.turn === current.slot && state.phase !== "finished";
    $("game-roll").disabled = busy || playback.isPlaying() || !connected || !ownTurn || state.phase !== "roll";
    $("game-boost").disabled = busy || playback.isPlaying() || !connected || !ownTurn || state.phase !== "roll" ||
      state.boostUsed || state.players[current.slot].points < 6;
  }

  function render() {
    var state = current.state;
    var ownTurn = state.turn === current.slot && state.phase !== "finished";
    $("game-content").classList.remove("hidden");
    $("game-theme-title").textContent = state.theme.title;
    $("game-turn").textContent = state.phase === "finished" ?
      state.players[state.winner].name + " wins!" :
      (ownTurn ? "It's your turn!" : "It's " + state.players[state.turn].name + "'s turn.");
    $("game-event").textContent = state.lastEvent || "";
    $("game-your-score").textContent = "Your score: " + state.players[current.slot].points +
      (state.players[current.slot].points === 1 ? " point" : " points") + " · Stone " + state.players[current.slot].position;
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
      name.className = "game-score-name";
      name.textContent = player.name + (index === current.slot ? " (you)" : "");
      var position = document.createElement("span");
      position.className = "game-score-position";
      position.textContent = "Stone " + player.position;
      info.appendChild(name);
      if (isCurrent || (state.phase === "finished" && index === state.winner)) {
        var badge = document.createElement("span");
        badge.className = "game-score-badge";
        badge.textContent = state.phase === "finished" ? "Winner" : "Current turn";
        info.appendChild(badge);
      }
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
      $("game-players").appendChild(item);
    });
    if (!rollPresentation) playback.update(state);
    if (connected && state.theme.characters) {
      characterArt.ensure(state, state.characterSlots);
      updateCharacterStatus();
    }
    updateControls();
  }

  function showDice() {
    $("game-dice-face").classList.remove("landed");
    $("game-dice-face").classList.add("rolling");
    $("game-dice-face").textContent = "🎲";
    $("game-dice-text").textContent = "Rolling the dice…";
    $("game-dice-overlay").classList.remove("hidden");
  }

  function hideDice() { $("game-dice-overlay").classList.add("hidden"); }

  async function revealDice(move) {
    $("game-dice-face").classList.remove("rolling");
    $("game-dice-face").classList.add("landed");
    $("game-dice-face").textContent = String(move.roll);
    $("game-dice-text").textContent = "You rolled a " + move.roll + "!";
    await new Promise(function (resolve) { window.setTimeout(resolve, 3800); });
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

  async function refreshSnapshot() {
    try {
      var result = await client.rpc("game_player_snapshot", { p_token: token, p_connection: connection });
      if (result.error) {
        var message = result.error.message || "";
        if (/Player link already in use|Player connection released/i.test(message)) {
          blocked = true;
          connected = false;
          hideDice();
          playback.reset();
          notices.reset();
          characterArt.reset();
          if (current) updateControls();
          $("game-retry").classList.remove("hidden");
          status("This player is already connected or was released. Ask the Game Master for help, or retry after the other device disconnects.");
          return;
        }
        if (/Game has ended|Game link not found/i.test(message)) {
          blocked = true;
          connected = false;
          hideDice();
          playback.reset();
          notices.reset();
          characterArt.reset();
          $("game-content").classList.add("hidden");
          $("game-join").classList.remove("hidden");
          status("This game has ended or the link is no longer available.");
          try {
            window.StoryBridge.clearCodePlayer(token);
            window.localStorage.removeItem("storybridge.game-connection." + token);
          } catch (error) {
            console.error("Could not clear the ended game connection", error);
          }
          return;
        }
        throw result.error;
      }
      if (!validSnapshot(result.data)) {
        throw new Error("The game server returned an invalid board.");
      }
      var wasConnected = connected;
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
      status("Couldn't update the board. Check your connection; we'll keep trying.");
    }
  }

  async function act(action) {
    if (busy || playback.isPlaying() || !current || blocked || !connected) return;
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
    if (action.type === "roll") showDice();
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
      var wasRefreshing = Boolean(loading);
      await refresh();
      if (wasRefreshing && !blocked) await refresh();
      if (current && !blocked) render();
      if (failed && !blocked) status("Couldn't confirm your move. Check the board before trying again.");
      else if (rollNotice && !blocked) status(rollNotice);
      if (action.type === "roll" && !failed && !blocked && window.matchMedia("(max-width: 700px)").matches) {
        $("game-board-viewport").scrollIntoView({ behavior: "auto", block: "nearest" });
      }
    }
  }

  $("game-roll").addEventListener("click", function () { act({ type: "roll" }); });
  $("game-boost").addEventListener("click", function () { act({ type: "boost" }); });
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
    back.classList.remove("hidden");
    back.addEventListener("click", function (event) {
      try {
        window.sessionStorage.setItem("storybridge.host-return", sessionId);
        window.sessionStorage.removeItem("storybridge.host-player");
      } catch (error) {
        event.preventDefault();
        console.error("Could not save host return", error);
        status("Couldn't return to the studio. Allow browser storage and try again.");
      }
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
  window.addEventListener("resize", function () { if (current) playback.redraw(); });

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
    refresh();
    window.setInterval(refresh, 3000);
  } catch (error) {
    console.error("Could not start game connection", error);
    status("Couldn't start your game. Check your connection and allow browser storage.");
  }
}());
