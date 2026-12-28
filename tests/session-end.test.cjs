const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "js", "story.js"), "utf8");
const common = fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8");
const token = "a".repeat(64);
const connection = "b".repeat(64);

async function loadPlayer(result, savedToken = token, storageBlocked = false) {
  const values = new Map([
    ["storybridge.code-player", JSON.stringify({ mode: "story", token: savedToken })],
    ["storybridge.connection." + token, connection]
  ]);
  const active = new Map([["storybridge.code-player", JSON.stringify({ mode: "story", token })]]);
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const classes = new Set(id === "retry-connection" ? ["hidden"] : []);
      elements.set(id, {
        textContent: "",
        classList: {
          add: value => classes.add(value),
          remove: value => classes.delete(value),
          contains: value => classes.has(value),
          toggle: (value, force) => force ? classes.add(value) : classes.delete(value)
        },
        addEventListener() {},
        querySelector: selector => element(id + selector)
      });
    }
    return elements.get(id);
  }
  const window = {
    location: {
      search: "", hash: "", pathname: "/player.html",
      href: "https://example.test/player.html",
      replace: url => { window.destination = url; }
    },
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => {
        if (storageBlocked) throw new Error("Storage unavailable");
        values.delete(key);
      }
    },
    sessionStorage: {
      getItem: key => active.get(key) || null,
      setItem: (key, value) => active.set(key, value),
      removeItem: key => {
        if (storageBlocked) throw new Error("Storage unavailable");
        active.delete(key);
      }
    },
    history: { replaceState() {} },
    setInterval: () => 1,
    clearInterval() {}
  };
  const context = {
    window, document: {hidden: false, getElementById: element, addEventListener() {}}, URL, URLSearchParams, console
  };
  vm.runInNewContext(common, context);
  window.StoryBridge.getClient = () => ({rpc: async () => result});
  vm.runInNewContext(script, context);
  await new Promise(resolve => setImmediate(resolve));
  return {window, values, element};
}

test("host-ended and player-completed adventures return players to codes", async () => {
  for (const data of [{ended_by_parent: true}, {completed_by_players: true}]) {
    const player = await loadPlayer({data, error: null});
    assert.equal(player.window.destination, "https://example.test/player.html");
    assert.equal(player.values.has("storybridge.connection." + token), false);
    assert.equal(player.values.has("storybridge.code-player"), false);
  }
});

test("an end racing with a player request returns to codes without deleting another saved adventure", async () => {
  const otherToken = "c".repeat(64);
  const player = await loadPlayer({data: null, error: {message: "Adventure has ended"}}, otherToken);
  assert.equal(player.window.destination, "https://example.test/player.html");
  assert.equal(JSON.parse(player.values.get("storybridge.code-player")).token, otherToken);
  assert.equal(player.values.has("storybridge.connection." + token), false);
});

test("a manually released connection still offers reconnection instead of ending the adventure", async () => {
  const player = await loadPlayer({data: null, error: {message: "Player connection released"}});
  assert.equal(player.window.destination, undefined);
  assert.equal(JSON.parse(player.values.get("storybridge.code-player")).token, token);
  assert.equal(player.element("retry-connection").classList.contains("hidden"), false);
  assert.equal(player.element("timer-pill").classList.contains("hidden"), true);
  assert.match(player.element("child-message.lead").textContent, /Rejoin my adventure.*Story Master/);
  assert.doesNotMatch(player.element("child-message.lead").textContent, /progress is saved/i);
});

test("connection loss gives a retry action without claiming unconfirmed progress was saved", async () => {
  const player = await loadPlayer({data: null, error: {message: "Failed to fetch"}});
  assert.match(player.element("child-message.lead").textContent, /internet.*Rejoin my adventure.*Story Master/);
  assert.doesNotMatch(player.element("child-message.lead").textContent, /progress is saved/i);
  assert.equal(player.element("retry-connection").classList.contains("hidden"), false);
  const notices = [], context = {story: {}, connectionBlocked: false, lastConnectionToast: 0,
    Date: class extends Date { static now() { return 20000; } },
    window: {StoryBridge: {toast: text => notices.push(text)}}};
  vm.runInNewContext(script.slice(script.indexOf("  function showConnectionLost("),
    script.indexOf("  async function toggleTimer(")), context);
  context.showConnectionLost();
  assert.match(notices[0], /keep trying.*internet.*Story Master/);
  assert.doesNotMatch(notices[0], /safe|saved/i);
});

test("storage failure shows a useful ending message rather than hiding the code form", async () => {
  const player = await loadPlayer({data: {ended_by_parent: true}, error: null}, token, true);
  assert.equal(player.window.destination, undefined);
  assert.match(player.element("child-message.lead").textContent, /browser storage/i);
  assert.equal(player.element("join-form").classList.contains("hidden"), false);
  assert.equal(player.element("timer-pill").classList.contains("hidden"), true);
});
