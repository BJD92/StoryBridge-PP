const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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
      id: "", style: {}, dataset: {}, children: [], textContent: "", title: "",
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
      addEventListener() {},
      replaceChildren() { this.children = []; },
      reset() { this.wasReset = true; },
      appendChild(child) { this.children.push(child); },
      append(...children) { this.children.push(...children); },
      querySelectorAll() { return this.children; },
      querySelector() { return null; }
    };
    node.parentElement = {classList: {add() {}, remove() {}}};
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
      renderPlayerSiteFeedback: renderPlayerSiteFeedback,
      submitPlayerSiteFeedback: submitPlayerSiteFeedback,
      submitPlayerSiteReview: submitPlayerSiteReview,
      speak: speak,
      stopSpeechPlayback: stopSpeechPlayback,
      readAloud: readAloud,
      restartReadAloud: restartReadAloud
    };
  }());`, context);
  return {player: context.window.testPlayer, element, window: context.window, context};
}

test("adult players can submit private feedback after age confirmation, but children cannot", async () => {
  const {player, element} = playerHarness();
  const calls = [];
  player.setClient({functions: {invoke: async (name, args) => {
    calls.push(args.body);
    return {data: {sent: true}};
  }}});
  player.setStory({id: "adventure", audience: "children", ended: false});
  player.renderPlayerSiteFeedback();
  assert.equal(element("player-site-feedback").classList.contains("hidden"), true);
  await player.submitPlayerSiteFeedback({preventDefault() {}});
  assert.equal(calls.length, 0);
  player.setStory({id: "adventure", audience: "adult", ended: false});
  player.renderPlayerSiteFeedback();
  assert.equal(element("player-site-feedback").classList.contains("hidden"), false);
  await player.submitPlayerSiteFeedback({preventDefault() {}});
  assert.match(element("player-feedback-message").textContent, /16 or older/);
  assert.equal(calls.length, 0);
  element("player-feedback-adult").checked = true;
  element("player-feedback-comment").value = "A suggestion";
  element("player-feedback-details").open = true;
  await player.submitPlayerSiteFeedback({preventDefault() {}});
  assert.equal(calls[0].action, "submit_player_site_feedback");
  assert.equal(calls[0].age_16_confirmed, true);
  assert.equal(calls[0].comment, "A suggestion");
  assert.equal(element("player-feedback-details").open, false);
  assert.equal(element("player-feedback-confirmation").textContent, "Feedback has been submitted for Review to the Administration Team.");
  player.setStory({id: "adventure", audience: "adult", ended: true});
  player.renderPlayerSiteFeedback();
  assert.equal(element("player-site-feedback").classList.contains("hidden"), true);
});

test("failed player feedback remains open and preserves its text", async () => {
  const {player, element} = playerHarness();
  player.setClient({functions: {invoke: async () => ({error: {message: "Please wait before sending more feedback."}})}});
  player.setStory({id: "adventure", audience: "adult", ended: false});
  player.renderPlayerSiteFeedback();
  element("player-feedback-adult").checked = true;
  element("player-feedback-comment").value = "A suggestion";
  element("player-feedback-details").open = true;
  await player.submitPlayerSiteFeedback({preventDefault() {}});
  assert.equal(element("player-feedback-details").open, true);
  assert.equal(element("player-feedback-comment").value, "A suggestion");
  assert.match(element("player-feedback-message").textContent, /wait/);
});

test("a delayed player feedback error does not appear after the adventure changes", async () => {
  const {player, element, window} = playerHarness();
  let resolveMessage;
  const message = new Promise(resolve => { resolveMessage = resolve; });
  window.StoryBridge.edgeErrorMessage = () => message;
  player.setClient({functions: {invoke: async () => ({error: {message: "Delivery failed"}})}});
  player.setStory({id: "adventure", audience: "adult", ended: false});
  player.renderPlayerSiteFeedback();
  element("player-feedback-adult").checked = true;
  const submission = player.submitPlayerSiteFeedback({preventDefault() {}});
  await Promise.resolve();
  player.setStory({id: "adventure", audience: "children", ended: false});
  player.renderPlayerSiteFeedback();
  resolveMessage("Delivery failed");
  await submission;
  assert.equal(element("player-feedback-message").textContent, "");
  assert.equal(element("player-site-feedback").classList.contains("hidden"), true);
});

test("player reviews require 16+ confirmation and report an unconfirmed notification", async () => {
  const {player, element} = playerHarness();
  const calls = [];
  player.setClient({functions: {invoke: async (_name, args) => {
    calls.push(args.body);
    return {data: {saved: true, email_sent: false}};
  }}});
  player.setStory({id: "adventure", audience: "children", ended: false});
  await player.submitPlayerSiteReview({preventDefault() {}});
  assert.equal(calls.length, 0);
  player.setStory({id: "adventure", audience: "adult", ended: false});
  player.renderPlayerSiteFeedback();
  await player.submitPlayerSiteReview({preventDefault() {}});
  assert.match(element("player-review-message").textContent, /16 or older/);
  assert.equal(calls.length, 0);
  element("player-review-age").checked = true;
  element("player-review-rating").value = "4";
  element("player-review-comment").value = "Fun";
  element("player-review-details").open = true;
  await player.submitPlayerSiteReview({preventDefault() {}});
  assert.equal(calls[0].action, "submit_player_site_review");
  assert.equal(calls[0].age_16_confirmed, true);
  assert.equal(calls[0].rating, 4);
  assert.equal(calls[0].comment, "Fun");
  assert.equal("first_name" in calls[0], false);
  assert.equal(element("player-review-details").open, false);
  assert.match(element("player-review-confirmation").textContent, /submitted.*email notification/i);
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
