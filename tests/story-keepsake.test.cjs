const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const window = {
  PDFLib: require("../js/vendor/pdf-lib/pdf-lib.min.js"),
  fontkit: require("../js/vendor/pdf-lib/fontkit.umd.js")
};
new Function("window", fs.readFileSync(path.join(root, "js", "story-keepsake.js"), "utf8"))(window);
const keepsake = window.StoryBridgeKeepsake;
const font = fs.readFileSync(path.join(root, "fonts", "noto-sans", "noto-sans-variable.ttf"));

function example() {
  return {
    started: true, ended: false, chapter: 1, story_language: "fr",
    token: "PRIVATE TOKEN", discussion_notes: ["PRIVATE NOTE"], mystery_solution: "PRIVATE SOLUTION",
    generated_story: {
      private_plan: "PRIVATE PLAN",
      chapters: [
        {title: "Le début", scene: "La forêt brille.", choices: ["Suivre la lumière", "Rester"],
          recap: "PRIVATE RECAP", activity: "PRIVATE ACTIVITY", image_path: "PRIVATE PATH",
          english: {title: "The beginning", sentences: [{source: "La forêt brille.", translation: "The forest shines."}],
            choices: ["Follow the light", "Stay"]}},
        {title: "La fin", scene: "L'aventure se termine.", choices: [], english: {
          title: "The end", sentences: [{source: "L'aventure se termine.", translation: "The adventure ends."}], choices: []}},
        {title: "UNPUBLISHED", scene: "UNPUBLISHED", choices: []}
      ],
      choice_history: [{chapter: 0, choice_index: 0, choice_text: "Suivre la lumière",
        turn_player: "PRIVATE PLAYER", solved_challenge: "PRIVATE ANSWER"}]
    }
  };
}

test("keepsake allowlists published chapters, translations and confirmed choices", () => {
  const exported = JSON.stringify(keepsake.model(example()));
  assert.match(exported, /La forêt brille/);
  assert.match(exported, /The forest shines/);
  assert.match(exported, /Suivre la lumière/);
  assert.match(exported, /Follow the light/);
  assert.doesNotMatch(exported, /PRIVATE|UNPUBLISHED|Rester|Stay/);
});

test("ambiguous and mismatched choices are not presented as confirmed", () => {
  const story = example();
  story.generated_story.choice_history[0].choice_text = "Something else";
  assert.equal(keepsake.model(story).chapters[0].choice, "");
  story.generated_story.choice_history[0].choice_text = "Suivre la lumière";
  story.generated_story.choice_history.push({...story.generated_story.choice_history[0]});
  assert.equal(keepsake.model(story).chapters[0].choice, "");
  delete story.generated_story.choice_history;
  assert.equal(keepsake.model(story).chapters[0].choice, "");
});

test("does not export an ended, unstarted or incomplete story", () => {
  const story = example();
  story.started = false;
  assert.throws(() => keepsake.model(story), /not available/);
  story.started = true;
  story.ended = true;
  assert.throws(() => keepsake.model(story), /not available/);
  story.ended = false;
  story.generated_story.chapters[1] = null;
  assert.throws(() => keepsake.model(story), /missing/);
});

test("does not use a translation whose source does not match the scene", () => {
  const story = example();
  story.generated_story.chapters[0].english.sentences[0].source = "A different story";
  assert.equal(keepsake.model(story).chapters[0].englishScene, "");
});

test("generates valid multi-page PDFs in both styles and refuses unsupported glyphs", async () => {
  const story = example();
  story.generated_story.chapters[0].scene = "Tiếng Việt, Māori, français. ".repeat(600);
  story.generated_story.chapters[0].english.sentences = [];
  for (const style of ["playful", "classic"]) {
    const bytes = await keepsake.createPdf(story, style, font);
    const pdf = await window.PDFLib.PDFDocument.load(bytes);
    assert.ok(pdf.getPageCount() > 1);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
  }
  story.generated_story.chapters[0].scene = "Unsupported 🎉";
  await assert.rejects(keepsake.createPdf(story, "classic", font), /cannot display/);
  await assert.rejects(keepsake.createPdf(example(), "unknown", font), /style/);
});

test("both pages load the local PDF tools and offer a download before finishing", () => {
  for (const page of ["host.html", "player.html"]) {
    const html = fs.readFileSync(path.join(root, page), "utf8");
    assert.match(html, /js\/vendor\/pdf-lib\/pdf-lib\.min\.js/);
    assert.match(html, /js\/vendor\/pdf-lib\/fontkit\.umd\.js/);
    assert.match(html, /js\/story-keepsake\.js/);
    assert.match(html, /id="keepsake-download"/);
    assert.match(html, /before the adventure ends/);
  }
});
