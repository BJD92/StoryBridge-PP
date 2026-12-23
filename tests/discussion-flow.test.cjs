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
    window: {confirm: message => { calls.push(message); return false; }},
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
      replaceChildren() { this.children = []; },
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
      restartReadAloud: restartReadAloud
    };
  }());`, context);
  return {player: context.window.testPlayer, element, window: context.window, context};
}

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
  const html = fs.readFileSync(path.join(__dirname, "..", "story.html"), "utf8");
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
