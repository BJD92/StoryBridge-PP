const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("sign-in offers a mode choice without interrupting an already selected Story Mode", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "host.js"), "utf8");
  const start = source.indexOf("  var storyModeSelected = false;");
  const end = source.indexOf("  function storyValues(", start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: false,
      classList: { toggle(_name, hidden) { elements.get(id).hidden = hidden; } },
    });
    return elements.get(id);
  }
  const context = { $: element };
  vm.runInNewContext(source.slice(start, end) + `
    this.signIn = () => setAuthenticated(true);
    this.signOut = () => setAuthenticated(false);
    this.chooseStory = () => { storyModeSelected = true; setAuthenticated(true); };
  `, context);
  context.signIn();
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  context.chooseStory();
  context.signIn();
  assert.equal(element("mode-chooser").hidden, true);
  assert.equal(element("studio").hidden, false);
  context.signOut();
  context.signIn();
  assert.equal(element("mode-chooser").hidden, false);
  assert.equal(element("studio").hidden, true);
  const html = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  assert.match(html, /id="choose-story-mode"/);
  assert.match(html, /href="game-host\.html">Game Mode \(In Development\)<\/a>/);
});
