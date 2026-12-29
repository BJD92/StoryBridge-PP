(function () {
  "use strict";
  function addSidebarDetails(sidebar, title, content) {
    if (!content) return;
    var details = document.createElement("details");
    details.className = "mode-settings";
    var heading = document.createElement("summary");
    heading.textContent = title;
    details.append(heading, content);
    sidebar.appendChild(details);
  }
  var toolbar = document.querySelector(".topbar > .top-actions, .topbar > .topbar-tools");
  if (!toolbar) return;
  var secondary = Array.from(toolbar.querySelectorAll(
    '.service-status, .secure-chip, a[href^="language-device-help.html"], #sign-out, #draw-sign-out, #game-sign-out, #chess-sign-out'
  ));
  var menu = document.createElement("details");
  menu.className = "mode-menu";
  var summary = document.createElement("summary");
  summary.textContent = "More";
  var items = document.createElement("div");
  items.className = "mode-menu-items";
  menu.append(summary, items);
  if (secondary.length) {
    secondary.forEach(function (element) { items.appendChild(element); });
    toolbar.appendChild(menu);
    menu.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      event.preventDefault(); menu.open = false; summary.focus();
    });
    document.addEventListener("click", function (event) {
      if (!menu.contains(event.target) && !document.querySelector("dialog[open]")) menu.open = false;
    });
  }
  var reset = document.querySelector("#reset-fields, #game-reset-fields, #chess-reset-fields, #draw-reset-fields");
  var form = document.querySelector("#adventure-form, #game-create-form, #chess-create, #draw-create-form");
  if (reset && form) {
    reset.textContent = "Clear Setup Text";
    reset.setAttribute("aria-label", "Clear setup text");
    form.appendChild(reset);
  }
  var gameSidebar = document.querySelector(".game-player-page:not(.chess-page) .game-play-info");
  if (gameSidebar) {
    var tips = document.getElementById("player-tips");
    if (tips) gameSidebar.appendChild(tips);
    [["Board Guide", document.querySelector(".game-map-guide")],
      ["Players and Scores", document.querySelector(".game-scoreboard")]].forEach(function (entry) {
      addSidebarDetails(gameSidebar, entry[0], entry[1]);
    });
  }
  var drawSidebar = document.querySelector(".draw-player-page .draw-player-controls");
  if (drawSidebar) {
    var drawTips = document.getElementById("player-tips");
    if (drawTips) drawSidebar.appendChild(drawTips);
    addSidebarDetails(drawSidebar, "Players and Progress", document.getElementById("draw-scores"));
  }
  if (document.body.dataset.chessRole === "player") {
    var sidebar = document.querySelector(".chess-play-info");
    if (sidebar) {
      var options = Array.from(document.querySelectorAll(
        "#chess-own-player, #player-tips, #chess-game > .mode-settings, #chess-view-status, #chess-game-status, #chess-piece-help, #chess-practice, #chess-replay, #chess-game > .tiny-note, #chess-game > details:has(#chess-moves)"
      ));
      options.forEach(function (element) {
        if (element.id === "chess-own-player") sidebar.prepend(element);
        else sidebar.appendChild(element);
      });
    }
  }
}());
