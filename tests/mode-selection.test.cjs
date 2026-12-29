const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("idea character counters update while typing, after programmatic changes and on page restore", () => {
  const listeners = {}, window = {addEventListener(name, callback) { listeners[name] = callback; }};
  const input = {value: "A story", maxLength: 4000, addEventListener(name, callback) { listeners[name] = callback; }};
  const counter = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), {window});
  const update = window.StoryBridge.bindCharacterCounter(input, counter);
  assert.equal(counter.textContent, "7 / 4,000 characters");
  input.value = "x".repeat(3998) + "🐉";
  listeners.input();
  assert.equal(counter.textContent, "4,000 / 4,000 characters");
  input.value = "";
  update();
  assert.equal(counter.textContent, "0 / 4,000 characters");
  input.value = "restored";
  listeners.pageshow();
  assert.equal(counter.textContent, "8 / 4,000 characters");
});

test("Story and Game reset buttons refresh their idea counters", () => {
  for (const [file, button, field, following] of [
    ["host.js", "reset-fields", "concept", "sign-out"],
    ["game-host.js", "game-reset-fields", "game-concept", "game-audience"],
  ]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
    const start = source.indexOf(`  $("${button}").addEventListener`);
    const end = source.indexOf(`  $("${following}").addEventListener`, start);
    assert.ok(start >= 0 && end > start);
    const handlers = {}, nodes = new Map(), counter = {};
    function $(id) {
      if (!nodes.has(id)) nodes.set(id, {value: "", addEventListener(name, callback) { handlers[id + name] = callback; }});
      return nodes.get(id);
    }
    $(field).value = "A story"; $(field).maxLength = 4000;
    const window = {addEventListener() {}};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), {window});
    const updateConceptCount = window.StoryBridge.bindCharacterCounter($(field), counter);
    window.StoryBridge.toast = () => {};
    vm.runInNewContext(source.slice(start, end), {
      $, window, updateConceptCount, currentSession: {}, current: {}, busy: false,
      previewDraft() {}, setMessage() {}, message() {},
    });
    handlers[button + "click"]();
    assert.equal($(field).value, "");
    assert.equal(counter.textContent, "0 / 4,000 characters");
  }
});

test("each mode choice has an associated description and Draw opens its game chooser", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  for (const [control, id, description] of [
    [/id="choose-story-mode"[^>]*aria-describedby="story-mode-description"/, "story-mode-description", "Create an interactive story together."],
    [/aria-describedby="game-mode-description"[^>]*href="game-host\.html"/, "game-mode-description", "Play a themed board game together."],
    [/aria-describedby="draw-mode-description"[^>]*href="draw-games\.html"/, "draw-mode-description", "Choose Colour by Numbers or Draw and Guess."],
  ]) {
    assert.match(html, control);
    assert.ok(html.includes(`id="${id}">${description}</p>`));
  }
});

test("sign-in offers a mode choice without interrupting an already selected Story Master", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const start = source.indexOf("  var storyModeSelected = false;");
  const end = source.indexOf("  function storyValues(", start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: false,
      setAttribute(name, value) { this[name] = value; },
      classList: { toggle(_name, hidden) { elements.get(id).hidden = hidden; } },
    });
    return elements.get(id);
  }
  const context = {
    $: element,
    URL,
    window: { location: { protocol: "https:" }, isSecureContext: true },
    document: { getElementById: element }
  };
  element("host-connection-status").dataset = {};
  element("host-connection-status").querySelector = selector => element(selector);
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  const guideTag = html.match(/<a\b[^>]*id="host-how-to-play"[^>]*>/)[0];
  element("host-how-to-play").href = new URL(guideTag.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"), "https://example.test/").href;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
  vm.runInNewContext(source.slice(start, end) + `
    this.signIn = () => setAuthenticated(true);
    this.signOut = () => setAuthenticated(false);
    this.chooseStory = () => { storyModeSelected = true; setAuthenticated(true); };
  `, context);
  context.signOut();
  assert.equal(new URL(element("host-how-to-play").href).searchParams.has("mode"), false);
  assert.equal(element("host-how-to-play")["data-reference-title"], "How to Play");
  context.signIn();
  assert.equal(new URL(element("host-how-to-play").href).searchParams.has("mode"), false);
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  assert.equal(element("sign-out").hidden, false);
  assert.equal(element("return-modes").hidden, true);
  assert.equal(element("host-connection-status").hidden, false);
  assert.equal(element("[data-connection-label]").textContent, "Secure Connection");
  context.chooseStory();
  assert.equal(new URL(element("host-how-to-play").href).searchParams.get("mode"), "story");
  assert.equal(element("host-how-to-play")["data-reference-title"], "How to Play: Story Master");
  assert.equal(new URL(element("host-how-to-play").href).searchParams.get("from"), "studio");
  assert.equal(new URL(element("host-how-to-play").href).searchParams.get("v"), "chess2");
  assert.equal(element("sign-out").hidden, false);
  assert.equal(element("return-modes").hidden, false);
  context.signIn();
  assert.equal(new URL(element("host-how-to-play").href).searchParams.get("mode"), "story");
  assert.equal(element("mode-chooser").hidden, true);
  assert.equal(element("studio").hidden, false);
  context.signOut();
  assert.equal(new URL(element("host-how-to-play").href).searchParams.has("mode"), false);
  assert.equal(element("host-how-to-play")["data-reference-title"], "How to Play");
  assert.equal(element("host-connection-status").hidden, true);
  context.signIn();
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  assert.match(html, /id="choose-story-mode"/);
  assert.match(html, /href="game-host\.html">Game Master<\/a>/);
});

