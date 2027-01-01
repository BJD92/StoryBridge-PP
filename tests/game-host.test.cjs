const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "game-host.js"), "utf8");
function extract(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

test("the duration planner suggests an existing board without changing manual settings", () => {
  const fields = {
    "game-duration-target": {value: "30"}, "game-turn-seconds": {value: "60"},
    "game-player-count": {value: "2"}, "game-size": {value: "100"},
    "game-duration-suggestion": {}, "game-board-recommendation": {},
    "game-special-recommendation": {}, "game-card-count": {value: "12"},
    "game-challenge-count": {value: "9"},
  };
  const context = {$: id => fields[id]};
  vm.runInNewContext(extract("  function gamePacingRecommendation()", "  function specialStones("), context);
  context.updateBoardRecommendation();
  assert.equal(context.gamePacingRecommendation().size, 100);
  assert.equal(context.gamePacingRecommendation().minutes, 57);
  assert.match(fields["game-duration-suggestion"].textContent, /shortest available board/);
  fields["game-duration-target"].value = "86";
  context.updateBoardRecommendation();
  assert.equal(context.gamePacingRecommendation().size, 150);
  assert.equal(fields["game-size"].value, "100");
  assert.equal(fields["game-card-count"].value, "12");
  assert.equal(fields["game-challenge-count"].value, "9");
  fields["game-duration-target"].value = "240";
  context.updateBoardRecommendation();
  assert.equal(context.gamePacingRecommendation().size, 200);
  assert.match(fields["game-duration-suggestion"].textContent, /longest available board/);
  fields["game-player-count"].value = "10";
  assert.equal(context.gamePacingRecommendation().size, 100);
  fields["game-turn-seconds"].value = "31";
  context.updateBoardRecommendation();
  assert.match(fields["game-duration-suggestion"].textContent, /5-second steps/);
  fields["game-turn-seconds"].value = "";
  assert.throws(() => context.gamePacingRecommendation(), /seconds per turn/);
  fields["game-duration-target"].value = "0";
  assert.throws(() => context.gamePacingRecommendation(), /target/);
});

test("the private card preview shows checked answers and sequences as text", () => {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {hidden: false, children: [],
      classList: {toggle(_name, hidden) { node(id).hidden = hidden; }},
      replaceChildren(...children) { this.children = children; }});
    return nodes.get(id);
  }
  const element = () => ({textContent: "", children: [], appendChild(child) { this.children.push(child); }});
  const context = {
    $: node, document: {createElement: element}, cardPreviewKey: "",
    current: {id: "game", cards: [
      {type: "challenge", text: "<b>Question</b>", answers: ["A", "B"], correctIndex: 1},
      {type: "challenge", text: "Remember", answers: ["Sun", "Moon"], interaction: {solution: [1, 0, 1]}},
      {type: "move", text: "Move forward"}
    ]}
  };
  vm.runInNewContext(extract("  function renderCardPreview()", "  async function renderGame()"), context);
  context.renderCardPreview();
  assert.equal(node("game-card-preview").hidden, false);
  const items = node("game-card-preview-list").children;
  assert.equal(items[0].children[0].textContent, "<b>Question</b>");
  assert.equal(items[0].children[1].textContent, "Answer: B");
  assert.equal(items[1].children[1].textContent, "Answer: Moon, Sun, Moon");
  assert.equal(items[2].children.length, 1);
  context.current.cards = null;
  context.renderCardPreview();
  assert.equal(node("game-card-preview").hidden, true);
  assert.equal(node("game-card-preview-list").children.length, 0);
});

test("the host winner dialog waits for the card and opens only once for the current finished game", () => {
  const fields = { "game-notice": { open: true }, "game-over-text": {},
    "game-over": { opens: 0, showModal() { this.opens++; } } };
  const context = { current: { id: "game", state: { phase: "finished", winner: 1,
    players: [{ name: "River" }, { name: "Sky" }] } }, finishedShown: "", $: id => fields[id] };
  vm.runInNewContext(extract("  function showGameOver()", "  async function setNoticeVisibility") +
    "\nthis.showGameOver = showGameOver;", context);
  context.showGameOver();
  assert.equal(fields["game-over"].opens, 0);
  fields["game-notice"].open = false;
  context.showGameOver();
  context.showGameOver();
  assert.equal(fields["game-over"].opens, 1);
  assert.equal(fields["game-over-text"].textContent, "Sky wins the adventure!");
});

test("the host game-over action ends the current finished game and reports failure without false success", async () => {
  const button = { addEventListener(_name, listener) { this.click = listener; } }, calls = [];
  const context = { busy: false, current: { id: "game", state: { phase: "finished" } },
    $: () => button, setBusy(value) { context.busy = value; },
    finishGame: async id => { calls.push(["finish", id]); return true; },
    loadList: async () => { calls.push(["list"]); },
    message(text) { context.notice = text; }, showError(error) { context.error = error.message; } };
  vm.runInNewContext(extract('  $("game-over-end").addEventListener', '  $("game-save-close").addEventListener'), context);
  await button.click();
  assert.deepEqual(calls, [["finish", "game"], ["list"]]);
  assert.equal(context.notice, "Adventure ended for everyone.");
  context.notice = "";
  context.finishGame = async () => { throw new Error("End failed"); };
  await button.click();
  assert.equal(context.notice, "");
  assert.equal(context.error, "End failed");
  assert.equal(context.busy, false);
  context.current.state.phase = "roll";
  context.error = "";
  await button.click();
  assert.equal(context.error, "");
});

