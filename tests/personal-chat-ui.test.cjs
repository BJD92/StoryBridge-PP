const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness(role = "host", preview = true, header = null, reducedMotion = false, mode = "story") {
  class Node {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.events = {};
      this.attributes = {};
      this.style = {setProperty: (name, value) => { this.style[name] = value; }};
      const classes = new Set();
      this.classList = {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle: (name, force) => { if (force === undefined ? !classes.has(name) : force) classes.add(name); else classes.delete(name); },
        contains: name => classes.has(name)
      };
      this.textContent = "";
      this.hidden = false;
      this.value = "";
      this.scrollHeight = 0;
      this.scrollTop = 0;
      this.clientHeight = 0;
    }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.children.push(node); }
    replaceChildren(...nodes) {
      this.children = nodes.flatMap(node => node.tagName === "#fragment" ? node.children : [node]);
      if (this.className === "personal-chat-messages") this.scrollHeight = this.children.length * 100;
    }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(name, callback) { this.events[name] = callback; }
    requestSubmit(submitter) {
      this.submitter = submitter;
      this.submission = this.events.submit({preventDefault() {}});
    }
  }
  const body = new Node("body");
  const document = {
    body, hidden: false, createElement: tag => new Node(tag),
    createTextNode: text => { const node = new Node("#text"); node.textContent = text; return node; },
    createDocumentFragment: () => new Node("#fragment"),
    querySelector: selector => selector === ".topbar" ? header : null,
    querySelectorAll: () => [], events: {},
    addEventListener(name, callback) { this.events[name] = callback; }
  };
  let interval, leaveCallback, active = true, now = Date.now();
  const state = {enabled: false, messages: [], calls: [], delayedSend: null, listError: false};
  const client = {
    async rpc(name, args) {
      state.calls.push({name, args});
      if (name === "personal_chat_host_review") return {data: [{
        id: "flag", sender_name: "Player", body: "Blocked fictional test", categories: ["test"],
        created_at: "2026-01-01T00:00:00Z"
      }]};
      state.enabled = name === "personal_chat_enable";
      return {data: true};
    },
    functions: {async invoke(_name, {body: request}) {
      state.calls.push({name: request.action, request});
      if (request.action === "send") {
        if (!state.enabled) return {error: {context: new Response(JSON.stringify({error: "Chat is not enabled for this session"}))}};
        if (state.delayedSend) return await state.delayedSend;
        state.messages.push({id: String(state.messages.length + 1), sender_name: "<img>", body: request.text, created_at: new Date().toISOString()});
        return {data: {blocked: false}};
      }
      if (state.delayedList) return await state.delayedList;
      if (state.listError) return {error: {context: new Response(JSON.stringify({error: "Temporarily unavailable"}))}};
      if (!state.enabled && role === "player") return {error: {context: new Response(JSON.stringify({error: "Chat is not enabled for this session"}))}};
      const selected = state.messages.filter(item => !request.before_id || Number(item.id) < Number(request.before_id)).slice(-100);
      return {data: {messages: selected, ...(role === "host" ? {has_flags: true, enabled: state.enabled} : {})}};
    }}
  };
  const window = {
    STORYBRIDGE_CONFIG: {personalChatPreview: preview},
    matchMedia: () => ({matches: reducedMotion}),
    confirm: () => true,
    setInterval(callback) { interval = callback; },
    setTimeout(callback, delay) {
      if (delay === 300) { leaveCallback = callback; return "leave"; }
      return setTimeout(callback, delay);
    },
    clearTimeout(id) {
      if (id === "leave") leaveCallback = null;
      else clearTimeout(id);
    },
    addEventListener(name, callback) { this.events[name] = callback; },
    events: {}
  };
  class Clock extends Date { static now() { return now; } }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "personal-chat.js"), "utf8"),
    {window, document, console, Date: Clock, Response});
  window.StoryBridgePersonalChat.create({
    mode, role, getContext: () => active ? {id: "session", client, token: "token", connection: "connection"} : null
  });
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const find = predicate => descendants(body).find(predicate);
  return {state, body, document, find, window, tick: () => {now += 6000; interval();},
    leave: () => {active = false;}, finishExit: () => { if (leaveCallback) { const callback = leaveCallback; leaveCallback = null; callback(); } }};
}

