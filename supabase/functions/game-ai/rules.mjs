import { collectItem, adventureItems, moveAlongTrail, publicChallenge } from "./adventure-mechanics.mjs";
import { createChallengePuzzles } from "./challenge-puzzles.mjs";

const boardSizes = new Set([20, 30, 40, 50, 100, 150, 200]);

function randomIndex(randomInt, length) {
  const index = randomInt(length);
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new Error("Invalid random result");
  }
  return index;
}

function nextTurn(game) {
  if (game.turnOrder !== undefined) {
    if (!Array.isArray(game.turnOrder) || game.turnOrder.length !== game.players.length ||
        new Set(game.turnOrder).size !== game.players.length ||
        game.turnOrder.some(slot => !Number.isInteger(slot) || slot < 0 || slot >= game.players.length)) {
      throw new Error("Invalid turn order");
    }
    game.turn = game.turnOrder[(game.turnOrder.indexOf(game.turn) + 1) % game.turnOrder.length];
  } else game.turn = (game.turn + 1) % game.players.length;
  game.phase = "roll";
  game.boostUsed = false;
  if (game.adventureVersion === 1) game.itemUsed = false;
  game.challenge = null;
  delete game.cardRevealed;
}

function finishTurn(game, randomInt) {
  collectItem(game, randomInt);
  game.challenge = null;
  if (!game.boostUsed && game.players[game.turn].points >= 6) game.phase = "offer";
  else nextTurn(game);
}

function moveByBonus(game, player, amount) {
  if (player.trail) moveAlongTrail(game, player, amount);
  else player.position = Math.max(0, Math.min(game.boardSize, player.position + amount));
  if (player.position === game.boardSize) {
    game.winner = game.turn;
    game.phase = "finished";
    return true;
  }
  return false;
}

function recordMove(game, playerIndex, roll = null, from, landed, kind = null, event = null) {
  const previousNumber = Number.isSafeInteger(game.lastMove?.number) ? game.lastMove.number : 0;
  game.lastMove = { number: previousNumber + 1, slot: playerIndex, position: game.players[playerIndex].position,
    roll, from, landed, kind, event };
  if (game.trailMove) {
    game.lastMove.travel = "trail";
    if (Number.isInteger(game.trailMove)) game.lastMove.trailExit = game.trailMove;
    delete game.trailMove;
  }
  if (Number.isInteger(roll)) {
    game.lastRoll = { number: previousNumber + 1, slot: playerIndex, roll };
    if (Number.isInteger(game.rerollFrom)) {
      game.lastRoll.firstRoll = game.rerollFrom;
      game.lastMove.firstRoll = game.rerollFrom;
      delete game.rerollFrom;
    }
  }
}

function validEffect(card, boardSize) {
  return card && (card.type === "points" && [2, -2].includes(card.amount) ||
    card.type === "move" && Number.isInteger(card.amount) && card.amount !== 0 && Math.abs(card.amount) <= 8 ||
    card.type === "jump" && Number.isInteger(card.stone) && card.stone >= 1 && card.stone <= boardSize);
}

export function newGame(boardSize, playerNames, cardStones, challengeStones) {
  if (!boardSizes.has(boardSize)) throw new Error("Invalid board size");
  if (!Array.isArray(playerNames) || playerNames.length < 2 || playerNames.length > 10 ||
      playerNames.some((name) => typeof name !== "string" || !name.trim() || name.trim().length > 32)) {
    throw new Error("A game needs 2 to 10 player names");
  }
  if (!Array.isArray(cardStones) || cardStones.length === 0 ||
      cardStones.some((stone) => !Number.isInteger(stone) || stone < 1 || stone >= boardSize) ||
      new Set(cardStones).size !== cardStones.length) {
    throw new Error("Invalid card stones");
  }
  if (challengeStones !== undefined &&
      (!Array.isArray(challengeStones) || challengeStones.length < 6 || cardStones.length < 6 ||
       challengeStones.some((stone) => !Number.isInteger(stone) || stone < 1 || stone >= boardSize || cardStones.includes(stone)) ||
       new Set(challengeStones).size !== challengeStones.length)) {
    throw new Error("Invalid challenge stones");
  }
  const game = {
    boardSize,
    cardStones: cardStones.slice(),
    players: playerNames.map((name) => ({ name: name.trim(), position: 0, points: 0 })),
    turn: 0,
    phase: "roll",
    boostUsed: false,
    challenge: null,
    winner: null,
    lastEvent: "The game is ready.",
  };
  if (challengeStones !== undefined) game.challengeStones = challengeStones.slice();
  return game;
}

