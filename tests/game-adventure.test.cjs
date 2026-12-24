const test = require("node:test");
const assert = require("node:assert/strict");
const rules = import("../supabase/functions/game-ai/rules.mjs");
const mechanics = import("../supabase/functions/game-ai/adventure-mechanics.mjs");
const puzzles = import("../supabase/functions/game-ai/challenge-puzzles.mjs");

async function game() {
  const {newGame} = await rules;
  const value = newGame(20, ["Ada", "Pip"], [3]);
  value.adventureVersion = 1;
  value.routes = [5,13].map(junction => ({junction,exit: junction + 4,safeSteps: 4,adventureSteps: 2}));
  return value;
}

test("items are random, capped at three, single-use and preserve other players", async () => {
  const {playTurn} = await rules;
  let value = await game();
  value.routes = [];
  value = playTurn(value, 0, {type: "roll"}, [], () => 0);
  assert.equal(value.lastItem.item.id, "charm");
  assert.equal(value.players[0].inventory.length, 1);
  assert.equal(value.players[1].inventory, undefined);
  value.turn = 0;
  value.players[0].inventory = Array.from({length: 3}, () => ({...value.lastItem.item}));
  value = playTurn(value, 0, {type: "roll"}, [], () => 0);
  assert.equal(value.players[0].inventory.length, 3);
  assert.equal(value.lastItem.number, 1);
  value.turn = 0;
  value = playTurn(value, 0, {type: "use_item", index: 0}, [], () => 0);
  assert.equal(value.players[0].inventory.length, 2);
  assert.equal(value.players[0].lucky, true);
  assert.throws(() => playTurn(value, 0, {type: "use_item", index: 0}, [], () => 0), /not available/);
  let calls = 0;
  value.cardStones = [];
  value = playTurn(value, 0, {type: "roll"}, [], length => length === 6 ? calls++ : 1);
  assert.equal(calls, 2);
  assert.equal(value.players[0].lucky, undefined);
});

test("shield prevents backwards cards, compass moves once, and hints do not end a challenge", async () => {
  const {playTurn} = await rules;
  const {adventureItems} = await mechanics;
  let value = await game();
  value.players[0].position = 3;
  value.players[0].inventory = adventureItems.filter(item => item.id !== "charm").map(item => ({...item}));
  value = playTurn(value, 0, {type: "use_item", index: 0}, [], () => 0);
  value.phase = "card"; value.pendingCard = 0; value.lastMove = {number: 1};
  value = playTurn(value, 0, {type: "draw_card"}, [{type: "move",amount: -2,text: "Go back"}], () => 0);
  assert.equal(value.players[0].position, 3);
  assert.equal(value.players[0].shield, undefined);
  assert.equal(value.phase, "card");
  value = playTurn(value, 0, {type: "complete_card"}, [], () => 1);
  value.turn = 0; value.phase = "roll";
  value = playTurn(value, 0, {type: "use_item", index: 0}, [], () => 0);
  assert.equal(value.players[0].position, 5);
  value.itemUsed = false; value.phase = "challenge";
  value.challenge = {text: "Add",answers: ["1","2","3"],correctIndex: 1};
  value = playTurn(value, 0, {type: "use_item", index: 0}, [], () => 0);
  assert.deepEqual(value.challenge.eliminated, [0]);
  assert.equal(value.phase, "challenge");
  assert.throws(() => playTurn(value, 0, {type: "answer",answer: 0}, [], () => 0), /Invalid challenge answer/);
});

test("memory preview is hidden after Ready and ordered answers are validated by the server", async () => {
  const {playTurn,playerView} = await rules;
  let value = await game();
  value.phase = "challenge"; value.lastMove = {number: 1};
  value.challenge = {type: "challenge",text: "Remember",answers: ["Sun","Moon","Star","Cloud"],correctIndex: 0,
    interaction: {mode: "memory",solution: [2,0,1]}};
  assert.deepEqual(playerView(value).challenge.interaction.preview, ["Star","Sun","Moon"]);
  assert.equal(playerView(value).challenge.interaction.solution, undefined);
  assert.throws(() => playTurn(value, 0, {type: "answer",answer: [2,0,1]}, [], () => 1), /Invalid challenge answer/);
  value = playTurn(value, 0, {type: "begin_challenge"}, [], () => 1);
  assert.equal(playerView(value).challenge.interaction.preview, undefined);
  assert.equal(playerView(value).challenge.interaction.length, 3);
  assert.throws(() => playTurn(value, 1, {type: "answer",answer: [2,0,1]}, [], () => 1), /not your turn/);
  const answered = playTurn(value, 0, {type: "answer",answer: [2,0,1]}, [], () => 1);
  assert.equal(answered.players[0].points, 2);
  assert.equal(answered.turn, 1);
  const wrong = playTurn(value, 0, {type: "answer",answer: [1,0,2]}, [], () => 1);
  assert.equal(wrong.players[0].points, 0);
  assert.equal(wrong.turn, 1);
  assert.match(wrong.lastEvent, /good try/);
  assert.match(wrong.lastAnswer.explanation, /Star, Sun, Moon/);
  value.challenge.interaction.mode = "order";
  assert.equal(playerView(value).challenge.interaction.preview, undefined);
});

