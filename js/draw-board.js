(function () {
  "use strict";
  window.StoryBridgeDrawBoard = function (viewport, canvas, stage, onFill, announce) {
    var art = null, image = null, index = null, state = null, slot = null, focused = null, overview = false, preview = false;
    var scale = 1, pictureKey = null, context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot display the colouring canvas.");
    var outline = document.createElementNS("http://www.w3.org/2000/svg", "svg"), outlinedId = null;
    outline.setAttribute("class", "draw-focus-outline hidden"); outline.setAttribute("aria-hidden", "true");
    var outer = document.createElementNS("http://www.w3.org/2000/svg", "path"),
      inner = document.createElementNS("http://www.w3.org/2000/svg", "path");
    outer.setAttribute("class", "draw-focus-outer"); inner.setAttribute("class", "draw-focus-inner");
    outline.append(outer, inner); stage.appendChild(outline);
    function target() {
      if (!state || state.phase !== "colour") return null;
      return art.regions.find(function (region) {
        return state.regions[region.id - 1].filledBy === null && region.colour === state.rolled;
      });
    }
    function perimeter(region) {
      var path = [], width = art.width;
      region.runs.forEach(function (run) {
        var y = run[0], start = run[1], end = start + run[2];
        if (start === 0 || index[y * width + start - 1] !== region.id) path.push("M" + start + " " + y + "v1");
        if (end === width || index[y * width + end] !== region.id) path.push("M" + end + " " + y + "v1");
        [-1, 1].forEach(function (direction) {
          var row = y + direction, edge = direction === -1 ? y : y + 1, from = null;
          for (var x = start; x <= end; x++) {
            var boundary = x < end && (row < 0 || row >= art.height || index[row * width + x] !== region.id);
            if (boundary && from === null) from = x;
            if (!boundary && from !== null) { path.push("M" + from + " " + edge + "h" + (x - from)); from = null; }
          }
        });
      });
      return path.join("");
    }
    function camera() {
      if (!art) return;
      var bounds = { width: viewport.clientWidth, height: viewport.clientHeight }, region = overview || preview ? null : target();
      scale = Math.min(bounds.width / art.width, bounds.height / art.height);
      var x = art.width / 2, y = art.height / 2;
      if (region) {
        scale = Math.min(5, Math.max(scale, Math.min(bounds.width / (region.bounds[2] + 70), bounds.height / (region.bounds[3] + 70))));
        x = region.label[0]; y = region.label[1];
      }
      var left = bounds.width / 2 - x * scale, top = bounds.height / 2 - y * scale;
      if (art.width * scale > bounds.width) left = Math.max(bounds.width - art.width * scale, Math.min(0, left));
      if (art.height * scale > bounds.height) top = Math.max(bounds.height - art.height * scale, Math.min(0, top));
      stage.style.transform = "translate(" + left + "px," + top + "px) scale(" + scale + ")";
      focused = region;
    }
    function paint() {
      if (!image || !state) return;
      var key = JSON.stringify([preview, state.palette, state.regions.map(function (region) { return region.filledBy !== null; })]);
      if (pictureKey !== key) {
        pictureKey = null;
        context.drawImage(image, 0, 0, art.width, art.height);
        art.regions.forEach(function (region) {
          var progress = state.regions[region.id - 1];
          if (preview || progress.filledBy !== null) {
            context.fillStyle = state.palette[region.colour - 1];
            region.runs.forEach(function (run) { context.fillRect(run[1], run[0], run[2], 1); });
          }
        });
        art.regions.forEach(function (region) {
          if (preview || state.regions[region.id - 1].filledBy !== null) return;
          context.font = "bold " + (region.labelSize || 14) + "px sans-serif";
          context.textAlign = "center"; context.textBaseline = "middle";
          context.lineWidth = 3; context.strokeStyle = "#ffffff"; context.fillStyle = "#26213e";
          context.strokeText(String(region.colour), region.label[0], region.label[1]);
          context.fillText(String(region.colour), region.label[0], region.label[1]);
        });
        pictureKey = key;
      }
      camera();
      outline.classList.toggle("hidden", !focused || slot !== state.turn);
      if (focused && outlinedId !== focused.id) {
        var path = perimeter(focused); outer.setAttribute("d", path); inner.setAttribute("d", path);
      }
      outlinedId = focused ? focused.id : null;
    }
    canvas.addEventListener("click", function (event) {
      if (!art || !state || !onFill) return;
      var bounds = canvas.getBoundingClientRect(), x = Math.floor((event.clientX - bounds.left) / bounds.width * art.width),
        y = Math.floor((event.clientY - bounds.top) / bounds.height * art.height);
      var id = x >= 0 && y >= 0 && x < art.width && y < art.height ? index[y * art.width + x] : 0;
      var region = state.regions[id - 1];
      if (state.turn !== slot || state.phase !== "colour") { announce("Wait for your turn and roll a colour first."); return; }
      if (!region || region.filledBy !== null || region.colour !== state.rolled) {
        announce("Tap an unfinished space numbered " + state.rolled + "."); return;
      }
      onFill(id);
    });
    window.addEventListener("resize", camera);
    return {
      clear: function () { art = null; image = null; index = null; state = null; focused = null; outlinedId = null; pictureKey = null; preview = false; outline.classList.add("hidden"); context.clearRect(0, 0, canvas.width, canvas.height); },
      load: async function (value) {
        if (!value || !Array.isArray(value.regions) || !value.regions.length ||
            !Number.isInteger(value.width) || !Number.isInteger(value.height) || value.width > 1024 || value.height > 1024 ||
            typeof value.image !== "string") throw new Error("The colouring picture could not be loaded.");
        var loaded = new Image();
        await new Promise(function (resolve, reject) {
          loaded.onload = resolve; loaded.onerror = function () { reject(new Error("The colouring image could not be displayed.")); };
          loaded.src = "data:image/jpeg;base64," + value.image;
        });
        art = value; image = loaded; index = window.StoryBridgeDrawArt.pixelIndex(art); pictureKey = null;
        outlinedId = null; outline.setAttribute("viewBox", "0 0 " + art.width + " " + art.height);
        canvas.width = art.width; canvas.height = art.height;
        stage.style.width = art.width + "px"; stage.style.height = art.height + "px";
        paint();
      },
      render: function (value, player) { state = value; slot = player; paint(); },
      overview: function () { overview = true; paint(); },
      follow: function () { overview = false; paint(); },
      preview: function (value) { preview = value === true; paint(); },
      fillFocused: function () { if (focused && onFill) onFill(focused.id); },
      target: function () { return focused; },
      download: function () {
        if (!art || !state || state.phase !== "finished") throw new Error("Finish the picture before downloading.");
        paint();
        var exported = document.createElement("canvas"), fontSize = Math.min(12, art.width / 55),
          padding = Math.max(1, Math.min(16, Math.round(art.width / 64)));
        exported.width = art.width; exported.height = art.height + Math.ceil(fontSize * 4 + padding * 2);
        var output = exported.getContext("2d");
        if (!output) throw new Error("This browser cannot export the finished drawing.");
        output.fillStyle = "#ffffff"; output.fillRect(0, 0, exported.width, exported.height);
        output.drawImage(canvas, 0, 0);
        output.font = fontSize + "px sans-serif"; output.textAlign = "right"; output.fillStyle = "#53515c";
        output.fillText("This image is generated by StoryBridge's AI Engine.",
          exported.width - padding, art.height + padding + fontSize);
        output.fillText("Personal, classroom and internal professional use. Not for resale.",
          exported.width - padding, art.height + padding + fontSize * 2.4);
        output.fillText("Third-party rights remain with their respective owners.",
          exported.width - padding, art.height + padding + fontSize * 3.8);
        var link = document.createElement("a");
        link.href = exported.toDataURL("image/png");
        link.download = "storybridge-colouring.png";
        document.body.appendChild(link);
        try { link.click(); } finally { link.remove(); }
      }
    };
  };
}());
