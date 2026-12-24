const test = require("node:test");
const assert = require("node:assert/strict");

const rules = import("../supabase/functions/game-ai/rules.mjs");
const challenge = { type: "challenge", text: "Which key opens the gate?", answers: ["Gold", "Blue"], correctIndex: 1 };
const points = amount => ({ type: "points", text: "Points card", amount });
const move = amount => ({ type: "move", text: "Movement card", amount });
const random = (...values) => () => values.shift();
const makeGame = newGame => newGame(20, ["A", "B"], [1, 3, 19]);

test("shuffled turn order repeats the full permutation across every turn-ending action", async () => {
  const { newGame, playTurn } = await rules;
  let game = newGame(20, ["A", "B", "C", "D"], [3]);
  game.turnOrder = [2, 0, 3, 1];
  game.turn = 2;
  const seen = [];
  for (let index = 0; index < 8; index++) {
    seen.push(game.turn);
    game = playTurn(game, game.turn, { type: "roll" }, [], () => 0);
  }
  assert.deepEqual(seen, [2, 0, 3, 1, 2, 0, 3, 1]);
  for (const type of ["end_turn", "boost", "complete_card", "answer"]) {
    const before = newGame(20, ["A", "B", "C", "D"], [3]);
    Object.assign(before, { turnOrder: [2, 0, 3, 1], turn: 2,
      phase: type === "answer" ? "challenge" : type === "complete_card" ? "card" : "offer",
      lastMove: { number: 1, slot: 2 }, cardRevealed: true, challenge });
    if (type === "boost") before.players[2].points = 6;
    const after = playTurn(before, 2, { type, answer: 0 }, []);
    assert.equal(after.turn, 0, type);
    assert.deepEqual(after.turnOrder, [2, 0, 3, 1]);
    assert.equal(before.turn, 2);
  }
  for (const turnOrder of [[0, 0, 2, 3], [2, 0, 3], [2, 0, 3, 4], [2, 0, 3, 1.5], null]) {
    const invalid = { ...game, phase: "offer", turnOrder };
    const before = structuredClone(invalid);
    assert.throws(() => playTurn(invalid, invalid.turn, { type: "end_turn" }, []), /Invalid turn order/);
    assert.deepEqual(invalid, before);
  }
});

test("games require an available size and two to ten players", async () => {
  const { newGame } = await rules;
  assert.throws(() => newGame(90, ["A", "B"]), /board size/);
  assert.throws(() => newGame(20, ["A"]), /2 to 10/);
  assert.throws(() => newGame(20, ["A", "  "]), /player names/);
  assert.throws(() => newGame(20, ["A", "B"], [1, 1]), /card stones/);
  assert.equal(newGame(30, [" A ", "B"], [1]).players[0].name, "A");
});

test("separate challenge and card stones draw only their own kind of card", async () => {
  const { newGame, playTurn } = await rules;
  const game = newGame(100, ["A", "B"], [1, 4, 7, 10, 13, 16], [2, 5, 8, 11, 14, 17]);
  const cards = [challenge, points(2)];
  const event = playTurn(game, 0, { type: "roll" }, cards, random(0, 0));
  assert.equal(event.phase, "card");
  assert.equal(event.players[0].points, 0);
  assert.equal(playTurn(event, 0, { type: "draw_card" }, cards).players[0].points, 2);
  const question = playTurn(game, 0, { type: "roll" }, cards, random(1, 0));
  assert.equal(question.phase, "challenge");
  assert.equal(question.challenge.text, challenge.text);
  assert.throws(() => newGame(100, ["A", "B"], [1, 4, 7, 10, 13, 16], [1, 5, 8, 11, 14, 17]), /challenge stones/);
  assert.throws(() => newGame(100, ["A", "B"], [1, 4, 7, 10, 13, 16], [2]), /challenge stones/);
});

test("challenge draws do not repeat until exhausted, including across players and cycles", async () => {
  const { newGame, playTurn } = await rules;
  const cards = ["One", "Two", "Three"].map(text => ({ ...challenge, text }));
  let game = newGame(100, ["A", "B"], [1, 4, 7, 10, 13, 16], [2, 5, 8, 11, 14, 17]);
  const seen = [];
  for (let i = 0; i < 7; i++) {
    const player = game.turn;
    game.players[player].position = 0;
    const before = structuredClone(game);
    const pending = playTurn(game, player, { type: "roll" }, cards, random(1, 0, 0));
    assert.deepEqual(game, before);
    seen.push(pending.challenge.text);
    game = playTurn(pending, player, { type: "answer", answer: 1 });
    if (game.phase === "offer") game = playTurn(game, player, { type: "end_turn" });
  }
  assert.deepEqual(seen, ["One", "Two", "Three", "One", "Two", "Three", "One"]);
  game.players[game.turn].position = 0;
  game.usedChallengeCards = [2, 1, 0];
  const next = playTurn(game, game.turn, { type: "roll" }, cards, random(1, 0, 0));
  assert.notEqual(next.challenge.text, "One");
  assert.deepEqual(next.usedChallengeCards, [1]);
});

