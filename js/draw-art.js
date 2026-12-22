(function (root) {
  "use strict";

  function segment(data, width, height, colourCount) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 ||
        width > 1024 || height > 1024 || data.length !== width * height * 4 ||
        !Number.isInteger(colourCount) || colourCount < 2 || colourCount > 30) {
      throw new Error("The colouring picture has invalid dimensions or colour settings.");
    }
    var length = width * height, labels = new Int16Array(length), distance = new Uint16Array(length);
    var queue = new Int32Array(length), regions = [];
    // Measure clearance from dark outlines and image edges so labels fit inside regions.
    for (var i = 0; i < length; i++) {
      var offset = i * 4;
      labels[i] = (data[offset] + data[offset + 1] + data[offset + 2]) / 3 < 180 ? -1 : 0;
      if (labels[i] === 0) {
        var x = i % width, y = Math.floor(i / width);
        distance[i] = Math.min(x ? distance[i - 1] : 0, y ? distance[i - width] : 0) + 1;
      }
    }
    for (var i = length - 1; i >= 0; i--) {
      if (labels[i] !== 0) continue;
      var x = i % width, y = Math.floor(i / width);
      distance[i] = Math.min(distance[i], (x < width - 1 ? distance[i + 1] : 0) + 1,
        (y < height - 1 ? distance[i + width] : 0) + 1);
    }
    for (var seed = 0; seed < length; seed++) {
      if (labels[seed] !== 0) continue;
      var count = 1, border = false, left = width, top = height, right = 0, bottom = 0, best = seed;
      queue[0] = seed;
      labels[seed] = -2;
      for (var head = 0; head < count; head++) {
        var pixel = queue[head], x = pixel % width, y = Math.floor(pixel / width);
        if (!x || !y || x === width - 1 || y === height - 1) border = true;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        if (distance[pixel] > distance[best]) best = pixel;
        var neighbours = [x ? pixel - 1 : -1, x < width - 1 ? pixel + 1 : -1,
          y ? pixel - width : -1, y < height - 1 ? pixel + width : -1];
        for (var n = 0; n < 4; n++) {
          var next = neighbours[n];
          if (next >= 0 && labels[next] === 0) { labels[next] = -2; queue[count++] = next; }
        }
      }
      // Discard the outside background and gaps too small to hold a readable label.
      if (border || count < 36 || distance[best] < 3) continue;
      if (regions.length === 500) throw new Error("The picture has too many tiny areas. Prepare a simpler picture.");
      var id = regions.length + 1, pixels = Array.from(queue.subarray(0, count)).sort(function (a, b) { return a - b; });
      // Store consecutive pixels as row runs for compact rendering and hit testing.
      var runs = [];
      for (var p = 0; p < pixels.length;) {
        var first = pixels[p], x = first % width, y = Math.floor(first / width), end = p + 1;
        while (end < pixels.length && pixels[end] === pixels[end - 1] + 1 && Math.floor(pixels[end] / width) === y) end++;
        runs.push([y, x, end - p]); p = end;
      }
      for (var p = 0; p < count; p++) labels[queue[p]] = id;
      regions.push({ id: id, colour: regions.length % colourCount + 1, runs: runs,
        label: [best % width, Math.floor(best / width)], labelSize: Math.max(5, Math.min(16, distance[best] * 1.3)),
        bounds: [left, top, right - left + 1, bottom - top + 1] });
    }
    if (regions.length < colourCount) {
      throw new Error("Only " + regions.length + " enclosed areas were found. Prepare a more detailed picture or choose fewer colours.");
    }
    return { width: width, height: height, regions: regions };
  }

  function pixelIndex(art) {
    var index = new Uint16Array(art.width * art.height);
    art.regions.forEach(function (region) {
      region.runs.forEach(function (run) { index.fill(region.id, run[0] * art.width + run[1], run[0] * art.width + run[1] + run[2]); });
    });
    return index;
  }

  var api = { segment: segment, pixelIndex: pixelIndex };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StoryBridgeDrawArt = api;
}(typeof window === "object" ? window : globalThis));
