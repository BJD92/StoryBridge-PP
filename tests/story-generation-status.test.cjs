const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

function shared() {
  const window = {};
  vm.runInNewContext(read("js/common.js"), {window});
  return window.StoryBridge;
}

test("shared generation is shown only for the current unexpired chapter", () => {
  const common = shared();
  const active = {chapter: 2, chapter_generation_id: "job", chapter_generation_chapter: 2,
    chapter_generation_until: new Date(Date.now() + 60000).toISOString()};
  assert.equal(common.chapterGenerating(active), true);
  assert.equal(common.chapterGenerating({...active, chapter: 3}), false);
  assert.equal(common.chapterGenerating({...active, ended: true}), false);
  assert.equal(common.chapterGenerating({...active, chapter_generation_until: new Date(0).toISOString()}), false);
  assert.equal(common.chapterGenerating({...active, chapter_generation_id: null}), false);
});

test("standard choices wait for generation and a failed or interrupted hold requires the host", () => {
  const common = shared();
  const base = {chapter:0, chapter_count:2, started:true, ended:false, discussion_complete:true,
    is_my_turn:true, choice_override:true, paused:true};
  const active = {...base, chapter_generation_id:"job", chapter_generation_chapter:0,
    chapter_generation_until:new Date(Date.now()+60000).toISOString()};
  assert.equal(common.canChoose(active), false);
  assert.match(common.choiceGateMessage(active), /timer is paused/i);
  for (const failed of [{...base,story_generation_failed:true},
    {...active,chapter_generation_until:new Date(0).toISOString()}]) {
    assert.equal(common.standardGenerationInterrupted(failed), true);
    assert.equal(common.canChoose(failed), false);
    assert.match(common.choiceGateMessage(failed), /Story Master to resume/i);
  }
  assert.equal(common.canChoose({...base,paused:false}), true);
});

