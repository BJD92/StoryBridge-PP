const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const {stripTypeScriptTypes} = require("node:module");

function chatService(options = {}) {
  const calls = [];
  let handler;
  const id = "11111111-1111-4111-8111-111111111111";
  const flags = {"sexual": false, "sexual/minors": false, "violence": false,
    "harassment": false, "hate": false, "self-harm": false};
  if (options.flagged) flags.sexual = true;
  const context = {
    Deno: {serve(fn) { handler = fn; }, env: {get: key => ({
      SUPABASE_URL: "https://example.test", SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service", OPENAI_API_KEY: options.noKey ? undefined : "key"
    })[key]}},
    Response, Request, AbortSignal, TextDecoder, Uint8Array,
    crypto: {randomUUID: () => id},
    console: {error() {}},
    fetch: async (url, init) => {
      calls.push({url: String(url), init});
      if (String(url).endsWith("/personal_chat_claim")) {
        if (options.notAllowed) return new Response(JSON.stringify({message: "Chat is not available for this session"}), {status: 400});
        if (options.rateLimited) return new Response(JSON.stringify({message: "Please wait before sending another message"}), {status: 400});
        if (options.invalidClaim) return Response.json(null);
        return options.deny ? new Response(JSON.stringify({message: "Chat connection unavailable"}), {status: 400}) :
          Response.json({session_id: id, host_id: id, actor_id: id, sender_name: "River"});
      }
      if (String(url).endsWith("/moderations")) {
        if (options.networkError) throw new Error("network unavailable");
        if (options.unavailable) return new Response("", {status: 503});
        if (options.malformed) return Response.json({results: [{flagged: false, categories: {}}]});
        if (options.inconsistent) return Response.json({results: [{flagged: true, categories: flags}]});
        return Response.json({results: [{flagged: Boolean(options.flagged), categories: flags}]});
      }
      if (String(url).endsWith("/personal_chat_finish")) return Response.json({blocked: Boolean(options.flagged)});
      if (String(url).endsWith("/personal_chat_list")) return Response.json([]);
      if (String(url).endsWith("/personal_chat_host_snapshot")) {
        return Response.json(options.invalidSnapshot ? {messages: []} : {messages: [], enabled: false, has_flags: true});
      }
      if (String(url).endsWith("/auth/v1/user")) {
        return options.invalidHost ? new Response("", {status: 401}) : Response.json({id, email_confirmed_at: "2026-01-01"});
      }
      throw new Error("Unexpected request");
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "personal-chat", "index.ts"), "utf8");
  vm.runInNewContext(stripTypeScriptTypes(source, {mode: "transform"}), context);
  return {
    calls,
    send: (extra = {}) => handler(new Request("https://example.test/personal-chat", {
      method: "POST", headers: {authorization: "Bearer test"},
      body: JSON.stringify({mode: "story", role: "player", action: "send", session_id: id,
        token: "a".repeat(64), connection: "b".repeat(64), text: "Hello", ...extra})
    }))
  };
}

test("chat checks authorization and moderation before delivery", async () => {
  for (const flagged of [false, true]) {
    const mock = chatService({flagged});
    const response = await mock.send();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).blocked, flagged);
    assert.match(mock.calls[0].url, /personal_chat_claim$/);
    assert.match(mock.calls[1].url, /moderations$/);
    assert.match(mock.calls[2].url, /personal_chat_finish$/);
    const submitted = JSON.parse(mock.calls[2].init.body);
    assert.equal(submitted.p_flagged, flagged);
    assert.equal(submitted.p_body, "Hello");
  }
  const denied = chatService({deny: true});
  assert.equal((await denied.send()).status, 409);
  assert.equal(denied.calls.length, 1);
  const notAllowed = chatService({notAllowed: true});
  assert.equal((await notAllowed.send()).status, 403);
  assert.equal(notAllowed.calls.length, 1);
  const limited = chatService({rateLimited: true});
  assert.equal((await limited.send()).status, 429);
  assert.equal(limited.calls.length, 1);
  const invalidClaim = chatService({invalidClaim: true});
  assert.equal((await invalidClaim.send()).status, 502);
  assert.equal(invalidClaim.calls.length, 1);
});

