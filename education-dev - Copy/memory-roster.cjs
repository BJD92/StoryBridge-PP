"use strict";

const crypto = require("node:crypto");
const { normalize } = require("./classroom-code.js");

function createMemoryRoster({ api, anonKey, serviceKey, fetch: request = fetch }) {
  const key = crypto.randomBytes(32);
  const players = new Map(), tokens = new Map();
  let queue = Promise.resolve();

  function serial(action) {
    const result = queue.then(action);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  function hash(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
  function forget(id) {
    const player = players.get(id);
    if (!player) return;
    clearTimeout(player.timer);
    player.ciphertext.fill(0);
    tokens.delete(player.tokenHash);
    players.delete(id);
  }
  function forgetRoom(room) {
    for (const [id, player] of players) if (player.room === room) forget(id);
  }
  function seal(name) {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
    return { nonce, ciphertext: Buffer.concat([cipher.update(name, "utf8"), cipher.final()]), tag: cipher.getAuthTag() };
  }
  function open(player) {
    const cipher = crypto.createDecipheriv("aes-256-gcm", key, player.nonce);
    cipher.setAuthTag(player.tag);
    return Buffer.concat([cipher.update(player.ciphertext), cipher.final()]).toString("utf8");
  }
  async function call(path, body, bearer, apiKey = anonKey) {
    const response = await request(api + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { apikey: apiKey, Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); }
      catch { throw new Error("Local database returned an invalid response."); }
    }
    if (!response.ok) throw new Error(typeof data.message === "string" ? data.message : "Local database request failed.");
    return data;
  }
  function service(name, body) { return call("/rest/v1/rpc/" + name, body, serviceKey, serviceKey); }
  async function host(room, bearer) {
    if (!bearer) throw new Error("Teacher sign-in required.");
    const user = await call("/auth/v1/user", undefined, bearer);
    if (!user || typeof user.id !== "string") throw new Error("Teacher sign-in required.");
    const snapshot = await call("/rest/v1/rpc/education_host_snapshot", { p_lobby: room }, bearer);
    return { user: user.id, snapshot };
  }
  function entry(id, room) {
    const player = players.get(id);
    if (!player || player.room !== room || player.expires <= Date.now()) {
      if (player) forget(id);
      throw new Error("Player names are unavailable. Players need to rejoin.");
    }
    return player;
  }
  async function join(body) {
    const code = normalize(body.code);
    if (typeof body.name !== "string" || !body.name.trim() || Array.from(body.name.trim()).length > 30 ||
        typeof body.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token) ||
        !code)
      return { status: "invalid" };
    return serial(async () => {
      const result = await service("education_memory_join", { p_code: code, p_token: body.token });
      if (result.status !== "joined") return result;
      const expires = Date.parse(result.expires_at);
      if (!Number.isFinite(expires) || expires <= Date.now()) {
        await service("education_leave", { p_token: body.token });
        return { status: "unavailable" };
      }
      const tokenHash = hash(body.token);
      try {
        const player = { room: result.lobby_id, expires, tokenHash, ...seal(body.name.trim()) };
        player.timer = setTimeout(() => forget(result.id), expires - Date.now());
        player.timer.unref();
        players.set(result.id, player);
        tokens.set(tokenHash, result.id);
      } catch (error) {
        await service("education_leave", { p_token: body.token });
        throw error;
      }
      return { status: "joined" };
    });
  }
  async function playerSnapshot(body) {
    if (typeof body.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token)) return { status: "unavailable" };
    return serial(async () => {
      const data = await service("education_player_snapshot", { p_token: body.token });
      if (data.status === "unavailable") {
        const id = tokens.get(hash(body.token));
        if (id) forget(id);
        return data;
      }
      const player = entry(data.id, data.lobby_id);
      if (player.tokenHash !== hash(body.token)) throw new Error("Player connection is unavailable.");
      return { status: data.status, nickname: open(player), symbol: data.symbol, expires_at: data.expires_at };
    });
  }
  async function leave(body) {
    if (typeof body.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token))
      throw new Error("Invalid player connection.");
    return serial(async () => {
      const id = tokens.get(hash(body.token));
      try { await service("education_leave", { p_token: body.token }); }
      finally { if (id) forget(id); }
      return { status: "left" };
    });
  }
  async function hostSnapshot(body, bearer) {
    return serial(async () => {
      const result = await host(body.room, bearer);
      result.snapshot.players = result.snapshot.players.map(player => ({
        id: player.id, symbol: player.symbol, nickname: open(entry(player.id, body.room))
      }));
      return result.snapshot;
    });
  }
  async function hostAction(body, bearer) {
    if (!["remove", "lock", "unlock", "end"].includes(body.action) ||
        (body.action === "remove" ? typeof body.player !== "string" : body.player != null))
      throw new Error("Invalid classroom action.");
    return serial(async () => {
      const verified = await host(body.room, bearer);
      if (body.action === "remove" && !verified.snapshot.players.some(player => player.id === body.player))
        throw new Error("Player not found.");
      try {
        await service("education_memory_host_action", {
          p_lobby: body.room, p_action: body.action, p_player: body.player || null, p_host: verified.user
        });
      } finally {
        if (body.action === "end") forgetRoom(body.room);
        if (body.action === "remove") forget(body.player);
      }
      return { status: "updated" };
    });
  }
  async function reset() { await service("education_memory_clear_players", {}); }
  return { reset, join, playerSnapshot, leave, hostSnapshot, hostAction };
}

module.exports = { createMemoryRoster };
