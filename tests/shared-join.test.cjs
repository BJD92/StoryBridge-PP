const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
const token = "ab".repeat(32);

function player(responses, initial = {}) {
  const elements = new Map();
  const values = new Map(Object.entries(initial));
  const calls = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", disabled: false,
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      addEventListener(name, fn) { this[name] = fn; },
      querySelector(selector) { return element(id + selector); },
    });
    return elements.get(id);
  }
  const window = {
    location: { search: "", href: "https://example.test/story.html", assign(url) { window.destination = String(url); } },
    localStorage: {
      getItem(key) { return values.get(key) || null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    StoryBridge: {
      normalizeJoinCode(code) { return code.toUpperCase().replace(/[\s-]/g, ""); },
      async decryptJoinToken() { return token; },
      getClient() {
        return { async rpc(name, args) { calls.push({ name, args }); return responses.shift(); } };
      },
    },
    setInterval() {}, clearInterval() {},
  };
  vm.runInNewContext(source, {
    window, document: { hidden: false, getElementById: element }, URL, URLSearchParams, console,
  });
  element("join-code").value = "abcde-fghjk";
  return { element, values, calls, window };
}

const ok = mode => ({ data: { status: "ok", mode, encrypted_token: "cipher", token_iv: "iv" }, error: null });
const submit = app => app.element("join-form").submit({ preventDefault() {} });

test("the same code entry opens either mode and remembers the selected player view", async () => {
  for (const [mode, page] of [["story", "story.html"], ["game", "game-player.html"]]) {
    const app = player([ok(mode)]);
    await submit(app);
    assert.equal(app.calls[0].name, "redeem_storybridge_join_code");
    assert.equal(app.calls[0].args.p_code, "ABCDEFGHJK");
    assert.equal(app.values.get("storybridge.last-joined-mode"), mode);
    assert.equal(app.values.get("storybridge.last-joined-token"), token);
    const prefix = mode === "game" ? "#" : "?";
    assert.equal(app.window.destination, `https://example.test/${page}${prefix}token=${token}`);
    app.window.destination = undefined;
    app.element("resume-adventure").click();
    assert.equal(app.window.destination, `https://example.test/${page}${prefix}token=${token}`);
  }
});

test("a missing shared join function preserves existing Story Mode joining", async () => {
  const app = player([{ data: null, error: { code: "PGRST202" } }, ok(undefined)]);
  await submit(app);
  assert.deepEqual(app.calls.map(call => call.name), ["redeem_storybridge_join_code", "redeem_adventure_join_code"]);
  assert.equal(app.window.destination, `https://example.test/story.html?token=${token}`);
  assert.equal(app.values.get("storybridge.last-joined-mode"), "story");
});

test("colliding codes and service errors do not join the wrong adventure", async () => {
  const collision = player([{ data: { status: "ambiguous" }, error: null }]);
  await submit(collision);
  assert.match(collision.element("join-message").textContent, /more than one adventure/);
  assert.equal(collision.window.destination, undefined);
  const failed = player([{ data: null, error: { code: "500" } }]);
  await submit(failed);
  assert.equal(failed.calls.length, 1);
  assert.match(failed.element("join-message").textContent, /Couldn't finish joining/);
  assert.equal(failed.window.destination, undefined);
});

test("saved Story Mode links from before Game Mode still resume", () => {
  const app = player([], { "storybridge.last-joined-token": token });
  app.element("resume-adventure").click();
  assert.equal(app.window.destination, `https://example.test/story.html?token=${token}`);
});