test("unavailable or malformed moderation fails closed", async () => {
  for (const options of [{unavailable: true}, {networkError: true}, {malformed: true}, {inconsistent: true}]) {
    const mock = chatService(options);
    assert.equal((await mock.send()).status, 503);
    assert.equal(mock.calls.length, 2);
    assert.ok(mock.calls.every(call => !call.url.endsWith("/personal_chat_finish")));
  }
  const host = chatService({invalidHost: true});
  assert.equal((await host.send({role: "host"})).status, 401);
  assert.equal(host.calls.length, 1);
  const missingKey = chatService({noKey: true});
  assert.equal((await missingKey.send({action: "list"})).status, 200);
  assert.equal((await missingKey.send()).status, 503);
  assert.ok(missingKey.calls.every(call => !call.url.endsWith("/moderations")));
  const hostList = chatService();
  const response = await hostList.send({role: "host", action: "list"});
  const hostSnapshot = await response.json();
  assert.equal(hostSnapshot.has_flags, true);
  assert.equal(hostSnapshot.enabled, false);
  assert.match(hostList.calls[1].url, /personal_chat_host_snapshot$/);
  assert.equal((await chatService({invalidSnapshot: true}).send({role: "host", action: "list"})).status, 502);
  const pages = chatService();
  assert.equal((await pages.send({action: "list", before_id: "123"})).status, 200);
  assert.equal(JSON.parse(pages.calls[0].init.body).p_before_id, "123");
  assert.equal((await pages.send({action: "list", before_id: "-1"})).status, 400);
  assert.equal((await pages.send({action: "list", before_id: "9223372036854775808"})).status, 400);
  const oversized = chatService();
  assert.equal((await oversized.send({text: "x".repeat(9000)})).status, 413);
  assert.equal(oversized.calls.length, 0);
});

