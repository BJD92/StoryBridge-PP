import { activeSlot, engineFor, nextTeamSlot, replayEngine } from "./chess-rules.mjs?v=3";
import { LESSONS, practiceEngine } from "./chess-practice.mjs?v=1";

const $ = id => document.getElementById(id);
const studio = document.body.dataset.chessRole === "host";
const hostPlayer = !studio && new URLSearchParams(window.location.search).get("host") === "1";
const host = studio || hostPlayer;
if (hostPlayer) {
  const help = $("chess-help"), url = new URL(help.href);
  url.searchParams.set("from", "chess-host-player");
  help.href = url.href;
}
const common = window.StoryBridge;
let client;
let current = null, userId = "", credentials = null, busy = false, syncing = false;
let selected = "", inspected = "", flipped = false, backgroundUrl = "", artKey = "", artLoading = false;
let disconnected = false;
let scene = null, sceneFailed = false, sceneLoading = false;
let invitationCreators = [], codeBusy = false;
let replayIndex = null, turnAnnouncement = 0;
let practiceId = "", practiceBoard = null, practiceFeedback = "", practiceSolved = false;
const pieceNames = {k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn"};
const pieceHelp = {
  k: "The king moves one square in any direction, but cannot move into check. Castling is a special king and rook move.",
  q: "The queen moves any number of clear squares horizontally, vertically or diagonally.",
  r: "The rook moves any number of clear squares horizontally or vertically. It can also help the king castle.",
  b: "The bishop moves any number of clear squares diagonally.",
  n: "The knight moves in an L shape: two squares in one direction and one sideways. It can jump over pieces.",
  p: "Pawns move forward one square, or two from their starting square if clear. They capture diagonally and can promote on the far rank."
};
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
    if (state.practice != null && (!state.practice || typeof state.practice.id !== "string" ||
        !Object.hasOwn(LESSONS, state.practice.lesson))) throw new Error("Invalid Chess lesson.");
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
        $("chess-invitations").dataset.game = "";
        invitationCreators = [];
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
    if (!host) common.updateHostIdleNotice(client, "chess", credentials.token, credentials.connection);
    if (!studio) window.StoryBridgePlayerTips?.update(!next.ended);
    if (!studio) updateTurnAnnouncement(current, next);
    if (!current || current.id !== next.id || next.state.phase !== "finished" ||
        current.state.phase !== "finished" || current.revision !== next.revision) replayIndex = null;
    const newPracticeId = next.state.practice?.id || "";
    if (newPracticeId !== practiceId) {
      practiceId = newPracticeId;
      practiceBoard = newPracticeId ? practiceEngine(next.state.practice.lesson) : null;
      practiceFeedback = ""; practiceSolved = false; selected = ""; inspected = "";
    }
    const invitationsChanged = studio && (!current || current.id !== next.id ||
      current.invitationVersion !== next.invitationVersion);
    if (!current || current.id !== next.id) {
      selected = ""; inspected = "";
      flipped = next.state.fen?.split(" ")[1] === "b";
      if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
      backgroundUrl = ""; artKey = "";
      $("chess-themed").checked = true;
      if (studio) {
        $("chess-background-preview").removeAttribute("src"); $("chess-background-preview").classList.add("hidden");
        $("chess-host-controls").classList.remove("hidden");
      }
    }
    if (current && (next.id !== current.id || next.revision !== current.revision)) { selected = ""; inspected = ""; }
    if (!studio && (!current || disconnected)) message("");
    current = next;
    if (studio && !current.ended) {
      if (invitationsChanged) {
        $("chess-invitations").dataset.game = "";
        invitationCreators = [];
      }
      const resumeKey = "storybridge.chess.resume." + current.id;
      const hostKey = "storybridge.chess.host." + current.id;
      const pendingKey = localStorage.getItem(resumeKey) ? resumeKey :
        !localStorage.getItem(hostKey) ? "storybridge.chess.pending." + userId : null;
      const saved = pendingKey && localStorage.getItem(pendingKey);
      if (saved) {
        const players = JSON.parse(saved);
        if (!Array.isArray(players) || players.some(player => !/^[a-f0-9]{64}$/.test(player.token))) {
          throw new Error("The pending Chess invitations are invalid.");
        }
        const matches = await rpc("chess_restore_invitations", {p_id: current.id,
          p_hashes: await Promise.all(players.map(player => common.hashToken(player.token)))});
        if (matches) {
          localStorage.setItem(hostKey, saved);
          localStorage.removeItem(pendingKey);
          $("chess-invitations").dataset.game = "";
        } else if (pendingKey === resumeKey) throw new Error("Chess reactivation details changed in another browser. Reopen the game in the browser that reactivated it.");
      }
      if (invitationsChanged && localStorage.getItem(hostKey)) {
        const players = savedPlayers();
        const matches = await rpc("chess_restore_invitations", {p_id: current.id,
          p_hashes: await Promise.all(players.map(player => common.hashToken(player.token)))});
        if (!matches) {
          localStorage.removeItem(hostKey);
          message("Player codes changed. Use the browser that reactivated this Chess game.");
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
  !current.state.practice && current.slot === activeSlot(current.state) && !busy && !disconnected); }
function updateTurnAnnouncement(previous, next) {
  if (next.ended || next.state.phase !== "playing" || next.state.practice) {
    turnAnnouncement++;
    $("chess-turn-announcement").classList.add("hidden");
    return;
  }
  if (previous && previous.id === next.id && previous.state.phase === "playing" && !previous.state.practice &&
      previous.state.moves.length === next.state.moves.length) return;
  const turn = ++turnAnnouncement;
  $("chess-turn-announcement-text").textContent = next.state.names[activeSlot(next.state)] + "'s Turn";
  $("chess-turn-announcement").classList.remove("hidden");
  window.setTimeout(() => {
    if (turn === turnAnnouncement) $("chess-turn-announcement").classList.add("hidden");
  }, 2000);
}
function playerConnection(index) {
  if (disconnected || !Array.isArray(current.connected)) return "Unknown";
  if (index === current.slot) return "Connected";
  const player = current.connected.find(entry => entry?.slot === index);
  return typeof player?.connected !== "boolean" ? "Unknown" : player.connected ? "Connected" : "Waiting";
}
function allPlayersConnected() {
  return current.state.names.every((_, index) => playerConnection(index) === "Connected");
}
function renderHostPlayerStart() {
  const start = $("chess-player-start");
  const ready = current && !current.ended && current.state.phase === "lobby" && allPlayersConnected();
  start.classList.toggle("hidden", !ready);
  start.disabled = !ready || busy || disconnected || current.generating;
}
function renderTeams(state, active) {
  const teams = ["w", "b"].map((color, team) => {
    const section = document.createElement("section"), title = document.createElement("h3"), list = document.createElement("ol");
    const colorName = color === "w" ? "White" : "Black";
    title.textContent = (studio ? colorName + " team" : "Team " + (team + 1) + " - " + colorName) +
      (state.teams[color].includes(current.slot) ? " (your team)" : "");
    if (!studio) list.className = "chess-team-players";
    state.teams[color].forEach(index => {
      const item = document.createElement("li"), isActive = state.phase === "playing" && !state.practice && active === index;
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
        if (hostPlayer) {
          const connection = document.createElement("span");
          connection.className = "chess-player-connection";
          connection.textContent = playerConnection(index);
          if (connection.textContent === "Connected") connection.className += " is-connected";
          item.appendChild(connection);
        }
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
    if (state.phase === "playing" && !state.practice) {
      const next = document.createElement("p");
      next.className = "tiny-note";
      next.textContent = "Next for " + colorName + ": " + state.names[nextTeamSlot(state, color)];
      section.appendChild(next);
    }
    return section;
  });
  $("chess-teams").replaceChildren(...teams);
}
const pieceShapes = {
  k: "M29 5h6v7h6v5h-6v7c6 2 9 7 8 12l-3 10H24l-3-10c-1-5 2-10 8-12v-7h-6v-5h6z",
  q: "M13 16l9 9 5-6 5-11 5 11 5 6 9-9-5 24-4 6H22l-4-6z",
  r: "M15 10h8v6h5v-6h8v6h5v-6h8v15l-5 5v16H20V30l-5-5z",
  b: "M32 6c-3 4-9 10-9 17 0 4 2 7 5 9l-7 14h22l-7-14c3-2 5-5 5-9 0-7-6-13-9-17z",
  n: "M17 46c1-8 3-14 8-18l-7-4 5-8 8-7 12 4 5 9-3 8-7-4 1 11 5 9z",
  p: "M32 11a9 9 0 0 1 5 16c2 5 5 10 8 19H19c3-9 6-14 8-19a9 9 0 0 1 5-16z"
};
function pieceVisual(piece) {
  const namespace = "http://www.w3.org/2000/svg";
  const visual = document.createElementNS(namespace, "svg");
  visual.setAttribute("class", "chess-piece-icon " + (piece.color === "w" ? "white" : "black"));
  visual.setAttribute("viewBox", "0 0 64 64");
  for (const shape of [pieceShapes[piece.type], "M18 45h28l3 5v4H15v-4z", "M13 54h38v5H13z"]) {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", shape); visual.appendChild(path);
  }
  if (piece.type === "n" || piece.type === "b") {
    const detail = document.createElementNS(namespace, "path");
    detail.setAttribute("class", "chess-piece-detail");
    detail.setAttribute("d", piece.type === "n" ? "M30 19h1" : "M29 17l7 7");
    visual.appendChild(detail);
  }
  visual.setAttribute("aria-hidden", "true");
  return visual;
}
function renderCaptured(engine) {
  const captured = {w: [], b: []};
  engine.history({verbose: true}).forEach(move => {
    if (!move.captured) return;
    const color = move.color === "w" ? "b" : "w", piece = {color, type: move.captured};
    const item = document.createElement("li");
    item.setAttribute("aria-label", (color === "w" ? "White " : "Black ") + pieceNames[piece.type]);
    item.title = (color === "w" ? "White " : "Black ") + pieceNames[piece.type];
    item.appendChild(pieceVisual(piece));
    captured[color].push(item);
  });
  $("chess-captured-white").replaceChildren(...captured.w);
  $("chess-captured-black").replaceChildren(...captured.b);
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
  if (studio) {
    const connected = state.names.filter((_, index) => playerConnection(index) === "Connected").length;
    $("chess-checkin-summary").textContent = disconnected ? "Player connections unknown. Check your connection." :
      connected + " of " + state.names.length + " players connected. Private codes and connection controls are below.";
    $("chess-next-step").textContent = current.ended ? "The game has ended. Create a new game when ready." :
      disconnected ? "Reconnect before changing the game." :
      busy || current.generating ? "Wait for the current action to finish and check its status." :
      state.practice ? "Players can solve the lesson independently. Choose End Practice to return to the game." :
      state.phase === "finished" ? "Review the moves or prepare a rematch. End the game when everyone is ready." :
      state.phase === "lobby" ? connected === state.names.length ? "All players are connected. Choose Start Game." :
        "Share private codes and wait for every player to connect, then start the game." :
      "Follow the highlighted player's turn. Use Play as Host to join your team, or guide the players from here.";
  }
  const artReady = Boolean(backgroundUrl && artKey === current.id + ":" + (current.artVersion || "approved"));
  $("chess-arena").style.backgroundImage = artReady && $("chess-themed").checked &&
    (current.artApproved || !host) ? `url("${backgroundUrl}")` : "";
  $("chess-game-title").textContent = current.ended ? "Game ended" : "Chess - " + current.theme;
  if (current.ended) {
    $("chess-replay").classList.add("hidden");
    $("chess-rematch-controls").classList.add("hidden");
    $("chess-practice").classList.add("hidden");
    $("chess-turn").textContent = "Your host ended this game.";
    $("chess-board").replaceChildren();
    $("chess-captured-white").replaceChildren();
    $("chess-captured-black").replaceChildren();
    $("chess-teams").replaceChildren();
    $("chess-moves").replaceChildren();
    $("chess-own-player").textContent = "";
    $("chess-piece-help").textContent = "";
    scene?.setVisible(false);
    $("chess-scene").classList.add("hidden");
    ["chess-draw","chess-offer-draw","chess-decline-draw","chess-resign"].forEach(id => { $(id).disabled = true; });
    if (studio) $("chess-host-controls").classList.add("hidden");
    if (hostPlayer) renderHostPlayerStart();
    return;
  }
  $("chess-practice").classList.remove("hidden");
  const practice = state.practice && practiceBoard;
  const lesson = practice ? LESSONS[state.practice.lesson] : null;
  const replaying = state.phase === "finished" && !practice;
  const position = replayIndex === null ? state.moves.length : Math.min(replayIndex, state.moves.length);
  const engine = practice || (replaying ? replayEngine(state, position) : engineFor(state));
  $("chess-practice-host").classList.toggle("hidden", !host || state.phase === "finished");
  $("chess-practice-start").disabled = busy || disconnected;
  $("chess-practice-stop").classList.toggle("hidden", !practice);
  $("chess-practice-stop").disabled = busy || disconnected;
  $("chess-practice-active").classList.toggle("hidden", !practice);
  $("chess-practice-title").textContent = lesson ? lesson.title + " Practice" : "";
  $("chess-practice-prompt").textContent = lesson ? lesson.prompt : "";
  $("chess-practice-feedback").textContent = practiceFeedback;
  $("chess-replay").classList.toggle("hidden", !replaying);
  $("chess-replay-position").textContent = "Move " + position + " of " + state.moves.length;
  $("chess-replay-previous").disabled = position === 0;
  $("chess-replay-next").disabled = position === state.moves.length;
  const last = engine.history({verbose: true}).at(-1);
  const lastMove = last ? [last.from, last.to] : [];
  const inspectedPiece = inspected ? engine.get(inspected) : null;
  $("chess-piece-help").textContent = inspectedPiece ? pieceNames[inspectedPiece.type] + ": " + pieceHelp[inspectedPiece.type] :
    engine.isCheck() && state.phase === "playing" ? "Check! Protect your king by moving it, blocking the attack or capturing the attacker, if legal." : "";
  if (!$("chess-pin").checked) flipped = !practice && engine.turn() === "b";
  const slot = activeSlot(state);
  $("chess-turn").textContent = disconnected ? "Connection interrupted. Moves are disabled until the next successful refresh." :
    practice ? "Practice time! Each player solves independently. The game is paused." :
    state.phase === "finished" ? state.result : state.phase === "lobby" ?
      (hostPlayer ? current.generating ? "Waiting for background generation." :
        allPlayersConnected() ? "All players connected. Start the game." : "Waiting for players to connect." :
        "Waiting for your host to start. Team order is fixed.") :
      (engine.turn() === "w" ? "White" : "Black") + ": " + state.names[slot] + "'s turn" +
        (current.slot === slot ? " - your move!" : "") + (engine.isCheck() ? " - check!" : "");
  $("chess-own-player").textContent = current.slot === null ? "You are spectating" :
    state.names[current.slot] + " - " + (state.teams.w.includes(current.slot) ? "White team" : "Black team");
  renderTeams(state, slot);
  renderCaptured(engine);
  const files = flipped ? "hgfedcba" : "abcdefgh";
  const ranks = flipped ? "12345678" : "87654321";
  const legal = selected && (canMove() || (practice && !practiceSolved)) ? engine.moves({square: selected, verbose: true}).map(move => move.to) : [];
  const squares = [];
  for (const rank of ranks) for (const file of files) {
    const square = file + rank, piece = engine.get(square), button = document.createElement("button");
    button.type = "button";
    button.className = "chess-square" + ((file.charCodeAt(0) + Number(rank)) % 2 === 0 ? " dark" : "") +
      (lastMove.includes(square) ? " last-move" : "") + (selected === square ? " selected" : "") +
      ($("chess-hints").checked && legal.includes(square) ? " legal" : "");
    button.setAttribute("aria-label", square.toUpperCase() + (piece ? ": " + (piece.color === "w" ? "White " : "Black ") + pieceNames[piece.type] : ": empty") +
      ($("chess-hints").checked && legal.includes(square) ? ", legal destination" : "") +
      (lastMove.includes(square) ? ", last move" : ""));
    button.setAttribute("aria-pressed", String(selected === square));
    const coordinate = document.createElement("span");
    coordinate.className = "chess-coordinate"; coordinate.textContent = square.toUpperCase(); coordinate.setAttribute("aria-hidden", "true");
    if (piece) {
      const visual = pieceVisual(piece), badge = document.createElement("span");
      badge.className = "chess-badge" + (piece.color === "b" ? " black" : ""); badge.textContent = piece.type === "k" ? "\u{1f451}" : piece.type === "n" ? "K" : piece.type.toUpperCase();
      badge.setAttribute("aria-hidden", "true");
      button.append(visual, badge);
    }
    button.appendChild(coordinate);
    button.addEventListener("click", () => selectSquare(square));
    squares.push(button);
  }
  const focused = document.activeElement?.getAttribute("aria-label")?.slice(0,2).toLowerCase();
  $("chess-board").replaceChildren(...squares);
  if (focused && /^[a-h][1-8]$/.test(focused)) squares.find(square => square.getAttribute("aria-label").startsWith(focused.toUpperCase() + ":"))?.focus({preventScroll: true});
  const show3D = Boolean(scene && $("chess-3d").checked && !sceneFailed);
  $("chess-board").classList.toggle("chess-board-accessible", show3D);
  $("chess-scene").classList.toggle("hidden", !show3D);
  scene?.setVisible(show3D);
  if (show3D) {
    try {
      scene.update({position: engine.board().flat().filter(Boolean), selected,
        legal: $("chess-hints").checked ? [...new Set(legal)] : [], lastMove, side: flipped ? "b" : "w",
        theme: current.theme || ""});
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
  $("chess-themed").disabled = !artReady || (host && !current.artApproved);
  $("chess-rematch-controls").classList.toggle("hidden", !host || state.phase !== "finished");
  $("chess-rematch").disabled = busy || disconnected;
  if (hostPlayer) renderHostPlayerStart();
  if (studio) {
    $("chess-background-preview").alt = current.artApproved ? "Approved themed chess background" : "Unapproved themed chess background";
    $("chess-background-preview").classList.toggle("hidden", !artReady);
    $("chess-start").disabled = busy || codeBusy || state.phase !== "lobby" || current.generating;
    $("chess-save").disabled = busy || codeBusy || state.phase !== "playing";
    $("chess-generate-art").disabled = busy || state.phase !== "lobby" || current.generating;
    $("chess-art-review").classList.toggle("hidden", state.phase !== "lobby");
    $("chess-approve-art").classList.toggle("hidden", !current.hasArt || current.artApproved || state.phase !== "lobby");
    $("chess-approve-art").disabled = busy || current.generating || !artReady;
    $("chess-art-status").textContent = current.generating ? "Generating background; wait before starting." :
      current.artApproved ? "Background approved." :
        current.hasArt ? "Review the background. If it is unsuitable, do not approve; regenerate or continue without it." : "Classic pieces are ready.";
    renderInvitations();
  }
}
async function loadArt() {
  const key = current.id + ":" + (current.artVersion || "approved");
  if (artKey === key || artLoading) return;
  const id = current.id;
  artLoading = true;
  try {
    const artwork = await rpc("chess_art", {p_id: id, p_token: host ? null : credentials.token,
      p_connection: host ? null : credentials.connection});
    if (current?.id !== id) return;
    if (!artwork || typeof artwork.background !== "string" || artwork.background.length > 2900000) throw new Error("Invalid Chess background response.");
    function imageUrl(encoded) {
      const bytes = Uint8Array.from(atob(encoded.replace(/\s/g,"")), character => character.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], {type: "image/jpeg"}));
    }
    const backdrop = imageUrl(artwork.background);
    try {
      const background = new Image(); background.src = backdrop; await background.decode();
    } catch (error) { URL.revokeObjectURL(backdrop); throw error; }
    if (current?.id !== id || current.ended || (current.artVersion && key !== current.id + ":" + current.artVersion)) {
      URL.revokeObjectURL(backdrop); return;
    }
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    backgroundUrl = backdrop; artKey = key;
    if (studio) {
      $("chess-background-preview").src = backdrop; $("chess-background-preview").classList.remove("hidden");
    }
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
function confirmMove(move) {
  if (!$("chess-confirm-moves").checked) return Promise.resolve(true);
  const dialog = $("chess-move-confirm");
  $("chess-move-confirm-message").textContent = "Move " + pieceNames[move.piece] + " from " + move.from.toUpperCase() + " to " + move.to.toUpperCase() +
    (move.captured ? ", capturing the " + pieceNames[move.captured] : "") + "?";
  if (typeof dialog.showModal !== "function") return Promise.resolve(window.confirm($("chess-move-confirm-message").textContent));
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), {once: true});
    dialog.showModal();
  });
}
async function selectSquare(square) {
  if ($("chess-promotion").open) return;
  if (!current || current.ended) return;
  if (current.state.practice && practiceBoard) {
    if (disconnected || busy || practiceSolved) return;
    const piece = practiceBoard.get(square), lesson = LESSONS[current.state.practice.lesson];
    if (piece?.color === "w") {
      selected = selected === square ? "" : square; inspected = selected; render(); return;
    }
    if (!selected) { practiceFeedback = "Choose the piece named in the lesson."; render(); return; }
    if (selected === lesson.from && square === lesson.to) {
      practiceBoard.move({from: selected, to: square});
      practiceSolved = true; practiceFeedback = "Well done! You solved this lesson.";
    } else {
      practiceFeedback = "Try again. Follow the squares in the lesson.";
    }
    selected = ""; render(); return;
  }
  const engine = engineFor(current.state), piece = engine.get(square);
  if (!canMove()) {
    inspected = piece ? square : "";
    render();
    message("Wait for your turn and a connected game.");
    return;
  }
  if (piece?.color === engine.turn()) {
    selected = selected === square ? "" : square;
    inspected = selected;
    render();
    return;
  }
  if (!selected && piece) { inspected = square; render(); message("Select one of your team's pieces to move."); return; }
  if (!selected) { message("Select one of your team's pieces first."); return; }
  const from = selected;
  const move = engine.moves({square: from, verbose: true}).find(candidate => candidate.to === square);
  if (!move) { message("That move is not legal. Choose another square."); return; }
  const revision = current.revision, id = current.id;
  const promotion = move.isPromotion() ? await promote() : "q";
  if (promotion === "cancel") return;
  if (!current || current.id !== id || current.revision !== revision || !canMove()) { message("The game changed. Choose your move again."); return; }
  if (!await confirmMove(move)) return;
  if (!current || current.id !== id || current.revision !== revision || !canMove()) { message("The game changed. Choose your move again."); return; }
  await perform(() => invoke({type: "play", id: current.id, revision: current.revision,
    asHost: host, token: credentials?.token, connection: credentials?.connection,
    action: {type: "move", from, to: square, promotion}}), "Move confirmed.");
}
async function perform(action, success) {
  if (busy) return;
  busy = true;
  if (studio) $("chess-reset-fields").disabled = true;
  if (current) render();
  try { await action(); message(success); selected = ""; }
  catch (error) { errorMessage(error); }
  finally {
    busy = false;
    if (studio) $("chess-reset-fields").disabled = false;
    await refresh();
    if (current) render();
  }
}
async function switchChessMode(event) {
  event.preventDefault();
  if (busy || codeBusy || syncing) { message("Wait for the current action to finish before switching modes."); return; }
  busy = true;
  try {
    const snapshot = await rpc("chess_host_snapshot", {p_id: null});
    if (snapshot && !snapshot.ended) {
      const decision = await common.chooseModeSwitch("Chess", 1, snapshot.state.phase === "playing");
      if (decision === "stay") return;
      if (decision === "save" && snapshot.state.phase !== "playing") throw new Error("This Chess game cannot be saved yet.");
      await rpc(decision === "save" ? "chess_save_close" : "chess_end", {p_id: snapshot.id});
      localStorage.removeItem("storybridge.chess.host." + snapshot.id);
      if (await rpc("chess_host_snapshot", {p_id: null})) throw new Error("Another Chess game is active. Check it before switching modes.");
    }
    window.location.assign("host.html");
  } catch (error) { errorMessage(error); }
  finally { busy = false; await refresh(); }
}
function savedPlayers() {
  const value = localStorage.getItem("storybridge.chess.host." + current.id);
  if (!value) return null;
  const data = JSON.parse(value);
  if (!Array.isArray(data) || data.length !== current.state.names.length || data.some(player => !player || !/^[a-f0-9]{64}$/.test(player.token))) {
    throw new Error("Saved Chess invitations are invalid. Use the browser that created this game.");
  }
  return data;
}
function renderInvitations() {
  const container = $("chess-invitations");
  container.dataset.invitationsOpen = String(current.state.phase !== "finished" && !current.ended);
  container.dataset.expectedCount = String(current.state.names.length);
  const invitationsDisabled = busy || codeBusy || current.state.phase === "finished" || current.ended;
  $("chess-generate-codes").disabled = invitationsDisabled;
  invitationCreators.forEach(entry => { entry.button.disabled = invitationsDisabled; });
  if (container.dataset.game === current.id) return;
  container.replaceChildren();
  delete container.dataset.game;
  invitationCreators = [];
  let players;
  try { players = savedPlayers(); }
  catch (error) { $("chess-generate-codes").disabled = true; errorMessage(error); return; }
  if (!players) {
    $("chess-generate-codes").disabled = true;
    container.textContent = "Player codes are unavailable in this browser. Open the browser that created this game.";
    return;
  }
  container.dataset.game = current.id;
  players.forEach((player, slot) => {
    const id = current.id, playerName = current.state.names[slot];
    const row = document.createElement("section"), name = document.createElement("strong"), code = document.createElement("span"),
      button = document.createElement("button"), copy = document.createElement("button"), codeRow = document.createElement("div"),
      notice = document.createElement("p");
    row.className = "game-invitation";
    name.textContent = playerName + (slot === current.slot ? " (Chess Master)" : "");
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
    const entry = {button, hasCode: () => !copy.disabled, generate: async () => {
      if (!current || current.id !== id || current.ended || current.state.phase === "finished") {
        throw new Error("Invitations are closed for this game.");
      }
      const previous = savedPlayers();
      if (!previous || previous[slot].token !== player.token) throw new Error("The saved Chess invitations changed.");
      delete previous[slot].joinCode;
      localStorage.setItem("storybridge.chess.host." + id, JSON.stringify(previous));
      copy.disabled = true;
      code.textContent = "No code shown";
      notice.textContent = "Creating a private code...";
      const value = common.makeJoinCode(), encrypted = await common.encryptJoinToken(value, player.token);
      await rpc("chess_create_code", {p_id: id, p_slot: slot, p_token_hash: await common.hashToken(player.token),
        p_code_hash: await common.hashToken(value), p_encrypted: encrypted.encryptedToken, p_iv: encrypted.iv});
      if (!current || current.id !== id || current.ended || current.state.phase === "finished") {
        throw new Error("The game changed while creating this code.");
      }
      code.textContent = value.slice(0,5) + "-" + value.slice(5);
      copy.disabled = false;
      const saved = savedPlayers();
      if (!saved || saved[slot].token !== player.token) throw new Error("The displayed code is available, but could not be saved.");
      saved[slot].joinCode = code.textContent;
      localStorage.setItem("storybridge.chess.host." + id, JSON.stringify(saved));
      notice.textContent = "One use; expires in two hours. If already used, choose New code to join again.";
    }, notice};
    invitationCreators.push(entry);
    button.addEventListener("click", () => generateCodes([entry], false));
    codeRow.append(code, copy, button);
    row.append(name, codeRow, notice);
    container.appendChild(row);
  });
}
async function generateCodes(entries, missingOnly) {
  if (busy || codeBusy || !current || current.ended || current.state.phase === "finished") return;
  const pending = entries.filter(entry => !missingOnly || !entry.hasCode());
  if (!pending.length) { message("All displayed player codes are already available. Choose New code for an individual replacement."); return; }
  const id = current.id;
  codeBusy = true;
  $("chess-generate-codes").disabled = true;
  $("chess-save").disabled = true;
  $("chess-start").disabled = true;
  invitationCreators.forEach(entry => { entry.button.disabled = true; });
  let failures = 0;
  try {
    for (const entry of pending) {
      if (!current || current.id !== id || current.ended || current.state.phase === "finished") {
        failures += pending.length - pending.indexOf(entry);
        break;
      }
      try { await entry.generate(); }
      catch (error) {
        failures++;
        console.error("Could not create Chess invitation", error);
        entry.notice.textContent = "Couldn't create or save this code: " + (error.message || "Connection failed.") + " Choose New code to retry.";
      }
    }
    message(failures ? "Some player codes could not be created or saved. Check the messages beside them." :
      "Private player codes are ready. Share each code only with its player.");
  } finally {
    codeBusy = false;
    if (current && current.id === id && !current.ended && current.state.phase !== "finished") {
      $("chess-generate-codes").disabled = false;
      $("chess-save").disabled = busy || current.state.phase !== "playing";
      $("chess-start").disabled = busy || current.state.phase !== "lobby" || current.generating;
      invitationCreators.forEach(entry => { entry.button.disabled = false; });
    }
  }
}
async function loadSavedGames() {
  const games = await rpc("chess_saved_games", {});
  if (!Array.isArray(games) || games.some(game => !game || typeof game.id !== "string" ||
      typeof game.theme !== "string" || ![2,4,6,8,10].includes(game.player_count) ||
      !Number.isFinite(Date.parse(game.saved_until)))) throw new Error("Saved Chess games could not be read.");
  const list = $("chess-saved-games");
  list.replaceChildren();
  if (!games.length) {
    const empty = document.createElement("li"); empty.textContent = "No saved Chess games.";
    list.appendChild(empty);
    return;
  }
  games.forEach(game => {
    const item = document.createElement("li"), info = document.createElement("div"),
      title = document.createElement("strong"), status = document.createElement("span"),
      actions = document.createElement("div"), resume = document.createElement("button"),
      end = document.createElement("button");
    item.className = "active-session-item"; actions.className = "active-session-actions";
    title.textContent = game.theme;
    status.textContent = "Saved until " + new Date(game.saved_until).toLocaleString();
    info.append(title, status);
    resume.type = "button"; resume.className = "button button-outline"; resume.textContent = "Reactivate";
    resume.addEventListener("click", () => reactivateGame(game));
    end.type = "button"; end.className = "button button-outline"; end.textContent = "End game";
    end.addEventListener("click", async () => {
      if (busy || codeBusy || !window.confirm("Permanently end this saved Chess game and delete its board and artwork?")) return;
      await perform(async () => {
        await rpc("chess_end", {p_id: game.id});
        localStorage.removeItem("storybridge.chess.resume." + game.id);
        await loadSavedGames();
      }, "Saved Chess game ended.");
    });
    actions.append(resume, end); item.append(info, actions); list.appendChild(item);
  });
}
async function reactivateGame(game) {
  if (busy || codeBusy) return;
  if (current && !current.ended) { message("Save or end the active Chess game before reactivating another."); return; }
  if (!window.confirm("Reactivate this Chess game? Everyone will need a new player code.")) return;
  const key = "storybridge.chess.resume." + game.id;
  let activated = false;
  busy = true;
  $("chess-reset-fields").disabled = true;
  try {
    const stored = localStorage.getItem(key);
    const players = stored ? JSON.parse(stored) : Array.from({length: game.player_count}, () => ({token: common.makeToken()}));
    if (!Array.isArray(players) || players.length !== game.player_count ||
        players.some(player => !player || !/^[a-f0-9]{64}$/.test(player.token))) {
      throw new Error("The saved Chess reactivation details are invalid.");
    }
    localStorage.setItem(key, JSON.stringify(players));
    await rpc("chess_reactivate", {p_id: game.id,
      p_hashes: await Promise.all(players.map(player => common.hashToken(player.token)))});
    localStorage.setItem("storybridge.chess.host." + game.id, JSON.stringify(players));
    localStorage.removeItem(key);
    current = null;
    activated = true;
  } catch (error) {
    if (error.message && error.message.includes("Chess invitations must be new")) {
      try {
        localStorage.removeItem(key);
        errorMessage(new Error("The earlier reactivation details are no longer valid. Select Reactivate again for new player codes."));
      } catch (storageError) {
        errorMessage(new Error("Could not clear the earlier reactivation details. Check browser storage and try again. " + storageError.message));
      }
    } else {
      errorMessage(new Error("Couldn't confirm reactivation. Refresh Chess Studio to recover it. " + (error.message || "")));
    }
  } finally {
    busy = false;
    $("chess-reset-fields").disabled = false;
  }
  await refresh();
  try { await loadSavedGames(); } catch (error) { errorMessage(error); }
  if (activated && current && current.id === game.id) {
    $("chess-setup").open = false;
    await generateCodes(invitationCreators, true);
  }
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
  $("chess-reset-fields").addEventListener("click", () => {
    if (busy) return;
    $("chess-concept").value = "";
    if (!current || current.ended) {
      $("chess-names").querySelectorAll('input[type="text"]').forEach(input => { input.value = ""; });
    }
    message(current && !current.ended ? "Theme idea cleared. The active game is unchanged." :
      "Theme idea and player names cleared.");
  });
  function updateThemeFields() {
    const custom = $("chess-theme").value === "custom";
    $("chess-custom-theme").hidden = !custom;
    $("chess-concept").required = custom;
  }
  updateThemeFields();
  $("chess-theme").addEventListener("change", updateThemeFields);
  $("chess-generate-codes").addEventListener("click", () => generateCodes(invitationCreators, true));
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
        theme: preset === "custom" ? idea : preset});
      localStorage.setItem("storybridge.chess.host." + data.id, JSON.stringify(players));
      localStorage.removeItem(pendingKey);
      $("chess-setup").open = false;
    }, "Chess game created. Teams and turn order are fixed.");
    $("chess-create-button").disabled = Boolean(current && !current.ended);
  });
  $("chess-start").addEventListener("click", () => perform(() => rpc("chess_start", {p_id: current.id}), "Game started."));
  $("chess-return-modes").addEventListener("click", switchChessMode);
  $("chess-sign-out").addEventListener("click", async () => {
    if (busy || codeBusy || syncing) { message("Wait for the current action to finish before signing out."); return; }
    if (!common.confirmHostSignOut()) return;
    busy = true;
    try { await common.signOutHost(client); window.location.assign("host.html"); }
    catch (error) { errorMessage(error); }
    finally { busy = false; if (current) render(); }
  });
  $("chess-save").addEventListener("click", () => {
    if (!current || busy || codeBusy || current.state.phase !== "playing" ||
        !window.confirm("Save this Chess game for eight days and disconnect everyone? New player codes will be needed to resume.")) return;
    const id = current.id;
    perform(async () => {
      await rpc("chess_save_close", {p_id: id});
      current = null;
      $("chess-invitations").dataset.game = "";
      localStorage.removeItem("storybridge.chess.host." + id);
      await loadSavedGames();
    }, "Chess game saved and closed for eight days. Reactivate it to share new player codes.");
  });
  $("chess-end").addEventListener("click", () => {
    if (!current || busy || !window.confirm("End Chess for everyone? This deletes the board and artwork.")) return;
    const id = current.id;
    perform(async () => { await rpc("chess_end", {p_id: id}); localStorage.removeItem("storybridge.chess.host." + id);
      current = null; $("chess-invitations").dataset.game = ""; }, "Chess game ended.");
  });
  $("chess-generate-art").addEventListener("click", () => {
    if (!current || !window.confirm("Generate a themed background with OpenAI? Review it before approving.")) return;
    perform(() => invoke({type: "art", id: current.id}), "Background generated. Review it before approving.");
  });
  $("chess-approve-art").addEventListener("click", () => perform(() =>
    rpc("chess_approve_art", {p_id: current.id, p_version: current.artVersion}), "Background approved."));
} else {
  $("chess-retry").addEventListener("click", refresh);
  if (hostPlayer) $("chess-player-start").addEventListener("click", () => {
    if (!current || current.ended || current.state.phase !== "lobby" || busy || disconnected ||
        current.generating || !allPlayersConnected()) return;
    perform(() => rpc("chess_start", {p_id: current.id}), "Game started.");
  });
}
$("chess-hints").addEventListener("change", () => { if (current) render(); });
$("chess-practice-start").addEventListener("click", () => {
  if (!host || !current || current.ended || current.state.phase === "finished" || busy || disconnected) return;
  perform(() => rpc("chess_set_practice", {p_id: current.id, p_revision: current.revision,
    p_lesson: $("chess-practice-lesson").value}), "Lesson shared.");
});
$("chess-practice-stop").addEventListener("click", () => {
  if (!host || !current?.state.practice || busy || disconnected) return;
  perform(() => rpc("chess_set_practice", {p_id: current.id, p_revision: current.revision,
    p_lesson: null}), "Practice ended. The game position is unchanged.");
});
$("chess-practice-reset").addEventListener("click", () => {
  if (!current?.state.practice) return;
  practiceBoard = practiceEngine(current.state.practice.lesson);
  practiceFeedback = ""; practiceSolved = false; selected = ""; inspected = ""; render();
});
$("chess-rematch").addEventListener("click", () => {
  if (!host || !current || current.ended || current.state.phase !== "finished" || busy || disconnected) return;
  perform(() => rpc("chess_rematch", {p_id: current.id, p_revision: current.revision,
    p_swap: $("chess-rematch-swap").checked}), "Rematch prepared. Start when players are ready.");
});
$("chess-replay-previous").addEventListener("click", () => {
  if (!current || current.ended || current.state.phase !== "finished") return;
  replayIndex = Math.max(0, (replayIndex ?? current.state.moves.length) - 1);
  render();
});
$("chess-replay-next").addEventListener("click", () => {
  if (!current || current.ended || current.state.phase !== "finished") return;
  replayIndex = Math.min(current.state.moves.length, (replayIndex ?? current.state.moves.length) + 1);
  render();
});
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
    const {createChessScene} = await import("./chess-scene.mjs?v=13");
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
    const session = await common.getHostSession(client);
    if (session.error) throw session.error;
    if (!session.data.session) { message("Sign in through mode selection to use Chess Studio."); return; }
    const result = await client.auth.getUser();
    if (result.error || !result.data.user) {
      message("Sign in through mode selection to use Chess Studio."); return;
    }
    userId = result.data.user.id;
    common.updateConnectionStatus(true);
    if (studio) $("chess-create-button").disabled = false;
    message(studio ? "Create a game or continue your active Chess game." : "Connecting to your Chess game...");
    if (studio) await loadSavedGames();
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
  if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    backgroundUrl = ""; artKey = "";
    initializeScene(); refresh();
  }
});
initialize().catch(errorMessage);
