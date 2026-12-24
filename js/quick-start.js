(function () {
  "use strict";
  document.querySelectorAll("[data-quick-start-form]").forEach(function (form) {
    var button = form.querySelector("[data-quick-start]");
    var note = form.querySelector("[data-quick-start-note]");
    var options = Array.from(form.querySelectorAll("[data-quick-options]"));
    var quick = false;
    function setQuick(value) {
      quick = value;
      options.forEach(function (section) { section.open = !quick; });
      button.textContent = quick ? "Show all settings" : "Quick Start";
      note.textContent = quick ?
        "Optional settings are hidden, not reset. Open a section to review or change its current values." :
        "Quick Start hides optional settings without changing their current values.";
    }
    button.addEventListener("click", function () { setQuick(!quick); });
    form.addEventListener("invalid", function (event) {
      for (var section = event.target.parentElement; section && section !== form; section = section.parentElement) {
        if (section.tagName === "DETAILS") section.open = true;
      }
    }, true);
    form.addEventListener("submit", function () { setQuick(false); }, true);
    form.querySelectorAll("[data-quick-validate]").forEach(function (control) {
      control.addEventListener("click", function () { setQuick(false); }, true);
    });
  });
}());
