const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "game-player.js"), "utf8");
const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
const token = "ab".repeat(32);
const connection = "cd".repeat(32);

test("action clouds stay beside their controls when the page is scaled", () => {
  const styles = {};
  const cloud = { classList: { toggle() {} }, style: { setProperty(key, value) { styles[key] = value; } } };
  const button = { getBoundingClientRect() { return { top: 87, right: 167, height: 40.2 }; } };
  const layout = { clientWidth: 600, clientHeight: 400,
    getBoundingClientRect() { return { top: 20, left: 33, width: 402, height: 268 }; } };
  const context = { $: id => id === "cloud" ? cloud : button, document: { querySelector: () => layout } };
  vm.runInNewContext(source.slice(source.indexOf("  function placeCloud("), source.indexOf("  function ", source.indexOf("  function placeCloud(") + 1)), context);
  context.placeCloud("cloud", "button", true);
  assert.ok(Math.abs(parseFloat(styles["--cloud-top"]) - 115) < .001);
  assert.ok(Math.abs(parseFloat(styles["--cloud-left"]) - 212) < .001);
});

function snapshot() {
  return {
    id: "game", revision: 0, slot: 0,
    state: {
      boardSize: 20, cardStones: [3], players: [
        { name: "Ada", position: 0, points: 0 }, { name: "Pip", position: 0, points: 0 },
      ], turn: 0, phase: "roll", boostUsed: false, challenge: null, winner: null, lastEvent: "Ready",
      theme: { title: "Forest Quest", stone: "leaf", palette: "forest" },
    },
  };
}

function player(client, legacy = false, holdReveal = false, holdSteps = false, reducedMotion = false, media = {}) {
  const elements = new Map();
  const clock = { now: Date.now() };
  const playerValue = JSON.stringify({ mode: "game", token });
  const values = new Map([["storybridge.game-connection." + token, connection], ["storybridge.code-player", playerValue]]);
  const sessionValues = new Map([["storybridge.code-player", playerValue]]);
  function makeElement(id = "") {
    const classes = new Set(["game-content", "game-retry", "game-join", "game-challenge-reopen",
      "game-celebration", "game-feedback", "game-turn-announcement"].includes(id) ? ["hidden"] : []);
    return {
      children: [], textContent: "", disabled: false, dataset: {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 100, height: 60 }; },
      firstElementChild: { setAttribute(key, value) { this[key] = value; } },
      style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } },
      classList: {
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      },
      addEventListener(name, fn) { this[name === "close" ? "closeEvent" : name] = fn; },
      setAttribute(key, value) { this[key] = value; },
      showModal() { this.open = true; },
      close() { this.open = false; if (this.closeEvent) this.closeEvent(); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  }
  const window = {
    location: { search: legacy === true ? "?token=" + token : "", hash: legacy === "hash" ? "#token=" + token : "",
      pathname: "/game-player.html" },
    history: { replaceState() {} },
    localStorage: {
      getItem(key) { return values.get(key) || null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    sessionStorage: {
      getItem(key) { return sessionValues.get(key) || null; },
      setItem(key, value) { sessionValues.set(key, value); },
      removeItem(key) { sessionValues.delete(key); },
    },
    matchMedia(query) { return { matches: reducedMotion && query.includes("prefers-reduced-motion") }; },
    ResizeObserver: class {
      constructor(callback) { window.viewportResize = callback; }
      observe(target) { window.resizeTarget = target; }
    },
    addEventListener() {},
    requestAnimationFrame(fn) { fn(); },
    setInterval(fn, delay) { if (delay === 3000) window.poll = fn; else window.turnTick = fn; },
    steps: [],
    effectTimers: [],
    setTimeout(fn, delay) {
      if (holdReveal && delay === 3800) window.finishReveal = fn;
      else if (holdSteps && delay === 450) window.steps.push(fn);
      else if (delay === 2400 || delay === 4200) window.effectTimers.push(fn);
      else fn();
    },
  };
  Object.assign(window, media);
  const document = { hidden: false, getElementById: element, querySelector: element,
    createElement: () => makeElement(), addEventListener() {} };
  const context = { window, document, URLSearchParams, console, Date: class extends Date { static now() { return clock.now; } } };
  vm.runInNewContext(common, context);
  let noticeVersion = 0;
  const fixtureClient = Object.assign({}, client, { async rpc(name, args) {
    const result = await client.rpc(name, args);
    if (name === "game_player_notice" && !result.error && result.data && result.data.state &&
        (!result.data.state.noticeVisibility || result.data.state.noticeVisibility.key !== args.p_key ||
          result.data.state.noticeVisibility.open !== args.p_open)) {
      return { data: { ...result.data, revision: result.data.revision + 1,
        state: { ...result.data.state, noticeVisibility: { key: args.p_key, open: args.p_open, version: ++noticeVersion } } } };
    }
    return result;
  } });
  Object.assign(window.StoryBridge, { getClient: () => fixtureClient, makeToken: () => "ef".repeat(32),
    edgeErrorMessage: async () => "Action failed" });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "game-effects.js"), "utf8"), context);
  vm.runInNewContext(source, context);
  return { element, values, sessionValues, window, clock };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test("memory Ready hides the preview and tapped sequences submit as one authoritative answer", async () => {
  let state = snapshot();
  state.state.phase = "challenge";
  state.state.lastMove = {number: 1,slot: 0,from: 0,landed: 3,position: 3,roll: 3,kind: "challenge"};
  state.state.players[0].position = 3;
  state.state.challenge = {text: "Remember",answers: ["Sun","Moon","Star","Cloud"],
    interaction: {mode: "memory",length: 3,preview: ["Star","Sun","Moon"]}};
  const actions = [];
  const app = player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : state,error: null}; },
    functions: {async invoke(_name,request) {
      actions.push(request.body.action);
      state = structuredClone(state);
      state.revision++;
      if (request.body.action.type === "begin_challenge") {
        state.state.challenge.memoryHidden = true;
        delete state.state.challenge.interaction.preview;
      } else { state.state.challenge = null; state.state.phase = "roll"; state.state.turn = 1; }
      return {data: state,error: null};
    }},
  });
  await tick();
  assert.equal(app.element("game-notice-answers").children[0].textContent, "Star - Sun - Moon");
  app.element("game-notice-answers").children[1].click();
  await tick();
  const answers = app.element("game-notice-answers").children;
  answers[3].click(); answers[1].click(); answers[2].click();
  assert.equal(answers[6].disabled, false);
  answers[6].click();
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(actions)), [{type: "begin_challenge"}, {type: "answer",answer: [2,0,1]}]);
  assert.equal(app.element("game-notice").open, false);
});

test("route choices block rolling, are owner-only and close after a successful choice", async () => {
  let state = snapshot();
  state.state.adventureVersion = 1;
  state.state.routes = [{junction: 6,exit: 10,safeSteps: 4,adventureSteps: 2}];
  state.state.phase = "route";
  state.state.routePending = {junction: 6,remaining: 1};
  state.state.players[0].position = 6;
  const observer = player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : {...state,slot: 1},error: null}; },
    functions: {},
  });
  const app = player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : state,error: null}; },
    functions: {async invoke(_name,request) {
      assert.deepEqual(JSON.parse(JSON.stringify(request.body.action)), {type: "choose_route",route: "safe"});
      state = structuredClone(state); state.revision++;
      state.state.phase = "roll"; state.state.turn = 1; delete state.state.routePending;
      state.state.players[0].trail = {junction: 6,kind: "safe",step: 1};
      return {data: state,error: null};
    }},
  });
  await tick();
  assert.equal(app.element("game-roll").disabled, true);
  assert.equal(app.element("game-route-choice").open, true);
  assert.equal(observer.element("game-route-safe").disabled, true);
  app.element("game-route-safe").click();
  await tick();
  assert.equal(app.element("game-route-choice").open, false);
  assert.equal(state.state.players[0].trail.step, 1);
});

test("shortcut choices identify the main-board safe route and destination stone", async () => {
  const state = snapshot();
  state.state.adventureVersion = 1;
  state.state.routes = [{junction: 2,exit: 19,safeSteps: 0,adventureSteps: 2}];
  state.state.phase = "route"; state.state.routePending = {junction: 2,remaining: 1};
  state.state.players[0].position = 2;
  const app = player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : state,error: null}; },
    functions: {},
  });
  await tick();
  assert.equal(app.element("game-route-choice").open, true);
  assert.match(app.element("game-route-safe").textContent, /main board/);
  assert.match(app.element("game-route-adventure").textContent, /stone 19/);
  assert.match(app.element("game-route-description").textContent, /between rows/);
  assert.match(app.element("game-route-failure").textContent, /main board/);
});