test("manual sign-out asks before closing sessions from the chooser and Draw studio", async () => {
  for (const [file, button, following] of [
    ["host.js", "sign-out", "concept"], ["draw-host.js", "draw-sign-out", "draw-return"],
  ]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
    const start = source.indexOf(`  $("${button}").addEventListener`);
    const end = source.indexOf(`  $("${following}").addEventListener`, start);
    assert.ok(start >= 0 && end > start);
    let handler, confirmed = false, calls = [], pending;
    const window = {confirm(message) { calls.push(message); return confirmed; }};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), {window});
    const context = {
      window, signingOut: false,
      $: () => ({addEventListener(_name, fn) { handler = fn; }}),
      run(action) { pending = action(); },
      async signOut(timedOut) { calls.push(timedOut); },
    };
    vm.runInNewContext(source.slice(start, end), context);
    handler(); if (pending) await pending;
    assert.equal(calls.length, 1, file);
    assert.match(calls[0], /all active Story, Game, Draw and Chess sessions/);
    assert.match(calls[0], /Story adventures cannot be saved/);
    assert.match(calls[0], /Save and Close.*Existing saved games and drawings are kept/);
    confirmed = true;
    handler(); if (pending) await pending;
    assert.equal(calls[2], false, file);
  }
});

test("all studios close unsaved sessions before manual or idle sign-out and allow retry after failure", async () => {
  for (const mode of ["story", "game", "draw"]) {
    const file = mode === "story" ? "host.js" : mode + "-host.js";
    const source = fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
    const start = source.indexOf("  async function signOut(timedOut)");
    const end = source.indexOf(mode === "story" ? "  async function init()" :
      mode === "game" ? '  $("game-return-modes").addEventListener' : '  $("draw-sign-out").addEventListener', start);
    assert.ok(start >= 0 && end > start);
    for (const timedOut of [false, true]) {
      const calls = [], messages = [], nodes = new Map();
      const storage = new Map([["activity", "1"], ["saved-game-credentials", "keep"]]);
      let fail = true;
      const context = {
        signingOut: false, characterBusy: false, storyModeSelected: false, lastIdleCheck: 0,
        sessionTimedOut: () => true,
        user: { id: "host" }, currentSession: null, client: {},
        activityKey: "activity", timeoutNoticeKey: "storybridge.host-timed-out",
        $: id => {
          if (!nodes.has(id)) nodes.set(id, {});
          return nodes.get(id);
        },
        setBusy() {}, renderDiscussionNotes() {}, flushDiscussionNotes: async () => true,
        setMessage(id, text) { messages.push([id, text]); },
        navigate() { calls.push("navigate"); },
        console: { error() {} },
        window: {
          StoryBridge: { async signOutHost() {
            calls.push("cleanup-and-sign-out");
            if (fail) throw new Error("Cleanup failed");
            return true;
          }},
          localStorage: {
            removeItem(key) { storage.delete(key); },
            setItem(key, value) { storage.set(key, value); }
          },
          location: { assign() { calls.push("navigate"); }, reload() { calls.push("navigate"); } }
        }
      };
      vm.runInNewContext(source.slice(start, end) + "\nthis.perform = signOut;", context);
      if (mode === "story") {
        await context.perform(timedOut);
        assert.match(messages[0][1], /Cleanup failed/);
        assert.equal(messages[0][0], "mode-message");
      } else await assert.rejects(context.perform(timedOut), /Cleanup failed/);
      assert.equal(context.signingOut, false);
      assert.equal(calls.includes("navigate"), false);
      assert.equal(storage.get("activity"), "1");
      fail = false;
      // The Game and Draw idle checks are throttled between attempts.
      context.lastIdleCheck = 0;
      calls.length = 0;
      await context.perform(timedOut);
      await context.perform(timedOut);
      assert.deepEqual(calls, ["cleanup-and-sign-out", "navigate"], `${mode}: ${timedOut}`);
      assert.equal(storage.has("activity"), false);
      assert.equal(storage.get("saved-game-credentials"), "keep");
      assert.equal(storage.has("storybridge.host-timed-out"), timedOut);
    }
  }
});

