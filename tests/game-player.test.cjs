const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "game-player.js"), "utf8");
const token = "ab".repeat(32);
const connection = "cd".repeat(32);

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

function player(client, legacy = false) {
  const elements = new Map();
  const values = new Map([["storybridge.game-connection." + token, connection]]);
  function makeElement(id = "") {
    const classes = new Set(["game-content", "game-retry", "game-join", "game-challenge"].includes(id) ? ["hidden"] : []);
    return {
      children: [], textContent: "", disabled: false, dataset: {},
      style: { setProperty(key, value) { this[key] = value; } },
      classList: {
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      },
      addEventListener(name, fn) { this[name] = fn; },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  }
  const window = {
    location: { search: legacy ? "?token=" + token : "", hash: legacy ? "" : "#token=" + token, pathname: "/game-player.html" },
    history: { replaceState() {} },
    localStorage: {
      getItem(key) { return values.get(key) || null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    StoryBridge: { getClient: () => client, makeToken: () => "ef".repeat(32), edgeErrorMessage: async () => "Action failed" },
    matchMedia() { return { matches: false }; },
    addEventListener() {},
    setInterval(fn) { window.poll = fn; },
  };
  const document = { hidden: false, getElementById: element, createElement: () => makeElement(), addEventListener() {} };
  const context = { window, document, URLSearchParams, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8"), context);
  vm.runInNewContext(source, context);
  return { element, values, window };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test("the player board displays server turns and challenges", async () => {
  const initial = snapshot();
  const next = structuredClone(initial);
  next.revision = 1;
  next.state.players[0].position = 3;
  next.state.players[0].appearance = "boy";
  next.state.phase = "challenge";
  next.state.challenge = { text: "Which key?", answers: ["Gold", "Blue"] };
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
  assert.equal(app.element("game-question").textContent, "Which key?");
  assert.deepEqual(app.element("game-answers").children.map(child => child.textContent), ["Gold", "Blue"]);
  assert.equal(app.element("game-stones").children.length, 20);
  assert.equal(app.element("game-stones").children[2].children[1].textContent, "👦 Ada");
});

test("previous game links with a query-string token still connect", async () => {
  const app = player({
    async rpc(name) { return { data: name === "game_player_art" ? "/9j/2Q==" : snapshot(), error: null }; },
    functions: {},
  }, true);
  await tick();
  assert.equal(app.element("game-theme-title").textContent, "Forest Quest");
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
  assert.match(app.element("game-players").children[0].textContent, /Stone 2/);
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
  const app = player({
    async rpc(name) {
      if (name === "game_player_art") return { data: "/9j/2Q==", error: null };
      return fail ? { error: { message: "Network down" } } : { data: snapshot(), error: null };
    },
    functions: {},
  });
  await tick();
  fail = true;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, true);
  assert.match(app.element("game-status").textContent, /Couldn't update/);
  fail = false;
  await app.window.poll();
  assert.equal(app.element("game-roll").disabled, false);
});

test("ended games clear their own saved link and offer the shared join page", async () => {
  const app = player({ async rpc() { return { error: { message: "Game has ended" } }; }, functions: {} });
  await tick();
  assert.equal(app.values.has("storybridge.last-joined-token"), false);
  assert.equal(app.values.has("storybridge.game-connection." + token), false);
  assert.equal(app.element("game-join").classList.contains("hidden"), false);
});