function lifecycleApp(failStorage = false) {
  const stored = new Map();
  const calls = [];
  const players = [0, 1].map(slot => ({ slot, name: "Player " + slot, token: String(slot + 1).repeat(64), host: slot === 0 }));
  const context = {
    busy: false, current: { id: "game" }, initialCodeCreators: [], invitationsFor: "",
    window: { localStorage: {
      getItem: key => stored.get(key) || null,
      setItem(key, value) {
        if (failStorage && value !== "[]") throw new Error("Storage full");
        stored.set(key, value);
      },
      removeItem: key => stored.delete(key),
    }},
    tokenKey: id => "tokens." + id, readTokens: () => players,
    confirmGame: async () => true,
    setBusy(value) { context.busy = value; },
    closeGameControls(id) { calls.push(["close", id]); context.current = null; },
    loadList: async () => { calls.push(["list"]); },
    message(text) { context.notice = text; },
    showError(error) { context.error = error.message; },
    focusGameControls() { calls.push(["focus"]); },
    async openGame(id) {
      assert.deepEqual(JSON.parse(stored.get("tokens." + id)), players);
      calls.push(["open", id]);
      context.initialCodeCreators = players.map(player => async () => { calls.push(["code", player.slot]); return true; });
    },
    client: { async rpc(name, args) {
      calls.push([name, args]);
      return { data: { session_id: "game", players }, error: null };
    }},
    console: { error() {} },
  };
  vm.runInNewContext(extract("  async function saveAndClose(switching)", "  async function finishGame(id)") +
    "\nthis.saveAndClose = saveAndClose; this.reactivateGame = reactivateGame;", context);
  return { context, stored, calls, players };
}

test("Save and Close waits for server confirmation before clearing player credentials and studio controls", async () => {
  const { context, stored, calls } = lifecycleApp();
  stored.set("tokens.game", "old");
  await context.saveAndClose();
  assert.equal(calls[0][0], "game_save_close");
  assert.equal(calls[0][1].p_host_slot, 0);
  assert.equal(context.current, null);
  assert.equal(stored.has("tokens.game"), false);
  assert.match(context.notice, /saved and closed/);
  assert.equal(context.busy, false);
  const failed = lifecycleApp();
  failed.context.client.rpc = async () => ({ error: { message: "Save failed" } });
  await failed.context.saveAndClose();
  assert.equal(failed.context.current.id, "game");
  assert.equal(failed.calls.some(call => call[0] === "close"), false);
  assert.equal(failed.context.error, "Save failed");
});

test("Save and Close click events still ask for confirmation; cancelled or failed saves return false", async () => {
  const { context, calls } = lifecycleApp();
  let asked = 0;
  context.confirmGame = async () => { asked++; return false; };
  assert.equal(await context.saveAndClose({ type: "click" }), false);
  assert.equal(asked, 1);
  assert.equal(calls.length, 0);
  context.busy = true;
  context.confirmGame = async () => { throw new Error("Switch should not ask again"); };
  context.client.rpc = async () => ({ error: { message: "Save failed" } });
  assert.equal(await context.saveAndClose(true), false);
  assert.equal(context.busy, true);
  assert.equal(context.current.id, "game");
});

test("reactivation stores rotated credentials before opening the unchanged adventure and generating every player's code", async () => {
  const { context, calls } = lifecycleApp();
  await context.reactivateGame("game");
  assert.equal(context.error, undefined);
  assert.deepEqual(calls.map(call => call[0]), ["game_reactivate", "open", "list", "focus", "code", "code"]);
  assert.match(context.notice, /previous codes and connections no longer work/);
  assert.equal(context.busy, false);
});

test("failed credential persistence closes a reactivated game again instead of losing access to the save", async () => {
  const { context, calls } = lifecycleApp(true);
  await context.reactivateGame("game");
  assert.deepEqual(calls.map(call => call[0]), ["game_reactivate", "game_save_close", "list"]);
  assert.match(context.error, /saved and closed again/);
  assert.equal(context.busy, false);
});

