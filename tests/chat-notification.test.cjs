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
  const notification = "11111111-1111-4111-8111-111111111111";
  const lease = "22222222-2222-4222-8222-222222222222";
  const delivery = "33333333-3333-4333-8333-333333333333";
  const context = {
    Deno: {serve(fn) { handler = fn; }, env: {get(name) {
      return {
        CHAT_NOTIFICATION_SECRET: "a".repeat(64), SUPABASE_URL: "https://local.example.test",
        SUPABASE_SERVICE_ROLE_KEY: "local-service", RESEND_API_KEY: options.noKey ? "" : "local-key",
        RESEND_FROM: "StoryBridge <local@example.test>",
      }[name];
    }}},
    crypto: crypto.webcrypto, Response, Request, TextEncoder, Uint8Array, AbortSignal,
    console: {error() {}},
    fetch: async (url, init) => {
      calls.push({url: String(url), init});
      if (String(url).endsWith("/claim_personal_chat_notifications")) {
        return Response.json(options.invalidQueue ? [{}] : [{
          notification_id: notification, lease_id: lease, delivery_key: delivery,
        }]);
      }
      if (String(url).endsWith("/emails")) {
        if (options.networkError) throw new Error("offline");
        if (options.rejected) return new Response("", {status: 503});
        return Response.json(options.invalidProvider ? {} : {id: "test-delivery"});
      }
      if (String(url).endsWith("/finish_personal_chat_notification")) return Response.json(!options.staleLease);
      throw new Error("Unexpected request");
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "chat-notification", "index.ts"), "utf8");
  vm.runInNewContext(stripTypeScriptTypes(source, {mode: "transform"}), context);
  return {
    calls, notification, lease, delivery,
    run: (secret = "a".repeat(64)) => handler(new Request("https://local.example.test", {
      method: "POST", headers: {"x-storybridge-chat-secret": secret},
    })),
  };
}

test("chat alerts require their dedicated secret and configured email service", async () => {
  const denied = service();
  assert.equal((await denied.run("b".repeat(64))).status, 403);
  assert.equal(denied.calls.length, 0);
  const missing = service({noKey: true});
  assert.equal((await missing.run()).status, 503);
  const invalid = service({invalidQueue: true});
  assert.equal((await invalid.run()).status, 502);
  assert.equal(invalid.calls.length, 1);
});

test("chat alert contains no message, session, host or player details", async () => {
  const mock = service();
  const response = await mock.run();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, 1);
  const email = JSON.parse(mock.calls[1].init.body);
  assert.equal(email.text, "A chat message was blocked. Sign in to the StoryBridge Admin Portal to review the incident.");
  assert.equal(mock.calls[1].init.headers["Idempotency-Key"], `chat-notice/${mock.delivery}`);
  assert.deepEqual(JSON.parse(mock.calls[2].init.body), {
    p_notification_id: mock.notification, p_lease_id: mock.lease, p_sent: true, p_error: null,
  });
});

test("chat email failures stay retryable and stale leases are rejected", async () => {
  for (const [options, expected] of [
    [{networkError: true}, "provider_unavailable"],
    [{rejected: true}, "provider_rejected"],
    [{invalidProvider: true}, "provider_invalid_response"],
  ]) {
    const mock = service(options);
    assert.equal((await mock.run()).status, 503);
    const finish = mock.calls.find(call => call.url.endsWith("/finish_personal_chat_notification"));
    const result = JSON.parse(finish.init.body);
    assert.equal(result.p_sent, false);
    assert.equal(result.p_error, expected);
  }
  assert.equal((await service({staleLease: true}).run()).status, 502);
});
