const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.join(__dirname, "..");

function storyHelpers() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, "js", "common.js"), "utf8"), {window});
  return window.StoryBridge;
}

test("missing story content is identified rather than replaced with a sample adventure", () => {
  const common = storyHelpers();
  for (const audience of ["children", "adult"]) {
    const story = {audience, chapter:0, chapter_count:6};
    assert.match(common.sceneText(story), /not available.*Story Master/);
    assert.match(common.chapterActivity(story), /No discussion prompt/);
    assert.deepEqual(Array.from(common.chapterChoices(story)), []);
    assert.equal(common.chapterTitle(story, 0), "Story Moment 1");
    assert.equal(common.sceneForChapter(story, 0).place, "Story Moment 1");
  }
});

test("published story content and final chapters remain unchanged by sample removal", () => {
  const common = storyHelpers();
  const chapter = {title:"the hidden bridge", scene:"The travellers reached the bridge.",
    activity:"How could the travellers work together?", choices:["Cross together", "Look for another path"]};
  const story = {chapter:0, chapter_count:2, generated_story:{chapters:[chapter, {...chapter, choices:[]}]}};
  assert.equal(common.sceneText(story), chapter.scene);
  assert.equal(common.chapterActivity(story), chapter.activity);
  assert.deepEqual(Array.from(common.chapterChoices(story)), chapter.choices);
  assert.equal(common.chapterTitle(story, 0), "The Hidden Bridge");
  assert.equal(common.sceneForChapter(story, 0).place, "The Hidden Bridge");
  story.chapter = 1;
  assert.deepEqual(Array.from(common.chapterChoices(story)), []);
});

test("production pages have valid local assets and no links to retired demo content", () => {
  const retired = ["preview.html", "education-preview.html", "js/education-preview.mjs", "example-story.jpg",
    "images/guide-sign-in.png", "images/guide-studio.png", "images/guide-join.png", "images/guide-player-story.png"];
  for (const name of retired) assert.equal(fs.existsSync(path.join(root, ...name.split("/"))), false, name);
  const pages = fs.readdirSync(root).filter(name => name.endsWith(".html")).map(name => path.join(root, name));
  pages.push(path.join(root, "education", "index.html"));
  for (const page of pages) {
    const html = fs.readFileSync(page, "utf8");
    for (const [, reference] of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      const decoded = reference.replaceAll("&amp;", "&");
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(decoded)) continue;
      const pathname = decoded.split(/[?#]/)[0];
      if (!pathname) continue;
      const target = path.resolve(path.dirname(page), ...decodeURIComponent(pathname).split("/"));
      assert.equal(fs.existsSync(target), true, `${path.relative(root, page)}: ${reference}`);
      assert.equal(retired.includes(path.relative(root, target).split(path.sep).join("/")), false, reference);
    }
  }
  const host = fs.readFileSync(path.join(root, "host.html"), "utf8");
  assert.match(host, /<textarea id="concept"[^>]*required><\/textarea>/);
  assert.match(host, /class="storybook hidden" id="preview-storybook"/);
  assert.ok(fs.existsSync(path.join(root, "education-dev", "server.cjs")));
});

test("public joining guidance does not recommend unsupported private adventure links", () => {
  for (const name of ["personal.html", "host.html", "how-to-play.html"]) {
    const html = fs.readFileSync(path.join(root, name), "utf8");
    assert.doesNotMatch(html, /private codes or links|A private adventure link from the Host|Alternatively, share each player's private adventure link/, name);
  }
});
