(function () {
  "use strict";

  var wrapper = document.getElementById("player-tips");
  var details = document.getElementById("player-tips-details");
  var error = document.getElementById("player-tips-error");
  var key = "storybridge.player-tips." + wrapper.dataset.mode + ".v1";
  var checked = false;

  function storageError(value) {
    console.error("Could not access player tips preference", value);
    error.textContent = "This device couldn't remember your tips preference; tips may appear again next time.";
  }

  details.addEventListener("toggle", function () {
    if (!checked || details.open) return;
    try { window.localStorage.setItem(key, "dismissed"); }
    catch (value) { storageError(value); }
  });
  document.getElementById("player-tips-dismiss").addEventListener("click", function () {
    details.open = false;
    details.querySelector("summary").focus();
  });

  window.StoryBridgePlayerTips = {
    update: function (available) {
      wrapper.hidden = !available;
      if (!available || checked) return;
      checked = true;
      try { details.open = window.localStorage.getItem(key) !== "dismissed"; }
      catch (value) { details.open = true; storageError(value); }
    }
  };
}());
