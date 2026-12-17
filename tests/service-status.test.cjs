const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "service-status.js"), "utf8");

function harness(responses, supportsDialog = true) {
  const calls = [];
  const listeners = {};
  function element(tag) {
    let text = "";
    return {
      tag, children: [], events: {}, dataset: {}, attributes: {}, hidden: false,
      set textContent(value) { text = String(value); this.children = []; },
      get textContent() { return text + this.children.map(child => child.textContent).join(""); },
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; text = ""; },
      addEventListener(name, callback) { this.events[name] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      getAttribute(name) { return this.attributes[name]; },
      focus() { this.focused = true; }
    };
  }
  const summary = element("button");
  summary.textContent = "Service Status";
  summary.hidden = true;
  const content = element("div");
  const fallback = element("details");
  const fallbackSummary = element("summary");
  fallbackSummary.textContent = "Service Status";
  const announcement = element("span");
  const dialog = element("dialog");
  const dialogContent = element("div");
  const close = element("button");
  if (supportsDialog) {
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; dialog.events.close(); };
  }
  const elements = {
    "service-status-summary": summary, "service-status-content": content,
    "service-status-fallback": fallback, "service-status-fallback-summary": fallbackSummary,
    "service-status-dialog": dialog, "service-status-dialog-content": dialogContent,
    "service-status-close": close, "service-status-announcement": announcement
  };
  const document = {
    hidden: false,
    getElementById: id => elements[id] || null,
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
  return {summary, content, calls, listeners, document, fallback, fallbackSummary, dialog, dialogContent, close, announcement};
}

const healthy = () => ({status: {indicator: "none", description: "All Systems Operational"}});

test("every page loads the service status control in its top ribbon", () => {
  for (const page of ["index.html", "host.html", "story.html", "admin.html", "our-story.html", "how-to-play.html", "terms.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const topbar = html.indexOf('<header class="topbar');
    const status = html.indexOf('id="service-status-summary"');
    assert.ok(topbar >= 0 && status > topbar && status < html.indexOf("<main"), page);
    assert.equal(html.split('id="service-status-summary"').length - 1, 1, page);
    assert.match(html, /js\/service-status\.js\?v=4/);
  }
});

test("every page shows the same two-line player and age guidance in its header", () => {
  let expected;
  for (const page of ["index.html", "host.html", "story.html", "admin.html", "our-story.html", "how-to-play.html", "terms.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const header = html.slice(html.indexOf('<header class="topbar'), html.indexOf("<main"));
    const info = header.match(/<div class="header-info">([\s\S]*?)<\/div>/);
    assert.ok(info, page);
    assert.equal((info[1].match(/<p>/g) || []).length, 2, page);
    if (expected === undefined) expected = info[1];
    assert.equal(info[1], expected, page);
  }
});

test("service status opens and closes a dialog, returning focus to its button", async () => {
  const app = harness([
    {host: "supabase", data: healthy()},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.fallback.hidden, true);
  assert.equal(app.summary.hidden, false);
  assert.equal(app.dialogContent.children[0], app.content);
  app.summary.events.click();
  assert.equal(app.dialog.open, true);
  app.close.events.click();
  assert.equal(app.dialog.open, false);
  assert.equal(app.summary.focused, true);
  app.summary.events.click();
  let prevented = false;
  app.dialog.events.keydown({key: "Escape", preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(app.dialog.open, false);
});

test("service status retains its disclosure when native dialogs are unavailable", async () => {
  const app = harness([
    {host: "supabase", data: healthy()},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ], false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.fallback.hidden, false);
  assert.equal(app.summary.hidden, true);
  assert.match(app.fallbackSummary.getAttribute("aria-label"), /no reports listed/);
  assert.equal(app.dialogContent.children.length, 0);
});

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
  assert.equal(app.summary.textContent, "Service Status");
  assert.equal(app.summary.dataset.level, "orange");
  assert.match(app.summary.getAttribute("aria-label"), /1 provider has reports/);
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
  assert.match(app.content.textContent, /Google AI \(board prototype\)/);
  assert.match(app.content.textContent, /not included in the status light/);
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
  assert.equal(app.summary.dataset.level, "grey");
  assert.match(app.summary.getAttribute("aria-label"), /2 statuses unavailable/);
  assert.equal(app.content.textContent.split("status is unknown").length - 1, 2);
  responses[0].error = false;
  responses[0].data = healthy();
  responses[1].data = healthy();
  app.listeners.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "green");
  assert.match(app.summary.getAttribute("aria-label"), /no reports listed/);
  assert.equal(app.calls.length, 6);
});

test("the light distinguishes all-critical reports from warnings and unknown statuses", async () => {
  const critical = () => ({status: {indicator: "critical", description: "Critical outage"}});
  const responses = [
    {host: "supabase", data: critical()},
    {host: "openai", data: critical()},
    {host: "githubstatus", data: critical()}
  ];
  const app = harness(responses);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "red");
  assert.match(app.summary.getAttribute("aria-label"), /all three providers report critical/);
  assert.equal(app.fallbackSummary.dataset.level, "red");
  assert.match(app.announcement.textContent, /critical outages/);
  responses[2].data = healthy();
  app.listeners.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "orange");
  responses[2].error = true;
  app.listeners.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "orange");
  assert.match(app.summary.getAttribute("aria-label"), /status unavailable/);
  responses[0].data = healthy();
  responses[1].data = healthy();
  app.listeners.interval();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "grey");
});

test("scheduled maintenance is a warning even when the provider otherwise reports normal", async () => {
  const app = harness([
    {host: "supabase", data: {...healthy(), scheduled_maintenances: [{name: "Planned work", status: "scheduled"}]}},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ]);
  assert.equal(app.summary.dataset.level, "grey");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "orange");
  assert.match(app.summary.getAttribute("aria-label"), /1 provider has reports/);
});

test("an unrecognized provider indicator is treated as unknown, not healthy", async () => {
  const app = harness([
    {host: "supabase", data: {status: {indicator: "unexpected", description: "Unknown"}}},
    {host: "openai", data: healthy()},
    {host: "githubstatus", data: healthy()}
  ]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.summary.dataset.level, "grey");
  assert.match(app.summary.getAttribute("aria-label"), /status unavailable/);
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
