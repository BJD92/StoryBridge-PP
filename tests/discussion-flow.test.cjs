const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("new Story adventures use standard challenges while preserving the chosen puzzle source", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const fields = {"concept": "A forest", "story-audience": "children", "story-difficulty": "medium",
    "story-language": "en", "story-tone": "wonder", "challenge-source": "ai",
    "personalized-ending": "no", "character-setup": "no"};
  const context = {
    $: id => {
      assert.ok(Object.hasOwn(fields, id), `Unexpected field ${id}`);
      return {value: fields[id]};
    },
    getChallengeCount: () => 1, getScrambleCount: () => 0, getDiceCount: () => 0,
    pickDiceChapters: () => [], window: {StoryBridge: {estimatedSeconds: () => 1800}},
  };
  vm.runInNewContext(source.slice(source.indexOf("  function storyValues("), source.indexOf("  async function generateStory(")), context);
  const values = context.storyValues(6, 1, [{name: "River", gender: "girl"}]);
  assert.equal(values.teamwork_challenges, false);
  assert.equal(values.challenge_source, "ai");
});

function pacingHarness() {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const start = source.indexOf('  $("duration-target").addEventListener');
  const end = source.indexOf('  $("character-player").addEventListener', start);
  assert.ok(source.includes(marker) && start >= 0 && end > start);
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const tag = html.match(new RegExp(`<input id="${id}"[^>]*>`));
      const value = tag && tag[0].match(/value="([^"]*)"/);
      const options = id === "challenge-source" ?
        [{value: "builtin", textContent: "Built-in puzzles"}, {value: "ai", textContent: "AI-generated puzzles"}, {value: "mixed", textContent: "A mix of both"}] :
        id === "personalized-ending" ?
          [{value: "no", textContent: "Standard ending"}, {value: "yes", textContent: "Personalised ending"}] : [];
      const node = {value: value ? value[1] : options.length ? options[0].value : "", textContent: "", disabled: false, options,
        events: {}, classList: {toggle() {}},
        addEventListener(name, callback) { this.events[name] = callback; }};
      Object.defineProperty(node, "selectedIndex", {get() { return this.options.findIndex(option => option.value === this.value); }});
      elements.set(id, node);
    }
    return elements.get(id);
  }
  const context = {
    window: {confirm: () => true},
    document: {getElementById: element}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    previewDraft = function () {};
    ${source.slice(start, end)}
    window.pacing = {
      update: updateDuration,
      recommend: pacingRecommendation,
      values: storyValues,
      restart: updateAdventure,
      prepareRestart: function () {
        currentSession = {id: "session", chapter_count: 21, participant_count: 1};
        childParticipants = [{slot: 0, label: "River", gender: "girl"}];
        participantStatuses = [];
        imagePaths = function () { return []; };
        renderDiscussionNotes = function () {};
        flushDiscussionNotes = async function () { return true; };
        setMessage = function (_id, message) { window.restartMessage = message; };
        storyValues = function (count) { window.restartCount = count; throw new Error("Stopped before network access"); };
      }
    };
  }());`, context);
  const input = (id, value) => {
    element(id).value = String(value);
    element(id).events.input();
  };
  context.window.pacing.update();
  return {element, input, pacing: context.window.pacing, window: context.window};
}

test("advanced options remain effective when closed and reopen for invalid dice settings", () => {
  const {element, input, pacing} = pacingHarness();
  input("dice-count-input", 3);
  element("challenge-source").value = "ai";
  element("challenge-source").events.change();
  element("personalized-ending").value = "yes";
  element("personalized-ending").events.change();
  element("advanced-story-options").open = false;
  assert.equal(element("advanced-story-summary").textContent, "Dice: 3 · AI-generated puzzles · Personalised ending");
  const values = pacing.values(7, 1, [{name: "River", gender: "girl"}]);
  assert.equal(values.dice_chapters.length, 3);
  assert.equal(values.challenge_source, "ai");
  assert.equal(values.personalized_ending, true);
  assert.equal(element("advanced-story-options").open, false);

  assert.throws(() => pacing.values(3, 1, [{name: "River", gender: "girl"}]), /dice chapters/);
  assert.equal(element("advanced-story-options").open, true);
  element("advanced-story-options").open = false;
  element("dice-count-input").events.invalid();
  assert.equal(element("advanced-story-options").open, true);
});

test("duration planner suggests a close target without changing the existing timer budget or manual settings", () => {
  const {element, input, pacing} = pacingHarness();
  assert.equal(element("chapter-count-input").value, "7");
  assert.equal(element("duration-total").textContent, "~28 min");
  assert.match(element("duration-detail").textContent, /Timed budget: 14 min.*planning allowance: 14 min/);
  assert.equal(element("duration-apply").disabled, true);

  input("duration-target", 32);
  assert.equal(element("chapter-count-input").value, "7");
  assert.equal(element("duration-apply").disabled, false);
  assert.equal(pacing.recommend().chapters, 8);
  element("duration-apply").events.click();
  assert.equal(element("chapter-count-input").value, "8");
  assert.equal(element("duration-total").textContent, "~32 min");
  assert.equal(element("duration-apply").disabled, true);

  input("duration-target", 30);
  input("challenge-count-input", 1);
  input("scramble-count-input", 1);
  input("dice-count-input", 5);
  assert.equal(pacing.recommend().chapters, 7);
  assert.equal(pacing.recommend().seconds, 1800);
  assert.equal(element("chapter-count-input").value, "8");
  element("duration-apply").events.click();
  assert.equal(element("duration-total").textContent, "~30 min");
  assert.match(element("duration-detail").textContent, /Timed budget: 16 min.*planning allowance: 14 min/);
});

test("duration planner respects boundaries, selected counts and invalid input", () => {
  const {element, input, pacing} = pacingHarness();
  input("duration-target", 1);
  input("duration-allowance", 30);
  input("challenge-count-input", 2);
  input("dice-count-input", 5);
  assert.equal(pacing.recommend().chapters, 7);
  assert.equal(pacing.recommend().seconds, 226 * 60);
  input("challenge-count-input", 0);
  input("dice-count-input", 0);
  input("duration-allowance", 0);
  assert.equal(pacing.recommend().chapters, 1);
  input("duration-target", 240);
  assert.equal(pacing.recommend().chapters, 20);
  assert.equal(pacing.recommend().seconds, 40 * 60);
  assert.match(element("duration-suggestion").textContent, /20-chapter maximum/);

  for (const [id, invalid, message] of [
    ["duration-target", "", /target/], ["duration-target", "241", /target/],
    ["duration-target", "1.5", /target/], ["duration-allowance", "", /allowance/],
    ["duration-allowance", "0.25", /allowance/], ["duration-allowance", "31", /allowance/],
    ["challenge-count-input", "-1", /multiple-choice/], ["scramble-count-input", "1.5", /scramble/],
    ["dice-count-input", "-1", /dice/]
  ]) {
    const previous = element(id).value;
    input(id, invalid);
    assert.equal(element("duration-apply").disabled, true, `${id}: ${invalid}`);
    assert.match(element("duration-detail").textContent, message);
    input(id, previous);
  }
  input("chapter-count-input", 2);
  input("dice-count-input", 3);
  assert.match(element("duration-detail").textContent, /dice/);
  assert.equal(element("duration-apply").disabled, false);
  element("duration-apply").events.click();
  assert.equal(Number(element("chapter-count-input").value) >= 5, true);
});

test("new adventure chapter and challenge limits are enforced without silently changing inputs", () => {
  const {element, input, pacing} = pacingHarness();
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  assert.match(html, /<input id="chapter-count-input"[^>]*max="20"/);
  input("chapter-count-input", 20);
  assert.equal(element("challenge-count-input").max, "19");
  assert.equal(element("dice-count-input").max, "18");
  input("challenge-count-input", 19);
  input("dice-count-input", 18);
  assert.equal(pacing.recommend().chapters, 20);
  assert.equal(element("challenge-count-input").value, "19");
  assert.equal(element("dice-count-input").value, "18");
  input("challenge-count-input", 20);
  assert.equal(element("duration-apply").disabled, true);
  assert.match(element("duration-detail").textContent, /between 0 and 19/);
  input("challenge-count-input", 19);
  input("dice-count-input", 19);
  assert.equal(element("duration-apply").disabled, true);
  assert.match(element("duration-detail").textContent, /dice chapters from 0 to 18/);
  input("dice-count-input", 18);
  input("chapter-count-input", 21);
  assert.match(element("duration-detail").textContent, /1 to 20 chapters/);
  assert.equal(element("chapter-count-input").value, "21");
});

test("using a new-adventure suggestion does not change the count when restarting an existing adventure", async () => {
  const {element, input, pacing, window} = pacingHarness();
  input("duration-target", 40);
  element("duration-apply").events.click();
  assert.equal(element("chapter-count-input").value, "10");
  input("duration-target", 32);
  element("duration-apply").events.click();
  assert.equal(element("chapter-count-input").value, "8");
  pacing.prepareRestart();
  await pacing.restart();
  assert.equal(window.restartCount, 21);
  assert.match(window.restartMessage, /Stopped before network access/);
});

function guidanceHarness(initial = null) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const start = source.indexOf("  function renderStoryTwist()");
  const end = source.indexOf("  function discussionKey(", start);
  assert.ok(start >= 0 && end > start);
  const nodes = new Map(), calls = [];
  let saved = initial, failSave = false, acceptReplace = true;
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {value: "", textContent: "", disabled: false,
      classList: {toggle() {}}, focus() {}});
    return nodes.get(id);
  };
  const context = {
    $: node,
    currentSession: {id: "adventure", chapter: 0, started: true, ended: false, chapter_count: 3},
    twistChapter: null, twistCandidate: "", twistApplied: "", twistStatus: "", twistBusy: false,
    twistLoaded: false, twistLoadFailed: false, twistDirty: false, twistVersion: 0, twistSaveUncertain: false,
    choiceBusy: false, childToken: "test-token",
    window: {confirm: () => acceptReplace, StoryBridge: {chapterCount: story => story.chapter_count,
      chapterGenerating: story => Boolean(story.generating), edgeErrorMessage: async () => "Offline"}},
    client: {
      async rpc(name, args) {
        calls.push({name, args});
        if (name === "parent_get_story_twist") return {data: {chapter: args.p_chapter, suggestion: saved}};
        if (name !== "parent_set_story_twist") throw new Error("Unexpected RPC: " + name);
        saved = args.p_suggestion;
        if (failSave) return {error: {message: "Offline"}};
        return {data: {chapter: args.p_chapter, applied: Boolean(saved), suggestion: saved}};
      },
      functions: {async invoke(name, args) {
        calls.push({name, args});
        return {data: {chapter: context.currentSession.chapter, suggestion: "A friendly fox appears"}};
      }}
    }
  };
  vm.runInNewContext(source.slice(start, end), context);
  return {context, node, calls, saved: () => saved,
    failSave: value => { failSave = value; }, acceptReplace: value => { acceptReplace = value; }};
}

test("custom next-chapter guidance saves, reloads and clears without requesting AI", async () => {
  const mock = guidanceHarness("An earlier twist");
  const {context, node, calls} = mock;
  context.renderStoryTwist();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(node("story-instruction").value, "An earlier twist");
  node("story-instruction").value = "  A friendly dragon helps  ";
  context.editStoryInstruction();
  assert.match(node("story-twist-status").textContent, /not been saved/i);
  await context.setStoryTwist(node("story-instruction").value);
  assert.equal(mock.saved(), "A friendly dragon helps");
  assert.equal(node("story-instruction").value, "A friendly dragon helps");
  assert.equal(calls.filter(call => call.name === "story-ai").length, 0);
  context.twistChapter = null;
  context.renderStoryTwist();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(node("story-instruction").value, "A friendly dragon helps");
  node("story-instruction").value = "A new unsaved idea";
  context.editStoryInstruction();
  await context.setStoryTwist(null);
  assert.equal(mock.saved(), null);
  assert.equal(node("story-instruction").value, "A new unsaved idea");
  assert.match(node("story-twist-status").textContent, /draft has not been saved/i);
});

test("AI suggestions are editable drafts and do not silently replace unsaved work", async () => {
  const mock = guidanceHarness();
  const {context, node} = mock;
  context.renderStoryTwist();
  await new Promise(resolve => setImmediate(resolve));
  node("story-instruction").value = "My own idea";
  context.editStoryInstruction();
  await context.suggestStoryTwist();
  assert.equal(node("story-instruction").value, "My own idea");
  assert.equal(mock.saved(), null);
  mock.acceptReplace(false);
  context.editStorySuggestion();
  assert.equal(node("story-instruction").value, "My own idea");
  mock.acceptReplace(true);
  context.editStorySuggestion();
  assert.equal(node("story-instruction").value, "A friendly fox appears");
  node("story-instruction").value += " beside the bridge";
  context.editStoryInstruction();
  await context.setStoryTwist(node("story-instruction").value);
  assert.equal(mock.saved(), "A friendly fox appears beside the bridge");
});

test("an uncertain save must be checked and keeps the unsaved draft", async () => {
  const mock = guidanceHarness("Previously saved");
  const {context, node} = mock;
  context.renderStoryTwist();
  await new Promise(resolve => setImmediate(resolve));
  node("story-instruction").value = "New idea";
  context.editStoryInstruction();
  mock.failSave(true);
  await context.setStoryTwist(node("story-instruction").value);
  assert.equal(context.twistSaveUncertain, true);
  assert.equal(node("save-story-instruction").disabled, true);
  assert.match(node("story-twist-status").textContent, /may have succeeded/i);
  mock.failSave(false);
  await context.loadStoryTwist();
  assert.equal(context.twistSaveUncertain, false);
  assert.equal(node("story-instruction").value, "New idea");
  assert.equal(context.twistApplied, "New idea");
});

test("next-chapter guidance cannot be edited during generation or Mystery review", async () => {
  const mock = guidanceHarness("Saved");
  const {context, node, calls} = mock;
  context.renderStoryTwist();
  await new Promise(resolve => setImmediate(resolve));
  const count = calls.length;
  for (const field of ["generating", "mystery_review_pending"]) {
    context.currentSession[field] = true;
    context.twistStatus = "";
    context.renderStoryTwist();
    assert.equal(node("story-instruction").disabled, true);
    await context.setStoryTwist("Changed");
    assert.equal(calls.length, count);
    context.currentSession[field] = false;
  }
});

test("a late guidance lookup cannot overwrite the next chapter's editor", async () => {
  const {context, node} = guidanceHarness();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  context.client.rpc = async (_name, args) => args.p_chapter === 0 ?
    pending : {data: {chapter: 1, suggestion: "New chapter idea"}};
  context.renderStoryTwist();
  context.currentSession.chapter = 1;
  context.renderStoryTwist();
  release({data: {chapter: 0, suggestion: "Old chapter idea"}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(node("story-instruction").value, "New chapter idea");
  assert.equal(context.twistApplied, "New chapter idea");
});

test("host choices wait for an unsaved or uncertain guidance change", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const start = source.indexOf("  async function selectPreviewChoice(");
  const end = source.indexOf("  async function ", start + 20);
  assert.ok(start >= 0 && end > start);
  const messages = [];
  const context = {
    currentSession: {}, choiceBusy: false, endingSession: false, timerAtZeroSync: false,
    twistDirty: false, twistBusy: false, twistSaveUncertain: false,
    setMessage: (_id, value) => messages.push(value),
    window: {StoryBridge: {activeTurnSlot: () => 0, canChooseForSlot: () => true}}
  };
  vm.runInNewContext(source.slice(start, end), context);
  for (const field of ["twistDirty", "twistBusy", "twistSaveUncertain"]) {
    context[field] = true;
    await context.selectPreviewChoice(0);
    context[field] = false;
  }
  assert.equal(messages.length, 3);
  assert.ok(messages.every(message => /before choosing/i.test(message)));
});

function harness(options = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  const messages = [];
  const calls = [];
  const context = {
    window: {},
    document: {getElementById: () => ({})}
  };
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    previewDraft = function () {};
    tickLocalTimer = function () {};
    showSession = function (value) { currentSession = value; };
    setMessage = function (id, value) { if (value) window.messages.push(value); };
    flushDiscussionNotes = async function () { return window.notesSaved; };
    window.testHost = {
      setup: function (db, session) { client = db; currentSession = session; },
      replace: function (session) { currentSession = session; },
      continue: completeDiscussion,
      state: function () { return currentSession; }
    };
  }());`, context);
  context.window.messages = messages;
  context.window.notesSaved = options.notesSaved !== false;
  const session = {id: "session", chapter: 2, started: true, ended: false, discussion_complete: false};
  context.window.testHost.setup({rpc: async (name, args) => {
    calls.push({name, args});
    if (options.wait) await options.wait;
    if (options.error) return {error: {message: "Network unavailable"}};
    return {data: {...session, discussion_complete: true}, error: null};
  }}, session);
  return {host: context.window.testHost, calls, messages};
}