test("Enter sends through the existing chat form for every supported mode and role", async () => {
  for (const mode of ["story","game","draw"]) for (const role of ["host","player"]) {
    const app = harness(role,true,null,false,mode);
    await new Promise(setImmediate);
    if (role === "host") await app.find(node => node.textContent === "I understand and enable chat").events.click();
    else { app.state.enabled = true; app.tick(); await new Promise(setImmediate); }
    const form = app.find(node => node.tagName === "form"), input = app.find(node => node.tagName === "textarea");
    input.value = " Hello together ";
    let prevented = false;
    input.events.keydown({key:"Enter",preventDefault() { prevented = true; }});
    await form.submission;
    const sends = app.state.calls.filter(call => call.name === "send");
    assert.equal(prevented,true);
    assert.equal(sends.length,1); assert.equal(sends[0].request.text,"Hello together");
    assert.equal(sends[0].request.mode,mode); assert.equal(sends[0].request.role,role);
    assert.equal(form.submitter.textContent,"Send");
    assert.equal(input.value,""); assert.ok(app.find(node => node.textContent === "Message sent."));
    for (const invalid of ["  ","x".repeat(501)]) {
      input.value = invalid;
      input.events.keydown({key:"Enter",preventDefault() {}});
      await form.submission;
      assert.equal(app.state.calls.filter(call => call.name === "send").length,1);
      assert.ok(app.find(node => node.textContent === "Enter a message of up to 500 characters."));
    }
  }
});

test("chat preserves Shift+Enter and composition and prevents repeated or unavailable sends", async () => {
  const app = harness();
  await new Promise(setImmediate);
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  const form = app.find(node => node.tagName === "form"), input = app.find(node => node.tagName === "textarea"),
    send = app.find(node => node.textContent === "Send");
  input.value = "Keep this draft";
  for (const extra of [{shiftKey:true},{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},{keyCode:229},{key:"a"}]) {
    let prevented = false;
    input.events.keydown({key:"Enter",...extra,preventDefault() { prevented = true; }});
    assert.equal(prevented,false); assert.equal(form.submission,undefined);
  }
  let repeatedPrevented = false;
  input.events.keydown({key:"Enter",repeat:true,preventDefault() { repeatedPrevented = true; }});
  assert.equal(repeatedPrevented,true); assert.equal(form.submission,undefined);
  send.disabled = true; input.events.keydown({key:"Enter",preventDefault() {}});
  send.disabled = false; form.hidden = true; input.events.keydown({key:"Enter",preventDefault() {}});
  form.hidden = false; app.find(node => node.tagName === "aside").inert = true;
  input.events.keydown({key:"Enter",preventDefault() {}});
  assert.equal(form.submission,undefined); assert.equal(input.value,"Keep this draft");
  app.find(node => node.tagName === "aside").inert = false;
  let resolve;
  app.state.delayedSend = new Promise(done => { resolve = done; });
  input.events.keydown({key:"Enter",preventDefault() {}});
  input.events.keydown({key:"Enter",preventDefault() {}});
  assert.equal(app.state.calls.filter(call => call.name === "send").length,1);
  resolve({data:{blocked:false}}); await form.submission;
  assert.equal(input.value,"");
});

test("chat follows the header height when the layout changes", () => {
  const header = {offsetHeight: 72};
  const app = harness("host", true, header);
  const panel = app.find(node => node.tagName === "aside");
  assert.equal(panel.style["--personal-chat-header"], "72px");
  header.offsetHeight = 96;
  app.window.events.resize();
  assert.equal(panel.style["--personal-chat-header"], "96px");
});

