const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function app(small = true) {
  let document;
  class Node {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.events = {};
      this.style = {};
      this.open = false;
      this.rect = { top: 0, bottom: 60 };
    }
    append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
    appendChild(node) { node.remove(); this.children.push(node); node.parentNode = this; node.parentElement = this; }
    insertBefore(node, before) {
      node.remove();
      const index = before ? this.children.indexOf(before) : this.children.length;
      this.children.splice(index, 0, node);
      node.parentNode = this;
      node.parentElement = this;
    }
    remove() {
      if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
      this.parentNode = null;
      this.parentElement = null;
    }
    get nextSibling() {
      return this.parentNode ? this.parentNode.children[this.parentNode.children.indexOf(this) + 1] : null;
    }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    addEventListener(name, handler) { this.events[name] = handler; }
    focus() { document.activeElement = this; }
    matches() { return this.tagName === "INPUT"; }
    getBoundingClientRect() { return this.rect; }
    querySelector(selector) { return selector === ".game-player-actions" ? null : primary; }
    querySelectorAll() { return [language, service]; }
    scrollBy(options) {
      this.scrolled = (this.scrolled || 0) + options.top;
      field.rect = { top: field.rect.top - options.top, bottom: field.rect.bottom - options.top };
    }
  }
  const toolbar = new Node("DIV");
  const primary = new Node("BUTTON");
  const language = new Node("A");
  const service = new Node("SECTION");
  service.hidden = true;
  toolbar.append(primary, language, service);
  const parent = new Node("DIV");
  const note = new Node("P");
  note.textContent = "Choose a name and a different token for every player before creating the game. To play along, select the Game Master option for Player 1.";
  const warning = new Node("P");
  warning.textContent = "Start the game when it is ready, then share each player's private code. Creating a new game ends your active games, even if preparation fails. Saved adventures are kept.";
  parent.append(note, warning);
  const field = new Node("INPUT");
  field.rect = { top: 300, bottom: 344 };
  const scroller = new Node("DIV");
  scroller.overflowY = "auto";
  scroller.scrollHeight = 800;
  scroller.clientHeight = 400;
  scroller.append(field);
  const profile = {
    matches: small,
    addEventListener(name, handler) { this.change = handler; }
  };
  document = {
    activeElement: null,
    blocked: false,
    modal: false,
    documentElement: { classList: { contains() { return document.blocked; } } },
    querySelector(selector) {
      if (selector === "dialog[open]") return this.modal;
      return toolbar;
    },
    querySelectorAll() { return [note, warning]; },
    createElement(tag) { return new Node(tag.toUpperCase()); },
    createComment() { return new Node("#comment"); },
    addEventListener(name, handler) { this[name] = handler; }
  };
  const window = {
    innerWidth: 430, innerHeight: 932,
    visualViewport: { height: 280, offsetTop: 0, addEventListener() {} },
    matchMedia() { return profile; },
    addEventListener() {},
    requestAnimationFrame(handler) { handler(); },
    scrollBy() { throw new Error("The scrollable form should handle the focus adjustment"); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "small-screen.js"), "utf8"), {
    document, window, getComputedStyle(node) { return { overflowY: node.overflowY || "visible" }; }
  });
  return { toolbar, primary, language, service, parent, note, warning, field, scroller, profile, document, window };
}

test("small menus reuse existing actions and restore their original desktop positions", () => {
  const state = app();
  const menu = state.toolbar.children.find(node => node.className === "small-screen-menu");
  assert.equal(menu.children[1].children[0], state.language);
  assert.equal(menu.children[1].children[1], state.service);
  assert.equal(state.service.hidden, true);
  menu.open = true;
  menu.children[0].rect = { top: 230, bottom: 274 };
  menu.events.toggle();
  assert.equal(menu.children[1].style.top, "auto");
  assert.equal(menu.children[1].style.bottom, "calc(100% + 6px)");
  state.document.click({ target: state.primary });
  assert.equal(menu.open, false);
  menu.open = true;
  state.document.modal = true;
  state.document.click({ target: state.primary });
  assert.equal(menu.open, true);
  menu.events.keydown({ key: "Escape", preventDefault() { throw new Error("Do not intercept the dialog"); } });
  assert.equal(menu.open, true);
  state.document.modal = false;
  menu.events.keydown({ key: "Escape", preventDefault() {} });
  assert.equal(menu.open, false);
  assert.equal(state.document.activeElement, menu.children[0]);
  state.profile.matches = false;
  state.profile.change();
  assert.deepEqual(state.toolbar.children.filter(node => node.tagName !== "#comment"), [state.primary, state.language, state.service]);
  assert.equal(state.document.activeElement, state.primary);
});

test("optional guidance expands without hiding privacy warnings or losing rotation state", () => {
  const state = app();
  const panel = state.note.parentNode;
  assert.equal(panel.tagName, "DETAILS");
  assert.equal(panel.open, false);
  assert.equal(state.warning.parentNode, state.parent);
  assert.match(state.parent.children[0].textContent, /^Choose a name/);
  panel.open = true;
  panel.events.toggle();
  state.profile.matches = false;
  state.profile.change();
  assert.equal(panel.open, true);
  state.profile.matches = true;
  state.profile.change();
  assert.equal(panel.open, true);
});

test("keyboard focus scrolls only obscured fields and never bypasses the device guard", () => {
  const state = app();
  state.document.activeElement = state.field;
  state.document.focusin();
  assert.equal(state.scroller.scrolled, 80);
  state.document.focusin();
  assert.equal(state.scroller.scrolled, 80);
  state.field.rect = { top: 300, bottom: 344 };
  state.document.blocked = true;
  state.document.focusin();
  assert.equal(state.scroller.scrolled, 80);
  state.document.blocked = false;
  state.profile.matches = false;
  state.window.visualViewport.height = 768;
  state.document.focusin();
  assert.equal(state.scroller.scrolled, 80);
});