test("junctions stop rolls and separate trails preserve leftover movement and rejoin", async () => {
  const {playTurn} = await rules;
  let value = await game();
  const route = value.routes[0];
  value.players[0].position = route.junction - 1;
  value = playTurn(value, 0, {type: "roll"}, [], () => 1);
  assert.equal(value.phase, "route");
  assert.equal(value.players[0].position, route.junction);
  assert.equal(value.routePending.remaining, 1);
  assert.throws(() => playTurn(value, 0, {type: "roll"}, [], () => 0), /cannot roll/);
  const safe = playTurn(value, 0, {type: "choose_route",route: "safe"}, [], () => 1);
  assert.equal(safe.players[0].trail.step, 1);
  assert.equal(safe.turn, 1);
  const noRemainder = structuredClone(value);
  noRemainder.routePending.remaining = 0;
  const entered = playTurn(noRemainder, 0, {type: "choose_route",route: "safe"}, [], () => 1);
  assert.equal(entered.players[0].trail.step, 0);
  assert.equal(entered.players[0].position, route.junction);
  safe.turn = 0;
  const exited = playTurn(safe, 0, {type: "roll"}, [], () => 2);
  assert.equal(exited.players[0].position, route.exit);
  assert.equal(exited.players[0].trail, undefined);
  assert.equal(exited.players[0].points, 2);
  const risky = playTurn(value, 0, {type: "choose_route",route: "adventure"}, [], () => 1);
  assert.equal(risky.phase, "challenge");
  for (const correct of [true,false]) {
    const answered = playTurn(risky, 0, {type: "answer", answer: correct ? risky.challenge.correctIndex :
      (risky.challenge.correctIndex + 1) % 3}, [], () => 1);
    assert.equal(answered.players[0].trail.kind, correct ? "adventure" : "safe");
    assert.equal(answered.players[0].trail.step, 1);
    assert.equal(answered.routePending, undefined);
    if (!correct) {
      assert.equal(answered.players[0].points, 0);
      assert.equal(answered.turn, 1);
      assert.match(answered.lastEvent, /good try.*safe trail/);
    }
  }
});

test("shortcut challenges use the selected game difficulty and retain the legacy default", async () => {
  const {playTurn} = await rules;
  const {createChallengePuzzles} = await puzzles;
  for (const [difficulty, audience, tokenSet] of [
    ["easy", "children", "children-v1"], ["medium", "children", "children-v1"],
    ["hard", "adult", "adult-v1"], [undefined, "children", "children-v1"]
  ]) {
    const value = await game();
    value.difficulty = difficulty;
    value.tokenSet = tokenSet;
    value.phase = "route";
    value.routePending = {junction: value.routes[0].junction, remaining: 0};
    const result = playTurn(value, 0, {type: "choose_route", route: "adventure"}, [], () => 0);
    const expected = createChallengePuzzles(audience, difficulty || "hard", () => 0).find(item => item.kind === "maths");
    assert.equal(result.challenge.text, "Unlock the adventure trail! " + expected.question);
    assert.deepEqual(result.challenge.answers, expected.answers);
  }
});

test("an incorrect main-board shortcut answer continues along the board after one attempt", async () => {
  const {playTurn, newGame} = await rules;
  const value = newGame(100, ["Ada", "Pip"], [3]);
  value.adventureVersion = 1;
  value.routes = [{junction: 42, exit: 82, safeSteps: 0, adventureSteps: 3}];
  value.players[0].position = 42;
  value.phase = "route";
  value.routePending = {junction: 42, remaining: 1};
  const pending = playTurn(value, 0, {type: "choose_route", route: "adventure"}, [], () => 1);
  const wrong = playTurn(pending, 0, {type: "answer", answer: (pending.challenge.correctIndex + 1) % 3}, [], () => 1);
  assert.equal(wrong.players[0].position, 43);
  assert.equal(wrong.players[0].points, 0);
  assert.equal(wrong.turn, 1);
  assert.match(wrong.lastEvent, /good try.*continued on the main board/);
});

