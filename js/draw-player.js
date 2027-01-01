(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, token, connection, current = null, busy = false, loading = false, connected = false, artVersion = "";
  var shownRoll = "", diceTimer = null, completedSession = "";
  var studioCheckedSession = "", studioSession = "", studioOwner = "", studioAuthVersion = 0;
  function status(text) { $("draw-status").textContent = text; }
  var board = window.StoryBridgeDrawBoard($("draw-viewport"), $("draw-canvas"), $("draw-stage-art"),
    function (id) { act({ type: "fill", region: id }); }, status);
  function valid(value) {
    var state = value && value.state;
    return Boolean(value && typeof value.id === "string" && Number.isSafeInteger(value.revision) && value.revision >= 0 &&
      state && ["roll", "colour", "finished"].indexOf(state.phase) !== -1 &&
      Array.isArray(state.players) && state.players.length >= 2 && state.players.length <= 10 &&
      state.players.every(function (player) { return player && typeof player.name === "string" &&
        Number.isInteger(player.filled) && player.filled >= 0; }) &&
      Number.isInteger(value.slot) && value.slot >= 0 && value.slot < state.players.length &&
      Number.isInteger(state.turn) && state.turn >= 0 && state.turn < state.players.length &&
      typeof state.title === "string" && typeof state.artVersion === "string" &&
      Array.isArray(state.palette) && state.palette.length >= 2 && state.palette.length <= 30 &&
      state.palette.every(function (colour) { return /^#[a-f0-9]{6}$/i.test(colour); }) &&
      Array.isArray(state.regions) && state.regions.length >= state.palette.length && state.regions.length <= 500 &&
      state.regions.every(function (region, index) { return region.id === index + 1 &&
        Number.isInteger(region.colour) && region.colour >= 1 && region.colour <= state.palette.length &&
        (region.filledBy === null || (Number.isInteger(region.filledBy) && region.filledBy >= 0 && region.filledBy < state.players.length)); }) &&
      (state.phase !== "colour" || (Number.isInteger(state.rolled) && state.rolled >= 1 && state.rolled <= state.palette.length)));
  }
  function dieTextColour(colour) {
    var rgb = [1, 3, 5].map(function (offset) {
      var channel = parseInt(colour.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? "#000000" : "#ffffff";
  }
  function hideDice() {
    window.clearTimeout(diceTimer); diceTimer = null;
    var dialog = $("draw-dice-overlay");
    if (dialog.open) dialog.close();
    dialog.classList.add("hidden");
  }
  function showDice(rolled) {
    window.clearTimeout(diceTimer);
    var face = $("draw-dice-face"), colour = rolled ? current.state.palette[rolled - 1] : "";
    face.classList.toggle("rolling", !rolled); face.classList.toggle("landed", !!rolled);
    face.textContent = rolled ? String(rolled) : "\uD83C\uDFB2";
    face.style.background = colour; face.style.color = colour ? dieTextColour(colour) : "";
    $("draw-dice-text").textContent = current.state.players[current.state.turn].name +
      (rolled ? " rolled colour number " + rolled + "!" : " is rolling the dice...");
    var dialog = $("draw-dice-overlay");
    dialog.classList.remove("hidden");
    if (!dialog.open) dialog.showModal();
    if (rolled) diceTimer = window.setTimeout(hideDice, 3800);
  }
  function showCompletion() {
    hideDice();
    var dialog = $("draw-completion");
    if (!dialog.open) dialog.showModal();
  }
  function downloadDrawing() {
    try {
      board.download();
      $("draw-completion-message").textContent = "Download requested. Check your browser's downloads. You can download another copy or exit when ready.";
    } catch (error) {
      console.error("Could not download drawing", error);
      $("draw-completion-message").textContent = error.message; status(error.message);
    }
  }
  async function leaveDrawing() {
    if (busy || loading || !token) return;
    var finished = current && current.state.phase === "finished";
    if (!finished && !window.confirm("Leave this drawing? You will need a new code to join again.")) return;
    busy = true; render();
    try {
      var result = await client.rpc("draw_release_connection", { p_token: token, p_connection: connection });
      if (result.error) {
        if (!finished || result.error.message !== "Drawing connection not found") throw result.error;
        console.info("Finished drawing connection was already closed");
      }
      window.StoryBridge.clearCodePlayer(token); window.localStorage.removeItem("storybridge.draw-connection." + token);
      window.location.assign("player.html?join=1");
    } catch (error) {
      console.error("Could not leave drawing", error); status(error.message);
      $("draw-completion-message").textContent = "Could not confirm your exit. Try again. " + error.message;
    } finally { busy = false; render(); }
  }
  function renderTurn() {
    if (!current) return;
    var state = current.state, own = current.slot === state.turn;
    var countdown = Math.max(0, Math.ceil(((state.turnReadyAt || 0) - Date.now()) / 1000));
    $("draw-roll").disabled = busy || !connected || !own || countdown > 0 || state.phase !== "roll";
    $("draw-fill").disabled = !connected || !own || countdown > 0 || state.phase !== "colour" ||
      artVersion !== state.artVersion || !board.target();
    $("draw-fill").setAttribute("aria-disabled", String(busy || $("draw-fill").disabled));
    var turnMessage = state.phase === "finished" ? "Finished together!" :
      !connected ? "Waiting for a connection..." : countdown ? "Next turn in " + countdown + "..." :
      own ? "It's your turn!" : "Waiting for " + state.players[state.turn].name + "'s turn.";
    if ($("draw-turn").textContent !== turnMessage) $("draw-turn").textContent = turnMessage;
  }
  function updateTurnCountdown() {
    // The countdown changes controls only; repainting the picture here is expensive.
    if (!document.hidden && current && (current.state.turnReadyAt || 0) >= Date.now() - 1000) renderTurn();
  }
  function render() {
    if (!current) return;
    var state = current.state;
    if (window.StoryBridgePlayerTips) window.StoryBridgePlayerTips.update(connected && state.phase !== "finished");
    board.render(state, current.slot);
    $("draw-title").textContent = state.title;
    $("draw-own-player").textContent = state.players[current.slot].name + " - " + state.players[current.slot].filled + " areas";
    renderTurn();
    var rolled = state.phase === "colour" ? state.rolled : null;
    var colour = rolled ? state.palette[rolled - 1] : "";
    $("draw-roll").title = "Roll a colour number from 1 to " + state.palette.length;
    $("draw-rolled-swatch").style.backgroundColor = colour;
    $("draw-rolled-swatch").classList.toggle("hidden", !rolled);
    var remaining = Number.isInteger(state.areasPerTurn) ?
      Math.max(1, state.areasPerTurn - (state.turnFillCount || 0)) : null;
    $("draw-rolled").textContent = rolled ? "Colour " + rolled +
      (remaining === null ? "" : " - up to " + remaining + (remaining === 1 ? " area" : " areas") + " this turn") : state.phase === "finished" ?
      "Picture complete!" : current.slot === state.turn ? "Roll the dice to reveal a colour" :
        "Waiting for " + state.players[state.turn].name + " to roll";
    $("draw-download").classList.toggle("hidden", state.phase !== "finished");
    var scores = $("draw-scores"), scoresKey = JSON.stringify([current.id, current.slot, state.turn,
      state.phase === "finished", state.players.map(function (player) { return [player.name, player.filled]; })]);
    if (scores._scoreKey !== scoresKey) {
      scores._scoreKey = null; scores.replaceChildren();
      state.players.forEach(function (player, slot) {
        var item = document.createElement("li");
        item.textContent = player.name + ": " + player.filled + " areas";
        item.classList.toggle("is-current", slot === state.turn && state.phase !== "finished");
        item.classList.toggle("is-own", slot === current.slot); scores.appendChild(item);
      });
      scores._scoreKey = scoresKey;
    }
    if (rolled) {
      var rollKey = current.id + ":" + state.turn + ":" + rolled;
      if (shownRoll !== rollKey) { shownRoll = rollKey; showDice(rolled); }
    } else if (shownRoll) { shownRoll = ""; hideDice(); }
    var finishedReady = state.phase === "finished" && artVersion === state.artVersion;
    $("draw-download").disabled = $("draw-completion-download").disabled = busy || !finishedReady;
    $("draw-completion-exit").disabled = busy;
    if (finishedReady && connected && completedSession !== current.id) {
      completedSession = current.id; showCompletion();
    } else if (state.phase !== "finished") {
      completedSession = "";
      if ($("draw-completion").open) $("draw-completion").close();
    }
  }
  function resetHostStudio() {
    studioCheckedSession = ""; studioSession = ""; studioOwner = "";
    var panel = $("draw-host-studio");
    panel.open = false; panel.classList.add("hidden");
    $("draw-host-studio-frame").removeAttribute("src");
    document.body.classList.remove("draw-studio-expanded");
  }
  async function updateHostStudio() {
    if (!current || !current.state.players[current.slot].host) {
      resetHostStudio(); return;
    }
    if (studioCheckedSession === current.id) return;
    var sessionId = current.id, authVersion = studioAuthVersion;
    try {
      var result = await client.from("draw_sessions").select("id,parent_id").eq("id", sessionId).maybeSingle();
      if (result.error) throw result.error;
      if (studioAuthVersion !== authVersion) return;
      if (!result.data) { resetHostStudio(); studioCheckedSession = current.id; return; }
      if (result.data.id !== current.id || typeof result.data.parent_id !== "string") throw new Error("The studio returned invalid ownership data.");
      studioCheckedSession = current.id; studioSession = current.id; studioOwner = result.data.parent_id;
      $("draw-studio-return").href = "draw-host.html?session=" + encodeURIComponent(current.id);
      $("draw-host-studio").classList.remove("hidden");
    } catch (error) {
      resetHostStudio(); console.error("Could not verify Draw studio access", error);
      status("Could not verify studio access. You can keep colouring; check your Draw Master sign-in.");
    }
  }
  function toggleHostStudio() {
    var panel = $("draw-host-studio"), frame = $("draw-host-studio-frame");
    var open = panel.open && current && studioSession === current.id && !!studioOwner;
    document.body.classList.toggle("draw-studio-expanded", !!open);
    if (open && !frame.getAttribute("src")) frame.src = "draw-host.html?session=" + encodeURIComponent(studioSession) + "&embedded=1";
  }
  function handleStudioAuth(_event, session) {
    if (!session || session.user.id !== studioOwner) { studioAuthVersion++; resetHostStudio(); }
  }
  function handleClosedDrawing(error) {
    if (!/^Drawing has ended or expired$|^Drawing link not found$|^Drawing is saved and closed$/i.test(error.message)) return false;
    connected = false; hideDice(); resetHostStudio();
    if ($("draw-completion").open) $("draw-completion").close();
    console.info("Drawing session closed", error.message);
    try {
      window.StoryBridge.clearCodePlayer(token);
      window.localStorage.removeItem("storybridge.draw-connection." + token);
    } catch (cleanupError) {
      console.error("Could not clear the closed drawing connection", cleanupError);
    }
    token = ""; current = null;
    window.location.assign("player.html?join=1");
    return true;
  }
  async function refresh() {
    if (loading || busy || !token) return;
    loading = true;
    try {
      var result = await client.rpc("draw_player_snapshot", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
      if (result.data && result.data.state && result.data.state.game === "guess") {
        window.location.assign("draw-guess-player.html"); return;
      }
      if (!valid(result.data) || (current && (current.id !== result.data.id || current.slot !== result.data.slot))) {
        throw new Error("The drawing server returned invalid player data.");
      }
      if (!current || result.data.revision >= current.revision) current = result.data;
      window.StoryBridge.updateHostIdleNotice(client, "draw", token, connection);
      if (artVersion !== current.state.artVersion) {
        connected = false; render();
        var art = await client.rpc("draw_player_art", { p_token: token, p_connection: connection });
        if (art.error) throw art.error;
        await board.load(art.data); artVersion = current.state.artVersion;
      }
      connected = true; $("draw-reconnect").classList.add("hidden");
      render(); status(current.state.lastEvent);
      await updateHostStudio();
    } catch (error) {
      if (handleClosedDrawing(error)) return;
      connected = false; render(); console.error("Drawing connection failed", error);
      status(window.StoryBridge.friendlyError(error.message) + " Check your internet and tap Reconnect. Ask your Draw Master for help if needed.");
      $("draw-reconnect").classList.remove("hidden");
    } finally { loading = false; }
  }
  async function act(action) {
    if (busy || loading || !connected || !current) return;
    busy = true; render();
    try {
      if (action.type === "roll") showDice(null);
      var result = await client.functions.invoke("draw-ai", { body: { token: token, connection: connection, revision: current.revision, action: action } });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!valid(result.data) || result.data.id !== current.id || result.data.slot !== current.slot) throw new Error("The colour action returned invalid data.");
      if (result.data.revision >= current.revision) current = result.data;
      render(); status(current.state.lastEvent);
    } catch (error) {
      hideDice();
      connected = false; console.error("Could not colour the picture", error);
      status(error.message + " Tap Reconnect to check whether your action was saved before trying again."); $("draw-reconnect").classList.remove("hidden");
    } finally { busy = false; render(); }
  }
  $("draw-roll").addEventListener("click", function () { act({ type: "roll" }); });
  $("draw-fill").addEventListener("click", function () {
    if ($("draw-fill").disabled) return;
    if (busy) { status("Please wait for the previous action."); return; }
    if (loading) { status("The picture is refreshing. Try again."); return; }
    board.fillFocused();
  });
  $("draw-dice-close").addEventListener("click", hideDice);
  $("draw-dice-overlay").addEventListener("cancel", function (event) { event.preventDefault(); hideDice(); });
  $("draw-download").addEventListener("click", downloadDrawing);
  $("draw-completion-download").addEventListener("click", downloadDrawing);
  $("draw-completion-exit").addEventListener("click", leaveDrawing);
  $("draw-completion-close").addEventListener("click", function () { $("draw-completion").close(); });
  $("draw-reconnect").addEventListener("click", function () {
    try {
      connection = window.localStorage.getItem("storybridge.draw-connection." + token) || window.StoryBridge.makeToken();
      window.localStorage.setItem("storybridge.draw-connection." + token, connection);
      refresh();
    } catch (error) { status("Allow browser storage to reconnect. " + error.message); }
  });
  $("draw-leave").addEventListener("click", leaveDrawing);
  $("draw-host-studio").addEventListener("toggle", toggleHostStudio);
  async function init() {
    client = window.StoryBridge.getClient();
    client.auth.onAuthStateChange(handleStudioAuth);
    if (window.StoryBridge.rejectPrivatePlayerLink()) { status("Join with a private code, not a token link."); return; }
    var player = window.StoryBridge.readCodePlayer(true);
    if (!player || player.mode !== "draw") { window.location.assign("player.html?join=1"); return; }
    token = player.token;
    connection = window.localStorage.getItem("storybridge.draw-connection." + token);
    if (!connection) {
      connection = window.StoryBridge.makeToken(); window.localStorage.setItem("storybridge.draw-connection." + token, connection);
    }
    await refresh();
    window.setInterval(function () { if (!document.hidden) refresh(); }, 3000);
    window.setInterval(updateTurnCountdown, 250);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { renderTurn(); refresh(); }
    });
    window.addEventListener("online", function () { if (!document.hidden) refresh(); });
    window.StoryBridge.watchSessionActivity(async function () {
      if (current && studioSession === current.id && studioOwner) {
        window.localStorage.setItem("storybridge.host-last-active", String(Date.now()));
      }
      if (!connected || !current || current.state.phase === "finished") return;
      var result = await client.rpc("draw_player_activity", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
    }, function (error) { console.error("Drawing activity failed", error); status("Could not keep the drawing active. " + error.message); });
  }
  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "draw", role: "player", getContext: function () {
      return client && token && connection && current && connected && current.state.phase !== "finished" &&
        !$("draw-host-studio").open ?
        {client: client, id: current.id, token: token, connection: connection} : null;
    }
  });
  init().catch(function (error) { console.error("Draw Master could not start", error); status(error.message); });
}());
