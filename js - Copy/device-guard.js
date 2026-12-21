(function () {
  "use strict";

  // Embedded pages inherit their parent's scale.
  if (window.frameElement) document.documentElement.classList.add("embedded-page");
  // Reference dialogs inherit the outer page's device check, not their iframe size.
  if (window.frameElement && window.frameElement.id === "reference-frame") return;

  var guard = document.createElement("dialog");
  guard.id = "device-guard";
  guard.className = "device-guard";
  guard.setAttribute("aria-labelledby", "device-guard-title");
  guard.setAttribute("aria-describedby", "device-guard-message");
  var card = document.createElement("div");
  card.className = "device-guard-card";
  var icon = document.createElement("span");
  icon.className = "device-guard-icon";
  icon.setAttribute("aria-hidden", "true");
  var title = document.createElement("h1");
  title.id = "device-guard-title";
  title.tabIndex = -1;
  var message = document.createElement("p");
  message.id = "device-guard-message";
  var size = document.createElement("p");
  size.className = "device-guard-size";
  card.append(icon, title, message, size);
  guard.appendChild(card);
  document.body.appendChild(guard);
  var blocked = false;
  var inertBefore = new Map();

  function protectContent() {
    Array.from(document.body.children).forEach(function (element) {
      if (element === guard) return;
      if (!inertBefore.has(element)) inertBefore.set(element, element.inert);
      element.inert = true;
    });
  }

  function showGuard() {
    if (guard.open) guard.close();
    guard.showModal();
    title.focus();
  }

  function update() {
    // Layout viewport dimensions do not shrink when a mobile keyboard opens.
    var width = window.innerWidth;
    var height = window.innerHeight;
    var shortSide = Math.min(width, height);
    var fits = Math.max(width, height) >= 600 && shortSide >= 280;
    var unsupported = !fits || (shortSide >= 600 && width <= height);
    if (unsupported) {
      title.textContent = fits ? "Turn your screen sideways" : "Use a larger screen";
      message.textContent = fits ?
        "Tablet-sized and larger windows require landscape mode. Rotate your device, or make your browser window wider than it is tall. Turn off your device's rotation lock if needed. Phone-sized screens can use either orientation." :
        "StoryBridge needs a viewport with a longer side of at least 600 CSS pixels and a shorter side of at least 280. Enlarge the browser window, unfold your phone, leave split-screen mode or hide browser controls if they reduce the space.";
      size.textContent = "Your usable screen: " + width + " x " + height + " CSS pixels. Laptops and tablets are recommended.";
      document.documentElement.classList.add("device-blocked");
      protectContent();
      if (!blocked || !guard.open) showGuard();
      blocked = true;
    } else if (blocked) {
      blocked = false;
      document.documentElement.classList.remove("device-blocked");
      inertBefore.forEach(function (value, element) { element.inert = value; });
      inertBefore.clear();
      guard.close();
    }
  }

  guard.addEventListener("cancel", function (event) { event.preventDefault(); });
  guard.addEventListener("close", function () { if (blocked && !guard.open) showGuard(); });
  new MutationObserver(function (records) {
    if (!blocked) return;
    protectContent();
    if (records.some(function (record) {
      return record.type === "attributes" && record.target !== guard &&
        record.target.tagName === "DIALOG" && record.target.open;
    })) showGuard();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  window.addEventListener("resize", update);
  window.addEventListener("pageshow", update);
  update();
}());