test("inventory actions use an item once and shared pickups announce the receiving player", async () => {
  let state = snapshot();
  state.state.adventureVersion = 1; state.state.routes = [];
  const charm = {id: "charm",name: "Lucky Charm",description: "Reroll"};
  state.state.players[0].inventory = [charm];
  let uses = 0;
  const app = player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : state,error: null}; },
    functions: {async invoke(_name,request) {
      uses++;
      assert.deepEqual(JSON.parse(JSON.stringify(request.body.action)), {type: "use_item",index: 0});
      state = structuredClone(state); state.revision++;
      state.state.itemUsed = true; state.state.players[0].inventory = [];
      return {data: state,error: null};
    }},
  });
  await tick();
  assert.equal(app.element("game-inventory").children[1].textContent, "Items:");
  assert.equal(app.element("game-inventory").children[2].disabled, false);
  assert.equal(app.element("game-inventory").children[2].textContent, "");
  assert.equal(app.element("game-inventory").children[2].children[0].src, "images/game-item-charm.svg");
  app.element("game-inventory").children[2].click();
  assert.equal(app.element("game-item-confirm").open, true);
  assert.match(app.element("game-item-title").textContent, /Lucky Charm/);
  assert.equal(uses, 0);
  app.element("game-item-no").click();
  assert.equal(app.element("game-item-confirm").open, false);
  assert.equal(uses, 0);
  app.element("game-inventory").children[2].click();
  app.element("game-item-yes").click();
  await tick();
  assert.equal(uses, 1);
  assert.equal(app.element("game-item-confirm").open, false);
  assert.equal(app.element("game-inventory").children[0].textContent, "Your items (0/3)");
  state = structuredClone(state); state.revision++;
  state.state.lastItem = {number: 1,slot: 1,item: {id: "shield",name: "Shield",description: "Protect"}};
  await app.window.poll();
  assert.equal(app.element("game-celebration-text").textContent, "Pip found Shield!");
  const timers = app.window.effectTimers.length;
  await app.window.poll();
  assert.equal(app.window.effectTimers.length, timers);
});

test("item confirmation cannot spend an item after a turn change or lost connection", async () => {
  for (const disconnected of [false,true]) {
    let state = snapshot();
    state.state.adventureVersion = 1; state.state.routes = [];
    state.state.players[0].inventory = [{id: "shield",name: "Shield",description: "Protect"}];
    let uses = 0, offline = false;
    const app = player({
      async rpc(name) { return offline ? {error: {message: "Offline"}} :
        {data: name === "game_player_art" ? "/9j/2Q==" : state,error: null}; },
      functions: {async invoke() { uses++; throw new Error("Unexpected item use"); }},
    });
    await tick();
    app.element("game-inventory").children[2].click();
    assert.equal(app.element("game-item-confirm").open, true);
    if (disconnected) offline = true;
    else { state = structuredClone(state); state.revision++; state.state.turn = 1; }
    await app.window.poll();
    assert.equal(app.element("game-item-confirm").open, false);
    app.element("game-item-yes").click();
    assert.equal(uses, 0);
  }
});

test("pickup announcements follow answer celebrations for both the owner and observers", async () => {
  let state = snapshot();
  const clients = [0,1].map(slot => player({
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : {...state,slot},error: null}; },
    functions: {},
  }));
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.lastAnswer = {number: 1,slot: 0,correct: true};
  state.state.lastItem = {number: 1,slot: 0,item: {id: "shield",name: "Shield",description: "Protect"}};
  for (const app of clients) {
    await app.window.poll();
    assert.match(app.element("game-celebration-text").textContent, /Great answer, Ada/);
    app.window.effectTimers[0]();
    assert.equal(app.element("game-celebration-text").textContent, "Ada found Shield!");
  }
});
test("floating routes and shared-stone token positions clear every stone outline", () => {
  const board = fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8");
  const first = board.indexOf("  function createFloatGrid("), last = board.indexOf("  function positionTokens(", first);
  const context = {};
  vm.runInNewContext(board.slice(first, last) + "\nthis.createFloatGrid = createFloatGrid;", context);
  const obstacle = { left: 100, top: 60, right: 140, bottom: 100 };
  const grid = context.createFloatGrid(300, 200, 20, [obstacle]);
  const from = grid.nearest({ x: 50, y: 80 }, []);
  const to = grid.nearest({ x: 200, y: 80 }, []);
  const route = grid.route(from, to);
  function clear(point) {
    assert.ok(point.x + 10 <= obstacle.left - 4 || point.x - 10 >= obstacle.right + 4 ||
      point.y + 10 <= obstacle.top - 4 || point.y - 10 >= obstacle.bottom + 4);
  }
  route.forEach(clear);
  for (let index = 1; index < route.length; index++) {
    for (const fraction of [0.25, 0.5, 0.75]) clear({
      x: route[index - 1].x + (route[index].x - route[index - 1].x) * fraction,
      y: route[index - 1].y + (route[index].y - route[index - 1].y) * fraction,
    });
  }
  const occupied = [];
  for (let slot = 0; slot < 10; slot++) {
    const point = grid.nearest({ x: 120, y: 116 }, occupied);
    clear(point);
    assert.ok(occupied.every(other => Math.abs(other.x - point.x) >= 22 || Math.abs(other.y - point.y) >= 22));
    occupied.push(point);
  }
});

test("dense board paths reach the destination row without crossing stone outlines", () => {
  const board = fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8");
  const first = board.indexOf("  function createFloatGrid("), last = board.indexOf("  function positionTokens(", first);
  const context = {};
  vm.runInNewContext(board.slice(first, last) + "\nthis.createFloatGrid = createFloatGrid;", context);
  const xOffsets = [-8, 10, -5, 8, -9, 6, 0, -6], yOffsets = [5, -8, 7, -3, 8, -6, 4, -2];
  for (const [size, marker, piece] of [[100, 32, 18], [150, 32, 18], [200, 28, 16]]) {
    const columns = 20, rows = Math.ceil(size / columns), cellWidth = 1136 / columns, cellHeight = 736 / rows;
    const boxes = Array.from({length: size}, (_, index) => {
      const row = Math.floor(index / columns), offset = index % columns;
      const column = row % 2 ? columns - 1 - offset : offset;
      const x = 32 + cellWidth * (column + (50 + xOffsets[index % 8]) / 100);
      const y = 32 + cellHeight * (row + (50 + yOffsets[index % 8]) / 100);
      return {left: x - marker / 2, right: x + marker / 2, top: y - marker / 2, bottom: y + marker / 2};
    });
    const grid = context.createFloatGrid(1200, 800, piece, boxes, 2);
    const from = grid.nearest({x: 20, y: 20}, []);
    for (const index of [21, 41, size - 2]) {
      const box = boxes[index], target = {x: (box.left + box.right) / 2, y: box.bottom + piece / 2 + 8};
      const to = grid.nearest(target, []);
      assert.ok(Math.hypot(to.x - target.x, to.y - target.y) < 55, `${size} stones: destination ${index + 1}`);
      for (const point of grid.route(from, to)) {
        assert.ok(boxes.every(box => point.x + piece / 2 <= box.left || point.x - piece / 2 >= box.right ||
          point.y + piece / 2 <= box.top || point.y - piece / 2 >= box.bottom));
      }
    }
  }
});

test("playback follows every selected trail step before continuing on the main board", () => {
  const board = fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8");
  const first = board.indexOf("  function movementWaypoints("), last = board.indexOf("  function createPlayback(", first);
  const context = {};
  vm.runInNewContext(board.slice(first, last) + "\nthis.movementWaypoints = movementWaypoints;", context);
  const state = {routes: [{junction: 42, exit: 82, safeSteps: 4, adventureSteps: 3}]};
  function waypoints(fromStep, toStep, position, landed = position, kind = "adventure") {
    const move = {position, trailPath: {junction: 42, kind, fromStep, toStep}};
    return JSON.parse(JSON.stringify(context.movementWaypoints(move, state, null, null, 42, landed)));
  }
  assert.deepEqual(waypoints(0, 2, 42), [{trail: "42:adventure:1"}, {trail: "42:adventure:2"}]);
  assert.deepEqual(waypoints(0, 3, 83), [
    {trail: "42:adventure:1"}, {trail: "42:adventure:2"}, {stone: 82}, {stone: 83},
  ]);
  assert.deepEqual(waypoints(1, 3, 83, 42), [{trail: "42:adventure:2"}, {stone: 82}, {stone: 83}]);
  assert.deepEqual(waypoints(1, 3, 42, 42, "safe"), [{trail: "42:safe:2"}, {trail: "42:safe:3"}]);
  const ordinary = context.movementWaypoints({position: 5}, state, null, null, 2, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(ordinary)), [{stone: 3}, {stone: 4}, {stone: 5}]);
  const entered = context.movementWaypoints({position: 42}, state, null,
    {junction: 42, kind: "adventure", step: 0}, 42, 42);
  assert.deepEqual(JSON.parse(JSON.stringify(entered)), []);
});

