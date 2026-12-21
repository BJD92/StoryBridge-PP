const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness(isAdmin, preview = true) {
  class Node {
    constructor() { this.children = []; this.events = {}; this.hidden = false; this.textContent = ""; }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.children.push(node); }
    replaceChildren(...nodes) { this.children = nodes; }
    addEventListener(name, fn) { this.events[name] = fn; }
    remove() { this.removed = true; }
  }
  const ids = ["chat-review-panel", "chat-review-status", "chat-review-list", "chat-review-load", "chat-review-more"];
  const elements = Object.fromEntries(ids.map(id => [id, new Node()]));
  const document = {getElementById: id => elements[id], createElement: () => new Node()};
  let authCallback;
  const calls = [];
  const client = {
    auth: {
      onAuthStateChange(fn) { authCallback = fn; },
      async getSession() { return {data: {session: {user: {id: "user"}}}}; },
    },
    async rpc(name) {
      calls.push(name);
      if (name === "personal_chat_is_safety_admin") return {data: isAdmin};
      if (name === "personal_chat_review_list") return {data: {admin: true, flags: [{
        id: "flag", mode: "story", session_id: "session", sender_name: "Player", body: "Fictional test",
        host_name: "Example Host", host_email: "host@example.test", categories: ["test"], created_at: "2026-01-01T00:00:00Z",
      }]}};
      throw new Error("Unexpected RPC");
    },
  };
  const window = {STORYBRIDGE_CONFIG: {personalChatPreview: preview}, StoryBridge: {getClient: () => client},
    setTimeout, confirm: () => true};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "chat-review.js"), "utf8"),
    {window, document, console, Date});
  return {elements, calls, authCallback};
}

test("only safety administrators see chat review in the portal", async () => {
  const app = harness(false);
  await new Promise(setImmediate);
  assert.equal(app.elements["chat-review-panel"].hidden, true);
  assert.deepEqual(app.calls, ["personal_chat_is_safety_admin"]);
});

test("admin sees host contact details and sign-out clears incident content", async () => {
  const app = harness(true, false);
  await new Promise(setImmediate);
  assert.equal(app.elements["chat-review-panel"].hidden, false);
  app.elements["chat-review-load"].events.click();
  await new Promise(setImmediate);
  const entry = app.elements["chat-review-list"].children[0];
  assert.ok(entry.children.some(node => node.textContent === "Host: Example Host | host@example.test"));
  app.authCallback("SIGNED_OUT", null);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(app.elements["chat-review-panel"].hidden, true);
  assert.equal(app.elements["chat-review-list"].children.length, 0);
});
