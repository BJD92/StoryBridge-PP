(function () {
  "use strict";

  document.querySelectorAll("[data-invitation-list]").forEach(function (button) {
    var list = document.getElementById(button.dataset.invitationList);
    var status = document.getElementById(button.dataset.invitationStatus);
    button.addEventListener("click", async function () {
      if (list.dataset.invitationsOpen === "false") {
        status.textContent = "Invitations are closed for this session.";
        return;
      }
      var rows = Array.from(list.querySelectorAll(".participant-invite, .game-invitation, .draw-invitation"));
      var expected = Number(list.dataset.expectedCount);
      if (!Number.isInteger(expected) || expected < 1 || rows.length !== expected) {
        status.textContent = "The complete player list isn't available here. Open the browser that created the session and start it first.";
        return;
      }
      var entries = rows.map(function (row) {
        var name = row.querySelector("strong");
        var code = row.querySelector(".join-code-value");
        var copy = row.querySelector(".join-code-row button");
        return { name: name && name.textContent, code: code && code.textContent, available: copy && !copy.disabled };
      });
      if (entries.some(function (entry) {
        return !entry.name || !entry.available || !/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(entry.code || "");
      })) {
        status.textContent = "Not all player codes are available yet. Wait for codes to finish creating, or use New code for any missing code.";
        return;
      }
      var text = [
        "Join our StoryBridge session: " + new URL("player.html?join=1", window.location.href).href,
        "",
        "Player codes:",
        entries.map(function (entry) { return entry.name + ": " + entry.code; }).join("\n"),
        "",
        "Please use only your own code. Each code can be used once; a player can normally have one active device connection at a time.",
        "Anyone with a code may use it first, so share this list only with a trusted group. If your code has already been used or no longer works, ask the host for a new one."
      ].join("\n");
      button.disabled = true;
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = "Player list copied. Share it only with a trusted group.";
      } catch (error) {
        console.error("Could not copy player invitations", error);
        status.textContent = "Copy wasn't available. Share each displayed code individually instead.";
      } finally {
        button.disabled = false;
      }
    });
  });
}());
