(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var client, user = null, version = 0, cursor = null, busy = false, admin = false;
  var status = $("chat-review-status"), list = $("chat-review-list");
  function setBusy(value) {
    busy = value;
    $("chat-review-load").disabled = value;
    $("chat-review-more").disabled = value;
    $("chat-review-signin").querySelector("button").disabled = value;
  }
  function authChanged(session) {
    version++;
    user = session && session.user ? session.user : null;
    cursor = null; admin = false; list.replaceChildren();
    $("chat-review-more").hidden = true;
    $("chat-review-signin").hidden = Boolean(user);
    $("chat-review-controls").hidden = !user;
    setBusy(false);
    status.textContent = user ? "Select View blocked messages when you are ready." : "Sign in to review your sessions.";
  }
  function validFlag(item) {
    return item && typeof item.id === "string" && typeof item.mode === "string" &&
      typeof item.session_id === "string" && typeof item.sender_name === "string" &&
      typeof item.body === "string" && typeof item.created_at === "string" &&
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
    var body = document.createElement("p");
    body.className = "chat-review-message";
    body.textContent = item.body;
    article.append(title, meta, body);
    if (admin) {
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
    }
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
      admin = result.data.admin;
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
  $("chat-review-signin").addEventListener("submit", async function (event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    var current = version;
    try {
      var result = await client.auth.signInWithPassword({
        email: $("chat-review-email").value.trim(), password: $("chat-review-password").value
      });
      $("chat-review-password").value = "";
      if (result.error) throw result.error;
      if (!result.data || !result.data.session) throw new Error("Sign-in could not be confirmed.");
      if (current === version) authChanged(result.data.session);
    } catch (error) {
      $("chat-review-password").value = "";
      if (current === version) {
        status.textContent = "Sign-in failed. Check your account and try again.";
        setBusy(false);
      }
    }
  });
  async function init() {
    if (!window.STORYBRIDGE_CONFIG || window.STORYBRIDGE_CONFIG.personalChatPreview !== true) {
      status.textContent = "Chat safety review is not available.";
      return;
    }
    client = window.StoryBridge.getClient();
    client.auth.onAuthStateChange(function (_event, session) { authChanged(session); });
    var current = version;
    var result = await client.auth.getSession();
    if (result.error) throw result.error;
    if (current === version) authChanged(result.data.session);
  }
  init().catch(function (error) {
    console.error("Could not start chat safety review", error.name);
    status.textContent = "Could not start safety review. Check your connection and try again.";
  });
}());