test("floating playback stops at each adventure marker before the exit", () => {
  const board = fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8");
  const first = board.indexOf("  function movementWaypoints("), last = board.indexOf("  function createNotices(", first);
  const frames = [], callbacks = [], layouts = new WeakMap(), points = {
    "42:adventure:1": {x: 420, y: 50}, "42:adventure:2": {x: 420, y: 100},
  };
  const stones = {querySelectorAll: () => []}, start = {querySelectorAll: () => []};
  const grid = {nearest: point => point, route: (from, to) => [from, to]};
  const camera = {update() {}, float(point) { frames.push(point); }, endFloat() {}, reset() {}};
  const context = {
    floatLayouts: layouts,
    render(_stones, state) {
      const player = state.players[0];
      const position = player.trail && points[player.trail.junction + ":" + player.trail.kind + ":" + player.trail.step];
      layouts.set(stones, {grid, positions: [position || {x: player.position * 10, y: 0}],
        size: 18, anchor: stone => ({x: stone * 10, y: 0}), routePoints: points, artwork: {appendChild() {}}});
    },
    createPiece: () => ({className: "", style: {}, setAttribute() {}, remove() {}}),
    window: {matchMedia: () => ({matches: false}), requestAnimationFrame: fn => { callbacks.push(fn); return callbacks.length; },
      cancelAnimationFrame() {}, setTimeout() {}},
  };
  vm.runInNewContext(board.slice(first, last) + "\nthis.createPlayback = createPlayback;", context);
  let completed = 0;
  const playback = context.createPlayback(stones, null, start, camera, (_state, isNew) => { if (isNew) completed++; });
  const state = {players: [{position: 42}], boardSize: 100, routes: [
    {junction: 42, exit: 82, safeSteps: 0, adventureSteps: 3},
  ], lastMove: {number: 1, slot: 0, position: 42}};
  playback.update(state);
  const final = structuredClone(state);
  final.players[0].position = 83;
  final.lastMove = {number: 2, slot: 0, from: 42, landed: 83, position: 83, travel: "trail",
    trailPath: {junction: 42, kind: "adventure", fromStep: 0, toStep: 3}};
  playback.update(final);
  let time = 0;
  while (callbacks.length && time < 10000) { callbacks.shift()(time); time += 100; }
  assert.equal(completed, 1);
  assert.equal(playback.isPlaying(), false);
  assert.ok(time >= 4 * 700);
  let index = 0;
  for (const target of [points["42:adventure:1"], points["42:adventure:2"], {x: 820, y: 0}, {x: 830, y: 0}]) {
    index = frames.findIndex((point, i) => i >= index && Math.hypot(point.x - target.x, point.y - target.y) < 0.001);
    assert.ok(index >= 0);
    index++;
  }
  assert.ok(frames.some((point, i) => i > 0 && point.x === frames[i - 1].x && point.y === frames[i - 1].y));
});

test("all players see the named turn once, after correct-answer celebrations and never over a winner", async () => {
  let state = snapshot();
  const apps = [0, 1].map(slot => {
    const timers = [];
    const app = player({ async rpc(name) {
      return { data: name === "game_player_art" ? "/9j/2Q==" : { ...state, slot } };
    } }, false, false, false, false, { setTimeout(fn, delay) {
      if (delay === 2000 || delay === 2400 || delay === 4200) timers.push({ fn, delay });
      else fn();
    } });
    return { app, timers };
  });
  await tick();
  for (const { app, timers } of apps) {
    assert.equal(app.element("game-turn-announcement-text").textContent, "Ada's Turn");
    assert.equal(app.element("game-turn-announcement").classList.contains("hidden"), false);
    await app.window.poll();
    assert.equal(timers.length, 1);
    timers.shift().fn();
  }
  state = structuredClone(state);
  state.revision++;
  state.state.turn = 1;
  state.state.lastAnswer = { number: 1, slot: 0, correct: true };
  for (const { app, timers } of apps) {
    await app.window.poll();
    assert.match(app.element("game-celebration-text").textContent, /Great answer, Ada/);
    assert.equal(app.element("game-turn-announcement").classList.contains("hidden"), true);
    timers.shift().fn();
    assert.equal(app.element("game-turn-announcement-text").textContent, "Pip's Turn");
    assert.equal(app.element("game-turn-announcement").classList.contains("hidden"), false);
  }
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 1;
  state.state.players[1].position = 20;
  for (const { app, timers } of apps) {
    await app.window.poll();
    timers.shift().fn();
    assert.equal(app.element("game-turn-announcement").classList.contains("hidden"), true);
    assert.equal(app.element("game-celebration-text").textContent, "Pip wins the adventure!");
  }
});

test("Save and Close disconnects the player, clears old credentials and explains how to resume", async () => {
  const app = player({ rpc: async () => ({ data: null, error: { message: "Game is saved and closed" } }) });
  await tick();
  assert.match(app.element("game-status").textContent, /progress is safe/);
  assert.match(app.element("game-status").textContent, /new code/);
  assert.equal(app.element("game-join").classList.contains("hidden"), false);
  assert.equal(app.values.has("storybridge.game-connection." + token), false);
  assert.equal(app.values.has("storybridge.code-player"), false);
  assert.equal(app.sessionValues.has("storybridge.code-player"), false);
});

function audioDevice() {
  const instances = [];
  class AudioContext {
    constructor() { this.state = "suspended"; this.currentTime = 0; this.destination = {}; this.notes = []; this.gains = []; instances.push(this); }
    async resume() { this.state = "running"; }
    createGain() {
      const gain = { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
      this.gains.push(gain);
      return gain;
    }
    createOscillator() {
      const note = { frequency: {}, connect() {}, start() {}, stop() {} };
      this.notes.push(note);
      return note;
    }
  }
  return { AudioContext, instances };
}

test("sound starts only after a tap, does not repeat on polling and mutes immediately", async () => {
  let state = snapshot();
  const device = audioDevice();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, false, false, device);
  await tick();
  assert.equal(device.instances.length, 0);
  assert.equal(app.element("game-sound")["aria-label"], "Sound");
  assert.equal(app.element("game-sound").title, "Turn sound on");
  app.element("game-sound").click();
  await tick();
  const audio = device.instances[0];
  assert.equal(audio.state, "running");
  assert.equal(app.element("game-sound").title, "Turn sound off");
  assert.equal(app.element("game-sound").textContent, "");
  assert.equal(audio.notes.length, 3);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "challenge";
  state.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
  await app.window.poll();
  assert.equal(audio.notes.length, 6);
  await app.window.poll();
  assert.equal(audio.notes.length, 6);
  app.element("game-sound").click();
  assert.equal(audio.gains[0].gain.value, 0);
  app.element("game-challenge-reopen").click();
  assert.equal(audio.notes.length, 6);
  assert.equal(app.element("game-sound")["aria-pressed"], "false");
});

test("audio startup failure is reported and can be retried without blocking turns", async () => {
  const device = audioDevice();
  let denied = true;
  device.AudioContext.prototype.resume = async function () {
    if (denied) throw new Error("Audio denied");
    this.state = "running";
  };
  const state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, false, false, device);
  await tick();
  app.element("game-sound").click();
  await tick();
  assert.match(app.element("game-effects-message").textContent, /Sound couldn't start/);
  assert.equal(app.element("game-sound").disabled, false);
  assert.equal(app.element("game-roll").disabled, false);
  denied = false;
  app.element("game-sound").click();
  await tick();
  assert.equal(app.element("game-sound")["aria-pressed"], "true");
  assert.equal(app.element("game-effects-message").textContent, "");
});

test("narration reads revealed cards once, can replay, and stops when the dialog closes", async () => {
  let state = snapshot();
  const spoken = [];
  let cancellations = 0;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, false, false, {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => [{ lang: "en-GB", localService: true }],
      speak: speech => spoken.push(speech), cancel: () => { cancellations++; },
    },
  });
  await tick();
  app.element("game-narration").click();
  assert.equal(app.element("game-narration")["aria-label"], "Narration");
  assert.equal(app.element("game-narration").title, "Turn narration off");
  assert.equal(app.element("game-narration").textContent, "");
  assert.equal(spoken[0].text, "Narration is on.");
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "card";
  state.state.pendingCard = 0;
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "card", event: null };
  await app.window.poll();
  assert.equal(spoken.length, 1);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "roll";
  state.state.lastMove = { number: 2, slot: 0, position: 3, kind: "card", event: "The fox shares a gift." };
  await app.window.poll();
  assert.equal(spoken.length, 2);
  assert.equal(spoken[1].text, "The fox shares a gift.");
  await app.window.poll();
  assert.equal(spoken.length, 2);
  app.element("game-read-aloud").click();
  assert.equal(spoken.length, 3);
  app.element("game-notice-close").click();
  await tick();
  assert.ok(cancellations >= 3);
  assert.equal(app.element("game-read-aloud").disabled, true);
  app.element("game-narration").click();
  assert.equal(app.element("game-narration")["aria-pressed"], "false");
});

test("correct answers and winning celebrate once, and older timers cannot dismiss a newer celebration", async () => {
  let state = snapshot();
  state.state.phase = "challenge";
  state.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "challenge", event: null };
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "roll";
  state.state.challenge = null;
  state.state.turn = 1;
  state.state.players[0].points = 2;
  await app.window.poll();
  assert.match(app.element("game-celebration-text").textContent, /Great answer, Ada/);
  assert.equal(app.element("game-confetti").children.length, 18);
  assert.equal(app.window.effectTimers.length, 1);
  await app.window.poll();
  assert.equal(app.window.effectTimers.length, 1);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 1;
  await app.window.poll();
  assert.equal(app.element("game-celebration-text").textContent, "Pip wins the adventure!");
  app.window.effectTimers.shift()();
  assert.equal(app.element("game-celebration").classList.contains("hidden"), false);
  app.window.effectTimers.shift()();
  assert.equal(app.element("game-celebration").classList.contains("hidden"), true);
});

test("reduced motion keeps celebration text without confetti, and atmosphere stays on", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, false, true);
  await tick();
  assert.equal(app.element("game-atmosphere").children.length, 12);
  assert.equal(app.element("game-atmosphere").dataset.palette, "forest");
  assert.equal(app.element("game-atmosphere").classList.contains("hidden"), false);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 0;
  await app.window.poll();
  assert.equal(app.element("game-celebration-text").textContent, "Ada wins the adventure!");
  assert.equal(app.element("game-confetti").children.length, 0);
  assert.equal(app.element("game-atmosphere").classList.contains("hidden"), false);
});