test("private chat authorization, lifecycle and safeguarding", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory"
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({extensions: {pgcrypto}});
  t.after(() => db.close());
  await db.exec(`
    create schema extensions; create schema auth;
    create role anon; create role authenticated; create role service_role;
    create extension pgcrypto with schema extensions;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table auth.users(id uuid primary key, email_confirmed_at timestamptz, email text, raw_user_meta_data jsonb);
    create table public.adventure_sessions(id uuid primary key, parent_id uuid, ended boolean default false,
      ended_by_parent boolean default false, completed_by_players boolean default false, started boolean default true,
      last_activity_at timestamptz default now());
    create table public.adventure_participants(id uuid primary key, session_id uuid, child_token_hash text,
      connection_hash text, connection_expires_at timestamptz, revoked_connection_hash text, label text, character_name text);
    create table public.game_sessions(id uuid primary key, parent_id uuid, ended boolean default false,
      saved_until timestamptz, expires_at timestamptz default now() + interval '1 hour', state jsonb);
    create table public.game_players(id uuid primary key, session_id uuid, token_hash text, connection_hash text,
      connection_expires_at timestamptz, revoked_connection_hash text, slot integer);
    create table public.draw_sessions(id uuid primary key, parent_id uuid, ended boolean default false,
      saved_until timestamptz, expires_at timestamptz default now() + interval '1 hour', state jsonb);
    create table public.draw_players(id uuid primary key, session_id uuid, token_hash text, connection_hash text,
      connection_expires_at timestamptz, revoked_connection_hash text, slot integer);
    create table public.personal_chat_flags (
      id uuid primary key default gen_random_uuid(), mode text not null, session_id uuid not null,
      host_id uuid not null, sender_name text not null, body text not null, categories jsonb not null,
      created_at timestamptz not null default clock_timestamp()
    );
    create table public.personal_chat_epochs (
      mode text not null, session_id uuid not null, epoch uuid not null default gen_random_uuid(),
      primary key(mode,session_id)
    );
    create table public.personal_chat_pending (
      id uuid primary key, mode text not null, session_id uuid not null, host_id uuid not null,
      actor_id uuid not null, sender_name text not null, epoch uuid not null,
      created_at timestamptz not null default clock_timestamp()
    );
    create function public.personal_chat_review_list(timestamptz default null, uuid default null)
      returns jsonb language sql as $$ select '{"admin":false,"flags":[]}'::jsonb $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
  `);
  const legacySession = crypto.randomUUID(), legacyHost = crypto.randomUUID();
  await db.query(`insert into public.personal_chat_flags(mode,session_id,host_id,sender_name,body,categories)
    values ('story',$1,$2,'Player','Legacy fictional test','[]'::jsonb)`, [legacySession, legacyHost]);
  await db.query("insert into public.personal_chat_epochs(mode,session_id) values ('story',$1)", [legacySession]);
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "personal-chat.sql"), "utf8");
  await db.exec(sql);
  await db.exec(sql);
  assert.equal((await db.query("select review_epoch from public.personal_chat_flags where session_id=$1", [legacySession])).rows[0].review_epoch, null);
  assert.ok((await db.query("select review_epoch from public.personal_chat_epochs where session_id=$1", [legacySession])).rows[0].review_epoch);
  await db.query("delete from public.personal_chat_flags where session_id=$1", [legacySession]);
  await db.query("delete from public.personal_chat_epochs where session_id=$1", [legacySession]);
  const owner = crypto.randomUUID(), stranger = crypto.randomUUID(), admin = crypto.randomUUID();
  await db.query(`insert into auth.users(id,email_confirmed_at,email,raw_user_meta_data)
    values ($1,now(),'host@example.test','{"display_name":"Example Host"}'),($2,now(),null,null),($3,now(),null,null)`,
    [owner, stranger, admin]);
  await db.query("insert into public.personal_chat_safety_admins values ($1)", [admin]);
  const token = "a".repeat(64), connection = "b".repeat(64);
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  const one = async (q, args = []) => (await db.query(q, args)).rows[0];
  const identity = async user => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || ""]);
    await db.exec("set role authenticated");
  };
  await identity(owner);
  await assert.rejects(() => one("insert into public.personal_chat_preview_hosts values ($1)", [owner]), /permission denied/i);
  await db.exec("reset role");
  await db.exec("set role service_role");
  await assert.rejects(() => one("insert into public.personal_chat_preview_hosts values ($1)", [owner]), /permission denied/i);
  await db.exec("reset role");
  for (const mode of ["story", "game", "draw"]) {
    const id = crypto.randomUUID(), player = crypto.randomUUID();
    if (mode === "story") {
      await db.query("insert into public.adventure_sessions(id,parent_id) values($1,$2)", [id, owner]);
      await db.query(`insert into public.adventure_participants
        values($1,$2,$3,$4,now()+interval '2 minutes',null,'River','Other character')`,
        [player, id, hash(token), hash(connection)]);
    } else {
      await db.query(`insert into public.${mode}_sessions(id,parent_id,state)
        values($1,$2,'{"phase":"roll","players":[{"name":"River"}]}')`, [id, owner]);
      await db.query(`insert into public.${mode}_players
        values($1,$2,$3,$4,now()+interval '2 minutes',null,0)`,
        [player, id, hash(token), hash(connection)]);
    }
    const claim = async (request, host, playerToken, playerConnection) =>
      (await one("select public.personal_chat_claim($1,$2,$3,$4,$5,$6) as result",
        [mode, id, host, playerToken, playerConnection, request])).result;
    const finish = async (request, text, flagged, host, playerToken, playerConnection) =>
      (await one("select public.personal_chat_finish($1,$2,$3,$4::jsonb,$5,$6,$7) as result",
        [request, text, flagged, flagged ? '["sexual"]' : "[]", host, playerToken, playerConnection])).result;
    const list = async (host, playerToken, playerConnection) =>
      (await one("select public.personal_chat_list($1,$2,$3,$4,$5) as result",
        [mode, id, host, playerToken, playerConnection])).result;
    const snapshot = async (host, before = null) =>
      (await one("select public.personal_chat_host_snapshot($1,$2,$3,$4) as result",
        [mode, id, host, before])).result;
    await identity(owner);
    await assert.rejects(() => one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode, id]), /not available/i);
    await db.exec("reset role");
    await assert.rejects(() => list(null, token, connection), /not available/i);
    await db.query("insert into public.personal_chat_preview_hosts values ($1)", [owner]);
    if (mode === "story") await db.query("update public.adventure_sessions set started=false where id=$1", [id]);
    else await db.query(`update public.${mode}_sessions set state=jsonb_set(state,'{phase}','"setup"') where id=$1`, [id]);
    await assert.rejects(() => claim(crypto.randomUUID(), owner, null, null), /not enabled/i);
    await identity(stranger);
    await assert.rejects(() => one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode, id]), /unavailable/i);
    await identity(owner);
    await assert.rejects(() => one("select public.personal_chat_enable($1,$2,'old')", [mode, id]), /notice has changed/i);
    assert.equal((await one("select public.personal_chat_enable($1,$2,'chat-preview-2') as enabled", [mode, id])).enabled, true);
    await db.exec("reset role");
    await db.exec("select public.personal_chat_cleanup()");
    assert.equal((await one("select count(*)::int as n from public.personal_chat_consents where mode=$1 and session_id=$2", [mode,id])).n, 1);
    if (mode === "story") await db.query("update public.adventure_sessions set started=true where id=$1", [id]);
    else await db.query(`update public.${mode}_sessions set state=jsonb_set(state,'{phase}','"roll"') where id=$1`, [id]);
    await assert.rejects(() => claim(crypto.randomUUID(), stranger, null, null), /unavailable/i);
    await assert.rejects(() => claim(crypto.randomUUID(), null, token, "c".repeat(64)), /unavailable/i);
    const request = crypto.randomUUID();
    assert.equal((await claim(request, null, token, connection)).sender_name, "River");
    assert.equal((await finish(request, "Hello everyone", false, null, token, connection)).blocked, false);
    assert.equal((await list(owner, null, null))[0].body, "Hello everyone");
    if (mode === "story") {
      const oldPending = crypto.randomUUID();
      await claim(oldPending, owner, null, null);
      await db.query("update public.personal_chat_consents set notice_version='chat-preview-1' where mode=$1 and session_id=$2", [mode, id]);
      await db.exec(sql);
      assert.equal((await snapshot(owner)).enabled, false);
      assert.equal((await snapshot(owner)).messages.length, 0);
      await assert.rejects(() => finish(oldPending, "old pending", false, owner, null, null), /changed/i);
      await identity(owner);
      await assert.rejects(() => one("select public.personal_chat_enable($1,$2,'chat-preview-1')", [mode, id]), /notice has changed/i);
      await one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode, id]);
      await db.exec("reset role");
      assert.equal((await snapshot(owner)).messages[0].body, "Hello everyone");
      await db.query("update public.personal_chat_attempts set last_attempt_at=now()-interval '3 seconds' where mode=$1 and actor_id=$2", [mode, owner]);
    }
    const revokedRequest = crypto.randomUUID();
    await claim(revokedRequest, owner, null, null);
    await db.query("update public.personal_chat_attempts set last_attempt_at=now()-interval '3 seconds' where mode=$1 and actor_id=$2", [mode, player]);
    const revokedFlag = crypto.randomUUID();
    await claim(revokedFlag, null, token, connection);
    await db.query("delete from public.personal_chat_preview_hosts where user_id=$1", [owner]);
    await assert.rejects(() => list(null, token, connection), /not available/i);
    await assert.rejects(() => finish(revokedRequest, "late message", false, owner, null, null), /not available/i);
    assert.equal((await finish(revokedFlag, "flagged during revocation", true, null, token, connection)).blocked, true);
    await db.query("delete from public.personal_chat_flags where session_id=$1 and body='flagged during revocation'", [id]);
    await db.query("insert into public.personal_chat_preview_hosts values ($1)", [owner]);
    await assert.rejects(() => finish(revokedRequest, "late message", false, owner, null, null), /changed/i);
    await assert.rejects(() => list(owner, null, null), /not enabled/i);
    assert.equal((await snapshot(owner)).messages.length, 0);
    await identity(owner);
    assert.equal((await one("select public.personal_chat_enable($1,$2,'chat-preview-2') as enabled", [mode, id])).enabled, true);
    await db.exec("reset role");
    await db.query("update public.personal_chat_attempts set last_attempt_at=now()-interval '3 seconds' where mode=$1 and actor_id=$2", [mode, owner]);
    if (mode === "story") {
      await db.query(`insert into public.personal_chat_messages(mode,session_id,sender_name,body)
        select $1,$2,'River','pagination test' from generate_series(1,101)`, [mode, id]);
      const latest = await list(owner, null, null);
      assert.equal(latest.length, 100);
      const older = (await one("select public.personal_chat_list($1,$2,$3,null,null,$4) as result",
        [mode, id, owner, latest[0].id])).result;
      assert.equal(older.length, 2);
      assert.equal(older[0].body, "Hello everyone");
      assert.equal(new Set(latest.concat(older).map(item => item.id)).size, 102);
      await identity(owner);
      await one("select public.personal_chat_disable($1,$2)", [mode, id]);
      await db.exec("reset role");
      const pausedPage = await snapshot(owner);
      assert.equal(pausedPage.enabled, false);
      assert.equal(pausedPage.messages.length, 100);
      assert.equal((await snapshot(owner, pausedPage.messages[0].id)).messages[0].body, "Hello everyone");
      await identity(owner);
      await one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode, id]);
      await db.exec("reset role");
      await db.query("delete from public.personal_chat_messages where session_id=$1 and body='pagination test'", [id]);
    }
    await assert.rejects(() => claim(crypto.randomUUID(), null, token, connection), /wait/i);
    await db.query("update public.personal_chat_attempts set last_attempt_at=now()-interval '3 seconds' where mode=$1", [mode]);
    const pausedRequest = crypto.randomUUID();
    await claim(pausedRequest, null, token, connection);
    await identity(stranger);
    await assert.rejects(() => one("select public.personal_chat_disable($1,$2)", [mode, id]), /unavailable/i);
    await identity(owner);
    assert.equal((await one("select public.personal_chat_disable($1,$2) as disabled", [mode, id])).disabled, true);
    await db.exec("reset role");
    await assert.rejects(() => list(owner, null, null), /not enabled/i);
    await assert.rejects(() => list(null, token, connection), /not enabled/i);
    await assert.rejects(() => claim(crypto.randomUUID(), null, token, connection), /not enabled/i);
    assert.equal((await snapshot(owner)).enabled, false);
    assert.equal((await snapshot(owner)).messages[0].body, "Hello everyone");
    await assert.rejects(() => snapshot(stranger), /unavailable/i);
    await identity(owner);
    assert.equal((await one("select public.personal_chat_enable($1,$2,'chat-preview-2') as enabled", [mode, id])).enabled, true);
    await db.exec("reset role");
    await assert.rejects(() => finish(pausedRequest, "late message", false, null, token, connection), /changed/i);
    assert.equal((await list(owner, null, null))[0].body, "Hello everyone");
    const flagged = crypto.randomUUID();
    await claim(flagged, owner, null, null);
    assert.equal((await finish(flagged, "flagged test", true, owner, null, null)).blocked, true);
    await identity(owner);
    assert.equal((await one("select public.personal_chat_host_review($1,$2) as flags", [mode,id])).flags.length, 1);
    await one("select public.personal_chat_disable($1,$2)", [mode,id]);
    assert.equal((await one("select public.personal_chat_host_review($1,$2) as flags", [mode,id])).flags.length, 1);
    await one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode,id]);
    assert.equal((await one("select public.personal_chat_host_review($1,$2) as flags", [mode,id])).flags.length, 1);
    await assert.rejects(() => one("select public.personal_chat_review_list()"), /administrator/i);
    await identity(stranger);
    await assert.rejects(() => one("select public.personal_chat_host_review($1,$2)", [mode,id]), /unavailable/i);
    await db.exec("reset role");
    assert.equal((await one("select public.personal_chat_host_has_flags($1,$2,$3) as flagged", [mode, id, owner])).flagged, true);
    await assert.rejects(() => one("select public.personal_chat_host_has_flags($1,$2,$3)", [mode, id, stranger]), /unavailable/i);
    assert.equal((await list(null, token, connection)).length, 1);
    const inflight = crypto.randomUUID();
    await db.query("update public.personal_chat_attempts set last_attempt_at=now()-interval '3 seconds' where mode=$1", [mode]);
    await claim(inflight, null, token, connection);
    const inflightFlag = crypto.randomUUID();
    await claim(inflightFlag, owner, null, null);
    if (mode === "story") await db.query("update public.adventure_sessions set ended_by_parent=true where id=$1", [id]);
    else {
      await db.query(`update public.${mode}_sessions set saved_until=now()+interval '1 day' where id=$1`, [id]);
      await db.query(`update public.${mode}_sessions set saved_until=null where id=$1`, [id]);
    }
    assert.equal((await one("select count(*)::int as n from public.personal_chat_messages where session_id=$1", [id])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.personal_chat_consents where session_id=$1", [id])).n, 0);
    if (mode === "story") await assert.rejects(() => snapshot(owner), /unavailable/i);
    else assert.equal((await snapshot(owner)).messages.length, 0);
    await assert.rejects(() => finish(inflight, "late message", false, null, token, connection), /unavailable|changed/i);
    assert.equal((await finish(inflightFlag, "flagged after close", true, owner, null, null)).blocked, true);
    assert.equal((await one("select count(*)::int as n from public.personal_chat_flags where session_id=$1", [id])).n, 2);
    await identity(owner);
    if (mode === "story") {
      await assert.rejects(() => one("select public.personal_chat_host_review($1,$2)", [mode,id]), /unavailable/i);
    } else {
      assert.equal((await one("select public.personal_chat_host_review($1,$2) as flags", [mode,id])).flags.length, 0);
      await one("select public.personal_chat_enable($1,$2,'chat-preview-2')", [mode,id]);
      assert.equal((await one("select public.personal_chat_host_review($1,$2) as flags", [mode,id])).flags.length, 0);
    }
    await db.exec("reset role");
    await db.query("delete from public.personal_chat_preview_hosts where user_id=$1", [owner]);
  }
  await identity(stranger);
  await assert.rejects(() => one("select public.personal_chat_review_list()"), /administrator/i);
  await assert.rejects(() => one("select public.personal_chat_review_delete($1)", [crypto.randomUUID()]), /administrator/i);
  await identity(owner);
  await assert.rejects(() => one("select public.personal_chat_review_list()"), /administrator/i);
  await assert.rejects(() => one("select public.personal_chat_review_delete($1)", [crypto.randomUUID()]), /administrator/i);
  await identity(admin);
  const allFlags = (await one("select public.personal_chat_review_list() as result")).result.flags;
  assert.equal(allFlags.length, 6);
  assert.equal(allFlags[0].host_name, "Example Host");
  assert.equal(allFlags[0].host_email, "host@example.test");
  assert.equal((await one("select public.personal_chat_review_delete($1) as removed", [allFlags[0].id])).removed, true);
  assert.equal((await one("select public.personal_chat_review_list() as result")).result.flags.length, 5);
  await db.exec("reset role");
  await db.query(`insert into public.personal_chat_flags(mode, session_id, host_id, sender_name, body, categories, created_at)
    select 'story', extensions.gen_random_uuid(), $1, 'Test', 'Flagged test', '[]'::jsonb, now()
    from generate_series(1, 101)`, [owner]);
  await identity(admin);
  const firstPage = (await one("select public.personal_chat_review_list() as result")).result.flags;
  assert.equal(firstPage.length, 100);
  const cursor = firstPage[firstPage.length - 1];
  const nextPage = (await one("select public.personal_chat_review_list($1,$2) as result",
    [cursor.created_at, cursor.id])).result.flags;
  assert.equal(nextPage.length, 6);
  assert.equal(new Set(firstPage.concat(nextPage).map(flag => flag.id)).size, 106);
  await assert.rejects(() => one("select public.personal_chat_review_list(now(),null)"), /cursor/i);
  await db.exec("reset role");
  await db.exec("set role authenticated");
  await assert.rejects(() => one("select * from public.claim_personal_chat_notifications()"), /permission denied/i);
  await assert.rejects(() => one("select public.personal_chat_host_snapshot('story',$1,$2,null)", [crypto.randomUUID(), owner]), /permission denied/i);
  await db.exec("reset role; set role service_role");
  await assert.rejects(() => one("select public.personal_chat_message_page('story',$1,null)", [crypto.randomUUID()]), /permission denied/i);
  await assert.rejects(() => one("select * from public.personal_chat_notification_queue"), /permission denied/i);
  const notices = (await db.query("select * from public.claim_personal_chat_notifications()")).rows;
  assert.equal(notices.length, 5);
  const notice = notices[0];
  assert.equal((await one("select public.finish_personal_chat_notification($1,$2,false,'provider_unavailable') as ok",
    [notice.notification_id, notice.lease_id])).ok, true);
  await db.exec("reset role");
  await db.query("update public.personal_chat_notification_queue set retry_at=now()-interval '1 second' where id=$1", [notice.notification_id]);
  const queued = await one("select incident_id from public.personal_chat_notification_queue where id=$1", [notice.notification_id]);
  if (queued.incident_id) await db.query("delete from public.personal_chat_flags where id=$1", [queued.incident_id]);
  await db.exec("set role service_role");
  const retried = (await db.query("select * from public.claim_personal_chat_notifications()")).rows
    .find(item => item.notification_id === notice.notification_id);
  assert.ok(retried);
  assert.notEqual(retried.lease_id, notice.lease_id);
  assert.equal((await one("select public.finish_personal_chat_notification($1,$2,true,null) as ok",
    [notice.notification_id, notice.lease_id])).ok, false);
  assert.equal((await one("select public.finish_personal_chat_notification($1,$2,true,null) as ok",
    [notice.notification_id, retried.lease_id])).ok, true);
  await db.exec("reset role");
  await db.query("update public.personal_chat_notification_queue set notified_at=now()-interval '31 days' where id=$1", [notice.notification_id]);
  await db.exec("select public.personal_chat_cleanup()");
  assert.equal((await one("select count(*)::int as n from public.personal_chat_notification_queue where id=$1", [notice.notification_id])).n, 0);
  const stale = crypto.randomUUID();
  await db.query(`insert into public.personal_chat_pending
    (id,mode,session_id,host_id,actor_id,sender_name,epoch,created_at)
    values($1,'story',$2,$3,$3,'Test',$4,now()-interval '11 minutes')`,
    [stale, crypto.randomUUID(), owner, crypto.randomUUID()]);
  await db.exec("select public.personal_chat_cleanup()");
  assert.equal((await one("select count(*)::int as n from public.personal_chat_pending where id=$1", [stale])).n, 0);
  const expired = crypto.randomUUID();
  await db.query(`insert into public.game_sessions(id,parent_id,state,expires_at)
    values($1,$2,'{"phase":"roll"}',now()-interval '1 minute')`, [expired, owner]);
  await db.query("insert into public.personal_chat_epochs(mode,session_id) values('game',$1)", [expired]);
  await db.query("insert into public.personal_chat_messages(mode,session_id,sender_name,body) values('game',$1,'Test','Hello')", [expired]);
  await db.query(`insert into public.personal_chat_attempts values('game',$1,$2,now(),1,now())`, [expired, owner]);
  await db.exec("select public.personal_chat_cleanup()");
  for (const table of ["messages", "epochs", "attempts"]) {
    assert.equal((await one(`select count(*)::int as n from public.personal_chat_${table} where session_id=$1`, [expired])).n, 0);
  }
  const schedule = fs.readFileSync(path.join(__dirname, "..", "supabase", "personal-chat-schedule.sql"), "utf8");
  await assert.rejects(() => db.exec(schedule), /pg_cron must be enabled/);
  const notifySchedule = fs.readFileSync(path.join(__dirname, "..", "supabase", "personal-chat-notification-schedule.sql"), "utf8");
  await assert.rejects(() => db.exec(notifySchedule), /pg_cron and pg_net must be enabled/);
  await db.exec(`create schema cron;
    create table cron.job(jobname text primary key, schedule text, command text);
    create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job values($1,$2,$3)
      on conflict(jobname) do update set schedule=excluded.schedule, command=excluded.command
      returning 1::bigint
    $$;`);
  const simulatedSchedule = schedule.replace(
    "if not exists(select 1 from pg_extension where extname = 'pg_cron') then", "if false then");
  await db.exec(simulatedSchedule);
  await db.exec(simulatedSchedule);
  assert.equal((await one("select count(*)::int as n from cron.job")).n, 1);
  await db.exec("update cron.job set command='different job'");
  await assert.rejects(() => db.exec(simulatedSchedule), /different job already uses/);
});