export function playTurn(previous, playerIndex, action, cards, randomInt) {
  if (previous.phase === "finished") throw new Error("The game has finished");
  if (!Number.isInteger(playerIndex) || playerIndex !== previous.turn) throw new Error("It is not your turn");
  if (!action || typeof action.type !== "string") throw new Error("Invalid game action");
  const game = structuredClone(previous);
  const player = game.players[playerIndex];
  const from = player.position;

  if (action.type === "begin_challenge") {
    if (game.phase !== "challenge" || game.challenge?.interaction?.mode !== "memory" || game.challenge.memoryHidden) {
      throw new Error("This memory challenge is not ready");
    }
    game.challenge.memoryHidden = true;
    return game;
  }

  if (action.type === "use_item") {
    const item = player.inventory?.[action.index];
    if (game.adventureVersion !== 1 || game.itemUsed || !Number.isInteger(action.index) ||
        !item || !adventureItems.some(value => value.id === item.id)) throw new Error("This item is not available");
    const pendingCard = game.phase === "card" && !game.cardRevealed;
    if (item.id === "hint") {
      if (game.phase !== "challenge" || !game.challenge ||
          (game.challenge.interaction?.mode === "memory" && !game.challenge.memoryHidden)) {
        throw new Error("Use a hint during a challenge");
      }
      if (game.challenge.interaction) game.challenge.hint = game.challenge.interaction.solution[0];
      else game.challenge.eliminated = [game.challenge.answers.findIndex((_, index) => index !== game.challenge.correctIndex)];
    } else {
      if (game.phase !== "roll" && !(item.id === "shield" && pendingCard)) throw new Error("Use this item before rolling or drawing a card");
      if (item.id === "shield") {
        if (player.shield) throw new Error("Your shield is already active");
        player.shield = true;
      } else if (item.id === "charm") player.lucky = true;
      else {
        moveByBonus(game, player, 2);
        recordMove(game, playerIndex, null, from, player.position);
      }
    }
    player.inventory.splice(action.index, 1);
    game.itemUsed = true;
    game.lastEvent = `${player.name} used ${item.name}.`;
    game.lastItemUse = { number: (game.lastItemUse?.number || 0) + 1, slot: playerIndex, item };
    return game;
  }

  if (action.type === "choose_route") {
    if (game.phase !== "route" || !game.routePending || !["safe", "adventure"].includes(action.route)) {
      throw new Error("Choose an available route");
    }
    const route = game.routes.find(value => value.junction === game.routePending.junction);
    if (!route) throw new Error("Invalid route progress");
    player.visitedRoutes ||= [];
    player.visitedRoutes.push(route.junction);
    if (action.route === "adventure") {
      const puzzle = createChallengePuzzles(game.tokenSet === "adult-v1" ? "adult" : "children", "hard", randomInt)
        .find(value => value.kind === "maths");
      game.challenge = { type: "challenge", text: `Unlock the adventure trail! ${puzzle.question}`,
        answers: puzzle.answers, correctIndex: puzzle.correctIndex, routeChallenge: true };
      game.phase = "challenge";
      game.lastEvent = `${player.name} chose the adventure trail.`;
      recordMove(game, playerIndex, null, from, from, "challenge");
    } else {
      if (route.safeSteps === 0) {
        const destination = from + game.routePending.remaining;
        delete game.routePending;
        game.lastEvent = `${player.name} chose the safe route along the main board.`;
        return resolveLanding(game, playerIndex, cards, randomInt, from, null, destination);
      }
      player.trail = { junction: route.junction, kind: "safe", step: 0 };
      moveAlongTrail(game, player, game.routePending.remaining);
      delete game.routePending;
      game.lastEvent = `${player.name} chose the safe trail.`;
      recordMove(game, playerIndex, null, from, player.position);
      finishTurn(game, randomInt);
    }
    return game;
  }

  if (action.type === "end_turn") {
    if (game.phase !== "offer") throw new Error("There is no advance offer");
    nextTurn(game);
    return game;
  }

  if (action.type === "complete_card") {
    if (game.phase !== "card" || game.cardRevealed !== true) throw new Error("There is no card to complete");
    delete game.cardRevealed;
    game.noticeVisibility = { key: `card:${game.lastMove.number}`, open: false,
      version: (game.noticeVisibility?.version || 0) + 1 };
    finishTurn(game, randomInt);
    return game;
  }

  if (action.type === "draw_card") {
    if (game.phase !== "card" || game.cardRevealed || !Number.isInteger(game.pendingCard) || !game.lastMove) {
      throw new Error("There is no card to draw");
    }
    const card = Array.isArray(cards) && cards[game.pendingCard];
    if (!card || typeof card.text !== "string" || !card.text.trim() || card.text.length > 400 ||
        !validEffect(card, game.boardSize)) throw new Error("Invalid pending card");
    delete game.pendingCard;
    let cardText = card.text.trim();
    if (card.type === "points") player.points = Math.max(0, player.points + card.amount);
    else {
      const amount = card.type === "jump" ? card.stone - player.position : card.amount;
      if (amount < 0 && player.shield) {
        delete player.shield;
        cardText = `Your shield blocked the backwards move. ${card.text}`;
        game.lastEvent = `${player.name} drew a card. ${cardText}`;
      } else {
        moveByBonus(game, player, amount);
        game.lastEvent = `${player.name} drew a card. ${card.text}`;
      }
    }
    if (card.type === "points") game.lastEvent = `${player.name} drew a card. ${card.text}`;
    if (game.phase !== "finished") game.cardRevealed = true;
    recordMove(game, playerIndex, null, from, from, "card", cardText);
    if (card.type === "jump") game.lastMove.travel = "jump";
    return game;
  }

  if (action.type === "boost") {
    if (!["roll", "offer"].includes(game.phase) || game.boostUsed) throw new Error("A boost is not available now");
    if (player.points < 6) throw new Error("You need 6 points for a boost");
    player.points -= 6;
    game.boostUsed = true;
    game.lastEvent = `${player.name} spent 6 points to move forward 2 stones.`;
    moveByBonus(game, player, 2);
    recordMove(game, playerIndex, null, from, player.position);
    if (previous.phase === "offer" && game.phase !== "finished") {
      collectItem(game, randomInt);
      nextTurn(game);
    }
    return game;
  }

  if (action.type === "answer") {
    if (game.phase !== "challenge" || !game.challenge) throw new Error("There is no challenge to answer");
    const interaction = game.challenge.interaction;
    if (interaction ? (!Array.isArray(action.answer) || action.answer.length !== interaction.solution.length ||
        action.answer.some(index => !Number.isInteger(index) || index < 0 || index >= game.challenge.answers.length) ||
        (interaction.mode === "memory" && !game.challenge.memoryHidden)) :
        (!Number.isInteger(action.answer) || action.answer < 0 || action.answer >= game.challenge.answers.length ||
        game.challenge.eliminated?.includes(action.answer))) {
      throw new Error("Invalid challenge answer");
    }
    const correct = interaction ? action.answer.every((value, index) => value === interaction.solution[index]) :
      action.answer === game.challenge.correctIndex;
    const explanation = "Correct answer: " + (interaction ?
      interaction.solution.map(index => game.challenge.answers[index]).join(", ") :
      game.challenge.answers[game.challenge.correctIndex]);
    game.lastAnswer = { number: game.lastMove.number, slot: playerIndex, correct, explanation };
    game.noticeVisibility = { key: `challenge:${game.lastMove.number}`, open: false,
      version: (game.noticeVisibility?.version || 0) + 1 };
    if (correct) player.points += 2;
    game.lastEvent = correct ?
      `${player.name} answered correctly and earned 2 points.` :
      `${player.name} did not answer correctly and stays on the stone.`;
    if (game.challenge.routeChallenge) {
      const route = game.routes.find(value => value.junction === game.routePending.junction);
      if (!route) throw new Error("Invalid route progress");
      if (route.safeSteps === 0 && !correct) {
        const destination = from + game.routePending.remaining;
        delete game.routePending;
        game.challenge = null;
        game.lastEvent = `${player.name} did not unlock the shortcut and continued on the main board.`;
        return resolveLanding(game, playerIndex, cards, randomInt, from, null, destination);
      }
      player.trail = { junction: game.routePending.junction, kind: correct ? "adventure" : "safe", step: 0 };
      moveAlongTrail(game, player, game.routePending.remaining);
      delete game.routePending;
      if (route.safeSteps === 0 && !player.trail) {
        game.challenge = null;
        game.trailMove = route.exit;
        game.lastEvent += ` Take the adventure shortcut to stone ${route.exit}!`;
        return resolveLanding(game, playerIndex, cards, randomInt, from, null, player.position, route.exit);
      }
      recordMove(game, playerIndex, null, from, player.position);
      game.lastEvent += correct ? " Take the short adventure trail!" : " Take the safe trail instead.";
    }
    finishTurn(game, randomInt);
    return game;
  }

  if (action.type !== "roll" || game.phase !== "roll") throw new Error("You cannot roll now");
  let dice = randomIndex(randomInt, 6) + 1;
  if (player.lucky) { game.rerollFrom = dice; dice = randomIndex(randomInt, 6) + 1; delete player.lucky; }
  let exitingTrail = false;
  let trailExit;
  if (player.trail) {
    const route = game.routes.find(value => value.junction === player.trail.junction);
    const length = player.trail.kind === "safe" ? route.safeSteps : route.adventureSteps;
    if (route.exit + player.trail.step + dice - length > game.boardSize) {
      game.lastEvent = `${player.name} rolled ${dice} and needs an exact roll to finish.`;
      recordMove(game, playerIndex, dice, from, from);
      finishTurn(game, randomInt);
      return game;
    }
    moveAlongTrail(game, player, dice);
    game.trailMove = true;
    game.itemsPending = true;
    if (player.trail) {
      game.lastEvent = `${player.name} rolled ${dice} along the ${player.trail.kind} trail.`;
      recordMove(game, playerIndex, dice, from, player.position);
      finishTurn(game, randomInt);
      return game;
    }
    exitingTrail = true;
    trailExit = route.exit;
    game.trailMove = trailExit;
  }
  const destination = exitingTrail ? player.position : player.position + dice;
  return resolveLanding(game, playerIndex, cards, randomInt, from, dice, destination, trailExit);
}