test("unavailable voices report narration errors without blocking the game or using a remote voice", async () => {
  const state = snapshot();
  let spoken = false;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, false, false, {
    SpeechSynthesisUtterance: class {},
    speechSynthesis: {
      getVoices: () => [{ lang: "en-GB", localService: false }],
      speak: () => { spoken = true; }, cancel() {},
    },
  });
  await tick();
  app.element("game-narration").click();
  assert.equal(spoken, false);
  assert.equal(app.element("game-narration")["aria-pressed"], "false");
  assert.match(app.element("game-effects-message").textContent, /Narration couldn't start/);
  assert.equal(app.element("game-roll").disabled, false);
});

test("a card that wins celebrates after the card closes, while incorrect answers do not celebrate", async () => {
  let state = snapshot();
  state.state.phase = "challenge";
  state.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "challenge", event: null };
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "roll";
  state.state.challenge = null;
  await app.window.poll();
  assert.equal(app.window.effectTimers.length, 1);
  assert.equal(app.element("game-feedback").classList.contains("hidden"), false);
  assert.equal(app.element("game-celebration").classList.contains("hidden"), true);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 0;
  state.state.lastMove = { number: 2, slot: 0, position: 20, kind: "card", event: "A magical shortcut!" };
  await app.window.poll();
  assert.equal(app.element("game-notice").open, true);
  assert.equal(app.window.effectTimers.length, 1);
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-celebration-text").textContent, "Ada wins the adventure!");
});

test("wrong answers notify all observers once, and the winner gets a game-over dialog after fireworks", async () => {
  let state = snapshot();
  const app = player({ async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; } });
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.lastAnswer = { number: 1, slot: 1, correct: false, explanation: "Correct answer: Blue" };
  state.state.lastMove = { number: 1, slot: 1, position: 3, kind: "challenge" };
  state.state.players[1].position = 3;
  await app.window.poll();
  assert.equal(app.element("game-feedback-text").textContent, "Good try, Pip! Correct answer: Blue. Keep adventuring!");
  assert.equal(app.element("game-feedback").classList.contains("hidden"), false);
  assert.equal(app.element("game-celebration").classList.contains("hidden"), true);
  await app.window.poll();
  assert.equal(app.window.effectTimers.length, 1);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 0;
  state.state.lastMove = { number: 2, slot: 0, position: 20 };
  state.state.players[0].position = 20;
  await app.window.poll();
  assert.equal(app.element("game-confetti").children.length, 18);
  assert.equal(app.element("game-over").open, undefined);
  app.window.effectTimers.shift()();
  assert.equal(app.element("game-celebration").classList.contains("hidden"), false);
  app.window.effectTimers.shift()();
  assert.equal(app.element("game-over").open, true);
  assert.equal(app.element("game-over-text").textContent, "Ada wins the adventure!");
  app.element("game-over-return").click();
  assert.equal(app.window.location.href, "player.html?join=1");
  assert.equal(app.values.has("storybridge.code-player"), false);
  assert.equal(app.sessionValues.has("storybridge.code-player"), false);
  assert.equal(app.values.has("storybridge.game-connection." + token), false);
});

test("a failed shared close keeps the challenge available and reports the error until retry succeeds", async () => {
  const state = snapshot();
  state.state.phase = "challenge";
  state.state.challenge = { text: "What is 3 + 4?", answers: ["7", "6"] };
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "challenge" };
  let fail = true;
  const app = player({ async rpc(name) {
    if (name === "game_player_notice" && fail) return { error: { message: "Offline" } };
    return { data: name === "game_player_art" ? "/9j/2Q==" : state };
  } });
  await tick();
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-notice").open, true);
  assert.match(app.element("game-status").textContent, /Couldn't close the dialog for everyone/);
  fail = false;
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-notice").open, false);
  assert.equal(app.element("game-status").textContent, "It's your turn!");
});

test("a failed owner card Close keeps the card open and retry completes it once", async () => {
  let state = snapshot(), fail = true;
  Object.assign(state.state, { phase: "card", cardRevealed: true,
    lastMove: { number: 1, slot: 0, position: 3, kind: "card", event: "A gift" }, lastEvent: "A gift" });
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
    functions: { async invoke(_name, args) {
      assert.equal(args.body.action.type, "complete_card");
      if (fail) return { error: { message: "Offline" } };
      state = structuredClone(state);
      state.revision++;
      delete state.state.cardRevealed;
      Object.assign(state.state, { phase: "roll", turn: 1,
        noticeVisibility: { key: "card:1", open: false, version: 1 } });
      return { data: state };
    } },
  });
  await tick();
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-notice").open, true);
  assert.equal(app.element("game-notice-close").disabled, false);
  assert.equal(app.element("game-notice-close").classList.contains("hidden"), false);
  assert.match(app.element("game-status").textContent, /Couldn't confirm/);
  fail = false;
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-notice").open, false);
  assert.equal(state.state.turn, 1);
});

test("Back to studio dismisses only the host preview without completing or hiding the shared card", async () => {
  const state = snapshot();
  Object.assign(state.state, { phase: "card", cardRevealed: true,
    lastMove: { number: 1, slot: 0, position: 3, kind: "card", event: "A gift" }, lastEvent: "A gift" });
  const app = player({ async rpc(name) {
    return { data: name === "game_player_art" ? "/9j/2Q==" : state };
  } });
  await tick();
  let sharedChanges = 0;
  const notices = app.window.StoryBridgeBoard.createNotices(null, null, null, null, () => sharedChanges++, true);
  notices.update(state.state, true, false);
  assert.equal(app.element("game-notice-close").textContent, "Back to studio");
  app.element("game-notice-close").click();
  assert.equal(app.element("game-notice").open, false);
  assert.equal(sharedChanges, 0);
  assert.equal(state.state.cardRevealed, true);
  assert.equal(state.state.noticeVisibility, undefined);
  notices.update(state.state, false, false);
  assert.equal(app.element("game-notice").open, false);
});

test("character rings match all the colours on a shared stone and update when someone moves away", async () => {
  let state = snapshot();
  state.state.tokenSet = "children-v1";
  state.state.tokenSlots = [3, 7];
  state.state.players.forEach(person => { person.position = 3; });
  const app = player({ async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; } });
  await tick();
  const colours = [0, 1].map(slot => app.window.StoryBridgeBoard.pieceColour(slot, state.state));
  assert.notEqual(colours[0], colours[1]);
  const marker = app.element("game-stones").children[2].children[0];
  assert.match(marker.className, /has-player-colours/);
  assert.equal(marker.style["--game-stone-colours"], `${colours[0]} 0deg 180deg, ${colours[1]} 180deg 360deg`);
  assert.equal(app.element("game-own-player-token").children[0].style["--game-piece-colour"], colours[0]);
  state = structuredClone(state);
  state.revision++;
  state.state.players[1].position = 4;
  await app.window.poll();
  assert.equal(app.element("game-stones").children[2].children[0].style["--game-stone-colours"], `${colours[0]} 0deg 360deg`);
});
test("fixed tokens stay consistent on the board and scoreboard without loading character art", async () => {
  for (const [set, expected] of [["children-v1", ["🪁", "🐵"]], ["adult-v1", ["🗝️", "🐺"]]]) {
    const state = snapshot();
    state.state.tokenSet = set;
    state.state.tokenSlots = [7, 2];
    state.state.players[1].position = 1;
    const requests = [];
    const app = player({
      async rpc(name) { requests.push(name); return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
    });
    await tick();
    assert.equal(app.element("game-board-start").children[0].textContent, expected[0]);
    assert.equal(app.element("game-stones").children[0].children[0].children[1].children[0].textContent, expected[1]);
    assert.equal(app.element("game-players").children[0].children[0].textContent, expected[0]);
    assert.equal(app.element("game-own-player-token").children[0].textContent, expected[0]);
    assert.equal(app.element("game-own-player-points").textContent, "Points: 00");
    assert.equal(app.element("game-players").children[1].children[0].textContent, expected[1]);
    assert.equal(requests.includes("game_player_character_art"), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSlots: [7, 7] }), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSlots: [7, 10] }), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSet: "unknown" }), false);
  }
});

test("the toolbar shows the local player's token and live points, not the current turn's player", async () => {
  let state = snapshot();
  state.slot = 1;
  state.state.tokenSet = "children-v1";
  state.state.tokenSlots = [7, 2];
  state.state.players[1].points = 1;
  let ended = false;
  const app = player({
    async rpc(name) {
      if (name === "game_player_snapshot" && ended) return { error: { message: "Game has ended" } };
      return { data: name === "game_player_art" ? "/9j/2Q==" : state };
    },
  });
  await tick();
  assert.equal(app.element("game-own-player-name").textContent, "Pip");
  assert.equal(app.element("game-own-player-points").textContent, "Points: 01");
  assert.equal(app.element("game-own-player-token").children[0].textContent, "🐵");
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].points = 50;
  state.state.players[1].points = 7;
  state.state.tokenSlots[1] = 1;
  await app.window.poll();
  assert.equal(app.element("game-own-player-name").textContent, "Pip");
  assert.equal(app.element("game-own-player-points").textContent, "Points: 07");
  assert.equal(app.element("game-own-player-token").children[0].textContent, "🐋");
  for (const [points, label] of [[10, "Points: 10"], [100, "Points: 100"]]) {
    state = structuredClone(state);
    state.revision++;
    state.state.players[1].points = points;
    await app.window.poll();
    assert.equal(app.element("game-own-player-points").textContent, label);
  }
  ended = true;
  await app.window.poll();
  assert.equal(app.element("game-own-player").classList.contains("hidden"), true);
});

