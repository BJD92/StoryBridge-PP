(function () {
  "use strict";

  var profile = window.matchMedia("(max-width: 720px), (max-width: 900px) and (max-height: 450px)");
  var toolbar = document.querySelector(".topbar > .top-actions, .topbar > .topbar-tools");
  var menus = [];
  var help = [];
  var pendingFocus = false;

  if (toolbar && !toolbar.querySelector(".mode-menu")) {
    var destination = toolbar.querySelector(".game-player-actions") || toolbar;
    var secondary = Array.from(toolbar.querySelectorAll(
      'a[href^="language-device-help.html"], a[href^="../language-device-help.html"], .service-status, #sign-out, #draw-sign-out, ' +
      '#reset-fields, #game-reset-fields, #draw-download, #game-return-host, a[href="player.html?join=1"]'
    ));
    if (secondary.length) {
      var menu = document.createElement("details");
      menu.className = "small-screen-menu";
      var summary = document.createElement("summary");
      summary.textContent = "More";
      var items = document.createElement("div");
      items.className = "small-screen-menu-items";
      menu.append(summary, items);
      var positions = secondary.map(function (node) {
        var marker = document.createComment("Small-screen action");
        node.parentNode.insertBefore(marker, node);
        return { node: node, marker: marker };
      });
      menus.push({ menu: menu, summary: summary, items: items, destination: destination, positions: positions });
      menu.addEventListener("toggle", placeMenus);
      menu.addEventListener("keydown", function (event) {
        if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
        event.preventDefault();
        menu.open = false;
        summary.focus();
      });
    }
  }

  document.querySelectorAll(".setup-step-note, .draw-palette-scroll > p:first-child").forEach(function (note) {
    var text = note.textContent.trim();
    var first = text.match(/^.*?[.!?](?:\s|$)/);
    if (!first || text.length < 120 || text.length - first[0].length < 35 ||
        /copyright|privacy|private|charges|incur|ends? |expire|saved|fail/i.test(text)) return;
    var panel = document.createElement("details");
    panel.className = "small-screen-help";
    var intro = document.createElement("p");
    intro.className = "small-screen-help-intro";
    intro.textContent = first[0].trim();
    var summary = document.createElement("summary");
    summary.textContent = "More information";
    note.parentNode.insertBefore(intro, note);
    note.parentNode.insertBefore(panel, note);
    panel.append(summary, note);
    var entry = { panel: panel, smallOpen: false };
    help.push(entry);
    panel.addEventListener("toggle", function () {
      if (profile.matches) entry.smallOpen = panel.open;
    });
  });

  function update() {
    var focused = document.activeElement;
    menus.forEach(function (entry) {
      if (profile.matches) {
        entry.destination.appendChild(entry.menu);
        entry.positions.forEach(function (position) { entry.items.appendChild(position.node); });
      } else {
        entry.positions.forEach(function (position) {
          position.marker.parentNode.insertBefore(position.node, position.marker.nextSibling);
        });
        entry.menu.remove();
        entry.menu.open = false;
      }
      if (focused && entry.positions.some(function (position) { return position.node.contains(focused); })) {
        if (profile.matches) entry.menu.open = true;
        focused.focus({ preventScroll: true });
      } else if (focused === entry.summary && !profile.matches) {
        var primary = toolbar.querySelector("a:not(.hidden), button:not(.hidden)");
        if (primary) primary.focus({ preventScroll: true });
      }
    });
    help.forEach(function (entry) { entry.panel.open = profile.matches ? entry.smallOpen : true; });
    placeMenus();
  }

  function placeMenus() {
    if (!profile.matches) return;
    var viewport = window.visualViewport;
    var top = viewport ? viewport.offsetTop : 0;
    var height = viewport ? viewport.height : window.innerHeight;
    menus.forEach(function (entry) {
      if (!entry.menu.open) return;
      var bounds = entry.summary.getBoundingClientRect();
      var below = top + height - bounds.bottom - 18;
      var above = bounds.top - top - 18;
      var upwards = below < 120 && above > below;
      entry.items.style.top = upwards ? "auto" : "calc(100% + 6px)";
      entry.items.style.bottom = upwards ? "calc(100% + 6px)" : "auto";
      entry.items.style.maxHeight = Math.max(44, Math.min(height / 2, upwards ? above : below)) + "px";
    });
  }

  function keepFieldVisible() {
    pendingFocus = false;
    var field = document.activeElement;
    var viewport = window.visualViewport;
    if (!field || !field.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="color"])') ||
        document.documentElement.classList.contains("device-blocked") ||
        (!profile.matches && !(viewport && viewport.height <= 450 && window.innerWidth <= 1100))) return;
    var topbar = document.querySelector(".topbar");
    var top = Math.max(viewport ? viewport.offsetTop : 0, topbar ? topbar.getBoundingClientRect().bottom : 0) + 12;
    var bottom = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 16;
    var bounds = field.getBoundingClientRect();
    if (bottom <= top || (bounds.top >= top && bounds.bottom <= bottom)) return;
    var distance = bounds.top < top ? bounds.top - top : bounds.bottom - bottom;
    var parent = field.parentElement;
    while (parent && !(/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight)) {
      parent = parent.parentElement;
    }
    if (parent) parent.scrollBy({ top: distance, behavior: "auto" });
    else window.scrollBy({ top: distance, behavior: "auto" });
  }

  function queueFocus() {
    placeMenus();
    if (pendingFocus) return;
    pendingFocus = true;
    window.requestAnimationFrame(keepFieldVisible);
  }

  if (profile.addEventListener) profile.addEventListener("change", update);
  else profile.addListener(update);
  document.addEventListener("focusin", queueFocus);
  document.addEventListener("click", function (event) {
    if (document.querySelector("dialog[open]") ||
        (event.target && typeof event.target.closest === "function" && event.target.closest("dialog"))) return;
    menus.forEach(function (entry) {
      if (entry.menu.open && !entry.menu.contains(event.target)) entry.menu.open = false;
    });
  });
  window.addEventListener("resize", queueFocus);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", queueFocus);
  update();
}());
