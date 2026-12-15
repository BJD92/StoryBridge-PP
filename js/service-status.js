(function () {
  "use strict";

  var summary = document.getElementById("service-status-summary");
  var content = document.getElementById("service-status-content");
  if (!summary || !content) return;

  var providers = [
    {name: "Supabase", url: "https://status.supabase.com/api/v2/summary.json", page: "https://status.supabase.com/"},
    {name: "OpenAI", url: "https://status.openai.com/api/v2/summary.json", page: "https://status.openai.com/"},
    {name: "GitHub", url: "https://www.githubstatus.com/api/v2/summary.json", page: "https://www.githubstatus.com/"}
  ];
  var states = providers.map(function () { return {loading: true}; });
  var checking = false;

  function add(parent, tag, text, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text;
    parent.appendChild(node);
    return node;
  }

  function eventList(data) {
    var seen = new Set();
    return (data.incidents || []).concat(data.scheduled_maintenances || []).filter(function (event) {
      if (!event || typeof event !== "object" || typeof event.name !== "string" ||
          /^(resolved|completed|postmortem)$/i.test(event.status || "")) return false;
      if (event.id && seen.has(event.id)) return false;
      if (event.id) seen.add(event.id);
      return true;
    });
  }

  function localTime(value) {
    if (typeof value !== "string" || !value) return "";
    var date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short"
    });
  }

  function renderEvent(parent, event) {
    var item = add(parent, "li", "");
    add(item, "strong", event.name);
    var start = localTime(event.scheduled_for);
    var end = localTime(event.scheduled_until);
    if (start || end) {
      add(item, "p", (start ? "Starts: " + start : "Start time not provided") +
        (end ? " · Ends: " + end : " · End time not provided"));
    } else {
      add(item, "p", "Times, if announced, are in the provider's update or status page.");
    }
    var updates = Array.isArray(event.incident_updates) ? event.incident_updates : [];
    var latest = updates.find(function (update) { return update && typeof update.body === "string" && update.body.trim(); });
    var scheduled = updates.find(function (update) {
      return update && update.status === "maintenance_scheduled" &&
        typeof update.body === "string" && update.body.trim();
    });
    if (latest) add(item, "p", latest.body, "service-status-update");
    if (scheduled && scheduled !== latest && (!start || !end)) {
      add(item, "p", scheduled.body, "service-status-update");
    }
  }

  function render() {
    var reports = 0;
    var unknown = 0;
    var loading = 0;
    content.replaceChildren();
    add(content, "p", "Provider reports may be delayed or unrelated to StoryBridge. " +
      "Supabase project region: ap-northeast-1; reports can include other regions.");
    providers.forEach(function (provider, index) {
      var state = states[index];
      var section = add(content, "section", "", "service-status-provider");
      var heading = add(section, "h3", provider.name + " ");
      var link = add(heading, "a", "Official status");
      link.href = provider.page;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      if (state.loading) {
        loading++;
        add(section, "p", "Checking provider status…");
      } else if (state.error) {
        unknown++;
        add(section, "p", "Could not check this provider. Its status is unknown.");
      } else {
        var events = eventList(state.data);
        var indicator = state.data.status.indicator;
        if (events.length || indicator !== "none") reports++;
        add(section, "p", "Provider reports: " + state.data.status.description + ".");
        if (events.length) {
          var list = add(section, "ul", "");
          events.forEach(function (event) { renderEvent(list, event); });
        } else {
          add(section, "p", "No current incidents or scheduled maintenance listed.");
        }
      }
    });
    var parts = [];
    if (reports) parts.push(reports + (reports === 1 ? " provider has reports" : " providers have reports"));
    if (unknown) parts.push(unknown + (unknown === 1 ? " status unavailable" : " statuses unavailable"));
    if (loading) parts.push("checking");
    summary.textContent = "Service status: " + (parts.length ? parts.join(" · ") : "no reports listed");
  }

  async function check(provider) {
    var timeout;
    try {
      if (typeof AbortController !== "function") throw new Error("Status checks are not supported in this browser.");
      var controller = new AbortController();
      timeout = window.setTimeout(function () { controller.abort(); }, 8000);
      var response = await fetch(provider.url, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"
      });
      if (!response.ok) throw new Error("Status request failed: " + response.status);
      var data = await response.json();
      if (!data || !data.status || typeof data.status.indicator !== "string" ||
          typeof data.status.description !== "string" ||
          (data.incidents !== undefined && !Array.isArray(data.incidents)) ||
          (data.scheduled_maintenances !== undefined && !Array.isArray(data.scheduled_maintenances))) {
        throw new Error("Invalid status response.");
      }
      return {data: data};
    } catch (error) {
      console.warn("Could not check " + provider.name + " status", error);
      return {error: true};
    } finally {
      if (timeout) window.clearTimeout(timeout);
    }
  }

  async function refresh() {
    if (checking || document.hidden) return;
    checking = true;
    try {
      await Promise.all(providers.map(async function (provider, index) {
        states[index] = await check(provider);
        render();
      }));
    } finally {
      checking = false;
    }
  }

  render();
  refresh();
  window.setInterval(refresh, 300000);
  window.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) refresh();
  });
}());