test("themed pieces identify players consistently on the board and player list", async () => {
  const state = snapshot();
  state.state.theme.pieces = ["🚀", "🛸", "🤖", "👽", "🌙", "⭐", "☄️", "🌈", "🦄", "🐱"];
  state.state.players[0].appearance = "girl";
  state.state.players[1].position = 1;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
  });
  await tick();
  assert.equal(app.element("game-board-start").children[0].textContent, "🚀");
  assert.equal(app.element("game-stones").children[0].children[0].children[1].children[0].textContent, "🛸");
  assert.match(app.element("game-stones").children[0]["aria-label"], /🛸 Pip/);
  const first = app.element("game-players").children[0];
  assert.equal(first.children[0].textContent, "🚀");
  assert.equal(first.children[1].children[0].textContent, "Ada");
  assert.equal(first.children[3].textContent, "Current Turn");
  assert.equal(first.children[2].children[0].textContent, "0");
  assert.equal(first.children[2].children[1].textContent, "points");
  assert.equal(app.window.StoryBridgeBoard.validTheme({ ...state.state.theme, pieces: Array(10).fill("🚀") }), false);
});

test("illustrated characters load for assigned players and can be retried", async () => {
  const state = snapshot();
  state.state.theme.characters = Array.from({ length: 10 }, (_, index) => `Hero ${index + 1}`);
  state.state.theme.characterVersion = "11111111-1111-4111-8111-111111111111";
  state.state.characterSlots = [4, 1];
  state.state.players[1].position = 1;
  const requests = [];
  let fail = true;
  const app = player({
    async rpc(name, args) {
      if (name === "game_player_character_art") {
        requests.push(args.p_slot);
        if (args.p_slot === 4 && fail) return { error: new Error("Offline") };
        return { data: "/9j/2Q==" };
      }
      return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null };
    },
  });
  await tick();
  await tick();
  assert.deepEqual(requests.sort(), [1, 4]);
  const first = app.element("game-players").children[0];
  assert.equal(first.children[0].textContent, "H");
  assert.equal(first.children[0].style.backgroundImage, "var(--game-character-4, none)");
  assert.equal(first.children[1].children[0].textContent, "Ada");
  assert.equal(app.element("game-board-start").children[0].textContent, "H");
  assert.equal(app.element("game-player-panel").style["--game-character-1"], 'url("data:image/jpeg;base64,/9j/2Q==")');
  assert.equal(app.element("game-own-player-token").children[0].style.backgroundImage, "var(--game-character-4, none)");
  assert.equal(app.element("game-character-retry").classList.contains("hidden"), false);
  fail = false;
  app.element("game-character-retry").click();
  await tick();
  assert.equal(app.element("game-player-panel").style["--game-character-4"], 'url("data:image/jpeg;base64,/9j/2Q==")');
  assert.equal(app.element("game-character-retry").classList.contains("hidden"), true);
});

test("the scoreboard follows points, turns and the winner without showing character names", async () => {
  let state = snapshot();
  state.state.theme.characters = Array.from({ length: 10 }, (_, index) => `Hero ${index + 1}`);
  state.state.theme.characterVersion = "11111111-1111-4111-8111-111111111111";
  state.state.characterSlots = [4, 1];
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" || name === "game_player_character_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.turn = 1;
  state.state.players[0].points = 1;
  state.state.players[0].position = 3;
  await app.window.poll();
  const cards = app.element("game-players").children;
  assert.equal(cards[0].children[1].children[0].textContent, "Ada");
  assert.match(cards[0].children[1].children[0].className, /is-own-player/);
  assert.doesNotMatch(cards[1].children[1].children[0].className, /is-own-player/);
  assert.equal(cards[0].children[1].children[1].textContent, "Stone 3");
  assert.equal(cards[0].children[2].children[0].textContent, "1");
  assert.equal(cards[0].children[2].children[1].textContent, "point");
  assert.equal(cards.length, 10);
  assert.equal(cards.slice(2).filter(card => card.className.includes("is-empty")).length, 8);
  assert.equal(cards[2]["aria-label"], "Unused player slot");
  assert.equal(cards[2].children[1].textContent, "Player Slot");
  assert.equal(cards[0].children[3]["aria-hidden"], "true");
  assert.doesNotMatch(cards[0].className, /is-current/);
  assert.match(cards[1].className, /is-current/);
  assert.equal(cards[1].children[3].textContent, "Current Turn");
  assert.equal(cards[1].children[3]["aria-hidden"], undefined);
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 1;
  await app.window.poll();
  const winner = app.element("game-players").children[1];
  assert.match(winner.className, /is-winner/);
  assert.doesNotMatch(winner.className, /is-current/);
  assert.equal(winner.children[3].textContent, "Winner");
});

test("unchanged scores keep their nodes while score changes update the display", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  const cards = app.element("game-players"), original = cards.children[0];
  const tokenNode = app.element("game-own-player-token").children[0];
  state = structuredClone(state);
  state.revision++;
  state.state.lastEvent = "An unrelated event";
  await app.window.poll();
  assert.equal(cards.children[0], original);
  assert.equal(app.element("game-own-player-token").children[0], tokenNode);
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].points = 2;
  await app.window.poll();
  assert.notEqual(cards.children[0], original);
  assert.equal(cards.children[0].children[2].children[0].textContent, "2");
  assert.equal(app.element("game-own-player-points").textContent, "Points: 02");
  const append = cards.appendChild;
  cards.appendChild = () => { throw new Error("Scoreboard unavailable"); };
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].points = 3;
  await assert.rejects(app.window.poll(), /Scoreboard unavailable/);
  cards.appendChild = append;
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].points = 2;
  await app.window.poll();
  assert.equal(cards.children.length, 10);
  assert.equal(cards.children[0].children[2].children[0].textContent, "2");
});

test("the scoreboard adapts to larger groups and resizes the board camera", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  state = structuredClone(state);
  state.revision++;
  for (let index = 2; index < 10; index++) {
    state.state.players.push({ name: `Player ${index + 1}`, position: 0, points: 0 });
  }
  await app.window.poll();
  assert.equal(app.element("game-players").children.length, 10);
  assert.equal(app.element("game-players").children.filter(card => card.className.includes("is-empty")).length, 0);
  assert.equal(app.element("game-players").children[9].children[1].children[0].title, "Player 10");
  const viewport = app.element("game-board-viewport");
  assert.equal(app.window.resizeTarget, viewport);
  viewport.clientWidth = 600;
  viewport.clientHeight = 400;
  app.window.viewportResize();
  assert.match(app.element("game-board").style.transform, /scale\(0\.5\)/);
});

test("the player board displays server turns and challenges", async () => {
  const initial = snapshot();
  const next = structuredClone(initial);
  next.revision = 1;
  next.state.players[0].position = 3;
  next.state.players[0].appearance = "boy";
  next.state.lastMove = { number: 1, slot: 0, position: 3, roll: 3 };
  next.state.phase = "challenge";
  next.state.challenge = { text: "Which key?", answers: ["gold key", "blue key"] };
  let result = initial;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : result, error: null }; },
    functions: { async invoke(_name, request) {
      assert.equal(request.body.action.type, "roll");
      result = next;
      return { data: next, error: null };
    } },
  });

  await tick();
  assert.equal(app.element("game-roll").disabled, false);
  assert.equal(app.element("game-theme-title").textContent, "Forest Quest");
  assert.equal(app.element("game-stones").dataset.stone, "leaf");
  assert.equal(app.element("game-map").src, "data:image/jpeg;base64,/9j/2Q==");
  app.element("game-roll").click();
  await tick();
  assert.equal(app.element("game-notice").open, true);
  assert.equal(app.element("game-notice-text").textContent, "Which key?");
  const answers = app.element("game-notice-answers").children;
  assert.deepEqual(answers.map(child => child.textContent), ["gold key", "blue key"]);
  assert.ok(answers.every(child => child.className.split(" ").includes("content-choice")));
  assert.equal(app.element("game-stones").children.length, 20);
  assert.equal(app.element("game-stones").children[2].children[0].children[2].children[0].textContent, "🦊");
  assert.match(app.element("game-stones").children[2]["aria-label"], /🦊 👦 Ada/);
  assert.equal(app.element("game-board-path").firstElementChild.d, undefined);
});

test("a movement card follows each dice stone and then its backwards effect", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  }, false, false, true);
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].position = 2;
  state.state.turn = 1;
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 4, position: 2, roll: 4, kind: "card", event: "Go back two stones." };
  await app.window.poll();
  assert.equal(app.element("game-notice").open, undefined);
  const positions = [];
  while (app.window.steps.length) {
    app.window.steps.shift()();
    positions.push(app.element("game-stones").children.findIndex(stone => /Ada/.test(stone["aria-label"])) + 1);
  }
  assert.deepEqual(positions, [1, 2, 3, 4, 3, 2]);
  assert.equal(app.element("game-notice").open, true);
  assert.equal(app.element("game-notice-text").textContent, "Go back two stones.");
});