test("the adventure list paginates saves without hiding the active game or automatically reopening a save", async () => {
  const games = Array.from({ length: 101 }, (_, slot) => ({
    id: "saved-" + slot, state: { phase: "roll" }, saved_until: "2099-01-01",
  })).concat({ id: "active", state: { phase: "roll" }, saved_until: null });
  const ranges = [], actions = [];
  function element() {
    return {
      children: [], replaceChildren() { this.children = []; },
      append(...children) { this.children.push(...children); }, appendChild(child) { this.children.push(child); },
      addEventListener(_name, listener) { this.click = listener; }, setAttribute() {},
    };
  }
  const list = element();
  const context = {
    $: () => list, listedGameIds: [], busy: false,
    document: { createElement: element },
    openGame: async id => { actions.push(["open", id]); }, focusGameControls() {},
    reactivateGame: id => { actions.push(["reactivate", id]); }, endGame() {}, showError(error) { throw error; },
    client: { from() { return {
      select() { return this; }, eq() { return this; }, or() { return this; }, order() { return this; },
      async range(first, last) { ranges.push([first, last]); return { data: games.slice(first, last + 1) }; },
    }; }, rpc: async () => ({ error: null }) },
  };
  vm.runInNewContext(extract("  async function loadList()", "  function showError") + "\nthis.loadList = loadList;", context);
  await context.loadList();
  assert.deepEqual(ranges, [[0, 99], [100, 199]]);
  assert.equal(list.children.length, 102);
  assert.deepEqual(Array.from(context.listedGameIds), ["active"]);
  assert.equal(list.children[0].children[1].children[0].textContent, "Reactivate");
  list.children[0].children[1].children[0].click();
  await list.children[101].children[1].children[0].click();
  assert.deepEqual(actions, [["reactivate", "saved-0"], ["open", "active"]]);
});

test("game setup creates players with distinct tokens and retains the host player", () => {
  const fields = {
    "game-player-count": { value: "2" }, "game-audience": { value: "adult" },
    "game-player-name-0": { value: " River " }, "game-player-token-0": { value: "4" },
    "game-player-name-1": { value: "Sky" }, "game-player-token-1": { value: "1" },
    "game-player-host": { checked: true },
  };
  const context = {
    $: id => fields[id], playerValues: [{}, {}],
    window: { StoryBridge: { makeToken: () => "token" } },
  };
  vm.runInNewContext(extract("  function getPlayers()", "  function readDraft()") +
    "\nthis.getPlayers = getPlayers;", context);
  const players = context.getPlayers();
  assert.deepEqual(Array.from(players, player => [player.name, player.tokenIndex]),
    [["River", 4], ["Sky", 1]]);
  assert.deepEqual(Array.from(players, player => player.host), [true, false]);
  fields["game-audience"].value = "children";
  assert.deepEqual(Array.from(context.getPlayers(), player => player.tokenIndex), [4, 1]);
  fields["game-player-token-1"].value = "4";
  assert.throws(() => context.getPlayers(), /different token/);
  fields["game-player-token-1"].value = "1";
  fields["game-player-name-1"].value = "river";
  assert.throws(() => context.getPlayers(), /different name/);
});

test("selecting a token swaps assignments and restored players get unique tokens", () => {
  const elements = new Map([
    ["game-player-count", { value: "2" }], ["game-audience", { value: "children" }],
    ["game-difficulty-guide", {}],
  ]);
  function makeElement() {
    let nodeId = "";
    return {
      children: [], value: "", className: "",
      set id(value) { nodeId = value; elements.set(value, this); }, get id() { return nodeId; },
      setAttribute() {}, append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); }, replaceChildren() { this.children = []; },
      addEventListener(name, fn) { this[name] = fn; }, focus() { this.focused = true; },
    };
  }
  elements.set("game-player-fields", makeElement());
  const tokens = Array.from({ length: 10 }, (_, index) => ({ name: `Token ${index}`, symbol: String(index) }));
  const context = {
    $: id => elements.get(id), document: { createElement: makeElement, createTextNode: value => value },
    playerValues: [{ name: "Ada", tokenIndex: 0 }, { name: "Pip", tokenIndex: 1 }, { name: "Max", tokenIndex: 2 }],
    hostSelected: true, window: { StoryBridgeBoard: { tokensForAudience: () => tokens } },
  };
  vm.runInNewContext(extract("  function renderPlayerFields()", "  function getPlayers()") +
    "\nthis.renderPlayerFields = renderPlayerFields;", context);
  context.renderPlayerFields();
  assert.equal(elements.get("game-player-token-0").children.length, 10);
  elements.get("game-player-token-0").change({ target: { value: "1" } });
  assert.deepEqual(Array.from(context.playerValues, player => player.tokenIndex), [1, 0, 2]);
  assert.equal(elements.get("game-player-host").checked, true);
  elements.get("game-player-token-0").change({ target: { value: "2" } });
  elements.get("game-player-count").value = "3";
  context.renderPlayerFields();
  assert.equal(new Set(Array.from(context.playerValues, player => player.tokenIndex)).size, 3);
  assert.equal(elements.get("game-player-name-0").value, "Ada");
});

