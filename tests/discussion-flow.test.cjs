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

function playerHarness() {
  const elements = new Map();
  function makeElement() {
    const classes = new Set();
    const attributes = {};
    const node = {
      id: "", style: {}, dataset: {}, children: [], textContent: "", title: "",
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
    window: {location: {search: ""}},
    document: {
      getElementById: element, createElement: makeElement,
      body: makeElement(), querySelector: () => makeElement()
    },
    URLSearchParams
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
      speak: speak,
      readAloud: readAloud,
      restartReadAloud: restartReadAloud
    };
  }());`, context);
  return {player: context.window.testPlayer, element, window: context.window, context};
}

test("te reo Māori read-aloud requires and selects a Māori voice", () => {
  const {player, window, context} = playerHarness();
  player.setStory({story_language: "mi"});
  let message = "";
  let spoken = null;
  const voice = {lang: "mi-NZ"};
  window.StoryBridge.toast = text => { message = text; };
  window.speechSynthesis = {getVoices: () => [], cancel() {}, speak: value => { spoken = value; }};
  context.SpeechSynthesisUtterance = function (text) { this.text = text; };
  player.speak("Kia ora");
  assert.match(message, /Māori voice is currently available/);
  assert.equal(spoken, null);
  window.speechSynthesis.getVoices = () => [{lang: "en-NZ"}, voice];
  player.speak("Kia ora");
  assert.equal(spoken.lang, "mi-NZ");
  assert.equal(spoken.voice, voice);
});

test("French, Spanish, and Italian read-aloud use the selected language voice", () => {
  const {player, window, context} = playerHarness();
  const expected = {fr: "fr-FR", es: "es-ES", it: "it-IT"};
  let spoken = null;
  window.StoryBridge.toast = () => {};
  window.speechSynthesis = {getVoices: () => [], cancel() {}, speak: value => { spoken = value; }};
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
  window.speechSynthesis = synthesis;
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