test("the chat preview stays disabled unless explicitly enabled", async () => {
  const app = harness("host", false);
  await new Promise(setImmediate);
  assert.equal(app.find(node => node.tagName === "aside"), undefined);
  assert.equal(app.state.calls.length, 0);
});

test("host must enable each chat, with plain text and a blocked-message alert", async () => {
  const app = harness();
  await new Promise(setImmediate);
  assert.ok(app.find(node => node.textContent === "Chat is off until you enable it."));
  assert.equal(app.find(node => node.className === "personal-chat-messages").hidden, false);
  assert.equal(app.find(node => node.textContent === "Close chat"), undefined);
  assert.ok(app.find(node => node.textContent.includes("Leave it off if children are participating.")));
  const enable = app.find(node => node.textContent === "I understand and enable chat");
  await enable.events.click();
  assert.equal(app.find(node => node.className === "personal-chat-messages").hidden, false);
  const form = app.find(node => node.tagName === "form");
  const input = app.find(node => node.tagName === "textarea");
  input.value = "<img onerror=alert(1)> hello";
  await form.events.submit({preventDefault() {}});
  assert.equal(app.state.calls.filter(call => call.name === "personal_chat_enable").length, 1);
  assert.equal(app.state.calls.find(call => call.name === "personal_chat_enable").args.p_notice_version, "chat-preview-3");
  assert.ok(app.find(node => node.textContent === "<img onerror=alert(1)> hello"));
  assert.equal(app.find(node => node.tagName === "img"), undefined);
  assert.ok(app.find(node => node.textContent === "A message was blocked. Open safety review to check it."));
  const previous = app.state.calls.length;
  input.value = "x".repeat(501);
  await form.events.submit({preventDefault() {}});
  assert.equal(app.state.calls.length, previous);
  assert.ok(app.find(node => node.textContent === "Enter a message of up to 500 characters."));
  await app.find(node => node.textContent === "Turn chat off").events.click();
  assert.equal(app.state.enabled, false);
  assert.equal(form.hidden, true);
  assert.ok(app.find(node => node.textContent === "Chat is off until you enable it."));
  assert.ok(app.find(node => node.textContent === "<img onerror=alert(1)> hello"));
});

test("late replies cannot show a message after the session is left", async () => {
  const app = harness();
  await new Promise(setImmediate);
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  let resolve;
  app.state.delayedSend = new Promise(done => {resolve = done;});
  app.find(node => node.tagName === "textarea").value = "private test";
  const pending = app.find(node => node.tagName === "form").events.submit({preventDefault() {}});
  app.leave();
  resolve({data: {blocked: false}});
  await pending;
  assert.equal(app.find(node => node.tagName === "aside").hidden, true);
  assert.equal(app.find(node => node.tagName === "textarea").value, "");
  assert.equal(app.find(node => node.textContent === "Message sent."), undefined);
});

test("host reviews only the current session inside chat and clears it on leave", async () => {
  const app = harness();
  await new Promise(setImmediate);
  const review = app.find(node => node.textContent === "Chat safety review");
  await review.events.click();
  await new Promise(setImmediate);
  assert.equal(app.state.calls.find(call => call.name === "personal_chat_host_review").args.p_session_id, "session");
  assert.ok(app.find(node => node.textContent === "Blocked fictional test"));
  app.leave();
  app.tick();
  assert.equal(app.find(node => node.textContent === "Blocked fictional test"), undefined);
  assert.equal(app.find(node => node.tagName === "aside").hidden, true);
});

