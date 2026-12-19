(function () {
  "use strict";
  var dialog = document.getElementById("game-character-catalogue");
  document.getElementById("game-character-catalogue-open").addEventListener("click", function () { dialog.showModal(); });
  document.getElementById("game-character-catalogue-close").addEventListener("click", function () { dialog.close(); });
  ["children", "adult"].forEach(function (audience) {
    var list = document.getElementById(audience === "children" ? "game-child-characters" : "game-adult-characters");
    window.StoryBridgeBoard.tokensForAudience(audience).forEach(function (token) {
      var item = document.createElement("li");
      var symbol = document.createElement("span");
      symbol.className = "game-catalogue-token";
      symbol.style.setProperty("--game-piece-colour", token.colour);
      symbol.setAttribute("aria-hidden", "true");
      symbol.textContent = token.symbol;
      var name = document.createElement("span");
      name.textContent = token.name;
      item.appendChild(symbol);
      item.appendChild(name);
      list.appendChild(item);
    });
  });
}());
