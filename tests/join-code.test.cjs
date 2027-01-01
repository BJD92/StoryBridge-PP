const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const { TextEncoder, TextDecoder } = require("node:util");

const context = { window: { crypto: webcrypto }, URL, TextEncoder, TextDecoder };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
const storyBridge = context.window.StoryBridge;

test("host player tabs receive private join context without credentials in their URL", () => {
  const parent = new Map([["storybridge.host-join-code","ABCDE-FGHJK"],["storybridge.host-player","game"]]);
  const child = new Map([["storybridge.code-player","stale"],["storybridge.draw-host-player","stale"]]);
  const tab = {opener:context.window,sessionStorage:{
    setItem:(key,value)=>child.set(key,value),removeItem:key=>child.delete(key)},
    location:{replace(url){this.href=url;}},close(){this.closed=true;}};
  context.window.location={href:"https://example.test/game-host.html"};
  context.window.sessionStorage={getItem:key=>parent.get(key) ?? null};
  context.window.open=(url,target)=>{assert.equal(url,"about:blank");assert.equal(target,"_blank");return tab;};
  const playerTab=storyBridge.openHostPlayerTab();
  assert.equal(tab.opener,null);
  playerTab.navigate("player.html?join=1");
  assert.equal(tab.location.href,"https://example.test/player.html?join=1");
  assert.equal(child.get("storybridge.host-join-code"),"ABCDE-FGHJK");
  assert.equal(child.get("storybridge.host-player"),"game");
  assert.equal(child.has("storybridge.code-player"),false);
  assert.equal(child.has("storybridge.draw-host-player"),false);
  assert.equal(context.window.location.href,"https://example.test/game-host.html");
  parent.set("storybridge.code-player",JSON.stringify({mode:"game",token:"ab".repeat(32)}));
  parent.delete("storybridge.host-join-code");
  playerTab.navigate("game-player.html");
  assert.equal(child.get("storybridge.code-player"),parent.get("storybridge.code-player"));
  assert.equal(child.has("storybridge.host-join-code"),false);
  playerTab.close();
  assert.throws(()=>playerTab.navigate("game-player.html"),/player tab was closed/);
});

test("a blocked host player popup reports recovery instead of leaving the studio", () => {
  context.window.open=()=>null;
  assert.throws(()=>storyBridge.openHostPlayerTab(),/Allow pop-ups for StoryBridge/);
});

test("player codes are readable and normalize pasted formatting", () => {
  const code = storyBridge.makeJoinCode();
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
  assert.equal(storyBridge.normalizeJoinCode(` ${code.slice(0, 5).toLowerCase()}-${code.slice(5)} `), code);
});

test("a player token can be recovered only with its code and intact encrypted data", async () => {
  const token = "ab".repeat(32);
  const code = storyBridge.makeJoinCode();
  const encrypted = await storyBridge.encryptJoinToken(code, token);
  assert.match(encrypted.encryptedToken, /^[a-f0-9]{160}$/);
  assert.match(encrypted.iv, /^[a-f0-9]{24}$/);
  assert.equal(await storyBridge.decryptJoinToken(code, encrypted.encryptedToken, encrypted.iv), token);
  const wrongCode = (code[0] === "A" ? "B" : "A") + code.slice(1);
  await assert.rejects(storyBridge.decryptJoinToken(wrongCode, encrypted.encryptedToken, encrypted.iv));
  const tampered = (encrypted.encryptedToken[0] === "0" ? "1" : "0") + encrypted.encryptedToken.slice(1);
  await assert.rejects(storyBridge.decryptJoinToken(code, tampered, encrypted.iv));
});

function invitationShareApp() {
  const copied = [], errors = [], buttons = [], lists = {}, statuses = {};
  const modes = [
    ["participant-links", "participant-share-status"],
    ["game-invitations", "game-share-status"],
    ["draw-invitations", "draw-share-status"],
    ["guess-invitations", "guess-share-status"],
  ];
  function row(name, code, disabled = false) {
    const elements = {
      strong: { textContent: name },
      ".join-code-value": { textContent: code },
      ".join-code-row button": { disabled },
    };
    return { elements, querySelector: selector => elements[selector] };
  }
  for (const [id, statusId] of modes) {
    const rows = [row("Ada", "ABCDE-FGHJK"), row("Pip", "LMNPQ-RSTUV")];
    lists[id] = { dataset: { expectedCount: "2" }, rows, querySelectorAll() { return this.rows; } };
    statuses[statusId] = { textContent: "" };
    buttons.push({
      dataset: { invitationList: id, invitationStatus: statusId },
      addEventListener(_type, listener) { this.click = listener; },
    });
  }
  const clipboard = { async writeText(text) { copied.push(text); } };
  const context = {
    document: {
      querySelectorAll: () => buttons,
      getElementById: id => lists[id] || statuses[id],
    },
    window: { location: { href: "https://example.test/host.html" } },
    navigator: { clipboard }, URL,
    console: { error(...args) { errors.push(args); } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "invitation-share.js"), "utf8"), context);
  return { buttons, lists, statuses, clipboard, copied, errors };
}

test("bulk invitation copying includes every displayed name and code with the join link and safety notice in all modes", async () => {
  const { buttons, statuses, copied } = invitationShareApp();
  for (const button of buttons) {
    await button.click();
    assert.match(statuses[button.dataset.invitationStatus].textContent, /copied.*trusted group/i);
  }
  assert.equal(copied.length, 4);
  for (const text of copied) {
    assert.match(text, /https:\/\/example\.test\/player\.html\?join=1/);
    assert.match(text, /Ada: ABCDE-FGHJK\nPip: LMNPQ-RSTUV/);
    assert.match(text, /used once/);
    assert.match(text, /one active device connection/);
    assert.match(text, /Anyone with a code may use it first/);
    assert.match(text, /already been used or no longer works/);
  }
});

test("bulk copying refuses incomplete, unavailable or currently generating codes", async () => {
  const { buttons, lists, statuses, copied } = invitationShareApp();
  const list = lists["participant-links"], button = buttons[0];
  list.rows.pop();
  await button.click();
  assert.match(statuses["participant-share-status"].textContent, /complete player list isn't available/);
  list.dataset.expectedCount = "1";
  list.rows[0].elements[".join-code-row button"].disabled = true;
  await button.click();
  assert.match(statuses["participant-share-status"].textContent, /Not all player codes are available/);
  list.rows[0].elements[".join-code-row button"].disabled = false;
  list.rows[0].elements[".join-code-value"].textContent = "No code shown";
  await button.click();
  assert.equal(copied.length, 0);
  list.dataset.invitationsOpen = "false";
  await button.click();
  assert.match(statuses["participant-share-status"].textContent, /Invitations are closed/);
});

test("bulk copying reads replacement codes at click time and reports clipboard failures", async () => {
  const { buttons, lists, statuses, clipboard, copied, errors } = invitationShareApp();
  lists["game-invitations"].rows[0].elements[".join-code-value"].textContent = "WXYZ2-34567";
  await buttons[1].click();
  assert.match(copied[0], /Ada: WXYZ2-34567/);
  clipboard.writeText = async () => { throw new Error("Clipboard unavailable"); };
  await buttons[2].click();
  assert.match(statuses["draw-share-status"].textContent, /Copy wasn't available/);
  assert.equal(buttons[2].disabled, false);
  assert.equal(errors.length, 1);
});