test("turning chat off discards an in-flight reply from the previous chat state", async () => {
  const app = harness();
  await new Promise(setImmediate);
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  let resolve;
  app.state.delayedSend = new Promise(done => {resolve = done;});
  app.find(node => node.tagName === "textarea").value = "private test";
  const pending = app.find(node => node.tagName === "form").events.submit({preventDefault() {}});
  await app.find(node => node.textContent === "Turn chat off").events.click();
  resolve({data: {blocked: false}});
  await pending;
  assert.equal(app.find(node => node.tagName === "form").hidden, true);
  assert.equal(app.find(node => node.textContent === "Message sent."), undefined);
  assert.ok(app.find(node => node.textContent === "Chat is off until you enable it."));
});

test("earlier chat messages can be loaded without losing newer messages", async () => {
  const app = harness();
  await new Promise(setImmediate);
  app.state.messages = Array.from({length: 105}, (_, index) => ({
    id: String(index + 1), sender_name: "Player", body: "Message " + (index + 1),
    created_at: "2026-01-01T00:00:00Z"
  }));
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  assert.equal(app.find(node => node.textContent === "Message 1"), undefined);
  assert.ok(app.find(node => node.textContent === "Message 105"));
  const older = app.find(node => node.textContent === "Load earlier messages");
  assert.equal(older.hidden, false);
  await older.events.click();
  assert.ok(app.find(node => node.textContent === "Message 1"));
  assert.ok(app.find(node => node.textContent === "Message 105"));
  assert.equal(older.hidden, true);
});

test("unchanged chat polls preserve messages and changed content is refreshed", async () => {
  const app = harness();
  await new Promise(setImmediate);
  app.state.messages = [{id: "1", sender_name: "Player", body: "Hello", created_at: "2026-01-01T00:00:00Z"}];
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  const messages = app.find(node => node.className === "personal-chat-messages");
  const original = messages.children[0];
  app.tick();
  await new Promise(setImmediate);
  assert.equal(messages.children[0], original);
  app.state.messages[0].body = "Updated";
  app.tick();
  await new Promise(setImmediate);
  assert.notEqual(messages.children[0], original);
  assert.ok(app.find(node => node.textContent === "Updated"));
  app.state.messages.push({id: "2", sender_name: "Host", body: "Welcome", created_at: "2026-01-01T00:00:00Z"});
  app.tick();
  await new Promise(setImmediate);
  assert.ok(app.find(node => node.textContent === "Welcome"));
});

test("the host safety alert remains visible while chat is off", async () => {
  const app = harness();
  await new Promise(setImmediate);
  await app.find(node => node.textContent === "I understand and enable chat").events.click();
  await app.find(node => node.textContent === "Turn chat off").events.click();
  assert.ok(app.find(node => node.textContent === "A message was blocked. Open safety review to check it."));
  assert.equal(app.find(node => node.textContent === "Close chat"), undefined);
});

test("player chat appears on enable and hides and clears on disable and connection errors", async () => {
  const app = harness("player");
  await new Promise(setImmediate);
  const panel = app.find(node => node.tagName === "aside");
  assert.equal(panel.classList.contains("personal-chat-away"), true);
  assert.equal(panel.inert, true);
  app.state.enabled = true;
  app.state.messages.push({id: "1", sender_name: "Player", body: "Hello", created_at: "2026-01-01T00:00:00Z"});
  app.tick();
  await new Promise(setImmediate);
  assert.equal(panel.classList.contains("personal-chat-away"), false);
  assert.equal(panel.inert, false);
  assert.equal(panel.classList.contains("personal-chat-open"), true);
  assert.equal(app.find(node => node.textContent === "Close chat"), undefined);
  assert.ok(app.find(node => node.textContent === "Hello"));
  app.state.enabled = false;
  app.tick();
  await new Promise(setImmediate);
  assert.equal(panel.classList.contains("personal-chat-away"), true);
  assert.equal(panel.inert, true);
  assert.equal(app.find(node => node.textContent === "Hello"), undefined);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  assert.equal(panel.classList.contains("personal-chat-away"), false);
  assert.equal(app.find(node => node.textContent === "Close chat"), undefined);
  assert.ok(app.find(node => node.textContent === "Hello"));
  app.state.listError = true;
  app.tick();
  await new Promise(setImmediate);
  assert.equal(panel.inert, true);
  assert.equal(app.find(node => node.textContent === "Hello"), undefined);
  assert.equal(app.find(node => node.className === "personal-chat-unavailable").hidden, false);
});

