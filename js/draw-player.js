(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, token, connection, current = null, busy = false, loading = false, connected = false, artVersion = "";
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
  function render() {
    if (!current) return;
    var state = current.state, own = current.slot === state.turn;
    var countdown = Math.max(0, Math.ceil(((state.turnReadyAt || 0) - Date.now()) / 1000));
    board.render(state, current.slot);
    $("draw-title").textContent = state.title;
    $("draw-own-player").textContent = state.players[current.slot].name + " - " + state.players[current.slot].filled + " areas";
    $("draw-roll").disabled = busy || !connected || !own || countdown > 0 || state.phase !== "roll";
    $("draw-roll").textContent = state.rolled || "?";
    $("draw-roll").setAttribute("aria-label", "Roll a colour number from 1 to " + state.palette.length);
    $("draw-rolled").textContent = state.rolled ? "Colour " + state.rolled : state.palette.length + " colour numbers";
    $("draw-turn").textContent = state.phase === "finished" ? "Finished together!" : countdown ? "Next turn in " + countdown + "..." :
      state.players[state.turn].name + "'s turn";
    $("draw-fill").disabled = busy || !connected || !own || countdown > 0 || state.phase !== "colour" || !board.target();
    $("draw-download").classList.toggle("hidden", state.phase !== "finished");
    $("draw-palette").replaceChildren();
    state.palette.forEach(function (colour, index) {
      var swatch = document.createElement("span");
      swatch.className = "draw-swatch";
      swatch.classList.toggle("is-rolled", state.rolled === index + 1);
      swatch.classList.toggle("is-complete", !state.regions.some(function (region) { return region.colour === index + 1 && region.filledBy === null; }));
      var dot = document.createElement("span");
      dot.className = "draw-colour-dot"; dot.style.backgroundColor = colour;
      swatch.append(dot, document.createTextNode(String(index + 1))); $("draw-palette").appendChild(swatch);
    });
    $("draw-scores").replaceChildren();
    state.players.forEach(function (player, slot) {
      var item = document.createElement("li");
      item.textContent = player.name + ": " + player.filled + " areas";
      item.classList.toggle("is-current", slot === state.turn && state.phase !== "finished");
      item.classList.toggle("is-own", slot === current.slot); $("draw-scores").appendChild(item);
    });
  }
  async function refresh() {
    if (loading || busy || !token) return;
    loading = true;
    try {
      var result = await client.rpc("draw_player_snapshot", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
      if (!valid(result.data) || (current && (current.id !== result.data.id || current.slot !== result.data.slot))) {
        throw new Error("The drawing server returned invalid player data.");
      }
      if (!current || result.data.revision >= current.revision) current = result.data;
      if (artVersion !== current.state.artVersion) {
        connected = false; render();
        var art = await client.rpc("draw_player_art", { p_token: token, p_connection: connection });
        if (art.error) throw art.error;
        await board.load(art.data); artVersion = current.state.artVersion;
      }
      connected = true; $("draw-reconnect").classList.add("hidden");
      render(); status(current.state.lastEvent);
      $("draw-studio-return").classList.toggle("hidden",
        window.sessionStorage.getItem("storybridge.draw-host-player") !== current.id || !current.state.players[current.slot].host);
    } catch (error) {
      connected = false; render(); console.error("Drawing connection failed", error);
      status(window.StoryBridge.friendlyError(error.message) + " Use Reconnect, or ask your Game Master for a fresh code.");
      $("draw-reconnect").classList.remove("hidden");
    } finally { loading = false; }
  }
  async function act(action) {
    if (busy || loading || !connected || !current) return;
    busy = true; render();
    try {
      var result = await client.functions.invoke("draw-ai", { body: { token: token, connection: connection, revision: current.revision, action: action } });
      if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
      if (!valid(result.data) || result.data.id !== current.id || result.data.slot !== current.slot) throw new Error("The colour action returned invalid data.");
      if (result.data.revision >= current.revision) current = result.data;
      render(); status(current.state.lastEvent);
    } catch (error) {
      connected = false; console.error("Could not colour the picture", error);
      status(error.message + " Reconnect to check whether the action was saved."); $("draw-reconnect").classList.remove("hidden");
    } finally { busy = false; render(); }
  }
  $("draw-roll").addEventListener("click", function () { act({ type: "roll" }); });
  $("draw-fill").addEventListener("click", board.fillFocused);
  $("draw-overview").addEventListener("click", function () { board.overview(); render(); });
  $("draw-follow").addEventListener("click", function () { board.follow(); render(); });
  $("draw-download").addEventListener("click", function () { try { board.download(); } catch (error) { status(error.message); } });
  $("draw-reconnect").addEventListener("click", function () {
    try {
      connection = window.localStorage.getItem("storybridge.draw-connection." + token) || window.StoryBridge.makeToken();
      window.localStorage.setItem("storybridge.draw-connection." + token, connection);
      refresh();
    } catch (error) { status("Allow browser storage to reconnect. " + error.message); }
  });
  $("draw-leave").addEventListener("click", async function () {
    if (busy || loading || !token || !window.confirm("Leave this drawing? You will need a new code to join again.")) return;
    busy = true; render();
    try {
      var result = await client.rpc("draw_release_connection", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
      window.StoryBridge.clearCodePlayer(token); window.localStorage.removeItem("storybridge.draw-connection." + token);
      window.location.assign("story.html?join=1");
    } catch (error) { console.error("Could not leave drawing", error); status(error.message); }
    finally { busy = false; render(); }
  });
  async function init() {
    client = window.StoryBridge.getClient();
    if (window.StoryBridge.rejectPrivatePlayerLink()) { status("Join with a private code, not a token link."); return; }
    var player = window.StoryBridge.readCodePlayer(true);
    if (!player || player.mode !== "draw") { window.location.assign("story.html?join=1"); return; }
    token = player.token;
    connection = window.localStorage.getItem("storybridge.draw-connection." + token);
    if (!connection) {
      connection = window.StoryBridge.makeToken(); window.localStorage.setItem("storybridge.draw-connection." + token, connection);
    }
    await refresh();
    window.setInterval(function () { if (!document.hidden) refresh(); }, 3000);
    window.setInterval(function () { if (current && (current.state.turnReadyAt || 0) >= Date.now() - 1000) render(); }, 250);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });
    window.StoryBridge.watchSessionActivity(async function () {
      if (!connected || !current || current.state.phase === "finished") return;
      var result = await client.rpc("draw_player_activity", { p_token: token, p_connection: connection });
      if (result.error) throw result.error;
    }, function (error) { console.error("Drawing activity failed", error); status("Could not keep the drawing active. " + error.message); });
  }
  init().catch(function (error) { console.error("Draw Mode could not start", error); status(error.message); });
}());