test("the host completes the current discussion only once", async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const mock = harness({wait});
  const first = mock.host.continue();
  await new Promise(resolve => setImmediate(resolve));
  await mock.host.continue();
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].name, "parent_complete_discussion");
  assert.equal(mock.calls[0].args.p_session_id, "session");
  assert.equal(mock.calls[0].args.p_expected_chapter, 2);
  release();
  await first;
  assert.equal(mock.host.state().discussion_complete, true);
});

test("failed note saves or server errors keep discussion open and show an error", async () => {
  const unsaved = harness({notesSaved: false});
  await unsaved.host.continue();
  assert.equal(unsaved.calls.length, 0);
  assert.equal(unsaved.host.state().discussion_complete, false);
  assert.match(unsaved.messages.join(" "), /save the discussion notes/i);
  const failed = harness({error: true});
  await failed.host.continue();
  assert.equal(failed.host.state().discussion_complete, false);
  assert.match(failed.messages.join(" "), /network unavailable/i);
});

test("a late discussion response cannot replace a different chapter or session", async () => {
  for (const replacement of [
    {id: "session", chapter: 3},
    {id: "another-session", chapter: 2}
  ]) {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const mock = harness({wait});
    const pending = mock.host.continue();
    await new Promise(resolve => setImmediate(resolve));
    mock.host.replace(replacement);
    release();
    await pending;
    assert.equal(mock.host.state(), replacement);
  }
});

