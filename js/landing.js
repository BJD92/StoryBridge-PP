(function () {
  "use strict";

  var button = document.getElementById("share-player-link");
  var status = document.getElementById("share-status");
  if (!button || !status) return;

  function playerLink() {
    return new URL("player.html?join=1", window.location.href).href;
  }

  async function copyLink(link) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(link);
      return;
    }
    var field = document.createElement("textarea");
    field.value = link;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    var copied = false;
    try { copied = document.execCommand("copy"); } finally { document.body.removeChild(field); }
    if (!copied) throw new Error("Copy failed");
  }

  async function shareLink() {
    var link = playerLink();
    status.textContent = "";
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Join my StoryBridge adventure",
          text: "Open this link, then enter your player code to join the adventure:",
          url: link
        });
        return;
      } catch (error) {
        if (error && error.name === "AbortError") return;
      }
    }
    try {
      await copyLink(link);
      status.textContent = "Link copied! Send it to your players, along with their private codes.";
    } catch (error) {
      status.textContent = "Couldn't copy automatically. Copy this link: " + link;
    }
  }

  button.addEventListener("click", shareLink);
}());