test("special stone placement has the requested counts without overlap or finish stones", () => {
  const context = {};
  vm.runInNewContext(extract("  function specialStones(", "  function renderPlayerFields()") +
    "\nthis.specialStones = specialStones;", context);
  for (const [size, cards, challenges] of [[100, 10, 10], [150, 6, 32], [200, 80, 119]]) {
    const stones = context.specialStones(size, cards, challenges);
    const all = [...stones.cards, ...stones.challenges];
    assert.equal(stones.cards.length, cards);
    assert.equal(stones.challenges.length, challenges);
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every(value => value >= 1 && value < size));
  }
  assert.throws(() => context.specialStones(100, 5, 10), /at least 6/);
  assert.throws(() => context.specialStones(100, 90, 10), /less than/);
});

test("preparation uses saved audience and difficulty instead of changed form settings", async () => {
  const fields = {
    "game-concept": { value: "Forest" },
    "game-audience": { value: "adult" },
    "game-difficulty": { value: "easy" },
    "game-settings": { open: true },
  };
  let request;
  const context = {
    $: id => fields[id], current: { id: "game", state: { phase: "setup", audience: "children", difficulty: "hard" } },
    client: { functions: { async invoke(_name, options) { request = options.body; return { data: { prepared: true } }; } } },
    message() {}, openGame: async () => {}, loadList: async () => {}, mapFor: "old",
    window: { StoryBridge: {} },
  };
  vm.runInNewContext(extract("  async function prepare()", "  async function recoverDraft()") +
    "\nthis.prepare = prepare;", context);
  await context.prepare();
  assert.equal(request.audience, "children");
  assert.equal(request.difficulty, "hard");
  assert.equal(fields["game-settings"].open, false);
});

test("ending an unprepared game from the list clears its saved creation details", async () => {
  const stored = new Map([
    ["storybridge.game-tokens.failed", "private"],
    ["draft", JSON.stringify({ id: "failed" })],
  ]);
  const hidden = [];
  let ended;
  let loaded = false;
  let busy;
  const context = {
    $: id => ({ classList: { add(name) { hidden.push([id, name]); } } }),
    busy: false, current: { id: "different" }, openVersion: 0, invitationsFor: "", mapFor: "",
    setBusy(value) { busy = value; }, tokenKey: id => "storybridge.game-tokens." + id, draftKey: "draft",
    readDraft: () => JSON.parse(stored.get("draft") || "null"),
    confirmGame: async () => true,
    closeGameControls() {},
    window: { localStorage: { removeItem: key => stored.delete(key) } },
    client: { async rpc(_name, args) { ended = args.p_session_id; return { error: null }; } },
    loadList: async () => { loaded = true; }, message() {}, showError(error) { throw error; }, console,
  };
  vm.runInNewContext(extract("  async function finishGame(id)", "  $(\"game-end\").addEventListener") +
    "\nthis.endGame = endGame;", context);
  await context.endGame("failed");
  assert.equal(ended, "failed");
  assert.equal(stored.size, 0);
  assert.equal(context.current.id, "different");
  assert.ok(hidden.some(([id]) => id === "game-recovery"));
  assert.equal(loaded, true);
  assert.equal(busy, false);
});

test("opening a game collapses its settings without closing them again on refresh", async () => {
  const settings = { open: true };
  let game = { id: "one", state: { phase: "setup", theme: { title: "Forest" } }, expires_at: "2099-01-01" };
  const context = {
    $: id => id === "game-settings" ? settings : { classList: { remove() {} } },
    document: { querySelector: () => ({ classList: { add() {} } }) },
    current: null, openVersion: 0, boardStateKey: "previous", playback: { reset() {} }, notices: { reset() {} },
    characterArt: { reset() {} }, characterSelectionKey: "", characterPictures: [], playerStatuses: [],
    statusSession: "", statusesKnown: false, gameActivity: [],
    renderGameActivity() {}, trackGameChanges() {}, refreshGameStatuses: async () => {},
    client: { from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: game }; } }) },
    renderGame: async () => {},
  };
  vm.runInNewContext(extract("  async function openGame(id)", "  async function showMap()") +
    "\nthis.openGame = openGame;", context);
  await context.openGame("one");
  assert.equal(settings.open, false);
  assert.equal(context.boardStateKey, null);
  context.boardStateKey = "one:1";
  settings.open = true;
  await context.openGame("one");
  assert.equal(settings.open, true);
  assert.equal(context.boardStateKey, "one:1");
  game = { id: "two", state: { phase: "setup" }, expires_at: "2099-01-01" };
  settings.open = true;
  await context.openGame("two");
  assert.equal(settings.open, false);
  assert.equal(context.boardStateKey, null);
});

