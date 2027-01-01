(function () {
  "use strict";

  var libraryLoads = {};
  function loadLibrary(src, globalName) {
    if (window[globalName]) return Promise.resolve();
    if (libraryLoads[globalName]) return libraryLoads[globalName];
    libraryLoads[globalName] = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = src;
      script.onload = function () {
        if (window[globalName]) resolve();
        else {
          script.remove();
          reject(new Error("A PDF tool did not initialise. Please try the download again."));
        }
      };
      script.onerror = function () {
        script.remove();
        reject(new Error("The PDF tools could not load. Check your connection and try the download again."));
      };
      document.head.appendChild(script);
    }).catch(function (error) {
      delete libraryLoads[globalName];
      throw error;
    });
    return libraryLoads[globalName];
  }

  function loadPdfTools() {
    return Promise.all([
      loadLibrary("js/vendor/pdf-lib/pdf-lib.min.js?v=1.17.1", "PDFLib"),
      loadLibrary("js/vendor/pdf-lib/fontkit.umd.js?v=1.1.1", "fontkit")
    ]);
  }

  function model(story) {
    var data = story && story.generated_story;
    var current = story && story.chapter;
    if (!story || !story.started || story.ended || !Number.isInteger(current) || current < 0 ||
        !data || !Array.isArray(data.chapters) || data.chapters.length <= current) {
      throw new Error("The published story is not available. Download it before the adventure ends.");
    }
    var history = Array.isArray(data.choice_history) ? data.choice_history : [];
    var bilingual = ["vi", "mi", "fr", "es", "it"].indexOf(story.story_language) !== -1;
    var chapters = [];
    for (var i = 0; i <= current; i += 1) {
      var source = data.chapters[i];
      if (!source || typeof source.scene !== "string" || !source.scene.trim()) {
        throw new Error("A published chapter is missing. Refresh the adventure and try again.");
      }
      var english = bilingual && source.english && typeof source.english === "object" ? source.english : null;
      var chapter = {
        title: typeof source.title === "string" && source.title.trim() ? source.title : "Chapter " + (i + 1),
        scene: source.scene,
        englishTitle: english && typeof english.title === "string" ? english.title : "",
        englishScene: "",
        choice: "",
        englishChoice: ""
      };
      if (english && Array.isArray(english.sentences) && english.sentences.length &&
          english.sentences.every(function (sentence) {
            return sentence && typeof sentence.source === "string" && typeof sentence.translation === "string" &&
              sentence.translation.trim();
          }) &&
          english.sentences.map(function (sentence) { return sentence.source; }).join(" ").replace(/\s+/g, " ").trim() ===
            source.scene.replace(/\s+/g, " ").trim()) {
        chapter.englishScene = english.sentences.map(function (sentence) { return sentence.translation; }).join(" ");
      }
      if (i < current) {
        var matches = history.filter(function (record) { return record && record.chapter === i; });
        var record = matches.length === 1 ? matches[0] : null;
        var index = record && Number.isInteger(record.choice_index) ? record.choice_index : -1;
        if (index >= 0 && Array.isArray(source.choices) && typeof source.choices[index] === "string" &&
            source.choices[index] === record.choice_text) {
          chapter.choice = source.choices[index];
          if (english && Array.isArray(english.choices) && typeof english.choices[index] === "string") {
            chapter.englishChoice = english.choices[index];
          }
        }
      }
      chapters.push(chapter);
    }
    return { chapters: chapters, bilingual: bilingual };
  }

  function wrap(text, font, size, width) {
    var lines = [];
    String(text).replace(/\r\n?/g, "\n").split("\n").forEach(function (paragraph) {
      var words = paragraph.trim().split(/\s+/).filter(Boolean);
      var line = "";
      words.forEach(function (word) {
        var candidate = line ? line + " " + word : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) {
          line = candidate;
          return;
        }
        if (line) lines.push(line);
        line = "";
        Array.from(word).forEach(function (character) {
          if (line && font.widthOfTextAtSize(line + character, size) > width) {
            lines.push(line);
            line = "";
          }
          line += character;
        });
      });
      lines.push(line);
    });
    return lines;
  }

  async function createPdfFromModel(content, style, fontBytes) {
    if (style !== "playful" && style !== "classic") throw new Error("Choose a keepsake style.");
    if (!window.PDFLib || !window.fontkit) throw new Error("The PDF tools could not load. Refresh the page and try again.");
    var fontData = window.fontkit.create(fontBytes);
    var allText = content.chapters.map(function (chapter) {
      return [chapter.title, chapter.scene, chapter.englishTitle, chapter.englishScene,
        chapter.choice, chapter.englishChoice].join(" ");
    }).join(" ");
    var unsupported = Array.from(allText).find(function (character) {
      var code = character.codePointAt(0);
      return code !== 10 && code !== 13 && code !== 9 && !fontData.hasGlyphForCodePoint(code);
    });
    if (unsupported) throw new Error("This story contains a character the PDF font cannot display (" +
      unsupported + "). The story has not been changed.");
    var pdf = await window.PDFLib.PDFDocument.create();
    pdf.registerFontkit(window.fontkit);
    var font = await pdf.embedFont(fontBytes, { subset: true });
    var rgb = window.PDFLib.rgb;
    var ink = style === "playful" ? rgb(0.18, 0.12, 0.35) : rgb(0.14, 0.16, 0.20);
    var accent = style === "playful" ? rgb(0.45, 0.22, 0.72) : rgb(0.25, 0.35, 0.40);
    var page, y;
    var width = 595, height = 842, margin = 52, bottom = 54;
    function newPage() {
      page = pdf.addPage([width, height]);
      if (style === "playful") {
        page.drawRectangle({ x: 0, y: 0, width: width, height: height, color: rgb(1, 0.99, 0.97) });
      }
      page.drawRectangle({ x: 0, y: height - 12, width: width, height: 12, color: accent });
      if (style === "playful") {
        page.drawRectangle({ x: 0, y: height - 12, width: width / 3, height: 12, color: rgb(0.94, 0.47, 0.59) });
        page.drawRectangle({ x: width / 3, y: height - 12, width: width / 3, height: 12, color: rgb(0.98, 0.72, 0.35) });
        page.drawCircle({ x: width - 68, y: height - 45, size: 7, color: rgb(0.98, 0.72, 0.35) });
        page.drawCircle({ x: width - 49, y: height - 58, size: 5, color: rgb(0.37, 0.73, 0.73) });
        page.drawCircle({ x: width - 81, y: height - 63, size: 4, color: rgb(0.94, 0.47, 0.59) });
      }
      page.drawText("StoryBridge", { x: margin, y: 27, size: 9, font: font, color: accent });
      y = height - 58;
    }
    function write(text, size, color, spacing) {
      wrap(text, font, size, width - margin * 2).forEach(function (line) {
        if (y - size < bottom) newPage();
        if (line) page.drawText(line, { x: margin, y: y - size, size: size, font: font, color: color });
        y -= size * 1.5;
      });
      y -= spacing;
    }
    newPage();
    write("Our story", 26, accent, 5);
    write("Published story and confirmed choices", 11, ink, 15);
    content.chapters.forEach(function (chapter, index) {
      if (y < bottom + 120) newPage();
      write("Chapter " + (index + 1) + " - " + chapter.title, 17, accent, 3);
      if (content.bilingual && chapter.englishTitle) write("English: " + chapter.englishTitle, 11, accent, 3);
      write(chapter.scene, 12, ink, 7);
      if (content.bilingual) write(chapter.englishScene ? "English: " + chapter.englishScene :
        "English translation unavailable.", 11, ink, 7);
      if (index < content.chapters.length - 1) {
        write(chapter.choice ? "Choice: " + chapter.choice : "No confirmed choice recorded.", 11, accent, 3);
        if (chapter.choice && content.bilingual && chapter.englishChoice) {
          write("English: " + chapter.englishChoice, 11, accent, 3);
        }
      }
      y -= 14;
    });
    return pdf.save();
  }

  async function download(story, style) {
    var snapshot = model(story);
    await loadPdfTools();
    var response = await fetch("fonts/noto-sans/noto-sans-variable.ttf");
    if (!response.ok) throw new Error("The PDF font could not load. Check your connection and try again.");
    var bytes = await createPdfFromModel(snapshot, style, await response.arrayBuffer());
    var url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    var link = document.createElement("a");
    link.href = url;
    link.download = "storybridge-keepsake.pdf";
    document.body.appendChild(link);
    try { link.click(); } finally {
      link.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  }

  function setup(getStory) {
    var button = document.getElementById("keepsake-download");
    var status = document.getElementById("keepsake-status");
    var style = document.getElementById("keepsake-style");
    button.disabled = false;
    status.textContent = "";
    button.addEventListener("click", async function () {
      button.disabled = true;
      status.textContent = "Preparing your PDF on this device...";
      try {
        await download(getStory(), style.value);
        status.textContent = "Your download was requested. Check your device's downloads.";
      } catch (error) {
        console.error("Could not create the story keepsake", error);
        status.textContent = "Couldn't create the PDF: " + (error.message || "Please try again.");
      } finally {
        button.disabled = false;
      }
    });
  }

  window.StoryBridgeKeepsake = {
    model: model,
    createPdf: function (story, style, fontBytes) { return createPdfFromModel(model(story), style, fontBytes); },
    download: download,
    setup: setup
  };
}());