test("connection status requires HTTPS and a secure context, including on local HTTP", () => {
  for (const [protocol, isSecureContext, secure] of [
    ["https:", true, true],
    ["http:", false, false],
    ["http:", true, false],
    ["https:", false, false],
    ["https:", undefined, false]
  ]) {
    const icon = {}, label = {};
    const indicator = { hidden: true, dataset: {},
      querySelector: selector => selector === "[data-connection-icon]" ? icon : label };
    const context = {
      window: { location: { protocol }, isSecureContext },
      document: { getElementById: () => indicator }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
    context.window.StoryBridge.updateConnectionStatus(true);
    assert.equal(indicator.hidden, false);
    assert.equal(label.textContent, secure ? "Secure Connection" : "Unsecure Connection");
    assert.equal(icon.textContent, secure ? "\uD83D\uDD12" : "\uD83D\uDD13");
    assert.equal(indicator.dataset.secure, String(secure));
    context.window.StoryBridge.updateConnectionStatus(false);
    assert.equal(indicator.hidden, true);
  }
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
        is(key, value) { calls.push(["is", key, value]); return this; },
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
  assert.ok(calls.some(call => call[0] === "is" && call[1] === "saved_until" && call[2] === null));
  assert.deepEqual(calls.filter(call => call[0] === "range"), [["range", 0, 49], ["range", 50, 99]]);
  calls.length = 0;
  assert.equal((await window.StoryBridge.activeModeSessions(client, "draw", "owner")).length, 51);
  assert.deepEqual(calls.filter(call => call[0] === "table").map(call => call[1]), ["draw_sessions", "draw_sessions"]);
  assert.ok(calls.some(call => call[0] === "is" && call[1] === "saved_until" && call[2] === null));
  await assert.rejects(() => window.StoryBridge.activeModeSessions(client, "other", "owner"), /identify/);
  const failing = { from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; },
    async range() { return { error: new Error("Database unavailable") }; } }) };
  await assert.rejects(() => window.StoryBridge.activeModeSessions(failing, "story", "owner"), /Database unavailable/);
});

