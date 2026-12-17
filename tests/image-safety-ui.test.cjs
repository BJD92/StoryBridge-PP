const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("private images ignore stale responses and release replaced object URLs", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  const created = [];
  const revoked = [];
  const context = {
    Blob, Promise, console,
    URL: {
      createObjectURL(blob) { created.push(blob); return "blob:" + created.length; },
      revokeObjectURL(url) { revoked.push(url); }
    },
    window: {}, document: {getElementById: () => null}
  };
  vm.runInNewContext(source, context);
  const classes = () => ({add() {}, remove() {}});
  const image = {classList: classes(), parentElement: {classList: classes()}, removeAttribute() {}};
  const sessionId = "11111111-1111-4111-8111-111111111111";
  const imagePath = chapter => "a".repeat(64) + "/" + sessionId +
    "/22222222-2222-4222-8222-222222222222/chapter-" + chapter + ".jpg";
  const story = {id: sessionId, generated_story: {chapters: [{image_path: imagePath(1)}, {image_path: imagePath(2)}]}};
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const show = context.window.StoryBridge.showChapterImage;
  show(image, story, 0, () => first);
  show(image, story, 1, async () => ({data: new Blob(["new"], {type: "application/octet-stream"}), error: null}));
  await new Promise(setImmediate);
  release({data: new Blob(["old"], {type: "application/octet-stream"}), error: null});
  await new Promise(setImmediate);
  assert.equal(image.src, "blob:1");
  assert.equal(created.length, 1);
  assert.equal(await created[0].text(), "new");
  show(image, null, 0, () => { throw new Error("Unexpected request"); });
  assert.deepEqual(revoked, ["blob:1"]);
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
