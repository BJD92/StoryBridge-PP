const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

function viewer(supportsDialog = true, confirmResult = false) {
  const events = {};
  const link = {
    href: "https://example.test/terms.html?v=2026-12-17.1&from=studio",
    addEventListener(name, callback) { this[name] = callback; },
    getAttribute() { return "Terms and Privacy"; },
    focus() { this.focused = true; }
  };
  const dialog = {
    addEventListener(name, callback) { events[name] = callback; },
    close() { this.open = false; events.close(); }
  };
  if (supportsDialog) dialog.showModal = function () { this.open = true; };
  const frame = {};
  const title = {};
  const back = {
    addEventListener(name, callback) { this[name] = callback; },
    focus() { this.focused = true; }
  };
  const nodes = { "reference-dialog": dialog, "reference-frame": frame, "reference-title": title, "reference-back": back };
  const document = {
    getElementById(id) { return nodes[id]; },
    querySelectorAll() { return [link]; }
  };
  vm.runInNewContext(script("reference-viewer.js"), { document, window: { confirm: () => confirmResult }, URL });
  return { link, dialog, frame, title, back, events };
}

function click(overrides = {}) {
  return Object.assign({ button: 0, preventDefault() { this.defaultPrevented = true; } }, overrides);
}

test("reference panel preserves the page and returns focus to its link", () => {
  const app = viewer();
  const event = click();
  app.link.click(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(app.dialog.open, true);
  assert.equal(app.title.textContent, "Terms and Privacy");
  assert.equal(new URL(app.frame.src).searchParams.get("embedded"), "1");
  assert.equal(new URL(app.frame.src).searchParams.get("v"), "2026-12-17.1");
  assert.equal(app.back.focused, true);
  app.back.click();
  assert.equal(app.dialog.open, false);
  assert.equal(app.frame.src, "about:blank");
  assert.equal(app.link.focused, true);
  app.link.click(click());
  let prevented = false;
  app.events.keydown({ key: "Escape", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(app.dialog.open, false);
});

test("unsupported dialogs warn before leaving; modified clicks retain browser behavior", () => {
  const unsupported = viewer(false);
  const event = click();
  unsupported.link.click(event);
  assert.equal(event.defaultPrevented, true);
  const accepted = click();
  viewer(false, true).link.click(accepted);
  assert.notEqual(accepted.defaultPrevented, true);
  const modified = click({ ctrlKey: true });
  viewer().link.click(modified);
  assert.notEqual(modified.defaultPrevented, true);
});

test("reference pages return to their source and reject unknown destinations", () => {
  function run(query, embedded) {
    const links = [{}, {}];
    const studio = { classList: { add(name) { this.added = name; } } };
    const classes = [];
    const document = {
      documentElement: { classList: { add(name) { classes.push(name); } } },
      querySelectorAll(selector) { return selector === ".reference-return" ? links : [studio]; }
    };
    const top = {};
    const window = { location: { search: query }, top, self: embedded ? {} : top };
    vm.runInNewContext(script("reference-page.js"), { document, window, URLSearchParams });
    return { links, studio, classes };
  }
  assert.equal(run("?from=player", false).links[0].href, "story.html");
  assert.equal(run("?from=game-studio", false).links[0].href, "game-host.html");
  assert.equal(run("?from=game-player", false).links[0].href, "game-player.html");
  const embedded = run("?from=studio&embedded=1", true);
  assert.equal(embedded.links[1].href, "host.html");
  assert.equal(embedded.studio.classList.added, "hidden");
  assert.deepEqual(embedded.classes, ["reference-embedded"]);
  assert.equal(run("?from=__proto__&embedded=1", false).links[0].href, "index.html");
  assert.deepEqual(run("?embedded=1", false).classes, []);
});

test("the game player opens a dedicated rules guide in the reference dialog", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "game-player.html"), "utf8");
  const guide = fs.readFileSync(path.join(__dirname, "..", "game-player-help.html"), "utf8");
  assert.match(html, /href="game-player-help\.html\?from=game-player&amp;v=session-lifecycle1" data-reference-title="How to Play: Game Mode"/);
  const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf('<dialog class="reference-dialog"'));
  assert.ok(header.indexOf('id="game-narration"') < header.indexOf('data-reference-title="How to Play: Game Mode"'));
  assert.ok(header.indexOf('data-reference-title="How to Play: Game Mode"') < header.indexOf('href="story.html?join=1"'));
  assert.match(html, /js\/reference-viewer\.js\?v=2/);
  assert.match(html, /id="reference-dialog"/);
  assert.match(guide, /Roll the dice/);
  assert.match(guide, /6 points/);
  assert.match(guide, /What information is used/i);
  assert.doesNotMatch(html, /What information is used/i);
  assert.doesNotMatch(guide, /Create and prepare game/);
});

test("language and device help opens from each requested page without leaving it", () => {
  for (const [page, source] of [["index.html", "home"], ["host.html", "studio"], ["story.html", "player"], ["game-host.html", "game-studio"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const header = html.slice(html.indexOf('<header class="topbar'), html.indexOf("<main"));
    assert.ok(header.includes(`href="language-device-help.html?from=${source}" data-reference-title="Language &amp; Device Help"`), page);
    assert.match(html, /js\/reference-viewer\.js\?v=2/);
    assert.match(html, /id="reference-dialog"/);
  }
});

test("the home page opens How to Play in the existing reference panel", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /href="how-to-play\.html\?from=home" data-reference-title="How to Play"/);
  assert.match(html, /js\/reference-viewer\.js\?v=2/);
  assert.match(html, /id="reference-dialog"/);
});

test("studio guides select their own mode and the home guide remains combined", () => {
  for (const [page, source, mode] of [["host.html", "studio", "story"], ["game-host.html", "game-studio", "game"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    assert.ok(html.includes(`href="how-to-play.html?from=${source}&amp;mode=${mode}"`), page);
  }
  function selectedMode(query) {
    const root = { dataset: {} };
    vm.runInNewContext(script("guide-mode.js"), {
      document: { documentElement: root }, window: { location: { search: query } }, URLSearchParams
    });
    return root.dataset.guideMode;
  }
  assert.equal(selectedMode("?from=studio&mode=story&embedded=1"), "story");
  assert.equal(selectedMode("?from=game-studio&mode=game&embedded=1"), "game");
  assert.equal(selectedMode("?from=home"), undefined);
  assert.equal(selectedMode("?mode=unexpected"), undefined);
});