test("player layout stays beside the exiting panel and handles rapid re-enabling", async () => {
  const app = harness("player");
  await new Promise(setImmediate);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  app.state.enabled = false;
  app.tick();
  await new Promise(setImmediate);
  assert.equal(app.find(node => node.tagName === "aside").inert, true);
  assert.equal(app.body.classList.contains("personal-chat-expanded"), true);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  app.finishExit();
  assert.equal(app.body.classList.contains("personal-chat-expanded"), true);
  app.state.enabled = false;
  app.tick();
  await new Promise(setImmediate);
  app.finishExit();
  assert.equal(app.body.classList.contains("personal-chat-expanded"), false);
});

test("reduced motion restores the player layout immediately when chat turns off", async () => {
  const app = harness("player", true, null, true);
  await new Promise(setImmediate);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  app.state.enabled = false;
  app.tick();
  await new Promise(setImmediate);
  assert.equal(app.body.classList.contains("personal-chat-expanded"), false);
});

test("a late player send result cannot restore content after chat is disabled", async () => {
  const app = harness("player");
  await new Promise(setImmediate);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  let resolve;
  app.state.delayedSend = new Promise(done => { resolve = done; });
  app.find(node => node.tagName === "textarea").value = "private test";
  const pending = app.find(node => node.tagName === "form").events.submit({preventDefault() {}});
  app.state.enabled = false;
  app.tick();
  await new Promise(setImmediate);
  resolve({data: {blocked: false}});
  await pending;
  assert.equal(app.find(node => node.tagName === "aside").inert, true);
  assert.equal(app.find(node => node.tagName === "textarea").value, "");
  assert.equal(app.find(node => node.textContent === "Message sent."), undefined);
});

test("backgrounding player chat clears it and rejects an outstanding list", async () => {
  const app = harness("player");
  await new Promise(setImmediate);
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  let resolve;
  app.state.delayedList = new Promise(done => { resolve = done; });
  app.tick();
  app.document.hidden = true;
  app.document.events.visibilitychange();
  resolve({data: {messages: [{id: "1", sender_name: "Player", body: "Late", created_at: "20220201"}]}});
  await new Promise(setImmediate);
  assert.equal(app.find(node => node.tagName === "aside").inert, true);
  assert.equal(app.find(node => node.textContent === "Late"), undefined);
  app.state.delayedList = null;
  app.document.hidden = false;
  app.document.events.visibilitychange();
  await new Promise(setImmediate);
  assert.equal(app.find(node => node.tagName === "aside").inert, false);
});

test("chat scrolls to new messages while preserving position when loading history", async () => {
  const app = harness("player");
  await new Promise(setImmediate);
  app.state.messages = Array.from({length: 105}, (_, index) => ({
    id: String(index + 1), sender_name: "Player", body: "Message " + (index + 1),
    created_at: "2026-01-01T00:00:00Z"
  }));
  app.state.enabled = true;
  app.tick();
  await new Promise(setImmediate);
  const messages = app.find(node => node.className === "personal-chat-messages");
  messages.clientHeight = 100;
  assert.equal(messages.scrollTop, messages.scrollHeight);
  messages.scrollTop = 300;
  await app.find(node => node.textContent === "Load earlier messages").events.click();
  assert.equal(messages.scrollTop, 800);
  app.tick();
  await new Promise(setImmediate);
  assert.equal(messages.scrollTop, 800);
  app.state.messages.push({id: "106", sender_name: "Player", body: "Newest", created_at: "2026-01-01T00:00:00Z"});
  app.tick();
  await new Promise(setImmediate);
  assert.equal(messages.scrollTop, messages.scrollHeight);
});
