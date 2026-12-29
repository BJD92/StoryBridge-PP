const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = name => fs.readFileSync(path.join(__dirname, "..", "js", name), "utf8");

function viewer(supportsDialog = true, confirmResult = false) {
  const events = {};
  const link = {
    href: "https://example.test/terms.html?v=2026-12-17.1&from=studio",
    addEventListener(name, callback) { this[name] = callback; },
    getAttribute() { return "Terms and Privacy"; },
    focus() { this.focused = true; }
  };
  const dialog = {
    addEventListener(name, callback) { events[name] = callback; },
    close() { this.open = false; events.close(); }
  };
  if (supportsDialog) dialog.showModal = function () { this.open = true; };
  const frame = {};
  const title = {};
  const back = {
    addEventListener(name, callback) { this[name] = callback; },
    focus() { this.focused = true; }
  };
  const nodes = { "reference-dialog": dialog, "reference-frame": frame, "reference-title": title, "reference-back": back };
  const document = {
    getElementById(id) { return nodes[id]; },
    querySelectorAll() { return [link]; }
  };
  vm.runInNewContext(script("reference-viewer.js"), { document, window: { confirm: () => confirmResult }, URL });
  return { link, dialog, frame, title, back, events };
}

function click(overrides = {}) {
  return Object.assign({ button: 0, preventDefault() { this.defaultPrevented = true; } }, overrides);
}

