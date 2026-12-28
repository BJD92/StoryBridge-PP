const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
const hostSource = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
const landingSource = fs.readFileSync(path.join(__dirname, "..", "js", "landing.js"), "utf8");
const token = "ab".repeat(32);

function player(responses, initial = {}, options = {}) {
  const elements = new Map();
  const values = new Map(Object.entries(initial));
  const sessionValues = new Map(Object.entries(options.session || {}));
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
    location: { search: options.search || "", hash: options.hash || "", pathname: "/player.html",
      href: "https://example.test/player.html", assign(url) { window.destination = String(url); } },
    history: { replaceState(_state, _title, url) { window.cleanedUrl = url; } },
    localStorage: {
      getItem(key) { return values.get(key) || null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
    sessionStorage: {
      getItem(key) { return sessionValues.get(key) || null; },
      setItem(key, value) { sessionValues.set(key, value); },
      removeItem(key) { sessionValues.delete(key); },
    },
    setInterval() {}, clearInterval() {},
  };
  const context = {
    window, document: { hidden: false, getElementById: element, addEventListener() {} }, URL, URLSearchParams, console,
  };
  vm.runInNewContext(common, context);
  Object.assign(window.StoryBridge, {
      normalizeJoinCode(code) { return code.toUpperCase().replace(/[\s-]/g, ""); },
      async decryptJoinToken() { return token; },
      getClient() {
        return { async rpc(name, args) { calls.push({ name, args }); return responses.shift(); } };
      },
  });
  vm.runInNewContext(source, context);
  if (!element("join-code").value) element("join-code").value = "abcde-fghjk";
  return { element, values, sessionValues, calls, window };
}

const ok = mode => ({ data: { status: "ok", mode, encrypted_token: "cipher", token_iv: "iv" }, error: null });
const submit = app => app.element("join-form").submit({ preventDefault() {} });

test("opening the shared portal resumes an active non-story view without redeeming another code", () => {
  for (const mode of ["game", "draw", "chess"]) {
    const app = player([], {}, {session: {"storybridge.code-player": JSON.stringify({mode, token})}});
    assert.equal(app.window.destination, `https://example.test/${mode}-player.html`);
    assert.equal(app.calls.length, 0);
  }
});

test("legacy Story URLs preserve their query and fragment when moving to the player portal", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "story.html"), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const location = {search: "?join=1", hash: "#help", href: "https://example.test/story.html?join=1#help",
    replace(url) { this.destination = url; }};
  vm.runInNewContext(script, {window: {location}, URL});
  assert.equal(location.destination, "https://example.test/player.html?join=1#help");
});

test("the same code entry opens every mode and remembers the selected player view", async () => {
  for (const [mode, page] of [["story", "player.html"], ["game", "game-player.html"], ["draw", "draw-player.html"], ["chess", "chess-player.html"]]) {
    const app = player([ok(mode)]);
    await submit(app);
    assert.equal(app.calls[0].name, "redeem_storybridge_join_code");
    assert.equal(app.calls[0].args.p_code, "ABCDEFGHJK");
    assert.deepEqual(JSON.parse(app.values.get("storybridge.code-player")), { mode, token });
    assert.deepEqual(JSON.parse(app.sessionValues.get("storybridge.code-player")), { mode, token });
    assert.equal(app.window.destination, `https://example.test/${page}`);
    app.window.destination = undefined;
    app.element("resume-adventure").click();
    assert.equal(app.window.destination, `https://example.test/${page}`);
  }
});

test("a missing shared join function preserves existing Story Mode joining", async () => {
  const app = player([{ data: null, error: { code: "PGRST202" } }, ok(undefined)]);
  await submit(app);
  assert.deepEqual(app.calls.map(call => call.name), ["redeem_storybridge_join_code", "redeem_adventure_join_code"]);
  assert.equal(app.window.destination, "https://example.test/player.html");
  assert.equal(JSON.parse(app.values.get("storybridge.code-player")).mode, "story");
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

test("legacy saved private links cannot resume without joining by code", () => {
  const app = player([], { "storybridge.last-joined-token": token });
  app.element("resume-adventure").click();
  assert.equal(app.window.destination, undefined);
  assert.match(app.element("join-message").textContent, /Couldn't open/);
});

test("old private links are stripped and cannot activate a player session", () => {
  for (const option of [{ search: "?token=" + token }, { hash: "#token=" + token }]) {
    const app = player([], {}, { ...option, session: {
      "storybridge.code-player": JSON.stringify({ mode: "story", token }),
    } });
    assert.equal(app.calls.length, 0);
    assert.equal(app.sessionValues.has("storybridge.code-player"), false);
    assert.equal(app.window.cleanedUrl, "/player.html");
    assert.match(app.element("child-message.lead").textContent, /Private links are no longer supported/);
  }
});

test("the host player is prompted with their code on the shared join page", () => {
  const app = player([], {}, { search: "?join=1", session: {
    "storybridge.host-join-code": "ABCDE-FGHJK",
    "storybridge.code-player": JSON.stringify({ mode: "story", token }),
  } });
  assert.equal(app.element("join-code").value, "ABCDE-FGHJK");
  assert.equal(app.sessionValues.has("storybridge.host-join-code"), false);
  assert.equal(app.sessionValues.has("storybridge.code-player"), false);
  assert.equal(app.calls.length, 0);
});

test("the shared join-page link opens the code form rather than an existing session", async () => {
  let handler;
  let shared;
  const context = {
    document: { getElementById(id) {
      return id === "share-player-link" ? { addEventListener(_name, fn) { handler = fn; } } : { textContent: "" };
    } },
    navigator: { share: async details => { shared = details; } },
    window: { location: { href: "https://example.test/index.html" } }, URL,
  };
  vm.runInNewContext(landingSource, context);
  await handler();
  assert.equal(shared.url, "https://example.test/player.html?join=1");
});

test("story invitations show a code without exposing a private link", async () => {
  function node(tag) {
    return {
      tag, children: [], dataset: {}, textContent: "",
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      addEventListener() {}, setAttribute() {},
    };
  }
  const container = node("div");
  const context = {
    $: () => container, document: { createElement: node },
    childParticipants: [{ slot: 0, label: "Ada", token }], currentSession: { id: "session" },
    client: { rpc: async () => ({ data: { expires_at: "2099-01-01T00:00:00Z" } }) },
    window: { StoryBridge: {
      makeJoinCode: () => "ABCDEFGHJK", encryptJoinToken: async () => ({ encryptedToken: "encrypted", iv: "iv" }),
      hashToken: async () => "hash",
    } },
  };
  const start = hostSource.indexOf("  function renderParticipantLinks(sessionId)");
  const end = hostSource.indexOf("  function renderParticipantReadiness()", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(hostSource.slice(start, end) + "\nthis.renderParticipantLinks = renderParticipantLinks;", context);
  context.renderParticipantLinks("session");
  await new Promise(resolve => setImmediate(resolve));
  const all = [];
  function collect(element) { all.push(element); element.children.forEach(collect); }
  collect(container);
  assert.ok(all.some(element => element.textContent === "ABCDE-FGHJK"));
  assert.ok(all.some(element => element.textContent === "Copy code"));
  assert.equal(all.some(element => element.tag === "input" || /private link/i.test(element.textContent)), false);
});
