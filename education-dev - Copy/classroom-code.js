(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.StoryBridgeClassroomCode = factory();
}(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";
  var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  function normalize(value) {
    if (typeof value !== "string") return "";
    value = value.trim().toUpperCase();
    if (!/^(?:[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}|[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}(?:[- ][ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}){2})$/.test(value)) return "";
    return value.replace(/[ -]/g, "");
  }
  function format(value) {
    var code = normalize(value);
    if (code.length === 12) return code.slice(0, 4) + "-" + code.slice(4, 8) + "-" + code.slice(8);
    return code;
  }
  function generate(random) {
    var bytes = new Uint8Array(12);
    random.getRandomValues(bytes);
    return Array.from(bytes, function (n) { return alphabet[n % alphabet.length]; }).join("");
  }
  return { normalize: normalize, format: format, generate: generate };
}));
