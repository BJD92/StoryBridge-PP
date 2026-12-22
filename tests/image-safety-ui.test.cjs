const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function imageHarness() {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  const created = [];
  const revoked = [];
  const timers = new Map();
  let nextTimer = 0;
  const classes = () => {
    const values = new Set(["hidden"]);
    return {add: value => values.add(value), remove: value => values.delete(value), contains: value => values.has(value)};
  };
  const feedback = {classList: classes()};
  const message = {textContent: ""};
  const retry = {classList: classes(), onclick: null};
  const container = {classList: classes(), querySelector: selector => ({
    "[data-image-feedback]": feedback, "[data-image-message]": message, "[data-image-retry]": retry
  })[selector]};
  const context = {
    Blob, Promise, console: {error() {}},
    URL: {
      createObjectURL(blob) { created.push(blob); return "blob:" + created.length; },
      revokeObjectURL(url) { revoked.push(url); }
    },
    window: {
      setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, {callback, delay}); return id; },
      clearTimeout(id) { timers.delete(id); }
    },
    document: {getElementById: () => null}
  };
  vm.runInNewContext(source, context);
  const image = {classList: classes(), parentElement: container, removeAttribute() {}};
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = chapter => "a".repeat(64) + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-" + chapter + ".jpg";
  const story = {id: sessionId, generated_story: {chapters: [{image_path: imagePath(1)}, {image_path: imagePath(2)}]}};
  return {show: context.window.StoryBridge.showChapterImage, image, story, feedback, message, retry, timers, created, revoked};
}

test("private images ignore stale responses and release replaced object URLs", async () => {
  const {show, image, story, created, revoked} = imageHarness();
  let release;
  const first = new Promise(resolve => { release = resolve; });
  show(image, story, 0, () => first);
  show(image, story, 1, async () => ({data: new Blob(["new"], {type: "application/octet-stream"}), error: null}));
  await new Promise(setImmediate);
  image.onload();
  release({data: new Blob(["old"], {type: "application/octet-stream"}), error: null});
  await new Promise(setImmediate);
  assert.equal(image.src, "blob:1");
  assert.equal(created.length, 1);
  assert.equal(await created[0].text(), "new");
  show(image, null, 0, () => { throw new Error("Unexpected request"); });
  assert.deepEqual(revoked, ["blob:1"]);
});

test("an image failure retries and recovers without waiting for a chapter change", async () => {
  const {show, image, story, feedback, message, timers} = imageHarness();
  let calls = 0;
  show(image, story, 0, async () => {
    calls += 1;
    return calls === 1 ? {error: new Error("temporary failure")} :
      {data: new Blob(["jpeg"], {type: "application/octet-stream"}), error: null};
  });
  await new Promise(setImmediate);
  assert.match(message.textContent, /retrying/i);
  assert.equal(feedback.classList.contains("hidden"), false);
  assert.equal(timers.size, 1);
  const [id, timer] = timers.entries().next().value;
  timers.delete(id);
  timer.callback();
  await new Promise(setImmediate);
  image.onload();
  assert.equal(calls, 2);
  assert.equal(image.classList.contains("hidden"), false);
  assert.equal(feedback.classList.contains("hidden"), true);
});

test("a chapter change cancels a pending retry for the old picture", async () => {
  const {show, image, story, timers} = imageHarness();
  let oldCalls = 0;
  show(image, story, 0, async () => { oldCalls += 1; return {error: new Error("unavailable")}; });
  await new Promise(setImmediate);
  assert.equal(timers.size, 1);
  show(image, story, 1, async () => ({data: new Blob(["new"], {type: "application/octet-stream"}), error: null}));
  await new Promise(setImmediate);
  image.onload();
  assert.equal(timers.size, 0);
  assert.equal(oldCalls, 1);
});

test("a saved chapter without an image is reported rather than silently showing a placeholder", () => {
  const {show, image, story, feedback, message} = imageHarness();
  show(image, null, 0, () => { throw new Error("Unexpected request"); });
  show(image, {id: story.id, ended: false, generated_story: {chapters: [{}]}}, 0,
    () => { throw new Error("Unexpected request"); });
  assert.equal(feedback.classList.contains("hidden"), false);
  assert.match(message.textContent, /no picture/i);
});

test("failed pictures offer a manual retry after bounded automatic retries", async () => {
  const {show, image, story, message, retry, timers} = imageHarness();
  let calls = 0;
  show(image, story, 0, async () => {
    calls += 1;
    return calls <= 4 ? {error: new Error("unavailable")} :
      {data: new Blob(["jpeg"], {type: "application/octet-stream"}), error: null};
  });
  await new Promise(setImmediate);
  for (const delay of [2000, 4000, 8000]) {
    const [id, timer] = timers.entries().next().value;
    assert.equal(timer.delay, delay);
    timers.delete(id);
    timer.callback();
    await new Promise(setImmediate);
  }
  assert.equal(calls, 4);
  assert.equal(timers.size, 0);
  assert.match(message.textContent, /check your connection/i);
  assert.equal(retry.classList.contains("hidden"), false);
  retry.onclick();
  await new Promise(setImmediate);
  image.onload();
  assert.equal(calls, 5);
  assert.equal(image.classList.contains("hidden"), false);
});