test("trail exits still resolve landing cards and dice cannot overshoot the finish", async () => {
  const {playTurn} = await rules;
  const value = await game();
  const route = value.routes[0];
  value.cardStones = [route.exit];
  value.players[0].position = route.junction;
  value.players[0].trail = {junction: route.junction,kind: "safe",step: 3};
  value.players[0].visitedRoutes = [route.junction];
  const landed = playTurn(value, 0, {type: "roll"}, [{type: "move",amount: -2,text: "Go back"}], () => 0);
  assert.equal(landed.phase, "card");
  assert.equal(landed.turn, 0);
  assert.equal(landed.players[0].position, route.exit);
  assert.equal(landed.players[0].points, 2);
  const near = await game();
  near.routes = [{junction: 15,exit: 19,safeSteps: 4,adventureSteps: 2}];
  near.players[0].position = 15;
  near.players[0].trail = {junction: 15,kind: "safe",step: 3};
  const overshot = playTurn(near, 0, {type: "roll"}, [], () => 5);
  assert.equal(overshot.players[0].position, 15);
  assert.deepEqual(overshot.players[0].trail, near.players[0].trail);
  assert.equal(overshot.winner, null);
});

test("new shortcuts connect matching columns one or two rows ahead on every board size", async () => {
  const {buildRoutes} = await mechanics;
  for (const boardSize of [20,30,40,50,100,150,200]) {
    const routes = buildRoutes({boardSize,cardStones: [3],challengeStones: [6]});
    const columns = boardSize >= 100 ? 20 : 10;
    assert.equal(routes.length, boardSize >= 100 ? 3 : 2);
    for (const route of routes) {
      const row = Math.floor((route.junction - 1) / columns), offset = (route.junction - 1) % columns;
      const exitRow = Math.floor((route.exit - 1) / columns), exitOffset = (route.exit - 1) % columns;
      const ahead = exitRow - row;
      assert.ok(ahead === 1 || ahead === 2);
      assert.equal(row % 2 ? columns - 1 - offset : offset,
        exitRow % 2 ? columns - 1 - exitOffset : exitOffset);
      assert.equal(route.safeSteps, 0);
      assert.equal(route.adventureSteps, ahead + 1);
      assert.ok(route.exit > route.junction + 4 && route.exit < boardSize);
    }
    assert.ok(routes.some(route => route.adventureSteps === 2));
    assert.equal(routes.some(route => route.adventureSteps === 3), boardSize >= 30);
  }
});

test("safe choices and failed shortcut challenges continue on the main board", async () => {
  const {playTurn} = await rules;
  const {buildRoutes} = await mechanics;
  const value = await game();
  value.routes = buildRoutes(value);
  const route = value.routes[0];
  value.players[0].position = route.junction - 1;
  const junction = playTurn(value, 0, {type: "roll"}, [], () => 1);
  const cards = [{type: "points",amount: 2,text: "A gift"}];
  const safe = playTurn(junction, 0, {type: "choose_route",route: "safe"}, cards, () => 0);
  assert.equal(safe.players[0].position, route.junction + 1);
  assert.equal(safe.players[0].trail, undefined);
  assert.equal(safe.players[0].points, 0);
  assert.equal(safe.phase, "card");
  const challenge = playTurn(junction, 0, {type: "choose_route",route: "adventure"}, cards, () => 1);
  const wrong = playTurn(challenge, 0, {type: "answer",answer: (challenge.challenge.correctIndex + 1) % 3}, cards, () => 0);
  assert.equal(wrong.players[0].position, safe.players[0].position);
  assert.equal(wrong.players[0].trail, undefined);
  assert.equal(wrong.players[0].points, 0);
  assert.equal(wrong.phase, "card");
  const correct = playTurn(challenge, 0, {type: "answer",answer: challenge.challenge.correctIndex}, cards, () => 0);
  assert.equal(correct.players[0].trail.kind, "adventure");
  assert.equal(correct.players[0].trail.step, 1);
  correct.turn = 0;
  const crossed = playTurn(correct, 0, {type: "roll"}, cards, () => 0);
  assert.equal(crossed.players[0].position, route.exit);
  assert.equal(crossed.players[0].trail, undefined);
  assert.notEqual(crossed.phase, "route");
});

