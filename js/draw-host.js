(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, user, current = null, busy = false, loading = false, artVersion = "", paletteKey = "", invitationKey = "";
  var codes = {}, draftKey = "storybridge.draw-draft", activityKey = "storybridge.host-last-active", lastWrite = 0, signingOut = false, lastIdleCheck = 0;
  var drawOptions;
  var customColours = [], paletteDraft = [], selectedColour = 0;
  var ideaReview = null, previewing = false, preparationStatus = null;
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
  function selectTheme(id) {
    $("draw-theme").value = id;
    $("draw-concept").readOnly = false;
    if (id !== "custom") $("draw-concept").value = drawOptions.drawingIdea("", id);
    updateConceptCount();
  }
  function updateIdeaTheme() {
    var id = $("draw-theme").value;
    if (id !== "custom" && $("draw-concept").value.trim() !== drawOptions.drawingIdea("", id)) $("draw-theme").value = "custom";
  }
  function customPaletteColours(count) {
    if (!Number.isInteger(count) || count < 4 || count > 30) throw new Error("Choose 4 to 30 palette colours.");
    var colours = customColours.slice(0, count);
    drawOptions.colourGrid.forEach(function (colour) {
      if (colours.length < count && colours.indexOf(colour) === -1) colours.push(colour);
    });
    return drawOptions.paletteColours(colours);
  }
  function readSceneSettings() {
    updateIdeaTheme();
    var id = $("draw-palette-choice").value;
    return drawOptions.normaliseDrawSettings({ themeId: $("draw-theme").value, complexity: $("draw-complexity").value,
      mood: $("draw-mood").value, paletteId: id, colours: id === "custom" ? customPaletteColours(Number($("draw-colour-count").value)) :
        id === "ai" ? [] : drawOptions.presetColours(id, Number($("draw-colour-count").value)) });
  }
  function restoreSceneSettings(value, concept) {
    var settings = drawOptions.normaliseDrawSettings(value || {});
    if (typeof concept === "string") $("draw-concept").value = concept;
    selectTheme(settings.themeId);
    if (settings.subject || settings.setting) {
      $("draw-concept").value = drawOptions.sceneIdea($("draw-concept").value, Object.assign({}, settings, { mood: "" }));
      $("draw-theme").value = "custom";
    }
    updateConceptCount();
    $("draw-complexity").value = settings.complexity; $("draw-mood").value = settings.mood;
    if (settings.paletteId === "custom") customColours = settings.colours.slice();
    if (settings.colours.length) $("draw-colour-count").value = settings.colours.length;
    $("draw-palette-choice").value = settings.paletteId; updatePaletteChoice();
    updateComplexityNote();
  }
  function updatePaletteChoice() {
    var id = $("draw-palette-choice").value, count = Number($("draw-colour-count").value);
    $("draw-colour-count").readOnly = false;
    $("draw-colour-count-note").textContent = id === "custom" ?
      "Choose any count from 4 to 30. Custom palette shows that many slots; reducing the count keeps your extra colours for later." :
      "Choose any count from 4 to 30. Preset palettes adapt to your count.";
    if (!Number.isInteger(count) || count < 4 || count > 30) {
      $("draw-palette-preview").replaceChildren();
      $("draw-palette-choice-note").textContent = "Choose 4 to 30 whole colours to preview this palette.";
      updateComplexityNote(); return;
    }
    var settings = drawOptions.normaliseDrawSettings({ paletteId: id, colours: id === "custom" ? customPaletteColours(count) :
      id === "ai" ? [] : drawOptions.presetColours(id, count) });
    $("draw-palette-preview").replaceChildren();
    settings.colours.forEach(function (colour, index) {
      var swatch = document.createElement("span"), dot = document.createElement("span");
      swatch.className = "draw-swatch"; dot.className = "draw-colour-dot"; dot.style.backgroundColor = colour;
      swatch.setAttribute("aria-label", "Colour " + (index + 1) + ": " + drawOptions.colourDescription(colour));
      swatch.append(dot, document.createTextNode(String(index + 1))); $("draw-palette-preview").appendChild(swatch);
    });
    $("draw-palette-choice-note").textContent = id === "ai" ?
      "AI chooses object-appropriate colours using your colour count." :
      settings.colours.length + " colours selected. " + (id === "custom" ? "" :
        "Smaller counts select from the preset; larger counts add lighter and darker shades. ") +
        "AI matches objects to these exact colours. Choose colours suited to your scene; matches may be approximate.";
    updateComplexityNote();
  }
  function selectDraftColour(index) {
    selectedColour = index;
    $("draw-custom-colours").querySelectorAll("button").forEach(function (button, slot) {
      button.setAttribute("aria-pressed", String(slot === index));
      button.setAttribute("aria-label", "Colour " + (slot + 1) + ": " + drawOptions.colourDescription(paletteDraft[slot]));
      button.querySelector(".draw-colour-dot").style.backgroundColor = paletteDraft[slot];
    });
    $("draw-custom-selection").textContent = "Choose a shade for Colour " + (index + 1) + " from the 255-colour grid.";
    $("draw-custom-colour-grid").querySelectorAll("button").forEach(function (button) {
      button.setAttribute("aria-pressed", String(button.dataset.colour === paletteDraft[index]));
    });
  }
  function renderPaletteDraft() {
    $("draw-custom-colours").replaceChildren();
    paletteDraft.forEach(function (colour, index) {
      var button = document.createElement("button"), dot = document.createElement("span");
      button.type = "button"; button.className = "draw-swatch"; dot.className = "draw-colour-dot";
      button.append(dot, document.createTextNode(String(index + 1)));
      button.addEventListener("click", function () { selectDraftColour(index); });
      $("draw-custom-colours").appendChild(button);
    });
    selectDraftColour(Math.min(selectedColour, paletteDraft.length - 1));
  }
  function renderColourGrid() {
    $("draw-custom-colour-grid").replaceChildren();
    drawOptions.colourGrid.forEach(function (colour) {
      var button = document.createElement("button");
      button.type = "button"; button.className = "draw-colour-option"; button.dataset.colour = colour;
      button.style.backgroundColor = colour; button.setAttribute("aria-label", drawOptions.colourDescription(colour));
      button.addEventListener("click", function () {
        paletteDraft[selectedColour] = colour; $("draw-custom-palette-message").textContent = "";
        selectDraftColour(selectedColour);
      });
      $("draw-custom-colour-grid").appendChild(button);
    });
  }
  function openCustomPalette() {
    var preset = drawOptions.palettePresets.find(function (value) { return value.id === $("draw-palette-choice").value; });
    paletteDraft = preset ? drawOptions.presetColours(preset.id, Number($("draw-colour-count").value)) :
      customPaletteColours(Number($("draw-colour-count").value));
    selectedColour = 0;
    $("draw-custom-palette-message").textContent = ""; renderPaletteDraft(); $("draw-custom-palette").showModal();
  }
  function updateComplexityNote() {
    $("draw-complexity-note").textContent = $("draw-complexity").value === "simple" && Number($("draw-colour-count").value) > 16 ?
      "Simple keeps larger shapes, but many colours still require many areas. Fewer colours usually suit simpler pictures." :
      "Complexity does not change your colour count. AI detail can vary; failed preparations are not automatically regenerated.";
  }
  function renderDurationPlan() {
    var state = current && current.state, prepared = !!(state && state.artVersion);
    $("draw-duration-plan").classList.toggle("hidden", !prepared);
    if (!prepared) return;
    var count = $("draw-area-count"), estimate = $("draw-duration-estimate");
    if (!Array.isArray(state.regions) || !state.regions.length ||
        state.regions.some(function (region) { return !region || !Object.prototype.hasOwnProperty.call(region, "filledBy"); })) {
      count.textContent = "Area count unavailable. Refresh the drawing.";
      estimate.textContent = "";
      return;
    }
    var total = state.regions.length, remaining = state.regions.filter(function (region) { return region.filledBy === null; }).length;
    var countText = total + " numbered " + (total === 1 ? "area" : "areas") + "; " + remaining + " remaining.";
    var input = $("draw-area-seconds").value;
    var seconds = Number(input);
    var minutes = Math.ceil(remaining * seconds / 6) / 10;
    var estimateText = remaining === 0 ? "Picture complete." :
      !/^\d+$/.test(input) || !Number.isInteger(seconds) || seconds < 1 || seconds > 300 ?
        "Enter a whole number from 1 to 300 seconds per area for an estimate." :
        "Estimated remaining play time: about " + minutes + (minutes === 1 ? " minute." : " minutes.");
    if (count.textContent !== countText) count.textContent = countText;
    if (estimate.textContent !== estimateText) estimate.textContent = estimateText;
  }
  function setBusy(value) {
    busy = value;
    document.querySelectorAll("#draw-management button").forEach(function (button) { button.disabled = value; });
    $("draw-turn-limit").disabled = value || !current || current.state.phase === "finished";
    $("draw-create").disabled = value || !user; $("draw-recover").disabled = value;
    if (!value && current) render();
    else if (current) renderDrawNextStep();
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
        hostLabel.append(checkbox, document.createTextNode("Player 1 is the Draw Master and will play too"));
        row.appendChild(hostLabel);
      }
      $("draw-player-fields").appendChild(row);
    }
  }
  function drawNextStep(state, options) {
    if (state.phase === "finished") return "Download the finished picture if you want to keep it, before ending the session.";
    if (options.busy) return "Wait for the current action to finish and check its status.";
    if (state.phase === "setup") {
      if (!options.preparation) return "Wait while picture preparation is checked, or follow any error message.";
      if (options.preparation.stage === "ready") return "Choose Resume preparation to reuse the generated picture, or discard it.";
      if (options.preparation.stage !== "none") return "Wait for picture generation or review to finish; check preparation status below.";
      if (!state.artVersion) return "Choose Prepare picture to create the drawing.";
      if (options.loadedVersion !== state.artVersion) return "Wait for the picture to load and follow any error message.";
      return "Review the picture and palette, then choose Start drawing.";
    }
    var name = state.players[state.turn].name;
    if (state.phase === "roll") return "Share private codes if needed. " + name + " can roll when ready.";
    if (state.phase === "colour") return "Share private codes if needed. " + name + " can fill the highlighted areas.";
    return "Check the drawing status and player check-in before continuing.";
  }
  function renderDrawNextStep() {
    if (!current) return;
    var text = drawNextStep(current.state, { busy: busy, preparation: preparationStatus, loadedVersion: artVersion });
    if ($("draw-next-step").textContent !== text) $("draw-next-step").textContent = text;
  }
  function render() {
    if (!current) return;
    $("draw-message").textContent = "";
    var state = current.state, setup = state.phase === "setup", finished = state.phase === "finished";
    $("draw-management").classList.remove("hidden"); $("draw-title").textContent = state.title;
    $("draw-stage").textContent = setup && !state.artVersion ? "Prepare the picture, then start drawing." : state.lastEvent;
    renderDrawNextStep();
    var pending = setup && (!preparationStatus || preparationStatus.stage !== "none");
    $("draw-prepare").disabled = busy || !setup || pending;
    $("draw-start").disabled = busy || !setup || !state.artVersion || pending;
    $("draw-skip").disabled = busy || setup || finished;
    $("draw-save").disabled = busy || finished || pending;
    var stage = preparationStatus && preparationStatus.stage, activePreparation = setup && stage && stage !== "none";
    $("draw-resume-preparation").classList.toggle("hidden", !setup || stage !== "ready");
    $("draw-resume-preparation").disabled = busy || !setup || stage !== "ready";
    $("draw-discard-preparation").classList.toggle("hidden", !activePreparation);
    $("draw-discard-preparation").disabled = busy || !activePreparation;
    var preparationNote = !setup ? "" : !preparationStatus ? "Checking picture preparation..." :
      stage === "ready" ? "A generated image is available until " + new Date(preparationStatus.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
        ". Resume it without generating another image, or discard it." :
      stage === "generating" ? "Picture generation is in progress. Discard only if you no longer want to wait." :
      stage === "reviewing" ? "The picture is being reviewed. Wait for it to finish before retrying." : "";
    if ($("draw-preparation-status").textContent !== preparationNote) $("draw-preparation-status").textContent = preparationNote;
    $("draw-turn-limit").disabled = busy || finished;
    $("draw-turn-limit").value = state.areasPerTurn == null ? "all" : String(state.areasPerTurn);
    renderDurationPlan();
    var review = $("draw-idea-review");
    review.replaceChildren();
    if (state.artVersion) {
      var reviewMessage = document.createElement("p");
      reviewMessage.textContent = !ideaReview ? "Idea check unavailable for this picture. Review it yourself before starting." :
        ideaReview.decision === "matched" ? "AI idea check: the important visible details appear to be present." :
        ideaReview.decision === "missing" ? "AI idea check: these requested details may be missing:" :
        "AI idea check: the picture could not be confidently compared with the idea.";
      review.appendChild(reviewMessage);
      if (ideaReview && ideaReview.decision === "missing" && Array.isArray(ideaReview.missing)) {
        var details = document.createElement("ul");
        ideaReview.missing.forEach(function (detail) {
          var item = document.createElement("li"); item.textContent = detail; details.appendChild(item);
        });
        review.appendChild(details);
      }
      var reminder = document.createElement("p");
      reminder.textContent = "AI can make mistakes. Check the picture yourself; you can still start.";
      review.appendChild(reminder);
    }
    var previewButton = $("draw-colour-preview");
    previewButton.classList.toggle("hidden", !state.artVersion);
    previewButton.disabled = busy || artVersion !== state.artVersion;
    previewButton.setAttribute("aria-pressed", String(previewing));
    previewButton.textContent = previewing ? "Show actual progress" : "Show full-colour preview";
    $("draw-palette-note").textContent = !state.artVersion ? "Your prepared palette appears here after preparation." :
      setup ? "Your chosen palette is saved automatically; AI maps colours to objects. Neighbouring areas have different numbers." : "Palette fixed for this drawing. Completed numbers are no longer rolled.";
    $("draw-download").classList.toggle("hidden", !finished);
    // Use one storage snapshot throughout this synchronous render.
    var savedPlayers = records(current.id), host = savedPlayers[0];
    $("draw-play").classList.toggle("hidden", embedded || setup || finished || !host || !host.host);
    if (host && host.host) $("draw-play").textContent = "Play As " + state.players[0].name;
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
      $("draw-invitations").setAttribute("data-expected-count", String(state.players.length));
      state.players.forEach(function (player, slot) {
        var row = document.createElement("div"), name = document.createElement("strong"), codeRow = document.createElement("div"),
          code = document.createElement("span"), button = document.createElement("button"), copy = document.createElement("button");
        row.className = "draw-invitation"; name.textContent = player.name; code.id = "draw-code-" + slot;
        codeRow.className = "join-code-row"; code.className = "join-code-value";
        var saved = savedPlayers[slot], savedCode = saved && saved.joinCode;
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
        button.disabled = setup || finished || busy || !savedPlayers[slot];
        button.addEventListener("click", function () { run(function () { return createCode(slot); }); });
        codeRow.append(code, copy, button); row.append(name, codeRow); $("draw-invitations").appendChild(row);
      });
    }
    $("draw-invitations").querySelectorAll("button").forEach(function (button) {
      var slot = Number(button.getAttribute("data-slot"));
      button.disabled = busy || setup || finished || !savedPlayers[slot] ||
        (button.id === "draw-copy-code-" + slot && !codes[slot]);
    });
  }
  async function open(id) {
    var result = await client.from("draw_sessions").select("id,state,revision,concept,colour_count,audience,ended,saved_until,expires_at").eq("id", id).single();
    if (result.error) throw result.error;
    if (result.data.state.game === "guess") {
      navigate("draw-guess-host.html?session=" + encodeURIComponent(id)); return;
    }
    if (result.data.ended || result.data.saved_until || Date.parse(result.data.expires_at) <= Date.now()) {
      current = null; $("draw-management").classList.add("hidden"); $("draw-settings").open = true; await list();
      message("This drawing is no longer active. Choose another drawing or create a new one."); return;
    }
    var changed = !current || current.id !== id;
    if (changed) $("draw-action-message").textContent = "";
    if (changed || artVersion !== (result.data.state.artVersion || "")) {
      board.clear(); artVersion = ""; ideaReview = null; previewing = false;
    }
    if (changed) preparationStatus = null;
    current = result.data; render();
    if (current.state.phase === "setup") await refreshPreparationStatus(id);
    else { preparationStatus = { stage: "none" }; render(); }
    if (changed) {
      $("draw-concept").value = current.concept; $("draw-colour-count").value = current.colour_count;
      restoreSceneSettings(current.state.drawSettings, current.concept);
      $("draw-audience").value = current.audience;
      $("draw-settings").open = false;
    }
    if (current.state.artVersion && artVersion !== current.state.artVersion) {
      var artwork = await client.from("draw_sessions").select("art").eq("id", id).single();
      if (artwork.error) throw artwork.error;
      await board.load(artwork.data.art); ideaReview = artwork.data.art.ideaReview || null;
      artVersion = current.state.artVersion; render();
    }
    var checkin = await rpc("draw_checkin", { p_session_id: id });
    $("draw-checkin").textContent = checkin.map(function (player) {
      return current.state.players[player.slot].name + ": " + (player.connected ? "connected" : "not connected");
    }).join(" | ");
  }
  async function refreshPreparationStatus(id) {
    try {
      var status = await rpc("draw_preparation_status", { p_session_id: id });
      if (!status || !["none", "generating", "ready", "reviewing"].includes(status.stage) ||
          (status.stage !== "none" && (typeof status.generation !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(status.generation) || !Number.isFinite(Date.parse(status.expiresAt))))) {
        throw new Error("The picture preparation status was invalid.");
      }
      if (current && current.id === id) { preparationStatus = status; render(); }
    } catch (value) {
      if (current && current.id === id) { preparationStatus = null; render(); }
      throw value;
    }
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
        if (item.state.game === "guess") { navigate("draw-guess-host.html?session=" + encodeURIComponent(item.id)); return; }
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
    var playerTab = window.StoryBridge.openHostPlayerTab();
    try {
      window.sessionStorage.setItem("storybridge.draw-host-player", current.id);
      var saved = window.StoryBridge.readCodePlayer(false);
      if (saved && saved.mode === "draw" && saved.token === player.token) {
        window.sessionStorage.removeItem("storybridge.host-join-code");
        window.StoryBridge.activateCodePlayer(saved);
        playerTab.navigate("draw-player.html"); return;
      }
      if (!codes[0]) await createCode(0);
      window.sessionStorage.setItem("storybridge.host-join-code", codes[0]);
      playerTab.navigate("player.html?join=1");
    } catch (value) { playerTab.close(); throw value; }
  }
  async function prepare(resume) {
    if (!current || current.state.phase !== "setup") return;
    $("draw-prepare").textContent = "Preparing picture...";
    $("draw-prepare").setAttribute("aria-busy", "true");
    var result, id = current.id, previousArt = current.state.artVersion, storeAttempted = false;
    try {
      if (resume === true) {
        if (!preparationStatus || preparationStatus.stage !== "ready") throw new Error("No recoverable picture is available.");
        message("Resuming the generated picture without making another image...");
        result = await rpc("draw_recover_preparation", { p_session_id: id, p_generation: preparationStatus.generation });
      } else {
        message("AI is preparing a detailed drawing and palette. This can take a couple of minutes...");
        result = await edge({ action: "generate", sessionId: id, concept: $("draw-concept").value,
          settings: readSceneSettings() });
      }
      var image = new Image();
      await new Promise(function (resolve, reject) {
        image.onload = resolve; image.onerror = function () { reject(new Error("The generated image could not be opened.")); };
        image.src = "data:image/jpeg;base64," + result.image;
      });
      var canvas = document.createElement("canvas"); canvas.width = 1024; canvas.height = 1024;
      var context = canvas.getContext("2d"); if (!context) throw new Error("This browser cannot prepare colouring areas.");
      context.drawImage(image, 0, 0, 1024, 1024);
      message("Finding enclosed areas and placing colour numbers...");
      var count = result.palette && result.palette.length;
      var art = window.StoryBridgeDrawArt.segment(context.getImageData(0, 0, 1024, 1024).data, 1024, 1024, count);
      var colouring = await import("./draw-colours.mjs?v=neighbours2");
      colouring.assignColours(art, count);
      art.image = result.image;
      message("AI is matching colours to the sky, plants and objects, then saving the picture...");
      storeAttempted = true;
      await edge({ action: "store", sessionId: id, generation: result.generation, title: result.title,
        palette: result.palette, art: art, reviewColours: true });
      await open(id); await list(); message(art.regions.length + " numbered areas prepared. Review the palette, then start.");
    } catch (value) {
      try {
        if (storeAttempted) await open(id);
        else await refreshPreparationStatus(id);
      }
      catch (statusError) {
        console.error("Could not check picture preparation", statusError);
        throw new Error(value.message + " Could not check the preparation. Refresh before trying again.");
      }
      if (storeAttempted && current && current.id === id && current.state.artVersion &&
          current.state.artVersion !== previousArt) {
        message("The picture was saved despite the interruption. Review it before starting.");
        return;
      }
      if (preparationStatus && preparationStatus.stage === "ready") throw new Error(value.message +
        " The image is still available: resume it, try another host device, or discard it before preparing a new one.");
      if (preparationStatus && preparationStatus.stage === "reviewing") throw new Error(value.message +
        " The review may still be running. Wait and refresh before taking another action.");
      throw value;
    } finally {
      $("draw-prepare").textContent = "Prepare picture";
      $("draw-prepare").setAttribute("aria-busy", "false");
    }
  }
  async function manage(action, id, confirmed) {
    id = id || current.id;
    var prompt = action === "end" ? "End and discard this drawing for everyone?" : action === "save" ?
      "Save and close this drawing for eight days? Players will disconnect and need new codes when it is reopened." :
      "Skip the current player's turn without colouring their remaining areas?";
    if (!confirmed && !window.confirm(prompt)) return;
    if (action === "save") await rpc("draw_save_close", { p_session_id: id });
    else await rpc("draw_host_action", { p_session_id: id, p_action: action });
    if (action === "end" || action === "save") {
      if (current && current.id === id) {
        current = null; $("draw-management").classList.add("hidden"); $("draw-settings").open = true;
      }
      window.localStorage.removeItem("storybridge.draw-players." + id);
      message(action === "save" ? "Drawing saved and closed for eight days." : "Drawing ended.");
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
    await open(draft.id); if (draft.settings) restoreSceneSettings(draft.settings, draft.concept);
    await list(); message("Drawing created. Choose Prepare picture.");
  }
  $("draw-create-form").addEventListener("submit", function (event) {
    event.preventDefault(); run(async function () {
      if (window.localStorage.getItem(draftKey)) throw new Error("Recover the previous creation before creating another drawing.");
      var active = await window.StoryBridge.activeModeSessions(client, "draw", user.id);
      if (active.length) throw new Error("Save or end your current drawing before creating another.");
      var draft = { id: window.crypto.randomUUID(), concept: $("draw-concept").value.trim(), audience: $("draw-audience").value,
        settings: readSceneSettings(),
        count: Number($("draw-colour-count").value), players: Array.from($("draw-player-fields").querySelectorAll('input[type="text"]')).map(function (input, slot) {
          return { slot: slot, name: input.value.trim(), token: window.StoryBridge.makeToken(), host: slot === 0 && $("draw-host-playing").checked };
        }) };
      if (!draft.concept || draft.concept.length > 4000 || !Number.isInteger(draft.count) || draft.count < 4 || draft.count > 30 ||
          draft.players.some(function (player) { return !player.name || player.name.length > 32; }) ||
          new Set(draft.players.map(function (player) { return player.name.toLowerCase(); })).size !== draft.players.length) {
        throw new Error("Enter a picture idea, 4-30 colours and different names for every player.");
      }
      drawOptions.sceneIdea(draft.concept, draft.settings);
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
  var updateConceptCount = window.StoryBridge.bindCharacterCounter($("draw-concept"), $("draw-concept-count"));
  $("draw-reset-fields").addEventListener("click", function () {
    if (busy) return;
    $("draw-concept").value = "";
    document.querySelectorAll('#draw-player-fields input[type="text"]').forEach(function (input) { input.value = ""; });
    updateConceptCount();
    message("Setup text cleared. The active drawing and selected settings are unchanged.");
  });
  $("draw-player-count").addEventListener("change", playerFields);
  $("draw-theme").addEventListener("change", function () { selectTheme($("draw-theme").value); });
  $("draw-concept").addEventListener("input", updateIdeaTheme);
  $("draw-complexity").addEventListener("change", updateComplexityNote);
  $("draw-colour-count").addEventListener("input", function () { try { updatePaletteChoice(); } catch (value) { error(value); } });
  $("draw-palette-choice").addEventListener("change", function () { try { updatePaletteChoice(); } catch (value) { error(value); } });
  $("draw-custom-palette-open").addEventListener("click", function () { try { openCustomPalette(); } catch (value) { error(value); } });
  $("draw-custom-apply").addEventListener("click", function () {
    try {
      var chosen = drawOptions.paletteColours(paletteDraft);
      customColours = chosen.concat(customColours.slice(chosen.length).filter(function (colour) { return chosen.indexOf(colour) === -1; }));
      $("draw-palette-choice").value = "custom";
      updatePaletteChoice(); $("draw-custom-palette").close();
    } catch (value) { console.error("Could not apply custom palette", value); $("draw-custom-palette-message").textContent = value.message; }
  });
  $("draw-custom-cancel").addEventListener("click", function () { $("draw-custom-palette").close(); });
  $("draw-surprise").addEventListener("click", function () {
    try {
      selectTheme(drawOptions.surpriseTheme($("draw-theme").value).id);
      message("Surprise idea selected. No image generated or AI charge incurred.");
    } catch (value) { error(value); }
  });
  $("draw-prepare").addEventListener("click", function () { run(prepare); });
  $("draw-resume-preparation").addEventListener("click", function () { run(function () { return prepare(true); }); });
  $("draw-discard-preparation").addEventListener("click", function () { run(async function () {
    if (!current || !preparationStatus || preparationStatus.stage === "none") return;
    if (!window.confirm("Discard this preparation? If AI is still working, discarding cannot stop charges already incurred. A new picture may incur another charge.")) return;
    var id = current.id;
    await rpc("draw_discard_preparation", { p_session_id: id, p_generation: preparationStatus.generation });
    await refreshPreparationStatus(id);
    message("Preparation discarded. You can prepare a new picture.");
  }); });
  $("draw-start").addEventListener("click", function () { run(async function () {
    await rpc("draw_host_action", { p_session_id: current.id, p_action: "start" }); await open(current.id);
    for (var slot = 0; slot < current.state.players.length; slot++) await createCode(slot);
    await list(); message("Drawing started with shuffled turns. Share the private player codes.");
  }); });
  ["skip", "save", "end"].forEach(function (action) { $("draw-" + action).addEventListener("click", function () { run(function () { return manage(action); }); }); });
  $("draw-turn-limit").addEventListener("change", function () {
    var value = this.value;
    if (busy || loading || !current) {
      this.value = current && current.state.areasPerTurn != null ? String(current.state.areasPerTurn) : "all";
      message("Wait for the drawing to finish refreshing, then change the turn length.");
      return;
    }
    run(async function () {
      await rpc("draw_set_turn_limit", { p_session_id: current.id, p_limit: value === "all" ? null : Number(value) });
      await open(current.id);
      message("Turn length updated. The change applies on the next area filled.");
    });
  });
  $("draw-area-seconds").addEventListener("input", renderDurationPlan);
  $("draw-overview").addEventListener("click", board.overview); $("draw-follow").addEventListener("click", board.follow);
  $("draw-colour-preview").addEventListener("click", function () {
    if (!current || !current.state.artVersion || artVersion !== current.state.artVersion) return;
    previewing = !previewing; board.preview(previewing); render();
  });
  $("draw-download").addEventListener("click", function () { try { board.download(); } catch (value) { error(value); } });
  $("draw-play").addEventListener("click", function () { run(playAsHost); });
  function touch() {
    if (Date.now() - lastWrite >= 15000) { window.localStorage.setItem(activityKey, String(Date.now())); lastWrite = Date.now(); }
  }
  async function signOut(timedOut) {
    if (signingOut) return false;
    if (timedOut && Date.now() - lastIdleCheck < 30000) return false;
    if (timedOut) lastIdleCheck = Date.now();
    signingOut = true;
    setBusy(true);
    try {
      var completed = await window.StoryBridge.signOutHost(client, timedOut ? function () {
        var last = Number(window.localStorage.getItem(activityKey)) || 0;
        return Boolean(last && Date.now() - last > 15 * 60 * 1000);
      } : null);
      if (!completed) { touch(); signingOut = false; return false; }
      window.localStorage.removeItem(activityKey);
      if (timedOut) window.localStorage.setItem("storybridge.host-timed-out", "1");
      navigate("host.html");
      return true;
    } catch (value) { signingOut = false; throw value; }
    finally { setBusy(false); }
  }
  $("draw-sign-out").addEventListener("click", function () { run(async function () {
    if (window.StoryBridge.confirmHostSignOut()) await signOut(false);
  }); });
  $("draw-return").addEventListener("click", function () { run(async function () {
    var active = await window.StoryBridge.activeModeSessions(client, "draw", user.id);
    if (active.length) {
      var canSave = active.length === 1 && current && current.id === active[0].id &&
        current.state.phase !== "finished" && (current.state.phase !== "setup" ||
          (preparationStatus && preparationStatus.stage === "none"));
      var decision = await window.StoryBridge.chooseModeSwitch("Draw", active.length, Boolean(canSave));
      if (decision === "stay") return;
      try {
        if (decision === "save") {
          if (!canSave) throw new Error("The drawing changed. Review it before saving.");
          await manage("save", current.id, true);
        } else for (var session of active) await manage("end", session.id, true);
        if ((await window.StoryBridge.activeModeSessions(client, "draw", user.id)).length) {
          throw new Error("Another drawing is active. Check it before switching modes.");
        }
      } catch (value) {
        throw new Error("Couldn't change modes. Some drawings may already have saved or ended. " + value.message);
      }
    }
    navigate("host.html");
  }); });
  async function init() {
    document.body.classList.toggle("draw-embedded-studio", embedded);
    drawOptions = await import("./draw-settings.mjs?v=idea-limit4000");
    customColours = drawOptions.presetColours("nature", Number($("draw-colour-count").value));
    renderColourGrid();
    drawOptions.palettePresets.forEach(function (palette) {
      var option = document.createElement("option"); option.value = palette.id; option.textContent = palette.label;
      $("draw-palette-choice").appendChild(option);
    });
    var customOption = document.createElement("option"); customOption.value = "custom"; customOption.textContent = "Custom colours";
    $("draw-palette-choice").appendChild(customOption);
    $("draw-palette-choice").disabled = false; $("draw-custom-palette-open").disabled = false;
    drawOptions.themes.forEach(function (theme) {
      var option = document.createElement("option"); option.value = theme.id; option.textContent = theme.label;
      $("draw-theme").appendChild(option);
    });
    $("draw-theme").disabled = false; $("draw-surprise").disabled = false;
    playerFields(); client = window.StoryBridge.getClient();
    var auth = await client.auth.getSession(); if (auth.error) throw auth.error;
    if (!auth.data.session) { navigate("host.html"); return; } user = auth.data.session.user;
    var last = Number(window.localStorage.getItem(activityKey));
    var idleError = null;
    var timedOutAtStart = Boolean(last && Date.now() - last > 15 * 60 * 1000);
    if (timedOutAtStart) {
      try { if (await signOut(true)) return; } catch (value) { idleError = value; }
    }
    window.StoryBridge.updateConnectionStatus(true);
    if (!timedOutAtStart) touch();
    client.auth.onAuthStateChange(function (_event, session) {
      window.StoryBridge.updateConnectionStatus(Boolean(session && session.user.id === user.id));
      if (!session || session.user.id !== user.id) navigate("host.html");
    });
    document.addEventListener("pointerdown", touch, { passive: true }); document.addEventListener("keydown", touch);
    $("draw-create").disabled = false;
    $("draw-recover").classList.toggle("hidden", !window.localStorage.getItem(draftKey));
    $("draw-discard-draft").classList.toggle("hidden", !window.localStorage.getItem(draftKey));
    await list(); message("Choose settings for your collaborative colouring picture."); await restoreDrawing();
    if (idleError) error(idleError);
    window.setInterval(async function () {
      if (signingOut) return;
      var last = Number(window.localStorage.getItem(activityKey));
      if (last && Date.now() - last > 15 * 60 * 1000) signOut(true).catch(error);
      if (busy || loading || document.hidden || !current) return;
      loading = true; try { await open(current.id); } catch (value) { error(value); } finally { loading = false; }
    }, 3000);
    window.StoryBridge.watchSessionActivity(async function () {
      if (!current || current.state.phase === "finished") return;
      await rpc("draw_host_activity", { p_session_id: current.id });
    }, error);
  }
  if (window.StoryBridgePersonalChat) window.StoryBridgePersonalChat.create({
    mode: "draw", role: "host", getContext: function () {
      return client && user && current && !current.saved_until && !signingOut && current.state &&
        current.state.phase !== "finished" ? {client: client, id: current.id} : null;
    }
  });
  init().catch(error);
}());