test("returning to the host tab refreshes the active adventure immediately", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8").replace(/\r\n/g, "\n");
  const marker = '  document.addEventListener("visibilitychange", function () {\n    if (!document.hidden) {';
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const end = source.indexOf("\n  });", start);
  let handler;
  let refreshes = 0, presences = 0;
  const document = {hidden: false, title: "", addEventListener(name, callback) { handler = callback; }};
  const context = {document, user: {id: "host"}, currentSession: {id: "adventure"},
    stageBaseTitle: "StoryBridge", pollSession() { refreshes++; }, sendHostPresence() { presences++; }};
  vm.runInNewContext(source.slice(start, end + "\n  });".length), context);
  handler();
  assert.equal(document.title, "StoryBridge");
  assert.equal(refreshes, 1);
  assert.equal(presences, 1);
  document.hidden = true;
  handler();
  assert.equal(refreshes, 1);
  assert.equal(presences, 1);
});

function playerHarness() {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
  const marker = '  $("read-aloud").addEventListener("click", readAloud);';
  assert.ok(source.includes(marker));
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {textContent: "", querySelectorAll: () => [], classList: {toggle() {}}});
    return elements.get(id);
  };
  const calls = [];
  const context = {
    window: {
      location: {search: ""},
      StoryBridge: {canChoose: () => false, canChooseForSlot: () => false, choicesVisible: () => false, activeTurnSlot: () => 0, choiceGateMessage: () => "Normal guidance"}
    },
    document: {getElementById: element}, URLSearchParams
  };
  const script = source.slice(0, source.indexOf(marker)) + `
    render = function () {};
    startLocalTimer = function () {};
    stopLocalTimer = function () {};
    applyParticipantTurn = function (data) { return data; };
    window.testPlayer = {
      setup: function (db, session) { client = db; story = session; token = "token"; connection = "connection"; },
      guidance: updateChoiceGuidance,
      toggle: toggleTimer,
      state: function () { return story; }
    };
  }());`;
  vm.runInNewContext(script, context);
  const session = {id: "session", chapter: 0, started: true, ended: false, paused: true, image_safety_paused: true};
  context.window.testPlayer.setup({rpc: async (name, args) => {
    calls.push({name, args});
    return {data: {...session, paused: false, image_safety_paused: false}, error: null};
  }}, session);
  return {player: context.window.testPlayer, calls, element};
}

test("the player sees the safety pause and explicitly resumes it", async () => {
  const mock = playerHarness();
  mock.player.guidance();
  assert.match(mock.element("child-choice-guidance").textContent, /safety check.*timer is paused/i);
  await mock.player.toggle();
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].name, "child_resume_image_safety_timer");
  assert.equal(mock.player.state().paused, false);
  mock.player.guidance();
  assert.equal(mock.element("child-choice-guidance").textContent, "Normal guidance");
});

test("the host live activity feed reports check-ins, ready taps, choices and safety blocks", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const node = () => ({replaceChildren() {}, appendChild() {}, append() {}, classList: {toggle() {}, add() {}, remove() {}}});
  const context = {
    window: {StoryBridge: {
      chapterChoices: () => ["Follow the fox", "Cross the brook"],
      activeTurnSlot: () => 1,
      hasPendingChallenge: () => false
    }},
    document: {getElementById: node, createElement: node}
  };
  const script = source.slice(0, source.indexOf(marker)) + `
    window.testHost = {
      reset: resetActivity,
      session: trackSessionChanges,
      people: trackParticipantChanges,
      log: function () { return JSON.stringify(activityEntries.map(function (entry) { return entry.text; })); }
    };
  }());`;
  vm.runInNewContext(script, context);
  const host = context.window.testHost;
  const log = () => JSON.parse(host.log());
  host.reset("s1");
  host.people([], [{slot: 0, label: "Mia"}]);
  assert.deepEqual(log(), []);
  host.people([{slot: 0, label: "Mia"}], [{slot: 0, label: "Mia", last_seen_at: "t", ready_at: "t"}]);
  assert.deepEqual(log(), ["Mia pressed Ready.", "Mia joined the adventure."]);
  const before = {id: "s1", chapter: 0, started: true, paused: false, participant_count: 2};
  host.session(before, {...before, chapter: 1, last_choice_index: 1});
  assert.match(log()[0], /Player 2 chose “Cross the brook”\. Chapter 2 is ready\./);
  host.session(before, {...before, paused: true, image_safety_paused: true});
  assert.match(log()[0], /safety check blocked a picture/);
  const count = log().length;
  host.session(before, {...before});
  assert.equal(log().length, count);
});

test("the host resumes a safety pause with the dedicated RPC once", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  const context = {window: {}, document: {getElementById: () => ({})}};
  const script = source.slice(0, source.indexOf(marker)) + `
    showSession = function (value) { currentSession = value; };
    tickLocalTimer = function () {};
    setMessage = function () {};
    window.testHost = {
      setup: function (db, session) { client = db; currentSession = session; },
      toggle: toggleTimer,
      state: function () { return currentSession; }
    };
  }());`;
  vm.runInNewContext(script, context);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const calls = [];
  const session = {id: "session", started: true, ended: false, paused: true, image_safety_paused: true};
  context.window.testHost.setup({rpc: async (name, args) => {
    calls.push({name, args});
    await pending;
    return {data: {...session, paused: false, image_safety_paused: false}, error: null};
  }}, session);
  const first = context.window.testHost.toggle();
  await context.window.testHost.toggle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "parent_resume_image_safety_timer");
  release();
  await first;
  assert.equal(context.window.testHost.state().paused, false);
});
