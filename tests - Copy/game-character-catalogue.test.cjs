const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("the code-screen catalogue lists both character sets with the same unique rings as the board", () => {
  function element() {
    return { children: [], style: { setProperty(key, value) { this[key] = value; } },
      appendChild(child) { this.children.push(child); }, setAttribute() {},
      addEventListener(_name, listener) { this.click = listener; },
      showModal() { this.open = true; }, close() { this.open = false; } };
  }
  const lists = { "game-child-characters": element(), "game-adult-characters": element() };
  for (const id of ["game-character-catalogue", "game-character-catalogue-open", "game-character-catalogue-close"]) lists[id] = element();
  const context = { window: {}, document: { getElementById: id => lists[id], createElement: element } };
  for (const name of ["game-board", "game-character-catalogue"]) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", name + ".js"), "utf8"), context);
  }
  const colours = [];
  for (const [audience, id] of [["children", "game-child-characters"], ["adult", "game-adult-characters"]]) {
    const tokens = context.window.StoryBridgeBoard.tokensForAudience(audience);
    assert.equal(lists[id].children.length, 10);
    lists[id].children.forEach((entry, index) => {
      assert.equal(entry.children[1].textContent, tokens[index].name);
      assert.equal(entry.children[0].textContent, tokens[index].symbol);
      assert.equal(entry.children[0].style["--game-piece-colour"], tokens[index].colour);
      colours.push(tokens[index].colour);
    });
  }
  assert.equal(new Set(colours).size, 20);
  lists["game-character-catalogue-open"].click();
  assert.equal(lists["game-character-catalogue"].open, true);
  lists["game-character-catalogue-close"].click();
  assert.equal(lists["game-character-catalogue"].open, false);
});
