const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryRoster } = require("./memory-roster.cjs");

function fixture(ttl = 60000) {
  const rows = new Map(), sent = [];
  let number = 0, status = "open";
  const expires = new Date(Date.now() + ttl).toISOString();
  const response = (data, code = 200) => new Response(data === null ? null : JSON.stringify(data), { status: code });
  async function fetch(url, options) {
    const body = options.body && JSON.parse(options.body);
    sent.push({ url, body });
    const auth = options.headers.Authorization;
    if (url.endsWith("/auth/v1/user")) {
      return auth === "Bearer teacher" ? response({ id: "teacher" }) : response({ message: "Invalid account" }, 401);
    }
    if (url.endsWith("/education_host_snapshot")) {
      if (auth !== "Bearer teacher" || body.p_lobby !== "room") return response({ message: "Classroom unavailable" }, 403);
      return response({ id: "room", status, expires_at: expires,
        players: Array.from(rows.values(), item => ({ id: item.id, symbol: item.symbol })) });
    }
    assert.equal(auth, "Bearer service");
    if (url.endsWith("/education_memory_clear_players")) { rows.clear(); return response(null, 204); }
    if (url.endsWith("/education_memory_join")) {
      if (status !== "open" || body.p_code !== "ABCDEFGH2345") return response({ status: "unavailable" });
      if (rows.size >= 30) return response({ status: "full" });
      const id = "player-" + ++number, symbol = number;
      rows.set(body.p_token, { id, symbol });
      return response({ status: "joined", id, lobby_id: "room", symbol, expires_at: expires });
    }
    if (url.endsWith("/education_player_snapshot")) {
      const item = rows.get(body.p_token);
      return response(item ? { ...item, status, lobby_id: "room", expires_at: expires } : { status: "unavailable" });
    }
    if (url.endsWith("/education_leave")) { rows.delete(body.p_token); return response(null, 204); }
    if (url.endsWith("/education_memory_host_action")) {
      assert.equal(body.p_host, "teacher");
      if (body.p_action === "remove") {
        for (const [token, item] of rows) if (item.id === body.p_player) rows.delete(token);
      } else if (body.p_action === "end") rows.clear();
      else status = body.p_action === "lock" ? "locked" : "open";
      return response(null, 204);
    }
    throw new Error("Unexpected request");
  }
  const create = () => createMemoryRoster({ api: "http://local", anonKey: "anon", serviceKey: "service", fetch });
  return { create, rows, sent };
}

test("names stay out of database requests and are available only to the player and authorised teacher", async () => {
  const env = fixture(), roster = env.create(), first = "a".repeat(64), second = "b".repeat(64);
  await roster.reset();
  assert.equal((await roster.join({ code: "ABCDEFGH2345", name: "Dragon", token: first })).status, "joined");
  assert.equal((await roster.join({ code: "ABCDEFGH2345", name: "Dragon", token: second })).status, "joined");
  assert.equal((await roster.playerSnapshot({ token: first })).nickname, "Dragon");
  const host = await roster.hostSnapshot({ room: "room" }, "teacher");
  assert.deepEqual(host.players.map(player => player.nickname), ["Dragon", "Dragon"]);
  assert.notEqual(host.players[0].symbol, host.players[1].symbol);
  await assert.rejects(roster.hostSnapshot({ room: "room" }, "other"), /Invalid account/);
  await assert.rejects(roster.hostAction({ room: "room", action: "end" }, "other"), /Invalid account/);
  assert.equal(JSON.stringify(env.sent).includes("Dragon"), false);
  await roster.hostAction({ room: "room", action: "remove", player: host.players[0].id }, "teacher");
  assert.equal((await roster.playerSnapshot({ token: first })).status, "unavailable");
  await roster.leave({ token: second });
  assert.equal((await roster.playerSnapshot({ token: second })).status, "unavailable");
});

test("broker normalizes classroom codes and rejects personal and malformed codes", async () => {
  const env = fixture(), roster = env.create();
  assert.equal((await roster.join({ code: "abcd-efgh-2345", name: "Cloud", token: "a".repeat(64) })).status, "joined");
  assert.equal((await roster.join({ code: "abcde-fgh23", name: "Cloud", token: "b".repeat(64) })).status, "invalid");
  assert.equal((await roster.join({ code: "ABCD_EFGH_2345", name: "Cloud", token: "c".repeat(64) })).status, "invalid");
  const requests = env.sent.filter(item => item.url.endsWith("/education_memory_join"));
  assert.deepEqual(requests.map(item => item.body.p_code), ["ABCDEFGH2345"]);
});

test("ending a classroom and restarting the broker invalidate player connections", async () => {
  const env = fixture(), first = "a".repeat(64), second = "b".repeat(64), roster = env.create();
  await roster.join({ code: "ABCDEFGH2345", name: "Cloud", token: first });
  await roster.hostAction({ room: "room", action: "end" }, "teacher");
  assert.equal((await roster.playerSnapshot({ token: first })).status, "unavailable");
  await roster.join({ code: "ABCDEFGH2345", name: "Cloud", token: second });
  const restarted = env.create();
  await restarted.reset();
  assert.equal(env.rows.size, 0);
  assert.equal((await restarted.playerSnapshot({ token: second })).status, "unavailable");
});

test("expired names cannot be retrieved even if a stale database row remains", async () => {
  const env = fixture(500), roster = env.create(), player = "c".repeat(64);
  assert.equal((await roster.join({ code: "ABCDEFGH2345", name: "Cloud", token: player })).status, "joined");
  await new Promise(resolve => setTimeout(resolve, 550));
  await assert.rejects(roster.playerSnapshot({ token: player }), /names are unavailable/);
  await assert.rejects(roster.hostSnapshot({ room: "room" }, "teacher"), /names are unavailable/);
});
