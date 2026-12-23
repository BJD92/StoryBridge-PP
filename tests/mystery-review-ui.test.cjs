const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function elements() {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, {
        textContent: "", children: [], disabled: false, open: false,
        classList: {
          add: value => classes.add(value),
          remove: value => classes.delete(value),
          contains: value => classes.has(value),
          toggle: (value, force) => {
            if (force === undefined ? !classes.has(value) : force) classes.add(value);
            else classes.delete(value);
          }
        },
        replaceChildren() { this.children = []; },
        appendChild(child) { this.children.push(child); },
        append(...children) { this.children.push(...children); },
        setAttribute() {},
        addEventListener() {},
        removeAttribute(name) { delete this[name]; }
      });
    }
    return nodes.get(id);
  }
  return {node, document: {getElementById: node, createElement: () => node(Symbol())}};
}

function hostHarness({realRefresh = false} = {}) {
  const dom = elements();
  const context = {window: {StoryBridge: {}}, document: dom.document, Blob,
    URL: {createObjectURL: () => "blob:local", revokeObjectURL() {}}};
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    pollSession = async function () { return true; };
    ${realRefresh ? "" : "refreshMysteryReview = async function () {};"}
    setMessage = function () {};
    window.reviewTest = {
      setup: function (db, session, plan, draft) {
        client = db; currentSession = session; mysteryCase = plan; mysteryDraft = draft;
      },
      render: renderMysteryReview, image: loadMysteryImage, decide: decideMysteryDraft, refresh: refreshMysteryReview,
      setError: function (error) { mysteryError = error; }
    };
  }());`, context);
  return {...dom, host: context.window.reviewTest};
}

test("routine private-review refreshes do not flash a loading message and failures remain visible", async () => {
  const {node, host} = hostHarness({realRefresh: true});
  let release, fail = false, calls = 0, gate;
  const db = {rpc: async () => {
    calls++;
    await gate;
    return fail ? {error: {message: "Offline"}} : {data: null};
  }};
  host.setup(db, {id: "session", mystery_mode: true}, null, null);
  gate = new Promise(resolve => { release = resolve; });
  let pending = host.refresh("session");
  assert.equal(node("mystery-review-status").textContent, "Checking the private review...");
  release();
  await pending;
  assert.equal(node("mystery-review-status").textContent, "");
  gate = new Promise(resolve => { release = resolve; });
  pending = host.refresh("session");
  assert.equal(node("mystery-review-status").textContent, "");
  assert.equal(node("mystery-generate-case").disabled, true);
  release();
  await pending;
  fail = true;
  await host.refresh("session");
  assert.match(node("mystery-review-status").textContent, /Couldn't load.*Offline/);
  fail = false;
  await host.refresh("session");
  assert.equal(node("mystery-review-status").textContent, "");
  assert.equal(calls, 8);
});

test("host review requires loaded artwork to publish but allows rejecting a stale draft", async () => {
  const {node, host} = hostHarness();
  const calls = [];
  const db = {
    functions: {invoke: async () => ({data: new Blob(["fictional image"], {type: "application/octet-stream"})})},
    rpc: async (name, args) => { calls.push({name, args}); return {data: {mystery_review_pending: false}}; }
  };
  const plan = {approved: true, stale: false, plan: {title: "Case", premise: "Premise", solution: "Answer",
    roles: [{role: "Engineer", secret: "Secret", clue: "Clue", is_villain: false}]}};
  const draft = {revision: "revision", chapter_number: 1, chapter: {
    title: "Opening", scene: "The story", activity: "Discuss", choices: ["A", "B"]
  }};
  host.setup(db, {id: "session", mystery_mode: true}, plan, draft);
  host.render();
  assert.equal(node("mystery-case-solution").textContent, "Answer");
  assert.equal(node("mystery-approve-draft").disabled, true);
  await host.decide(true);
  assert.equal(calls.length, 0);
  await host.image();
  node("mystery-draft-image").onload();
  assert.equal(node("mystery-approve-draft").disabled, false);
  host.setError("The approved case no longer matches this adventure.");
  host.render();
  assert.equal(node("mystery-approve-draft").disabled, true);
  assert.equal(node("mystery-reject-draft").disabled, false);
  await host.decide(false);
  assert.equal(calls[0].name, "host_decide_story_mystery_draft");
  assert.equal(calls[0].args.p_approve, false);
  assert.equal(calls[0].args.p_revision, "revision");
});

test("player profile shows only returned private details and clears them on end", async () => {
  const dom = elements();
  const context = {window: {}, document: dom.document};
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
  const marker = '  $("read-aloud").addEventListener("click", readAloud);';
  assert.ok(source.includes(marker));
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    window.profileTest = {
      setup: function (db, session) { client = db; story = session; token = "player-token"; connection = "connection"; },
      render: renderMysteryProfile,
      end: function () { story.ended = true; renderMysteryProfile(); }
    };
  }());`, context);
  const calls = [];
  const profile = {role: "Engineer", secret: "My secret", clue: "My clue", is_villain: false,
    roles: [{name: "Alex", role: "Engineer"}, {name: "Sam", role: "Journalist"}]};
  context.window.profileTest.setup({rpc: async (name, args) => {
    calls.push({name, args}); return {data: profile};
  }}, {id: "session", mystery_mode: true, started: true, ended: false});
  context.window.profileTest.render();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0].name, "child_get_story_mystery_profile");
  assert.equal(calls[0].args.p_token, "player-token");
  assert.equal(dom.node("mystery-player-secret").textContent, "My secret");
  assert.equal(dom.node("mystery-player-clue").textContent, "My clue");
  assert.deepEqual(dom.node("mystery-player-roles").children.map(x => x.textContent),
    ["Alex — Engineer", "Sam — Journalist"]);
  context.window.profileTest.end();
  assert.equal(dom.node("mystery-player-secret").textContent, "");
  assert.equal(dom.node("mystery-player-clue").textContent, "");
  assert.equal(dom.node("mystery-player-roles").children.length, 0);
});

