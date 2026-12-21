const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const {stripTypeScriptTypes} = require("node:module");

function service(options = {}) {
  let handler;
  const calls = [];
  const user = "11111111-1111-4111-8111-111111111111";
  const lease = "22222222-2222-4222-8222-222222222222";
  const context = {
    Deno: {
      serve(fn) { handler = fn; },
      env: {get(name) {
        return {
          SIGNUP_NOTIFICATION_SECRET: "a".repeat(64), SUPABASE_URL: "https://local.example.test",
          SUPABASE_SERVICE_ROLE_KEY: "local-service", RESEND_API_KEY: options.noKey ? "" : "local-key",
          RESEND_FROM: "StoryBridge <local@example.test>",
        }[name];
      }},
    },
    crypto: crypto.webcrypto, Response, Request, TextEncoder, Uint8Array, AbortSignal,
    console: {error() {}},
    fetch: async (url, init) => {
      calls.push({url: String(url), init});
      if (String(url).endsWith("/claim_signup_notifications")) {
        return Response.json(options.invalidQueue ? [{}] : [{
          user_id: user, email: options.invalidEmail ? null : "fictional@example.test",
          registered_at: "2026-01-02T03:04:05Z", lease_id: lease,
        }]);
      }
      if (String(url).endsWith("/emails")) {
        if (options.networkError) throw new Error("offline");
        if (options.rejected) return new Response("", {status: 503});
        return Response.json(options.invalidProvider ? {} : {id: "test-delivery"});
      }
      if (String(url).endsWith("/finish_signup_notification")) return Response.json(!options.staleLease);
      throw new Error("Unexpected request");
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "signup-notification", "index.ts"), "utf8");
  vm.runInNewContext(stripTypeScriptTypes(source, {mode: "transform"}), context);
  return {
    calls, user, lease,
    run: (secret = "a".repeat(64)) => handler(new Request("https://local.example.test", {
      method: "POST", headers: {"x-storybridge-signup-secret": secret},
    })),
  };
}

test("signup notification requires the scheduler secret and configured email service", async () => {
  const denied = service();
  assert.equal((await denied.run("b".repeat(64))).status, 403);
  assert.equal(denied.calls.length, 0);
  const missing = service({noKey: true});
  assert.equal((await missing.run()).status, 503);
  assert.equal(missing.calls.length, 0);
  const invalid = service({invalidQueue: true});
  assert.equal((await invalid.run()).status, 502);
  assert.equal(invalid.calls.length, 1);
});

test("verified account alert sends the fictional email and records success", async () => {
  const mock = service();
  const response = await mock.run();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, 1);
  assert.equal(mock.calls.length, 3);
  const email = JSON.parse(mock.calls[1].init.body);
  assert.match(email.text, /fictional@example\.test/);
  assert.match(email.text, /2026-01-02T03:04:05\.000Z/);
  assert.equal(mock.calls[1].init.headers["Idempotency-Key"], `verified-signup/${mock.user}`);
  assert.deepEqual(JSON.parse(mock.calls[2].init.body), {
    p_user_id: mock.user, p_lease_id: mock.lease, p_sent: true, p_error: null,
  });
});

test("notification failures remain retryable and are not reported as success", async () => {
  for (const [options, expected] of [
    [{networkError: true}, "provider_unavailable"],
    [{rejected: true}, "provider_rejected"],
    [{invalidProvider: true}, "provider_invalid_response"],
    [{invalidEmail: true}, "invalid_account"],
  ]) {
    const mock = service(options);
    assert.equal((await mock.run()).status, 503);
    const finish = mock.calls.find(call => call.url.endsWith("/finish_signup_notification"));
    const result = JSON.parse(finish.init.body);
    assert.equal(result.p_sent, false);
    assert.equal(result.p_error, expected);
    if (options.invalidEmail) assert.equal(mock.calls.some(call => call.url.endsWith("/emails")), false);
  }
  const stale = service({staleLease: true});
  assert.equal((await stale.run()).status, 502);
});

test("verification queues one private alert and handles retries and deletion", {
  skip: !process.env.PGLITE_DIR && "Set PGLITE_DIR to a PGlite package directory",
}, async t => {
  const {PGlite} = require(path.join(process.env.PGLITE_DIR, "dist", "index.cjs"));
  const {pgcrypto} = require(path.join(process.env.PGLITE_DIR, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({extensions: {pgcrypto}});
  t.after(() => db.close());
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key, email text, created_at timestamptz not null default now(), email_confirmed_at timestamptz);
    grant usage on schema public, auth to anon, authenticated, service_role;`);
  const preexisting = crypto.randomUUID(), pending = crypto.randomUUID(), verified = crypto.randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'existing@example.test',now())", [preexisting]);
  const migration = fs.readFileSync(path.join(__dirname, "..", "supabase", "signup-notifications.sql"), "utf8");
  await db.exec(migration);
  await db.exec(migration);
  await db.query("insert into auth.users(id,email) values($1,'fictional@example.test')", [pending]);
  assert.equal((await db.query("select count(*)::int as n from public.signup_notification_queue")).rows[0].n, 0);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [pending]);
  await db.query("update auth.users set email_confirmed_at=now(),email='changed@example.test' where id=$1", [pending]);
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'verified@example.test',now())", [verified]);
  assert.equal((await db.query("select count(*)::int as n from public.signup_notification_queue")).rows[0].n, 2);
  await db.exec("set role authenticated");
  await assert.rejects(() => db.query("select * from public.signup_notification_queue"), /permission denied/i);
  await assert.rejects(() => db.query("select * from public.claim_signup_notifications()"), /permission denied/i);
  await db.exec("reset role; set role service_role");
  await assert.rejects(() => db.query("select * from public.signup_notification_queue"), /permission denied/i);
  const claimed = (await db.query("select * from public.claim_signup_notifications()")).rows;
  assert.equal(claimed.length, 2);
  assert.equal(claimed.find(item => item.user_id === pending).email, "fictional@example.test");
  assert.equal((await db.query("select * from public.claim_signup_notifications()")).rows.length, 0);
  const first = claimed.find(item => item.user_id === pending);
  const finish = (id, leaseId, sent, error) => db.query(
    "select public.finish_signup_notification($1,$2,$3,$4) as done", [id, leaseId, sent, error]);
  assert.equal((await finish(first.user_id, first.lease_id, false, "provider_unavailable")).rows[0].done, true);
  assert.equal((await db.query("select * from public.claim_signup_notifications()")).rows.length, 0);
  await db.exec("reset role");
  await db.query("update public.signup_notification_queue set retry_at=now()-interval '1 second' where user_id=$1", [pending]);
  await db.exec("set role service_role");
  const retried = (await db.query("select * from public.claim_signup_notifications()")).rows[0];
  assert.notEqual(retried.lease_id, first.lease_id);
  assert.equal((await finish(first.user_id, first.lease_id, true, null)).rows[0].done, false);
  assert.equal((await finish(retried.user_id, retried.lease_id, true, null)).rows[0].done, true);
  await db.exec("reset role");
  const completed = (await db.query("select email,notified_at,attempts from public.signup_notification_queue where user_id=$1", [pending])).rows[0];
  assert.equal(completed.email, null);
  assert.ok(completed.notified_at);
  assert.equal(completed.attempts, 2);
  await db.query("delete from auth.users where id=$1", [pending]);
  assert.equal((await db.query("select count(*)::int as n from public.signup_notification_queue where user_id=$1", [pending])).rows[0].n, 0);
});
