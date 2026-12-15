const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "service-status.js"), "utf8");

function harness(responses) {
  const calls = [];
  const listeners = {};
  function element(tag) {
    let text = "";
    return {
      tag, children: [],
      set textContent(value) { text = String(value); this.children = []; },
      get textContent() { return text + this.children.map(child => child.textContent).join(""); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; text = ""; }
    };
  }
  const summary = element("summary");
  const content = element("div");
  const document = {
    hidden: false,
    getElementById: id => id === "service-status-summary" ? summary : content,
    createElement: element,
    addEventListener(name, callback) { listeners[name] = callback; }
  };
  const window = {
    setTimeout, clearTimeout,
    setInterval(callback) { listeners.interval = callback; },
    addEventListener(name, callback) { listeners[name] = callback; }
  };
  const context = {
    window, document, AbortController, Date, Number, Set, Promise,
    console: {warn() {}},
    fetch: async (url, options) => {
      calls.push({url, options});
      const response = responses.find(entry => url.includes(entry.host));
      if (response.error) throw new Error("Offline");
      return {ok: true, json: async () => response.data};
    }
  };
  vm.runInNewContext(source, context);
  return {summary, content, calls, listeners, document};
}

const healthy = () => ({status: {indicator: "none", description: "All Systems Operational"}});

test("service notices show schedules, provider updates, and deduplicate maintenance", async () => {
  const start = "2026-12-16T01:00:00Z";
  const event = {
    id: "maintenance-1", name: "Supabase maintenance in ap-northeast-1", status: "in_progress",
    scheduled_for: start, scheduled_until: "2026-12-16T02:00:00Z",
    incident_updates: [{body: "Maintenance is in progress."}]
  };
  const unstructured = {
    id: "maintenance-2", name: "Another region", status: "in_progress",
    incident_updates: [
      {status: "maintenance_in_progress", body: "Maintenance has started."},
      {status: "maintenance_scheduled", body: "Scheduled from 14:15 to 15:15 UTC."}
    ]
  };
  const app = harness([
    {host: "supabase", data: {
      status: {indicator: "maintenance", description: "Under Maintenance"},
      incidents: [event], scheduled_maintenances: [event, unstructured]
    }},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(app.summary.textContent, /1 provider has reports/);
  assert.equal(app.content.textContent.split(event.name).length - 1, 1);
  assert.match(app.content.textContent, /Maintenance is in progress/);
  assert.match(app.content.textContent, /Scheduled from 14:15 to 15:15 UTC/);
  const localStart = new Date(start).toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short"
  });
  assert.ok(app.content.textContent.includes(localStart));
  assert.match(app.content.textContent, /ap-northeast-1/);
  assert.equal(app.calls.length, 3);
  for (const call of app.calls) {
    assert.equal(call.options.credentials, "omit");
    assert.equal(call.options.referrerPolicy, "no-referrer");
  }
});

test("unreachable or invalid provider status remains unknown and recovers on refresh", async () => {
  const responses = [
    {host: "supabase", error: true},
    {host: "openai", data: {status: {indicator: "none", description: "OK"}, incidents: {}}},
    {host: "githubstatus", data: healthy()}
  ];
  const app = harness(responses);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(app.summary.textContent, /2 statuses unavailable/);
  assert.equal(app.content.textContent.split("status is unknown").length - 1, 2);
  responses[0].error = false;
  responses[0].data = healthy();
  responses[1].data = healthy();
  app.listeners.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(app.summary.textContent, /no reports listed/);
  assert.equal(app.calls.length, 6);
});

test("hidden pages do not poll, and resume checks when visible", async () => {
  const app = harness([
    {host: "supabase", data: healthy()},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ]);
  await new Promise(resolve => setImmediate(resolve));
  app.document.hidden = true;
  app.listeners.interval();
  assert.equal(app.calls.length, 3);
  app.document.hidden = false;
  app.listeners.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.calls.length, 6);
});