test("the host can choose or roll for the active player without a saved player token", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const calls = [], messages = [];
  const context = {window: {}, document: {getElementById: () => ({})}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    renderDiscussionNotes = function () {};
    updatePreviewGuidance = function () {};
    flushDiscussionNotes = async function () { return true; };
    saveTimer = async function () { return true; };
    showSession = function (value) { currentSession = value; };
    tickLocalTimer = function () {};
    setMessage = function (_id, value) { window.messages.push(value); };
    window.testChoice = {
      setup: function (db, session) { client = db; currentSession = session; childToken = ""; childParticipants = []; },
      choose: selectPreviewChoice
    };
  }());`, context);
  context.window.messages = messages;
  const session = {id: "session", chapter: 0, chapter_count: 3, started: true, ended: false,
    discussion_complete: true, choice_override: true, remaining_seconds: 300, turn_order: [1, 0],
    turn_position: 0, participant_count: 2, is_my_turn: false, dice_chapters: []};
  const client = {functions: {async invoke(_name, request) {
    calls.push(request.body);
    return {data: {...session, chapter: 1}, error: null};
  }}};
  context.window.testChoice.setup(client, session);
  await context.window.testChoice.choose(1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {action: "advance", session_id: "session",
    participant_slot: 1, as_game_master: true, expected_chapter: 0, choice_index: 1});
  context.window.testChoice.setup(client, {...session, dice_chapters: [0]});
  await context.window.testChoice.choose(-1);
  assert.equal(calls[1].roll, true);
  assert.equal(calls[1].participant_slot, 1);
  context.window.testChoice.setup(client, {...session, challenge: {id: "pending"}, challenge_solved: false});
  await context.window.testChoice.choose(0);
  context.window.testChoice.setup(client, {...session, discussion_complete: false});
  await context.window.testChoice.choose(0);
  assert.equal(calls.length, 2);
});

test("host preview enables the active player's unlocked choices and keeps locked choices disabled", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const buttons = Array.from({length: 2}, () => ({dataset: {}, classList: {toggle() {}}}));
  const elements = {
    "preview-guidance": {textContent: ""},
    "preview-choices": {classList: {toggle() {}}, querySelectorAll: () => buttons},
  };
  const context = {window: {}, document: {getElementById: id => elements[id] || {}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    renderStageTracker = function () {};
    participantStatuses = [{slot: 1, label: "Pip"}];
    window.showGuidance = updatePreviewGuidance;
  }());`, context);
  const story = {chapter: 0, chapter_count: 3, started: true, ended: false, discussion_complete: true,
    choice_override: true, remaining_seconds: 300, turn_order: [1, 0], turn_position: 0, participant_count: 2,
    is_my_turn: false, dice_chapters: [], generated_story: {chapters: [{choices: ["Left", "Right"]}]}};
  context.window.showGuidance(story);
  assert.match(elements["preview-guidance"].textContent, /choose on behalf of Pip/i);
  assert.ok(buttons.every(button => !button.disabled));
  context.window.showGuidance({...story, choice_override: false, choice_unlock_remaining: 100});
  assert.ok(buttons.every(button => button.disabled));
});