test("returning to the studio restores the requested game and focuses its controls", async () => {
  const storage = new Map([["storybridge.host-return", "returned"]]);
  const opened = [];
  let focused = 0;
  const context = {
    URLSearchParams, current: null, listedGameIds: ["other"],
    window: {
      location: { search: "" },
      history: { replaceState(_state, _title, url) { this.url = url; } },
      sessionStorage: { getItem: key => storage.get(key), removeItem: key => storage.delete(key) },
    },
    async openGame(id) { opened.push(id); },
    focusGameControls() { focused++; },
  };
  vm.runInNewContext(extract("  async function restoreGame()", "  async function openGame(id)") +
    "\nthis.restoreGame = restoreGame;", context);
  await context.restoreGame();
  assert.deepEqual(opened, ["returned"]);
  assert.equal(storage.has("storybridge.host-return"), false);
  assert.equal(focused, 1);
  context.window.location.search = "?session=requested";
  storage.set("storybridge.host-return", "other");
  await context.restoreGame();
  assert.equal(opened.at(-1), "requested");
  assert.equal(context.window.history.url, "game-host.html");
  context.window.location.search = "";
  context.listedGameIds = ["only"];
  await context.restoreGame();
  assert.equal(opened.at(-1), "only");
  context.listedGameIds = ["first", "second"];
  await context.restoreGame();
  assert.equal(opened.length, 3);
  storage.set("storybridge.host-return", "unavailable");
  context.openGame = async () => { throw new Error("This game has ended or expired."); };
  await assert.rejects(context.restoreGame(), /ended or expired/);
  assert.equal(storage.get("storybridge.host-return"), "unavailable");
});

test("opening studio controls resets their scroll and brings them into view", () => {
  const controls = { scrollTop: 200, focus(options) { assert.equal(options.preventScroll, true); this.focused = true; } };
  const management = { scrollIntoView(options) { assert.equal(options.block, "start"); this.shown = true; } };
  const context = { $: id => id === "game-host-controls" ? controls : management };
  vm.runInNewContext(extract("  function focusGameControls()", "  async function restoreGame()") +
    "\nthis.focusGameControls = focusGameControls;", context);
  context.focusGameControls();
  assert.equal(controls.scrollTop, 0);
  assert.equal(controls.focused, true);
  assert.equal(management.shown, true);
});

test("Game next steps reflect preparation, joining and the current phase", () => {
  const context = {};
  vm.runInNewContext(extract("  function gameNextStep(", "  function renderGameNextStep()"), context);
  const state = {phase:"setup", theme:null, turn:0, players:[{name:"Mia"}]};
  const options = {busy:false, canStart:false, statusKnown:false, statuses:[]};
  assert.match(context.gameNextStep(state, options), /Prepare again/);
  state.theme = {};
  assert.match(context.gameNextStep(state, options), /Wait.*load/);
  options.canStart = true;
  assert.match(context.gameNextStep(state, options), /Review.*Start game/);
  state.phase = "roll";
  assert.match(context.gameNextStep(state, options), /check-in/);
  options.statusKnown = true; options.statuses = [{joined:false,connected:false}];
  assert.match(context.gameNextStep(state, options), /private code/);
  options.statuses[0].joined = true;
  assert.match(context.gameNextStep(state, options), /reconnect/);
  options.statuses[0].connected = true;
  assert.match(context.gameNextStep(state, options), /Mia.*roll/);
  state.phase = "route";
  assert.match(context.gameNextStep(state, options), /Mia.*trail/);
  state.phase = "finished";
  assert.match(context.gameNextStep(state, options), /End the game/);
});

test("the live board is shown only when a game has a prepared board", async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        classList: {
          toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
          add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
          contains(name) { return classes.has(name); },
        },
        replaceChildren() {}, appendChild() {}, textContent: "",
      });
    }
    return elements.get(id);
  }
  const state = { phase: "setup", players: [{ name: "Ada", position: 0, points: 0 }], theme: null };
  let drawn = 0;
  const context = {
    $: element, current: { id: "game", state, revision: 1 }, invitationsFor: "", boardStateKey: null,
    document: { createElement: () => ({}) },
    window: { StoryBridgeBoard: { validTheme: () => true, validCharacters: () => true, playerLabel: p => p.name } },
    playback: { update() { assert.equal(element("host-board-viewport").classList.contains("hidden"), false); drawn++; } },
    renderCharacterSelection() {}, renderCardPreview() {}, updateButtons() {}, showMap: async () => {},
  };
  vm.runInNewContext(extract("  async function renderGame()", "  function renderInvitations()") +
    "\nthis.renderGame = renderGame;", context);
  await context.renderGame();
  assert.equal(element("host-board-viewport").classList.contains("hidden"), true);
  assert.equal(element("host-map-controls").classList.contains("hidden"), true);
  assert.equal(element("game-board-placeholder").classList.contains("hidden"), false);
  state.theme = { title: "Forest" };
  await context.renderGame();
  assert.equal(drawn, 1);
  assert.equal(element("host-map-controls").classList.contains("hidden"), false);
  assert.equal(element("game-board-placeholder").classList.contains("hidden"), true);
  await context.renderGame();
  assert.equal(drawn, 1);
  context.current.revision++;
  await context.renderGame();
  assert.equal(drawn, 2);
  context.current.id = "another-game";
  await context.renderGame();
  assert.equal(drawn, 3);
  state.theme = null;
  await context.renderGame();
  state.theme = { title: "Forest" };
  await context.renderGame();
  assert.equal(drawn, 4);
  delete context.current.revision;
  await context.renderGame();
  await context.renderGame();
  assert.equal(drawn, 6);
  context.current.revision = 3;
  const update = context.playback.update;
  context.playback.update = () => { throw new Error("Board rendering failed"); };
  await assert.rejects(context.renderGame(), /Board rendering failed/);
  context.playback.update = update;
  await context.renderGame();
  assert.equal(drawn, 7);
});