test("shortcut planning respects partially filled final rows", async () => {
  const {buildRoutes} = await mechanics;
  const cardStones = Array.from({length: 149}, (_,index) => index + 1).filter(stone => ![109,115,132].includes(stone));
  const routes = buildRoutes({boardSize: 150,cardStones});
  assert.deepEqual(routes.map(route => route.junction), [109,115,132]);
  assert.ok(routes.every(route => route.exit < 150));
  assert.equal(routes.find(route => route.junction === 109).adventureSteps, 3);
  assert.equal(routes.find(route => route.junction === 132).exit, 149);
});

test("two-row shortcut exits skip intervening junctions but still resolve landing cards", async () => {
  const {playTurn,newGame} = await rules;
  const {buildRoutes} = await mechanics;
  const value = newGame(100, ["Ada","Pip"], [3]);
  value.adventureVersion = 1; value.routes = buildRoutes(value);
  const route = value.routes.find(route => route.adventureSteps === 3);
  value.cardStones = [route.exit];
  value.players[0].position = route.junction;
  value.phase = "route"; value.routePending = {junction: route.junction,remaining: 3};
  const cards = [{type: "points",amount: 2,text: "A gift"}];
  const challenge = playTurn(value, 0, {type: "choose_route",route: "adventure"}, cards, () => 1);
  const jumped = playTurn(challenge, 0, {type: "answer",answer: challenge.challenge.correctIndex}, cards, () => 0);
  assert.equal(jumped.players[0].position, route.exit);
  assert.equal(jumped.players[0].trail, undefined);
  assert.equal(jumped.players[0].points, 2);
  assert.equal(jumped.phase, "card");
  assert.equal(jumped.turn, 0);
  assert.equal(jumped.lastMove.trailExit, route.exit);
});

test("adventure choices record each remaining shortcut step and later rolls resume from it", async () => {
  const {playTurn, newGame, playerView} = await rules;
  for (const remaining of [0, 1, 2, 3, 4]) {
    const game = newGame(100, ["Ada", "Pip"], [3]);
    game.adventureVersion = 1;
    game.routes = [{junction: 42, exit: 82, safeSteps: 0, adventureSteps: 3}];
    game.players[0].position = 42;
    game.phase = "route";
    game.routePending = {junction: 42, remaining};
    const challenge = playTurn(game, 0, {type: "choose_route", route: "adventure"}, [], () => 1);
    const result = playTurn(challenge, 0, {type: "answer", answer: challenge.challenge.correctIndex}, [], () => 0);
    if (!remaining) {
      assert.equal(result.lastMove.trailPath, undefined);
      assert.equal(result.players[0].trail.step, 0);
    } else {
      assert.deepEqual(result.lastMove.trailPath,
        {junction: 42, kind: "adventure", fromStep: 0, toStep: Math.min(remaining, 3)});
      assert.deepEqual(playerView(result).lastMove.trailPath, result.lastMove.trailPath);
      assert.equal(result.trailPath, undefined);
      if (remaining < 3) assert.equal(result.players[0].trail.step, remaining);
      else assert.equal(result.players[0].position, 82 + remaining - 3);
    }
    if (remaining === 1) {
      result.turn = 0;
      const resumed = playTurn(result, 0, {type: "roll"}, [], () => 2);
      assert.deepEqual(resumed.lastMove.trailPath, {junction: 42, kind: "adventure", fromStep: 1, toStep: 3});
      assert.equal(resumed.players[0].position, 83);
    }
  }
});

test("a post-roll points advance exits a shortcut, records its route and passes the turn", async () => {
  const {playTurn,newGame} = await rules;
  const game = newGame(100, ["Ada", "Pip"], [3]);
  game.adventureVersion = 1;
  game.routes = [{junction: 42, exit: 82, safeSteps: 0, adventureSteps: 3}];
  game.players[0].position = 42;
  game.players[0].trail = {junction: 42, kind: "adventure", step: 2};
  game.players[0].points = 6;
  game.phase = "offer";
  const result = playTurn(game, 0, {type: "boost"}, [], () => 1);
  assert.equal(result.players[0].position, 83);
  assert.equal(result.players[0].points, 0);
  assert.equal(result.players[0].trail, undefined);
  assert.equal(result.lastMove.travel, "trail");
  assert.equal(result.lastMove.trailExit, 82);
  assert.equal(result.turn, 1);
  assert.equal(result.phase, "roll");
});