test("active Story Master adventures show the first chapter title without player names or descriptions", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  const start = source.indexOf("  function sessionStatusText(row)");
  const end = source.indexOf("  async function openActiveSession(", start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  function makeElement() {
    return {
      children: [], textContent: "", disabled: false, hidden: false,
      classList: { toggle(_name, hidden) { this.hidden = hidden; } },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener(_name, handler) { this.click = handler; },
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  let rows = [
    { id: "one", hero: "Child", concept: "Private concept", chapter: 6, chapter_count: 10,
      started: true, paused: false, generated_story: { chapters: [{ title: "the hidden island" }, { title: "Later" }] } },
    { id: "two", chapter: 0, chapter_count: 10, character_setup: true, generated_story: null },
    { id: "three", chapter: 0, chapter_count: 6, generated_story: null },
    { id: "four", chapter: 0, chapter_count: 6, generated_story: { chapters: [{ title: "  " }] } },
  ];
  let selected = "";
  const actions = [];
  const context = {
    window: {}, document: { createElement: makeElement }, $: element,
    currentSession: { id: "one" }, user: { id: "owner" }, sweepEndedImages() {},
    openActiveSession(id) { actions.push(["open", id]); }, endActiveSession(id) { actions.push(["end", id]); },
    client: { from(table) {
      assert.equal(table, "adventure_sessions");
      return {
        select(value) { selected = value; return this; }, eq() { return this; }, order() { return this; },
        async limit() { return { data: rows }; },
      };
    } },
  };
  vm.runInNewContext(common, context);
  vm.runInNewContext(source.slice(start, end) + "\nthis.load = loadActiveSessions;", context);
  await context.load();
  const items = element("active-session-list").children;
  assert.equal(items[0].children[0].children[0].textContent, "The Hidden Island");
  assert.equal(items[0].children[0].children.length, 2);
  assert.match(items[0].children[0].children[1].textContent, /Chapter 7 of 10 · In progress/);
  assert.equal(items[1].children[0].children[0].textContent, "Adventure awaiting its first chapter");
  assert.match(items[1].children[0].children[1].textContent, /Waiting for characters/);
  assert.equal(items[2].children[0].children[0].textContent, "Story Moment 1");
  assert.equal(items[3].children[0].children[0].textContent, "Untitled adventure");
  assert.equal(items[0].children[1].children[0].disabled, true);
  items[1].children[1].children[0].click();
  items[1].children[1].children[1].click();
  assert.deepEqual(actions, [["open", "two"], ["end", "two"]]);
  assert.doesNotMatch(selected, /hero|concept|participant_count/);
  rows = [];
  await context.load();
  assert.equal(element("active-sessions").classList.hidden, true);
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
  const prompts = [];
  let confirms = 0;
  let navigated = false;
  function element(id) {
    if (!elements.has(id)) elements.set(id, { disabled: false, focus() {} });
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
    current: options.current ? { id: "one", state: { phase: options.phase || "roll" } } : null,
    setBusy(value) { context.busy = value; },
    setAuthenticated() { navigated = true; },
    async startNewSession() { ended.push("one"); context.currentSession = null; return { cleanupNote: "" }; },
    renderDiscussionNotes() {}, forgetSessionTokens() {},
    async cleanupEndedImages() { return ""; },
    setMessage(_id, message) { messages.push(message); },
    showError(error) { messages.push(error.message); }, loadActiveSessions() {},
    async loadList() {},
    async finishGame(id) { ended.push(id); return options.fail !== id; },
    async saveAndClose(switching) { assert.equal(switching, true); context.saved = true; return options.saveSuccess !== false; },
    async confirmGame(_title, message) { confirms++; prompts.push(message); return options.confirm !== false; },
    console: { error() {} },
    window: {
      confirm(message) { confirms++; prompts.push(message); return options.confirm !== false; },
      location: { assign(url) { assert.equal(url, "host.html"); navigated = true; } },
      StoryBridge: {
        async chooseModeSwitch(selected, count, canSave) {
          confirms++; prompts.push(selected === "Story" ? "Story cannot be saved" :
            canSave ? "Save and Switch" : "Save sessions individually first");
          context.canSave = canSave;
          return options.confirm === false ? "stay" : options.decision || "end";
        },
        async activeModeSessions(_client, selected, owner) {
          queries.push([selected, owner]);
          return queries.length === 1 ? sessions : (options.remaining || []);
        },
        toast() {},
      },
    },
  };
  vm.runInNewContext(source.slice(start, end) + "\nthis.run = returnToModes;", context);
  return { context, ended, queries, messages, prompts, get confirms() { return confirms; }, get navigated() { return navigated; } };
}

for (const mode of ["story", "game"]) {
  test(`${mode} return ends only its active sessions after confirmation`, async () => {
    const app = modeSwitcher(mode, { current: true });
    await app.context.run();
    assert.deepEqual(app.ended, ["one", "two"]);
    assert.deepEqual(app.queries, [[mode, "owner"], [mode, "owner"]]);
    assert.equal(app.confirms, 1);
    assert.match(app.prompts[0], mode === "story" ? /cannot be saved/ : /Save sessions individually/);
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

test("Game switch saves an eligible current game, verifies no active games remain and never ends it", async () => {
  const app = modeSwitcher("game", { current: true, sessions: [{ id: "one" }], decision: "save" });
  await app.context.run();
  assert.equal(app.context.canSave, true);
  assert.equal(app.context.saved, true);
  assert.deepEqual(app.ended, []);
  assert.equal(app.navigated, true);
  const failed = modeSwitcher("game", { current: true, sessions: [{ id: "one" }], decision: "save", saveSuccess: false });
  await failed.context.run();
  assert.equal(failed.navigated, false);
});

test("Game switch does not offer saving setup, finished, unopened or multiple games", async () => {
  for (const options of [{ current: true, phase: "setup" }, { current: true, phase: "finished" }, { current: false }]) {
    const app = modeSwitcher("game", { ...options, sessions: [{ id: "one" }], confirm: false });
    await app.context.run();
    assert.equal(app.context.canSave, false);
    assert.equal(app.navigated, false);
  }
  const multiple = modeSwitcher("game", { current: true, confirm: false });
  await multiple.context.run();
  assert.equal(multiple.context.canSave, false);
});