test("host stage updates retain unchanged steps and recover from a failed rebuild", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const elements = new Map();
  function makeElement() {
    return {
      dataset: {}, children: [], attributes: {}, textContent: "",
      setAttribute(name, value) { this.attributes[name] = value; },
      replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); }
    };
  }
  const element = id => {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  };
  const stage = {tone: "active", title: "Discuss", detail: "Before choosing", chapter: 1,
    key: "discussion", current: 0, notify: false, steps: [{label: "Discuss"}, {label: "Choose"}]};
  const context = {
    window: {StoryBridge: {adventureStage: () => stage}},
    document: {getElementById: element, createElement: makeElement}
  };
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    window.renderStage = renderStageTracker;
  }());`, context);
  const story = {id: "adventure", participant_count: 1};
  context.window.renderStage(story);
  const list = element("stage-steps"), first = list.children[0];
  stage.detail = "Updated timer";
  context.window.renderStage(story);
  assert.equal(list.children[0], first);
  assert.equal(element("stage-detail").textContent, "Updated timer");
  assert.equal(first.attributes["aria-current"], "step");
  stage.current = 1;
  const append = list.appendChild;
  list.appendChild = function () { throw new Error("Render failed"); };
  assert.throws(() => context.window.renderStage(story), /Render failed/);
  list.appendChild = append;
  context.window.renderStage(story);
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].className, "done");
  assert.equal(list.children[1].attributes["aria-current"], "step");
  stage.steps[1].label = "Answer";
  context.window.renderStage(story);
  assert.equal(list.children[1].textContent, "Answer");
});

test("the Story Master next step follows private preparation and player readiness", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8"), context = {};
  vm.runInNewContext(source.slice(source.indexOf("  function hostPreparationStage("),
    source.indexOf("  function renderStageTracker(")), context);
  const stage = {key:"start", title:"Ready", detail:"Start timer", steps:[], current:-1};
  const story = {story_plan_required:true, generated_story:null, participant_count:2};
  const options = {charactersReady:true, planLoaded:true, planBusy:false, planDirty:false,
    plan:null, players:[], mysteryLoaded:true};
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-generate");
  options.plan = {approved:false,stale:false};
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-review");
  options.planDirty = true;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-save");
  options.planDirty = false; options.plan.approved = true;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-opening");
  options.planBusy = true;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-wait");
  options.planBusy = false; story.character_setup = true; options.charactersReady = false;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-characters");
  options.readinessError = "offline";
  assert.equal(context.hostPreparationStage(story,stage,options).key,"plan-check-players");
  story.character_setup = false; story.story_plan_required = false; story.mystery_mode = true;
  options.mysteryCase = null; options.readinessError = "";
  assert.equal(context.hostPreparationStage(story,stage,options).key,"mystery-case");
  options.mysteryCase = {approved:false};
  assert.equal(context.hostPreparationStage(story,stage,options).key,"mystery-approve");
  options.mysteryCase.approved = true;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"mystery-opening");
  options.mysteryDraft = {};
  assert.equal(context.hostPreparationStage(story,stage,options).key,"mystery-draft");
  story.mystery_mode = false; story.generated_story = {}; story.started = false;
  options.players = [{ready_at:"now"},{ready_at:null}];
  assert.equal(context.hostPreparationStage(story,stage,options).key,"players-ready");
  options.players[1].ready_at = "now";
  assert.equal(context.hostPreparationStage(story,stage,options).key,"start");
  story.ended = true; story.ended_by_parent = true;
  assert.equal(context.hostPreparationStage(story,stage,options).key,"ended-by-host");
});

test("restarting an adventure requires confirmation before saving notes or changing the story", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {disabled: false, classList: {toggle() {}}});
    return elements.get(id);
  };
  const calls = [];
  const context = {
    window: {StoryBridge:{chapterGenerating:() => false}, confirm: message => { calls.push(message); return false; }},
    document: {getElementById: element}
  };
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    renderDiscussionNotes = function () {};
    setMessage = function () {};
    flushDiscussionNotes = async function () { window.flushes++; return false; };
    currentSession = {id: "session", ended_by_parent: false};
    window.restart = updateAdventure;
  }());`, context);
  context.window.flushes = 0;
  await context.window.restart();
  assert.match(calls[0], /restart.*cleared/i);
  assert.equal(context.window.flushes, 0);
  assert.equal(element("update-session").disabled, false);
  context.window.confirm = () => true;
  await context.window.restart();
  assert.equal(context.window.flushes, 1);
});

