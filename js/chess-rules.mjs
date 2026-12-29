import { Chess } from "./vendor/chess/chess.mjs";

export const COUNTS = [2, 4, 6, 8, 10];
export const THEMES = ["Enchanted forest", "Space station", "Underwater kingdom", "Medieval castle"];

export function createGame(names, randomInt) {
  if (!Array.isArray(names) || !COUNTS.includes(names.length) ||
      names.some(name => typeof name !== "string" || !name.trim() || name.length > 24)) {
    throw new Error("Choose 2, 4, 6, 8 or 10 players with names up to 24 characters.");
  }
  const order = names.map((_name, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const pick = randomInt(i + 1);
    if (!Number.isInteger(pick) || pick < 0 || pick > i) throw new Error("Invalid random team assignment.");
    [order[i], order[pick]] = [order[pick], order[i]];
  }
  return { names: names.map(name => name.trim()), teams: { w: order.slice(0, order.length / 2),
    b: order.slice(order.length / 2) }, moves: [], fen: new Chess().fen(), phase: "lobby", result: "", drawOffer: null };
}

export function engineFor(state) {
  const engine = new Chess();
  for (const move of state.moves) engine.move(move);
  if (engine.fen() !== state.fen) throw new Error("The chess position does not match its move history.");
  return engine;
}

export function replayEngine(state, moveCount) {
  if (!Number.isInteger(moveCount) || moveCount < 0 || moveCount > state.moves.length) {
    throw new Error("Invalid replay position.");
  }
  const engine = new Chess();
  for (const move of state.moves.slice(0, moveCount)) engine.move(move);
  return engine;
}

export function activeSlot(state) {
  const color = state.fen.split(" ")[1];
  const team = state.teams[color];
  return team[Math.floor(state.moves.length / 2) % team.length];
}

export function nextTeamSlot(state, color) {
  const completed = color === "w" ? Math.ceil(state.moves.length / 2) : Math.floor(state.moves.length / 2);
  const active = state.fen.split(" ")[1] === color;
  const team = state.teams[color];
  return team[(completed + (active ? 1 : 0)) % team.length];
}

export function play(state, slot, action) {
  if (state.phase !== "playing") throw new Error("The game is not in progress.");
  if (slot !== activeSlot(state)) throw new Error("It is not your turn.");
  const engine = engineFor(state);
  const next = structuredClone(state);
  if (action.type === "offer_draw") {
    if (state.drawOffer) throw new Error("A draw offer is already pending.");
    next.drawOffer = engine.turn();
    return next;
  }
  if (action.type === "accept_draw" || action.type === "decline_draw") {
    if (!state.drawOffer || state.drawOffer === engine.turn()) throw new Error("There is no opposing draw offer.");
    next.drawOffer = null;
    if (action.type === "accept_draw") {
      next.phase = "finished";
      next.result = "Draw by agreement.";
    }
    return next;
  }
  if (action.type === "resign") {
    next.phase = "finished";
    next.result = engine.turn() === "w" ? "Black wins by resignation." : "White wins by resignation.";
    return next;
  }
  if (action.type === "claim_draw") {
    if (!engine.isThreefoldRepetition() && !engine.isDrawByFiftyMoves()) {
      throw new Error("A draw cannot be claimed in this position.");
    }
    next.phase = "finished";
    next.result = "Draw claimed by repetition or the fifty-move rule.";
    return next;
  }
  if (action.type !== "move" || !/^[a-h][1-8]$/.test(action.from || "") ||
      !/^[a-h][1-8]$/.test(action.to || "") || !["q", "r", "b", "n"].includes(action.promotion || "q")) {
    throw new Error("Choose a valid chess move.");
  }
  let move;
  try { move = engine.move({ from: action.from, to: action.to, promotion: action.promotion || "q" }); }
  catch { throw new Error("That move is not legal."); }
  next.moves.push(move.san);
  if (state.drawOffer && state.drawOffer !== move.color) next.drawOffer = null;
  next.fen = engine.fen();
  if (engine.isCheckmate()) {
    next.phase = "finished";
    next.result = engine.turn() === "w" ? "Black wins by checkmate." : "White wins by checkmate.";
  } else if (engine.isStalemate() || engine.isInsufficientMaterial()) {
    next.phase = "finished";
    next.result = engine.isStalemate() ? "Draw by stalemate." : "Draw by insufficient material.";
  } else {
    const position = fen => fen.split(" ").slice(0, 4).join(" ");
    const current = position(next.fen);
    const repeats = [new Chess().fen(), ...engine.history({verbose: true}).map(entry => entry.after)]
      .filter(fen => position(fen) === current).length;
    if (repeats >= 5 || Number(next.fen.split(" ")[4]) >= 150) {
      next.phase = "finished";
      next.result = repeats >= 5 ? "Draw by fivefold repetition." : "Draw by the seventy-five-move rule.";
    }
  }
  return next;
}
