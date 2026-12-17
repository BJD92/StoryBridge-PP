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
  var draftKey = "storybridge.game-creation-draft";
  var activityKey = "storybridge.host-last-active";
  var idleLimit = 15 * 60 * 1000;
  var lastActivityWrite = 0;
  var signingOut = false;
  var openVersion = 0;

  function message(text) { $("host-game-message").textContent = text; }
  function tokenKey(id) { return "storybridge.game-tokens." + id; }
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
    })) throw new Error("The saved player links are invalid.");
    return players;
  }
  function setBusy(value) {
    busy = value;
    $("game-create").disabled = value || Boolean(window.localStorage.getItem(draftKey));
    ["game-regenerate", "game-start", "game-skip", "game-end", "game-recover", "game-discard-draft"].forEach(function (id) {
      $(id).disabled = value;
    });
    if (current) updateButtons();
  }
  function updateButtons() {
    var state = current && current.state;
    var setup = state && state.phase === "setup";
    $("game-regenerate").classList.toggle("hidden", !setup);
    $("game-start").classList.toggle("hidden", !setup);
    $("game-skip").classList.toggle("hidden", !state || state.phase === "setup" || state.phase === "finished");
    var mapKey = state && state.theme ? current.id + ":" + state.theme.mapVersion : "";
    $("game-start").disabled = busy || !state || !state.theme || !state.theme.mapVersion || mapFor !== mapKey ||
      !Array.isArray(current.cards) || current.cards.length < 6;
    $("game-regenerate").disabled = busy;
    $("game-skip").disabled = busy;
    $("game-end").disabled = busy;
  }

  async function loadList() {
    var result = await client.from("game_sessions").select("id,state,expires_at,created_at")
      .eq("ended", false).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(10);
    if (result.error) throw result.error;
    var list = $("active-games");
    list.replaceChildren();
    if (!result.data.length) {
      var empty = document.createElement("li");
      empty.textContent = "No active games.";
      list.appendChild(empty);
      return;
    }
    result.data.forEach(function (game) {
      var item = document.createElement("li");
      var title = document.createElement("span");
      title.textContent = (game.state && game.state.theme ? game.state.theme.title : "Unprepared game") + " · " +
        (game.state && game.state.phase === "setup" ? "Preparing" : "Started") + " ";
      var open = document.createElement("button");
      open.type = "button";
      open.className = "button button-outline";
      open.textContent = "Open";
      open.addEventListener("click", function () { if (!busy) openGame(game.id).catch(showError); });
      item.append(title, open);
      list.appendChild(item);
    });
  }
  function showError(error) {
    console.error("Game Master action failed", error);
    message(error && error.message ? error.message : "The game could not be updated. Check your connection.");
  }
  async function openGame(id) {
    var version = ++openVersion;
    var result = await client.from("game_sessions").select("id,state,cards,revision,expires_at")
      .eq("id", id).eq("ended", false).maybeSingle();
    if (result.error) throw result.error;
    if (version !== openVersion) return;
    if (!result.data || Date.parse(result.data.expires_at) <= Date.now()) throw new Error("This game has ended or expired.");
    current = result.data;
    $("game-management").classList.remove("hidden");
    await renderGame();
  }

  async function showMap() {
    if (!current || !current.state.theme) {
      $("host-map").classList.add("hidden");
      $("host-stone").classList.add("hidden");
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
    $("host-map").classList.add("hidden");
    $("host-stone").classList.add("hidden");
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
      $("host-map").src = "data:image/jpeg;base64," + images[0];
      $("host-stone").src = "data:image/jpeg;base64," + images[1];
      try { await Promise.all([$("host-map").decode(), $("host-stone").decode()]); }
      catch (error) { throw new Error("The saved game art couldn't be displayed."); }
      if (!current || current.id !== requested || current.id + ":" + current.state.theme.mapVersion !== key) return;
      $("host-map").classList.remove("hidden");
      $("host-stone").classList.remove("hidden");
      $("host-board-map").src = "data:image/jpeg;base64," + images[0];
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

  async function renderGame() {
    if (!current || !current.state || !Array.isArray(current.state.players)) throw new Error("The saved game is invalid.");
    var state = current.state;
    if (state.theme && window.StoryBridgeBoard.validTheme(state.theme)) {
      $("host-board").classList.remove("hidden");
      window.StoryBridgeBoard.render($("host-board-stones"), state);
    } else {
      $("host-board").classList.add("hidden");
    }
    $("game-management-title").textContent = state.theme ? state.theme.title : "Game being prepared";
    $("game-management-status").textContent = state.phase === "setup" ? "Review the map and cards before starting." :
      state.phase === "finished" ? state.players[state.winner].name + " won!" :
        "Current turn: " + state.players[state.turn].name + ". " + (state.lastEvent || "");
    $("game-host-players").replaceChildren();
    state.players.forEach(function (player) {
      var item = document.createElement("li");
      item.textContent = player.name + " · Stone " + player.position + " · " + player.points + " points";
      $("game-host-players").appendChild(item);
    });
    $("host-cards").replaceChildren();
    (current.cards || []).forEach(function (card) {
      var item = document.createElement("li");
      item.textContent = card.text + (card.type === "challenge" && card.answers ?
        " — Answers: " + card.answers.join(" / ") + ". Correct answer: " + card.answers[card.correctIndex] : "");
      $("host-cards").appendChild(item);
    });
    updateButtons();
    if (state.phase !== "setup" && invitationsFor !== current.id) {
      renderInvitations();
      invitationsFor = current.id;
    } else if (state.phase === "setup") {
      invitationsFor = "";
      $("game-invitations").textContent = "Invitations become available after you review and start the game.";
    }
    await showMap();
  }

  function renderInvitations() {
    var area = $("game-invitations");
    area.replaceChildren();
    var sessionId = current.id;
    var players = readTokens(sessionId);
    if (players.length !== current.state.players.length) {
      area.textContent = "Private links are only available in the browser that created this game. Reopen that browser to create codes.";
      return;
    }
    players.forEach(function (player) {
      var section = document.createElement("section");
      section.className = "game-invitation";
      var name = document.createElement("strong");
      name.textContent = player.name;
      var code = document.createElement("p");
      var notice = document.createElement("p");
      notice.setAttribute("role", "status");
      var button = document.createElement("button");
      button.type = "button";
      button.className = "button button-outline";
      button.textContent = "Create new code";
      var copyCode = document.createElement("button");
      copyCode.type = "button";
      copyCode.className = "button button-outline";
      copyCode.textContent = "Copy code";
      copyCode.disabled = true;
      var link = document.createElement("input");
      link.type = "text";
      link.readOnly = true;
      link.setAttribute("aria-label", player.name + " private game link");
      link.value = new URL("game-player.html#token=" + encodeURIComponent(player.token), window.location.href).href;
      var copyLink = document.createElement("button");
      copyLink.type = "button";
      copyLink.className = "button button-outline";
      copyLink.textContent = "Copy private link";
      var release = document.createElement("button");
      release.type = "button";
      release.className = "button button-outline";
      release.textContent = "Release player connection";
      button.addEventListener("click", async function () {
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
          code.textContent = value.slice(0, 5) + "-" + value.slice(5);
          copyCode.disabled = false;
          notice.textContent = "One use. Expires at " + expiry.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ".";
        } catch (error) {
          console.error("Could not create game code", error);
          notice.textContent = "Couldn't create a code. Try again; any previous code may still work until it expires.";
        } finally { button.disabled = false; copyCode.disabled = !code.textContent; }
      });
      copyCode.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(code.textContent);
          notice.textContent = "Code copied. Share it privately.";
        } catch (error) {
          notice.textContent = "Copy wasn't available. Select and copy the displayed code.";
        }
      });
      copyLink.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(link.value);
          notice.textContent = "Private link copied.";
        } catch (error) {
          link.select();
          notice.textContent = "Copy wasn't available. The private link is selected.";
        }
      });
      release.addEventListener("click", async function () {
        if (!window.confirm("Release " + player.name + "'s current connection?")) return;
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
      section.append(name, code, button, copyCode, notice, link, copyLink, release);
      area.appendChild(section);
    });
  }

  async function prepare() {
    if (!current || current.state.phase !== "setup") throw new Error("Select an unstarted game first.");
    var concept = $("game-concept").value.trim();
    if (!concept || concept.length > 400) throw new Error("Enter a story concept of up to 400 characters.");
    message("Preparing the map and cards. This can take a little while...");
    var id = current.id;
    var result = await client.functions.invoke("game-ai", {
      body: { action: "generate", sessionId: id, concept: concept, audience: $("game-audience").value }
    });
    if (result.error) throw new Error(await window.StoryBridge.edgeErrorMessage(result.error));
    if (!result.data || result.data.prepared !== true) throw new Error("Game preparation could not be confirmed. Reopen the game before retrying.");
    mapFor = "";
    await openGame(id);
    await loadList();
    message("Review the map and every card before starting the game.");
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
    message("Recovered the game and its private links. Prepare it using the concept above.");
    return true;
  }

  $("game-create-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    if (busy) return;
    try {
      var names = $("game-names").value.split(/\r?\n/).map(function (name) { return name.trim(); }).filter(Boolean);
      var concept = $("game-concept").value.trim();
      var size = Number($("game-size").value);
      if (!concept || concept.length > 400) throw new Error("Enter a story concept of up to 400 characters.");
      if (names.length < 2 || names.length > 10 || names.some(function (name) { return name.length > 32; }) ||
          new Set(names.map(function (name) { return name.toLowerCase(); })).size !== names.length) {
        throw new Error("Enter 2–10 different player nicknames, each up to 32 characters.");
      }
      if ([20, 30, 40, 50].indexOf(size) === -1) throw new Error("Choose a valid board size.");
      if (readDraft()) throw new Error("Recover or discard the previous creation first.");
      setBusy(true);
      var draft = { id: window.StoryBridge.makeUuid(), players: names.map(function (name, slot) {
        return { name: name, slot: slot, token: window.StoryBridge.makeToken() };
      }) };
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
      var people = await Promise.all(draft.players.map(async function (player) {
        return { name: player.name, token_hash: await window.StoryBridge.hashToken(player.token) };
      }));
      var stones = [];
      for (var i = 3; i < size; i += 3) stones.push(i);
      message("Creating your game...");
      var result = await client.rpc("game_create", {
        p_session_id: draft.id, p_board_size: size, p_players: people, p_card_stones: stones
      });
      if (result.error || result.data !== draft.id) {
        $("game-recovery").classList.remove("hidden");
        throw new Error("Game creation could not be confirmed. Retry recovery before creating another game.");
      }
      await recoverDraft();
      await prepare();
    } catch (error) { showError(error); }
    finally { setBusy(false); }
  });

  $("game-regenerate").addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    try { await prepare(); } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("host-map-retry").addEventListener("click", function () {
    mapFailedFor = "";
    showMap().catch(showError);
  });
  $("game-start").addEventListener("click", async function () {
    if (busy || !current || !window.confirm("Have you reviewed the map and all cards for your players?")) return;
    setBusy(true);
    try {
      var result = await client.rpc("game_start", { p_session_id: current.id });
      if (result.error) throw result.error;
      await openGame(current.id);
      await loadList();
      message("Game started. Create and share a private code or link for each player.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-skip").addEventListener("click", async function () {
    if (busy || !current || !window.confirm("Skip the current player's turn?")) return;
    setBusy(true);
    try {
      var result = await client.rpc("game_host_skip_turn", { p_session_id: current.id });
      if (result.error) throw result.error;
      await openGame(current.id);
      message("The turn was skipped.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-end").addEventListener("click", async function () {
    if (busy || !current || !window.confirm("End this game for everyone and remove its map and player links?")) return;
    setBusy(true);
    try {
      var id = current.id;
      var result = await client.rpc("game_end", { p_session_id: id });
      if (result.error) throw result.error;
      openVersion++;
      current = null;
      invitationsFor = "";
      mapFor = "";
      $("game-management").classList.add("hidden");
      var storageCleared = true;
      try { window.localStorage.removeItem(tokenKey(id)); } catch (error) {
        console.error("Could not clear saved game links", error);
        storageCleared = false;
      }
      await loadList();
      message(storageCleared ? "The game has ended." :
        "The game has ended, but its saved links couldn't be cleared from this browser.");
    } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-recover").addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    try { await recoverDraft(); } catch (error) { showError(error); } finally { setBusy(false); }
  });
  $("game-discard-draft").addEventListener("click", function () {
    if (!window.confirm("Discard the saved creation details? If a game was created, its private links cannot be recovered from this browser.")) return;
    try {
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
      window.StoryBridgeBoard.render($("host-board-stones"), current.state);
    }
  });
  async function signOut(timedOut) {
    if (signingOut) return;
    signingOut = true;
    var result = await client.auth.signOut();
    if (result.error) {
      signingOut = false;
      throw result.error;
    }
    window.localStorage.removeItem(activityKey);
    if (timedOut) window.localStorage.setItem("storybridge.host-timed-out", "1");
    window.location.assign("host.html");
  }
  $("game-sign-out").addEventListener("click", function () { signOut(false).catch(showError); });

  async function init() {
    client = window.StoryBridge.getClient();
    var result = await client.auth.getSession();
    if (result.error) throw result.error;
    if (!result.data.session) { window.location.assign("host.html"); return; }
    user = result.data.session.user;
    var last = Number(window.localStorage.getItem(activityKey)) || 0;
    if (last && Date.now() - last > idleLimit) { await signOut(true); return; }
    touchActivity(true);
    client.auth.onAuthStateChange(function (_event, session) {
      if (!session || session.user.id !== user.id) window.location.assign("host.html");
    });
    ["pointerdown", "keydown", "touchstart"].forEach(function (name) {
      document.addEventListener(name, function () { touchActivity(false); }, { passive: true });
    });
    window.setInterval(function () {
      var time = Number(window.localStorage.getItem(activityKey)) || 0;
      if (time && Date.now() - time > idleLimit) signOut(true).catch(showError);
      else if (current && !busy && !document.hidden) openGame(current.id).catch(showError);
    }, 3000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      var time = Number(window.localStorage.getItem(activityKey)) || 0;
      if (time && Date.now() - time > idleLimit) signOut(true).catch(showError);
      else if (current && !busy) openGame(current.id).catch(showError);
    });
    await loadList();
    await recoverDraft();
    setBusy(false);
  }
  init().catch(function (error) {
    showError(error);
    $("game-create").disabled = true;
  });
}());