test("host choice leaves the current chapter in place while the mystery draft awaits review", async () => {
  const dom = elements();
  const messages = [];
  const context = {window: {}, document: dom.document};
  const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  vm.runInNewContext(common, context);
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    renderDiscussionNotes = function () {};
    updatePreviewGuidance = function () {};
    flushDiscussionNotes = async function () { return true; };
    saveTimer = async function () { return true; };
    pollSession = async function () { currentSession.mystery_review_pending = true; return true; };
    setMessage = function (_id, value) { window.messages.push(value); };
    window.choiceTest = {
      setup: function (db, session) { client = db; currentSession = session; },
      choose: selectPreviewChoice,
      state: function () { return currentSession; }
    };
  }());`, context);
  context.window.messages = messages;
  const session = {id: "session", mystery_mode: true, chapter: 0, chapter_count: 3, started: true,
    ended: false, discussion_complete: true, choice_override: true, remaining_seconds: 300,
    turn_order: [0], turn_position: 0, participant_count: 1, dice_chapters: []};
  context.window.choiceTest.setup({functions: {invoke: async () => ({data: {review_pending: true}})}}, session);
  await context.window.choiceTest.choose(0);
  assert.equal(context.window.choiceTest.state().chapter, 0);
  assert.equal(context.window.choiceTest.state().mystery_review_pending, true);
  assert.match(messages.at(-1), /private review/i);
});

test("group timer controls remain disabled until mystery opening and review are complete", () => {
  const dom = elements();
  const context = {window: {}, document: dom.document};
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    window.readinessTest = function (session, players) {
      currentSession = session; participantStatuses = players; renderParticipantReadiness();
    };
  }());`, context);
  const session = {id: "session", participant_count: 2, started: false, ended: false,
    remaining_seconds: 120, mystery_mode: true, generated_story: null};
  context.window.readinessTest(session, []);
  assert.equal(dom.node("start-early").disabled, true);
  const players = [{label: "Alex", ready_at: "ready"}, {label: "Sam", ready_at: "ready"}];
  context.window.readinessTest({...session, started: true, generated_story: {}, mystery_review_pending: true}, players);
  assert.equal(dom.node("toggle-timer").disabled, true);
  context.window.readinessTest({...session, generated_story: {}, started: true, chapter_generation_id: "generation"}, players);
  assert.equal(dom.node("toggle-timer").disabled, true);
  context.window.readinessTest({...session, mystery_mode: false, generated_story: {}, started: true}, players);
  assert.equal(dom.node("toggle-timer").disabled, false);
});
