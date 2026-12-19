(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, user, current = null, busy = false, loading = false, artVersion = "", paletteKey = "", invitationKey = "";
  var codes = {}, draftKey = "storybridge.draw-draft", activityKey = "storybridge.host-last-active", lastWrite = 0, signingOut = false;
  var embedded = window.parent !== window && new URLSearchParams(window.location.search).get("embedded") === "1";
  function navigate(page) { (embedded ? window.parent : window).location.assign(page); }
  function message(text) {
    $("draw-message").textContent = current ? "" : text;
    $("draw-action-message").textContent = current ? text : "";
  }
  function error(value) { console.error("Draw studio request failed", value); message(window.StoryBridge.friendlyError(value.message)); }
  var board = window.StoryBridgeDrawBoard($("draw-viewport"), $("draw-canvas"), $("draw-stage-art"), null, message);
  function records(id) { return JSON.parse(window.localStorage.getItem("storybridge.draw-players." + id) || "[]"); }
  function store(id, players) { window.localStorage.setItem("storybridge.draw-players." + id, JSON.stringify(players)); }
  async function rpc(name, args) { var result = await client.rpc(name, args); if (result.error) throw result.error; return result.data; }
  async function edge(body) {
    var result = await client.functions.invoke("draw-ai", { body: body });
    if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
    return result.data;
  }
  function setBusy(value) {
    busy = value;
    document.querySelectorAll("#draw-management button").forEach(function (button) { button.disabled = value; });
    $("draw-create").disabled = value || !user; $("draw-recover").disabled = value;
    if (!value && current) render();
  }
  function playerFields() {
    var before = Array.from($("draw-player-fields").querySelectorAll('input[type="text"]')).map(function (input) { return input.value; });
    var hostChoice = $("draw-host-playing"), hostSelected = !!(hostChoice && hostChoice.checked);
    $("draw-player-fields").replaceChildren();
    for (var i = 0; i < Number($("draw-player-count").value); i++) {
      var row = document.createElement("div"), field = document.createElement("div"),
        label = document.createElement("label"), input = document.createElement("input");
      row.className = "field-grid participant-entry"; field.className = "field-grid-full";
      input.id = "draw-name-" + i; input.type = "text"; input.maxLength = 32; input.required = true; input.value = before[i] || "";
      input.autocomplete = "off"; input.placeholder = "Enter a name"; label.className = "field-label";
      label.htmlFor = input.id; label.textContent = "Player " + (i + 1) + " name";
      field.append(label, input); row.appendChild(field);
      if (i === 0) {
        var hostLabel = document.createElement("label"), checkbox = document.createElement("input");
        hostLabel.className = "game-host-player-choice"; checkbox.type = "checkbox";
        checkbox.id = "draw-host-playing"; checkbox.checked = hostSelected;
        hostLabel.append(checkbox, document.createTextNode("Player 1 is the Game Master and will play too"));
        row.appendChild(hostLabel);
      }
      $("draw-player-fields").appendChild(row);
    }
  }
  function render() {
    if (!current) return;
    $("draw-message").textContent = "";
    var state = current.state, setup = state.phase === "setup", finished = state.phase === "finished";
    $("draw-management").classList.remove("hidden"); $("draw-title").textContent = state.title;
    $("draw-stage").textContent = setup && !state.artVersion ? "Prepare the picture, then start drawing." : state.lastEvent;
    $("draw-prepare").disabled = busy || !setup;
    $("draw-start").disabled = busy || !setup || !state.artVersion;
    $("draw-skip").disabled = busy || setup || finished;
    $("draw-palette-note").textContent = !state.artVersion ? "The AI-generated palette appears automatically after preparation." :
      setup ? "AI chooses and saves harmonious colours automatically. Neighbouring areas have different numbers." : "Palette fixed for this drawing. Completed numbers are no longer rolled.";
    $("draw-download").classList.toggle("hidden", !finished);
    var host = records(current.id)[0];
    $("draw-play").classList.toggle("hidden", embedded || setup || finished || !host || !host.host);
    if (host && host.host) $("draw-play").textContent = "Play as " + state.players[0].name;
    if (state.artVersion) board.render(state, null);
    var palette = state.artVersion ? state.palette : [], key = JSON.stringify([current.id, palette]);
    if (paletteKey !== key) {
      paletteKey = key; $("draw-palette").replaceChildren();
      palette.forEach(function (colour, index) {
        var swatch = document.createElement("span"), dot = document.createElement("span");
        swatch.className = "draw-swatch"; dot.className = "draw-colour-dot"; dot.style.backgroundColor = colour;
        dot.setAttribute("aria-hidden", "true");
        swatch.append(dot, document.createTextNode(String(index + 1))); $("draw-palette").appendChild(swatch);
      });
    }
    $("draw-scores").replaceChildren();
    state.players.forEach(function (player, index) {
      var row = document.createElement("li"); row.textContent = player.name + ": " + player.filled + " areas";
      row.classList.toggle("is-current", index === state.turn && !setup && !finished); $("draw-scores").appendChild(row);
    });
    var nextKey = current.id + ":" + setup + ":" + finished;
    if (nextKey !== invitationKey) {
      invitationKey = nextKey; codes = {}; $("draw-invitations").replaceChildren();
      state.players.forEach(function (player, slot) {
        var row = document.createElement("div"), name = document.createElement("strong"), codeRow = document.createElement("div"),
          code = document.createElement("span"), button = document.createElement("button"), copy = document.createElement("button");
        row.className = "draw-invitation"; name.textContent = player.name; code.id = "draw-code-" + slot;
        codeRow.className = "join-code-row"; code.className = "join-code-value";
        var saved = records(current.id)[slot], savedCode = saved && saved.joinCode;
        if (!setup && !finished && /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(savedCode || "")) codes[slot] = savedCode;
        code.textContent = codes[slot] || "No code shown";
        if (!setup && !finished && savedCode !== undefined && !codes[slot]) {
          console.error("Could not restore saved drawing invitation");
          code.textContent = "Code unavailable. Choose New code.";
        }
        button.type = "button"; button.className = "button button-outline"; button.textContent = "New code";
        button.setAttribute("aria-label", "New code for " + player.name);
        button.setAttribute("data-slot", String(slot));
        copy.type = "button"; copy.className = "button button-outline"; copy.textContent = "Copy code";
        copy.id = "draw-copy-code-" + slot; copy.setAttribute("data-slot", String(slot));
        copy.setAttribute("aria-label", "Copy code for " + player.name);
        copy.disabled = busy || setup || finished || !codes[slot];
        copy.addEventListener("click", function () { run(function () { return copyCode(slot); }); });
        button.disabled = setup || finished || busy || !records(current.id)[slot];
        button.addEventListener("click", function () { run(function () { return createCode(slot); }); });
        codeRow.append(code, copy, button); row.append(name, codeRow); $("draw-invitations").appendChild(row);
      });
    }
    $("draw-invitations").querySelectorAll("button").forEach(function (button) {
      var slot = Number(button.getAttribute("data-slot"));
      button.disabled = busy || setup || finished || !records(current.id)[slot] ||
        (button.id === "draw-copy-code-" + slot && !codes[slot]);
    });
  }
  async function open(id) {
    var result = await client.from("draw_sessions").select("id,state,revision,concept,colour_count,audience,ended,saved_until,expires_at").eq("id", id).single();
    if (result.error) throw result.error;
    if (result.data.ended || result.data.saved_until || Date.parse(result.data.expires_at) <= Date.now()) {
      current = null; $("draw-management").classList.add("hidden"); $("draw-settings").open = true; await list();
      message("This drawing is no longer active. Choose another drawing or create a new one."); return;
    }
    var changed = !current || current.id !== id;
    if (changed) $("draw-action-message").textContent = "";
    if (changed || artVersion !== (result.data.state.artVersion || "")) { board.clear(); artVersion = ""; }
    current = result.data; render();
    if (changed) {
      $("draw-concept").value = current.concept; $("draw-colour-count").value = current.colour_count;
      $("draw-settings").open = false;
    }
    if (current.state.artVersion && artVersion !== current.state.artVersion) {
      var artwork = await client.from("draw_sessions").select("art").eq("id", id).single();
      if (artwork.error) throw artwork.error;
      await board.load(artwork.data.art); artVersion = current.state.artVersion; render();
    }
    var checkin = await rpc("draw_checkin", { p_session_id: id });
    $("draw-checkin").textContent = checkin.map(function (player) {
      return current.state.players[player.slot].name + ": " + (player.connected ? "connected" : "not connected");
    }).join(" | ");
  }
  async function list() {
    var result = await client.from("draw_sessions").select("id,state,ended,saved_until,expires_at").eq("ended", false).order("created_at", { ascending: false });
    if (result.error) throw result.error;
    $("draw-sessions").replaceChildren();
    result.data.filter(function (item) { return Date.parse(item.saved_until || item.expires_at) > Date.now(); }).forEach(function (item) {
      var row = document.createElement("li"), info = document.createElement("div"), title = document.createElement("strong"),
        meta = document.createElement("span"), actions = document.createElement("div"),
        openButton = document.createElement("button"), end = document.createElement("button");
      row.className = "active-session-item"; info.className = "draw-session-info"; actions.className = "active-session-actions";
      title.textContent = item.state.title;
      meta.textContent = item.saved_until ? "Saved until " + new Date(item.saved_until).toLocaleDateString() : "Active";
      info.append(title, meta);
      openButton.className = end.className = "button button-outline"; openButton.type = end.type = "button";
      openButton.textContent = item.saved_until ? "Reactivate" : "Open";
      openButton.addEventListener("click", function () { run(async function () {
        if (item.saved_until) {
          if (!window.confirm("Reactivate with new player codes? Your picture and turn progress will be preserved.")) return;
          var result = await rpc("draw_host_action", { p_session_id: item.id, p_action: "reactivate" });
          if (!result || result.session_id !== item.id || !Array.isArray(result.players) ||
            result.players.some(function (player, slot) { return player.slot !== slot || !/^[a-f0-9]{64}$/.test(player.token); })) {
            throw new Error("Reactivated credentials were invalid. End this drawing before trying again.");
          }
          try { store(item.id, result.players); } catch (storageError) {
            await rpc("draw_host_action", { p_session_id: item.id, p_action: "save" });
            throw new Error("Allow browser storage. The drawing was saved and closed again because new credentials could not be stored.");
          }
          invitationKey = "";
        }
        await open(item.id); await list();
      }); });
      end.textContent = "End"; end.addEventListener("click", function () { run(function () { return manage("end", item.id); }); });
      actions.append(openButton, end); row.append(info, actions); $("draw-sessions").appendChild(row);
    });
  }
  async function restoreDrawing() {
    var query = new URLSearchParams(window.location.search), id = query.get("session");
    if (!id) return;
    await open(id);
    query.delete("session");
    window.history.replaceState(null, "", "draw-host.html" + (query.toString() ? "?" + query.toString() : "") + (window.location.hash || ""));
    if (current) $("draw-management").scrollIntoView({ block: "start" });
    else message("This drawing is no longer active. Choose another drawing or create a new one.");
  }
  async function run(action) { if (busy || loading) return; setBusy(true); try { await action(); } catch (value) { error(value); } finally { setBusy(false); } }
  async function createCode(slot) {
    var player = records(current.id)[slot]; if (!player) throw new Error("Player credentials are not available in this browser. Open the browser that created this drawing.");
    var code = window.StoryBridge.makeJoinCode(), encrypted = await window.StoryBridge.encryptJoinToken(code, player.token);
    await rpc("draw_create_join_code", { p_session_id: current.id, p_slot: slot,
      p_token_hash: await window.StoryBridge.hashToken(player.token), p_code_hash: await window.StoryBridge.hashToken(code),
      p_encrypted_token: encrypted.encryptedToken, p_token_iv: encrypted.iv });
    codes[slot] = code.slice(0, 5) + "-" + code.slice(5);
    $("draw-code-" + slot).textContent = codes[slot];
    message("Share this one-use code privately with " + player.name + ".");
    try {
      var players = records(current.id);
      if (!players[slot] || players[slot].token !== player.token) throw new Error("The saved player credentials changed.");
      players[slot].joinCode = codes[slot]; store(current.id, players);
    } catch (storageError) {
      console.error("Could not save drawing invitation", storageError);
      message("The code was created but could not be saved in this browser. Copy it before leaving.");
    }
  }
  async function copyCode(slot) {
    if (!codes[slot]) throw new Error("Create a private code before copying it.");
    try { await navigator.clipboard.writeText(codes[slot]); }
    catch (copyError) {
      console.error("Could not copy drawing code", copyError);
      message("Copy wasn't available. Select and copy the displayed code."); return;
    }
    message("Code copied. Share it privately with " + current.state.players[slot].name + ".");
  }
  async function playAsHost() {
    var player = records(current.id)[0];
    if (!player || !player.host) throw new Error("The host player is not available in this browser.");
    window.sessionStorage.setItem("storybridge.draw-host-player", current.id);
    var saved = window.StoryBridge.readCodePlayer(false);
    if (saved && saved.mode === "draw" && saved.token === player.token) {
      window.sessionStorage.removeItem("storybridge.host-join-code");
      window.StoryBridge.activateCodePlayer(saved);
      navigate("draw-player.html"); return;
    }
    if (!codes[0]) await createCode(0);
    window.sessionStorage.setItem("storybridge.host-join-code", codes[0]);
    navigate("story.html?join=1");
  }
  async function prepare() {
    if (!current || current.state.phase !== "setup") return;
    $("draw-prepare").textContent = "Preparing picture...";
    $("draw-prepare").setAttribute("aria-busy", "true");
    var result, stored = false;
    try {
      message("AI is preparing a detailed drawing and palette. This can take a couple of minutes...");
      result = await edge({ action: "generate", sessionId: current.id, concept: $("draw-concept").value });
      var image = new Image();
      await new Promise(function (resolve, reject) {
        image.onload = resolve; image.onerror = function () { reject(new Error("The generated image could not be opened.")); };
        image.src = "data:image/jpeg;base64," + result.image;
      });
      var canvas = document.createElement("canvas"); canvas.width = 1024; canvas.height = 1024;
      var context = canvas.getContext("2d"); if (!context) throw new Error("This browser cannot prepare colouring areas.");
      context.drawImage(image, 0, 0, 1024, 1024);
      message("Finding enclosed areas and placing colour numbers...");
      var art = window.StoryBridgeDrawArt.segment(context.getImageData(0, 0, 1024, 1024).data, 1024, 1024, current.colour_count);
      var colouring = await import("./draw-colours.mjs?v=object-colours1");
      colouring.assignColours(art, current.colour_count);
      art.image = result.image;
      message("AI is matching colours to the sky, plants and objects, then saving the picture...");
      await edge({ action: "store", sessionId: current.id, generation: result.generation, title: result.title,
        palette: result.palette, art: art, reviewColours: true });
      stored = true;
      await open(current.id); await list(); message(art.regions.length + " numbered areas prepared. Review the palette, then start.");
    } catch (value) {
      if (result && !stored) {
        try { await edge({ action: "cancel", sessionId: current.id, generation: result.generation }); }
        catch (cleanupError) {
          console.error("Could not clear failed drawing preparation", cleanupError);
          throw new Error(value.message + " The failed preparation could not be cleared. Refresh before trying again.");
        }
      }
      throw value;
    } finally {
      $("draw-prepare").textContent = "Prepare picture";
      $("draw-prepare").setAttribute("aria-busy", "false");
    }
  }
  async function manage(action, id) {
    id = id || current.id;
    var prompt = action === "end" ? "End and discard this drawing for everyone?" : "Skip the current player's turn without colouring their remaining areas?";
    if (!window.confirm(prompt)) return;
    await rpc("draw_host_action", { p_session_id: id, p_action: action });
    if (action === "end") {
      if (current && current.id === id) {
        current = null; $("draw-management").classList.add("hidden"); $("draw-settings").open = true;
      }
      window.localStorage.removeItem("storybridge.draw-players." + id);
      message("Drawing ended.");
    } else await open(id);
    await list();
  }
  async function create(draft) {
    store(draft.id, draft.players);
    await rpc("draw_create", { p_session_id: draft.id, p_concept: draft.concept, p_audience: draft.audience,
      p_colour_count: draft.count, p_players: await Promise.all(draft.players.map(async function (player) {
        return { name: player.name, host: player.host, token_hash: await window.StoryBridge.hashToken(player.token) };
      })) });
    window.localStorage.removeItem(draftKey); $("draw-recover").classList.add("hidden"); $("draw-discard-draft").classList.add("hidden");
    await open(draft.id); await list(); message("Drawing created. Choose Prepare picture.");
  }
  $("draw-create-form").addEventListener("submit", function (event) {
    event.preventDefault(); run(async function () {
      if (window.localStorage.getItem(draftKey)) throw new Error("Recover the previous creation before creating another drawing.");
      if (current && !window.confirm("Creating a drawing ends your current active Draw Mode session. Continue?")) return;
      var draft = { id: window.crypto.randomUUID(), concept: $("draw-concept").value.trim(), audience: $("draw-audience").value,
        count: Number($("draw-colour-count").value), players: Array.from($("draw-player-fields").querySelectorAll('input[type="text"]')).map(function (input, slot) {
          return { slot: slot, name: input.value.trim(), token: window.StoryBridge.makeToken(), host: slot === 0 && $("draw-host-playing").checked };
        }) };
      if (!draft.concept || draft.concept.length > 400 || !Number.isInteger(draft.count) || draft.count < 4 || draft.count > 30 ||
          draft.players.some(function (player) { return !player.name || player.name.length > 32; }) ||
          new Set(draft.players.map(function (player) { return player.name.toLowerCase(); })).size !== draft.players.length) {
        throw new Error("Enter a picture idea, 4-30 colours and different names for every player.");
      }
      window.localStorage.setItem(draftKey, JSON.stringify(draft)); $("draw-recover").classList.remove("hidden"); $("draw-discard-draft").classList.remove("hidden"); await create(draft);
    });
  });
  $("draw-recover").addEventListener("click", function () { run(async function () {
    var raw = window.localStorage.getItem(draftKey); if (!raw) throw new Error("No creation to recover.");
    await create(JSON.parse(raw));
  }); });
  $("draw-discard-draft").addEventListener("click", function () { run(async function () {
    if (!window.confirm("Discard pending creation details? If the session was created, you can still open it in the active drawings list.")) return;
    window.localStorage.removeItem(draftKey);
    $("draw-recover").classList.add("hidden"); $("draw-discard-draft").classList.add("hidden"); await list();
    message("Pending creation details discarded.");
  }); });
  $("draw-player-count").addEventListener("change", playerFields);
  $("draw-prepare").addEventListener("click", function () { run(prepare); });
  $("draw-start").addEventListener("click", function () { run(async function () {
    await rpc("draw_host_action", { p_session_id: current.id, p_action: "start" }); await open(current.id);
    for (var slot = 0; slot < current.state.players.length; slot++) await createCode(slot);
    await list(); message("Drawing started with shuffled turns. Share the private player codes.");
  }); });
  ["skip", "end"].forEach(function (action) { $("draw-" + action).addEventListener("click", function () { run(function () { return manage(action); }); }); });
  $("draw-overview").addEventListener("click", board.overview); $("draw-follow").addEventListener("click", board.follow);
  $("draw-download").addEventListener("click", function () { try { board.download(); } catch (value) { error(value); } });
  $("draw-play").addEventListener("click", function () { run(playAsHost); });
  function touch() {
    if (Date.now() - lastWrite >= 15000) { window.localStorage.setItem(activityKey, String(Date.now())); lastWrite = Date.now(); }
  }
  async function signOut(timedOut) {
    if (signingOut) return; signingOut = true;
    var result = await client.auth.signOut();
    if (result.error) { signingOut = false; throw result.error; }
    window.localStorage.removeItem(activityKey);
    if (timedOut) window.localStorage.setItem("storybridge.host-timed-out", "1");
    navigate("host.html");
  }
  $("draw-sign-out").addEventListener("click", function () { run(function () { return signOut(false); }); });
  $("draw-return").addEventListener("click", function () { run(async function () {
    var active = await window.StoryBridge.activeModeSessions(client, "draw", user.id);
    if (active.length && !window.confirm("Returning to mode selection ends and discards your active drawing. Continue?")) return;
    for (var session of active) await rpc("draw_host_action", { p_session_id: session.id, p_action: "end" });
    navigate("host.html");
  }); });
  async function init() {
    document.body.classList.toggle("draw-embedded-studio", embedded);
    playerFields(); client = window.StoryBridge.getClient();
    var auth = await client.auth.getSession(); if (auth.error) throw auth.error;
    if (!auth.data.session) { navigate("host.html"); return; } user = auth.data.session.user;
    var last = Number(window.localStorage.getItem(activityKey));
    if (last && Date.now() - last > 15 * 60 * 1000) { await signOut(true); return; }
    touch();
    client.auth.onAuthStateChange(function (_event, session) { if (!session || session.user.id !== user.id) navigate("host.html"); });
    document.addEventListener("pointerdown", touch, { passive: true }); document.addEventListener("keydown", touch);
    $("draw-create").disabled = false;
    $("draw-recover").classList.toggle("hidden", !window.localStorage.getItem(draftKey));
    $("draw-discard-draft").classList.toggle("hidden", !window.localStorage.getItem(draftKey));
    await list(); message("Choose settings for your collaborative colouring picture."); await restoreDrawing();
    window.setInterval(async function () {
      var last = Number(window.localStorage.getItem(activityKey));
      if (last && Date.now() - last > 15 * 60 * 1000) { signOut(true).catch(error); return; }
      if (busy || loading || document.hidden || !current) return;
      loading = true; try { await open(current.id); } catch (value) { error(value); } finally { loading = false; }
    }, 3000);
    window.StoryBridge.watchSessionActivity(async function () {
      if (!current || current.state.phase === "finished") return;
      await rpc("draw_host_activity", { p_session_id: current.id });
    }, error);
  }
  init().catch(error);
}());
