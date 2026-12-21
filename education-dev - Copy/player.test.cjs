const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const codes = require("./classroom-code.js");

test("shared classroom links fill the code and clear the fragment, including same-page navigation", () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: "", dataset: {}, addEventListener() {} });
    return elements.get(id);
  }
  const location = { pathname: "/player.html", search: "?preview=1", hash: "#code=abcd-efgh-2345" };
  const events = {};
  const window = {
    EDUCATION_LOCAL_CONFIG: { url: "http://127.0.0.1:54321", key: "test" },
    StoryBridgeClassroomCode: codes,
    supabase: { createClient: () => ({}) },
    addEventListener: (name, handler) => { events[name] = handler; }
  };
  const history = { replaceState: (_state, _title, url) => {
    const parsed = new URL(url, "http://127.0.0.1");
    location.pathname = parsed.pathname; location.search = parsed.search; location.hash = parsed.hash;
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "player.js"), "utf8"), {
    document: { getElementById: element }, window, location, history, URLSearchParams, console,
    sessionStorage: { getItem: () => null }, setInterval, clearInterval
  });
  assert.equal(element("code").value, "ABCD-EFGH-2345");
  assert.equal(location.hash, "");
  assert.equal(location.search, "?preview=1");
  location.hash = "#code=JKMNPQRS4567";
  events.hashchange();
  assert.equal(element("code").value, "JKMN-PQRS-4567");
  assert.equal(location.hash, "");
  assert.equal(location.search, "?preview=1");
});

test("all classroom places have distinct, labelled symbols", () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "symbols.js"), "utf8"), { window });
  const symbols = Array.from({ length: 30 }, (_, index) => window.StoryBridgeClassroomSymbol(index + 1));
  assert.equal(new Set(symbols.map(symbol => symbol.icon)).size, 30);
  assert.equal(new Set(symbols.map(symbol => symbol.name)).size, 30);
  assert.ok(symbols.every(symbol => symbol.icon && symbol.name));
  assert.throws(() => window.StoryBridgeClassroomSymbol(0), /symbol is unavailable/);
  assert.throws(() => window.StoryBridgeClassroomSymbol(31), /symbol is unavailable/);
});

test("the player form clears the name after joining and when a classroom ends", async () => {
  const elements = new Map(), storage = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: "", dataset: {}, listeners: {},
      addEventListener(name, handler) { this.listeners[name] = handler; } });
    return elements.get(id);
  }
  let roomOpen = true;
  const window = {
    StoryBridgeClassroomCode: codes,
    StoryBridgeClassroomSymbol: () => ({ icon: "star", name: "Star" }),
    addEventListener() {}
  };
  const requests = [];
  const fetch = async (path, options) => { requests.push({ path, body: JSON.parse(options.body) }); return ({ ok: true, json: async () => path === "/classroom/join" ?
    { status: "joined" } : roomOpen ? { status: "open", nickname: "Cloud", symbol: 1 } : { status: "unavailable" } }); };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "player.js"), "utf8"), {
    document: { getElementById: element }, window, location: { hash: "" }, history: {}, URLSearchParams, console: { error() {} },
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    crypto: { getRandomValues: bytes => bytes.fill(1) }, setInterval, clearInterval, fetch
  });
  element("nickname").value = "Cloud";
  element("code").value = "abcde-fgh23";
  element("join-form").listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(element("message").textContent, /check the classroom code/i);
  assert.equal(requests.length, 0);
  assert.equal(storage.size, 0);
  element("code").value = "abcd-efgh-2345";
  element("join-form").listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element("nickname").value, "");
  assert.equal(element("greeting").textContent, "Welcome, Cloud!");
  assert.equal(requests[0].body.code, "ABCDEFGH2345");
  element("nickname").value = "Cloud";
  roomOpen = false;
  element("retry-connection").listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element("nickname").value, "");
  assert.equal(element("greeting").textContent, "");
  assert.equal(element("join-form").hidden, false);
});