test("reference panel preserves the page and returns focus to its link", () => {
  const app = viewer();
  const event = click();
  app.link.click(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(app.dialog.open, true);
  assert.equal(app.title.textContent, "Terms and Privacy");
  assert.equal(new URL(app.frame.src).searchParams.get("embedded"), "1");
  assert.equal(new URL(app.frame.src).searchParams.get("v"), "2026-12-17.1");
  assert.equal(app.back.focused, true);
  app.back.click();
  assert.equal(app.dialog.open, false);
  assert.equal(app.frame.src, "about:blank");
  assert.equal(app.link.focused, true);
  app.link.click(click());
  let prevented = false;
  app.events.keydown({ key: "Escape", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(app.dialog.open, false);
});

test("unsupported dialogs warn before leaving; modified clicks retain browser behavior", () => {
  const unsupported = viewer(false);
  const event = click();
  unsupported.link.click(event);
  assert.equal(event.defaultPrevented, true);
  const accepted = click();
  viewer(false, true).link.click(accepted);
  assert.notEqual(accepted.defaultPrevented, true);
  const modified = click({ ctrlKey: true });
  viewer().link.click(modified);
  assert.notEqual(modified.defaultPrevented, true);
});

test("entry, Personal home and Game Studio Terms links use the shared panel and retain their source", () => {
  for (const [page, source] of [["index.html", "welcome"], ["personal.html", "home"], ["game-host.html", "game-studio"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const tag = html.match(/<a\b[^>]*href="terms\.html[^"]*"[^>]*>/)[0];
    assert.match(tag, /data-reference-title="Terms and Privacy"/, page);
    assert.doesNotMatch(tag, /target="_blank"/, page);
    const app = viewer();
    app.link.href = new URL(tag.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"), "https://example.test/").href;
    const event = click();
    app.link.click(event);
    assert.equal(event.defaultPrevented, true, page);
    assert.equal(app.dialog.open, true, page);
    assert.equal(new URL(app.frame.src).searchParams.get("from"), source, page);
    app.back.click();
    assert.equal(app.link.focused, true, page);
  }
});

test("guide Terms links preserve the actual studio or player context", () => {
  for (const page of ["how-to-play.html", "game-player-help.html", "draw-player-help.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const tags = [...html.matchAll(/<a\b[^>]*href="terms\.html[^"]*"[^>]*>/g)].map(match => match[0]);
    for (const source of ["studio", "game-studio", "draw-studio", "chess-studio", "player", "game-player", "draw-player", "chess-player", "chess-host-player"]) {
      const links = tags.filter(tag => /\bdata-guide-link\b/.test(tag)).map(tag => ({
        href: new URL(tag.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"), "https://example.test/").href
      }));
      assert.equal(links.length, 1, page);
      const version = new URL(links[0].href).searchParams.get("v");
      const document = {
        documentElement: { classList: { add() {} } },
        querySelectorAll(selector) { return selector === "a[data-guide-link]" ? links : []; }
      };
      const window = {
        location: { search: `?from=${source}&embedded=1`, href: `https://example.test/${page}?from=${source}&embedded=1` },
        top: {}, self: {}
      };
      vm.runInNewContext(script("reference-page.js"), { document, window, URLSearchParams, URL });
      const url = new URL(links[0].href);
      assert.equal(url.searchParams.get("from"), source, `${page}: ${source}`);
      assert.equal(url.searchParams.get("embedded"), "1", page);
      assert.equal(url.searchParams.get("v"), version, page);
    }
  }
});

test("reference pages return to their source and reject unknown destinations", () => {
  function run(query, embedded) {
    const links = [{}, {}];
    const studio = { classList: { add(name) { this.added = name; } } };
    const guides = [
      { href: "https://example.test/game-player-help.html?v=master-names1" },
      { href: "https://example.test/draw-player-help.html?v=master-names1" }
    ];
    const classes = [];
    const document = {
      documentElement: { classList: { add(name) { classes.push(name); } } },
      querySelectorAll(selector) {
        if (selector === ".reference-return") return links;
        if (selector === ".reference-studio-link") return [studio];
        if (selector === "a[data-guide-link]") return guides;
        return [];
      }
    };
    const top = {};
    const window = { location: { search: query, href: "https://example.test/how-to-play.html" + query }, top, self: embedded ? {} : top };
    vm.runInNewContext(script("reference-page.js"), { document, window, URLSearchParams, URL });
    return { links, studio, guides, classes };
  }
  assert.equal(run("?from=player", false).links[0].href, "player.html");
  assert.equal(run("?from=home", false).links[0].href, "personal.html");
  assert.equal(run("?from=welcome", false).links[0].href, "index.html");
  assert.equal(run("?from=educational-home", false).links[0].href, "education/index.html");
  assert.equal(run("?from=game-studio", false).links[0].href, "game-host.html");
  assert.equal(run("?from=game-studio", false).links[0].textContent, "← Back to Game Master Studio");
  assert.equal(run("?from=game-player", false).links[0].href, "game-player.html");
  assert.equal(run("?from=draw-studio", false).links[0].href, "draw-host.html");
  assert.equal(run("?from=draw-studio", false).links[0].textContent, "Back to Draw Master Studio");
  assert.equal(run("?from=chess-studio", false).links[0].href, "chess-host.html");
  assert.equal(run("?from=chess-studio", false).links[0].textContent, "← Back to Chess Master Studio");
  assert.equal(run("?from=draw-player", false).links[0].href, "draw-player.html");
  assert.equal(run("?from=chess-player", false).links[0].href, "chess-player.html");
  assert.equal(run("?from=chess-host-player", false).links[0].href, "chess-player.html?host=1");
  const embedded = run("?from=studio&embedded=1", true);
  assert.equal(embedded.links[1].href, "host.html");
  assert.equal(embedded.links[1].textContent, "← Back to Story Master Studio");
  assert.equal(embedded.studio.classList.added, "hidden");
  assert.deepEqual(embedded.classes, ["reference-embedded"]);
  for (const source of ["studio", "game-studio", "draw-studio", "chess-studio", "player", "game-player", "draw-player", "chess-player", "chess-host-player"]) {
    const result = run(`?from=${source}&embedded=1`, true);
    assert.equal(result.studio.classList.added, "hidden", source);
    for (const link of result.guides) {
      const url = new URL(link.href);
      assert.equal(url.searchParams.get("from"), source);
      assert.equal(url.searchParams.get("embedded"), "1");
      assert.equal(url.searchParams.get("v"), "master-names1");
    }
  }
  assert.equal(run("?mode=game", false).studio.href, "game-host.html");
  assert.equal(run("?mode=draw", false).studio.href, "draw-host.html");
  assert.equal(run("?mode=chess", false).studio.href, "chess-host.html");
  for (const link of run("?from=__proto__&embedded=1", false).guides) {
    assert.equal(new URL(link.href).searchParams.get("from"), "home");
    assert.equal(new URL(link.href).searchParams.has("embedded"), false);
  }
  assert.equal(run("?from=__proto__&embedded=1", false).links[0].href, "personal.html");
  assert.deepEqual(run("?embedded=1", false).classes, []);
});

test("the game player opens combined help while retaining access to detailed game rules", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "game-player.html"), "utf8");
  const guide = fs.readFileSync(path.join(__dirname, "..", "game-player-help.html"), "utf8");
  assert.match(html, /href="how-to-play\.html\?from=game-player&amp;v=chess2" data-reference-title="How to Play"/);
  const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf('<dialog class="reference-dialog"'));
  assert.ok(header.indexOf('id="game-narration"') < header.indexOf('data-reference-title="How to Play"'));
  assert.ok(header.indexOf('data-reference-title="How to Play"') < header.indexOf('href="player.html?join=1"'));
  assert.match(html, /js\/reference-viewer\.js\?v=2/);
  assert.match(html, /id="reference-dialog"/);
  assert.match(guide, /Roll the dice/);
  assert.match(guide, /6 points/);
  assert.match(guide, /What information is used/i);
  assert.doesNotMatch(html, /What information is used/i);
  assert.doesNotMatch(guide, /Create and prepare game/);
  const combined = fs.readFileSync(path.join(__dirname, "..", "how-to-play.html"), "utf8");
  assert.match(combined, /href="game-player-help\.html[^"]*" data-guide-link/);
});

test("Chess help opens in the reference panel and the combined guide includes Chess", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "chess-player.html"), "utf8");
  const tag = html.match(/<a\b[^>]*id="chess-help"[^>]*>/)[0];
  assert.match(html, /js\/reference-viewer\.js\?v=2/);
  assert.match(html, /id="reference-dialog"/);
  assert.doesNotMatch(tag, /target="_blank"/);
  const app = viewer();
  app.link.href = new URL(tag.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"), "https://example.test/").href;
  app.link.click(click());
  const url = new URL(app.frame.src);
  assert.equal(app.dialog.open, true);
  assert.equal(url.searchParams.get("mode"), "chess");
  assert.equal(url.searchParams.get("from"), "chess-player");
  assert.equal(url.searchParams.get("embedded"), "1");
  app.back.click();
  assert.equal(app.link.focused, true);
  const chessModule = fs.readFileSync(path.join(__dirname, "..", "js", "chess-mode.mjs"), "utf8");
  const setup = chessModule.slice(chessModule.indexOf("const studio ="), chessModule.indexOf("const common ="));
  for (const [search, expected] of [["", "chess-player"], ["?host=1", "chess-host-player"]]) {
    const help = {href: app.link.href};
    vm.runInNewContext(setup, {$: () => help, document: {body: {dataset: {chessRole: "player"}}},
      window: {location: {search}}, URL, URLSearchParams});
    assert.equal(new URL(help.href).searchParams.get("from"), expected);
  }
  const guide = fs.readFileSync(path.join(__dirname, "..", "how-to-play.html"), "utf8");
  assert.match(guide, /href="#chess-mode" data-guide-section="chess"/);
  assert.match(guide, /data-guide-section="chess">✦ Chess: 2, 4, 6, 8 or 10 players/);
  assert.ok(guide.indexOf('id="chess-mode"') < guide.indexOf('class="guide-end"'));
  assert.match(guide, /Generate Player Codes/);
});

test("every player opens unfiltered help without losing their return context", () => {
  for (const [page, source] of [["player.html", "player"], ["game-player.html", "game-player"], ["draw-player.html", "draw-player"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const tag = html.match(/<a\b[^>]*href="how-to-play\.html[^"]*"[^>]*data-reference-title="How to Play"[^>]*>/)[0];
    const app = viewer();
    app.link.href = new URL(tag.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"), "https://example.test/").href;
    app.link.getAttribute = () => "How to Play";
    app.link.click(click());
    assert.equal(app.dialog.open, true, page);
    assert.equal(app.title.textContent, "How to Play", page);
    const url = new URL(app.frame.src);
    assert.equal(url.pathname, "/how-to-play.html", page);
    assert.equal(url.searchParams.get("from"), source, page);
    assert.equal(url.searchParams.get("embedded"), "1", page);
    const root = { dataset: {} };
    vm.runInNewContext(script("guide-mode.js"), {
      document: { documentElement: root }, window: { location: { search: url.search } }, URLSearchParams
    });
    assert.equal(root.dataset.guideMode, undefined, page);
    app.back.click();
    assert.equal(app.link.focused, true, page);
  }
});

test("language and device help opens from each requested page without leaving it", () => {
  for (const [page, source, prefix = ""] of [["index.html", "welcome"], ["personal.html", "home"], ["host.html", "studio"], ["player.html", "player"], ["game-host.html", "game-studio"], ["education/index.html", "educational-home", "../"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const header = html.slice(html.indexOf('<header class="topbar'), html.indexOf("<main"));
    assert.ok(header.includes(`href="${prefix}language-device-help.html?from=${source}" data-reference-title="Language &amp; Device Help"`), page);
    assert.match(html, /js\/reference-viewer\.js\?v=2/);
    assert.match(html, /id="reference-dialog"/);
  }
});

test("How to Play stays on Personal home rather than the edition chooser", () => {
  const entry = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const personal = fs.readFileSync(path.join(__dirname, "..", "personal.html"), "utf8");
  assert.doesNotMatch(entry, /href="how-to-play\.html/);
  assert.ok(personal.includes('href="how-to-play.html?from=home&amp;v=chess2" data-reference-title="How to Play"'));
  assert.match(personal, /js\/reference-viewer\.js\?v=2/);
  assert.match(personal, /id="reference-dialog"/);
});

test("Personal safe-play guidance retains general safeguards without classroom instructions", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "how-to-play.html"), "utf8");
  assert.match(html, /href="#safe-play">Safe play &amp; help<\/a>/);
  const section = html.match(/<section\b[^>]*id="safe-play"[^>]*>[\s\S]*?<\/section>/);
  assert.ok(section);
  assert.doesNotMatch(section[0], /classroom|educational|pupil|curriculum/i);
  assert.match(section[0], /non-identifying player nicknames/);
  assert.match(section[0], /sensitive personal information/);
  assert.match(section[0], /Copyright Disclaimer/);
  assert.match(section[0], /Terms and Privacy Notice/);
  assert.match(section[0], /Save and Close/);
});

test("all Personal help entry points request the updated guide", () => {
  for (const [page, source] of [
    ["personal.html", "home"], ["host.html", "studio"], ["player.html", "player"],
    ["game-host.html", "game-studio"], ["draw-host.html", "draw-studio"],
    ["game-player.html", "game-player"], ["draw-player.html", "draw-player"],
    ["draw-guess-host.html", "draw-studio"], ["draw-guess-player.html", "draw-player"]
  ]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const guide = html.match(/href="how-to-play\.html\?([^"]+)"/);
    assert.ok(guide, page);
    const params = new URLSearchParams(guide[1].replaceAll("&amp;", "&"));
    assert.equal(params.get("from"), source, page);
    assert.equal(params.get("v"), page.startsWith("draw-") ? "draw-guess1" : "chess2", page);
  }
});

test("public edition entrance preserves Personal access and cannot launch Educational sample workflows", () => {
  const entry = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const personal = fs.readFileSync(path.join(__dirname, "..", "personal.html"), "utf8");
  const educational = fs.readFileSync(path.join(__dirname, "..", "education", "index.html"), "utf8");
  assert.match(entry, /href="personal\.html">Explore Personal Mode/);
  assert.match(entry, /href="education\/index\.html">Explore Educational Mode/);
  assert.match(personal, /href="host\.html">Open Studio/);
  assert.match(personal, /href="player\.html\?join=1">Join with a player code/);
  const personalHeader = personal.slice(personal.indexOf('<header class="topbar'), personal.indexOf("<main"));
  assert.match(personalHeader, /href="index\.html">Choose experience/);
  assert.match(personalHeader, /href="admin\.html">Admin Portal/);
  assert.doesNotMatch(personalHeader, /href="our-story\.html"/);
  const educationalHeader = educational.slice(educational.indexOf('<header class="topbar'), educational.indexOf("<main"));
  assert.match(educationalHeader, /href="\.\.\/index\.html">Choose experience/);
  assert.doesNotMatch(educationalHeader, /href="\.\.\/personal\.html"/);
  for (const html of [entry, educational]) {
    assert.doesNotMatch(html, /(?:href|src)="[^"]*(?:preview\.html|education-preview\.mjs)/);
    assert.ok(html.includes("In Development - Available Soon"));
  }
  const educationalMain = educational.slice(educational.indexOf("<main"), educational.indexOf("</main>"));
  const buttons = [...educationalMain.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)];
  assert.equal(buttons.length, 3);
  for (const [, attributes] of buttons) assert.match(attributes, /\bdisabled\b/);
  assert.doesNotMatch(educational, /<form\b/);
  assert.match(educational, /connect-src https:\/\/status\.supabase\.com https:\/\/status\.openai\.com https:\/\/www\.githubstatus\.com;/);
  assert.match(educational, /form-action 'none'/);
});

test("studio guides select their own mode while home and host login guides remain combined", () => {
  for (const [page, source, mode] of [["game-host.html", "game-studio", "game"], ["draw-host.html", "draw-studio", "draw"],
    ["draw-guess-host.html", "draw-studio", "draw"]]) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const version = mode === "draw" ? "draw-guess1" : "chess2";
    assert.ok(html.includes(`href="how-to-play.html?from=${source}&amp;mode=${mode}&amp;v=${version}"`), page);
  }
  const hostHtml = fs.readFileSync(path.join(__dirname, "..", "host.html"), "utf8");
  assert.match(hostHtml, /id="host-how-to-play" href="how-to-play\.html\?from=studio&amp;v=chess2" data-reference-title="How to Play"/);
  function selectedMode(query) {
    const root = { dataset: {} };
    vm.runInNewContext(script("guide-mode.js"), {
      document: { documentElement: root }, window: { location: { search: query } }, URLSearchParams
    });
    return root.dataset.guideMode;
  }
  assert.equal(selectedMode("?from=studio&mode=story&embedded=1"), "story");
  assert.equal(selectedMode("?from=game-studio&mode=game&embedded=1"), "game");
  assert.equal(selectedMode("?from=draw-studio&mode=draw&embedded=1"), "draw");
  assert.equal(selectedMode("?from=chess-player&mode=chess&embedded=1"), "chess");
  assert.equal(selectedMode("?from=home"), undefined);
  assert.equal(selectedMode("?mode=unexpected"), undefined);
});