test("a completed challenge closes immediately even while its follow-up refresh is pending", async () => {
  let state = snapshot();
  state.state.phase = "challenge";
  state.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "challenge", event: null };
  state.state.players[0].position = 3;
  let accepted = false;
  let finishRefresh;
  const app = player({
    async rpc(name) {
      if (name === "game_player_art") return { data: "/9j/2Q==" };
      if (accepted) return new Promise(resolve => { finishRefresh = resolve; });
      return { data: state };
    },
    functions: { async invoke(_name, options) {
      assert.equal(options.body.action.type, "answer");
      state = structuredClone(state);
      state.revision++;
      state.state.phase = "roll";
      state.state.challenge = null;
      state.state.turn = 1;
      state.state.turnReadyAt = app.clock.now + 3000;
      accepted = true;
      return { data: state };
    } },
  });
  await tick();
  assert.equal(app.element("game-notice").open, true);
  app.element("game-notice-answers").children[0].click();
  await tick();
  assert.equal(typeof finishRefresh, "function");
  assert.equal(app.element("game-notice").open, false);
  assert.match(app.element("game-turn-countdown").textContent, /3/);
  finishRefresh({ data: state });
  await tick();
});

test("the next player waits exactly three seconds and polling does not restart the countdown", async () => {
  let state = snapshot();
  state.slot = 1;
  state.state.players[1].points = 6;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.turn = 1;
  state.state.turnReadyAt = app.clock.now + 3000;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, true);
  assert.equal(app.element("game-boost").disabled, true);
  assert.match(app.element("game-turn-countdown").textContent, /3/);
  app.clock.now += 2999;
  await app.window.poll();
  app.window.turnTick();
  assert.equal(app.element("game-roll").disabled, true);
  assert.match(app.element("game-turn-countdown").textContent, /1/);
  app.clock.now++;
  app.window.turnTick();
  assert.equal(app.element("game-roll").disabled, false);
  assert.equal(app.element("game-boost").disabled, false);
  assert.equal(app.element("game-turn-countdown").classList.contains("hidden"), true);
});

test("the three-second pause starts after map playback and expired pauses do not restart on reconnect", async () => {
  let state = snapshot();
  state.slot = 1;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, false, true);
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.turn = 1;
  state.state.turnReadyAt = app.clock.now + 3000;
  state.state.players[0].position = 6;
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 6, position: 6, roll: 6 };
  await app.window.poll();
  app.clock.now += 6000;
  app.window.turnTick();
  assert.equal(app.element("game-roll").disabled, true);
  while (app.window.steps.length) app.window.steps.shift()();
  assert.match(app.element("game-turn-countdown").textContent, /3/);
  app.clock.now += 3000;
  app.window.turnTick();
  assert.equal(app.element("game-roll").disabled, false);
  state = structuredClone(state);
  state.state.turnReadyAt = 1;
  const reconnected = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  assert.equal(reconnected.element("game-roll").disabled, false);
});

test("polling while the dice is revealing does not move the board early", async () => {
  let state = snapshot();
  let finishMove;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: { invoke() { return new Promise(resolve => { finishMove = resolve; }); } },
  }, false, true, true);
  await tick();
  app.element("game-roll").click();
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].position = 3;
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 3, position: 3, roll: 3 };
  await app.window.poll();
  assert.equal(app.element("game-board-start").children[0].title, "Ada");
  finishMove({ data: state, error: null });
  await tick();
  assert.equal(app.element("game-board-start").children[0].title, "Ada");
  app.window.finishReveal();
  await tick();
  assert.equal(app.window.steps.length, 1);
  app.window.steps.shift()();
  assert.match(app.element("game-stones").children[0]["aria-label"], /Ada/);
  assert.equal(app.element("game-board-start").children.some(piece => piece.title === "Ada"), false);
});

test("observers can close and reopen a challenge but cannot answer it", async () => {
  const state = snapshot();
  state.slot = 1;
  state.state.phase = "challenge";
  state.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  });
  await tick();
  assert.equal(app.element("game-notice").open, true);
  assert.ok(app.element("game-notice-answers").children.every(button => button.disabled));
  app.element("game-notice-close").click();
  await tick();
  assert.equal(app.element("game-notice").open, false);
  app.element("game-challenge-reopen").click();
  await tick();
  assert.equal(app.element("game-notice").open, true);
});

test("only the landing player can draw a pending card and all players see its reveal", async () => {
  const pending = snapshot();
  pending.state.phase = "card";
  pending.state.pendingCard = 0;
  pending.state.players[0].position = 3;
  pending.state.lastMove = { number: 1, slot: 0, from: 0, landed: 3, position: 3, roll: 3, kind: "card", event: null };
  const revealed = structuredClone(pending);
  revealed.revision++;
  revealed.state.phase = "roll";
  revealed.state.turn = 1;
  delete revealed.state.pendingCard;
  revealed.state.lastMove = { number: 2, slot: 0, from: 3, landed: 3, position: 3, roll: null, kind: "card", event: "A magical gift! Gain 2 points." };
  revealed.state.lastEvent = revealed.state.lastMove.event;
  let state = pending;
  const owner = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
    functions: { async invoke(_name, args) {
      assert.equal(args.body.action.type, "draw_card");
      state = revealed;
      return { data: revealed };
    } },
  });
  const observer = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : { ...state, slot: 1 } }; },
  });
  await tick();
  assert.equal(owner.element("game-card-deck").disabled, false);
  assert.equal(owner.element("game-card-deck").classList.contains("is-ready"), true);
  assert.equal(observer.element("game-card-deck").disabled, true);
  assert.equal(owner.element("game-notice").open, undefined);
  owner.element("game-card-deck").click();
  await tick();
  await observer.window.poll();
  assert.equal(owner.element("game-notice").open, true);
  assert.equal(observer.element("game-notice").open, true);
  assert.equal(observer.element("game-notice-text").textContent, revealed.state.lastMove.event);
});

test("the card cloud, owner completion and advance offer keep the next player's controls locked", async () => {
  let state = snapshot();
  state.state.phase = "card";
  state.state.pendingCard = 0;
  state.state.players[0].points = 4;
  state.state.lastMove = { number: 1, slot: 0, position: 3, kind: "card", event: null };
  const actions = [];
  async function rpcFor(slot, name, args) {
    if (name === "game_player_art") return { data: "/9j/2Q==" };
    if (name === "game_player_notice") {
      state = structuredClone(state);
      state.revision++;
      state.state.noticeVisibility = { key: args.p_key, open: args.p_open, version: state.revision };
    }
    return { data: { ...state, slot } };
  }
  const owner = player({
    async rpc(name, args) { return rpcFor(0, name, args); },
    functions: { async invoke(_name, args) {
      actions.push(args.body.action.type);
      state = structuredClone(state);
      state.revision++;
      if (args.body.action.type === "draw_card") {
        delete state.state.pendingCard;
        state.state.cardRevealed = true;
        state.state.players[0].points = 6;
        state.state.lastMove = { number: 2, slot: 0, position: 3, kind: "card", event: "A gift! Gain 2 points." };
        state.state.lastEvent = state.state.lastMove.event;
      } else if (args.body.action.type === "complete_card") {
        delete state.state.cardRevealed;
        state.state.phase = "offer";
        state.state.noticeVisibility = { key: "card:2", open: false, version: state.revision };
      } else {
        assert.equal(args.body.action.type, "end_turn");
        state.state.phase = "roll";
        state.state.turn = 1;
      }
      return { data: state };
    } },
  });
  const observer = player({
    async rpc(name, args) { return rpcFor(1, name, args); },
  });
  await tick();
  assert.equal(owner.element("game-card-cloud").classList.contains("hidden"), false);
  assert.equal(observer.element("game-card-cloud").classList.contains("hidden"), true);
  owner.element("game-card-deck").click();
  await tick();
  await observer.window.poll();
  assert.equal(owner.element("game-card-cloud").classList.contains("hidden"), true);
  assert.equal(owner.element("game-notice-close").textContent, "Close");
  assert.equal(owner.element("game-notice-close").classList.contains("hidden"), false);
  assert.equal(observer.element("game-notice-close").textContent, "Close");
  assert.equal(observer.element("game-notice-close").classList.contains("hidden"), true);
  observer.element("game-notice-close").click();
  let prevented = false;
  observer.element("game-notice").cancel({ preventDefault() { prevented = true; } });
  await tick();
  await owner.window.poll();
  assert.equal(prevented, true);
  assert.equal(owner.element("game-notice").open, true);
  assert.equal(state.state.turn, 0);
  assert.equal(observer.element("game-roll").disabled, true);
  assert.equal(owner.element("game-challenge-reopen").classList.contains("hidden"), true);
  assert.equal(observer.element("game-challenge-reopen").classList.contains("hidden"), true);
  assert.equal(observer.element("game-notice").open, true);
  owner.element("game-notice-close").click();
  await tick();
  await observer.window.poll();
  assert.equal(owner.element("game-notice").open, false);
  assert.equal(observer.element("game-notice").open, false);
  assert.equal(owner.element("game-boost-cloud").classList.contains("hidden"), false);
  assert.equal(owner.element("game-boost").disabled, false);
  assert.equal(owner.element("game-roll").disabled, true);
  assert.equal(owner.element("game-end-turn").classList.contains("hidden"), false);
  owner.element("game-end-turn").click();
  await tick();
  assert.deepEqual(actions, ["draw_card", "complete_card", "end_turn"]);
  assert.equal(state.state.turn, 1);
  assert.equal(state.state.players[0].points, 6);
  assert.equal(owner.element("game-boost-cloud").classList.contains("hidden"), true);
});