test("the host can view ten named characters and assign one before starting", async () => {
  const elements = new Map();
  function makeElement() {
    return {
      children: [], value: "", textContent: "", className: "",
      classList: { toggle() {} },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener(_name, fn) { this.change = fn; },
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  const calls = [];
  const state = { phase: "setup", players: [{ name: "Ada" }, { name: "Pip" }], characterSlots: [0, 1],
    theme: { characterVersion: "version", characters: Array.from({ length: 10 }, (_, i) => `Hero ${i + 1}`) } };
  const context = {
    $: element, document: { createElement: makeElement }, current: { id: "game", state },
    characterSelectionKey: "", characterPictures: [], busy: false,
    updateCharacterPictures() {}, setBusy() {}, showError(error) { throw error; },
    async openGame(id) { calls.push(["open", id]); },
    client: { async rpc(name, args) { calls.push([name, args.p_session_id, args.p_player, args.p_character]); return {}; } },
  };
  vm.runInNewContext(extract("  function renderCharacterSelection(state)", "  function renderGameActivity()") +
    "\nthis.renderSelection = renderCharacterSelection;", context);
  context.renderSelection(state);
  const gallery = element("game-character-gallery").children;
  assert.equal(gallery.length, 10);
  assert.equal(gallery[2].children[1].textContent, "Hero 3");
  assert.equal(gallery[2].children[0].alt, "Hero 3");
  const choice = element("game-character-assignments").children[0].children[0];
  assert.equal(choice.children.length, 10);
  choice.value = "2";
  await choice.change();
  assert.deepEqual(calls, [["game_assign_character", "game", 0, 2], ["open", "game"]]);
});

test("player check-in and live activity update without duplicating unchanged events", async () => {
  const elements = new Map();
  function makeElement() {
    return {
      children: [], textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  let statuses = [{ slot: 0, joined: false, connected: false }, { slot: 1, joined: false, connected: false }];
  const context = {
    $: element, document: { createElement: makeElement }, console,
    current: { id: "game", state: { players: [{ name: "Ada" }, { name: "Pip" }] } },
    playerStatuses: [], statusesKnown: false, statusLoading: "", gameActivity: [], renderGameNextStep() {},
    client: { async rpc() { return { data: statuses }; } },
  };
  vm.runInNewContext(extract("  function renderGameActivity()", "  function message(text)") +
    "\nthis.refreshStatuses = refreshGameStatuses; this.track = trackGameChanges;", context);
  await context.refreshStatuses("game");
  assert.equal(element("game-checkin-summary").textContent, "0 of 2 connected");
  statuses = [{ slot: 0, joined: true, connected: true }, statuses[1]];
  await context.refreshStatuses("game");
  await context.refreshStatuses("game");
  assert.equal(element("game-checkin-summary").textContent, "1 of 2 connected");
  assert.equal(element("game-activity-list").children.length, 1);
  assert.equal(element("game-activity-list").children[0].children[1].textContent, "Ada joined the game.");
  context.track({ id: "game", revision: 1, state: { lastEvent: "Ready" } },
    { id: "game", revision: 2, state: { phase: "roll", lastEvent: "Ada rolled 3." } });
  assert.equal(element("game-activity-list").children[0].children[1].textContent, "Ada rolled 3.");
  statuses = [{ slot: 0, joined: true, connected: false }, statuses[1]];
  await context.refreshStatuses("game");
  assert.equal(element("game-activity-list").children[0].children[1].textContent, "Ada is no longer connected.");
});

test("playing as host opens a new tab with their code or resumes their matching player", () => {
  let handler;
  const storage = new Map();
  const token = "ab".repeat(32);
  let saved = null;
  const tabs = [];
  const context = {
    $: () => ({ addEventListener(_name, fn) { handler = fn; } }),
    busy: false, current: { id: "game", state: { phase: "roll" } },
    hostPlayerCode: "ABCDE-FGHJK",
    readTokens: () => [{ host: true, token }],
    showError(error) { throw error; },
    window: {
      sessionStorage: {
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key),
      },
      StoryBridge: { readCodePlayer: () => saved, activateCodePlayer: player => storage.set("active", JSON.stringify(player)),
        openHostPlayerTab() {
          const tab = {navigate(url) { this.destination = url; },close() { this.closed = true; }};
          tabs.push(tab); return tab;
        } },
      location: { assign(url) { this.destination = url; } },
    },
  };
  vm.runInNewContext(extract('  $("game-play-as-host").addEventListener', '  $("host-map-retry").addEventListener'), context);
  handler();
  assert.equal(tabs[0].destination, "player.html?join=1");
  assert.equal(context.window.location.destination, undefined);
  assert.equal(storage.get("storybridge.host-player"), "game");
  assert.equal(storage.get("storybridge.host-join-code"), "ABCDE-FGHJK");
  saved = { mode: "game", token };
  handler();
  assert.equal(storage.has("storybridge.host-join-code"), false);
  assert.equal(tabs[1].destination, "game-player.html");
  assert.equal(JSON.parse(storage.get("active")).token, token);
  saved = { mode: "game", token: "cd".repeat(32) };
  handler();
  assert.equal(tabs[2].destination, "player.html?join=1");
  assert.equal(storage.get("storybridge.host-join-code"), "ABCDE-FGHJK");
  context.hostPlayerCode = "";
  assert.throws(handler,/Create a private code/);
  assert.equal(tabs[3].closed,true);
  assert.equal(tabs[3].destination,undefined);
});

test("game confirmation dialog accepts or cancels without changing the page", async () => {
  let closed;
  const dialog = {
    open: false, returnValue: "",
    addEventListener(_name, listener) { closed = listener; },
    removeEventListener() {},
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; this.open = false; closed(); },
  };
  const fields = { "game-confirm": dialog, "game-confirm-title": {}, "game-confirm-message": {}, "game-confirm-accept": {} };
  const context = { $: id => fields[id], window: { confirm: () => false }, showError(error) { throw error; } };
  vm.runInNewContext(extract("  function confirmGame(", "  function updateCharacterPictures()") +
    "\nthis.confirmGame = confirmGame;", context);
  let result = context.confirmGame("Create?", "Existing games end.", "Create");
  assert.equal(dialog.open, true);
  assert.equal(fields["game-confirm-message"].textContent, "Existing games end.");
  assert.equal(await context.confirmGame("Other", "Other", "Continue"), false);
  dialog.close("cancel");
  assert.equal(await result, false);
  result = context.confirmGame("Create?", "Existing games end.", "Create");
  dialog.close("confirm");
  assert.equal(await result, true);
  result = context.confirmGame("Create?", "Existing games end.", "Create");
  dialog.close("");
  assert.equal(await result, false);
  dialog.showModal = undefined;
  assert.equal(await context.confirmGame("Create?", "Existing games end.", "Create"), false);
});

function invitationsApp() {
  function node(tag) {
    return {
      tag, children: [], dataset: {}, textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener(name, handler) { this[name] = handler; }, setAttribute() {},
    };
  }
  const container = node("div");
  const players = [{ slot: 0, name: "Ada", token: "ab".repeat(32), host: true },
    { slot: 1, name: "Pip", token: "cd".repeat(32) }];
  const stored = new Map([["tokens.game", JSON.stringify(players)]]);
  const codes = ["ABCDEFGHJK", "LMNPQRSTUV", "WXYZ234567"];
  let requests = 0;
  let copied;
  const errors = [];
  const context = {
    $: () => container, document: { createElement: node },
    current: { id: "game", state: { phase: "roll", players: [{}, {}] } },
    initialCodeCreators: [], hostPlayerCode: "", busy: false,
    tokenKey: id => "tokens." + id,
    readTokens: id => JSON.parse(stored.get("tokens." + id) || "[]"),
    client: { rpc: async () => { requests++; return { data: { expires_at: "2099-01-01T00:00:00Z" } }; } },
    navigator: { clipboard: { async writeText(value) { copied = value; } } },
    window: { localStorage: { setItem: (key, value) => stored.set(key, value) }, StoryBridge: {
      makeJoinCode: () => codes.shift(), encryptJoinToken: async () => ({ encryptedToken: "encrypted", iv: "iv" }),
      hashToken: async () => "hash",
    } },
    console: { error(...args) { errors.push(args); } },
  };
  vm.runInNewContext(extract("  function renderInvitations()", "  async function prepare()") +
    "\nthis.renderInvitations = renderInvitations;", context);
  return { context, container, stored, errors, requests: () => requests, copied: () => copied };
}

test("game invitations retain each code across studio reloads without generating replacements", async () => {
  const { context, container, stored, requests, copied } = invitationsApp();
  context.renderInvitations();
  await context.initialCodeCreators[0]();
  await context.initialCodeCreators[1]();
  context.hostPlayerCode = "";
  context.renderInvitations();
  assert.equal(requests(), 2);
  const all = [];
  function collect(element) { all.push(element); element.children.forEach(collect); }
  collect(container);
  assert.ok(all.some(element => element.textContent === "ABCDE-FGHJK"));
  assert.ok(all.some(element => element.textContent === "Copy code"));
  assert.equal(all.some(element => element.tag === "input" || /private link/i.test(element.textContent)), false);
  assert.equal(context.hostPlayerCode, "ABCDE-FGHJK");
  assert.match(container.children[0].children[2].textContent, /One use/);
  await all.find(element => element.textContent === "Copy code").click();
  assert.equal(copied(), "ABCDE-FGHJK");
  await context.initialCodeCreators[1]();
  context.renderInvitations();
  const saved = context.readTokens("game");
  assert.equal(saved[0].joinCode, "ABCDE-FGHJK");
  assert.equal(saved[1].joinCode, "WXYZ2-34567");
  saved[0].joinCodeExpiresAt = "2000-01-01T00:00:00Z";
  stored.set("tokens.game", JSON.stringify(saved));
  context.renderInvitations();
  assert.equal(container.children[0].children[1].children[0].textContent, "ABCDE-FGHJK");
  assert.match(container.children[0].children[2].textContent, /One use/);
  saved[0].joinCode = "invalid";
  stored.set("tokens.game", JSON.stringify(saved));
  context.renderInvitations();
  assert.equal(container.children[0].children[1].children[0].textContent, "No code shown");
  assert.match(container.children[0].children[2].textContent, /couldn't be restored/);
});

test("failed replacements retain previous codes and storage failures warn without losing a new code", async () => {
  const { context, container, errors } = invitationsApp();
  context.renderInvitations();
  await context.initialCodeCreators[0]();
  context.client.rpc = async () => ({ error: new Error("Offline") });
  assert.equal(await context.initialCodeCreators[0](), false);
  assert.equal(context.hostPlayerCode, "ABCDE-FGHJK");
  assert.equal(context.readTokens("game")[0].joinCode, "ABCDE-FGHJK");
  assert.equal(container.children[0].children[1].children[1].disabled, false);
  context.client.rpc = async () => ({ data: { expires_at: "2099-01-01T00:00:00Z" } });
  context.window.localStorage.setItem = () => { throw new Error("Storage blocked"); };
  assert.equal(await context.initialCodeCreators[0](), true);
  assert.equal(container.children[0].children[1].children[0].textContent, "WXYZ2-34567");
  assert.match(container.children[0].children[2].textContent, /couldn't be saved/);
  assert.equal(errors.length, 2);
});

test("finishing a game clears retained codes and prevents late code requests from restoring them", async () => {
  const { context, container } = invitationsApp();
  context.renderInvitations();
  await context.initialCodeCreators[0]();
  let finishRequest;
  context.client.rpc = () => new Promise(resolve => { finishRequest = resolve; });
  const request = context.initialCodeCreators[1]();
  while (!finishRequest) await new Promise(resolve => setImmediate(resolve));
  context.current.state.phase = "finished";
  context.renderInvitations();
  finishRequest({ data: { expires_at: "2099-01-01T00:00:00Z" } });
  assert.equal(await request, false);
  assert.equal(context.readTokens("game").some(player => player.joinCode || player.joinCodeExpiresAt), false);
  assert.equal(context.readTokens("game")[0].token, "ab".repeat(32));
  assert.equal(context.hostPlayerCode, "");
  assert.equal(context.initialCodeCreators.length, 0);
  assert.match(container.textContent, /finished/);
});

test("creating another game requires saving or ending the active game", async () => {
  let handler;
  let rpcCalled = false;
  let saved = false;
  let errorMessage = "";
  const fields = {
    "game-create-form": { addEventListener(_name, listener) { handler = listener; } },
    "game-concept": { value: "A forest" },
    "game-size": { value: "100" },
    "game-card-count": { value: "10" }, "game-challenge-count": { value: "10" },
    "game-audience": { value: "children" },
    "game-difficulty": { value: "medium" },
  };
  const context = {
    $: id => fields[id], busy: false, listedGameIds: ["existing"],
    readDraft: () => null, getPlayers: () => [{}, {}], specialStones: () => ({ cards: [], challenges: [] }), setBusy() {},
    window: { localStorage: { setItem() { saved = true; } } },
    client: { rpc() { rpcCalled = true; } },
    showError(error) { errorMessage = error.message; },
  };
  vm.runInNewContext(extract('  $("game-create-form").addEventListener', '  $("game-regenerate").addEventListener'), context);
  await handler({ preventDefault() {} });
  assert.equal(rpcCalled, false);
  assert.equal(saved, false);
  assert.match(errorMessage, /Save or end the current game/);
});

test("starting a game creates all initial codes and reports individual failures", async () => {
  let handler;
  let calls = [];
  let status;
  let failure;
  const context = {
    $: () => ({ addEventListener(_event, listener) { handler = listener; } }),
    busy: false, current: { id: "game" },
    initialCodeCreators: [
      async () => { calls.push("first"); return false; },
      async () => { calls.push("second"); return true; },
    ],
    window: { confirm() { throw new Error("Starting should not require card review confirmation"); } },
    setBusy(value) { context.busy = value; },
    client: { async rpc(name) { assert.equal(name, "game_start"); return { error: null }; } },
    openGame: async () => {}, loadList: async () => {},
    message(text) { status = text; }, showError(error) { failure = error; },
  };
  vm.runInNewContext(extract('  $("game-start").addEventListener', '  $("game-skip").addEventListener'), context);
  await handler();
  assert.deepEqual(calls, ["first", "second"]);
  assert.match(status, /Check the invitations/);
  assert.equal(context.busy, false);
  assert.equal(failure, undefined);
});
