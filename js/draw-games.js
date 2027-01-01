(function () {
  "use strict";
  async function init() {
    var client = window.StoryBridge.getClient();
    var result = await window.StoryBridge.getHostSession(client);
    if (result.error) throw result.error;
    if (!result.data.session) { window.location.replace("host.html"); return; }
    document.querySelector(".guess-game-choices").hidden = false;
    document.querySelector(".guess-game-choices").classList.remove("hidden");
    client.auth.onAuthStateChange(function (_event, session) {
      if (!session) window.location.replace("host.html");
    });
  }
  init().catch(function (error) {
    console.error("Draw selection sign-in check failed", error);
    document.getElementById("draw-selection-status").textContent = "Could not verify host sign-in. " + error.message;
  });
}());
