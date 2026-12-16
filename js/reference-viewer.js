(function () {
  "use strict";

  var dialog = document.getElementById("reference-dialog");
  var frame = document.getElementById("reference-frame");
  var title = document.getElementById("reference-title");
  var back = document.getElementById("reference-back");
  var opener = null;

  document.querySelectorAll("a[data-reference-title]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (typeof dialog.showModal !== "function") {
        if (!window.confirm("Your browser must leave this page to open the information. Unsaved changes may be lost and an active adventure may be interrupted. Continue?")) event.preventDefault();
        return;
      }
      event.preventDefault();
      opener = link;
      title.textContent = link.getAttribute("data-reference-title");
      frame.title = title.textContent;
      var url = new URL(link.href);
      url.searchParams.set("embedded", "1");
      frame.src = url.href;
      dialog.showModal();
      back.focus();
    });
  });

  back.addEventListener("click", function () { dialog.close(); });
  dialog.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener("close", function () {
    frame.src = "about:blank";
    if (opener) opener.focus();
  });
}());
