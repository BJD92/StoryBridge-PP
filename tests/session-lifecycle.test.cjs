const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");

test("activity reporting is interaction-driven, throttled, and reports failures", async () => {
  const handlers = new Map(), errors = [];
  let now = 100000, calls = 0;
  const window = {};
  const context = {
    window, document: { hidden: false, addEventListener(name, handler) { handlers.set(name, handler); } },
    Date: class extends Date { static now() { return now; } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), context);
  window.StoryBridge.watchSessionActivity(async () => {
    calls++;
    if (calls === 3) throw new Error("Offline");
  }, error => errors.push(error.message));
  assert.equal(calls, 0);
  await handlers.get("pointerdown")();
  await handlers.get("keydown")();
  assert.equal(calls, 1);
  now += 30000;
  await handlers.get("keydown")();
  assert.equal(calls, 2);
  now += 30000;
  await handlers.get("pointerdown")();
  assert.deepEqual(errors, ["Offline"]);
});

test("host sign-out requires confirmed cleanup and reports which stage failed", async () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), { window });
  const calls = [];
  let response = { data: { story: 2, game: 1, draw: 1 } };
  let authError = null;
  const client = {
    async rpc(name) { calls.push(name); return response; },
    auth: { async signOut() { calls.push("sign-out"); return { error: authError }; } }
  };
  await window.StoryBridge.signOutHost(client);
  assert.deepEqual(calls, ["host_end_active_sessions", "sign-out"]);
  for (const failure of [
    { error: { message: "Offline" } },
    { data: null },
    { data: { story: 0, game: 0 } },
    { data: { story: 0, game: 0, draw: -1 } }
  ]) {
    calls.length = 0;
    response = failure;
    await assert.rejects(window.StoryBridge.signOutHost(client), /Sign-out has not completed/);
    assert.deepEqual(calls, ["host_end_active_sessions"]);
  }
  response = { data: { story: 0, game: 0, draw: 0 } };
  authError = { message: "Authentication server unavailable" };
  await assert.rejects(window.StoryBridge.signOutHost(client), /sessions have closed, but sign-out failed/);
});

test("idle sign-out checks Story, Game and Draw activity before closing sessions", async () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), { window });
  const calls = [];
  let active = {data: true}, gameActive = {data: false}, drawActive = {data: false}, cleanup = {data: {story: 1, game: 0, draw: 0}};
  const client = {
    async rpc(name) {
      calls.push(name);
      return name === "parent_has_active_group_story" ? active :
        name === "parent_has_active_group_game" ? gameActive :
          name === "parent_has_active_group_draw" ? drawActive : cleanup;
    },
    auth: {async signOut() { calls.push("sign-out"); return {}; }}
  };
  assert.equal(await window.StoryBridge.signOutHost(client, () => true), false);
  assert.deepEqual(calls, ["parent_has_active_group_story"]);
  calls.length = 0;
  active = {data: false};
  assert.equal(await window.StoryBridge.signOutHost(client, () => false), false);
  assert.deepEqual(calls, ["parent_has_active_group_story"]);
  calls.length = 0;
  active = {error: {message: "Offline"}};
  await assert.rejects(window.StoryBridge.signOutHost(client, () => true), /verify player activity/i);
  assert.deepEqual(calls, ["parent_has_active_group_story"]);
  calls.length = 0;
  active = {data: null};
  await assert.rejects(window.StoryBridge.signOutHost(client, () => true), /verify player activity/i);
  assert.deepEqual(calls, ["parent_has_active_group_story"]);
  calls.length = 0;
  active = {data: false};
  gameActive = {data: true};
  assert.equal(await window.StoryBridge.signOutHost(client, () => true), false);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game"]);
  calls.length = 0;
  gameActive = {error: {message: "Offline"}};
  await assert.rejects(window.StoryBridge.signOutHost(client, () => true), /verify player activity/i);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game"]);
  calls.length = 0;
  gameActive = {data: false};
  drawActive = {data: true};
  assert.equal(await window.StoryBridge.signOutHost(client, () => true), false);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game", "parent_has_active_group_draw"]);
  calls.length = 0;
  drawActive = {error: {message: "Offline"}};
  await assert.rejects(window.StoryBridge.signOutHost(client, () => true), /verify player activity/i);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game", "parent_has_active_group_draw"]);
  calls.length = 0;
  drawActive = {data: false};
  assert.equal(await window.StoryBridge.signOutHost(client, () => true), true);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game", "parent_has_active_group_draw", "host_end_inactive_sessions", "sign-out"]);
  calls.length = 0;
  cleanup = {data: false};
  assert.equal(await window.StoryBridge.signOutHost(client, () => true), false);
  assert.deepEqual(calls, ["parent_has_active_group_story", "parent_has_active_group_game", "parent_has_active_group_draw", "host_end_inactive_sessions"]);
  calls.length = 0;
  cleanup = {data: {story: 1, game: 0, draw: 0}};
  assert.equal(await window.StoryBridge.signOutHost(client), true);
  assert.deepEqual(calls, ["host_end_active_sessions", "sign-out"]);
});

for (const mode of ["game", "draw"]) {
  test(`${mode} studio preserves login on deferred or failed idle sign-out`, async () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "js", mode + "-host.js"), "utf8");
    const start = source.indexOf("  async function signOut(timedOut)");
    const end = source.indexOf(mode === "game" ? '  $("game-return-modes")' : '  $("draw-sign-out")', start);
    assert.ok(start >= 0 && end > start);
    let now = 2000000, last = now - 1000000, response = false, navigated = false, idleCheck;
    const context = {
      signingOut: false, lastIdleCheck: 0, activityKey: "last", idleLimit: 15 * 60 * 1000, client: {},
      Date: class extends Date { static now() { return now; } },
      setBusy() {},
      touchActivity() { last = now; },
      touch() { last = now; },
      navigate() { navigated = true; },
      window: {
        localStorage: {getItem() { return last; }, setItem() {}, removeItem() {}},
        location: {assign() { navigated = true; }},
        StoryBridge: {async signOutHost(_client, check) {
          idleCheck = check;
          if (response instanceof Error) throw response;
          return response;
        }}
      }
    };
    vm.runInNewContext(source.slice(start, end) + "\nthis.signOut = signOut;", context);
    assert.equal(await context.signOut(true), false);
    assert.equal(last, now);
    assert.equal(context.signingOut, false);
    assert.equal(navigated, false);
    assert.equal(idleCheck(), false);
    now += 1000000;
    response = new Error("Offline");
    await assert.rejects(context.signOut(true), /Offline/);
    assert.equal(context.signingOut, false);
    assert.equal(navigated, false);
    response = true;
    assert.equal(await context.signOut(false), true);
    assert.equal(idleCheck, null);
    assert.equal(navigated, true);
  });
}