test("legacy mixed decks preserve events and avoid repeated challenges, including one-card decks", async () => {
  const { newGame, playTurn } = await rules;
  const cards = [{ ...challenge, text: "First" }, points(2), { ...challenge, text: "Second" }];
  let game = makeGame(newGame);
  game = playTurn(game, 0, { type: "roll" }, cards, random(0, 0));
  assert.equal(game.challenge.text, "First");
  game = playTurn(game, 0, { type: "answer", answer: 1 });
  game = playTurn(game, 1, { type: "roll" }, cards, random(0, 1));
  game = playTurn(game, 1, { type: "draw_card" }, cards);
  assert.equal(game.players[1].points, 2);
  game = playTurn(game, 1, { type: "complete_card" }, cards);
  game.players[0].position = 0;
  game = playTurn(game, 0, { type: "roll" }, cards, random(0, 0, 0));
  assert.equal(game.challenge.text, "Second");
  assert.deepEqual(game.usedChallengeCards, [0, 2]);

  let single = makeGame(newGame);
  single = playTurn(single, 0, { type: "roll" }, [challenge], random(0, 0));
  single = playTurn(single, 0, { type: "answer", answer: 1 });
  single = playTurn(single, 1, { type: "roll" }, [challenge], random(0, 0));
  assert.equal(single.challenge.text, challenge.text);
  assert.deepEqual(single.usedChallengeCards, [0]);
});

test("correct answers earn points and incorrect answers leave the player in place", async () => {
  const { newGame, playTurn, playerView } = await rules;
  const initial = makeGame(newGame);
  const pending = playTurn(initial, 0, { type: "roll" }, [challenge], random(2, 0));
  assert.equal(initial.players[0].position, 0);
  assert.equal(pending.players[0].position, 3);
  assert.equal(playerView(pending).challenge.correctIndex, undefined);
  assert.throws(() => playTurn(pending, 1, { type: "answer", answer: 1 }), /not your turn/);
  const correct = playTurn(pending, 0, { type: "answer", answer: 1 });
  assert.deepEqual(correct.lastMove, { number: 1, slot: 0, position: 3, roll: 3, from: 0, landed: 3, kind: "challenge", event: null });
  assert.equal(correct.players[0].points, 2);
  assert.match(correct.lastEvent, /earned 2 points/);
  assert.equal(correct.turn, 1);
  const wrong = playTurn(pending, 0, { type: "answer", answer: 0 });
  assert.equal(wrong.players[0].points, 0);
  assert.equal(wrong.players[0].position, 3);
  assert.equal(wrong.turn, 1);
  assert.match(wrong.lastEvent, /good try/);
  assert.match(wrong.lastAnswer.explanation, /Blue/);
});

test("points cards cannot make a balance negative and boosts cost six points", async () => {
  const { newGame, playTurn } = await rules;
  const initial = makeGame(newGame);
  const loss = playTurn(initial, 0, { type: "roll" }, [points(-2)], random(0, 0));
  assert.equal(playTurn(loss, 0, { type: "draw_card" }, [points(-2)]).players[0].points, 0);
  const gain = playTurn(initial, 0, { type: "roll" }, [points(2)], random(0, 0));
  assert.equal(playTurn(gain, 0, { type: "draw_card" }, [points(2)]).players[0].points, 2);
  initial.players[0].points = 5;
  assert.throws(() => playTurn(initial, 0, { type: "boost" }), /need 6 points/);
  initial.players[0].points = 6;
  const boosted = playTurn(initial, 0, { type: "boost" });
  assert.equal(boosted.players[0].position, 2);
  assert.equal(boosted.players[0].points, 0);
  assert.deepEqual(boosted.lastMove, { number: 1, slot: 0, position: 2, roll: null, from: 0, landed: 2, kind: null, event: null });
  assert.match(boosted.lastEvent, /spent 6 points/);
  assert.throws(() => playTurn(boosted, 0, { type: "boost" }), /not available/);
});

