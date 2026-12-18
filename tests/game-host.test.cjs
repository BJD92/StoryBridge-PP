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
    current: null, openVersion: 0, playback: { reset() {} }, notices: { reset() {} },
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
  settings.open = true;
  await context.openGame("one");
  assert.equal(settings.open, true);
  game = { id: "two", state: { phase: "setup" }, expires_at: "2099-01-01" };
  settings.open = true;
  await context.openGame("two");
  assert.equal(settings.open, false);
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
    $: element, current: { id: "game", state }, invitationsFor: "",
    document: { createElement: () => ({}) },
    window: { StoryBridgeBoard: { validTheme: () => true, validCharacters: () => true, playerLabel: p => p.name } },
    playback: { update() { assert.equal(element("host-board-viewport").classList.contains("hidden"), false); drawn++; } },
    renderCharacterSelection() {}, updateButtons() {}, showMap: async () => {},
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
    playerStatuses: [], statusesKnown: false, statusLoading: "", gameActivity: [],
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

test("playing as host opens the shared code screen and can resume a code-joined player", () => {
  let handler;
  const storage = new Map();
  const token = "ab".repeat(32);
  let saved = null;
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
      StoryBridge: { readCodePlayer: () => saved, activateCodePlayer: player => storage.set("active", JSON.stringify(player)) },
      location: { assign(url) { this.destination = url; } },
    },
  };
  vm.runInNewContext(extract('  $("game-play-as-host").addEventListener', '  $("host-map-retry").addEventListener'), context);
  handler();
  assert.equal(context.window.location.destination, "story.html?join=1");
  assert.equal(storage.get("storybridge.host-player"), "game");
  assert.equal(storage.get("storybridge.host-join-code"), "ABCDE-FGHJK");
  saved = { mode: "game", token };
  handler();
  assert.equal(storage.has("storybridge.host-join-code"), false);
  assert.equal(context.window.location.destination, "game-player.html");
  assert.equal(JSON.parse(storage.get("active")).token, token);
  saved = { mode: "game", token: "cd".repeat(32) };
  handler();
  assert.equal(context.window.location.destination, "story.html?join=1");
  assert.equal(storage.get("storybridge.host-join-code"), "ABCDE-FGHJK");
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

test("game invitations display player codes without private links", async () => {
  function node(tag) {
    return {
      tag, children: [], dataset: {}, textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener() {}, setAttribute() {},
    };
  }
  const container = node("div");
  const context = {
    $: () => container, document: { createElement: node },
    current: { id: "game", state: { players: [{}, {}] } }, initialCodeCreators: [], hostPlayerCode: "", busy: false,
    readTokens: () => [{ slot: 0, name: "Ada", token: "ab".repeat(32), host: true },
      { slot: 1, name: "Pip", token: "cd".repeat(32) }],
    client: { rpc: async () => ({ data: { expires_at: "2099-01-01T00:00:00Z" } }) },
    window: { StoryBridge: {
      makeJoinCode: () => "ABCDEFGHJK", encryptJoinToken: async () => ({ encryptedToken: "encrypted", iv: "iv" }),
      hashToken: async () => "hash",
    } },
    console,
  };
  vm.runInNewContext(extract("  function renderInvitations()", "  async function prepare()") +
    "\nthis.renderInvitations = renderInvitations;", context);
  context.renderInvitations();
  await context.initialCodeCreators[0]();
  const all = [];
  function collect(element) { all.push(element); element.children.forEach(collect); }
  collect(container);
  assert.ok(all.some(element => element.textContent === "ABCDE-FGHJK"));
  assert.ok(all.some(element => element.textContent === "Copy code"));
  assert.equal(all.some(element => element.tag === "input" || /private link/i.test(element.textContent)), false);
  assert.equal(context.hostPlayerCode, "ABCDE-FGHJK");
});

test("cancelling game replacement leaves the existing game untouched", async () => {
  let handler;
  let rpcCalled = false;
  let saved = false;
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
    confirmGame: async () => false,
    window: { localStorage: { setItem() { saved = true; } } },
    client: { rpc() { rpcCalled = true; } },
    showError(error) { throw error; },
  };
  vm.runInNewContext(extract('  $("game-create-form").addEventListener', '  $("game-regenerate").addEventListener'), context);
  await handler({ preventDefault() {} });
  assert.equal(rpcCalled, false);
  assert.equal(saved, false);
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
