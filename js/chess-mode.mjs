import { activeSlot, engineFor } from "./chess-rules.mjs";

const $ = id => document.getElementById(id);
const studio = document.body.dataset.chessRole === "host";
const hostPlayer = !studio && new URLSearchParams(window.location.search).get("host") === "1";
const host = studio || hostPlayer;
const common = window.StoryBridge;
let client;
let current = null, userId = "", credentials = null, busy = false, syncing = false;
let selected = "", flipped = false, artUrl = "", backgroundUrl = "", artKey = "", artLoading = false, autoTheme = "";
let disconnected = false;
let scene = null, sceneFailed = false, sceneLoading = false;
const pieceNames = {k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn"};
const symbols = {w: {k: "\u2654", q: "\u2655", r: "\u2656", b: "\u2657", n: "\u2658", p: "\u2659"},
  b: {k: "\u265a", q: "\u265b", r: "\u265c", b: "\u265d", n: "\u265e", p: "\u265f"}};

function message(text) { $("chess-status").textContent = text; }
function placePlayerStatus(inGame) {
  if (studio) return;
  const status = $("chess-status"), container = $(inGame ? "chess-game-status" : "chess-connection-status");
  if (status.parentElement !== container) container.appendChild(status);
}
function errorMessage(error) {
  console.error("Chess action failed", error);
  message(error.message || "Couldn't confirm this action. Check your connection and refresh.");
}
async function rpc(name, args) {
  const result = await client.rpc(name, args);
  if (result.error) throw result.error;
  return result.data;
}
async function invoke(body) {
  const result = await client.functions.invoke("chess-ai", {body});
  if (result.error) throw new Error(await common.edgeErrorMessage(result.error));
  if (!result.data || result.data.error) throw new Error(result.data?.error || "Chess server returned no confirmation.");
  return result.data;
}
function validateSnapshot(value) {
  if (!value || typeof value.id !== "string" || !value.state || !Number.isSafeInteger(value.revision) ||
      !["lobby", "playing", "finished"].includes(value.state.phase)) throw new Error("Invalid Chess snapshot.");
  if (!value.ended) {
    const state = value.state;
    if (!Array.isArray(state.names) || ![2,4,6,8,10].includes(state.names.length) ||
        !state.teams || !Array.isArray(state.teams.w) || !Array.isArray(state.teams.b) ||
        state.teams.w.length !== state.names.length / 2 || state.teams.b.length !== state.names.length / 2 ||
        new Set([...state.teams.w, ...state.teams.b]).size !== state.names.length ||
        [...state.teams.w, ...state.teams.b].some(slot => !Number.isInteger(slot) || slot < 0 || slot >= state.names.length) ||
        !Array.isArray(state.moves) || typeof state.fen !== "string") throw new Error("Invalid Chess position.");
    engineFor(state);
  }
  return value;
}
async function refresh() {
  if (syncing || busy || (!host && !credentials)) return;
  syncing = true;
  try {
    const data = host ? await rpc("chess_host_snapshot", {p_id: current?.id || null}) :
      await rpc("chess_player_snapshot", {p_token: credentials.token, p_connection: credentials.connection});
    if (!data && host) {
      current = null;
      if (studio) {
        $("chess-setup").classList.remove("hidden");
        $("chess-setup").open = true;
        $("chess-create-button").disabled = false;
        document.querySelector("main").classList.remove("has-game");
      } else {
        placePlayerStatus(false);
        message("No active Chess game. Return to Chess Studio to create one.");
        $("chess-retry").classList.add("hidden");
      }
      $("chess-game").classList.add("hidden");
      scene?.setVisible(false);
      return;
    }
    const next = validateSnapshot(data);
    if (!current || current.id !== next.id) {
      flipped = next.state.fen?.split(" ")[1] === "b";
      if (artUrl) URL.revokeObjectURL(artUrl);
      if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
      artUrl = ""; backgroundUrl = ""; artKey = ""; autoTheme = "";
      $("chess-themed").checked = false;
      if (studio) {
        $("chess-art-preview").removeAttribute("src"); $("chess-art-preview").classList.add("hidden");
        $("chess-background-preview").removeAttribute("src"); $("chess-background-preview").classList.add("hidden");
        $("chess-host-controls").classList.remove("hidden");
      }
    }
    if (current && (next.id !== current.id || next.revision !== current.revision)) selected = "";
    if (!studio && (!current || disconnected)) message("");
    current = next;
    if (studio && !current.ended && !localStorage.getItem("storybridge.chess.host." + current.id)) {
      const pendingKey = "storybridge.chess.pending." + userId, saved = localStorage.getItem(pendingKey);
      if (saved) {
        const players = JSON.parse(saved);
        if (!Array.isArray(players) || players.some(player => !/^[a-f0-9]{64}$/.test(player.token))) {
          throw new Error("The pending Chess invitations are invalid.");
        }
        const matches = await rpc("chess_restore_invitations", {p_id: current.id,
          p_hashes: await Promise.all(players.map(player => common.hashToken(player.token)))});
        if (matches) {
          localStorage.setItem("storybridge.chess.host." + current.id, saved);
          localStorage.removeItem(pendingKey);
        }
      }
    }
    disconnected = false;
    if (!studio) $("chess-retry").classList.add("hidden");
    render();
    if (current.hasArt) loadArt();
  } catch (error) {
    disconnected = true;
    if (!studio) $("chess-retry").classList.remove("hidden");
    if (current) render();
    errorMessage(error);
  } finally { syncing = false; }
}
function canMove() { return Boolean(current && !current.ended && current.state.phase === "playing" &&
  current.slot === activeSlot(current.state) && !busy && !disconnected); }
function renderTeams(state, active) {
  const teams = ["w", "b"].map((color, team) => {
    const section = document.createElement("section"), title = document.createElement("h3"), list = document.createElement("ol");
    const colorName = color === "w" ? "White" : "Black";
    title.textContent = (studio ? colorName + " team" : "Team " + (team + 1) + " - " + colorName) +
      (state.teams[color].includes(current.slot) ? " (your team)" : "");
    if (!studio) list.className = "chess-team-players";
    state.teams[color].forEach(index => {
      const item = document.createElement("li"), isActive = state.phase === "playing" && active === index;
      if (studio) {
        item.textContent = state.names[index] + (current.slot === index ? " (you)" : "") +
          (current.connected ? (index === current.slot || current.connected[index]?.connected ? " - connected" : " - waiting") : "");
        if (isActive) item.className = "active";
      } else {
        item.className = "game-score-card" + (isActive ? " is-current" : "");
        const piece = document.createElement("span"), name = document.createElement("strong");
        piece.className = "game-piece game-score-avatar chess-team-piece";
        piece.textContent = symbols[color].p; piece.setAttribute("aria-hidden", "true");
        name.className = "game-score-name" + (index === current.slot ? " is-own-player" : "");
        name.textContent = state.names[index] + (index === current.slot ? " (you)" : "");
        name.title = name.textContent;
        item.append(piece, name);
        if (isActive) {
          const badge = document.createElement("span");
          badge.className = "game-score-badge"; badge.textContent = "Current turn";
          item.appendChild(badge);
        }
      }
      list.appendChild(item);
    });
    if (!studio) {
      for (let index = state.teams[color].length; index < 5; index++) {
        const item = document.createElement("li");
        item.className = "game-score-card is-empty"; item.textContent = "Player Slot";
        list.appendChild(item);
      }
    }
    section.append(title, list);
    return section;
  });
  $("chess-teams").replaceChildren(...teams);
}
function render() {
  placePlayerStatus(true);
  $("chess-game").classList.remove("hidden");
  if (studio) {
    document.querySelector("main").classList.add("has-game");
    $("chess-setup").classList.remove("hidden");
    $("chess-create-button").disabled = true;
  }
  const state = current.state;
  $("chess-arena").style.backgroundImage = backgroundUrl && $("chess-themed").checked &&
    (current.artApproved || !host) ? `url("${backgroundUrl}")` : "";
  $("chess-game-title").textContent = current.ended ? "Game ended" : "Chess - " + current.theme;
  if (current.ended) {
    $("chess-turn").textContent = "Your host ended this game.";
    $("chess-board").replaceChildren();
    $("chess-teams").replaceChildren();
    $("chess-moves").replaceChildren();
    $("chess-own-player").textContent = "";
    scene?.setVisible(false);
    $("chess-scene").classList.add("hidden");
    ["chess-draw","chess-offer-draw","chess-decline-draw","chess-resign"].forEach(id => { $(id).disabled = true; });
    if (studio) $("chess-host-controls").classList.add("hidden");
    return;
  }
  const engine = engineFor(state);
  if (!$("chess-pin").checked) flipped = engine.turn() === "b";
  const slot = activeSlot(state);
  $("chess-turn").textContent = disconnected ? "Connection interrupted. Moves are disabled until the next successful refresh." :
    state.phase === "finished" ? state.result : state.phase === "lobby" ? "Waiting for your host to start. Team order is fixed." :
      (engine.turn() === "w" ? "White" : "Black") + ": " + state.names[slot] + "'s turn" +
        (current.slot === slot ? " - your move!" : "") + (engine.isCheck() ? " - check!" : "");
  $("chess-own-player").textContent = current.slot === null ? "You are spectating" :
    state.names[current.slot] + " - " + (state.teams.w.includes(current.slot) ? "White team" : "Black team");
  renderTeams(state, slot);
  const files = flipped ? "hgfedcba" : "abcdefgh";
  const ranks = flipped ? "12345678" : "87654321";
  const legal = selected && canMove() ? engine.moves({square: selected, verbose: true}).map(move => move.to) : [];
  const squares = [];
  for (const rank of ranks) for (const file of files) {
    const square = file + rank, piece = engine.get(square), button = document.createElement("button");
    button.type = "button";
    button.className = "chess-square" + ((file.charCodeAt(0) + Number(rank)) % 2 === 0 ? " dark" : "") +
      (selected === square ? " selected" : "") + ($("chess-hints").checked && legal.includes(square) ? " legal" : "");
    button.setAttribute("aria-label", square + (piece ? ": " + (piece.color === "w" ? "White " : "Black ") + pieceNames[piece.type] : ": empty") +
      ($("chess-hints").checked && legal.includes(square) ? ", legal destination" : ""));
    button.setAttribute("aria-pressed", String(selected === square));
    const coordinate = document.createElement("span");
    coordinate.className = "chess-coordinate"; coordinate.textContent = square; coordinate.setAttribute("aria-hidden", "true");
    if (piece) {
      const visual = document.createElement("span"), badge = document.createElement("span");
      if (artUrl && $("chess-themed").checked && (current.artApproved || !host)) {
        visual.className = "chess-sprite";
        visual.style.backgroundImage = `url("${artUrl}")`;
        visual.style.backgroundPosition = ("kqrbnp".indexOf(piece.type) * 20) + "% " + (piece.color === "w" ? "0%" : "100%");
      } else {
        visual.className = "chess-piece " + (piece.color === "w" ? "white" : "black");
        visual.textContent = symbols[piece.color][piece.type];
      }
      visual.setAttribute("aria-hidden", "true");
      badge.className = "chess-badge" + (piece.color === "b" ? " black" : ""); badge.textContent = piece.type.toUpperCase();
      badge.setAttribute("aria-hidden", "true");
      button.append(visual, badge);
    }
    button.appendChild(coordinate);
    button.addEventListener("click", () => selectSquare(square));
    squares.push(button);
  }
  const focused = document.activeElement?.getAttribute("aria-label")?.slice(0,2);
  $("chess-board").replaceChildren(...squares);
  if (focused && /^[a-h][1-8]$/.test(focused)) squares.find(square => square.getAttribute("aria-label").startsWith(focused + ":"))?.focus({preventScroll: true});
  const show3D = Boolean(scene && $("chess-3d").checked && !sceneFailed);
  $("chess-board").classList.toggle("chess-board-accessible", show3D);
  $("chess-scene").classList.toggle("hidden", !show3D);
  scene?.setVisible(show3D);
  if (show3D) {
    try {
      scene.update({position: engine.board().flat().filter(Boolean), selected,
        legal: $("chess-hints").checked ? [...new Set(legal)] : [], side: flipped ? "b" : "w",
        theme: current.theme || "", artwork: $("chess-themed").checked && (!host || current.artApproved) ? artUrl : "",
        background: $("chess-themed").checked && (!host || current.artApproved) ? backgroundUrl : ""});
    } catch (error) { fallbackScene(error); }
  }
  $("chess-moves").replaceChildren(...state.moves.map((move, index) => {
    const item = document.createElement("li");
    item.textContent = (index % 2 === 0 ? "White: " : "Black: ") + move;
    return item;
  }));
  $("chess-draw").disabled = !canMove() || (!engine.isThreefoldRepetition() && !engine.isDrawByFiftyMoves());
  const opposingOffer = state.drawOffer && state.drawOffer !== engine.turn();
  $("chess-offer-draw").textContent = opposingOffer ? "Accept Draw" : state.drawOffer ? "Draw offered; make your move" : "Offer Draw";
  $("chess-offer-draw").disabled = !canMove() || Boolean(state.drawOffer && !opposingOffer);
  $("chess-decline-draw").classList.toggle("hidden", !opposingOffer);
  $("chess-decline-draw").disabled = !canMove();
  $("chess-resign").disabled = !canMove();
  $("chess-themed").disabled = !artUrl || (host && !current.artApproved);
  if (studio) {
    $("chess-start").disabled = busy || state.phase !== "lobby" || current.generating;
    $("chess-generate-art").disabled = busy || state.phase !== "lobby" || current.generating;
    $("chess-art-review").classList.toggle("hidden", state.phase !== "lobby");
    $("chess-approve-art").classList.toggle("hidden", !current.hasArt || current.artApproved || state.phase !== "lobby");
    $("chess-approve-art").disabled = busy || current.generating || !artUrl;
    $("chess-art-status").textContent = current.generating ? "Generating artwork; wait before starting." :
      current.artApproved ? "Themed artwork approved. Classic pieces remain available." :
        current.hasArt ? "Review the sheet. If pieces are cropped, unclear or unsuitable, do not approve; use classic pieces or regenerate." : "Classic pieces are ready.";
    renderInvitations();
  }
}
async function loadArt() {
  const key = current.id + ":" + (current.artVersion || "approved");
  if (artKey === key && current.artApproved && autoTheme !== key) {
    $("chess-themed").checked = true; autoTheme = key; render();
  }
  if (artKey === key || artLoading) return;
  const id = current.id;
  artLoading = true;
  try {
    const artwork = await rpc("chess_art", {p_id: id, p_token: host ? null : credentials.token,
      p_connection: host ? null : credentials.connection});
    if (current?.id !== id) return;
    if (!artwork || typeof artwork.pieces !== "string" || artwork.pieces.length > 2900000 ||
        typeof artwork.background !== "string" || artwork.background.length > 2900000) throw new Error("Invalid Chess artwork response.");
    function imageUrl(encoded) {
      const bytes = Uint8Array.from(atob(encoded.replace(/\s/g,"")), character => character.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], {type: "image/jpeg"}));
    }
    const url = imageUrl(artwork.pieces), backdrop = imageUrl(artwork.background);
    try {
      const image = new Image(); image.src = url; await image.decode();
      if (image.width !== 1536 || image.height !== 1024) throw new Error("The artwork dimensions do not match the chess-piece layout. Use classic pieces or regenerate.");
      const background = new Image(); background.src = backdrop; await background.decode();
    } catch (error) { URL.revokeObjectURL(url); URL.revokeObjectURL(backdrop); throw error; }
    if (current?.id !== id || current.ended || (current.artVersion && key !== current.id + ":" + current.artVersion)) {
      URL.revokeObjectURL(url); URL.revokeObjectURL(backdrop); return;
    }
    if (artUrl) URL.revokeObjectURL(artUrl);
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    artUrl = url; backgroundUrl = backdrop; artKey = key;
    if (studio) {
      $("chess-art-preview").src = url; $("chess-art-preview").classList.remove("hidden");
      $("chess-background-preview").src = backdrop; $("chess-background-preview").classList.remove("hidden");
    }
    if ((!host || current.artApproved) && autoTheme !== key) { $("chess-themed").checked = true; autoTheme = key; }
    render();
  } catch (error) { errorMessage(error); } finally { artLoading = false; }
}
function promote() {
  return new Promise(resolve => {
    const dialog = $("chess-promotion");
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), {once: true});
    dialog.showModal();
  });
}
async function selectSquare(square) {
  if ($("chess-promotion").open) return;
  if (!canMove()) { message("Wait for your turn and a connected game."); return; }
  const engine = engineFor(current.state), piece = engine.get(square);
  if (piece?.color === engine.turn()) { selected = selected === square ? "" : square; render(); return; }
  if (!selected) { message("Select one of your team's pieces first."); return; }
  const from = selected;
  const move = engine.moves({square: from, verbose: true}).find(candidate => candidate.to === square);
  if (!move) { message("That move is not legal. Choose another square."); return; }
  const revision = current.revision;
  const promotion = move.isPromotion() ? await promote() : "q";
  if (promotion === "cancel") return;
  if (!current || current.revision !== revision || !canMove()) { message("The game changed. Choose your move again."); return; }
  await perform(() => invoke({type: "play", id: current.id, revision: current.revision,
    asHost: host, token: credentials?.token, connection: credentials?.connection,
    action: {type: "move", from, to: square, promotion}}), "Move confirmed.");
}
async function perform(action, success) {
  if (busy) return;
  busy = true;
  if (current) render();
  try { await action(); message(success); selected = ""; }
  catch (error) { errorMessage(error); }
  finally { busy = false; await refresh(); if (current) render(); }
}
function savedPlayers() {
  const value = localStorage.getItem("storybridge.chess.host." + current.id);
  if (!value) return null;
  const data = JSON.parse(value);
  if (!Array.isArray(data) || data.length !== current.state.names.length || data.some(player => !/^[a-f0-9]{64}$/.test(player.token))) {
    throw new Error("Saved Chess invitations are invalid. Use the browser that created this game.");
  }
  return data;
}
function renderInvitations() {
  const container = $("chess-invitations");
  container.dataset.invitationsOpen = String(current.state.phase !== "finished" && !current.ended);
  container.dataset.expectedCount = String(current.state.names.length - (current.slot === null ? 0 : 1));
  if (container.dataset.game === current.id) return;
  container.dataset.game = current.id;
  container.replaceChildren();
  let players;
  try { players = savedPlayers(); } catch (error) { errorMessage(error); return; }
  if (!players) { container.textContent = "Player codes are unavailable in this browser. Open the browser that created this game."; return; }
  players.forEach((player, slot) => {
    if (slot === current.slot) return;
    const id = current.id, playerName = current.state.names[slot];
    const row = document.createElement("section"), name = document.createElement("strong"), code = document.createElement("span"),
      button = document.createElement("button"), copy = document.createElement("button"), codeRow = document.createElement("div"),
      notice = document.createElement("p");
    row.className = "game-invitation";
    name.textContent = playerName;
    const savedCode = /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(player.joinCode || "") ? player.joinCode : "";
    code.className = "join-code-value"; code.textContent = savedCode || "No code shown";
    codeRow.className = "join-code-row";
    notice.setAttribute("role", "status");
    button.className = "button button-outline"; button.type = "button"; button.textContent = "New code";
    button.setAttribute("aria-label", "New code for " + playerName);
    copy.className = "button button-outline"; copy.type = "button"; copy.textContent = "Copy code"; copy.disabled = !savedCode;
    if (savedCode) notice.textContent = "One use. If already used or expired, choose New code to join again.";
    else if (player.joinCode !== undefined) {
      console.error("Could not restore saved Chess invitation");
      notice.textContent = "The saved code couldn't be restored. Choose New code.";
    }
    copy.setAttribute("aria-label", "Copy code for " + playerName);
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(code.textContent); notice.textContent = "Code copied. Share it only with " + playerName + "."; }
      catch (error) { console.error("Could not copy Chess code", error); notice.textContent = "Copy wasn't available. Share the displayed code instead."; }
    });
    button.addEventListener("click", async () => {
      if (!current || current.id !== id || current.ended || current.state.phase === "finished") {
        message("Invitations are closed for this game."); return;
      }
      button.disabled = true;
      copy.disabled = true;
      try {
        const value = common.makeJoinCode(), encrypted = await common.encryptJoinToken(value, player.token);
        await rpc("chess_create_code", {p_id: id, p_slot: slot, p_token_hash: await common.hashToken(player.token),
          p_code_hash: await common.hashToken(value), p_encrypted: encrypted.encryptedToken, p_iv: encrypted.iv});
        if (!current || current.id !== id || current.ended) return;
        code.textContent = value.slice(0,5) + "-" + value.slice(5);
        copy.disabled = false;
        notice.textContent = "One use; expires in two hours. If already used, choose New code to join again.";
        const saved = savedPlayers();
        if (!saved || saved[slot].token !== player.token) throw new Error("The saved Chess invitations changed. The displayed code is available, but could not be saved.");
        saved[slot].joinCode = code.textContent;
        localStorage.setItem("storybridge.chess.host." + id, JSON.stringify(saved));
        message("Private player code created. Send it only to this player.");
      } catch (error) { errorMessage(error); } finally { button.disabled = false; }
    });
    codeRow.append(code, copy, button);
    row.append(name, codeRow, notice);
    container.appendChild(row);
  });
}
function namesForm() {
  const count = Number($("chess-count").value);
  const old = Array.from($("chess-names").querySelectorAll('input[type="text"]')).map(input => input.value);
  const hostChoice = $("chess-host-choice");
  $("chess-names").replaceChildren(...Array.from({length: count}, (_, index) => {
    const field = document.createElement("div"), label = document.createElement("label"), input = document.createElement("input");
    label.className = "field-label"; label.htmlFor = "chess-player-name-" + index;
    label.textContent = "Player " + (index + 1) + " name";
    input.id = label.htmlFor; input.type = "text"; input.placeholder = "Enter a name";
    input.required = true; input.maxLength = 24; input.autocomplete = "off"; input.value = old[index] || "";
    field.append(label, input);
    if (index === 0) field.appendChild(hostChoice);
    return field;
  }));
}
if (studio) {
  namesForm();
  $("chess-count").addEventListener("change", namesForm);
  $("chess-create").addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const names = Array.from($("chess-names").querySelectorAll('input[type="text"]')).map(input => input.value.trim());
    const preset = $("chess-theme").value, idea = $("chess-concept").value.trim();
    if (preset === "custom" && !idea) { message("Describe your original theme."); return; }
    const players = names.map(() => ({token: common.makeToken()}));
    const pendingKey = "storybridge.chess.pending." + userId;
    try { localStorage.setItem(pendingKey, JSON.stringify(players)); }
    catch (error) { errorMessage(new Error("Allow browser storage before creating a game.")); return; }
    $("chess-create-button").disabled = true;
    await perform(async () => {
      const hashes = await Promise.all(players.map(player => common.hashToken(player.token)));
      const data = await invoke({type: "create", names, hashes, hostSlot: $("chess-host-plays").checked ? 0 : null,
        theme: preset === "custom" ? idea : preset + (idea ? ": " + idea : "")});
      localStorage.setItem("storybridge.chess.host." + data.id, JSON.stringify(players));
      localStorage.removeItem(pendingKey);
      $("chess-setup").open = false;
    }, "Chess game created. Teams and turn order are fixed.");
    $("chess-create-button").disabled = Boolean(current && !current.ended);
  });
  $("chess-start").addEventListener("click", () => perform(() => rpc("chess_start", {p_id: current.id}), "Game started."));
  $("chess-end").addEventListener("click", () => {
    if (!current || busy || !window.confirm("End Chess for everyone? This deletes the board and artwork.")) return;
    const id = current.id;
    perform(async () => { await rpc("chess_end", {p_id: id}); localStorage.removeItem("storybridge.chess.host." + id);
      current = null; $("chess-invitations").dataset.game = ""; }, "Chess game ended.");
  });
  $("chess-generate-art").addEventListener("click", () => {
    if (!current || !window.confirm("Generate a themed piece sheet and arena with OpenAI? This requests two paid images. Review both before approving.")) return;
    perform(() => invoke({type: "art", id: current.id}), "Artwork generated. Review it before approving.");
  });
  $("chess-approve-art").addEventListener("click", () => perform(() =>
    rpc("chess_approve_art", {p_id: current.id, p_version: current.artVersion}), "Themed pieces approved."));
} else $("chess-retry").addEventListener("click", refresh);
$("chess-hints").addEventListener("change", () => { if (current) render(); });
$("chess-themed").addEventListener("change", () => { if (current) render(); });
$("chess-flip").addEventListener("click", () => {
  flipped = !flipped; $("chess-pin").checked = true; if (current) render();
});
$("chess-pin").addEventListener("change", () => { if (current) render(); });
$("chess-3d").addEventListener("change", () => { if (current) render(); });
$("chess-board").addEventListener("focusin", () => {
  if ($("chess-3d").checked && scene) {
    $("chess-3d").checked = false;
    $("chess-view-status").textContent = "2D board enabled for keyboard and screen-reader play.";
    if (current) render();
  }
});
function fallbackScene(error) {
  console.error("Chess 3D rendering unavailable", error);
  sceneFailed = true;
  scene?.dispose(); scene = null;
  $("chess-3d").checked = false; $("chess-3d").disabled = true;
  $("chess-scene").classList.add("hidden");
  $("chess-board").classList.remove("chess-board-accessible");
  $("chess-view-status").textContent = "3D isn't available on this device. You can play on the 2D board.";
}
async function initializeScene() {
  if (sceneLoading || scene || sceneFailed) return;
  sceneLoading = true;
  try {
    const {createChessScene} = await import("./chess-scene.mjs");
    scene = createChessScene($("chess-scene"), selectSquare, fallbackScene);
    if (current) render();
  } catch (error) { fallbackScene(error); }
  finally { sceneLoading = false; }
}
$("chess-resign").addEventListener("click", () => {
  if (!canMove() || !window.confirm("Resign for your whole team? Check with teammates first.")) return;
  perform(() => invoke({type: "play", id: current.id, revision: current.revision, asHost: host,
    token: credentials?.token, connection: credentials?.connection, action: {type: "resign"}}), "Resignation confirmed.");
});
$("chess-draw").addEventListener("click", () => {
  if (!canMove()) return;
  perform(() => invoke({type: "play", id: current.id, revision: current.revision, asHost: host,
    token: credentials?.token, connection: credentials?.connection, action: {type: "claim_draw"}}), "Draw claimed.");
});
function drawAction(type) {
  if (!canMove() || !window.confirm("Confirm this draw decision for your team? Discuss it with teammates first.")) return;
  perform(() => invoke({type: "play", id: current.id, revision: current.revision, asHost: host,
    token: credentials?.token, connection: credentials?.connection, action: {type}}), "Draw decision confirmed.");
}
$("chess-offer-draw").addEventListener("click", () => drawAction(current?.state.drawOffer ? "accept_draw" : "offer_draw"));
$("chess-decline-draw").addEventListener("click", () => drawAction("decline_draw"));
async function initialize() {
  if (!common) throw new Error("Chess tools could not load. Refresh the page and check your connection.");
  client = common.getClient();
  if (hostPlayer) {
    $("chess-join-another").classList.add("hidden");
    $("chess-return-studio").classList.remove("hidden");
  }
  if (host) {
    const result = await client.auth.getUser();
    if (result.error || !result.data.user) {
      message("Sign in through mode selection to use Chess Studio."); return;
    }
    userId = result.data.user.id;
    common.updateConnectionStatus(true);
    if (studio) $("chess-create-button").disabled = false;
    message(studio ? "Create a game or continue your active Chess game." : "Connecting to your Chess game...");
  } else {
    const rejected = common.rejectPrivatePlayerLink(), player = common.readCodePlayer(true);
    if (rejected || !player || player.mode !== "chess") {
      window.location.replace(new URL("player.html?join=1", window.location.href).href); return;
    }
    const key = "storybridge.chess.connection." + player.token;
    let connection = sessionStorage.getItem(key);
    if (connection && !/^[a-f0-9]{64}$/.test(connection)) throw new Error("Invalid saved Chess connection. Ask your host to release your connection.");
    if (!connection) { connection = common.makeToken(); sessionStorage.setItem(key, connection); }
    credentials = {token: player.token, connection};
  }
  await refresh();
  if (studio && current) $("chess-setup").open = false;
  await initializeScene();
  window.setInterval(() => { if (!document.hidden && (!host || userId)) refresh(); }, 3000);
}
window.addEventListener("pagehide", () => {
  scene?.dispose(); scene = null;
  if (artUrl) URL.revokeObjectURL(artUrl);
  if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    artUrl = ""; backgroundUrl = ""; artKey = "";
    initializeScene(); refresh();
  }
});
initialize().catch(errorMessage);