test("dice need an exact finish while a card or boost can pass the finish", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  game.players[0].position = 19;
  const overshoot = playTurn(game, 0, { type: "roll" }, [points(2)], random(1));
  assert.equal(overshoot.players[0].position, 19);
  assert.equal(overshoot.turn, 1);
  assert.deepEqual(overshoot.lastMove, { number: 1, slot: 0, position: 19, roll: 2, from: 19, landed: 19, kind: null, event: null });
  assert.equal(playTurn(game, 0, { type: "roll" }, [points(2)], random(0)).winner, 0);
  game.players[0].points = 6;
  assert.equal(playTurn(game, 0, { type: "boost" }).winner, 0);
  game.players[0].position = 17;
  const pendingWin = playTurn(game, 0, { type: "roll" }, [move(2)], random(1, 0));
  const cardWin = playTurn(pendingWin, 0, { type: "draw_card" }, [move(2)]);
  assert.equal(cardWin.winner, 0);
  assert.deepEqual(cardWin.lastMove, { number: 2, slot: 0, position: 20, roll: null, from: 19, landed: 19, kind: "card", event: "Movement card" });
});

test("invalid actions and cards cannot change the input state", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  assert.throws(() => playTurn(game, 0, { type: "roll" }, [{ type: "move", text: "Bad", amount: 99 }], random(0, 0)), /card effect/);
  assert.throws(() => playTurn(game, 0, { type: "roll" }, [challenge], random(6)), /random result/);
  assert.deepEqual(game.players.map(player => player.position), [0, 0]);
});

test("ordinary stones end the turn without drawing a card", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  const result = playTurn(game, 0, { type: "roll" }, [], random(1));
  assert.equal(result.players[0].position, 2);
  assert.equal(result.turn, 1);
  assert.deepEqual(result.lastMove, { number: 1, slot: 0, position: 2, roll: 2, from: 0, landed: 2, kind: null, event: null });
  const next = playTurn(result, 1, { type: "roll" }, [], random(1));
  assert.deepEqual(next.lastMove, { number: 2, slot: 1, position: 2, roll: 2, from: 0, landed: 2, kind: null, event: null });
});

test("drawing a card applies it once and holds the turn until the owner completes it", async () => {
  const { newGame, playTurn, playerView } = await rules;
  const game = makeGame(newGame);
  const cards = [move(2)];
  const pending = playTurn(game, 0, { type: "roll", revealCard: true }, cards, random(0, 0));
  assert.deepEqual(playTurn(game, 0, { type: "roll", revealCard: false }, cards, random(0, 0)), pending);
  assert.deepEqual(playTurn(game, 0, { type: "roll" }, cards, random(0, 0)), pending);
  assert.equal(pending.phase, "card");
  assert.equal(pending.turn, 0);
  assert.equal(pending.players[0].position, 1);
  assert.equal(pending.lastMove.event, null);
  assert.throws(() => playTurn(pending, 0, { type: "draw_card" }, []), /Invalid pending card/);
  assert.throws(() => playTurn(pending, 0, { type: "draw_card" }, undefined), /Invalid pending card/);
  assert.equal(JSON.stringify(playerView(pending)).includes("Movement card"), false);
  assert.throws(() => playTurn(pending, 1, { type: "draw_card" }, cards), /not your turn/);
  assert.throws(() => playTurn(pending, 0, { type: "roll" }, cards), /cannot roll/);
  assert.throws(() => playTurn(pending, 0, { type: "boost" }, cards), /not available/);
  const drawn = playTurn(pending, 0, { type: "draw_card" }, cards);
  assert.equal(drawn.players[0].position, 3);
  assert.equal(drawn.turn, 0);
  assert.equal(drawn.phase, "card");
  assert.equal(drawn.cardRevealed, true);
  assert.equal(drawn.pendingCard, undefined);
  assert.equal(drawn.lastMove.event, "Movement card");
  assert.equal(drawn.lastMove.number, pending.lastMove.number + 1);
  assert.throws(() => playTurn(drawn, 1, { type: "roll" }, cards), /not your turn/);
  assert.throws(() => playTurn(drawn, 1, { type: "complete_card" }, cards), /not your turn/);
  assert.throws(() => playTurn(drawn, 0, { type: "draw_card" }, cards), /no card/);
  const completed = playTurn(drawn, 0, { type: "complete_card" }, cards);
  assert.equal(completed.turn, 1);
  assert.equal(completed.phase, "roll");
  assert.equal(completed.players[0].position, 3);
  assert.throws(() => playTurn(completed, 1, { type: "complete_card" }, cards), /no card to complete/);
  assert.equal(pending.players[0].position, 1);
});

