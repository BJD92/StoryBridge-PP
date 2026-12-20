export const adventureItems = [
  { id: "charm", name: "Lucky Charm", description: "Reroll your next die once before moving." },
  { id: "shield", name: "Shield", description: "Protect against the next backwards-movement card." },
  { id: "compass", name: "Magic Compass", description: "Move forward two stones before rolling." },
  { id: "hint", name: "Puzzle Hint", description: "Reveal a first step or remove a wrong answer." },
];

export function buildRoutes(game) {
  const columns = game.boardSize >= 100 ? 20 : 10;
  const count = game.boardSize >= 100 ? 3 : 2;
  const blocked = new Set([...(game.cardStones || []), ...(game.challengeStones || [])]);
  const available = Array.from({ length: game.boardSize - 1 }, (_, index) => index + 1)
    .filter(stone => (stone - 1) % columns >= 1 && (stone - 1) % columns <= columns - 4 && !blocked.has(stone) &&
      (Math.floor((stone - 1) / columns) + 2) * columns - (stone - 1) % columns < game.boardSize);
  function choose(junctions) {
    if (junctions.length === count) return junctions;
    const target = Math.floor((game.boardSize - columns) * (junctions.length + 1) / (count + 1));
    const candidates = available.filter(stone => junctions.every(junction => Math.abs(junction - stone) >= 5))
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b);
    for (const junction of candidates) {
      const result = choose([...junctions, junction]);
      if (result) return result;
    }
    return null;
  }
  const junctions = choose([])?.sort((a, b) => a - b) || [];
  const middle = Math.floor(junctions.length / 2);
  const twoRow = [middle, ...junctions.map((_, index) => index)].find(index =>
    junctions[index] !== undefined && junctions[index] + columns * 2 < game.boardSize);
  return junctions.map((junction, index) => {
    const row = Math.floor((junction - 1) / columns), offset = (junction - 1) % columns;
    const rowsAhead = index === twoRow ? 2 : 1;
    const exit = (row + rowsAhead) * columns + (rowsAhead === 2 ? offset : columns - 1 - offset) + 1;
    return { junction, exit, safeSteps: 0, adventureSteps: rowsAhead + 1 };
  });
}

export function collectItem(game, randomInt) {
  if (game.adventureVersion !== 1 || !game.itemsPending) return;
  delete game.itemsPending;
  const player = game.players[game.turn];
  player.inventory ||= [];
  if (game.phase === "finished" || player.inventory.length >= 3) return;
  const chance = randomInt(4);
  if (!Number.isInteger(chance) || chance < 0 || chance >= 4) throw new Error("Invalid random result");
  if (chance !== 0) return;
  const index = randomInt(adventureItems.length);
  if (!Number.isInteger(index) || index < 0 || index >= adventureItems.length) throw new Error("Invalid random result");
  const item = { ...adventureItems[index] };
  player.inventory.push(item);
  game.lastItem = { number: (game.lastItem?.number || 0) + 1, slot: game.turn, item };
  game.lastEvent += ` ${player.name} found ${item.name}!`;
}

export function moveAlongTrail(game, player, amount) {
  const trail = player.trail;
  const route = game.routes?.find(value => value.junction === trail?.junction);
  if (!route || !["safe", "adventure"].includes(trail.kind) || !Number.isInteger(trail.step)) {
    throw new Error("Invalid route progress");
  }
  const length = trail.kind === "safe" ? route.safeSteps : route.adventureSteps;
  const destination = trail.step + amount;
  if (destination < 0) {
    player.position = Math.max(0, route.junction + destination);
    delete player.trail;
  } else if (destination >= length) {
    player.position = Math.min(game.boardSize, route.exit + destination - length);
    if (trail.kind === "safe") player.points += 2;
    delete player.trail;
  } else trail.step = destination;
}

export function publicChallenge(challenge) {
  const view = structuredClone(challenge);
  delete view.correctIndex;
  if (view.interaction) {
    view.interaction.length = view.interaction.solution.length;
    if (view.interaction.mode === "memory" && !view.memoryHidden) {
      view.interaction.preview = view.interaction.solution.map(index => view.answers[index]);
    } else delete view.interaction.preview;
    delete view.interaction.solution;
  }
  return view;
}
