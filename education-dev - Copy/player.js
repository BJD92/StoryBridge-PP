(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var timer = null, busy = false;
  var key = "storybridge-education-development-player";
  var token = sessionStorage.getItem(key) || "";
  function readSharedCode() {
    var params = new URLSearchParams(location.hash.slice(1));
    if (params.has("code")) {
      var code = params.get("code");
      $("code").value = window.StoryBridgeClassroomCode.format(code) || code;
    }
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  }
  readSharedCode();
  window.addEventListener("hashchange", readSharedCode);
  function showMessage(text, error) {
    $("message").textContent = text; $("message").dataset.error = error ? "true" : "false";
  }
  async function classroom(action, args) {
    var result = await fetch("/classroom/" + action, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args)
    });
    var data = await result.json();
    if (!result.ok) throw new Error(data.error || "Classroom request failed.");
    return data;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    try { await action(); }
    catch (error) { console.error("Player action failed", error); showMessage(error.message || "The action failed. Please try again.", true); }
    finally { busy = false; }
  }
  function showJoin() {
    clearInterval(timer); timer = null; token = "";
    $("nickname").value = "";
    $("greeting").textContent = "";
    sessionStorage.removeItem(key); $("waiting").hidden = true; $("join-intro").hidden = false; $("join-form").hidden = false; $("retry-connection").hidden = true;
  }
  async function refresh() {
    if (!token) return;
    var data = await classroom("player", { token: token });
    if (data.status === "unavailable") {
      showJoin(); showMessage("The waiting room has ended, expired, or your place was removed.", true); return;
    }
    if (data.status !== "open" && data.status !== "locked") throw new Error("Unexpected waiting-room status.");
    if (typeof window.StoryBridgeClassroomSymbol !== "function") throw new Error("Classroom symbols are unavailable.");
    var symbol = window.StoryBridgeClassroomSymbol(data.symbol);
    $("join-form").hidden = true; $("join-intro").hidden = true; $("waiting").hidden = false; $("retry-connection").hidden = true;
    $("greeting").textContent = "Welcome, " + data.nickname + "!";
    $("symbol-icon").textContent = symbol.icon; $("symbol-name").textContent = symbol.name + ".";
    $("state").textContent = "You're in the waiting room. " +
      (data.status === "locked" ? "The host has locked joining." : "Wait for your host to begin.");
  }
  function startPolling() {
    clearInterval(timer);
    timer = setInterval(function () { if (!document.hidden) refresh().catch(function (error) {
      console.error("Player refresh failed", error); showMessage("Could not refresh the waiting room: " + error.message, true);
    }); }, 5000);
  }
  function init() {
    $("join-form").addEventListener("submit", function (event) { event.preventDefault(); run(async function () {
      var code = window.StoryBridgeClassroomCode.normalize($("code").value);
      if (!code) throw new Error("Check the classroom code.");
      var bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
      var candidate = Array.from(bytes, function (n) { return n.toString(16).padStart(2, "0"); }).join("");
      sessionStorage.setItem(key, candidate);
      token = candidate;
      var result;
      try {
        result = await classroom("join", { code: code,
          name: $("nickname").value, token: candidate });
      } catch (error) {
        console.error("Could not confirm join", error);
        $("join-form").hidden = true; $("retry-connection").hidden = false;
        throw new Error("Could not confirm your place. Retry the connection before trying to join again.");
      }
      var reasons = { invalid: "Check the code and nickname.", unavailable: "This classroom is unavailable or joining is locked.",
        full: "This classroom is full.", busy: "Too many join attempts. Please wait a minute." };
      if (result.status !== "joined") {
        sessionStorage.removeItem(key); token = ""; throw new Error(reasons[result.status] || "Unexpected join response.");
      }
      $("nickname").value = "";
      $("join-form").hidden = true; $("retry-connection").hidden = false;
      showMessage("", false); await refresh(); if (token) startPolling();
    }); });
    $("leave").addEventListener("click", function () { run(async function () {
      await classroom("leave", { token: token });
      showJoin(); showMessage("You left the waiting room.", false);
    }); });
    $("retry-connection").addEventListener("click", function () { run(async function () {
      await refresh(); if (token) { showMessage("", false); startPolling(); }
    }); });
    if (token) {
      $("join-form").hidden = true; $("retry-connection").hidden = false;
      refresh().then(function () { if (token) startPolling(); }).catch(function (error) {
      console.error("Could not restore player connection", error); showMessage("Could not restore your place: " + error.message, true);
      });
    }
  }
  try { init(); } catch (error) { console.error("Could not start player development", error); showMessage(error.message, true); }
}());