function resolveLanding(game, playerIndex, cards, randomInt, from, dice, destination, routeFrom = from) {
  const player = game.players[playerIndex];
  const movement = Number.isInteger(dice) ? `${player.name} rolled ${dice}` : game.lastEvent;
  if (game.adventureVersion === 1 && destination <= game.boardSize) {
    const route = game.routes?.find(value => value.junction >= routeFrom && value.junction <= destination &&
      !player.visitedRoutes?.includes(value.junction));
    if (route) {
      player.position = route.junction;
      game.routePending = { junction: route.junction, remaining: destination - route.junction };
      game.itemsPending = true;
      game.phase = "route";
      game.lastEvent = `${player.name} reached a junction. Choose your trail!`;
      recordMove(game, playerIndex, dice, from, route.junction, "route");
      return game;
    }
  }
  if (destination > game.boardSize) {
    game.lastEvent = `${player.name} rolled ${dice} and needs an exact roll to finish.`;
    finishTurn(game, randomInt);
    recordMove(game, playerIndex, dice, from, from);
    return game;
  }
  player.position = destination;
  if (game.adventureVersion === 1) game.itemsPending = true;
  if (destination === game.boardSize) {
    game.winner = playerIndex;
    game.phase = "finished";
    game.lastEvent = `${movement} and reached the finish!`;
    recordMove(game, playerIndex, dice, from, destination);
    return game;
  }
  const separateStones = Array.isArray(game.challengeStones);
  const challengeStone = separateStones && game.challengeStones.includes(destination);
  if (!game.cardStones.includes(destination) && !challengeStone) {
    game.lastEvent = `${movement} and moved to stone ${destination}.`;
    finishTurn(game, randomInt);
    recordMove(game, playerIndex, dice, from, destination);
    return game;
  }
  if (!Array.isArray(cards) || cards.length === 0) throw new Error("The card deck is empty");
  const deck = cards.map((card, index) => ({ card, index })).filter(({ card }) =>
    !separateStones || (card && (challengeStone ? card.type === "challenge" : ["points", "move", "jump"].includes(card.type))));
  if (!deck.length) throw new Error("The card deck is empty");
  let selected = deck[randomIndex(randomInt, deck.length)];
  if (selected.card?.type === "challenge") {
    const challengeIndices = deck.filter(({ card }) => card?.type === "challenge").map(({ index }) => index);
    const used = game.usedChallengeCards === undefined ? [] : game.usedChallengeCards;
    if (!Array.isArray(used) || new Set(used).size !== used.length ||
        used.some((index) => !Number.isInteger(index) || !challengeIndices.includes(index))) {
      throw new Error("Invalid challenge history");
    }
    let available = challengeIndices.filter((index) => !used.includes(index));
    const exhausted = available.length === 0;
    if (exhausted) {
      available = challengeIndices.length > 1 ?
        challengeIndices.filter((index) => index !== used[used.length - 1]) : challengeIndices;
    }
    if (!available.includes(selected.index)) {
      const index = available[randomIndex(randomInt, available.length)];
      selected = { card: cards[index], index };
    }
    game.usedChallengeCards = exhausted ? [selected.index] : [...used, selected.index];
  }
  const card = selected.card;
  if (!card || typeof card.text !== "string" || !card.text.trim() || card.text.length > 400) {
    throw new Error("Invalid card");
  }
  if (card.type === "challenge") {
    if (!Array.isArray(card.answers) || card.answers.length < 2 || card.answers.length > 4 ||
        card.answers.some((answer) => typeof answer !== "string" || !answer.trim() || answer.length > 160) ||
        new Set(card.answers.map((answer) => answer.trim().toLowerCase())).size !== card.answers.length ||
        !Number.isInteger(card.correctIndex) || card.correctIndex < 0 || card.correctIndex >= card.answers.length ||
        (card.interaction && (!["order", "memory"].includes(card.interaction.mode) ||
          !Array.isArray(card.interaction.solution) || card.interaction.solution.length < 3 ||
          card.interaction.solution.length > 5 || card.interaction.solution.some(index =>
            !Number.isInteger(index) || index < 0 || index >= card.answers.length)))) {
      throw new Error("Invalid challenge card");
    }
    game.challenge = {
      type: "challenge",
      text: card.text.trim(),
      answers: card.answers.map((answer) => answer.trim()),
      correctIndex: card.correctIndex,
      ...(card.interaction ? { interaction: structuredClone(card.interaction) } : {}),
    };
    game.phase = "challenge";
    game.lastEvent = `${movement}. ${card.text}`;
    recordMove(game, playerIndex, dice, from, destination, "challenge");
    return game;
  }
  if (!validEffect(card, game.boardSize)) throw new Error("Invalid card effect");
  game.phase = "card";
  game.pendingCard = selected.index;
  game.lastEvent = `${player.name} landed on a card stone. Tap the deck to draw a card!`;
  recordMove(game, playerIndex, dice, from, destination, "card");
  return game;
}

export function playerView(game) {
  const view = structuredClone(game);
  if (view.challenge) view.challenge = publicChallenge(view.challenge);
  return view;
}

