const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("sign-in offers a mode choice without interrupting an already selected Story Mode", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const start = source.indexOf("  var storyModeSelected = false;");
  const end = source.indexOf("  function storyValues(", start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: false,
      classList: { toggle(_name, hidden) { elements.get(id).hidden = hidden; } },
    });
    return elements.get(id);
  }
  const context = { $: element };
  vm.runInNewContext(source.slice(start, end) + `
    this.signIn = () => setAuthenticated(true);
    this.signOut = () => setAuthenticated(false);
    this.chooseStory = () => { storyModeSelected = true; setAuthenticated(true); };
  `, context);
  context.signIn();
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  assert.equal(element("sign-out").hidden, false);
  assert.equal(element("return-modes").hidden, true);
  context.chooseStory();
  assert.equal(element("sign-out").hidden, true);
  assert.equal(element("return-modes").hidden, false);
  context.signIn();
  assert.equal(element("mode-chooser").hidden, true);
  assert.equal(element("studio").hidden, false);
  context.signOut();
  context.signIn();
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  assert.match(html, /id="choose-story-mode"/);
  assert.match(html, /href="game-host\.html">Game Mode \(In Development\)<\/a>/);
});

test("active-session lookup uses only the requested mode and reads every page", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  const window = {};
  vm.runInNewContext(source, { window, document: {} });
  const calls = [];
  const rows = Array.from({ length: 51 }, (_, i) => ({ id: String(i) }));
  const client = {
    from(table) {
      calls.push(["table", table]);
      return {
        select(value) { calls.push(["select", value]); return this; },
        eq(key, value) { calls.push(["eq", key, value]); return this; },
        gt(key) { calls.push(["gt", key]); return this; },
        order(key) { calls.push(["order", key]); return this; },
        async range(first, last) { calls.push(["range", first, last]); return { data: rows.slice(first, last + 1) }; },
      };
    },
  };
  const result = await window.StoryBridge.activeModeSessions(client, "game", "owner");
  assert.equal(result.length, 51);
  assert.deepEqual(calls.filter(call => call[0] === "table").map(call => call[1]), ["game_sessions", "game_sessions"]);
  assert.ok(calls.some(call => call[0] === "eq" && call[1] === "parent_id" && call[2] === "owner"));
  assert.ok(calls.some(call => call[0] === "gt" && call[1] === "expires_at"));
  assert.deepEqual(calls.filter(call => call[0] === "range"), [["range", 0, 49], ["range", 50, 99]]);
  await assert.rejects(() => window.StoryBridge.activeModeSessions(client, "other", "owner"), /identify/);
  const failing = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; },
    async range() { return { error: new Error("Database unavailable") }; } }) };
  await assert.rejects(() => window.StoryBridge.activeModeSessions(failing, "story", "owner"), /Database unavailable/);
});

function modeSwitcher(mode, options = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js",
    mode === "story" ? "host.js" : "game-host.js"), "utf8");
  const start = source.indexOf("  async function returnToModes()");
  const end = source.indexOf(mode === "story" ? "  async function changeStoryLanguage()" :
    '  $("game-end").addEventListener', start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  const ended = [];
  const queries = [];
  const messages = [];
  let confirms = 0;
  let navigated = false;
  function element(id) {
    if (!elements.has(id)) elements.set(id, { disabled: false });
    return elements.get(id);
  }
  const sessions = options.sessions || [{ id: "one" }, { id: "two" }];
  const context = {
    $: element, user: { id: "owner" }, client: {
      async rpc(name, args) {
        assert.equal(name, "parent_end_adventure");
        ended.push(args.p_session_id);
        if (options.fail === args.p_session_id) return { error: new Error("End failed") };
        return { data: { ended: true, ended_by_parent: true } };
      },
    },
    currentSession: mode === "story" && options.current ? { id: "one", ended: false } : null,
    storyModeSelected: true, returningToModes: false, endingSession: false, sessionListBusy: false, updatingStory: false,
    characterBusy: false, choiceBusy: false, discussionBusy: false, challengeControlBusy: false,
    twistBusy: false, imageResumeBusy: false, busy: false,
    setBusy(value) { context.busy = value; },
    setAuthenticated() { navigated = true; },
    async startNewSession() { ended.push("one"); context.currentSession = null; return { cleanupNote: "" }; },
    renderDiscussionNotes() {}, forgetSessionTokens() {},
    async cleanupEndedImages() { return ""; },
    setMessage(_id, message) { messages.push(message); },
    showError(error) { messages.push(error.message); }, loadActiveSessions() {},
    async loadList() {},
    async finishGame(id) { ended.push(id); return options.fail !== id; },
    console: { error() {} },
    window: {
      confirm() { confirms++; return options.confirm !== false; },
      location: { assign(url) { assert.equal(url, "host.html"); navigated = true; } },
      StoryBridge: {
        async activeModeSessions(_client, selected, owner) {
          queries.push([selected, owner]);
          return queries.length === 1 ? sessions : (options.remaining || []);
        },
        toast() {},
      },
    },
  };
  vm.runInNewContext(source.slice(start, end) + "\nthis.run = returnToModes;", context);
  return { context, ended, queries, messages, get confirms() { return confirms; }, get navigated() { return navigated; } };
}

for (const mode of ["story", "game"]) {
  test(`${mode} return ends only its active sessions after confirmation`, async () => {
    const app = modeSwitcher(mode, { current: true });
    await app.context.run();
    assert.deepEqual(app.ended, ["one", "two"]);
    assert.deepEqual(app.queries, [[mode, "owner"], [mode, "owner"]]);
    assert.equal(app.confirms, 1);
    assert.equal(app.navigated, true);
  });

  test(`${mode} return leaves sessions untouched when cancelled`, async () => {
    const app = modeSwitcher(mode, { confirm: false });
    await app.context.run();
    assert.deepEqual(app.ended, []);
    assert.equal(app.navigated, false);
  });

  test(`${mode} return stays put if a session cannot be ended`, async () => {
    const app = modeSwitcher(mode, { fail: "two" });
    await app.context.run();
    assert.deepEqual(app.ended, ["one", "two"]);
    assert.equal(app.navigated, false);
    assert.match(app.messages[0], /Some .* may already have ended/);
  });

  test(`${mode} return requires no confirmation when there are no active sessions`, async () => {
    const app = modeSwitcher(mode, { sessions: [] });
    await app.context.run();
    assert.equal(app.confirms, 0);
    assert.equal(app.navigated, true);
  });

  test(`${mode} return stays put if a new session appears`, async () => {
    const app = modeSwitcher(mode, { remaining: [{ id: "new" }] });
    await app.context.run();
    assert.equal(app.navigated, false);
    assert.match(app.messages[0], /Another .* active/);
  });
}