test("authoritative Story and Game session lifecycles", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory",
}, async t => {
  const { PGlite } = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const { pgcrypto } = require(path.join(process.env.PGLITE_DIR, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  await db.exec(`
    create schema extensions; create schema auth; create schema storage;
    create role anon; create role authenticated; create role service_role;
    create extension pgcrypto with schema extensions;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    create function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
    create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema public,extensions,auth to anon,authenticated,service_role;
    create function public.host_is_banned(uuid) returns boolean language sql as $$ select false $$;
  `);
  for (const name of ["schema", "ai", "join-codes", "finish-adventure", "pacing", "story-twists", "teamwork-challenges",
    "characters", "cleanup-sessions", "scheduled-cleanup", "game-multiplayer", "game-setup-upgrade",
    "game-single-active-upgrade", "game-long-board-upgrade", "game-themed-pieces-upgrade", "game-characters-upgrade",
    "game-fixed-tokens-upgrade", "game-card-reveal-upgrade", "game-code-expiry-upgrade"]) {
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", name + ".sql"), "utf8"));
  }
  const upgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "session-lifecycle-upgrade.sql"), "utf8");
  await db.exec(upgrade);
  await db.exec(upgrade);
  const presenceUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-host-presence-upgrade.sql"), "utf8");
  await db.exec(presenceUpgrade);
  await db.exec(presenceUpgrade);
  const hostChoiceUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-host-choice-upgrade.sql"), "utf8");
  await db.exec(hostChoiceUpgrade);
  await db.exec(hostChoiceUpgrade);
  const generationUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-generation-status.sql"), "utf8");
  await db.exec(generationUpgrade);
  await db.exec(generationUpgrade);
  const mysteryFoundation = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-mystery-foundation.sql"), "utf8");
  await db.exec(mysteryFoundation);
  await db.exec(mysteryFoundation);
  const mysteryReview = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-mystery-review.sql"), "utf8");
  await db.exec(mysteryReview);
  await db.exec(mysteryReview);
  const storyPlan = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-plan.sql"), "utf8");
  await db.exec(storyPlan);
  await db.exec(storyPlan);
  const standardGeneration = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-standard-generation-hold.sql"), "utf8");
  await db.exec(standardGeneration);
  await db.exec(standardGeneration);
  const storyInstructions = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-instructions.sql"), "utf8");
  await db.exec(storyInstructions);
  await db.exec(storyInstructions);
  const turnUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-turn-flow-upgrade.sql"), "utf8");
  await db.exec(turnUpgrade);
  await db.exec(turnUpgrade);
  const feedbackUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-feedback-upgrade.sql"), "utf8");
  await db.exec(feedbackUpgrade);
  await db.exec(feedbackUpgrade);
  const closeOrderUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-card-close-order-upgrade.sql"), "utf8");
  await db.exec(closeOrderUpgrade);
  await db.exec(closeOrderUpgrade);
  const adventureUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-adventure-upgrade.sql"), "utf8");
  await db.exec(adventureUpgrade);
  await db.exec(adventureUpgrade);
  const owner = crypto.randomUUID(), other = crypto.randomUUID();
  await db.query("insert into auth.users(id) values($1),($2)", [owner, other]);
  const token = () => crypto.randomBytes(32).toString("hex");
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  async function identity(role, user) {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || ""]);
    await db.exec(`set role ${role}`);
  }
  async function one(sql, args = []) { return (await db.query(sql, args)).rows[0]; }
  async function game(user = owner) {
    const tokens = [token(), token()];
    await identity("authenticated", user);
    const id = (await one("select public.game_create(20,$1::jsonb,array[3,6]) as id",
      [JSON.stringify(tokens.map((value, slot) => ({ name: `Player ${slot + 1}`, token_hash: hash(value) })))] )).id;
    await db.exec("reset role");
    const state = (await one("select state from public.game_sessions where id=$1", [id])).state;
    Object.assign(state, { phase: "card", pendingCard: 0, turnReadyAt: Date.now() + 3000,
      theme: { title: "Forest", stone: "leaf", palette: "forest", mapVersion: crypto.randomUUID() } });
    state.players[0].position = 3; state.players[0].points = 8;
    await one("update public.game_sessions set state=$2::jsonb,cards=$3::jsonb where id=$1",
      [id, JSON.stringify(state), JSON.stringify([{ type: "points", text: "A gift", amount: 2 }])]);
    await one("insert into public.game_assets(session_id,map_image,stone_image) values($1,decode('ffd8aabbffd9','hex'),decode('ffd8ccddffd9','hex'))", [id]);
    return { id, tokens, state };
  }
  async function story(user = owner, language = "en") {
    await db.exec("reset role");
    const id = crypto.randomUUID(), value = token();
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone,generated_story,story_language)
      values($1,$2,$3,'River','A forest','wonder',$4::jsonb,$5)`,
    [id, user, hash(value), JSON.stringify({ chapters: [{ title: "Forest", scene: "A path", choices: ["Left", "Right"] }] }), language]);
    await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,0,'River',$2)", [id, hash(value)]);
    return { id, token: value };
  }
  async function issue(mode, id, value, code = "ABCDEFGHJK", slot = 0) {
    await identity("authenticated", owner);
    return (await one(`select public.${mode === "game" ? "game" : "parent"}_create_join_code($1,$2,$3,$4,$5,$6) as result`,
      [id, slot, hash(value), hash(code), "a".repeat(160), "b".repeat(24)])).result;
  }

  const legacyStory = await story();
  await one("update public.adventure_sessions set chapter_count=21 where id=$1", [legacyStory.id]);
  const chapterLimit = fs.readFileSync(path.join(__dirname, "..", "supabase", "story-chapter-limit.sql"), "utf8");
  await db.exec(chapterLimit);
  await db.exec(chapterLimit);

  await t.test("chapter limit protects new adventures while legacy adventures can restart and advance", async () => {
    await identity("authenticated", owner);
    const create = count => one(`insert into public.adventure_sessions
      (id,parent_id,child_token_hash,hero,concept,tone,chapter_count)
      values($1,$2,$3,'River','A forest','wonder',$4) returning id`,
      [crypto.randomUUID(), owner, hash(token()), count]);
    const created = await create(20);
    await assert.rejects(() => create(21), /at most 20 chapters/);
    await assert.rejects(() => one("update public.adventure_sessions set chapter_count=21 where id=$1", [created.id]),
      /at most 20 chapters/);
    await assert.rejects(() => one("update public.adventure_sessions set chapter_count=22 where id=$1", [legacyStory.id]),
      /at most 20 chapters/);
    await one(`update public.adventure_sessions set chapter_count=chapter_count,chapter=0,started=true,
      discussion_complete=true,choice_override=true,host_seen_at=clock_timestamp(),
      last_activity_at=clock_timestamp() where id=$1`, [legacyStory.id]);
    const prior = (await one("select generated_story from public.adventure_sessions where id=$1", [legacyStory.id])).generated_story;
    const generation = crypto.randomUUID();
    await identity("service_role");
    assert.equal((await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb) as value",
      [legacyStory.id, owner, generation, JSON.stringify(prior)])).value, true);
    const next = {chapters: [...prior.chapters, {title: "River", scene: "A bridge", choices: ["Cross", "Wait"]}]};
    const advanced = (await one("select public.advance_standard_story_generation($1,$2,null,null,0,$3,0,0,$4::jsonb,null) as value",
      [legacyStory.id, generation, owner, JSON.stringify(next)])).value;
    assert.equal(advanced.chapter, 1);
    assert.equal(advanced.chapter_count, 21);
    await identity("authenticated", owner);
    await one(`update public.adventure_sessions set chapter_count=21,chapter=0,started=false,
      generated_story=$2::jsonb where id=$1`, [legacyStory.id, JSON.stringify(prior)]);
    const restarted = await one("select chapter,chapter_count from public.adventure_sessions where id=$1", [legacyStory.id]);
    assert.equal(restarted.chapter, 0);
    assert.equal(Number(restarted.chapter_count), 21);
    await db.exec("reset role");
  });

  await t.test("next-chapter guidance is private, durable and locked during generation", async () => {
    const s = await story(), connection = token();
    await one(`update public.adventure_sessions set started=true,discussion_complete=true,choice_override=true,
      host_seen_at=clock_timestamp(),last_activity_at=clock_timestamp() where id=$1`, [s.id]);
    await one(`update public.adventure_participants set connection_hash=$2,connection_expires_at=clock_timestamp()+interval '2 minutes'
      where session_id=$1 and slot=0`, [s.id, hash(connection)]);
    await identity("authenticated", owner);
    const get = () => one("select public.parent_get_story_twist($1,0) as value", [s.id]);
    const set = value => one("select public.parent_set_story_twist($1,0,$2) as value", [s.id, value]);
    assert.equal((await get()).value.suggestion, null);
    assert.equal((await set("A secret garden")).value.suggestion, "A secret garden");
    assert.equal((await get()).value.suggestion, "A secret garden");
    await assert.rejects(() => set("x".repeat(501)), /Invalid story guidance/);
    await identity("authenticated", other);
    await assert.rejects(get, /Adventure not found/);
    await assert.rejects(() => set("Other host"), /Adventure not found/);
    await identity("anon");
    await assert.rejects(get, /permission denied/);
    await assert.rejects(() => one("select * from public.adventure_story_twists"), /permission denied/);
    const playerView = (await one("select public.get_child_adventure($1,$2) as value", [s.token, connection])).value;
    assert.doesNotMatch(JSON.stringify(playerView), /A secret garden/);
    const generation = crypto.randomUUID();
    await db.exec("reset role");
    const prior = (await one("select generated_story from public.adventure_sessions where id=$1", [s.id])).generated_story;
    await identity("service_role");
    assert.equal((await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb) as value",
      [s.id, owner, generation, JSON.stringify(prior)])).value, true);
    await identity("authenticated", owner);
    assert.equal((await get()).value.suggestion, "A secret garden");
    await assert.rejects(() => set("Changed during generation"), /being created or reviewed/);
    await assert.rejects(() => set(null), /being created or reviewed/);
    await identity("service_role");
    await one("select public.release_standard_story_generation($1,$2)", [s.id, generation]);
    await identity("authenticated", owner);
    assert.equal((await set(null)).value.applied, false);
    assert.equal((await get()).value.suggestion, null);
  });

  await t.test("story plans remain private and require current host approval", async () => {
    await db.exec("reset role");
    const id = crypto.randomUUID(), value = token(), connection = token(), generation = crypto.randomUUID();
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone,story_plan_required)
      values($1,$2,$3,'River','A forest','wonder',true)`, [id, owner, hash(value)]);
    await one(`insert into public.adventure_participants(session_id,slot,label,child_token_hash,connection_hash,connection_expires_at)
      values($1,0,'River',$2,$3,clock_timestamp()+interval '2 minutes')`, [id, hash(value), hash(connection)]);
    await assert.rejects(one("update public.adventure_sessions set started=true where id=$1", [id]), /opening.*before starting/i);
    await identity("service_role", null);
    const claim = await one("select public.claim_story_plan($1,$2,$3,null,false) as snapshot", [id, owner, generation]);
    assert.equal(claim.snapshot.participants[0].name, "River");
    const staged = await one("select public.stage_story_plan($1,$2,$3,$4) as revision",
      [id, owner, generation, "A private plan"]);
    await assert.rejects(one("select * from public.story_plans"), /permission denied/i);
    await assert.rejects(one("select public.claim_story_plan($1,$2,$3,$4,false)",
      [id, owner, crypto.randomUUID(), crypto.randomUUID()]), /plan changed/i);
    await assert.rejects(one("select public.claim_story_plan($1,$2,$3,null,false)",
      [id, owner, crypto.randomUUID()]), /plan changed/i);
    const editGeneration = crypto.randomUUID();
    await one("select public.claim_story_plan($1,$2,$3,$4,true)", [id, owner, editGeneration, staged.revision]);
    const edited = await one("select public.stage_story_plan($1,$2,$3,$4) as revision",
      [id, owner, editGeneration, "An edited private plan"]);
    await assert.rejects(one("select public.claim_story_plan($1,$2,$3,$4,false)",
      [id, owner, crypto.randomUUID(), staged.revision]), /plan changed/i);
    await db.exec("reset role");
    await one("update public.adventure_participants set label='River Two' where session_id=$1", [id]);
    await identity("service_role", null);
    await assert.rejects(one("select public.claim_story_plan($1,$2,$3,$4,true)",
      [id, owner, crypto.randomUUID(), edited.revision]), /plan changed/i);
    const regenerate = crypto.randomUUID();
    await one("select public.claim_story_plan($1,$2,$3,$4,false)", [id, owner, regenerate, edited.revision]);
    await one("select public.release_story_plan($1,$2)", [id, regenerate]);
    await db.exec("reset role");
    await one("update public.adventure_participants set label='River' where session_id=$1", [id]);
    await identity("anon", null);
    await assert.rejects(one("select * from public.story_plans"), /permission denied/i);
    await assert.rejects(one("select public.host_get_story_plan($1)", [id]), /permission denied/i);
    const playerView = (await one("select public.get_child_adventure($1,$2) as data", [value, connection])).data;
    assert.equal(playerView.generated_story, null);
    assert.doesNotMatch(JSON.stringify(playerView), /edited private plan/i);
    await identity("authenticated", other);
    await assert.rejects(one("select public.host_get_story_plan($1)", [id]), /not found/i);
    await assert.rejects(one("select public.host_approve_story_plan($1,$2)", [id, edited.revision]), /cannot be approved/i);
    await identity("authenticated", owner);
    const before = await one("select public.host_get_story_plan($1) as result", [id]);
    assert.equal(before.result.plan, "An edited private plan");
    assert.equal(before.result.approved, false);
    await assert.rejects(one("select public.host_approve_story_plan($1,$2)", [id, staged.revision]), /changed/i);
    assert.equal((await one("select public.host_approve_story_plan($1,$2) as ok", [id, edited.revision])).ok, true);
    await db.exec("reset role");
    await one("update public.adventure_participants set label='River Two' where session_id=$1", [id]);
    await identity("service_role", null);
    const staleGeneration = crypto.randomUUID();
    await one("select public.claim_story_plan($1,$2,$3,$4,false)", [id, owner, staleGeneration, edited.revision]);
    const refreshedPlan = await one("select public.stage_story_plan($1,$2,$3,$4) as revision",
      [id, owner, staleGeneration, "A new private plan"]);
    await identity("authenticated", owner);
    await one("select public.host_approve_story_plan($1,$2)", [id, refreshedPlan.revision]);
    await db.exec("reset role");
    await assert.rejects(one("update public.adventure_sessions set concept='Changed',generated_story='{}' where id=$1", [id]),
      /settings changed/i);
    await one("update public.adventure_sessions set generated_story=$2::jsonb where id=$1",
      [id, JSON.stringify({chapters:[{title:"Start",scene:"River explores.",activity:"Why?",choices:["Go","Wait"]}]})]);
    await one("update public.adventure_sessions set ended=true where id=$1", [id]);
    assert.equal((await one("select count(*)::int as count from public.story_plans where session_id=$1", [id])).count, 0);
  });

  await t.test("player-created characters stay locked through planning and a restart clears the plan", async () => {
    await db.exec("reset role");
    const id = crypto.randomUUID(), value = token(), generation = crypto.randomUUID();
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone,story_plan_required,character_setup)
      values($1,$2,$3,'Mia','A forest','wonder',true,true)`, [id, owner, hash(value)]);
    await one(`insert into public.adventure_participants(session_id,slot,label,child_token_hash,character_name,character_strength,character_item)
      values($1,0,'Mia',$2,'Nova','kindness','compass')`, [id, hash(value)]);
    await identity("service_role", null);
    await assert.rejects(one("select public.claim_story_plan($1,$2,$3,null,false)", [id, owner, generation]), /cannot be prepared/i);
    await identity("authenticated", owner);
    const locked = await one("select public.parent_lock_characters($1) as data", [id]);
    assert.equal(locked.data.participants[0].name, "Nova");
    await identity("service_role", null);
    const claim = await one("select public.claim_story_plan($1,$2,$3,null,false) as snapshot", [id, owner, generation]);
    assert.equal(claim.snapshot.participants[0].item, "compass");
    const plan = await one("select public.stage_story_plan($1,$2,$3,$4) as revision",
      [id, owner, generation, "A story about a compass"]);
    await identity("authenticated", owner);
    await one("select public.host_approve_story_plan($1,$2)", [id, plan.revision]);
    await one("update public.adventure_sessions set generated_story=$2::jsonb where id=$1", [id,
      JSON.stringify({_character_revision:locked.data.revision,
        chapters:[{title:"Start",scene:"Nova explores.",activity:"Why?",choices:["Go","Wait"]}]})]);
    await db.exec("reset role");
    await one("insert into public.adventure_challenge_answers(session_id,chapter,correct_index) values($1,0,1)", [id]);
    await one(`insert into public.adventure_challenge_jobs(session_id,challenge_id,generation_id,expires_at)
      values($1,$2,$3,clock_timestamp()+interval '2 minutes')`, [id, crypto.randomUUID(), crypto.randomUUID()]);
    await identity("authenticated", owner);
    await one("update public.adventure_sessions set generated_story=null,concept='A new forest' where id=$1", [id]);
    assert.equal((await one("select public.host_get_story_plan($1) as plan", [id])).plan, null);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as count from public.adventure_challenge_answers where session_id=$1", [id])).count, 0);
    assert.equal((await one("select count(*)::int as count from public.adventure_challenge_jobs where session_id=$1", [id])).count, 0);
  });

  await t.test("mystery case review and private profiles are scoped to the correct host and player", async () => {
    const s = await story(), second = token(), connections = [token(), token()];
    await one("update public.adventure_sessions set participant_count=2,turn_order=array[0,1] where id=$1", [s.id]);
    await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,1,'Friend',$2)", [s.id, hash(second)]);
    for (let slot = 0; slot < 2; slot++) {
      await one("update public.adventure_participants set connection_hash=$3,connection_expires_at=clock_timestamp()+interval '2 minutes' where session_id=$1 and slot=$2",
        [s.id, slot, hash(connections[slot])]);
    }
    const plan = {
      title: "The train mystery", premise: "A valuable item has disappeared.", solution: "The guard hid it.",
      roles: [
        {role: "Engineer", secret: "I saw a blue parcel.", clue: "A wheel was marked.", is_villain: false},
        {role: "Guard", secret: "I hid the parcel.", clue: "The parcel is safe.", is_villain: true},
      ],
    };
    const claim = (generation, villain = true) => one(
      "select public.claim_story_mystery_generation($1,$2,$3,$4) as value", [s.id, owner, generation, villain]);
    const stage = (value, generation) => one("select public.stage_story_mystery_case($1,$2,$3,$4::jsonb) as value",
      [s.id, owner, generation, JSON.stringify(value)]);
    await identity("authenticated", owner);
    await assert.rejects(() => stage(plan, crypto.randomUUID()), /permission denied/);
    await assert.rejects(() => claim(crypto.randomUUID()), /permission denied/);
    await assert.rejects(() => one("select * from public.story_mystery_cases"), /permission denied/);
    await identity("service_role");
    const firstGeneration = crypto.randomUUID();
    await assert.rejects(() => one("select public.claim_story_mystery_generation($1,$2,$3,true)",
      [s.id, other, firstGeneration]), /cannot be prepared/);
    assert.equal((await claim(firstGeneration)).value.participants.length, 2);
    assert.equal((await claim(crypto.randomUUID())).value, null);
    await assert.rejects(() => stage(plan, crypto.randomUUID()), /generation expired/);
    await db.exec("reset role");
    await one("update public.story_mystery_generations set expires_at=clock_timestamp()-interval '1 second' where session_id=$1", [s.id]);
    await identity("service_role");
    const replacementGeneration = crypto.randomUUID();
    assert.ok((await claim(replacementGeneration)).value);
    await assert.rejects(() => stage(plan, firstGeneration), /generation expired/);
    await one("select public.release_story_mystery_generation($1,$2)", [s.id, replacementGeneration]);
    await claim(firstGeneration);
    const invalid = structuredClone(plan); invalid.roles[0].is_villain = true;
    await assert.rejects(() => stage(invalid, firstGeneration), /villain assignment/);
    await db.exec("reset role");
    await one("update public.adventure_sessions set concept='Changed idea' where id=$1", [s.id]);
    await identity("service_role");
    await assert.rejects(() => stage(plan, firstGeneration), /adventure changed/);
    await one("select public.release_story_mystery_generation($1,$2)", [s.id, firstGeneration]);
    const noVillainGeneration = crypto.randomUUID();
    await claim(noVillainGeneration, false);
    await assert.rejects(() => stage(plan, noVillainGeneration), /villain assignment/);
    const noVillain = structuredClone(plan); noVillain.roles[1].is_villain = false;
    const previousRevision = (await stage(noVillain, noVillainGeneration)).value;
    const nextGeneration = crypto.randomUUID();
    await claim(nextGeneration);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.host_approve_story_mystery_case($1,$2)", [s.id, previousRevision]),
      /cannot be approved/);
    await identity("service_role");
    const revision = (await stage(plan, nextGeneration)).value;
    await identity("anon");
    await assert.rejects(() => one("select public.child_get_story_mystery_profile($1,$2)", [s.token, connections[0]]),
      /not available/);
    const snapshot = (await one("select public.get_child_adventure($1,$2) as value", [s.token, connections[0]])).value;
    assert.doesNotMatch(JSON.stringify(snapshot), /I saw a blue parcel|I hid the parcel|The guard hid it/);
    await assert.rejects(() => one("select public.host_get_story_mystery_case($1)", [s.id]), /permission denied/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.host_get_story_mystery_case($1)", [s.id]), /not found/);
    await assert.rejects(() => one("select public.host_approve_story_mystery_case($1,$2)", [s.id, revision]), /cannot be approved/);
    await identity("authenticated", owner);
    assert.deepEqual((await one("select public.host_get_story_mystery_case($1) as value", [s.id])).value.plan, plan);
    await assert.rejects(() => one("select public.host_approve_story_mystery_case($1,$2)", [s.id, previousRevision]), /changed/);
    await db.exec("reset role");
    await one("update public.adventure_sessions set concept='Another idea' where id=$1", [s.id]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.host_get_story_mystery_case($1) as value", [s.id])).value.stale, true);
    await assert.rejects(() => one("select public.host_approve_story_mystery_case($1,$2)", [s.id, revision]), /changed/);
    await db.exec("reset role");
    await one("update public.adventure_sessions set concept='Changed idea' where id=$1", [s.id]);
    await one("update public.adventure_participants set slot=2 where session_id=$1 and slot=1", [s.id]);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.host_approve_story_mystery_case($1,$2)", [s.id, revision]), /cannot be approved/);
    await db.exec("reset role");
    await one("update public.adventure_participants set slot=1 where session_id=$1 and slot=2", [s.id]);
    await identity("authenticated", owner);
    await one("select public.host_approve_story_mystery_case($1,$2)", [s.id, revision]);
    await identity("anon");
    const first = (await one("select public.child_get_story_mystery_profile($1,$2) as value", [s.token, connections[0]])).value;
    const next = (await one("select public.child_get_story_mystery_profile($1,$2) as value", [second, connections[1]])).value;
    assert.equal(first.role, "Engineer"); assert.equal(first.secret, plan.roles[0].secret);
    assert.equal(first.is_villain, false);
    assert.equal(next.role, "Guard"); assert.equal(next.secret, plan.roles[1].secret);
    assert.equal(next.is_villain, true);
    assert.deepEqual(first.roles, [{slot: 0, name: "River", role: "Engineer"}, {slot: 1, name: "Friend", role: "Guard"}]);
    assert.doesNotMatch(JSON.stringify(first), /I hid the parcel|The parcel is safe|The guard hid it/);
    assert.doesNotMatch(JSON.stringify(next), /I saw a blue parcel|A wheel was marked|The guard hid it/);
    await assert.rejects(() => one("select public.child_get_story_mystery_profile($1,$2)", [s.token, connections[1]]),
      /already in use/);
    await db.exec("reset role");
    await one("update public.adventure_participants set label='Replacement' where session_id=$1 and slot=1", [s.id]);
    await identity("anon");
    await assert.rejects(() => one("select public.child_get_story_mystery_profile($1,$2)", [s.token, connections[0]]),
      /not available/);
    await identity("service_role");
    await assert.rejects(() => claim(crypto.randomUUID()), /already approved/);
    await db.exec("reset role");
    await one("update public.adventure_sessions set ended=true where id=$1", [s.id]);
    assert.equal((await one("select count(*)::int as count from public.story_mystery_cases where session_id=$1", [s.id])).count, 0);
  });

  await t.test("mystery chapters and artwork stay private until the owner approves", async () => {
    await db.exec("reset role");
    const id = crypto.randomUUID(), player = token(), connection = token();
    await one(`insert into public.adventure_sessions(id,parent_id,child_token_hash,hero,concept,tone,mystery_mode)
      values($1,$2,$3,'River','A train mystery','mystery',true)`, [id, owner, hash(player)]);
    await one(`insert into public.adventure_participants(session_id,slot,label,child_token_hash,connection_hash,connection_expires_at)
      values($1,0,'River',$2,$3,clock_timestamp()+interval '2 minutes')`, [id, hash(player), hash(connection)]);
    const plan = {title: "Train", premise: "A parcel is missing.", solution: "It was hidden.",
      roles: [{role: "Engineer", secret: "I saw a parcel.", clue: "A blue ribbon.", is_villain: false}]};
    await identity("service_role");
    const caseGeneration = crypto.randomUUID();
    await one("select public.claim_story_mystery_generation($1,$2,$3,false)", [id, owner, caseGeneration]);
    const caseRevision = (await one("select public.stage_story_mystery_case($1,$2,$3,$4::jsonb) as value",
      [id, owner, caseGeneration, JSON.stringify(plan)])).value;
    await identity("authenticated", owner);
    await one("select public.host_approve_story_mystery_case($1,$2)", [id, caseRevision]);
    await assert.rejects(() => one("select public.parent_set_timer($1,1080,false,false)", [id]), /Approve the mystery/);
    const parentHash = hash(owner);
    async function prepareDraft(expected, prior, title) {
      const generation = crypto.randomUUID();
      await identity("service_role");
      const claimResult = expected < 0 ?
        await one("select public.claim_story_mystery_opening($1,$2,$3,$4) as value", [id, owner, generation, caseRevision]) :
        await one("select public.claim_story_mystery_chapter($1,$2,$3,$4,0,null) as value", [id, owner, generation, expected]);
      assert.equal(claimResult.value, true);
      if (expected >= 0) {
        await identity("authenticated", owner);
        await assert.rejects(() => one("select public.parent_set_timer($1,1080,false,false)", [id]), /timer is held/);
        await identity("service_role");
      }
      const image = `${parentHash}/${id}/${generation}/chapter-${expected + 2}.jpg`;
      const chapter = {title, scene: title + " scene", activity: "What do you think?",
        choices: ["Look", "Listen"], image_path: image, image_reference_eligible: true};
      const next = {chapters: [...(prior ? prior.chapters : []), chapter], choice_history: []};
      await identity("service_role");
      const revision = (await one(`select public.stage_story_mystery_chapter($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::jsonb) as value`,
        [id, owner, generation, caseRevision, expected, prior ? JSON.stringify(prior) : null, expected < 0 ? null : 0,
          expected < 0 ? null : 0, null, JSON.stringify(next)])).value;
      return {revision, image, next};
    }
    const opening = await prepareDraft(-1, null, "Private opening");
    await identity("anon");
    await assert.rejects(() => one("select * from public.story_mystery_chapter_drafts"), /permission denied/);
    const before = (await one("select public.get_child_adventure($1,$2) as value", [player, connection])).value;
    assert.equal(before.generated_story, null);
    assert.equal(before.mystery_review_pending, true);
    assert.doesNotMatch(JSON.stringify(before), /Private opening/);
    await identity("authenticated", other);
    assert.equal((await one("select public.host_get_story_mystery_draft($1) as value", [id])).value, null);
    await assert.rejects(() => one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, opening.revision]), /no longer available/);
    await identity("authenticated", owner);
    assert.equal((await one("select public.host_get_story_mystery_draft($1) as value", [id])).value.chapter.title, "Private opening");
    await assert.rejects(() => one("update public.adventure_sessions set mystery_review_pending=false where id=$1", [id]), /cannot be changed directly/);
    await assert.rejects(() => one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, crypto.randomUUID()]), /review changed/);
    await one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, opening.revision]);
    await assert.rejects(() => one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, opening.revision]), /no longer available/);
    await one("select public.parent_set_timer($1,1080,false,false)", [id]);
    await db.exec("reset role");
    await one(`update public.adventure_sessions set discussion_complete=true,choice_override=true,
      timer_updated_at=clock_timestamp(),host_seen_at=clock_timestamp() where id=$1`, [id]);
    await identity("service_role");
    const expiredGeneration = crypto.randomUUID(), recoveredGeneration = crypto.randomUUID();
    assert.equal((await one("select public.claim_story_mystery_chapter($1,$2,$3,0,0,null) as value",
      [id, owner, expiredGeneration])).value, true);
    await db.exec("reset role");
    await one("update public.story_mystery_chapter_holds set expires_at=clock_timestamp()-interval '1 second' where session_id=$1", [id]);
    await identity("service_role");
    assert.equal((await one("select public.claim_story_mystery_chapter($1,$2,$3,0,0,null) as value",
      [id, owner, recoveredGeneration])).value, true);
    assert.equal((await one("select public.pause_timer_after_image_rejection($1,0,$2::jsonb) as value",
      [id, JSON.stringify(opening.next)])).value, "paused");
    assert.equal((await one("select public.release_story_mystery_chapter($1,$2) as value", [id, recoveredGeneration])).value, true);
    await db.exec("reset role");
    const safety = await one("select paused,image_safety_paused,timer_updated_at from public.adventure_sessions where id=$1", [id]);
    assert.equal(safety.paused, true); assert.equal(safety.image_safety_paused, true); assert.equal(safety.timer_updated_at, null);
    await identity("authenticated", owner);
    await one("select public.parent_resume_image_safety_timer($1)", [id]);
    const rejected = await prepareDraft(0, opening.next, "Unapproved next");
    await identity("anon");
    const waiting = (await one("select public.get_child_adventure($1,$2) as value", [player, connection])).value;
    assert.equal(waiting.generated_story.chapters.length, 1);
    assert.doesNotMatch(JSON.stringify(waiting), /Unapproved next/);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.parent_set_timer($1,1080,false,false)", [id]), /timer is held/);
    await assert.rejects(() => one("select public.parent_set_story_twist($1,0,$2)", [id, "Change the mystery"]),
      /being created or reviewed/);
    await one("select public.host_decide_story_mystery_draft($1,$2,false)", [id, rejected.revision]);
    await db.exec("reset role");
    const resumed = await one("select paused,timer_updated_at from public.adventure_sessions where id=$1", [id]);
    assert.equal(resumed.paused, false); assert.ok(resumed.timer_updated_at);
    const queued = (await one("select paths from public.adventure_image_cleanup where session_id=$1", [id])).paths;
    assert.deepEqual(queued, [rejected.image]);
    const approved = await prepareDraft(0, opening.next, "Approved next");
    await identity("authenticated", owner);
    await one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, approved.revision]);
    await identity("anon");
    const after = (await one("select public.get_child_adventure($1,$2) as value", [player, connection])).value;
    assert.equal(after.chapter, 1);
    assert.equal(after.generated_story.chapters[1].title, "Approved next");
    assert.equal(after.generated_story.chapters[0].image_reference_eligible, true);
    assert.equal(after.generated_story.chapters[1].image_reference_eligible, true);
    await db.exec("reset role");
    assert.deepEqual((await one("select paths from public.adventure_image_cleanup where session_id=$1", [id])).paths, [rejected.image]);
    await one(`update public.adventure_sessions set discussion_complete=true,choice_override=true,
      host_seen_at=clock_timestamp() where id=$1`, [id]);
    const prior = (await one("select generated_story from public.adventure_sessions where id=$1", [id])).generated_story;
    const stale = await prepareDraft(1, prior, "Stale next");
    await db.exec("reset role");
    await one("update public.adventure_sessions set concept='A changed concept' where id=$1", [id]);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.host_decide_story_mystery_draft($1,$2,true)", [id, stale.revision]), /changed|stale/i);
    await one("select public.host_decide_story_mystery_draft($1,$2,false)", [id, stale.revision]);
    await db.exec("reset role");
    await one("update public.adventure_sessions set concept='A train mystery' where id=$1", [id]);
    const ending = await prepareDraft(1, prior, "Unpublished on ending");
    await db.exec("reset role");
    await one("update public.adventure_sessions set ended=true where id=$1", [id]);
    const cleanupPaths = (await one("select paths from public.adventure_image_cleanup where session_id=$1", [id])).paths;
    assert.ok(cleanupPaths.includes(stale.image));
    assert.ok(cleanupPaths.includes(ending.image));
    assert.equal((await one("select count(*)::int as count from public.story_mystery_chapter_drafts where session_id=$1", [id])).count, 0);
  });

  await t.test("the owning host can choose for the active player only after the choice unlocks", async () => {
    const s = await story(), second = token();
    const generated = JSON.stringify({chapters: [
      {title: "Forest", scene: "A path", choices: ["Left", "Right"]},
      {title: "River", scene: "A bridge", choices: ["Cross", "Wait"]},
    ]});
    await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,1,'Friend',$2)", [s.id, hash(second)]);
    await one(`update public.adventure_sessions set participant_count=2,turn_order=array[1,0],turn_position=0,
      started=true,discussion_complete=true,paused=true,remaining_seconds=1000,choice_unlock_remaining=900,
      host_seen_at=clock_timestamp(),last_activity_at=clock_timestamp() where id=$1`, [s.id]);
    const commit = (slot, user = owner, chapter = 0, challenge = null) =>
      one("select public.advance_ai_host_option($1,$2,$3,$4,0,$5::jsonb,$6) as result",
        [s.id, slot, user, chapter, generated, challenge]);
    await identity("anon");
    await assert.rejects(() => commit(1), /permission denied/);
    await assert.rejects(() => one("select public.advance_ai_option_for_slot($1,1,null,0,0,$2::jsonb,null)",
      [s.id, generated]), /permission denied/);
    await identity("authenticated", owner);
    await assert.rejects(() => commit(1), /permission denied/);
    await assert.rejects(() => one("select public.advance_ai_option_for_slot($1,1,null,0,0,$2::jsonb,null)",
      [s.id, generated]), /permission denied/);
    await identity("service_role");
    await assert.rejects(() => commit(1, null), /authentication required/);
    await assert.rejects(() => commit(1, other), /does not own/);
    await assert.rejects(() => commit(0), /another player/);
    await assert.rejects(() => commit(1), /timer must finish/);
    await db.exec("reset role");
    const challenge = crypto.randomUUID();
    await one("update public.adventure_sessions set choice_override=true,challenge=$2::jsonb,challenge_solved=false where id=$1",
      [s.id, JSON.stringify({id: challenge})]);
    await identity("service_role");
    await assert.rejects(() => commit(1), /challenge changed/);
    await assert.rejects(() => commit(1, owner, 0, challenge), /Solve the chapter challenge/);
    await db.exec("reset role");
    await one("update public.adventure_sessions set challenge=null,challenge_solved=false where id=$1", [s.id]);
    await identity("service_role");
    const result = (await commit(1)).result;
    assert.equal(result.chapter, 1);
    assert.equal(result.participant_slot, 1);
    assert.equal(result.participant_label, "Friend");
    await db.exec("reset role");
    await one("update public.adventure_sessions set discussion_complete=true where id=$1", [s.id]);
    await identity("service_role");
    await assert.rejects(() => commit(1), /adventure changed/);
    await db.exec("reset role");
  });

  await t.test("generation status reaches both connected players and the owning host", async () => {
    const s = await story(), second = token(), connection = token(), secondConnection = token();
    const generation = crypto.randomUUID();
    await one("update public.adventure_sessions set participant_count=2,turn_order=array[0,1],started=true,discussion_complete=true where id=$1", [s.id]);
    await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,1,'Friend',$2)", [s.id, hash(second)]);
    const activityBefore = (await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id])).last_activity_at;
    await identity("service_role");
    assert.equal((await one("select public.claim_story_generation($1,0,$2) as claimed", [s.id, generation])).claimed, true);
    await identity("anon");
    for (const [player, currentConnection] of [[s.token, connection], [second, secondConnection]]) {
      const state = (await one("select public.get_child_adventure($1,$2) as result", [player, currentConnection])).result;
      assert.equal(state.chapter_generation_id, generation);
      assert.equal(state.chapter_generation_chapter, 0);
    }
    await identity("authenticated", owner);
    assert.equal((await one("select chapter_generation_id from public.adventure_sessions where id=$1", [s.id])).chapter_generation_id, generation);
    await identity("service_role");
    assert.equal((await one("select public.release_story_generation($1,$2) as released", [s.id, generation])).released, true);
    await db.exec("reset role");
    assert.deepEqual((await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id])).last_activity_at, activityBefore);
    await identity("anon");
    assert.equal((await one("select public.get_child_adventure($1,$2) as result", [second, secondConnection])).result.chapter_generation_id, null);
    await db.exec("reset role");
  });

  await t.test("standard generation holds the timer and restores its previous state only on a matching save", async () => {
    const s = await story(), generation = crypto.randomUUID(), connection = token();
    const original = (await one("select generated_story from public.adventure_sessions where id=$1", [s.id])).generated_story;
    await one(`update public.adventure_sessions set started=true,discussion_complete=true,paused=false,
      remaining_seconds=1000,timer_updated_at=clock_timestamp()-interval '10 seconds',choice_override=true,
      host_seen_at=clock_timestamp(),last_activity_at=clock_timestamp() where id=$1`, [s.id]);
    await identity("authenticated", owner);
    await one("select public.parent_set_story_twist($1,0,$2)", [s.id, "A helpful fox"]);
    await db.exec("reset role");
    const revision = (await one("select revision from public.adventure_story_twists where session_id=$1", [s.id])).revision;
    const claim = () => one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb) as ok",
      [s.id, owner, generation, JSON.stringify(original)]);
    await identity("anon");
    await assert.rejects(claim, /permission denied/);
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await identity("service_role");
    assert.equal((await claim()).ok, true);
    assert.equal((await claim()).ok, false);
    await assert.rejects(() => one("select public.advance_standard_story_generation($1,$2,null,null,0,$3,0,0,$4::jsonb,null)",
      [s.id, crypto.randomUUID(), owner, JSON.stringify(original)]), /expired or the adventure changed/);
    await identity("authenticated", owner);
    const held = await one("select paused,remaining_seconds,timer_updated_at from public.adventure_sessions where id=$1", [s.id]);
    assert.equal(held.paused, true);
    assert.ok(held.remaining_seconds <= 990 && held.remaining_seconds >= 988);
    assert.equal(held.timer_updated_at, null);
    await assert.rejects(() => one("select public.parent_set_timer($1,900,false,false)", [s.id]), /timer is held/);
    const next = {chapters:[...original.chapters, {title:"River",scene:"A bridge",choices:["Cross","Wait"],
      image_path:`${hash(owner)}/${s.id}/${generation}/chapter-2.jpg`, image_reference_eligible:true}],
      _story_twist_revision: revision};
    await identity("service_role");
    const saved = (await one("select public.advance_standard_story_generation($1,$2,null,null,0,$3,0,0,$4::jsonb,null) as result",
      [s.id,generation,owner,JSON.stringify(next)])).result;
    assert.equal(saved.chapter, 1);
    assert.equal(saved.paused, false);
    assert.equal(saved.discussion_complete, false);
    assert.equal(saved.generated_story._story_twist_revision, undefined);
    assert.equal(saved.generated_story.chapters[1].image_reference_eligible, true);
    assert.equal((await one("select public.release_standard_story_generation($1,$2) as ok", [s.id,generation])).ok, false);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as count from public.adventure_story_twists where session_id=$1", [s.id])).count, 0);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.parent_get_story_twist($1,0)", [s.id]), /no longer available/);
    assert.equal((await one("select public.parent_get_story_twist($1,1) as value", [s.id])).value.suggestion, null);
    await db.exec("reset role");
  });

  await t.test("failed and interrupted standard generation stay paused until the host resumes", async () => {
    const s = await story(), connection = token(), generation = crypto.randomUUID();
    const original = (await one("select generated_story from public.adventure_sessions where id=$1", [s.id])).generated_story;
    await one(`update public.adventure_sessions set started=true,discussion_complete=true,paused=false,
      remaining_seconds=1000,timer_updated_at=clock_timestamp(),choice_override=true,host_seen_at=clock_timestamp() where id=$1`, [s.id]);
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await identity("service_role");
    await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb)", [s.id,owner,generation,JSON.stringify(original)]);
    assert.equal((await one("select public.release_standard_story_generation($1,$2) as ok", [s.id,generation])).ok, true);
    await identity("anon");
    await assert.rejects(() => one("select public.set_child_timer($1,1000,false,$2)", [s.token,connection]), /Story Master to resume/);
    await identity("authenticated", owner);
    await one("select public.parent_set_timer($1,1000,false,false)", [s.id]);
    await identity("service_role");
    const interrupted = crypto.randomUUID();
    await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb)", [s.id,owner,interrupted,JSON.stringify(original)]);
    await db.exec("reset role");
    await one("update public.story_standard_generation_holds set expires_at=clock_timestamp()-interval '1 second' where session_id=$1", [s.id]);
    await identity("anon");
    await assert.rejects(() => one("select public.set_child_timer($1,1000,false,$2)", [s.token,connection]), /Story Master to resume/);
    await identity("authenticated", owner);
    await one("select public.parent_set_timer($1,1000,false,false)", [s.id]);
    await identity("service_role");
    assert.equal((await one("select public.release_standard_story_generation($1,$2) as ok", [s.id,interrupted])).ok, false);
    const replacement = crypto.randomUUID();
    await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb)", [s.id,owner,replacement,JSON.stringify(original)]);
    await assert.rejects(() => one("select public.advance_standard_story_generation($1,$2,null,null,0,$3,0,0,$4::jsonb,null)",
      [s.id,interrupted,owner,JSON.stringify(original)]), /expired or the adventure changed/);
    await one("select public.release_standard_story_generation($1,$2)", [s.id,replacement]);
    await db.exec("reset role");
  });

  await t.test("a connected player can publish a reviewed chapter without resuming a manually paused timer", async () => {
    const s = await story(), connection = token(), generation = crypto.randomUUID();
    const original = (await one("select generated_story from public.adventure_sessions where id=$1", [s.id])).generated_story;
    await one(`update public.adventure_sessions set started=true,discussion_complete=true,paused=true,
      remaining_seconds=1000,choice_override=true,host_seen_at=clock_timestamp() where id=$1`, [s.id]);
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await identity("service_role");
    await one("select public.claim_standard_story_generation($1,$2,0,$3,0,null,$4::jsonb)", [s.id,owner,generation,JSON.stringify(original)]);
    const next = {chapters:[...original.chapters, {title:"River",scene:"A bridge",choices:["Cross","Wait"]}]};
    const saved = (await one("select public.advance_standard_story_generation($1,$2,$3,$4,0,null,0,0,$5::jsonb,null) as result",
      [s.id,generation,s.token,connection,JSON.stringify(next)])).result;
    assert.equal(saved.chapter, 1);
    assert.equal(saved.paused, true);
    await db.exec("reset role");
  });

  await t.test("Story Host presence restores choices without extending the activity lifetime", async () => {
    const s = await story(), connection = token();
    const generated = JSON.stringify({chapters: [
      {title: "Forest", scene: "A path", choices: ["Left", "Right"]},
      {title: "River", scene: "A bridge", choices: ["Cross", "Wait"]}
    ]});
    await one("update public.adventure_sessions set started=true,discussion_complete=true,choice_override=true,host_seen_at=clock_timestamp()-interval '4 minutes',last_activity_at=clock_timestamp()-interval '30 minutes' where id=$1", [s.id]);
    await identity("anon");
    const away = (await one("select public.get_child_adventure($1,$2) as result", [s.token, connection])).result;
    assert.equal(away.host_away, true);
    await assert.rejects(() => one("select public.parent_story_presence($1)", [s.id]), /permission denied/);
    await identity("service_role");
    const commit = () => one("select public.advance_ai_child_option($1,0,0,$2::jsonb,$3,null,null) as result", [s.token, generated, connection]);
    await assert.rejects(commit, /stepped away/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.parent_story_presence($1)", [s.id]), /ended or expired/);
    await identity("authenticated", owner);
    const before = await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id]);
    await one("select public.parent_story_presence($1)", [s.id]);
    const after = await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id]);
    assert.deepEqual(after, before);
    await identity("anon");
    assert.equal((await one("select public.get_child_adventure($1,$2) as result", [s.token, connection])).result.host_away, false);
    await identity("service_role");
    assert.equal((await commit()).result.chapter, 1);
    await db.exec("reset role");
    await one("update public.adventure_sessions set host_seen_at=clock_timestamp()-interval '4 minutes' where id=$1", [s.id]);
    await identity("authenticated", owner);
    await one("select public.parent_heartbeat($1)", [s.id]);
    await identity("anon");
    assert.equal((await one("select public.get_child_adventure($1,$2) as result", [s.token, connection])).result.host_away, false);
    await db.exec("reset role");
    await one("update public.adventure_sessions set last_activity_at=clock_timestamp()-interval '3 hours' where id=$1", [s.id]);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.parent_story_presence($1)", [s.id]), /ended or expired/);
    await assert.rejects(() => one("select public.parent_heartbeat($1)", [s.id]), /ended or expired/);
  });

  await t.test("only connected, interacting group players defer idle sign-out and Host-away ending", async () => {
    const s = await story(), connection = token(), replacement = token(), second = token();
    await one("update public.adventure_sessions set participant_count=2,turn_order=array[0,1],started=true where id=$1", [s.id]);
    await one("insert into public.adventure_participants(session_id,slot,label,child_token_hash) values($1,1,'Friend',$2)", [s.id, hash(second)]);
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await assert.rejects(() => one("select public.parent_has_active_group_story()"), /permission denied/);
    await one("select public.story_player_activity($1,$2)", [s.token, connection]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, true);
    await identity("authenticated", other);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    await db.exec("reset role");
    await one("update public.adventure_sessions set host_seen_at=clock_timestamp()-interval '16 minutes' where id=$1", [s.id]);
    await identity("anon");
    const away = (await one("select public.get_child_adventure($1,$2) as result", [s.token, connection])).result;
    assert.equal(away.host_away, true);
    assert.equal(away.ended, false);
    await identity("authenticated", owner);
    await one("select public.parent_release_player_connection($1,0)", [s.id]);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    await db.exec("reset role");
    await one("update public.adventure_sessions set host_seen_at=clock_timestamp() where id=$1", [s.id]);
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [s.token, replacement]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    await identity("anon");
    await one("select public.story_player_activity($1,$2)", [s.token, replacement]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, true);
    await db.exec("reset role");
    await one("update public.adventure_participants set connection_expires_at=clock_timestamp()-interval '1 second' where session_id=$1 and slot=0", [s.id]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [s.token, replacement]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, true);
    await db.exec("reset role");
    await one("update public.adventure_participants set last_interaction_at=clock_timestamp()-interval '16 minutes' where session_id=$1", [s.id]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    await db.exec("reset role");
    await one("update public.adventure_sessions set host_seen_at=clock_timestamp()-interval '16 minutes' where id=$1", [s.id]);
    await identity("anon");
    assert.equal((await one("select public.get_child_adventure($1,$2) as result", [s.token, replacement])).result.ended_by_parent, true);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.parent_story_presence($1)", [s.id]), /ended or expired/);
  });

  await t.test("interactive memory snapshots hide solutions and saved routes retain inventory and progress", async () => {
    const g = await game();
    const connection = token();
    const challenge = {type: "challenge",text: "Remember",answers: ["Sun","Moon","Star","Cloud"],correctIndex: 0,
      interaction: {mode: "memory",solution: [2,0,1]}};
    await one("update public.game_sessions set state=state||$2::jsonb where id=$1",
      [g.id, JSON.stringify({phase: "challenge",challenge})]);
    await identity("anon");
    const preview = (await one("select public.game_player_snapshot($1,$2) as result", [g.tokens[0],connection])).result;
    assert.deepEqual(preview.state.challenge.interaction.preview, ["Star","Sun","Moon"]);
    assert.equal(preview.state.challenge.interaction.solution, undefined);
    assert.equal(preview.state.challenge.correctIndex, undefined);
    await db.exec("reset role");
    challenge.memoryHidden = true;
    await one("update public.game_sessions set state=jsonb_set(state,'{challenge}',$2::jsonb) where id=$1",
      [g.id, JSON.stringify(challenge)]);
    await identity("anon");
    const hidden = (await one("select public.game_player_snapshot($1,$2) as result", [g.tokens[0],connection])).result;
    assert.equal(hidden.state.challenge.interaction.preview, undefined);
    assert.equal(hidden.state.challenge.interaction.length, 3);
    await assert.rejects(() => one("select public.game_generation_layout($1,$2,$3)", [g.id,owner,crypto.randomUUID()]),
      /permission denied/);
    await db.exec("reset role");
    const state = (await one("select state from public.game_sessions where id=$1", [g.id])).state;
    state.phase = "route";
    state.challenge = null;
    state.adventureVersion = 1;
    state.routes = [{junction: 6,exit: 10,safeSteps: 4,adventureSteps: 2}];
    state.routePending = {junction: 6,remaining: 2};
    state.players[0].inventory = [{id: "shield",name: "Shield",description: "Protect"}];
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id,JSON.stringify(state)]);
    await identity("authenticated",owner);
    await one("select public.game_save_close($1)", [g.id]);
    await one("select public.game_reactivate($1)", [g.id]);
    const resumed = (await one("select state from public.game_sessions where id=$1", [g.id])).state;
    assert.deepEqual(resumed.routePending, state.routePending);
    assert.deepEqual(resumed.players[0].inventory, state.players[0].inventory);
    await one("select public.game_host_skip_turn($1)", [g.id]);
    await db.exec("reset role");
    const skipped = (await one("select state from public.game_sessions where id=$1", [g.id])).state;
    assert.equal(skipped.phase, "roll");
    assert.equal(skipped.routePending, undefined);
    assert.deepEqual(skipped.players[0].inventory, state.players[0].inventory);
  });

  await t.test("only the card owner completes or closes cards, while everyone can close and reopen challenges", async () => {
    const g = await game(), connections = [token(), token()];
    delete g.state.pendingCard;
    delete g.state.turnReadyAt;
    g.state.cardRevealed = true;
    g.state.lastMove = { number: 1, slot: 0, position: 3, kind: "card", event: "A gift" };
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(g.state)]);
    await identity("anon");
    for (let slot = 0; slot < 2; slot++) {
      await one("select public.game_player_snapshot($1,$2)", [g.tokens[slot], connections[slot]]);
    }
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:1',false)",
      [g.tokens[1], connections[1]]), /Only the player whose card/);
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:1',false)",
      [g.tokens[0], connections[0]]), /complete the turn/);
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:1',true)",
      [g.tokens[0], connections[0]]), /cannot be reopened/);
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:0',false)", [g.tokens[1], connections[1]]), /no longer current/);
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:1',false)", [token(), connections[1]]), /link not found/);
    await assert.rejects(() => one("select public.game_change_notice($1,'card:1',false)", [g.id]), /permission denied/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_host_notice($1,'card:1',false)", [g.id]), /unavailable/);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_host_notice($1,'card:1',false)", [g.id]), /Only the player whose card/);
    await identity("service_role");
    const context = (await one("select public.game_turn_context($1,$2) as result", [g.tokens[0], connections[0]])).result;
    const { playTurn } = await import("../supabase/functions/game-ai/rules.mjs");
    const completed = playTurn(context.state, 0, { type: "complete_card" }, context.cards);
    await one("select public.game_commit_turn($1,$2,$3,$4,$5::jsonb)",
      [g.id, g.tokens[0], connections[0], context.revision, JSON.stringify(completed)]);
    await identity("anon");
    const closed = (await one("select public.game_player_snapshot($1,$2) as result", [g.tokens[1], connections[1]])).result;
    assert.equal(closed.state.noticeVisibility.open, false);
    assert.equal(closed.state.cardRevealed, undefined);
    assert.equal(closed.state.phase, "offer");
    assert.deepEqual(closed.state.players, g.state.players);
    assert.throws(() => playTurn(completed, 1, { type: "roll" }, context.cards, () => 0), /not your turn/);
    await db.exec("reset role");
    const won = { ...g.state, phase: "finished", winner: 0,
      lastMove: { number: 2, slot: 0, position: 20, kind: "card", event: "A shortcut!" } };
    delete won.cardRevealed;
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(won)]);
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_notice($1,$2,'card:2',false)",
      [g.tokens[1], connections[1]]), /Only the player whose card/);
    const winnerClosed = (await one("select public.game_player_notice($1,$2,'card:2',false) as result",
      [g.tokens[0], connections[0]])).result;
    assert.equal(winnerClosed.state.noticeVisibility.open, false);
    await db.exec("reset role");
    g.state.phase = "challenge";
    delete g.state.cardRevealed;
    g.state.lastMove = { number: 2, slot: 0, position: 3, kind: "challenge" };
    g.state.challenge = { text: "What is 4 + 3?", answers: ["7", "6", "8"], correctIndex: 0 };
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(g.state)]);
    await identity("anon");
    const questionClosed = (await one("select public.game_player_notice($1,$2,'challenge:2',false) as result",
      [g.tokens[1], connections[1]])).result;
    assert.equal(questionClosed.state.phase, "challenge");
    assert.equal(questionClosed.state.challenge.correctIndex, undefined);
    assert.equal(questionClosed.state.turn, 0);
    const reopened = (await one("select public.game_player_notice($1,$2,'challenge:2',true) as result",
      [g.tokens[1], connections[1]])).result;
    assert.equal(reopened.state.noticeVisibility.open, true);
    assert.equal(reopened.state.challenge.correctIndex, undefined);
  });

  await t.test("new games shuffle every player's turn without changing slots, and start and skips follow that order", async () => {
    const orders = new Set();
    let last;
    for (let attempt = 0; attempt < 21; attempt++) {
      const tokens = [token(), token(), token(), token()];
      const people = tokens.map((value, slot) => ({ name: `Player ${slot + 1}`, token_hash: hash(value) }));
      await db.exec("reset role");
      await one("select setseed($1)", [(attempt - 10) / 10]);
      await identity("authenticated", owner);
      const id = (await one("select public.game_create(20,$1::jsonb,array[3,6]) as id", [JSON.stringify(people)])).id;
      await db.exec("reset role");
      let state = (await one("select state from public.game_sessions where id=$1", [id])).state;
      assert.deepEqual([...state.turnOrder].sort(), [0, 1, 2, 3]);
      orders.add(JSON.stringify(state.turnOrder));
      assert.deepEqual(state.players.map(player => player.name), people.map(player => player.name));
      assert.deepEqual((await db.query("select token_hash from public.game_players where session_id=$1 order by slot", [id])).rows.map(row => row.token_hash),
        people.map(player => player.token_hash));
      Object.assign(state, { theme: { title: "Forest", stone: "leaf", palette: "forest" } });
      await one("update public.game_sessions set state=$2::jsonb,cards=$3::jsonb where id=$1",
        [id, JSON.stringify(state), JSON.stringify(Array(6).fill({ type: "points", text: "A gift", amount: 2 }))]);
      await one("insert into public.game_assets(session_id,map_image,stone_image) values($1,decode('ffd8aabbffd9','hex'),decode('ffd8ccddffd9','hex'))", [id]);
      await identity("authenticated", owner);
      await one("select public.game_start($1)", [id]);
      for (let step = 0; step < 5; step++) {
        await db.exec("reset role");
        const live = (await one("select state from public.game_sessions where id=$1", [id])).state;
        assert.equal(live.turn, state.turnOrder[step % 4]);
        assert.deepEqual(live.turnOrder, state.turnOrder);
        await identity("authenticated", owner);
        if (step < 4) await one("select public.game_host_skip_turn($1)", [id]);
      }
      last = { id, order: state.turnOrder };
    }
    assert.ok(orders.size > 1, "Creation must shuffle the full order, not always retain slot order");
    assert.ok([...orders].some(order => JSON.parse(order)[3] === 0), "Player 1 must be able to take the fourth turn");
    await one("select public.game_save_close($1)", [last.id]);
    await one("select public.game_reactivate($1)", [last.id]);
    await db.exec("reset role");
    assert.deepEqual((await one("select state from public.game_sessions where id=$1", [last.id])).state.turnOrder, last.order);
  });

  await t.test("the upgrade reveals previously dismissed unfinished cards without changing their progress or turn order", async () => {
    for (const saved of [false, true]) {
      const g = await game();
      delete g.state.pendingCard;
      g.state.cardRevealed = true;
      g.state.lastMove = { number: 1, slot: 0, position: 3, kind: "card", event: "A gift" };
      g.state.noticeVisibility = { key: "card:1", open: false, version: 1 };
      await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(g.state)]);
      if (saved) {
        await identity("authenticated", owner);
        await one("select public.game_save_close($1)", [g.id]);
        await db.exec("reset role");
      }
      const before = await one("select revision,expires_at,saved_until,last_activity_at from public.game_sessions where id=$1", [g.id]);
      await db.exec(closeOrderUpgrade);
      await db.exec(closeOrderUpgrade);
      const after = await one("select state,revision,expires_at,saved_until,last_activity_at from public.game_sessions where id=$1", [g.id]);
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.expires_at, before.expires_at);
      assert.deepEqual(after.saved_until, before.saved_until);
      assert.deepEqual(after.last_activity_at, before.last_activity_at);
      assert.equal(after.state.noticeVisibility, undefined);
      assert.equal(after.state.cardRevealed, true);
      assert.deepEqual(after.state.players, g.state.players);
      assert.deepEqual(after.state.turnOrder, g.state.turnOrder);
    }
  });

  await t.test("generation uses the verified owner's board and saves 22 cards without widening public access", async () => {
    const g = await game(), job = crypto.randomUUID();
    await one("update public.game_sessions set state=jsonb_set(state,'{phase}','\"setup\"'::jsonb) where id=$1", [g.id]);
    await identity("service_role");
    await one("select public.game_claim_generation($1,$2,$3)", [g.id, owner, job]);
    assert.equal((await one("select public.game_generation_board($1,$2,$3) as size", [g.id, owner, job])).size, 20);
    assert.deepEqual((await one("select public.game_generation_layout($1,$2,$3) as layout", [g.id, owner, job])).layout,
      {boardSize: 20,cardStones: g.state.cardStones,challengeStones: g.state.challengeStones || []});
    await assert.rejects(() => one("select public.game_generation_board($1,$2,$3)", [g.id, other, job]), /expired/);
    const cards = Array.from({ length: 22 }, () => ({ type: "points", text: "A gift", amount: 2 }));
    const routes = [{junction: 2,exit: 19,safeSteps: 0,adventureSteps: 2},
      {junction: 7,exit: 14,safeSteps: 0,adventureSteps: 2}];
    await one("select public.game_store_generated_tokens($1,$2,$3,$4::jsonb,$5::jsonb,$6,$6)",
      [g.id, owner, job, JSON.stringify({ ...g.state.theme, landscape: "A map",adventureVersion: 1,routes }), JSON.stringify(cards), "/9j/2Q=="]);
    await db.exec("reset role");
    assert.equal((await one("select jsonb_array_length(cards) as count from public.game_sessions where id=$1", [g.id])).count, 22);
    const generated = (await one("select state from public.game_sessions where id=$1", [g.id])).state;
    assert.deepEqual(generated.turnOrder, g.state.turnOrder);
    assert.equal(generated.adventureVersion, 1);
    assert.deepEqual(generated.routes, routes);
    assert.deepEqual(generated.players[0].inventory, []);
    await identity("service_role");
    await assert.rejects(() => one("select public.game_store_generated($1,$2,$3,$4::jsonb,$5::jsonb,$6,$6)",
      [g.id, owner, job, JSON.stringify(g.state.theme), JSON.stringify([...cards, cards[0]]), "/9j/2Q=="]), /Invalid generated cards/);
    await identity("anon");
    await assert.rejects(() => one("select public.game_generation_board($1,$2,$3)", [g.id, owner, job]), /permission denied/);
  });

  await t.test("creating games replaces only this host's unsaved games and rejects duplicate characters before replacement", async () => {
    const ownSave = await game();
    await identity("authenticated", owner);
    await one("select public.game_save_close($1)", [ownSave.id]);
    const ownActive = await game(), otherSave = await game(other);
    await identity("authenticated", other);
    await one("select public.game_save_close($1)", [otherSave.id]);
    const otherActive = await game(other), ownStory = await story(), otherStory = await story(other);
    await db.exec("reset role");
    const protectedIds = [ownSave.id, otherSave.id, otherActive.id];
    const before = (await db.query("select id,state,cards,saved_until,ended,revision from public.game_sessions where id=any($1::uuid[]) order by id",
      [protectedIds])).rows;
    const people = [0, 1].map(slot => ({ name: "Player " + slot, token_hash: hash(token()), token_index: slot }));
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_create_token_configured(100,$1::jsonb,array[1,4,7,10,13,16],array[2,5,8,11,14,17],$2,'children','medium')",
      [JSON.stringify(people.map(player => ({ ...player, token_index: 0 }))), crypto.randomUUID()]), /different token/);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [ownActive.id])).ended, false);
    await one("select public.game_create(20,$1::jsonb,array[3,6])", [JSON.stringify(people)]);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [ownActive.id])).ended, true);
    await one("select public.game_create_token_configured(100,$1::jsonb,array[1,4,7,10,13,16],array[2,5,8,11,14,17],$2,'children','medium')",
      [JSON.stringify(people), crypto.randomUUID()]);
    await db.exec("reset role");
    assert.deepEqual((await db.query("select id,state,cards,saved_until,ended,revision from public.game_sessions where id=any($1::uuid[]) order by id",
      [protectedIds])).rows, before);
    assert.equal((await one("select count(*)::int as count from public.adventure_sessions where id=any($1::uuid[]) and not ended",
      [[ownStory.id, otherStory.id]])).count, 2);
  });
  await t.test("legacy games still choose the first player randomly and cannot restart an active game", async () => {
    const g = await game(), selected = new Set();
    for (const seed of Array.from({ length: 21 }, (_, index) => (index - 10) / 10)) {
      await db.exec("reset role");
      await one("update public.game_sessions set state=jsonb_set(state-'turnOrder','{phase}','\"setup\"'::jsonb),cards=$2::jsonb where id=$1",
        [g.id, JSON.stringify(Array.from({ length: 6 }, () => ({ type: "points", text: "Gift", amount: 2 })))]);
      await one("select setseed($1)", [seed]);
      await identity("authenticated", owner);
      await one("select public.game_start($1)", [g.id]);
      const after = (await one("select state,revision from public.game_sessions where id=$1", [g.id]));
      assert.equal(after.state.phase, "roll");
      assert.match(after.state.lastEvent, new RegExp(after.state.players[after.state.turn].name));
      selected.add(after.state.turn);
      await assert.rejects(() => one("select public.game_start($1)", [g.id]), /before starting/);
      assert.deepEqual((await one("select state,revision from public.game_sessions where id=$1", [g.id])), after);
      if (selected.size === 2) break;
    }
    assert.deepEqual([...selected].sort(), [0, 1]);
  });

  await t.test("advance offers survive Save and Close and reactivation and can be skipped by the owner", async () => {
    const g = await game();
    g.state.phase = "offer";
    delete g.state.pendingCard;
    await db.exec("reset role");
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(g.state)]);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_save_close($1)", [g.id]), /active, started/);
    await identity("authenticated", owner);
    await one("select public.game_save_close($1)", [g.id]);
    await one("select public.game_reactivate($1)", [g.id]);
    const resumed = (await one("select state from public.game_sessions where id=$1", [g.id])).state;
    assert.equal(resumed.phase, "offer");
    assert.deepEqual(resumed.players, g.state.players);
    await one("select public.game_host_skip_turn($1)", [g.id]);
    assert.equal((await one("select state from public.game_sessions where id=$1", [g.id])).state.turn, 1);
  });
  await t.test("Story codes outlive 30 minutes while real activity, not polling, renews the session", async () => {
    const s = await story();
    const expiry = await issue("story", s.id, s.token);
    assert.ok(Date.parse(expiry.expires_at) > Date.now() + 110 * 60 * 1000);
    await db.exec("reset role");
    await one("update public.adventure_join_codes set expires_at=expires_at-interval '45 minutes'");
    await one("update public.adventure_sessions set last_activity_at=clock_timestamp()-interval '45 minutes' where id=$1", [s.id]);
    const before = (await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id])).last_activity_at;
    await identity("anon");
    const connection = token();
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await one("select public.get_child_adventure($1,$2)", [s.token, connection]);
    await db.exec("reset role");
    assert.equal(new Date((await one("select last_activity_at from public.adventure_sessions where id=$1", [s.id])).last_activity_at).getTime(), new Date(before).getTime());
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.mode, "story");
    await one("select public.story_player_activity($1,$2)", [s.token, connection]);
  });

  await t.test("Story expiry cannot be revived by heartbeat or new codes, and scheduled cleanup scrubs it", async () => {
    const s = await story();
    await issue("story", s.id, s.token);
    await db.exec("reset role");
    await one("update public.adventure_sessions set last_activity_at=clock_timestamp()-interval '2 hours',host_seen_at=clock_timestamp() where id=$1", [s.id]);
    await one("update public.adventure_participants set last_seen_at=clock_timestamp() where session_id=$1", [s.id]);
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.status, "invalid");
    await assert.rejects(() => one("select public.get_child_adventure($1,$2)", [s.token, token()]), /ended or expired/);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.parent_heartbeat($1)", [s.id]), /ended or expired/);
    await assert.rejects(() => issue("story", s.id, s.token), /Active player not found/);
    await identity("service_role");
    assert.equal((await one("select public.story_can_generate($1,$2) as allowed", [s.id, owner])).allowed, false);
    assert.equal((await one("select public.story_can_generate($1,$2) as allowed", [crypto.randomUUID(), owner])).allowed, true);
    await one("select public.run_scheduled_adventure_cleanup()");
    await db.exec("reset role");
    const row = await one("select ended,generated_story from public.adventure_sessions where id=$1", [s.id]);
    assert.equal(row.ended, true); assert.equal(row.generated_story, null);
  });

  await t.test("Game polling does not extend the five-hour window, while an authenticated player interaction does", async () => {
    const g = await game(), connection = token();
    await db.exec("reset role");
    assert.equal((await one("select expires_at-last_activity_at=interval '5 hours' as exact from public.game_sessions where id=$1", [g.id])).exact, true);
    await one("update public.game_sessions set expires_at=clock_timestamp()+interval '10 minutes' where id=$1", [g.id]);
    const before = (await one("select expires_at from public.game_sessions where id=$1", [g.id])).expires_at;
    await identity("anon");
    await one("select public.game_player_snapshot($1,$2)", [g.tokens[0], connection]);
    await one("select public.game_player_snapshot($1,$2)", [g.tokens[0], connection]);
    await db.exec("reset role");
    assert.equal(new Date((await one("select expires_at from public.game_sessions where id=$1", [g.id])).expires_at).getTime(), new Date(before).getTime());
    await identity("anon");
    await one("select public.game_player_activity($1,$2)", [g.tokens[0], connection]);
    await db.exec("reset role");
    assert.ok(new Date((await one("select expires_at from public.game_sessions where id=$1", [g.id])).expires_at).getTime() > Date.now() + 290 * 60 * 1000);
    await one("update public.game_sessions set expires_at=clock_timestamp()-interval '1 second' where id=$1", [g.id]);
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_activity($1,$2)", [g.tokens[0], connection]), /unavailable or expired/);
  });

  await t.test("saving disconnects players and preserves cards, points and pending turns; reactivation rotates every credential", async () => {
    const g = await game(), connection = token();
    await issue("game", g.id, g.tokens[0]);
    await identity("anon"); await one("select public.game_player_snapshot($1,$2)", [g.tokens[0], connection]);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_save_close($1,0)", [g.id]), /active, started/);
    await identity("authenticated", owner);
    await one("select public.game_save_close($1,0)", [g.id]);
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.status, "invalid");
    assert.equal((await one("select public.redeem_game_join_code('ABCDEFGHJK') as result")).result.status, "invalid");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [g.tokens[0], connection]), /saved and closed/);
    await db.exec("reset role");
    const saved = await one("select state,cards,saved_until from public.game_sessions where id=$1", [g.id]);
    delete g.state.turnReadyAt;
    assert.deepEqual(saved.state, g.state);
    assert.equal(saved.cards[0].text, "A gift");
    const artwork = await one("select encode(map_image,'hex') as map,encode(stone_image,'hex') as stone from public.game_assets where session_id=$1", [g.id]);
    assert.deepEqual(artwork, { map: "ffd8aabbffd9", stone: "ffd8ccddffd9" });
    assert.equal((await one("select bool_and(connection_hash is null and connection_expires_at is null) as disconnected from public.game_players where session_id=$1", [g.id])).disconnected, true);
    assert.ok(new Date(saved.saved_until).getTime() > Date.now() + 7.9 * 86400000);
    assert.equal((await one("select saved_until-expires_at=interval '8 days' as exact from public.game_sessions where id=$1", [g.id])).exact, true);
    await db.exec(upgrade);
    const reapplied = await one("select state,cards,saved_until from public.game_sessions where id=$1", [g.id]);
    assert.deepEqual(reapplied, saved);
    await one("select public.purge_expired_games()");
    assert.ok(await one("select id from public.game_sessions where id=$1", [g.id]));
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_reactivate($1)", [g.id]), /ended or expired/);
    await identity("authenticated", owner);
    const resumed = (await one("select public.game_reactivate($1) as result", [g.id])).result;
    assert.equal(resumed.session_id, g.id);
    assert.equal(resumed.players.length, 2);
    assert.equal(resumed.players[0].host, true);
    resumed.players.forEach((player, slot) => {
      assert.match(player.token, /^[a-f0-9]{64}$/); assert.notEqual(player.token, g.tokens[slot]);
    });
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [g.tokens[0], connection]), /link not found/);
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.status, "invalid");
    await db.exec("reset role");
    assert.deepEqual(await one("select encode(map_image,'hex') as map,encode(stone_image,'hex') as stone from public.game_assets where session_id=$1", [g.id]), artwork);
    await issue("game", g.id, resumed.players[0].token);
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.mode, "game");
    assert.equal((await one("select public.redeem_storybridge_join_code('ABCDEFGHJK') as result")).result.status, "invalid");
    await issue("game", g.id, resumed.players[1].token, "WXYZ234567", 1);
    await db.exec("reset role");
    await one("update public.game_sessions set expires_at=clock_timestamp()+interval '1 minute' where id=$1", [g.id]);
    await identity("anon");
    assert.equal((await one("select public.redeem_game_join_code('WXYZ234567') as result")).result.status, "ok");
    await db.exec("reset role");
    assert.ok(new Date((await one("select expires_at from public.game_sessions where id=$1", [g.id])).expires_at).getTime() > Date.now() + 290 * 60 * 1000);
  });

  await t.test("saved state rejects late activity and incomplete reactivation rolls all token changes back", async () => {
    const g = await game();
    await identity("authenticated", owner); await one("select public.game_save_close($1)", [g.id]);
    await db.exec("reset role");
    const old = await one("select token_hash from public.game_players where session_id=$1 and slot=0", [g.id]);
    await assert.rejects(() => one("update public.game_sessions set expires_at=clock_timestamp()+interval '5 hours' where id=$1", [g.id]), /saved and closed/);
    await one("delete from public.game_players where session_id=$1 and slot=1", [g.id]);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_reactivate($1)", [g.id]), /roster is incomplete/);
    await db.exec("reset role");
    assert.equal((await one("select token_hash from public.game_players where session_id=$1 and slot=0", [g.id])).token_hash, old.token_hash);
    assert.ok((await one("select saved_until from public.game_sessions where id=$1", [g.id])).saved_until);
  });

  await t.test("an unanswered challenge survives Save and Close and reactivation without exposing its answer", async () => {
    const g = await game();
    await db.exec("reset role");
    const challenge = { question: "Which path?", options: ["Left", "Right", "Up"], correctIndex: 1, cardIndex: 0 };
    g.state.phase = "challenge"; g.state.challenge = challenge; delete g.state.pendingCard;
    await one("update public.game_sessions set state=$2::jsonb where id=$1", [g.id, JSON.stringify(g.state)]);
    await identity("authenticated", owner);
    await one("select public.game_save_close($1)", [g.id]);
    const resumed = (await one("select public.game_reactivate($1) as result", [g.id])).result;
    await identity("anon");
    const board = (await one("select public.game_player_snapshot($1,$2) as result", [resumed.players[0].token, token()])).result;
    assert.equal(board.state.phase, "challenge");
    assert.equal(board.state.challenge.question, challenge.question);
    assert.equal(board.state.challenge.correctIndex, undefined);
    await db.exec("reset role");
    assert.deepEqual((await one("select state->'challenge' as challenge from public.game_sessions where id=$1", [g.id])).challenge, challenge);
  });

  await t.test("new games preserve saved games, reactivation respects the single-active rule, and eight-day saves expire", async () => {
    const first = await game();
    await identity("authenticated", owner); await one("select public.game_save_close($1)", [first.id]);
    await game();
    await identity("authenticated", owner);
    const next = crypto.randomUUID();
    const players = [token(), token()].map((value, slot) => ({ name: `New ${slot}`, appearance: "girl", token_hash: hash(value) }));
    await one("select public.game_create_long_configured(100,$1::jsonb,array[1,2,3,4,5,6],array[7,8,9,10,11,12],$2,'children','medium')",
      [JSON.stringify(players), next]);
    await assert.rejects(() => one("select public.game_reactivate($1)", [first.id]), /Save or end/);
    await db.exec("reset role");
    assert.equal((await one("select ended from public.game_sessions where id=$1", [first.id])).ended, false);
    await one("update public.game_sessions set saved_until=clock_timestamp()-interval '1 second' where id=$1", [first.id]);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_reactivate($1)", [first.id]), /ended or expired/);
    await identity("service_role"); await one("select public.purge_expired_games()");
    await db.exec("reset role");
    assert.equal(await one("select id from public.game_sessions where id=$1", [first.id]), undefined);
  });

  await t.test("chat uses the actual session schemas and clears on close or save", async () => {
    await db.exec("reset role");
    await db.exec("alter table auth.users add column email_confirmed_at timestamptz");
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "draw-mode.sql"), "utf8"));
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "personal-chat.sql"), "utf8"));
    const host = crypto.randomUUID();
    await one("insert into auth.users(id,email_confirmed_at) values($1,now())", [host]);
    const s = await story(host), g = await game(host);
    await db.exec("reset role");
    await one("update public.adventure_sessions set started=true where id=$1", [s.id]);
    const draw = crypto.randomUUID(), drawToken = token();
    await one(`insert into public.draw_sessions(id,parent_id,concept,audience,colour_count,state)
      values($1,$2,'A garden','children',2,'{"phase":"roll","players":[{"name":"Artist"}]}')`, [draw, host]);
    await one("insert into public.draw_players(session_id,slot,token_hash) values($1,0,$2)", [draw, hash(drawToken)]);
    for (const [mode, id, player] of [["story", s.id, s.token], ["game", g.id, g.tokens[0]], ["draw", draw, drawToken]]) {
      const connection = token(), request = crypto.randomUUID();
      await identity("anon");
      const snapshot = mode === "story" ? "get_child_adventure" : mode + "_player_snapshot";
      await one(`select public.${snapshot}($1,$2)`, [player, connection]);
      await assert.rejects(() => one("select public.personal_chat_list($1,$2,null,$3,$4)", [mode, id, player, connection]), /permission denied/i);
      await identity("authenticated", host);
      assert.equal((await one("select public.personal_chat_enable($1,$2,'chat-preview-3') as enabled", [mode, id])).enabled, true);
      await identity("service_role");
      const result = (await one("select public.personal_chat_claim($1,$2,null,$3,$4,$5) as result",
        [mode, id, player, connection, request])).result;
      assert.equal(result.sender_name, mode === "story" ? "River" : mode === "game" ? "Player 1" : "Artist");
      await one("select public.personal_chat_finish($1,'Hello',false,'[]'::jsonb,null,$2,$3)", [request, player, connection]);
      assert.equal((await one("select public.personal_chat_list($1,$2,$3,null,null) as result", [mode, id, host])).result.length, 1);
      await identity("authenticated", host);
      if (mode === "game") await one("select public.game_save_close($1)", [id]);
      else if (mode === "draw") await one("select public.draw_host_action($1,'save')", [id]);
      else {
        await db.exec("reset role");
        await one("update public.adventure_sessions set ended=true where id=$1", [id]);
      }
      await db.exec("reset role");
      assert.equal((await one("select count(*)::int as n from public.personal_chat_messages where session_id=$1", [id])).n, 0);
    }
  });

  await t.test("retiring teamwork replaces unfinished puzzles without restarting adventures", async () => {
    const active = await story(owner, "fr"), solved = await story(owner, "fr"), untouched = await story();
    const oldChallenge = crypto.randomUUID(), connection = token();
    await db.exec("reset role");
    const puzzle = JSON.stringify({id: oldChallenge, source: "teamwork", status: "ready",
      question: "Add the private numbers", options: ["3", "4", "5"]});
    for (const [id, done] of [[active.id, false], [solved.id, true]]) {
      await one(`update public.adventure_sessions set teamwork_challenges=true, started=true,
        discussion_complete=true, paused=true, challenge=$2::jsonb, challenge_solved=$3,
        difficulty='hard' where id=$1`, [id, puzzle, done]);
      await one("insert into public.adventure_challenge_answers(session_id,chapter,correct_index) values($1,0,1)", [id]);
      await one("insert into public.adventure_teamwork_clues(session_id,challenge_id,slot,clue_number) values($1,$2,0,2)",
        [id, oldChallenge]);
      await one("update public.adventure_sessions set last_activity_at=clock_timestamp()-interval '30 minutes' where id=$1", [id]);
    }
    const before = await one(`select chapter,generated_story,remaining_seconds,last_activity_at
      from public.adventure_sessions where id=$1`, [active.id]);
    const migration = fs.readFileSync(path.join(__dirname, "..", "supabase", "retire-teamwork-challenges.sql"), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    const after = await one(`select chapter,generated_story,remaining_seconds,last_activity_at,
      teamwork_challenges,challenge,challenge_solved from public.adventure_sessions where id=$1`, [active.id]);
    assert.deepEqual({chapter: after.chapter, generated_story: after.generated_story,
      remaining_seconds: after.remaining_seconds, last_activity_at: after.last_activity_at}, before);
    assert.equal(after.teamwork_challenges, false);
    assert.equal(after.challenge.source, "builtin");
    assert.notEqual(after.challenge.id, oldChallenge);
    assert.match(after.challenge.question, /Résous le calcul/);
    assert.match(after.challenge.english.question, /Solve the equation/);
    const answer = (await one("select correct_index from public.adventure_challenge_answers where session_id=$1", [active.id])).correct_index;
    const [first, second] = after.challenge.question.match(/\d+/g).map(Number);
    assert.equal(after.challenge.options[answer], String(first * second));
    assert.equal((await one("select challenge_solved from public.adventure_sessions where id=$1", [solved.id])).challenge_solved, true);
    assert.equal((await one("select count(*)::int as n from public.adventure_teamwork_clues")).n, 0);
    await one("update public.adventure_sessions set teamwork_challenges=true where id=$1", [untouched.id]);
    assert.equal((await one("select teamwork_challenges from public.adventure_sessions where id=$1", [untouched.id])).teamwork_challenges, false);
    await one(`update public.adventure_sessions set chapter_count=2, remaining_seconds=360, challenge_count=1,
      teamwork_challenges=true where id=$1`, [untouched.id]);
    const newChallenge = await one("select teamwork_challenges,challenge from public.adventure_sessions where id=$1", [untouched.id]);
    assert.equal(newChallenge.teamwork_challenges, false);
    assert.equal(newChallenge.challenge.source, "builtin");
    await identity("anon");
    await one("select public.get_child_adventure($1,$2)", [active.token, connection]);
    await assert.rejects(() => one("select public.child_answer_challenge($1,$2,0,$3,1)",
      [active.token, connection, oldChallenge]), /challenge has changed/);
    assert.equal((await one("select public.child_answer_challenge($1,$2,0,$3,$4) as result",
      [active.token, connection, after.challenge.id, answer])).result.correct, true);
    await assert.rejects(() => one("select public.child_get_teamwork_clue($1,$2,0,$3)",
      [active.token, connection, oldChallenge]), /permission denied/);
  });

  await t.test("active games are protected from replacement and connected player activity defers idle sign-out", async () => {
    const activeGame = await game(), connection = token(), replacement = token();
    const upgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-preservation.sql"), "utf8");
    await db.exec(upgrade);
    await db.exec(upgrade);
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "host-sign-out.sql"), "utf8"));
    await identity("anon");
    await one("select public.game_player_snapshot($1,$2)", [activeGame.tokens[0], connection]);
    await assert.rejects(() => one("select public.parent_has_active_group_game()"), /permission denied/);
    await assert.rejects(() => one("select public.host_end_inactive_sessions()"), /permission denied/);
    await one("select public.game_player_activity($1,$2)", [activeGame.tokens[0], connection]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, true);
    assert.equal((await one("select public.parent_has_active_group_story() as active")).active, false);
    assert.equal((await one("select public.host_end_inactive_sessions() as result")).result, false);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [activeGame.id])).ended, false);
    const players = [0,1].map(slot => ({name: `New ${slot}`, token_index: slot, token_hash: hash(token())}));
    const create = () => one(`select public.game_create_token_configured(100,$1::jsonb,
      array[3,4,5,6,7,8],array[9,10,11,12,13,14],$2,'children','medium') as id`,
      [JSON.stringify(players), crypto.randomUUID()]);
    await assert.rejects(create, /Save or end the current game/);
    const legacyPlayers = players.map(({name, token_hash}) => ({name, token_hash}));
    await assert.rejects(() => one("select public.game_create(20,$1::jsonb,array[3,6])",
      [JSON.stringify(legacyPlayers)]), /Save or end the current game/);
    await identity("authenticated", other);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, false);
    await identity("authenticated", owner);
    await one("select public.game_release_player_connection($1,0)", [activeGame.id]);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, false);
    await identity("anon");
    await one("select public.game_player_snapshot($1,$2)", [activeGame.tokens[0], replacement]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, false);
    await identity("anon");
    await one("select public.game_player_activity($1,$2)", [activeGame.tokens[0], replacement]);
    await identity("authenticated", owner);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, true);
    await one("select public.game_save_close($1,null)", [activeGame.id]);
    assert.equal((await one("select public.parent_has_active_group_game() as active")).active, false);
    const newGameId = (await create()).id;
    assert.ok(newGameId);
    const cleanup = (await one("select public.host_end_inactive_sessions() as result")).result;
    assert.ok(cleanup.game >= 1);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [newGameId])).ended, true);
    await db.exec("reset role");
    assert.ok((await one("select saved_until from public.game_sessions where id=$1", [activeGame.id])).saved_until);
  });
});
