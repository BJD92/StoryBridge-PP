const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "game-player.js"), "utf8");
const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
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

function player(client, legacy = false, holdReveal = false, holdSteps = false, reducedMotion = false) {
  const elements = new Map();
  const playerValue = JSON.stringify({ mode: "game", token });
  const values = new Map([["storybridge.game-connection." + token, connection], ["storybridge.code-player", playerValue]]);
  const sessionValues = new Map([["storybridge.code-player", playerValue]]);
  function makeElement(id = "") {
    const classes = new Set(["game-content", "game-retry", "game-join", "game-challenge-reopen"].includes(id) ? ["hidden"] : []);
    return {
      children: [], textContent: "", disabled: false, dataset: {},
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
    addEventListener() {},
    setInterval(fn) { window.poll = fn; },
    steps: [],
    setTimeout(fn, delay) {
      if (holdReveal && delay === 3800) window.finishReveal = fn;
      else if (holdSteps && delay === 450) window.steps.push(fn);
      else fn();
    },
  };
  const document = { hidden: false, getElementById: element, createElement: () => makeElement(), addEventListener() {} };
  const context = { window, document, URLSearchParams, console };
  vm.runInNewContext(common, context);
  Object.assign(window.StoryBridge, { getClient: () => client, makeToken: () => "ef".repeat(32),
    edgeErrorMessage: async () => "Action failed" });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "game-board.js"), "utf8"), context);
  vm.runInNewContext(source, context);
  return { element, values, sessionValues, window };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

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
    assert.equal(app.element("game-board-start").children[1].children[0].textContent, expected[0]);
    assert.equal(app.element("game-stones").children[0].children[0].children[1].children[0].textContent, expected[1]);
    assert.equal(app.element("game-players").children[0].children[0].textContent, expected[0]);
    assert.equal(app.element("game-players").children[1].children[0].textContent, expected[1]);
    assert.equal(requests.includes("game_player_character_art"), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSlots: [7, 7] }), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSlots: [7, 10] }), false);
    assert.equal(app.window.StoryBridgeBoard.validCharacters({ ...state.state, tokenSet: "unknown" }), false);
  }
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
  assert.equal(app.element("game-board-start").children[1].children[0].textContent, "🚀");
  assert.equal(app.element("game-stones").children[0].children[0].children[1].children[0].textContent, "🛸");
  assert.match(app.element("game-stones").children[0]["aria-label"], /🛸 Pip/);
  const first = app.element("game-players").children[0];
  assert.equal(first.children[0].textContent, "🚀");
  assert.equal(first.children[1].children[0].textContent, "Ada (you)");
  assert.equal(first.children[1].children[1].textContent, "Current turn");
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
  assert.equal(first.children[1].children[0].textContent, "Ada (you)");
  assert.equal(app.element("game-board-start").children[1].children[0].textContent, "H");
  assert.equal(app.element("game-content").style["--game-character-1"], 'url("data:image/jpeg;base64,/9j/2Q==")');
  assert.equal(app.element("game-character-retry").classList.contains("hidden"), false);
  fail = false;
  app.element("game-character-retry").click();
  await tick();
  assert.equal(app.element("game-content").style["--game-character-4"], 'url("data:image/jpeg;base64,/9j/2Q==")');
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
  assert.equal(cards[0].children[1].children[0].textContent, "Ada (you)");
  assert.equal(cards[0].children[1].children[1].textContent, "Stone 3");
  assert.equal(cards[0].children[2].children[0].textContent, "1");
  assert.equal(cards[0].children[2].children[1].textContent, "point");
  assert.match(cards[1].className, /is-current/);
  assert.equal(cards[1].children[1].children[1].textContent, "Current turn");
  assert.equal(app.element("game-your-score").textContent, "Your score: 1 point · Stone 3");
  state = structuredClone(state);
  state.revision++;
  state.state.phase = "finished";
  state.state.winner = 1;
  await app.window.poll();
  const winner = app.element("game-players").children[1];
  assert.match(winner.className, /is-winner/);
  assert.doesNotMatch(winner.className, /is-current/);
  assert.equal(winner.children[1].children[1].textContent, "Winner");
});

test("the player board displays server turns and challenges", async () => {
  const initial = snapshot();
  const next = structuredClone(initial);
  next.revision = 1;
  next.state.players[0].position = 3;
  next.state.players[0].appearance = "boy";
  next.state.lastMove = { number: 1, slot: 0, position: 3, roll: 3 };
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
  assert.equal(app.element("game-notice").open, true);
  assert.equal(app.element("game-notice-text").textContent, "Which key?");
  assert.deepEqual(app.element("game-notice-answers").children.map(child => child.textContent), ["Gold", "Blue"]);
  assert.equal(app.element("game-stones").children.length, 20);
  assert.equal(app.element("game-stones").children[2].children[0].children[2].children[0].textContent, "🦊");
  assert.match(app.element("game-stones").children[2]["aria-label"], /🦊 👦 Ada/);
  assert.match(app.element("game-board-path").firstElementChild.d, /^M /);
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
  assert.equal(app.element("game-stones").children.some(stone => /Ada/.test(stone["aria-label"])), false);
  finishMove({ data: state, error: null });
  await tick();
  assert.equal(app.element("game-stones").children.some(stone => /Ada/.test(stone["aria-label"])), false);
  app.window.finishReveal();
  await tick();
  assert.equal(app.window.steps.length, 1);
  app.window.steps.shift()();
  assert.match(app.element("game-stones").children[0]["aria-label"], /Ada/);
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
  assert.equal(app.element("game-notice").open, false);
  app.element("game-challenge-reopen").click();
  assert.equal(app.element("game-notice").open, true);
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
  assert.equal(app.element("game-stones").children.some(stone => /Ada/.test(stone["aria-label"])), false);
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
    const back = { hidden: true, classList: { remove() { back.hidden = false; } }, addEventListener(_name, fn) { back.click = fn; } };
    const context = {
      token, $: () => back, document: { addEventListener() {} }, console,
      window: {
        sessionStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
        localStorage: { getItem: () => JSON.stringify([{ host, token: savedToken }]), setItem() {} },
      },
    };
    vm.runInNewContext(source.slice(start, end) + "\nthis.enableHostReturn = enableHostReturn;", context);
    context.enableHostReturn();
    return { back, values };
  }
  assert.equal(run(false, token).back.hidden, true);
  assert.equal(run(true, "ff".repeat(32)).back.hidden, true);
  const host = run(true, token);
  assert.equal(host.back.hidden, false);
  host.back.click({});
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
  assert.equal(app.element("game-players").children[0].children[1].children[2].textContent, "Stone 2");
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
  assert.equal(app.values.has("storybridge.code-player"), false);
  assert.equal(app.values.has("storybridge.game-connection." + token), false);
  assert.equal(app.element("game-join").classList.contains("hidden"), false);
});