test("an observer sees the named dice roll before movement, even if a card has already been drawn", async () => {
  let state = snapshot();
  state.slot = 1;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  }, false, true);
  await tick();
  state = structuredClone(state);
  state.revision = 2;
  state.state.phase = "card";
  state.state.cardRevealed = true;
  state.state.players[0].position = 3;
  state.state.lastRoll = { number: 1, slot: 0, roll: 3 };
  state.state.lastMove = { number: 2, slot: 0, from: 0, landed: 3, position: 3,
    roll: null, kind: "card", event: "A gift!" };
  state.state.lastEvent = "A gift!";
  await app.window.poll();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), false);
  assert.equal(app.element("game-dice-text").textContent, "Ada rolled a 3!");
  assert.equal(app.element("game-notice").open, undefined);
  app.window.finishReveal();
  await tick();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), true);
  assert.equal(app.element("game-notice-text").textContent, "A gift!");
  await app.window.poll();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), true);
});
test("a failed card draw keeps the deck available to retry without opening a card", async () => {
  const pending = snapshot();
  pending.state.phase = "card";
  pending.state.pendingCard = 0;
  pending.state.lastMove = { number: 1, slot: 0, position: 3, kind: "card", event: null };
  const { element } = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : pending }; },
    functions: { async invoke() { return { error: { message: "Offline" } }; } },
  });
  await tick();
  element("game-card-deck").click();
  await tick();
  assert.equal(element("game-card-deck").disabled, false);
  assert.equal(element("game-notice").open, undefined);
  assert.match(element("game-status").textContent, /Couldn't confirm/);
});

test("reduced motion presents the final position and card immediately", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  }, false, false, true, true);
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].position = 3;
  state.state.lastEvent = "Ada rolled 3. A glowing key!";
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 3, position: 3, roll: 3, kind: "card", event: "A glowing key!" };
  await app.window.poll();
  assert.equal(app.window.steps.length, 0);
  assert.match(app.element("game-stones").children[2]["aria-label"], /Ada/);
  assert.equal(app.element("game-notice-text").textContent, "A glowing key!");
});

test("newer snapshots wait for the current animation instead of snapping backwards", async () => {
  let state = snapshot();
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  }, false, false, true);
  await tick();
  state = structuredClone(state);
  state.revision = 1;
  state.state.players[0].position = 2;
  state.state.turn = 1;
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 2, position: 2, roll: 2 };
  await app.window.poll();
  app.window.steps.shift()();
  state = structuredClone(state);
  state.revision = 2;
  state.state.players[1].position = 2;
  state.state.lastMove = { number: 2, slot: 1, from: 0, landed: 2, position: 2, roll: 2 };
  await app.window.poll();
  assert.match(app.element("game-stones").children[0]["aria-label"], /Ada/);
  while (app.window.steps.length) app.window.steps.shift()();
  assert.match(app.element("game-stones").children[1]["aria-label"], /Ada.*Pip/);
});

test("ending a game cancels any in-progress board animation", async () => {
  let state = snapshot();
  let ended = false;
  const app = player({
    async rpc(name) {
      if (name === "game_player_art") return { data: "/9j/2Q==" };
      return ended ? { error: { message: "Game has ended" } } : { data: state };
    },
    functions: {},
  }, false, false, true);
  await tick();
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].position = 3;
  state.state.lastMove = { number: 1, slot: 0, from: 0, landed: 3, position: 3, roll: 3 };
  await app.window.poll();
  ended = true;
  await app.window.poll();
  app.window.steps.shift()();
  assert.equal(app.element("game-content").classList.contains("hidden"), true);
  assert.equal(app.element("game-board-start").children[0].title, "Ada");
});

test("the boost is enabled only with at least six points", async () => {
  let state = snapshot();
  state.state.players[0].points = 5;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  });
  await tick();
  assert.equal(app.element("game-boost").disabled, true);
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].points = 6;
  await app.window.poll();
  assert.equal(app.element("game-boost").disabled, false);
});

test("advancing requires Yes confirmation and No does not send a move", async () => {
  let state = snapshot();
  state.state.players[0].points = 6;
  const actions = [];
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
    functions: { async invoke(_name, options) {
      actions.push(options.body.action.type);
      state = structuredClone(state);
      state.revision++;
      state.state.players[0].position = 2;
      state.state.players[0].points = 0;
      state.state.boostUsed = true;
      return { data: state };
    } },
  });
  await tick();
  app.element("game-boost").click();
  assert.equal(app.element("game-advance-confirm").open, true);
  assert.equal(actions.length, 0);
  app.element("game-advance-no").click();
  assert.equal(app.element("game-advance-confirm").open, false);
  assert.equal(actions.length, 0);
  app.element("game-boost").click();
  app.element("game-advance-yes").click();
  await tick();
  assert.deepEqual(actions, ["boost"]);
  assert.equal(app.element("game-advance-confirm").open, false);
  assert.equal(app.element("game-boost").disabled, true);
});

test("a confirmed post-roll advance passes control after movement and the countdown", async () => {
  const {playTurn} = await import("../supabase/functions/game-ai/rules.mjs");
  let state = snapshot();
  state.state.phase = "offer";
  state.state.players[0].position = 4;
  state.state.players[0].points = 6;
  state.state.lastMove = {number: 1, slot: 0, from: 2, landed: 4, position: 4, roll: 2};
  let app;
  const client = {
    async rpc(name) { return {data: name === "game_player_art" ? "/9j/2Q==" : state}; },
    functions: {async invoke(_name, request) {
      state = { ...state, revision: state.revision + 1,
        state: playTurn(state.state, 0, request.body.action, [], () => 1) };
      state.state.turnReadyAt = app.clock.now + 3000;
      return {data: state};
    }},
  };
  app = player(client, false, false, true);
  await tick();
  app.element("game-boost").click();
  app.element("game-advance-yes").click();
  await tick();
  assert.equal(state.state.turn, 1);
  assert.equal(state.state.players[0].points, 0);
  while (app.window.steps.length) app.window.steps.shift()();
  assert.equal(app.element("game-roll").disabled, true);
  app.clock.now += 3001;
  app.window.turnTick();
  assert.equal(app.element("game-turn-countdown").classList.contains("hidden"), true);
  assert.equal(app.element("game-roll").disabled, true);
  state = { ...state, slot: 1 };
  const next = player(client);
  await tick();
  next.clock.now = app.clock.now;
  next.window.turnTick();
  assert.equal(next.element("game-roll").disabled, false);
});

test("advancing cannot be confirmed after the turn changes or while observing", async () => {
  let state = snapshot();
  state.state.players[0].points = 6;
  let moves = 0;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
    functions: { async invoke() { moves++; throw new Error("Unexpected move"); } },
  });
  await tick();
  app.element("game-boost").click();
  state = structuredClone(state);
  state.revision++;
  state.state.turn = 1;
  await app.window.poll();
  assert.equal(app.element("game-boost").disabled, true);
  assert.equal(app.element("game-advance-confirm").open, false);
  app.element("game-advance-yes").click();
  app.element("game-boost").click();
  assert.equal(app.element("game-advance-confirm").open, false);
  assert.equal(moves, 0);
});

test("challenge symbols remain inside stones while card symbols sit outside", async () => {
  const state = snapshot();
  state.state.challengeStones = [4];
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  const card = app.element("game-stones").children[2].children[0].children[1];
  const challenge = app.element("game-stones").children[3].children[0].children[1];
  assert.equal(card.className, "game-stone-symbol");
  assert.equal(challenge.className, "game-challenge-symbol");
  assert.equal(challenge.textContent, "!");
});

test("crowded stones retain all player names for accessibility", async () => {
  const state = snapshot();
  state.state.players = Array.from({ length: 10 }, (_, i) => ({
    name: `Player${i + 1}`, position: 1, points: 0,
  }));
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  });
  await tick();
  const stone = app.element("game-stones").children[0];
  const pieces = stone.children[0].children[1].children.map(piece => piece.textContent);
  assert.equal(pieces.length, 10);
  assert.equal(new Set(pieces).size, 10);
  assert.match(stone["aria-label"], /Player1.*Player10/);
});

test("starting players remain in the start row until they move", async () => {
  let state = snapshot();
  state.state.players = Array.from({ length: 10 }, (_, i) => ({
    name: `Player${i + 1}`, position: i === 1 ? 1 : 0, points: 0,
  }));
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; },
  });
  await tick();
  assert.equal(app.element("game-board-start").children.length, 9);
  assert.match(app.element("game-stones").children[0]["aria-label"], /Player2/);
  assert.equal(app.element("game-players").children[0].children[1].children[1].textContent, "Stone 0");
  state = structuredClone(state);
  state.revision++;
  state.state.players[0].position = 2;
  await app.window.poll();
  assert.equal(app.element("game-board-start").children.length, 8);
  assert.match(app.element("game-stones").children[1]["aria-label"], /Player1/);
});

test("long boards group players once while preserving crowded and starting positions", async () => {
  const state = snapshot();
  const app = player({ async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state }; } });
  await tick();
  let positionReads = 0;
  const positions = [0, 1, 1, 50, 100, 100, 151, 199, 200, 0];
  const players = positions.map((position, index) => new Proxy({ name: `Player${index + 1}`, position, points: 0 }, {
    get(target, property) {
      if (property === "position") positionReads++;
      return target[property];
    },
  }));
  app.window.StoryBridgeBoard.render(app.element("game-stones"),
    { ...state.state, boardSize: 200, players }, null, app.element("game-board-start"));
  const stones = app.element("game-stones").children;
  assert.equal(app.element("game-board-start").children.length, 2);
  assert.match(stones[0]["aria-label"], /Player2.*Player3/);
  assert.match(stones[99]["aria-label"], /Player5.*Player6/);
  assert.match(stones[199]["aria-label"], /finish.*Player9/);
  assert.ok(positionReads <= 20, `Expected at most 20 position reads, got ${positionReads}`);
});

