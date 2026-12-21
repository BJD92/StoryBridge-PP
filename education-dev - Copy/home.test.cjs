const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

function home(options = {}) {
  const status = { textContent: "" }, button = { addEventListener(_event, listener) { this.click = listener; } };
  const copied = [], shared = [], fields = [];
  const navigator = {};
  if (options.share) navigator.share = async data => { shared.push(data); return options.share(); };
  if (options.clipboard) navigator.clipboard = { writeText: async value => {
    copied.push(value);
    if (options.clipboardError) throw new Error("Clipboard unavailable");
  } };
  const document = {
    getElementById: id => id === "share-classroom" ? button : id === "share-classroom-status" ? status : null,
    createElement: () => ({ style: {}, setAttribute() {}, select() {} }),
    body: { appendChild: field => fields.push(field), removeChild() {} },
    execCommand: () => options.legacyCopy === true
  };
  const window = { isSecureContext: options.secure !== false,
    EDUCATION_LOCAL_CONFIG: options.noConfig ? null : { playerOrigin: "http://192.168.1.38:4399" } };
  vm.runInNewContext(source, { document, window, navigator, URL, console: { error() {} } });
  return { button, status, copied, shared, fields };
}

test("Share Classroom opens the native share sheet with the Educational join page", async () => {
  const page = home({ share: async () => {} });
  await page.button.click();
  assert.equal(page.shared[0].url, "http://192.168.1.38:4399/player.html");
  assert.match(page.shared[0].text, /classroom code/i);
  assert.equal(page.status.textContent, "");
});

test("Share Classroom copies the join page when sharing is unavailable", async () => {
  const page = home({ clipboard: true, share: async () => { throw new Error("Share unavailable"); } });
  await page.button.click();
  assert.deepEqual(page.copied, ["http://192.168.1.38:4399/player.html"]);
  assert.match(page.status.textContent, /sharing was unavailable.*link copied.*classroom code/i);
});

test("cancelled sharing does not copy, and a failed copy exposes the link", async () => {
  const cancelled = home({ clipboard: true, share: async () => { const error = new Error("Cancelled"); error.name = "AbortError"; throw error; } });
  await cancelled.button.click();
  assert.deepEqual(cancelled.copied, []);
  const failed = home({ secure: false });
  await failed.button.click();
  assert.match(failed.status.textContent, /couldn't copy automatically.*http:\/\/192\.168\.1\.38:4399\/player\.html/i);
  const missing = home({ noConfig: true });
  await missing.button.click();
  assert.match(missing.status.textContent, /link is unavailable/i);
});
