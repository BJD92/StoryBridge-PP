(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, user = null, version = 0, cursor = null, busy = false;
  var status = $("chat-review-status"), list = $("chat-review-list");
  function setBusy(value) {
    busy = value;
    $("chat-review-load").disabled = value;
    $("chat-review-more").disabled = value;
  }
  async function authChanged(session) {
    var current = ++version;
    user = session && session.user ? session.user : null;
    cursor = null; list.replaceChildren();
    $("chat-review-more").hidden = true;
    $("chat-review-panel").hidden = true;
    setBusy(false);
    status.textContent = "";
    if (!user) return;
    try {
      var result = await client.rpc("personal_chat_is_safety_admin");
      if (result.error) throw result.error;
      if (typeof result.data !== "boolean") throw new Error("Invalid access response.");
      if (current !== version) return;
      $("chat-review-panel").hidden = !result.data;
      status.textContent = result.data ? "Select View blocked messages when you are ready." : "";
    } catch (error) {
      console.error("Could not check chat safety administrator access", error.name);
      if (current === version) {
        $("chat-review-panel").hidden = false;
        status.textContent = "Could not check chat safety access. Refresh or contact support.";
        $("chat-review-load").disabled = true;
      }
    }
  }
  function validFlag(item) {
    return item && typeof item.id === "string" && typeof item.mode === "string" &&
      typeof item.session_id === "string" && typeof item.sender_name === "string" &&
      typeof item.body === "string" && typeof item.created_at === "string" &&
      (item.host_name === null || typeof item.host_name === "string") &&
      (item.host_email === null || typeof item.host_email === "string") &&
      Array.isArray(item.categories) && item.categories.every(function (category) { return typeof category === "string"; });
  }
  function card(item) {
    var article = document.createElement("article");
    article.className = "chat-review-entry";
    var title = document.createElement("h2");
    title.textContent = item.sender_name + " - " + item.mode + " session";
    var meta = document.createElement("p");
    meta.textContent = "Recorded " + new Date(item.created_at).toLocaleString() +
      " | Session " + item.session_id + " | Categories: " + item.categories.join(", ");
    var host = document.createElement("p");
    host.textContent = "Host: " + (item.host_name || "Name unavailable") + " | " +
      (item.host_email || "Email unavailable");
    var body = document.createElement("p");
    body.className = "chat-review-message";
    body.textContent = item.body;
    article.append(title, meta, host, body);
    var remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-outline";
    remove.textContent = "Mark reviewed and delete";
    remove.addEventListener("click", async function () {
      if (busy || !window.confirm("Mark this incident reviewed and permanently delete its stored message?")) return;
      var current = version;
      setBusy(true);
      try {
        var result = await client.rpc("personal_chat_review_delete", {p_incident_id: item.id});
        if (result.error) throw result.error;
        if (result.data !== true) throw new Error("The incident was not found or was already deleted.");
        if (current !== version) return;
        article.remove();
        status.textContent = "Incident marked reviewed and deleted.";
      } catch (error) {
        if (current === version) status.textContent = "Could not delete the incident. " + (error.message || "Try again.");
      } finally { if (current === version) setBusy(false); }
    });
    article.appendChild(remove);
    return article;
  }
  async function load(older) {
    if (!user || busy || (older && !cursor)) return;
    var current = version;
    setBusy(true);
    status.textContent = "Loading blocked messages...";
    try {
      var args = older ? {p_before_time: cursor.created_at, p_before_id: cursor.id} : {};
      var result = await client.rpc("personal_chat_review_list", args);
      if (result.error) throw result.error;
      if (!result.data || typeof result.data.admin !== "boolean" || !Array.isArray(result.data.flags) ||
          !result.data.flags.every(validFlag)) throw new Error("Invalid review response.");
      if (current !== version) return;
      if (result.data.admin !== true) throw new Error("Safety administrator access required.");
      if (!older) list.replaceChildren();
      result.data.flags.forEach(function (item) { list.appendChild(card(item)); });
      cursor = result.data.flags.length ? result.data.flags[result.data.flags.length - 1] : null;
      $("chat-review-more").hidden = result.data.flags.length < 100;
      status.textContent = result.data.flags.length ? "Blocked messages loaded." :
        (older ? "No more blocked messages." : "No blocked messages to review.");
    } catch (error) {
      if (current === version) status.textContent = "Could not load blocked messages. " + (error.message || "Try again.");
    } finally { if (current === version) setBusy(false); }
  }
  $("chat-review-load").addEventListener("click", function () { load(false); });
  $("chat-review-more").addEventListener("click", function () { load(true); });
  async function init() {
    client = window.StoryBridge.getClient();
    client.auth.onAuthStateChange(function (_event, session) {
      window.setTimeout(function () { authChanged(session); }, 0);
    });
    var current = version;
    var result = await window.StoryBridge.getHostSession(client);
    if (result.error) throw result.error;
    if (current === version) await authChanged(result.data.session);
  }
  init().catch(function (error) {
    console.error("Could not start chat safety review", error.name);
    $("chat-review-panel").hidden = false;
    $("chat-review-load").disabled = true;
    status.textContent = "Could not start safety review. Check your connection and try again.";
  });
}());
