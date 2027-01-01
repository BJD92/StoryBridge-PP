(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var client;
  var user;
  var current = null;
  var busy = false;
  var mapFor = "";
  var mapLoadingFor = "";
  var mapFailedFor = "";
  var invitationsFor = "";
  var initialCodeCreators = [];
  var listedGameIds = [];
  var draftKey = "storybridge.game-creation-draft";
  var activityKey = "storybridge.host-last-active";
  var idleLimit = 15 * 60 * 1000;
  var lastActivityWrite = 0;
  var signingOut = false;
  var lastIdleCheck = 0;
  var openVersion = 0;
  var boardStateKey = null;
  var cardPreviewKey = "";
  var hostSelected = false;
  var hostPlayerCode = "";
  var playerValues = [{ name: "", tokenIndex: 0 }, { name: "", tokenIndex: 1 }];
  var characterSelectionKey = "";
  var characterPictures = [];
  var playerStatuses = [];
  var statusSession = "";
  var statusLoading = "";
  var statusesKnown = false;
  var gameActivity = [];
  var finishedShown = "";
  var allCharacters = Array.from({ length: 10 }, function (_value, index) { return index; });
  var camera = window.StoryBridgeBoard.createCamera($("host-board-viewport"), $("host-board"), $("host-board-stones"),
    $("host-map-overview"), $("host-map-follow"));
  var notices = window.StoryBridgeBoard.createNotices(null, function (notice) {
    if (!notice) showGameOver();
  }, null, null, setNoticeVisibility, true);
  var playback = window.StoryBridgeBoard.createPlayback($("host-board-stones"), null, $("host-board-start"), camera,
    function (state, isNew) {
      if (!current) return;
      var shownMove = state.lastMove && state.lastMove.number || 0;
      var latestMove = current.state.lastMove && current.state.lastMove.number || 0;
      if (shownMove === latestMove) { notices.update(current.state, isNew, false); showGameOver(); }
    });
  var characterArt = window.StoryBridgeBoard.createCharacterArt($("host-board"), function (index, sessionId) {
    return client.rpc("game_host_character_art", { p_session_id: sessionId, p_slot: index });
  }, updateCharacterPictures);

  function showGameOver() {
    if (!current || current.state.phase !== "finished" || finishedShown === current.id || $("game-notice").open) return;
    finishedShown = current.id;
    $("game-over-text").textContent = current.state.players[current.state.winner].name + " wins the adventure!";
    $("game-over").showModal();
  }

  async function setNoticeVisibility(key, open) {
    if (busy || !current) return;
    var id = current.id;
    setBusy(true);
    try {
      var result = await client.rpc("game_host_notice", { p_session_id: id, p_key: key, p_open: open });
      if (result.error) throw result.error;
      if (current && current.id === id) await openGame(id);
    } catch (error) { showError(error); } finally { setBusy(false); }
  }
  function confirmGame(title, text, action) {
    var dialog = $("game-confirm");
    if (typeof dialog.showModal !== "function") return Promise.resolve(window.confirm(text));
    if (dialog.open) return Promise.resolve(false);
    $("game-confirm-title").textContent = title;
    $("game-confirm-message").textContent = text;
    $("game-confirm-accept").textContent = action;
    dialog.returnValue = "";
    return new Promise(function (resolve) {
      function closed() { resolve(dialog.returnValue === "confirm"); }
      dialog.addEventListener("close", closed, { once: true });
      try { dialog.showModal(); }
      catch (error) { dialog.removeEventListener("close", closed); showError(error); resolve(false); }
    });
  }

  function updateCharacterPictures() {
    characterPictures.forEach(function (image, index) {
      var source = characterArt.get(index);
      if (source) {
        image.src = source;
        image.classList.remove("hidden");
      }
    });
    var failed = characterArt.failed();
    $("host-character-message").textContent = failed ? "Some character pictures couldn't load. Retry before starting." :
      characterArt.loading() ? "Loading character pictures…" : "";
    $("host-character-retry").classList.toggle("hidden", !failed);
    if (current) updateButtons();
  }

  function renderCharacterSelection(state) {
    var visible = state.phase === "setup" && Boolean(state.theme && state.theme.characters);
    $("game-character-selection").classList.toggle("hidden", !visible);
    if (!visible) return;
    var sessionId = current.id;
    var key = sessionId + ":" + state.theme.characterVersion + ":" + state.characterSlots.join(",");
    if (key === characterSelectionKey) return;
    characterSelectionKey = key;
    var assignments = $("game-character-assignments");
    var gallery = $("game-character-gallery");
    assignments.replaceChildren();
    gallery.replaceChildren();
    characterPictures = [];
    state.players.forEach(function (player, slot) {
      var label = document.createElement("label");
      label.className = "game-character-assignment";
      label.textContent = player.name + "'s character";
      var select = document.createElement("select");
      select.className = "game-character-choice";
      select.disabled = busy;
      state.theme.characters.forEach(function (name, index) {
        var option = document.createElement("option");
        option.value = String(index);
        option.textContent = name;
        select.appendChild(option);
      });
      select.value = String(state.characterSlots[slot]);
      select.addEventListener("change", async function () {
        if (busy || !current || current.id !== sessionId) return;
        var id = current.id;
        setBusy(true);
        try {
          var result = await client.rpc("game_assign_character", {
            p_session_id: id, p_player: slot, p_character: Number(select.value),
          });
          if (result.error) throw result.error;
          await openGame(id);
        } catch (error) {
          characterSelectionKey = "";
          if (current && current.id === id) renderCharacterSelection(current.state);
          showError(error);
        } finally { setBusy(false); }
      });
      label.appendChild(select);
      assignments.appendChild(label);
    });
    state.theme.characters.forEach(function (name, index) {
      var card = document.createElement("figure");
      card.className = "game-character-card";
      var image = document.createElement("img");
      image.className = "hidden";
      image.alt = name;
      characterPictures[index] = image;
      var caption = document.createElement("figcaption");
      caption.textContent = name;
      card.append(image, caption);
      gallery.appendChild(card);
    });
    updateCharacterPictures();
  }

  function renderGameActivity() {
    var list = $("game-activity-list");
    list.replaceChildren();
    if (!gameActivity.length) {
      var empty = document.createElement("li");
      empty.className = "activity-empty";
      empty.textContent = "Player check-ins, moves and challenge results will appear here.";
      list.appendChild(empty);
      return;
    }
    gameActivity.forEach(function (entry) {
      var item = document.createElement("li");
      var time = document.createElement("time");
      time.textContent = entry.time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      var text = document.createElement("span");
      text.textContent = entry.text;
      item.append(time, text);
      list.appendChild(item);
    });
  }

  function recordGameActivity(text) {
    gameActivity.unshift({ text: text, time: new Date() });
    if (gameActivity.length > 40) gameActivity.length = 40;
    renderGameActivity();
  }

  function trackGameChanges(previous, next) {
    if (!previous || previous.id !== next.id || next.revision <= previous.revision) return;
    var before = previous.state;
    var after = next.state;
    var beforeMove = before.lastMove && before.lastMove.number || 0;
    var afterMove = after.lastMove && after.lastMove.number || 0;
    if (after.phase !== "setup" && typeof after.lastEvent === "string" &&
        (after.lastEvent !== before.lastEvent || afterMove > beforeMove)) recordGameActivity(after.lastEvent);
  }

  async function refreshGameStatuses(sessionId) {
    if (statusLoading === sessionId) return;
    statusLoading = sessionId;
    try {
      var result = await client.rpc("game_host_player_status", { p_session_id: sessionId });
      if (result.error) throw result.error;
      if (!current || current.id !== sessionId) return;
      if (!Array.isArray(result.data) || result.data.length !== current.state.players.length ||
          result.data.some(function (item, index) {
            return !item || item.slot !== index || typeof item.joined !== "boolean" || typeof item.connected !== "boolean";
          })) throw new Error("Invalid player status response.");
      if (statusesKnown) {
        result.data.forEach(function (item, index) {
          var before = playerStatuses[index];
          var name = current.state.players[index].name;
          if (!before.joined && item.joined) recordGameActivity(name + " joined the game.");
          else if (before.connected && !item.connected) recordGameActivity(name + " is no longer connected.");
          else if (before.joined && !before.connected && item.connected) recordGameActivity(name + " reconnected.");
        });
      }
      playerStatuses = result.data;
      statusesKnown = true;
      $("game-checkin-message").textContent = "";
      var list = $("game-checkin-list");
      list.replaceChildren();
      var count = 0;
      result.data.forEach(function (item, index) {
        if (item.connected) count++;
        var row = document.createElement("div");
        row.className = "readiness-row";
        var name = document.createElement("span");
        name.className = "readiness-name";
        name.textContent = current.state.players[index].name;
        var status = document.createElement("span");
        status.className = "readiness-state" + (item.connected ? " connected" : "");
        status.textContent = item.connected ? "Connected" : item.joined ? "Offline" : "Not joined";
        row.append(name, status);
        list.appendChild(row);
      });
      $("game-checkin-summary").textContent = count + " of " + result.data.length + " connected";
      renderGameNextStep();
    } catch (error) {
      console.error("Could not load player check-in", error);
      if (current && current.id === sessionId) {
        $("game-checkin-message").textContent = "Couldn't update player check-in. Retrying…";
        renderGameNextStep();
      }
    } finally { if (statusLoading === sessionId) statusLoading = ""; }
  }

  function message(text) { $("host-game-message").textContent = text; }
  function tokenKey(id) { return "storybridge.game-tokens." + id; }
  function gamePacingRecommendation() {
    var targetValue = $("game-duration-target").value.trim();
    var secondsValue = $("game-turn-seconds").value.trim();
    var target = Number(targetValue);
    var seconds = Number(secondsValue);
    var players = Number($("game-player-count").value);
    if (!targetValue || !Number.isInteger(target) || target < 1 || target > 240) {
      throw new Error("Choose a whole-number target from 1 to 240 minutes.");
    }
    if (!secondsValue || !Number.isInteger(seconds) || seconds < 15 || seconds > 300 || seconds % 5 !== 0) {
      throw new Error("Choose 15 to 300 seconds per turn in 5-second steps.");
    }
    if (!Number.isInteger(players) || players < 2 || players > 10) throw new Error("Choose 2–10 players.");
    var sizes = [100, 150, 200];
    function estimate(size) { return size / 3.5 * players * seconds / 60; }
    var best = sizes.reduce(function (closest, size) {
      return Math.abs(estimate(size) - target) < Math.abs(estimate(closest) - target) ? size : closest;
    }, sizes[0]);
    return { size: best, minutes: Math.round(estimate(best)), belowMinimum: target < estimate(100),
      aboveMaximum: target > estimate(200), target: target };
  }
  function updateBoardRecommendation() {
    var size = Number($("game-size").value);
    var suggested = Math.round(size / 10);
    try {
      var recommendation = gamePacingRecommendation();
      $("game-duration-suggestion").textContent = "Closest to your " + recommendation.target + "-minute target: " +
        recommendation.size + " stones, approximately " + recommendation.minutes + " minutes." +
        (recommendation.belowMinimum ? " The shortest available board exceeds this target under these assumptions." :
          recommendation.aboveMaximum ? " The longest available board falls short under these assumptions." : "");
      $("game-board-recommendation").textContent = "Choose 100, 150 or 200 stones; the suggested board is optional.";
    } catch (error) {
      $("game-duration-suggestion").textContent = error.message;
      $("game-board-recommendation").textContent = "Choose 100, 150 or 200 stones.";
    }
    $("game-special-recommendation").textContent = "Suggested for this board: " + suggested +
      " card stones and " + suggested + " challenge stones. Choose at least 6 of each.";
    $("game-card-count").max = String(size - 7);
    $("game-challenge-count").max = String(size - 7);
  }
  function specialStones(size, cards, challenges) {
    if (![100, 150, 200].includes(size) || !Number.isInteger(cards) || !Number.isInteger(challenges) ||
        cards < 6 || challenges < 6 || cards + challenges >= size) {
      throw new Error("Choose at least 6 card stones and 6 challenge stones; their total must be less than the board size.");
    }
    var cardStones = [], challengeStones = [], total = cards + challenges;
    for (var index = 0; index < total; index++) {
      var position = Math.floor((index + 1) * size / (total + 1));
      if (Math.floor((index + 1) * cards / total) > Math.floor(index * cards / total)) cardStones.push(position);
      else challengeStones.push(position);
    }
    return { cards: cardStones, challenges: challengeStones };
  }
  function renderPlayerFields() {
    var count = Number($("game-player-count").value);
    var adult = $("game-audience").value === "adult";
    $("game-difficulty-guide").textContent = adult ?
      "Adults (16+): Easy is gentle, Medium is moderate, Hard is more demanding." :
      "Children: Easy ages 5–9, Medium ages 10–12, Hard ages 13–15. These are guides, not limits.";
    if (!Number.isInteger(count) || count < 2 || count > 10) throw new Error("Choose 2–10 players.");
    while (playerValues.length < count) playerValues.push({ name: "", tokenIndex: playerValues.length });
    var tokens = window.StoryBridgeBoard.tokensForAudience(adult ? "adult" : "children");
    var used = new Set();
    playerValues.slice(0, count).forEach(function (player) {
      if (!Number.isInteger(player.tokenIndex) || player.tokenIndex < 0 || player.tokenIndex >= tokens.length || used.has(player.tokenIndex)) {
        player.tokenIndex = tokens.findIndex(function (_token, index) { return !used.has(index); });
      }
      used.add(player.tokenIndex);
    });
    var fields = $("game-player-fields");
    fields.replaceChildren();
    for (var index = 0; index < count; index++) {
      var row = document.createElement("div");
      row.className = "game-player-entry";
      var nameField = document.createElement("div");
      var nameLabel = document.createElement("label");
      nameLabel.className = "field-label";
      nameLabel.htmlFor = "game-player-name-" + index;
      nameLabel.textContent = "Player " + (index + 1) + " name";
      var name = document.createElement("input");
      name.id = nameLabel.htmlFor;
      name.type = "text";
      name.maxLength = 24;
      name.required = true;
      name.autocomplete = "off";
      name.placeholder = "Enter a name";
      name.value = playerValues[index].name;
      name.addEventListener("input", function (slot) {
        return function (event) { playerValues[slot].name = event.target.value; };
      }(index));
      nameField.append(nameLabel, name);
      var tokenField = document.createElement("div");
      var tokenLabel = document.createElement("label");
      tokenLabel.className = "field-label";
      tokenLabel.htmlFor = "game-player-token-" + index;
      tokenLabel.textContent = "Player " + (index + 1) + " token";
      var tokenRow = document.createElement("div");
      tokenRow.className = "game-token-row";
      var preview = document.createElement("span");
      preview.className = "game-token-preview";
      preview.setAttribute("aria-hidden", "true");
      preview.textContent = tokens[playerValues[index].tokenIndex].symbol;
      var token = document.createElement("select");
      token.id = tokenLabel.htmlFor;
      tokens.forEach(function (choice, tokenIndex) {
        var option = document.createElement("option");
        option.value = String(tokenIndex);
        option.textContent = choice.symbol + " " + choice.name;
        token.appendChild(option);
      });
      token.value = String(playerValues[index].tokenIndex);
      token.addEventListener("change", function (slot) {
        return function (event) {
          var selected = Number(event.target.value);
          var previous = playerValues[slot].tokenIndex;
          var other = playerValues.slice(0, count).findIndex(function (player, playerIndex) {
            return playerIndex !== slot && player.tokenIndex === selected;
          });
          if (other !== -1) playerValues[other].tokenIndex = previous;
          playerValues[slot].tokenIndex = selected;
          renderPlayerFields();
          $("game-player-token-" + slot).focus();
        };
      }(index));
      tokenRow.append(preview, token);
      tokenField.append(tokenLabel, tokenRow);
      row.append(nameField, tokenField);
      if (index === 0) {
        var hostLabel = document.createElement("label");
        hostLabel.className = "game-host-player-choice";
        var hostChoice = document.createElement("input");
        hostChoice.type = "checkbox";
        hostChoice.id = "game-player-host";
        hostChoice.checked = hostSelected;
        hostChoice.addEventListener("change", function (event) { hostSelected = event.target.checked; });
        hostLabel.append(hostChoice, document.createTextNode("Player 1 is the Game Master and will play too"));
        row.appendChild(hostLabel);
      }
      fields.appendChild(row);
    }
  }
  function getPlayers() {
    var count = Number($("game-player-count").value);
    var audience = $("game-audience").value;
    if (!Number.isInteger(count) || count < 2 || count > 10 || !["children", "adult"].includes(audience)) {
      throw new Error("Choose a valid audience and 2–10 players.");
    }
    var players = playerValues.slice(0, count).map(function (_player, slot) {
      var name = $("game-player-name-" + slot).value.trim();
      var choice = $("game-player-token-" + slot).value;
      if (!name || name.length > 24 || !/^[0-9]$/.test(choice)) {
        throw new Error("Enter a name of 1–24 characters and choose a token for every player.");
      }
      return { name: name, tokenIndex: Number(choice), slot: slot, token: window.StoryBridge.makeToken(),
        host: slot === 0 && $("game-player-host").checked };
    });
    if (new Set(players.map(function (player) { return player.name.toLocaleLowerCase(); })).size !== players.length) {
      throw new Error("Each player needs a different name so their codes are easy to tell apart.");
    }
    if (new Set(players.map(function (player) { return player.tokenIndex; })).size !== players.length) {
      throw new Error("Choose a different token for every player.");
    }
    return players;
  }
  function readDraft() {
    var raw = window.localStorage.getItem(draftKey);
    if (!raw) return null;
    var draft;
    try { draft = JSON.parse(raw); } catch (error) { throw new Error("The saved game creation details are invalid."); }
    if (!draft || !/^[0-9a-f-]{36}$/i.test(draft.id) || !Array.isArray(draft.players) ||
        draft.players.length < 2 || draft.players.length > 10 || draft.players.some(function (p, index) {
          return !p || p.slot !== index || typeof p.name !== "string" || !/^[a-f0-9]{64}$/.test(p.token || "");
        })) throw new Error("The saved game creation details are invalid.");
    return draft;
  }
  function readTokens(id) {
    var raw = window.localStorage.getItem(tokenKey(id));
    if (!raw) return [];
    var players = JSON.parse(raw);
    if (!Array.isArray(players) || players.some(function (p, index) {
      return !p || p.slot !== index || typeof p.name !== "string" || !/^[a-f0-9]{64}$/.test(p.token || "");
    })) throw new Error("The saved player credentials are invalid.");
    return players;
  }
  function setBusy(value) {
    busy = value;
    $("game-create").disabled = value || Boolean(window.localStorage.getItem(draftKey));
    $("game-reset-fields").disabled = value;
    $("game-return-modes").disabled = value;
    ["game-regenerate", "game-regenerate-map", "game-start", "game-play-as-host", "game-skip", "game-end", "game-recover", "game-discard-draft", "game-use-suggested", "game-duration-apply"].forEach(function (id) {
      $(id).disabled = value;
    });
    document.querySelectorAll(".game-new-code").forEach(function (button) {
      button.disabled = value || button.dataset.generating === "true";
    });
    document.querySelectorAll(".game-character-choice").forEach(function (select) { select.disabled = value; });
    $("game-create-form").querySelectorAll("input, select, textarea").forEach(function (field) { field.disabled = value; });
    if (current) updateButtons();
  }
  function gameNextStep(state, options) {
    if (state.phase === "finished") return "The game is complete. End the game when everyone is ready.";
    if (options.busy) return "Wait for the current action to finish and check its status.";
    if (state.phase === "setup") {
      if (!state.theme) return "Choose Prepare again using the concept above to create the map and cards.";
      if (!options.canStart) return "Wait for the map, cards and character pictures to load. Follow any retry messages.";
      return "Review the map and private cards, check player characters, then choose Start game.";
    }
    if (!options.statusKnown) return "Check player check-in and share a private code with each player who needs one.";
    if (options.statuses.some(function (player) { return !player.joined; })) {
      return "Create or share each unjoined player's private code, then check player check-in.";
    }
    if (options.statuses.some(function (player) { return !player.connected; })) {
      return "Check player check-in and help offline players reconnect if needed.";
    }
    var name = state.players[state.turn].name;
    if (state.phase === "roll") return "Follow " + name + "'s turn. They can roll when ready.";
    if (state.phase === "challenge") return "Help " + name + " with the current challenge.";
    if (state.phase === "card") return "Follow " + name + "'s adventure card and turn.";
    if (state.phase === "offer") return "Wait for " + name + " to decide whether to advance.";
    if (state.phase === "route") return "Wait for " + name + " to choose a trail.";
    return "Follow the current turn and check the game status.";
  }
  function renderGameNextStep() {
    if (!current) return;
    var text = gameNextStep(current.state, { busy: busy, canStart: !$("game-start").disabled,
      statusKnown: statusesKnown && !$("game-checkin-message").textContent, statuses: playerStatuses });
    if ($("game-next-step").textContent !== text) $("game-next-step").textContent = text;
  }
  function updateButtons() {
    var state = current && current.state;
    var setup = state && state.phase === "setup";
    $("game-regenerate").classList.toggle("hidden", !setup || Boolean(state.theme));
    $("game-regenerate-map").classList.toggle("hidden", !setup || !state.theme);
    $("game-start").classList.toggle("hidden", !setup);
    $("game-skip").classList.toggle("hidden", !state || state.phase === "setup" || state.phase === "finished");
    var mapKey = state && state.theme ? current.id + ":" + state.theme.mapVersion : "";
    var charactersReady = !state || !state.theme || !state.theme.characters ||
      allCharacters.every(function (index) { return Boolean(characterArt.get(index)); });
    $("game-start").disabled = busy || !state || !state.theme || !state.theme.mapVersion || mapFor !== mapKey ||
      !Array.isArray(current.cards) || current.cards.length < 6 || !charactersReady;
    $("game-regenerate").disabled = busy;
    $("game-regenerate-map").disabled = busy || mapFor !== mapKey;
    var hostPlayer = state && state.phase !== "setup" && readTokens(current.id)[0];
    $("game-play-as-host").classList.toggle("hidden", !hostPlayer || !hostPlayer.host);
    $("game-play-as-host").disabled = busy;
    if (hostPlayer && hostPlayer.host) $("game-play-as-host").textContent = "Play As " + hostPlayer.name;
    $("game-skip").disabled = busy;
    $("game-end").disabled = busy;
    $("game-save-close").classList.toggle("hidden", !state || !["roll", "challenge", "card", "offer", "route"].includes(state.phase));
    $("game-save-close").disabled = busy;
    renderGameNextStep();
  }

  async function loadList() {
    var now = new Date().toISOString();
    var games = [], result;
    do {
      result = await client.from("game_sessions").select("id,state,expires_at,created_at,saved_until")
        .eq("ended", false).or("expires_at.gt." + now + ",saved_until.gt." + now)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(games.length, games.length + 99);
      if (result.error) throw result.error;
      if (!Array.isArray(result.data)) throw new Error("The game list response was invalid.");
      games = games.concat(result.data);
    } while (result.data.length === 100);
    listedGameIds = games.filter(function (game) { return !game.saved_until; })
      .map(function (game) { return game.id; });
    var list = $("active-games");
    list.replaceChildren();
    if (!games.length) {
      var empty = document.createElement("li");
      empty.textContent = "No active or saved games.";
      list.appendChild(empty);
      return;
    }
    games.forEach(function (game) {
      var item = document.createElement("li");
      item.className = "active-session-item";
      var info = document.createElement("div");
      var title = document.createElement("strong");
      title.textContent = game.state && game.state.theme ? game.state.theme.title : "Unprepared game";
      var status = document.createElement("span");
      status.textContent = game.saved_until ? "Saved and closed until " + new Date(game.saved_until).toLocaleString() :
        game.state && game.state.phase === "setup" ? "Preparing" :
        game.state && game.state.phase === "finished" ? "Finished" : "Started";
      info.append(title, status);
      var actions = document.createElement("div");
      actions.className = "active-session-actions";
      var open = document.createElement("button");
      open.type = "button";
      open.className = "button button-outline";
      open.textContent = game.saved_until ? "Reactivate" : "Open";
      open.addEventListener("click", function () {
        if (busy) return;
        if (game.saved_until) reactivateGame(game.id);
        else openGame(game.id).then(async function () {
          if (game.state.phase !== "finished") {
            var result = await client.rpc("game_host_activity", { p_session_id: game.id });
            if (result.error) throw result.error;
          }
          focusGameControls();
        }).catch(showError);
      });
      var end = document.createElement("button");
      end.type = "button";
      end.className = "button button-outline";
      end.textContent = "End game";
      end.setAttribute("aria-label", "End " + (game.state && game.state.theme ? game.state.theme.title : "unprepared game"));
      end.addEventListener("click", function () { endGame(game.id); });
      actions.append(open, end);
      item.append(info, actions);
      list.appendChild(item);
    });
  }
  function showError(error) {
    console.error("Game Master action failed", error);
    message(error && error.message ? error.message : "The game could not be updated. Check your connection.");
  }
  function focusGameControls() {
    $("game-host-controls").scrollTop = 0;
    $("game-host-controls").focus({ preventScroll: true });
    $("game-management").scrollIntoView({ block: "start" });
  }
  async function restoreGame() {
    var query = new URLSearchParams(window.location.search);
    var returnGame = query.get("session") ||
      window.sessionStorage.getItem("storybridge.host-return");
    if (returnGame) {
      await openGame(returnGame);
      window.sessionStorage.removeItem("storybridge.host-return");
      if (query.has("session")) {
        query.delete("session");
        var search = query.toString();
        window.history.replaceState(null, "", "game-host.html" + (search ? "?" + search : "") + (window.location.hash || ""));
      }
      focusGameControls();
    } else if (!current && listedGameIds.length === 1) {
      await openGame(listedGameIds[0]);
      focusGameControls();
    }
  }
  async function openGame(id) {
    var version = ++openVersion;
    var result = await client.from("game_sessions").select("id,state,cards,revision,expires_at,saved_until")
      .eq("id", id).eq("ended", false).maybeSingle();
    if (result.error) throw result.error;
    if (version !== openVersion) return;
    if (!result.data || result.data.saved_until || Date.parse(result.data.expires_at) <= Date.now()) {
      if (current && current.id === id) {
        closeGameControls(id);
        window.localStorage.removeItem(tokenKey(id));
        await loadList();
      }
      throw new Error(result.data && result.data.saved_until ?
        "This adventure is saved and closed. Select Reactivate in your saved adventures." : "This game has ended or expired.");
    }
    var changed = !current || current.id !== result.data.id;
    if (!changed) trackGameChanges(current, result.data);
    current = result.data;
    if (changed) {
      boardStateKey = null;
      playback.reset();
      notices.reset();
      characterArt.reset();
      characterSelectionKey = "";
      characterPictures = [];
      playerStatuses = [];
      statusSession = current.id;
      statusesKnown = false;
      gameActivity = [];
      renderGameActivity();
      $("game-settings").open = false;
      document.querySelector(".game-host-main").classList.add("has-game");
    }
    $("game-management").classList.remove("hidden");
    await Promise.all([renderGame(), refreshGameStatuses(id)]);
  }

  async function showMap() {
    if (!current || !current.state.theme) {
      $("host-board").classList.add("hidden");
      $("host-map-retry").classList.add("hidden");
      mapFor = "";
      return;
    }
    var key = current.id + ":" + current.state.theme.mapVersion;
    if (!current.state.theme.mapVersion) throw new Error("The game map version is missing.");
    if (mapFor === key) return;
    if (mapLoadingFor === key || mapFailedFor === key) return;
    $("host-map-retry").classList.add("hidden");
    $("host-board-map").removeAttribute("src");
    $("host-board-stones").style.removeProperty("--game-stone-image");
    mapFor = "";
    updateButtons();
    var requested = current.id;
    mapLoadingFor = key;
    try {
      var results = await Promise.all(["map", "stone"].map(function (kind) {
        return client.rpc("game_host_art", { p_session_id: requested, p_kind: kind });
      }));
      if (results.some(function (result) { return result.error; })) throw new Error("The saved game art could not be loaded.");
      var images = results.map(function (result) { return typeof result.data === "string" ? result.data.replace(/\s/g, "") : ""; });
      if (images.some(function (image) { return !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image); })) throw new Error("The saved game art is invalid.");
      if (!current || current.id !== requested || current.id + ":" + current.state.theme.mapVersion !== key) return;
      var mapImage = document.createElement("img");
      var stoneImage = document.createElement("img");
      mapImage.src = "data:image/jpeg;base64," + images[0];
      stoneImage.src = "data:image/jpeg;base64," + images[1];
      try { await Promise.all([mapImage.decode(), stoneImage.decode()]); }
      catch (error) { throw new Error("The saved game art couldn't be displayed."); }
      if (!current || current.id !== requested || current.id + ":" + current.state.theme.mapVersion !== key) return;
      $("host-board-map").src = mapImage.src;
      $("host-board-stones").style.setProperty("--game-stone-image", 'url("data:image/jpeg;base64,' + images[1] + '")');
      $("host-map-retry").classList.add("hidden");
      mapFor = key;
      updateButtons();
    } catch (error) {
      if (current && current.id === requested && current.id + ":" + current.state.theme.mapVersion === key) {
        mapFailedFor = key;
        $("host-map-retry").classList.remove("hidden");
      }
      throw error;
    } finally {
      if (mapLoadingFor === key) mapLoadingFor = "";
    }
  }

  function renderCardPreview() {
    var cards = current && current.cards;
    var visible = Array.isArray(cards) && cards.length > 0;
    $("game-card-preview").classList.toggle("hidden", !visible);
    if (!visible) { cardPreviewKey = ""; $("game-card-preview-list").replaceChildren(); return; }
    var key = current.id + ":" + JSON.stringify(cards);
    if (key === cardPreviewKey) return;
    var items = cards.map(function (card) {
      var item = document.createElement("li");
      var text = document.createElement("p");
      text.textContent = card && typeof card.text === "string" ? card.text : "Card text is unavailable.";
      item.appendChild(text);
      if (card && card.type === "challenge") {
        var answer = document.createElement("p");
        if (Array.isArray(card.answers) && card.interaction && Array.isArray(card.interaction.solution) && card.interaction.solution.length > 0 &&
            card.interaction.solution.every(function (index) {
              return Number.isInteger(index) && typeof card.answers[index] === "string";
            })) {
          answer.textContent = "Answer: " + card.interaction.solution.map(function (index) { return card.answers[index]; }).join(", ");
        } else if (Array.isArray(card.answers) && Number.isInteger(card.correctIndex) &&
            typeof card.answers[card.correctIndex] === "string") {
          answer.textContent = "Answer: " + card.answers[card.correctIndex];
        } else {
          answer.textContent = "The answer could not be displayed; review this card before playing.";
        }
        item.appendChild(answer);
      }
      return item;
    });
    $("game-card-preview-list").replaceChildren.apply($("game-card-preview-list"), items);
    cardPreviewKey = key;
  }

  async function renderGame() {
    if (!current || !current.state || !Array.isArray(current.state.players)) throw new Error("The saved game is invalid.");
    var state = current.state;
    var hasBoard = state.theme && window.StoryBridgeBoard.validTheme(state.theme) &&
      window.StoryBridgeBoard.validCharacters(state);
    if (state.theme && !hasBoard) throw new Error("The saved game board is invalid.");
    $("game-board-placeholder").classList.toggle("hidden", Boolean(hasBoard));
    $("host-board-viewport").classList.toggle("hidden", !hasBoard);
    $("host-map-controls").classList.toggle("hidden", !hasBoard);
    if (hasBoard) {
      $("host-board").classList.remove("hidden");
      var boardKey = Number.isSafeInteger(current.revision) ? current.id + ":" + current.revision : null;
      if (boardKey === null || boardKey !== boardStateKey) {
        // A poll with the same revision does not need to rebuild the whole board.
        boardStateKey = null;
        playback.update(state);
        boardStateKey = boardKey;
      }
    } else {
      boardStateKey = null;
      $("host-board").classList.add("hidden");
    }
    $("game-management-title").textContent = state.theme ? state.theme.title : "Game being prepared";
    $("game-management-status").textContent = state.phase === "setup" ?
      (state.theme ? "Your game is ready. Check the map before starting; regenerate it if needed." : "Prepare the game to create its map and cards.") :
      state.phase === "finished" ? state.players[state.winner].name + " won!" :
        "Current turn: " + state.players[state.turn].name + ". " + (state.lastEvent || "");
    $("game-management-settings").textContent = state.audience && state.difficulty ?
      "Audience: " + (state.audience === "adult" ? "Adults" : "Children") + " · Challenge difficulty: " +
        state.difficulty + ". These settings are fixed for this game." :
      "This older game has no saved audience or difficulty. Choose them above before preparing it.";
    renderCardPreview();
    $("game-host-players").replaceChildren();
    state.players.forEach(function (player, index) {
      var item = document.createElement("li");
      item.textContent = window.StoryBridgeBoard.playerLabel(player, index, state.theme, state.characterSlots, state.tokenSet, state.tokenSlots) + " · Stone " + player.position + " · " + player.points + " points";
      $("game-host-players").appendChild(item);
    });
    renderCharacterSelection(state);
    if (hasBoard && state.theme.characters) {
      characterArt.ensure(state, state.phase === "setup" ? allCharacters : state.characterSlots, current.id);
      updateCharacterPictures();
    } else {
      $("host-character-message").textContent = "";
      $("host-character-retry").classList.add("hidden");
    }
    updateButtons();
    if (state.phase === "finished" || (state.phase !== "setup" && invitationsFor !== current.id)) {
      renderInvitations();
      invitationsFor = current.id;
    } else if (state.phase === "setup") {
      invitationsFor = "";
      $("game-invitations").textContent = "Invitations become available after you start the game.";
    }
    await showMap();
  }

  function renderInvitations() {
    var area = $("game-invitations");
    area.replaceChildren();
    area.dataset.expectedCount = current.state.players.length;
    initialCodeCreators = [];
    hostPlayerCode = "";
    var sessionId = current.id;
    var players = readTokens(sessionId);
    if (current.state.phase === "finished") {
      if (players.some(function (player) { return player.joinCode !== undefined || player.joinCodeExpiresAt !== undefined; })) {
        players.forEach(function (player) { delete player.joinCode; delete player.joinCodeExpiresAt; });
        window.localStorage.setItem(tokenKey(sessionId), JSON.stringify(players));
      }
      area.textContent = "The game is finished. Invitations are closed.";
      return;
    }
    if (players.length !== current.state.players.length) {
      area.textContent = "Codes can only be created in the browser that created this game. Reopen that browser to create codes.";
      return;
    }
    players.forEach(function (player) {
      var section = document.createElement("section");
      section.className = "game-invitation";
      var name = document.createElement("strong");
      name.textContent = player.name;
      var codeRow = document.createElement("div");
      codeRow.className = "join-code-row";
      var code = document.createElement("span");
      code.className = "join-code-value";
      var currentCode = /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(player.joinCode || "") ? player.joinCode : "";
      code.textContent = currentCode || "No code shown";
      if (player.slot === 0 && player.host) hostPlayerCode = currentCode;
      var notice = document.createElement("p");
      notice.setAttribute("role", "status");
      function describeCode() {
        notice.textContent = "One use. If already used, choose New code to join again.";
      }
      if (currentCode) describeCode();
      else if (player.joinCode !== undefined || player.joinCodeExpiresAt !== undefined) {
        console.error("Could not restore saved game invitation");
        notice.textContent = "The saved code couldn't be restored. Choose New code.";
      }
      var button = document.createElement("button");
      button.type = "button";
      button.className = "button button-outline game-new-code";
      button.textContent = "New code";
      button.setAttribute("aria-label", "New code for " + player.name);
      button.disabled = busy;
      var copyCode = document.createElement("button");
      copyCode.type = "button";
      copyCode.className = "button button-outline";
      copyCode.textContent = "Copy code";
      copyCode.setAttribute("aria-label", "Copy code for " + player.name);
      copyCode.disabled = !currentCode;
      var release = document.createElement("button");
      release.type = "button";
      release.className = "button button-outline game-release";
      release.textContent = "Release player connection";
      async function createCode() {
        if (button.dataset.generating === "true" || !current || current.id !== sessionId ||
            current.state.phase === "finished") return false;
        button.dataset.generating = "true";
        button.disabled = true;
        copyCode.disabled = true;
        try {
          var value = window.StoryBridge.makeJoinCode();
          var encrypted = await window.StoryBridge.encryptJoinToken(value, player.token);
          var result = await client.rpc("game_create_join_code", {
            p_session_id: sessionId, p_slot: player.slot, p_token_hash: await window.StoryBridge.hashToken(player.token),
            p_code_hash: await window.StoryBridge.hashToken(value), p_encrypted_token: encrypted.encryptedToken,
            p_token_iv: encrypted.iv
          });
          if (result.error) throw result.error;
          var expiry = result.data && new Date(result.data.expires_at);
          if (!expiry || !Number.isFinite(expiry.getTime())) throw new Error("The code expiry was not returned.");
          if (!current || current.id !== sessionId || current.state.phase === "finished") return false;
          currentCode = value.slice(0, 5) + "-" + value.slice(5);
          if (current && current.id === sessionId && player.slot === 0 && player.host) hostPlayerCode = currentCode;
          code.textContent = currentCode;
          copyCode.disabled = false;
          describeCode();
          try {
            var savedPlayers = readTokens(sessionId);
            if (!savedPlayers[player.slot] || savedPlayers[player.slot].token !== player.token) {
              throw new Error("The saved player credentials changed.");
            }
            savedPlayers[player.slot].joinCode = currentCode;
            savedPlayers[player.slot].joinCodeExpiresAt = expiry.toISOString();
            window.localStorage.setItem(tokenKey(sessionId), JSON.stringify(savedPlayers));
          } catch (storageError) {
            console.error("Could not save game invitation", storageError);
            notice.textContent += " This code couldn't be saved in this browser. Copy it before leaving.";
          }
          return true;
        } catch (error) {
          console.error("Could not create game code", error);
          code.textContent = currentCode || "Code unavailable";
          notice.textContent = "Couldn't create a new code. Try again; any displayed previous code may still work until it expires.";
          return false;
        } finally {
          delete button.dataset.generating;
          button.disabled = busy;
          copyCode.disabled = !currentCode;
        }
      }
      initialCodeCreators.push(createCode);
      button.addEventListener("click", createCode);
      copyCode.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(currentCode);
          notice.textContent = "Code copied. Share it privately.";
        } catch (error) {
          notice.textContent = "Copy wasn't available. Select and copy the displayed code.";
        }
      });
      release.addEventListener("click", async function () {
        if (!await confirmGame("Release connection?", "Release " + player.name + "'s current connection?", "Release")) return;
        release.disabled = true;
        try {
          var result = await client.rpc("game_release_player_connection", { p_session_id: sessionId, p_slot: player.slot });
          if (result.error) throw result.error;
          notice.textContent = "Connection released. The player can retry on their device.";
        } catch (error) {
          console.error("Could not release game connection", error);
          notice.textContent = "Couldn't release the connection. Please try again.";
        } finally { release.disabled = false; }
      });
      codeRow.append(code, copyCode, button);
      section.append(name, codeRow, notice, release);
      area.appendChild(section);
    });
  }

  async function prepare() {
    if (!current || current.state.phase !== "setup") throw new Error("Select an unstarted game first.");
    var concept = $("game-concept").value.trim();
    if (!concept || concept.length > 4000) {
      $("game-settings").open = true;
      throw new Error("Enter a story concept of up to 4,000 characters.");
    }
    message("Preparing the map and cards. This can take a while...");
    var id = current.id;
    var audience = current.state.audience || $("game-audience").value;
    var difficulty = current.state.difficulty || $("game-difficulty").value;
    if (!["children", "adult"].includes(audience) || !["easy", "medium", "hard"].includes(difficulty)) {
      throw new Error("Choose a valid audience and challenge difficulty.");
    }
    var result = await client.functions.invoke("game-ai", {
      body: { action: "generate", sessionId: id, concept: concept, audience: audience, difficulty: difficulty }
    });
    if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
    if (!result.data || result.data.prepared !== true) throw new Error("Game preparation could not be confirmed. Reopen the game before retrying.");
    mapFor = "";
    await openGame(id);
    $("game-settings").open = false;
    await loadList();
    message("Your game is ready. Start it when you are ready to invite your players.");
  }

  async function recoverDraft() {
    $("game-recovery").classList.toggle("hidden", !window.localStorage.getItem(draftKey));
    var draft = readDraft();
    if (!draft) return true;
    var result = await client.from("game_sessions").select("id").eq("id", draft.id).eq("ended", false).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) {
      message("The game creation has not been confirmed. Wait a moment and retry recovery.");
      return false;
    }
    window.localStorage.setItem(tokenKey(draft.id), JSON.stringify(draft.players));
    window.localStorage.removeItem(draftKey);
    $("game-recovery").classList.add("hidden");
    await loadList();
    await openGame(draft.id);
    message("Recovered the game and its player credentials. Prepare it using the concept above.");
    return true;
  }

  $("game-create-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    if (busy) return;
    try {
      var concept = $("game-concept").value.trim();
      var size = Number($("game-size").value);
      var audience = $("game-audience").value;
      var difficulty = $("game-difficulty").value;
      if (!concept || concept.length > 4000) throw new Error("Enter a story concept of up to 4,000 characters.");
      if (!["easy", "medium", "hard"].includes(difficulty)) throw new Error("Choose a valid challenge difficulty.");
      var stones = specialStones(size, Number($("game-card-count").value), Number($("game-challenge-count").value));
      if (readDraft()) throw new Error("Recover or discard the previous creation first.");
      var players = getPlayers();
      if (listedGameIds.length) throw new Error("Save or end the current game before creating another. An unstarted game must be ended.");
      setBusy(true);
      var draft = { id: window.StoryBridge.makeUuid(), players: players };
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
      var people = await Promise.all(draft.players.map(async function (player) {
        return { name: player.name, token_index: player.tokenIndex, token_hash: await window.StoryBridge.hashToken(player.token) };
      }));
      message("Creating your game...");
      var result = await client.rpc("game_create_token_configured", {
        p_session_id: draft.id, p_board_size: size, p_players: people, p_card_stones: stones.cards,
        p_challenge_stones: stones.challenges,
        p_audience: audience, p_difficulty: difficulty
      });
      if (result.error && result.error.code === "PGRST202") {
        window.localStorage.removeItem(draftKey);
        throw new Error("The Game Master fixed-token database upgrade is not installed yet.");
      }
      if (result.error && /Save or end the current game before creating another/i.test(result.error.message || "")) {
        window.localStorage.removeItem(draftKey);
        throw new Error(result.error.message);
      }
      if (result.error || result.data !== draft.id) {
        $("game-recovery").classList.remove("hidden");
        throw new Error("Game creation could not be confirmed. Retry recovery before creating another game.");
      }
      await recoverDraft();
      await prepare();
    } catch (error) {
      showError(error);
    }
    finally { setBusy(false); }
  });

  $("game-regenerate").addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    try { await prepare(); } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-regenerate-map").addEventListener("click", async function () {
    if (busy || !current || current.state.phase !== "setup" || !current.state.theme) return;
    var id = current.id;
    if (!await confirmGame("Generate a new map?", "This uses AI and may incur charges. The cards and stone artwork will stay the same.", "Generate map")) return;
    if (busy || !current || current.id !== id || current.state.phase !== "setup") return;
    setBusy(true);
    try {
      message("Generating a new map image...");
      var result = await client.functions.invoke("game-ai", { body: { action: "regenerate_map", sessionId: current.id } });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!result.data || result.data.regenerated !== true) throw new Error("The new map could not be confirmed. Reopen the game to check.");
      mapFailedFor = "";
      await openGame(current.id);
      message("The new map is ready to preview.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-play-as-host").addEventListener("click", function () {
    if (busy || !current || current.state.phase === "setup") return;
    var playerTab = null;
    try {
      var player = readTokens(current.id)[0];
      if (!player || !player.host) throw new Error("The host player is not available in this browser.");
      playerTab = window.StoryBridge.openHostPlayerTab();
      window.sessionStorage.setItem("storybridge.host-player", current.id);
      var saved = window.StoryBridge.readCodePlayer(false);
      if (saved && saved.mode === "game" && saved.token === player.token) {
        window.sessionStorage.removeItem("storybridge.host-join-code");
        window.StoryBridge.activateCodePlayer(saved);
        playerTab.navigate("game-player.html");
        return;
      }
      if (hostPlayerCode) {
        window.sessionStorage.setItem("storybridge.host-join-code", hostPlayerCode);
      }
      else throw new Error("Create a private code for the host player, then choose Play As again.");
      playerTab.navigate("player.html?join=1");
    } catch (error) {
      if (playerTab) playerTab.close();
      showError(error);
    }
  });
  $("host-map-retry").addEventListener("click", function () {
    mapFailedFor = "";
    showMap().catch(showError);
  });
  $("host-character-retry").addEventListener("click", function () {
    if (!current || !current.state.theme || !current.state.theme.characters) return;
    characterArt.retry(current.state, current.state.phase === "setup" ? allCharacters : current.state.characterSlots, current.id);
    updateCharacterPictures();
  });
  $("game-start").addEventListener("click", async function () {
    if (busy || !current) return;
    setBusy(true);
    try {
      var result = await client.rpc("game_start", { p_session_id: current.id });
      if (result.error) throw result.error;
      await openGame(current.id);
      await loadList();
      var creators = initialCodeCreators.slice();
      var codesReady = creators.length > 0;
      for (var i = 0; i < creators.length; i++) {
        if (!await creators[i]()) codesReady = false;
      }
      message(codesReady ? "Game started. Share each player's private code, then choose Play as Player 1 if you are playing." :
        "Game started. Check the invitations below to create or recover player codes.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-skip").addEventListener("click", async function () {
    if (busy || !current) return;
    var id = current.id;
    if (!await confirmGame("Skip this turn?", "Skip the current player's turn?", "Skip turn")) return;
    if (busy || !current || current.id !== id) return;
    setBusy(true);
    try {
      var result = await client.rpc("game_host_skip_turn", { p_session_id: current.id });
      if (result.error) throw result.error;
      await openGame(current.id);
      message("The turn was skipped.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  function closeGameControls(id) {
    openVersion++;
    if (current && current.id === id) {
      current = null;
      boardStateKey = null;
      if ($("game-over").open) $("game-over").close();
      playback.reset();
      notices.reset();
      characterArt.reset();
      characterSelectionKey = "";
      characterPictures = [];
      playerStatuses = [];
      statusSession = "";
      statusesKnown = false;
      gameActivity = [];
      invitationsFor = "";
      initialCodeCreators = [];
      mapFor = "";
      $("game-management").classList.add("hidden");
      $("game-settings").open = true;
      document.querySelector(".game-host-main").classList.remove("has-game");
    }
  }
  async function saveAndClose(switching) {
    switching = switching === true;
    if ((busy && !switching) || !current) return false;
    var id = current.id;
    if (!switching && !await confirmGame("Save and close?", "Save your progress and disconnect everyone? Reactivate within eight days and share new player codes to continue.", "Save and close")) return false;
    if ((busy && !switching) || !current || current.id !== id) return false;
    setBusy(true);
    try {
      var host = readTokens(id).find(function (player) { return player.host; });
      var result = await client.rpc("game_save_close", { p_session_id: id, p_host_slot: host ? host.slot : null });
      if (result.error) throw result.error;
      closeGameControls(id);
      await loadList();
      try { window.localStorage.removeItem(tokenKey(id)); }
      catch (error) {
        console.error("Could not clear saved player credentials", error);
        throw new Error("The adventure was saved and closed, but its old credentials couldn't be cleared from this browser.");
      }
      message("Adventure saved and closed. Reactivate it within eight days to continue with new player codes.");
      return true;
    } catch (error) { showError(error); return false; } finally { if (!switching) setBusy(false); }
  }
  async function reactivateGame(id) {
    if (busy) return;
    if (!await confirmGame("Reactivate adventure?", "Continue this saved adventure with fresh player codes? Save or end any other active game first.", "Reactivate")) return;
    if (busy) return;
    setBusy(true);
    try {
      window.localStorage.setItem(tokenKey(id), window.localStorage.getItem(tokenKey(id)) || "[]");
      var result = await client.rpc("game_reactivate", { p_session_id: id });
      if (result.error) throw result.error;
      var data = result.data;
      if (!data || data.session_id !== id || !Array.isArray(data.players) || data.players.length < 2 || data.players.length > 10 ||
          !data.players.every(function (player, slot) {
            return player.slot === slot && typeof player.name === "string" && player.name.length > 0 &&
              /^[a-f0-9]{64}$/.test(player.token) && typeof player.host === "boolean";
          })) throw new Error("The reactivated player credentials were invalid. Open the game to save and close it before retrying.");
      try {
        window.localStorage.setItem(tokenKey(id), JSON.stringify(data.players));
      } catch (storageError) {
        console.error("Could not save reactivated credentials", storageError);
        var host = data.players.find(function (player) { return player.host; });
        var saved = await client.rpc("game_save_close", { p_session_id: id, p_host_slot: host ? host.slot : null });
        if (saved.error) throw new Error("Credentials couldn't be saved, and the game couldn't be closed again. Open it and choose Save and Close before retrying.");
        throw new Error("Credentials couldn't be saved. The adventure was saved and closed again; allow browser storage before reactivating.");
      }
      invitationsFor = "";
      await openGame(id);
      await loadList();
      focusGameControls();
      var creators = initialCodeCreators.slice();
      var codesReady = creators.length === data.players.length;
      for (var creator of creators) {
        if (!await creator()) codesReady = false;
      }
      message(codesReady ? "Adventure reactivated. Share the new codes; previous codes and connections no longer work." :
        "Adventure reactivated. Some player codes couldn't be created. Choose New code in the invitations below.");
    } catch (error) {
      showError(error);
      try { await loadList(); } catch (refreshError) { showError(refreshError); }
    } finally { setBusy(false); }
  }
  async function finishGame(id) {
    var result = await client.rpc("game_end", { p_session_id: id });
    if (result.error) throw result.error;
    closeGameControls(id);
    try {
      window.localStorage.removeItem(tokenKey(id));
      var draft = readDraft();
      if (draft && draft.id === id) {
        window.localStorage.removeItem(draftKey);
        $("game-recovery").classList.add("hidden");
      }
      return true;
    } catch (error) {
      console.error("Could not clear saved game links", error);
      return false;
    }
  }
  async function endGame(id) {
    if (busy || !id) return;
    if (!await confirmGame("End this game?", "End this game for everyone and remove its map and player credentials?", "End game")) return;
    if (busy) return;
    setBusy(true);
    try {
      var storageCleared = await finishGame(id);
      await loadList();
      message(storageCleared ? "The game has ended." :
        "The game has ended, but its saved links couldn't be cleared from this browser.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  }
  async function returnToModes() {
    if (busy) return;
    setBusy(true);
    try {
      var sessions = await window.StoryBridge.activeModeSessions(client, "game", user.id);
      if (sessions.length) {
        var canSave = sessions.length === 1 && current && current.id === sessions[0].id &&
          ["roll", "challenge", "card", "offer", "route"].includes(current.state.phase);
        var decision = await window.StoryBridge.chooseModeSwitch("Game", sessions.length, Boolean(canSave));
        if (decision === "stay") return;
        if (decision === "save") {
          if (!canSave || !await saveAndClose(true)) return;
          sessions = [];
        }
      }
      for (var session of sessions) {
        if (!await finishGame(session.id)) {
          throw new Error("A game ended, but its saved links couldn't be cleared from this browser.");
        }
      }
      if ((await window.StoryBridge.activeModeSessions(client, "game", user.id)).length) {
        throw new Error("Another Game Master game is active. Check it and try again.");
      }
      window.location.assign("host.html");
    } catch (error) {
      showError(new Error("Couldn't change modes. Some games may already have ended. " +
        (error.message || "Check your connection and try again.")));
      try { await loadList(); } catch (refreshError) { console.error("Could not refresh game list", refreshError); }
    } finally { setBusy(false); $("game-return-modes").focus(); }
  }
  $("game-end").addEventListener("click", function () { if (current) endGame(current.id); });
  $("game-over").addEventListener("cancel", function (event) { event.preventDefault(); });
  $("game-over-end").addEventListener("click", async function () {
    if (busy || !current || current.state.phase !== "finished") return;
    var id = current.id;
    setBusy(true);
    try {
      var cleared = await finishGame(id);
      await loadList();
      message(cleared ? "Adventure ended for everyone." : "Adventure ended, but its old browser credentials couldn't be cleared.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-save-close").addEventListener("click", saveAndClose);
  $("game-recover").addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    try { await recoverDraft(); } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-discard-draft").addEventListener("click", async function () {
    try {
      if (!await confirmGame("Discard creation details?", "If a game was created, its player credentials cannot be recovered from this browser.", "Discard details")) return;
      window.localStorage.removeItem(draftKey);
      $("game-recovery").classList.add("hidden");
      setBusy(false);
      message("Saved creation details discarded.");
    } catch (error) { showError(error); }
  });

  function touchActivity(force) {
    var now = Date.now();
    if (!force && now - lastActivityWrite < 15000) return;
    window.localStorage.setItem(activityKey, String(now));
    lastActivityWrite = now;
  }
  window.addEventListener("resize", function () {
    if (current && current.state.theme && window.StoryBridgeBoard.validTheme(current.state.theme)) {
      playback.redraw();
    }
  });
  async function signOut(timedOut) {
    if (signingOut) return false;
    if (timedOut && Date.now() - lastIdleCheck < 30000) return false;
    if (timedOut) lastIdleCheck = Date.now();
    signingOut = true;
    setBusy(true);
    try {
      var completed = await window.StoryBridge.signOutHost(client, timedOut ? function () {
        var last = Number(window.localStorage.getItem(activityKey)) || 0;
        return Boolean(last && Date.now() - last > idleLimit);
      } : null);
      if (!completed) {
        touchActivity(true);
        signingOut = false;
        return false;
      }
      window.localStorage.removeItem(activityKey);
      if (timedOut) window.localStorage.setItem("storybridge.host-timed-out", "1");
      window.location.assign("host.html");
      return true;
    } catch (error) {
      signingOut = false;
      throw error;
    } finally { setBusy(false); }
  }
  $("game-return-modes").addEventListener("click", returnToModes);
  $("game-sign-out").addEventListener("click", function () {
    if (busy) { message("Wait for the current action to finish before signing out."); return; }
    if (window.StoryBridge.confirmHostSignOut()) signOut(false).catch(showError);
  });
  var updateConceptCount = window.StoryBridge.bindCharacterCounter($("game-concept"), $("game-concept-count"));
  $("game-confirm").addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      event.preventDefault();
      $("game-confirm").close();
    }
  });
  $("game-reset-fields").addEventListener("click", function () {
    if (busy) return;
    $("game-concept").value = "";
    updateConceptCount();
    if (!current) {
      playerValues.forEach(function (player) { player.name = ""; });
      renderPlayerFields();
    }
    message(current ? "Game concept cleared. The saved game is unchanged." :
      "Game concept and player names cleared.");
  });
  $("game-audience").addEventListener("change", renderPlayerFields);
  $("game-player-count").addEventListener("change", function () { renderPlayerFields(); updateBoardRecommendation(); });
  $("game-size").addEventListener("change", updateBoardRecommendation);
  $("game-duration-target").addEventListener("input", updateBoardRecommendation);
  $("game-turn-seconds").addEventListener("input", updateBoardRecommendation);
  $("game-duration-apply").addEventListener("click", function () {
    try {
      $("game-size").value = String(gamePacingRecommendation().size);
      updateBoardRecommendation();
    } catch (error) { updateBoardRecommendation(); }
  });
  $("game-use-suggested").addEventListener("click", function () {
    var suggested = Math.round(Number($("game-size").value) / 10);
    $("game-card-count").value = String(suggested);
    $("game-challenge-count").value = String(suggested);
  });

  async function init() {
    client = window.StoryBridge.getClient();
    var result = await client.auth.getSession();
    if (result.error) throw result.error;
    if (!result.data.session) { window.location.assign("host.html"); return; }
    user = result.data.session.user;
    var last = Number(window.localStorage.getItem(activityKey)) || 0;
    var idleError = null;
    var timedOutAtStart = Boolean(last && Date.now() - last > idleLimit);
    if (timedOutAtStart) {
      try { if (await signOut(true)) return; } catch (error) { idleError = error; }
    }
    window.StoryBridge.updateConnectionStatus(true);
    if (!timedOutAtStart) touchActivity(true);
    client.auth.onAuthStateChange(function (_event, session) {
      window.StoryBridge.updateConnectionStatus(Boolean(session && session.user.id === user.id));
      if (!session || session.user.id !== user.id) window.location.assign("host.html");
    });
    ["pointerdown", "keydown", "touchstart"].forEach(function (name) {
      document.addEventListener(name, function () { touchActivity(false); }, { passive: true });
    });
    window.StoryBridge.watchSessionActivity(async function () {
      if (!current || current.state.phase === "finished") return;
      var result = await client.rpc("game_host_activity", { p_session_id: current.id });
      if (result.error) throw result.error;
    }, showError);
    window.setInterval(function () {
      if (signingOut) return;
      var time = Number(window.localStorage.getItem(activityKey)) || 0;
      if (time && Date.now() - time > idleLimit) signOut(true).catch(showError);
      if (current && !busy && !document.hidden) openGame(current.id).catch(showError);
    }, 3000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      var time = Number(window.localStorage.getItem(activityKey)) || 0;
      if (time && Date.now() - time > idleLimit) signOut(true).catch(showError);
      else if (current && !busy) openGame(current.id).catch(showError);
    });
    await loadList();
    await recoverDraft();
    await restoreGame();
    setBusy(false);
    if (idleError) showError(idleError);
  }
  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "game", role: "host", getContext: function () {
      return client && user && current && !current.saved_until && !signingOut &&
        current.state && current.state.phase !== "finished" ?
        {client: client, id: current.id} : null;
    }
  });
  renderPlayerFields();
  updateBoardRecommendation();
  init().catch(function (error) {
    showError(error);
    $("game-create").disabled = true;
  });
}());