test("the advance offer holds the turn, costs six points once, and can be declined", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  game.players[0].points = 6;
  const offer = playTurn(game, 0, { type: "roll" }, [], random(1));
  assert.equal(offer.phase, "offer");
  assert.equal(offer.turn, 0);
  assert.equal(offer.players[0].points, 6);
  assert.throws(() => playTurn(offer, 1, { type: "roll" }, []), /not your turn/);
  assert.throws(() => playTurn(offer, 0, { type: "roll" }, []), /cannot roll/);
  const boosted = playTurn(offer, 0, { type: "boost" });
  assert.equal(boosted.players[0].points, 0);
  assert.equal(boosted.players[0].position, 4);
  assert.equal(boosted.turn, 1);
  const declined = playTurn(offer, 0, { type: "end_turn" });
  assert.equal(declined.players[0].points, 6);
  assert.equal(declined.players[0].position, 2);
  assert.equal(declined.turn, 1);
  game.players[0].points = 5;
  assert.equal(playTurn(game, 0, { type: "roll" }, [], random(1)).turn, 1);
  game.players[0].points = 12;
  const earlyBoost = playTurn(game, 0, { type: "boost" });
  assert.equal(playTurn(earlyBoost, 0, { type: "roll" }, [], random(1)).turn, 1);
});

test("card completion and challenge answers offer an advance only after resolution", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  game.players[0].points = 4;
  const pending = playTurn(game, 0, { type: "roll", revealCard: true }, [points(2)], random(0, 0));
  const drawn = playTurn(pending, 0, { type: "draw_card" }, [points(2)]);
  assert.equal(drawn.phase, "card");
  assert.throws(() => playTurn(drawn, 0, { type: "boost" }), /not available/);
  assert.equal(playTurn(drawn, 0, { type: "complete_card" }).phase, "offer");
  assert.deepEqual(drawn.lastRoll, { number: 1, slot: 0, roll: 1 });
  const question = playTurn(game, 0, { type: "roll" }, [challenge], random(0, 0));
  assert.equal(playTurn(question, 0, { type: "answer", answer: 1 }).phase, "offer");
  assert.equal(playTurn(question, 0, { type: "answer", answer: 0 }).turn, 1);
});
test("pending cards can finish the game while challenges still open immediately", async () => {
  const { newGame, playTurn } = await rules;
  const game = makeGame(newGame);
  game.players[0].position = 18;
  const pending = playTurn(game, 0, { type: "roll", revealCard: true }, [move(2)], random(0, 0));
  const drawn = playTurn(pending, 0, { type: "draw_card" }, [move(2)]);
  assert.equal(drawn.phase, "finished");
  assert.equal(drawn.winner, 0);
  const question = playTurn(makeGame(newGame), 0, { type: "roll", revealCard: true }, [challenge], random(0, 0));
  assert.equal(question.phase, "challenge");
  const loss = playTurn(makeGame(newGame), 0, { type: "roll", revealCard: true }, [points(-2)], random(0, 0));
  assert.equal(playTurn(loss, 0, { type: "draw_card" }, [points(-2)]).players[0].points, 0);
});

test("challenge views never include unexpected answer metadata", async () => {
  const { newGame, playTurn, playerView } = await rules;
  const game = makeGame(newGame);
  const card = { ...challenge, explanation: "The blue key opens it." };
  const pending = playTurn(game, 0, { type: "roll" }, [card], random(0, 0));
  assert.deepEqual(playerView(pending).challenge, {
    type: "challenge", text: challenge.text, answers: challenge.answers,
  });
  assert.throws(() => playTurn(game, 0, { type: "roll" }, [{
    ...challenge, answers: ["Gold", " gold "],
  }], random(0, 0)), /Invalid challenge card/);
});

test("destination cards travel both ways without drawing another stone's card, and reject invalid destinations", async () => {
  const { newGame, playTurn } = await rules;
  const game = newGame(100, ["Ada", "Pip"], [30, 43]);
  game.players[0].position = 29;
  for (const stone of [43, 17, 100]) {
    const card = { type: "jump", stone, text: "Follow the secret route." };
    const pending = playTurn(game, 0, { type: "roll" }, [card], random(0, 0));
    const drawn = playTurn(pending, 0, { type: "draw_card" }, [card]);
    assert.equal(drawn.players[0].position, stone);
    assert.equal(drawn.lastMove.travel, "jump");
    assert.equal(drawn.pendingCard, undefined);
    assert.equal(drawn.turn, 0);
    assert.equal(drawn.phase, stone === 100 ? "finished" : "card");
    if (stone !== 100) assert.equal(playTurn(drawn, 0, { type: "complete_card" }).turn, 1);
  }
  for (const stone of [0, 101, 1.5, null]) {
    assert.throws(() => playTurn(game, 0, { type: "roll" }, [{ type: "jump", stone, text: "Route" }], random(0, 0)), /Invalid card effect/);
  }
  for (const amount of [8, -8]) {
    const card = { type: "move", amount, text: "Follow the path." };
    const pending = playTurn(game, 0, { type: "roll" }, [card], random(0, 0));
    assert.equal(playTurn(pending, 0, { type: "draw_card" }, [card]).players[0].position, 30 + amount);
  }
  assert.equal(game.players[0].position, 29);
});
