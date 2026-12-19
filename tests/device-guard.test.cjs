const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "..", "js", "device-guard.js"), "utf8");

function app(width, height, embedded = false) {
  const events = {}, classes = new Set(), layers = [];
  let observe;
  function element(tag) {
    return {
      tagName: tag.toUpperCase(), children: [], inert: false, open: false, handlers: {},
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
      setAttribute(key, value) { this[key] = value; },
      addEventListener(key, handler) { this.handlers[key] = handler; },
      showModal() { this.open = true; layers.push(this); },
      close() { this.open = false; if (this.handlers.close) this.handlers.close(); },
      focus() {},
    };
  }
  const content = element("main"), reserved = element("section"), body = element("body");
  content.formValue = "Unsaved adventure";
  reserved.inert = true;
  body.append(content, reserved);
  const window = { innerWidth: width, innerHeight: height,
    frameElement: embedded ? { id: "reference-frame" } : null,
    addEventListener(key, handler) { events[key] = handler; } };
  vm.runInNewContext(source, { window, document: { body, createElement: element,
    documentElement: { classList: { add: value => classes.add(value), remove: value => classes.delete(value) } } },
    MutationObserver: class { constructor(callback) { observe = callback; } observe() {} } });
  return { window, content, reserved, body, events, classes, layers, element,
    guard: body.children[2], mutations: records => observe(records),
    resize(w, h) { window.innerWidth = w; window.innerHeight = h; events.resize(); } };
}

test("landscape access respects exact minimum dimensions, not device models", () => {
  for (const [w, h, allowed] of [[600, 280, true], [599, 280, false], [600, 279, false],
    [657, 416, true], [882, 344, true], [780, 360, true], [780, 300, true], [932, 430, true],
    [844, 390, true], [1024, 768, true], [1366, 1024, true], [1920, 1080, true], [800, 800, false]]) {
    const page = app(w, h);
    assert.equal(page.guard.open, !allowed, `${w} x ${h}`);
    assert.equal(page.content.inert, !allowed);
  }
});

test("all fully specified phone references are usable in landscape and blocked in portrait", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "language-device-help.html"), "utf8");
  const tables = Array.from(html.matchAll(/<table class="device-reference">([\s\S]*?)<\/table>/g));
  assert.equal(tables.length, 4);
  for (const table of tables) {
    const sizes = Array.from(table[1].matchAll(/(\d+) × (\d+)/g));
    assert.ok(sizes.length > 0);
    for (const [, w, h] of sizes) {
      assert.equal(app(Number(h), Number(w)).guard.open, false, `${h} x ${w}`);
      assert.equal(app(Number(w), Number(h)).guard.open, true, `${w} x ${h}`);
    }
  }
});

test("portrait blocks controls and rotation restores unsaved state and previous inert values", () => {
  const page = app(430, 932);
  assert.equal(page.guard.children[0].children[1].textContent, "Turn your screen sideways");
  let prevented = false;
  page.guard.handlers.cancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  page.resize(932, 430);
  assert.equal(page.guard.open, false);
  assert.equal(page.content.inert, false);
  assert.equal(page.reserved.inert, true);
  assert.equal(page.content.formValue, "Unsaved adventure");
  page.resize(270, 844);
  assert.equal(page.guard.children[0].children[1].textContent, "Use a larger screen");
  assert.equal(page.content.inert, true);
});

test("new dialogs remain intact but cannot cover or bypass the device guard", () => {
  const page = app(270, 844), dialog = page.element("dialog");
  page.body.appendChild(dialog);
  dialog.showModal();
  page.mutations([{ type: "attributes", target: dialog }]);
  assert.equal(dialog.open, true);
  assert.equal(dialog.inert, true);
  assert.equal(page.layers.at(-1), page.guard);
  page.resize(1024, 768);
  assert.equal(dialog.open, true);
  assert.equal(dialog.inert, false);
});

test("internal reference frames inherit the outer check and keyboard visual resizing does not block a valid layout", () => {
  const reference = app(600, 300, true);
  assert.equal(reference.guard, undefined);
  const page = app(932, 430);
  page.window.visualViewport = { width: 932, height: 180 };
  page.events.resize();
  assert.equal(page.guard.open, false);
});