test("a remote player sees and clears the generation overlay without replacing their own dice roll", () => {
  const children = [];
  function node() {
    return {children: [], parentNode: null, className: "", textContent: "",
      setAttribute() {},
      append(...items) { items.forEach(item => this.appendChild(item)); },
      appendChild(item) { item.parentNode = this; this.children.push(item); },
      removeChild(item) { this.children.splice(this.children.indexOf(item), 1); item.parentNode = null; }};
  }
  const body = node();
  body.children = children;
  const common = shared();
  common.sceneForChapter = () => ({emoji: "🐉"});
  const window = {StoryBridge: common, setInterval: () => 1, clearInterval() {}};
  const context = {window, document: {body, createElement: node}, console};
  const source = read("js/story.js");
  const marker = '  $("read-aloud").addEventListener';
  assert.ok(source.includes(marker));
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    window.testOverlay = {
      sync: function (value, isBusy) { story = value; busy = isBusy; syncGenerationOverlay(); },
      startOwnRoll: function () { showDiceOverlay(""); },
      clear: hideDiceOverlay
    };
  }());`, context);
  const active = {chapter: 0, chapter_generation_id: "job", chapter_generation_chapter: 0,
    chapter_generation_until: new Date(Date.now() + 60000).toISOString()};
  window.testOverlay.sync(active, false);
  assert.equal(children.length, 1);
  assert.equal(children[0].children[0].children[1].textContent, "Writing the next part of your story…");
  window.testOverlay.sync(active, false);
  assert.equal(children.length, 1);
  window.testOverlay.sync({...active, chapter: 1}, false);
  assert.equal(children.length, 0);
  window.testOverlay.startOwnRoll();
  const ownOverlay = children[0];
  window.testOverlay.sync(active, true);
  assert.equal(children[0], ownOverlay);
  assert.equal(ownOverlay.children[0].children[1].textContent, "Rolling the dice…");
  window.testOverlay.clear();
  assert.equal(children.length, 0);
});

test("the host live view tracks the shared generation status", () => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set(["hidden"]);
      elements.set(id, {classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        contains: name => classes.has(name),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name)
      }});
    }
    return elements.get(id);
  };
  const common = shared();
  common.chapterCount = () => 3;
  common.formatTime = () => "10:00";
  common.secondsUntilNextChoice = () => 0;
  const window = {StoryBridge: common};
  const context = {window, document: {getElementById: element}, console};
  const source = read("js/host.js");
  const marker = '  $("auth-form").addEventListener("submit", authenticate);';
  assert.ok(source.includes(marker));
  vm.runInNewContext(source.slice(0, source.indexOf(marker)) + `
    resetActivity = renderStoryTwist = renderCharacterReview = updateParticipantFields =
      renderParticipantLinks = renderParticipantReadiness = previewDraft =
      renderStageTracker = maybeGenerateChallenge = sendHostPresence = function () {};
    window.testShowSession = function (value) { if (!currentSession) currentSession = value; showSession(value); };
  }());`, context);
  const active = {id: "session", chapter: 0, chapter_count: 3, participant_count: 1,
    started: true, ended: false, remaining_seconds: 600, discussion_complete: true,
    chapter_generation_id: "job", chapter_generation_chapter: 0,
    chapter_generation_until: new Date(Date.now() + 60000).toISOString()};
  window.testShowSession(active);
  assert.equal(element("preview-generation-overlay").classList.contains("hidden"), false);
  window.testShowSession({...active, chapter: 1});
  assert.equal(element("preview-generation-overlay").classList.contains("hidden"), true);
  window.testShowSession({...active, chapter_generation_id: null});
  assert.equal(element("preview-generation-overlay").classList.contains("hidden"), true);
});

test("generation claims are exclusive, expire safely, and clear when the story changes", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.adventure_sessions (
      id uuid primary key, chapter bigint not null, started boolean not null, ended boolean not null,
      discussion_complete boolean not null, generated_story jsonb, last_activity_at timestamptz default now()
    );`);
  const sql = read("supabase/story-generation-status.sql");
  await db.exec(sql);
  await db.exec(sql);
  const session = "11111111-1111-4111-8111-111111111111";
  const first = "22222222-2222-4222-8222-222222222222";
  const second = "33333333-3333-4333-8333-333333333333";
  await db.query("insert into public.adventure_sessions(id,chapter,started,ended,discussion_complete,generated_story) values ($1, 0, true, false, true, '{}'::jsonb)", [session]);
  const claim = async id => (await db.query("select public.claim_story_generation($1, 0, $2) as claimed", [session, id])).rows[0].claimed;
  const release = async id => (await db.query("select public.release_story_generation($1, $2) as released", [session, id])).rows[0].released;
  assert.equal(await claim(first), true);
  assert.equal(await claim(second), false);
  await db.query("update public.adventure_sessions set chapter_generation_until = now() - interval '1 second' where id = $1", [session]);
  assert.equal(await claim(second), true);
  assert.equal(await release(first), false);
  assert.equal((await db.query("select chapter_generation_id from public.adventure_sessions where id = $1", [session])).rows[0].chapter_generation_id, second);
  await db.query("update public.adventure_sessions set generated_story = '{\"chapters\":[]}' where id = $1", [session]);
  assert.equal((await db.query("select chapter_generation_id from public.adventure_sessions where id = $1", [session])).rows[0].chapter_generation_id, null);
  assert.equal(await claim(first), true);
  assert.equal(await release(first), true);
  assert.equal(await claim(first), true);
  await db.query("update public.adventure_sessions set ended = true where id = $1", [session]);
  assert.equal(await claim(second), false);
  assert.equal((await db.query("select chapter_generation_id from public.adventure_sessions where id = $1", [session])).rows[0].chapter_generation_id, null);
  const permissions = await db.query(`select
    has_function_privilege('anon', 'public.claim_story_generation(uuid,bigint,uuid)', 'execute') as anon,
    has_function_privilege('authenticated', 'public.release_story_generation(uuid,uuid)', 'execute') as authenticated,
    has_function_privilege('service_role', 'public.claim_story_generation(uuid,bigint,uuid)', 'execute') as service`);
  assert.deepEqual(permissions.rows[0], {anon: false, authenticated: false, service: true});
});