test("player symbols on board edges are positioned within the map", async () => {
  const state = snapshot();
  state.state.players = [
    { name: "First", position: 1, points: 0 },
    { name: "Last", position: 20, points: 0 },
  ];
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: {},
  });
  await tick();
  const first = app.element("game-stones").children[0];
  const last = app.element("game-stones").children[19];
  assert.match(first.children[0].children[1].className, /game-stone-players-left/);
  assert.match(last.children[0].children[1].className, /game-stone-players-above/);
  assert.match(last.children[0].children[1].className, /game-stone-players-left/);
  assert.equal(last.className, "game-stone-occupied");
});

test("only the saved host player receives a return-to-studio control", () => {
  const start = source.indexOf("  function enableHostReturn()");
  const end = source.indexOf('  document.addEventListener("visibilitychange"', start);
  assert.ok(start >= 0 && end > start);
  function run(host, savedToken) {
    const values = new Map([["storybridge.host-player", "session"]]);
    function link() {
      const item = { hidden: true, classList: { remove() { item.hidden = false; } },
        addEventListener(_name, fn) { item.click = fn; } };
      return item;
    }
    const back = link(), finishedBack = link();
    const context = {
      token, $: id => id === "game-over-host" ? finishedBack : back, document: { addEventListener() {} }, console,
      window: {
        sessionStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
        localStorage: { getItem: () => JSON.stringify([{ host, token: savedToken }]), setItem() {} },
      },
    };
    vm.runInNewContext(source.slice(start, end) + "\nthis.enableHostReturn = enableHostReturn;", context);
    context.enableHostReturn();
    return { back, finishedBack, values };
  }
  assert.equal(run(false, token).back.hidden, true);
  assert.equal(run(true, "ff".repeat(32)).back.hidden, true);
  assert.equal(run(false, token).finishedBack.hidden, true);
  const host = run(true, token);
  assert.equal(host.back.hidden, false);
  assert.equal(host.back.href, "game-host.html?session=session");
  assert.equal(host.finishedBack.href, host.back.href);
  assert.equal(host.finishedBack.hidden, false);
  host.finishedBack.click({});
  assert.equal(host.values.get("storybridge.host-return"), "session");
  assert.equal(host.values.has("storybridge.host-player"), false);
});

test("the dice overlay reveals the server roll before returning to the board", async () => {
  const initial = snapshot();
  const next = structuredClone(initial);
  next.revision = 1;
  next.state.players[0].position = 4;
  next.state.lastMove = { number: 1, slot: 0, position: 4, roll: 4 };
  let state = initial;
  let finishMove;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: { invoke() { return new Promise(resolve => { finishMove = resolve; }); } },
  }, false, true);
  await tick();
  app.element("game-roll").click();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), false);
  assert.equal(app.element("game-dice-face").textContent, "🎲");
  state = next;
  finishMove({ data: next, error: null });
  await tick();
  assert.equal(app.element("game-dice-face").textContent, "4");
  assert.match(app.element("game-dice-text").textContent, /rolled a 4/);
  app.window.finishReveal();
  await tick();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), true);
});

test("the camera starts in overview, follows new moves, and allows overview again", async () => {
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : snapshot(), error: null }; },
    functions: {},
  });
  await tick();
  const viewport = { clientWidth: 600, clientHeight: 400 };
  const board = { style: {} };
  const tile = { offsetLeft: 100, offsetTop: 200, firstElementChild: { offsetLeft: 40, offsetTop: 60 } };
  const stones = { children: [tile] };
  const button = () => ({ disabled: false, addEventListener(_name, fn) { this.click = fn; } });
  const overview = button();
  const follow = button();
  const camera = app.window.StoryBridgeBoard.createCamera(viewport, board, stones, overview, follow);
  const state = snapshot().state;
  camera.update(state);
  assert.match(board.style.transform, /scale\(0\.5\)/);
  state.lastMove = { number: 1, slot: 0, position: 1 };
  camera.update(state);
  assert.match(board.style.transform, /scale\(1\.25\)/);
  overview.click();
  camera.update(state);
  assert.match(board.style.transform, /scale\(0\.5\)/);
  state.lastMove = { number: 2, slot: 0, position: 1 };
  camera.update(state);
  assert.match(board.style.transform, /scale\(1\.25\)/);
  camera.reset();
  camera.update(state);
  assert.match(board.style.transform, /scale\(0\.5\)/);
});

test("the player camera fills a wide viewport in focus and fits the whole map in overview", async () => {
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : snapshot(), error: null }; },
  });
  await tick();
  const viewport = { clientWidth: 1500, clientHeight: 300 };
  const board = { style: {} };
  const stones = { children: [{ offsetLeft: 100, offsetTop: 200, firstElementChild: { offsetLeft: 40, offsetTop: 60 } }] };
  const button = () => ({ disabled: false, addEventListener(_name, fn) { this.click = fn; } });
  const overview = button();
  const follow = button();
  const camera = app.window.StoryBridgeBoard.createCamera(viewport, board, stones, overview, follow, { fillFocus: true });
  const state = snapshot().state;
  camera.update(state);
  assert.match(board.style.transform, /scale\(0\.375\)/);
  state.lastMove = { number: 1, slot: 0, position: 1 };
  camera.update(state);
  assert.match(board.style.transform, /scale\(1\.25\)/);
  overview.click();
  assert.match(board.style.transform, /scale\(0\.375\)/);
});

test("a failed dice roll closes the overlay without showing a result", async () => {
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : snapshot(), error: null }; },
    functions: { async invoke() { return { error: { message: "Network down" } }; } },
  });
  await tick();
  app.element("game-roll").click();
  await tick();
  assert.equal(app.element("game-dice-overlay").classList.contains("hidden"), true);
  assert.equal(app.element("game-dice-face").classList.contains("landed"), false);
  assert.match(app.element("game-status").textContent, /Couldn't confirm/);
});

test("old game links are rejected even when the browser has an active session", async () => {
  for (const legacy of [true, "hash"]) {
    let requests = 0;
    const app = player({
      async rpc() { requests++; return { data: snapshot(), error: null }; },
      functions: {},
    }, legacy);
    await tick();
    assert.equal(requests, 0);
    assert.equal(app.sessionValues.has("storybridge.code-player"), false);
    assert.match(app.element("game-status").textContent, /Private links are no longer supported/);
  }
});

test("a poll that receives an accepted move first does not report a failure", async () => {
  const next = snapshot();
  next.revision = 1;
  next.state.players[0].position = 2;
  let state = snapshot();
  let finishMove;
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : state, error: null }; },
    functions: { invoke() { return new Promise(resolve => { finishMove = resolve; }); } },
  });
  await tick();
  app.element("game-roll").click();
  state = next;
  await app.window.poll();
  finishMove({ data: next, error: null });
  await tick();
  await tick();
  assert.doesNotMatch(app.element("game-status").textContent, /Couldn't confirm/);
  assert.equal(app.element("game-players").children[0].children[1].children[1].textContent, "Stone 2");
});

test("a game ended during a move stays hidden", async () => {
  let ended = false;
  let finishMove;
  const next = snapshot();
  next.revision = 1;
  const app = player({
    async rpc(name) {
      if (name === "game_player_art") return { data: "/9j/2Q==", error: null };
      return ended ? { error: { message: "Game has ended" } } : { data: snapshot(), error: null };
    },
    functions: { invoke() { return new Promise(resolve => { finishMove = resolve; }); } },
  });
  await tick();
  app.element("game-roll").click();
  ended = true;
  await app.window.poll();
  finishMove({ data: next, error: null });
  await tick();
  assert.equal(app.element("game-content").classList.contains("hidden"), true);
  assert.match(app.element("game-status").textContent, /game has ended/i);
});

test("connection failures disable moves and a later refresh restores them", async () => {
  let fail = false;
  const state = snapshot();
  const tipStates = [];
  const app = player({
    async rpc(name) {
      if (name === "game_player_art") return { data: "/9j/2Q==", error: null };
      return fail ? { error: { message: "Network down" } } : { data: structuredClone(state), error: null };
    },
    functions: {},
  }, false, false, false, false, {StoryBridgePlayerTips: {update: value => tipStates.push(value)}});
  await tick();
  assert.equal(tipStates.at(-1), true);
  assert.equal(app.element("game-status").textContent, "It's your turn!");
  fail = true;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, true);
  assert.equal(tipStates.at(-1), false);
  assert.match(app.element("game-status").textContent, /Couldn't update/);
  assert.match(app.element("game-status").textContent, /internet.*keep trying.*Game Master/);
  fail = false;
  state.revision++; state.state.turn = 1;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, true);
  assert.equal(app.element("game-status").textContent, "Waiting for Pip's turn.");
  assert.equal(tipStates.at(-1), true);
  state.revision++; state.state.turn = 0;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, false);
  assert.equal(app.element("game-status").textContent, "It's your turn!");
});

test("ended games clear their own saved link and offer the shared join page", async () => {
  const app = player({ async rpc() { return { error: { message: "Game has ended" } }; }, functions: {} });
  await tick();
  assert.equal(app.values.has("storybridge.code-player"), false);
  assert.equal(app.values.has("storybridge.game-connection." + token), false);
  assert.equal(app.element("game-join").classList.contains("hidden"), false);
});