function playerHarness() {
  const elements = new Map();
  function makeElement() {
    const classes = new Set();
    const attributes = {};
    const node = {
      id: "", style: {}, dataset: {}, children: [], textContent: "", title: "", events: {},
      playCalls: 0, pauseCalls: 0,
      play() { this.playCalls++; return Promise.resolve(); },
      pause() { this.pauseCalls++; },
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
        contains: name => classes.has(name)
      },
      setAttribute(name, value) { attributes[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
      removeAttribute(name) { delete attributes[name]; },
      addEventListener(name, callback) { this.events[name] = callback; },
      replaceChildren(...children) { this.children = children; },
      reset() { this.wasReset = true; },
      appendChild(child) { this.children.push(child); },
      append(...children) { this.children.push(...children); },
      querySelectorAll() { return this.children; },
      querySelector() { return null; }
    };
    node.parentElement = {
      classList: {add() {}, remove() {}},
      querySelector() { return {classList: {add() {}, remove() {}}, textContent: ""}; }
    };
    return node;
  }
  const element = id => {
    if (!elements.has(id)) {
      const node = makeElement();
      node.id = id;
      elements.set(id, node);
    }
    return elements.get(id);
  };
  const context = {
    window: {location: {search: ""}, setTimeout, clearTimeout},
    document: {
      getElementById: element, createElement: makeElement,
      body: makeElement(), querySelector: () => makeElement()
    },
    URLSearchParams,
    URL,
    Blob,
    setTimeout,
    clearTimeout
  };
  const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
  vm.runInNewContext(common, context);
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
  const marker = '  $("read-aloud").addEventListener("click", readAloud);';
  assert.ok(source.includes(marker));
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    window.testPlayer = {
      show: function (value) { story = value; render(); },
      setStory: function (value) { story = value; },
      setClient: function (value) { client = value; token = "a".repeat(64); connection = "b".repeat(64); },
      renderChallenge: renderChallenge,
      setBusy: function (value) { busy = value; },
      setAnswerHandler: function (handler) { answerChallenge = handler; },
      buildFeedbackRow: buildFeedbackRow,
      speak: speak,
      stopSpeechPlayback: stopSpeechPlayback,
      readAloud: readAloud,
      restartReadAloud: restartReadAloud,
      recap: renderRecap,
      readRecap: readRecapAloud,
      captureSpeech: function () { speak = function (text) { window.recapSpeech = text; }; }
    };
  }());`, context);
  return {player: context.window.testPlayer, element, window: context.window, context};
}

test("the player sees and hears the current AI recap without later chapters", () => {
  const {player, element, window} = playerHarness();
  player.setStory({chapter: 1, story_language: "en", generated_story: {chapters: [
    {title: "Start", scene: "The story began.", choices: ["Cross", "Wait"]},
    {title: "Bridge", scene: "The bridge opened.", recap: "The group found the bridge and chose to cross."},
    {title: "Future", scene: "A secret appears.", recap: "Future spoiler."}
  ]}});
  player.recap(1);
  assert.equal(element("recap-list").children.length, 1);
  assert.equal(element("recap-list").children[0].textContent, "The group found the bridge and chose to cross.");
  assert.match(element("recap-note").textContent, /may contain mistakes/i);
  player.captureSpeech();
  player.readRecap();
  assert.equal(window.recapSpeech, "The story so far. The group found the bridge and chose to cross.");
});

test("bilingual recaps display both languages but narrate only the story language", () => {
  const {player, element, window} = playerHarness();
  player.setStory({chapter: 1, story_language: "fr", generated_story: {chapters: [
    {title: "Début", scene: "Mia voit un pont.", choices: ["Traverser", "Attendre"]},
    {title: "Suite", scene: "Mia avance.", recap: "Mia a choisi le pont.",
      english: {recap: "Mia chose the bridge."}}
  ]}});
  player.recap(1);
  const recap = element("recap-list").children[0];
  assert.equal(recap.children[0].textContent, "Mia a choisi le pont.");
  assert.equal(recap.children[1].textContent, "Mia chose the bridge.");
  player.captureSpeech();
  player.readRecap();
  assert.equal(window.recapSpeech, "Mia a choisi le pont.");
});

test("older adventures show published scene excerpts and confirmed choices when no AI recap exists", () => {
  const {player, element, window} = playerHarness();
  player.setStory({chapter: 2, story_language: "en", generated_story: {
    chapters: [{title: "Start", scene: "Mia found a bridge. She looked closer.", choices: ["Cross", "Wait"]},
      {title: "River", scene: "Mia crossed safely.", choices: ["Rest", "Go"]},
      {title: "Current", scene: "Mia listens."}],
    choice_history: [{chapter: 0, choice_index: 0, choice_text: "Cross"},
      {chapter: 1, choice_index: 1, choice_text: "Different text"}]
  }});
  player.recap(2);
  const items = element("recap-list").children;
  assert.equal(items.length, 2);
  assert.match(element("recap-note").textContent, /AI recap unavailable/i);
  assert.equal(items[0].children[2].textContent, " Choice: Cross");
  assert.equal(items[1].children.length, 2);
  player.captureSpeech();
  player.readRecap();
  assert.match(window.recapSpeech, /Cross/);
  assert.doesNotMatch(window.recapSpeech, /Different text|Mia listens/);
});

test("challenge updates retain answer buttons and refresh their content and availability", () => {
  const {player, element} = playerHarness();
  const story = {id: "adventure", chapter: 1, started: true, ended: false, discussion_complete: true,
    challenge_solved: false, is_my_turn: true, story_language: "en",
    challenge: {id: "challenge", question: "Choose", options: ["One", "Two", "Three"]}};
  let answer = null;
  player.setStory(story);
  player.setAnswerHandler(index => { answer = index; });
  player.renderChallenge();
  const options = element("child-challenge-options"), first = options.children[0];
  player.renderChallenge();
  assert.equal(options.children[0], first);
  player.setBusy(true);
  player.renderChallenge();
  assert.equal(options.children[0], first);
  assert.ok(options.children.every(button => button.disabled));
  player.setBusy(false);
  story.is_my_turn = false;
  player.renderChallenge();
  assert.ok(options.children.every(button => button.disabled));
  story.is_my_turn = true;
  player.renderChallenge();
  assert.ok(options.children.every(button => !button.disabled));
  options.children[2].events.click();
  assert.equal(answer, 2);
  story.challenge.options[0] = "Changed";
  player.renderChallenge();
  assert.notEqual(options.children[0], first);
  assert.equal(options.children[0].textContent, "Changed");
  const changed = options.children[0];
  story.story_language = "fr";
  story.challenge.english = {options: ["First", "Second", "Third"]};
  player.renderChallenge();
  assert.notEqual(options.children[0], changed);
  assert.equal(options.children[0].children[1].textContent, "First");
  story.challenge.status = "pending";
  player.renderChallenge();
  assert.equal(options.children.length, 0);
  story.challenge.status = "ready";
  player.renderChallenge();
  assert.equal(options.children.length, 3);
  story.challenge.options = ["Invalid"];
  player.renderChallenge();
  assert.equal(options.children.length, 0);
  story.challenge.options = ["Changed", "Two", "Three"];
  player.renderChallenge();
  assert.equal(options.children.length, 3);
  story.challenge.status = "skipped";
  player.renderChallenge();
  assert.equal(options.children.length, 0);
});

test("challenge options retry after a failed rebuild", () => {
  const {player, element} = playerHarness();
  const story = {id: "adventure", chapter: 1, started: true, ended: false, discussion_complete: true,
    story_language: "en", challenge: {id: "challenge", question: "Choose", options: ["One", "Two", "Three"]}};
  player.setStory(story);
  player.renderChallenge();
  const options = element("child-challenge-options");
  const append = options.appendChild;
  let count = 0;
  options.appendChild = function (child) {
    if (++count === 2) throw new Error("Render failed");
    append.call(this, child);
  };
  story.challenge.options[0] = "Changed";
  assert.throws(() => player.renderChallenge(), /Render failed/);
  options.appendChild = append;
  player.renderChallenge();
  assert.equal(options.children.length, 3);
  assert.equal(options.children[0].textContent, "Changed");
});

test("the player page keeps adventure ratings but has no website review or feedback forms", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "player.html"), "utf8");
  assert.doesNotMatch(html, /id="player-(?:review|feedback)-form"/);
  const {player} = playerHarness();
  player.setStory({id: "adventure", audience: "children"});
  const row = player.buildFeedbackRow(false);
  assert.equal(row.children[1].getAttribute("aria-label"), "I liked it");
  assert.equal(row.children[2].getAttribute("aria-label"), "Not for me");
});

function fakeSpeechTimers(window) {
  const timers = new Map();
  let nextId = 0;
  window.setTimeout = (callback, delay) => {
    const id = ++nextId;
    timers.set(id, {callback, delay});
    return id;
  };
  window.clearTimeout = id => timers.delete(id);
  return {
    run(delay) {
      const entry = [...timers.entries()].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, `Expected a ${delay}ms timer`);
      timers.delete(entry[0]);
      entry[1].callback();
    },
    has(delay) { return [...timers.values()].some(timer => timer.delay === delay); }
  };
}

test("te reo Māori read-aloud uses a matching device voice when installed", () => {
  const {player, window, context} = playerHarness();
  player.setStory({story_language: "mi"});
  let message = "";
  let spoken = null;
  const voice = {lang: "mi-NZ"};
  window.StoryBridge.toast = text => { message = text; };
  window.speechSynthesis = {getVoices: () => [voice], cancel() {}, speak: value => { spoken = value; }};
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  player.speak("Kia ora");
  assert.equal(message, "");
  assert.equal(spoken.lang, "mi-NZ");
  assert.equal(spoken.voice, voice);
  assert.equal(spoken.rate, 0.8);
});

test("a device voice error falls back to cloud narration", async () => {
  const {player, window, context} = playerHarness();
  player.setStory({story_language: "fr"});
  const messages = [];
  window.StoryBridge.toast = text => { messages.push(text); };
  let utterance;
  window.speechSynthesis = {
    getVoices: () => [{lang: "fr-FR"}],
    cancel() {},
    speak(value) { utterance = value; }
  };
  window.RTCPeerConnection = function () {
    this.iceGatheringState = "complete";
    this.addTransceiver = () => {};
    this.createDataChannel = () => ({send() {}, close() {}});
    this.createOffer = async () => ({type: "offer", sdp: "v=0\r\no=- test"});
    this.setLocalDescription = async offer => { this.localDescription = offer; };
    this.setRemoteDescription = async answer => { this.remoteDescription = answer; };
    this.close = () => {};
  };
  window.MediaStream = function () {};
  let invocation;
  player.setClient({functions: {invoke: async (_name, options) => {
    invocation = options;
    return {data: {sdp: "v=0\r\no=- answer"}, error: null};
  }}});
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  player.speak("Bonjour, Mia.");
  utterance.onerror({error: "interrupted"});
  assert.equal(messages.length, 0);
  assert.equal(invocation, undefined);
  player.speak("Bonjour, Mia.");
  utterance.onerror({error: "voice-unavailable"});
  for (let attempt = 0; attempt < 10 && !invocation; attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(invocation.body.action, "narration_session");
  assert.equal(invocation.body.text, "Bonjour, Mia.");
  player.stopSpeechPlayback();
});

test("missing language voices use the authenticated cloud narration session", async () => {
  const {player, window, context, element} = playerHarness();
  player.setStory({story_language: "fr"});
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = {getVoices: () => [{lang: "en-US"}], cancel() {}, speak() {}};
  window.RTCPeerConnection = function () {
    this.iceGatheringState = "complete";
    this.addTransceiver = () => {};
    this.createDataChannel = () => ({send() {}, close() {}});
    this.createOffer = async () => ({type: "offer", sdp: "v=0\r\no=- test"});
    this.setLocalDescription = async offer => { this.localDescription = offer; };
    this.setRemoteDescription = async answer => { this.remoteDescription = answer; };
    this.close = () => {};
  };
  window.MediaStream = function () {};
  let invocation;
  player.setClient({functions: {invoke: async (name, options) => {
    invocation = {name, options};
    return {data: {sdp: "v=0\r\no=- answer"}, error: null};
  }}});
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  element("read-aloud").textContent = "🔊 Read to me";
  player.speak("Bonjour, Mia.", element("read-aloud"));
  for (let attempt = 0; attempt < 10 && !invocation; attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(invocation.name, "story-ai");
  assert.equal(invocation.options.body.action, "narration_session");
  assert.equal(invocation.options.body.token, "a".repeat(64));
  assert.equal(invocation.options.body.connection, "b".repeat(64));
  assert.equal(invocation.options.body.text, "Bonjour, Mia.");
  player.stopSpeechPlayback();
});

test("cloud narration sends the gathered offer and cancels cleanly while gathering", async () => {
  for (const cancel of [false, true]) {
    const {player, window} = playerHarness();
    player.setStory({story_language: "mi"});
    window.StoryBridge.toast = () => {};
    window.speechSynthesis = {getVoices: () => [], cancel() {}};
    let peer;
    let listener;
    let invocation;
    window.RTCPeerConnection = function () {
      peer = this;
      this.iceGatheringState = "gathering";
      this.addTransceiver = () => {};
      this.createDataChannel = () => ({send() {}, close() {}});
      this.createOffer = async () => ({type: "offer", sdp: "v=0\r\n"});
      this.setLocalDescription = async offer => { this.localDescription = offer; };
      this.setRemoteDescription = async answer => { this.remoteDescription = answer; };
      this.addEventListener = (_name, callback) => { listener = callback; };
      this.removeEventListener = (_name, callback) => { if (listener === callback) listener = null; };
      this.close = () => {};
    };
    window.MediaStream = function () {};
    player.setClient({functions: {invoke: async (_name, options) => {
      invocation = options;
      return {data: {sdp: "v=0\r\no=- answer"}, error: null};
    }}});
    player.speak("Kia ora.");
    for (let attempt = 0; attempt < 10 && !listener; attempt++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(listener);
    assert.equal(invocation, undefined);
    if (cancel) {
      player.stopSpeechPlayback();
      assert.equal(listener, null);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(invocation, undefined);
    } else {
      peer.localDescription = {type: "offer", sdp: "v=0\r\na=candidate:completed\r\n"};
      peer.iceGatheringState = "complete";
      listener();
      for (let attempt = 0; attempt < 10 && !invocation; attempt++) {
        await new Promise(resolve => setImmediate(resolve));
      }
      assert.equal(invocation.body.sdp, "v=0\r\na=candidate:completed\r\n");
      assert.equal(listener, null);
      player.stopSpeechPlayback();
    }
  }
});

test("browser autoplay restrictions keep cloud narration resumable", async () => {
  const {player, window, element, context} = playerHarness();
  const timers = fakeSpeechTimers(window);
  player.setStory({story_language: "fr"});
  const messages = [];
  window.StoryBridge.toast = text => { messages.push(text); };
  window.speechSynthesis = {getVoices: () => [], cancel() {}};
  let peer;
  window.RTCPeerConnection = function () {
    peer = this;
    this.iceGatheringState = "complete";
    this.channel = {send() {}, close() {}};
    this.addTransceiver = () => {};
    this.createDataChannel = () => this.channel;
    this.createOffer = async () => ({type: "offer", sdp: "v=0\r\no=- test"});
    this.setLocalDescription = async offer => { this.localDescription = offer; };
    this.setRemoteDescription = async answer => {
      this.remoteDescription = answer;
      this.ontrack({streams: [{}], track: {}});
    };
    this.close = () => {};
  };
  window.MediaStream = function () {};
  window.MediaRecorder = function () {
    this.state = "inactive";
    this.mimeType = "audio/webm";
    this.start = () => { this.state = "recording"; };
    this.stop = () => {
      this.state = "inactive";
      this.ondataavailable({data: new Blob(["spoken audio"])});
      this.onstop();
    };
  };
  let audio;
  let playAttempts = 0;
  const createElement = context.document.createElement;
  context.document.createElement = function (name) {
    audio = createElement(name);
    if (name === "audio") {
      audio.play = function () {
        playAttempts++;
        return playAttempts === 1 ?
          Promise.reject(Object.assign(new Error("Playback requires a user gesture"), {name: "NotAllowedError"})) :
          Promise.resolve();
      };
    }
    return audio;
  };
  player.setClient({functions: {invoke: async () => ({data: {sdp: "v=0\r\no=- answer"}, error: null})}});
  const control = element("read-aloud");
  control.textContent = "🔊 Read to me";
  player.speak("Bonjour, Mia.", control);
  for (let attempt = 0; attempt < 10 && (!peer || !peer.remoteDescription); attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(control.textContent, "▶  Resume reading");
  assert.match(messages.join(" "), /Tap Resume reading/);
  peer.channel.onmessage({data: JSON.stringify({type: "response.done", response: {status: "completed"}})});
  peer.channel.onmessage({data: JSON.stringify({type: "output_audio_buffer.stopped"})});
  timers.run(1500);
  assert.equal(control.textContent, "▶  Resume reading");
  player.speak("Bonjour, Mia.", control);
  assert.equal(playAttempts, 2);
  assert.match(audio.src, /^blob:/);
  assert.equal(control.textContent, "Ⅱ  Pause reading");
  player.stopSpeechPlayback();
});

test("cloud audio supports pause, resume, and explicit stopping", async () => {
  const {player, window, element, context} = playerHarness();
  player.setStory({story_language: "fr"});
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = {getVoices: () => [], cancel() {}};
  let peer;
  window.RTCPeerConnection = function () {
    peer = this;
    this.iceGatheringState = "complete";
    this.channel = {sent: [], send(value) { this.sent.push(JSON.parse(value)); }, close() {}};
    this.addTransceiver = () => {};
    this.createDataChannel = () => this.channel;
    this.createOffer = async () => ({type: "offer", sdp: "v=0\r\no=- test"});
    this.setLocalDescription = async offer => { this.localDescription = offer; };
    this.setRemoteDescription = async answer => {
      this.remoteDescription = answer;
      this.ontrack({streams: [{}], track: {}});
    };
    this.close = () => { this.closed = true; };
  };
  window.MediaStream = function () {};
  player.setClient({functions: {invoke: async () => ({data: {sdp: "v=0\r\no=- answer"}, error: null})}});
  const control = element("read-aloud");
  control.textContent = "🔊 Read to me";
  player.speak("Bonjour, Mia.", control);
  for (let attempt = 0; attempt < 10 && (!peer || !peer.remoteDescription); attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(peer.remoteDescription);
  peer.channel.onmessage({data: JSON.stringify({type: "session.created"})});
  assert.deepEqual(peer.channel.sent.map(event => event.type), ["conversation.item.create", "response.create"]);
  const audio = context.document.body.children[0];
  player.speak("Bonjour, Mia.", control);
  assert.equal(audio.pauseCalls, 1);
  assert.equal(control.textContent, "▶  Resume reading");
  player.speak("Bonjour, Mia.", control);
  assert.equal(audio.playCalls, 2);
  assert.equal(control.textContent, "Ⅱ  Pause reading");
  player.stopSpeechPlayback();
  assert.equal(peer.closed, true);
  assert.equal(control.textContent, "🔊 Read to me");
});

test("restarting cloud narration reuses its in-memory audio without another API request", async () => {
  const {player, window, element, context} = playerHarness();
  const timers = fakeSpeechTimers(window);
  player.setStory({story_language: "es"});
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = {getVoices: () => [], cancel() {}};
  let peer;
  window.RTCPeerConnection = function () {
    peer = this;
    this.iceGatheringState = "complete";
    this.channel = {send() {}, close() {}};
    this.addTransceiver = () => {};
    this.createDataChannel = () => this.channel;
    this.createOffer = async () => ({type: "offer", sdp: "v=0\r\no=- test"});
    this.setLocalDescription = async offer => { this.localDescription = offer; };
    this.setRemoteDescription = async answer => {
      this.remoteDescription = answer;
      this.ontrack({streams: [{}], track: {}});
    };
    this.close = () => {};
  };
  window.MediaStream = function () {};
  window.MediaRecorder = function () {
    this.state = "inactive";
    this.mimeType = "audio/webm";
    this.start = () => { this.state = "recording"; };
    this.stop = () => {
      this.state = "inactive";
      this.ondataavailable({data: new Blob(["spoken audio"])});
      this.onstop();
    };
  };
  let requests = 0;
  player.setClient({functions: {invoke: async () => {
    requests++;
    return {data: {sdp: "v=0\r\no=- answer"}, error: null};
  }}});
  const control = element("read-aloud");
  control.textContent = "🔊 Read to me";
  player.speak("Hola, Mia.", control);
  for (let attempt = 0; attempt < 10 && (!peer || !peer.remoteDescription); attempt++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  peer.channel.onmessage({data: JSON.stringify({type: "session.created"})});
  peer.channel.onmessage({data: JSON.stringify({type: "response.done", response: {status: "completed"}})});
  peer.channel.onmessage({data: JSON.stringify({type: "output_audio_buffer.stopped"})});
  timers.run(1500);
  assert.equal(requests, 1);
  player.speak("Hola, Mia.", control);
  assert.equal(requests, 1);
  assert.match(context.document.body.children[1].src, /^blob:/);
  player.stopSpeechPlayback();
});

test("cloud narration waits for the audio buffer to drain before ending or caching", async () => {
  for (const order of ["done-first", "stop-first", "missing-stop"]) {
    const {player, window, element} = playerHarness();
    const timers = fakeSpeechTimers(window);
    player.setStory({story_language: "mi"});
    const messages = [];
    window.StoryBridge.toast = message => { messages.push(message); };
    window.speechSynthesis = {getVoices: () => [], cancel() {}};
    let peer;
    let recorder;
    window.RTCPeerConnection = function () {
      peer = this;
      this.iceGatheringState = "complete";
      this.channel = {send() {}};
      this.addTransceiver = () => {};
      this.createDataChannel = () => this.channel;
      this.createOffer = async () => ({sdp: "v=0\r\n"});
      this.setLocalDescription = async offer => { this.localDescription = offer; };
      this.setRemoteDescription = async () => { this.ontrack({streams: [{}]}); this.ready = true; };
      this.close = () => { this.closed = true; };
    };
    window.MediaStream = function () {};
    window.MediaRecorder = function () {
      recorder = this;
      this.state = "inactive";
      this.mimeType = "audio/webm";
      this.start = () => { this.state = "recording"; };
      this.stop = () => {
        this.state = "inactive";
        this.ondataavailable({data: new Blob(["complete audio"])});
        this.onstop();
      };
    };
    player.setClient({functions: {invoke: async () => ({data: {sdp: "v=0\r\n"}, error: null})}});
    const control = element("read-aloud");
    control.textContent = "🔊 Read to me";
    player.speak("Kia ora.", control);
    for (let attempt = 0; attempt < 10 && (!peer || !peer.ready); attempt++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    const done = {type: "response.done", response: {status: "completed"}};
    const stopped = {type: "output_audio_buffer.stopped"};
    peer.channel.onmessage({data: JSON.stringify(order === "stop-first" ? stopped : done)});
    assert.equal(peer.closed, undefined);
    assert.equal(recorder.state, "recording");
    assert.equal(timers.has(1500), false);
    if (order === "missing-stop") {
      timers.run(600000);
      assert.equal(peer.closed, true);
      assert.match(messages.join(" "), /stopped unexpectedly/);
      continue;
    }
    peer.channel.onmessage({data: JSON.stringify(order === "stop-first" ? done : stopped)});
    assert.equal(recorder.state, "recording");
    assert.equal(timers.has(1500), true);
    timers.run(1500);
    assert.equal(recorder.state, "inactive");
    assert.equal(peer.closed, true);
    assert.equal(control.textContent, "🔊 Read to me");
  }
});

test("French, Spanish, and Italian read-aloud use the selected language voice", () => {
  const {player, window, context} = playerHarness();
  const expected = {fr: "fr-FR", es: "es-ES", it: "it-IT"};
  let spoken = null;
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = {getVoices: () => Object.values(expected).map(lang => ({lang})),
    cancel() {}, speak: value => { spoken = value; }};
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  for (const language of Object.keys(expected)) {
    player.setStory({story_language: language});
    player.speak("Bonjour");
    assert.equal(spoken.lang, expected[language]);
  }
});

test("the story reader pauses, resumes, and restarts in the selected story language", () => {
  const {player, window, context, element} = playerHarness();
  const utterances = [];
  const synthesis = {
    paused: false,
    cancelCalls: 0,
    cancel() { this.cancelCalls++; this.paused = false; },
    pause() { this.paused = true; },
    resume() { this.paused = false; },
    speak(utterance) { utterances.push(utterance); }
  };
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = Object.assign(synthesis, {getVoices: () => [{lang: "fr-FR"}]});
  element("read-aloud").textContent = "🔊  Read to me";
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  player.setStory({
    story_language: "fr", audience: "children", chapter: 0, chapter_count: 1,
    hero: "Mia", concept: "A forest adventure", tone: "wonder",
    generated_story: {chapters: [{
      title: "La forêt", scene: "Bonjour Mia.", activity: "Que vois-tu?",
      choices: ["Avancer", "Attendre"],
      english: {title: "The forest", sentences: [{source: "Bonjour Mia.", translation: "Hello Mia."}]}
    }]}
  });
  player.readAloud();
  assert.equal(utterances[0].text, "Bonjour Mia.");
  assert.equal(utterances[0].lang, "fr-FR");
  assert.equal(element("read-aloud").textContent, "Ⅱ  Pause reading");
  player.readAloud();
  assert.equal(synthesis.paused, true);
  assert.equal(element("read-aloud").textContent, "▶  Resume reading");
  player.readAloud();
  assert.equal(synthesis.paused, false);
  player.restartReadAloud();
  assert.equal(synthesis.cancelCalls, 1);
  assert.equal(utterances.length, 2);
  assert.equal(utterances[1].text, "Bonjour Mia.");
  assert.equal(utterances[1].lang, "fr-FR");
  utterances[1].onend();
  assert.equal(element("read-aloud").textContent, "🔊  Read to me");
});

test("the player timer appears for a current adventure and disappears when it ends", () => {
  const {player, element} = playerHarness();
  const session = {
    id: "session", started: false, ended: false, chapter: 0, chapter_count: 2,
    remaining_seconds: 360, discussion_complete: false, challenge: null
  };
  for (const [started, paused] of [[false, true], [true, false], [true, true]]) {
    session.started = started;
    session.paused = paused;
    player.show(session);
    assert.equal(element("timer-pill").classList.contains("hidden"), false);
  }
  session.ended = true;
  player.show(session);
  assert.equal(element("timer-pill").classList.contains("hidden"), true);
});

test("player stages reveal discussion, challenge, then timer-gated choices", () => {
  const {player, element} = playerHarness();
  const session = {
    id: "session", started: true, ended: false, chapter: 0, chapter_count: 2,
    remaining_seconds: 360, discussion_complete: false, challenge_solved: false,
    challenge: {id: "challenge", source: "builtin", status: "ready", question: "Which?", options: ["One", "Two", "Three"]}
  };
  const visible = id => !element(id).classList.contains("hidden");
  player.show(session);
  assert.equal(visible("child-activity-card"), true);
  assert.equal(visible("child-challenge"), false);
  assert.equal(visible("child-choice-area"), false);
  session.discussion_complete = true;
  player.show(session);
  assert.equal(visible("child-activity-card"), false);
  assert.equal(visible("child-challenge"), true);
  assert.equal(visible("child-choice-area"), true);
  session.challenge_solved = true;
  player.show(session);
  assert.equal(visible("child-challenge"), false);
  assert.equal(visible("child-choice-area"), true);
  session.remaining_seconds = 180;
  player.show(session);
  assert.equal(visible("child-choice-area"), true);
});

test("chapters without a challenge proceed from discussion to timer-gated choices", () => {
  const {player, element} = playerHarness();
  const session = {
    id: "session", started: true, ended: false, chapter: 0, chapter_count: 2,
    remaining_seconds: 180, discussion_complete: false, challenge: null
  };
  player.show(session);
  assert.equal(element("child-choice-area").classList.contains("hidden"), true);
  session.discussion_complete = true;
  player.show(session);
  assert.equal(element("child-activity-card").classList.contains("hidden"), true);
  assert.equal(element("child-challenge").classList.contains("hidden"), true);
  assert.equal(element("child-choice-area").classList.contains("hidden"), false);
});
