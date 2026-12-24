const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const { TextEncoder, TextDecoder } = require("node:util");

const pgliteDir = process.env.PGLITE_DIR;

test("Game Mode private links and one-use codes", { skip: !pgliteDir && "Set PGLITE_DIR to a PGlite package directory" }, async t => {
  const { PGlite } = require(path.join(pgliteDir, "dist", "index.cjs"));
  const { pgcrypto } = require(path.join(pgliteDir, "dist", "contrib", "pgcrypto.cjs"));
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create extension pgcrypto with schema extensions;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    create function public.host_is_banned(uuid) returns boolean language sql as $$ select false $$;
    create table public.adventure_sessions (
      id uuid primary key, parent_id uuid not null, ended boolean not null default false,
      ended_by_parent boolean not null default false
    );
    create table public.adventure_participants (
      id uuid primary key, session_id uuid not null references public.adventure_sessions(id),
      slot integer not null, child_token_hash text not null
    );
  `);
  await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "join-codes.sql"), "utf8"));
  const migration = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-multiplayer.sql"), "utf8");
  await db.exec(migration);
  await db.exec(migration);
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  await db.query("insert into auth.users(id) values ($1), ($2)", [owner, other]);
  const hash = value => crypto.createHash("sha256").update(value).digest("hex");
  const browser = { window: { crypto: crypto.webcrypto }, TextEncoder, TextDecoder };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "common.js"), "utf8"), browser);
  const joinCodes = browser.window.StoryBridge;
  const tokenA = "ab".repeat(32);
  const tokenB = "cd".repeat(32);
  const connectionA = "12".repeat(32);
  const connectionB = "34".repeat(32);
  const storyId = crypto.randomUUID();
  const storyPlayerId = crypto.randomUUID();
  const storyToken = "ef".repeat(32);
  await db.query("insert into public.adventure_sessions(id,parent_id) values ($1,$2)", [storyId, owner]);
  await db.query("insert into public.adventure_participants(id,session_id,slot,child_token_hash) values ($1,$2,0,$3)",
    [storyPlayerId, storyId, hash(storyToken)]);
  const players = JSON.stringify([{ name: "A", token_hash: hash(tokenA) }, { name: "B", token_hash: hash(tokenB) }]);
  async function identity(role, user) {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user || ""]);
    await db.exec(`set role ${role}`);
  }
  async function one(sql, args = []) {
    const result = await db.query(sql, args);
    return result.rows[0];
  }
  await identity("authenticated", owner);
  const id = (await one("select public.game_create($1, $2::jsonb, $3::integer[]) as id", [20, players, [3, 6, 9]])).id;
  await db.exec("reset role");
  const setupUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-setup-upgrade.sql"), "utf8");
  await db.exec(setupUpgrade);
  await db.exec(setupUpgrade);
  const longBoardUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-long-board-upgrade.sql"), "utf8");
  await db.exec(longBoardUpgrade);
  await db.exec(longBoardUpgrade);
  const piecesUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-themed-pieces-upgrade.sql"), "utf8");
  await db.exec(piecesUpgrade);
  await db.exec(piecesUpgrade);
  const charactersUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-characters-upgrade.sql"), "utf8");
  await db.exec(charactersUpgrade);
  await db.exec(charactersUpgrade);
  const tokensUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-fixed-tokens-upgrade.sql"), "utf8");
  await db.exec(tokensUpgrade);
  await db.exec(tokensUpgrade);
  const cardRevealUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-card-reveal-upgrade.sql"), "utf8");
  await db.exec(cardRevealUpgrade);
  await db.exec(cardRevealUpgrade);
  const codeExpiryUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-code-expiry-upgrade.sql"), "utf8");
  await db.exec(codeExpiryUpgrade);
  await db.exec(codeExpiryUpgrade);
  await db.exec("alter table public.game_sessions add column saved_until timestamptz");
  const feedbackUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-feedback-upgrade.sql"), "utf8");
  await db.exec(feedbackUpgrade);
  await db.exec(feedbackUpgrade);
  await identity("authenticated", owner);

  await t.test("configured games save player appearances and difficulty without changing old games", async () => {
    const newPlayers = JSON.stringify([
      { name: "Rin", appearance: "girl", token_hash: hash("13".repeat(32)) },
      { name: "Sol", appearance: "boy", token_hash: hash("24".repeat(32)) },
    ]);
    const configuredId = crypto.randomUUID();
    await identity("anon");
    await assert.rejects(() => one("select public.game_create_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, newPlayers, [3, 6], configuredId, "children", "hard"]), /permission denied/);
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_create_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, newPlayers, [3, 6], configuredId, "adult", "easy"]), /appearance/);
    await assert.rejects(() => one("select public.game_create_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, newPlayers, [3, 6], configuredId, "children", "invalid"]), /Invalid game setup/);
    await one("select public.game_create_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, newPlayers, [3, 6], configuredId, "children", "hard"]);
    const row = (await one("select state from public.game_sessions where id=$1", [configuredId])).state;
    assert.equal(row.audience, "children");
    assert.equal(row.difficulty, "hard");
    assert.deepEqual(row.players.map(player => player.appearance), ["girl", "boy"]);
    const old = (await one("select state from public.game_sessions where id=$1", [id])).state;
    assert.equal(old.audience, undefined);
    const adultId = crypto.randomUUID();
    const adults = JSON.stringify([
      { name: "Oak", appearance: "woman", token_hash: hash("35".repeat(32)) },
      { name: "Ash", appearance: "man", token_hash: hash("46".repeat(32)) },
    ]);
    await one("select public.game_create_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, adults, [3, 6], adultId, "adult", "easy"]);
    assert.deepEqual((await one("select state from public.game_sessions where id=$1", [adultId]))
      .state.players.map(player => player.appearance), ["woman", "man"]);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_end($1)", [configuredId]), /Active game not found/);
    await identity("authenticated", owner);
    await one("select public.game_end($1)", [configuredId]);
    await one("select public.game_end($1)", [adultId]);
    await identity("service_role");
    await one("select public.purge_expired_games()");
    await identity("authenticated", owner);
  });

  await t.test("only the owner can review and start a fully prepared game", async () => {
    await assert.rejects(() => one("select public.game_start($1)", [id]), /Prepare and review/);
    await assert.rejects(() => one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
      [id, 0, hash(tokenA), hash("ABCDEFGHJK"), "a".repeat(160), "b".repeat(24)]), /Active player not found/);
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [tokenA, connectionA]), /not ready/);
    await assert.rejects(() => one("select public.game_claim_generation($1,$2,$3)", [id, owner, crypto.randomUUID()]), /permission denied/);
    await identity("service_role");
    const generation = crypto.randomUUID();
    const theme = { title: "Forest Quest", stone: "leaf", palette: "forest" };
    const cards = Array.from({ length: 6 }, () => ({ type: "points", text: "Find a leaf", amount: 2 }));
    const image = Buffer.from([255, 216, 255, 217]).toString("base64");
    await one("select public.game_claim_generation($1,$2,$3)", [id, owner, generation]);
    const invalidTheme = { ...theme, landscape: "A woodland map", pieces: Array(10).fill("🐟") };
    await identity("anon");
    await assert.rejects(() => one("select public.game_store_generated_v3($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, generation, JSON.stringify(invalidTheme), JSON.stringify(cards), image, image]), /permission denied/);
    await identity("service_role");
    await assert.rejects(() => one("select public.game_store_generated_v3($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, generation, JSON.stringify(invalidTheme), JSON.stringify(cards), image, image]), /Invalid themed player pieces/);
    const characters = Array.from({ length: 10 }, (_, index) => `Adventurer ${index + 1}`);
    const characterTheme = { ...theme, landscape: "A woodland map", characters };
    await one("select public.game_stage_character_art($1,$2,$3,$4,$5)", [id, owner, generation, 0, image]);
    await assert.rejects(() => one("select public.game_store_generated_v4($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, generation, JSON.stringify(characterTheme), JSON.stringify(cards), image, image]), /incomplete/);
    await assert.rejects(() => one("select public.game_claim_generation($1,$2,$3)", [id, owner, crypto.randomUUID()]), /already in progress/);
    await assert.rejects(() => one("select public.game_store_generated($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, generation, JSON.stringify(theme), JSON.stringify(cards), image, "YWJjZA=="]), /Invalid game images/);
    await one("select public.game_release_generation($1,$2)", [id, generation]);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as count from public.game_character_staging where session_id=$1", [id])).count, 0);
    await identity("service_role");
    const { createGenerationHandler } = await import("../supabase/functions/game-ai/generation-handler.mjs");
    const generate = createGenerationHandler({
      url: "https://example.test", anonKey: "test-anon", serviceKey: "test-service", openAIKey: "test-ai",
      fetchImpl: async (url, options) => {
        const args = JSON.parse(options.body || "{}");
        try {
          if (url.endsWith("/auth/v1/user")) return Response.json({ id: owner });
          if (url.endsWith("/game_claim_generation")) {
            await one("select public.game_claim_generation($1,$2,$3)", [args.p_session_id, args.p_parent_id, args.p_generation_id]);
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/game_generation_layout")) {
            return Response.json({
              boardSize: (await one("select public.game_generation_board($1,$2,$3) as size",
                [args.p_session_id, args.p_parent_id, args.p_generation_id])).size,
              cardStones: [3,6,9],challengeStones: [],
            });
          }
          if (url.endsWith("/game_stage_character_art")) {
            await one("select public.game_stage_character_art($1,$2,$3,$4,$5)",
              [args.p_session_id, args.p_parent_id, args.p_generation_id, args.p_slot, args.p_image_base64]);
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/game_store_generated_tokens")) {
            await one("select public.game_store_generated_tokens($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
              [args.p_session_id, args.p_parent_id, args.p_generation_id, JSON.stringify(args.p_theme),
                JSON.stringify(args.p_cards), args.p_map_base64, args.p_stone_base64]);
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/game_release_generation")) {
            await one("select public.game_release_generation($1,$2)", [args.p_session_id, args.p_generation_id]);
            return new Response(null, { status: 204 });
          }
          if (url.endsWith("/moderations")) return Response.json({ results: [{ flagged: false }] });
          if (url.endsWith("/chat/completions") && args.response_format.json_schema.name === "game_quality_review") {
            return Response.json({ choices: [{ message: { content: JSON.stringify({ passed: true }) } }] });
          }
          if (url.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: JSON.stringify({
            theme: { ...theme, landscape: "A woodland map", stoneDetail: "A glowing leaf-shaped stone",
              characters: characters.map((name, index) => ({ name, description: `Woodland creature ${index + 1}` })) },
            challenges: Array.from({ length: 16 }, (_, index) => ({
              scene: `The blue key opens gate ${index + 1}.`, question: `Which key opens gate ${index + 1}?`,
              answers: ["Gold", "Blue", "Green"], correctIndex: 1,
            })),
            effects: ["A breeze helps.", "A root blocks the path.", "A friend shares a gift.", "A gust scatters a token.",
              "A secret path leads onward.", "A friendly guide shows a route."],
          }) } }] });
          if (url.endsWith("/images/generations")) return Response.json({ data: [{ b64_json: image }] });
          throw new Error("Unexpected request");
        } catch (error) {
          return Response.json({ message: error.message }, { status: 400 });
        }
      },
    });
    const prepared = await generate(new Request("https://example.test", {
      method: "POST", headers: { authorization: "Bearer example" },
      body: JSON.stringify({ action: "generate", sessionId: id, concept: "A forest adventure", audience: "children" }),
    }));
    assert.equal(prepared.status, 200);
    await db.exec("reset role");
    assert.equal((await one("select jsonb_array_length(cards)::int as count from public.game_sessions where id=$1", [id])).count, 22);
    assert.equal((await one("select count(*)::int as count from public.game_character_assets where session_id=$1", [id])).count, 0);
    await identity("service_role");
    const legacyJob = crypto.randomUUID();
    await one("select public.game_claim_generation($1,$2,$3)", [id, owner, legacyJob]);
    for (let slot = 0; slot < 10; slot++) {
      await one("select public.game_stage_character_art($1,$2,$3,$4,$5)", [id, owner, legacyJob, slot, image]);
    }
    await one("select public.game_store_generated_v4($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, legacyJob, JSON.stringify(characterTheme), JSON.stringify(cards), image, image]);
    const retryJob = crypto.randomUUID();
    await one("select public.game_claim_generation($1,$2,$3)", [id, owner, retryJob]);
    await one("select public.game_store_generated_tokens($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [id, owner, retryJob, JSON.stringify({ ...theme, landscape: "A woodland map" }), JSON.stringify(cards), image, image]);
    await db.exec("reset role");
    assert.deepEqual((await one("select state from public.game_sessions where id=$1", [id])).state.theme.characters, characters);
    assert.equal((await one("select count(*)::int as count from public.game_character_assets where session_id=$1", [id])).count, 10);
    assert.equal((await one("select count(*)::int as count from public.game_character_staging where session_id=$1", [id])).count, 0);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_host_art($1,'map')", [id]), /not available/);
    await assert.rejects(() => one("select public.game_host_character_art($1,0)", [id]), /not available/);
    await assert.rejects(() => one("select public.game_assign_character($1,0,1)", [id]), /not available/);
    await assert.rejects(() => one("select public.game_start($1)", [id]), /Prepare and review/);
    await identity("authenticated", owner);
    assert.equal((await one("select public.game_host_art($1,'map') as image", [id])).image, image);
    assert.equal((await one("select public.game_host_art($1,'stone') as image", [id])).image, image);
    assert.equal((await one("select public.game_host_character_art($1,1) as image", [id])).image, image);
    await one("select public.game_assign_character($1,0,1)", [id]);
    assert.deepEqual((await one("select state from public.game_sessions where id=$1", [id])).state.characterSlots, [1, 0]);
    await identity("service_role");
    const mapJob = crypto.randomUUID();
    await one("select public.game_claim_generation($1,$2,$3)", [id, owner, mapJob]);
    await one("select public.game_store_map($1,$2,$3,$4)", [id, owner, mapJob, image]);
    const lastJob = crypto.randomUUID();
    await one("select public.game_claim_generation($1,$2,$3)", [id, owner, lastJob]);
    await one("select public.game_release_generation($1,$2)", [id, lastJob]);
    await assert.rejects(() => one("select public.game_claim_generation($1,$2,$3)",
      [id, owner, crypto.randomUUID()]), /limit reached/);
    await identity("authenticated", owner);
    assert.deepEqual((await one("select state from public.game_sessions where id=$1", [id])).state.characterSlots, [1, 0]);
    assert.equal((await one("select public.game_host_character_art($1,1) as image", [id])).image, image);
    await one("select public.game_start($1)", [id]);
    assert.deepEqual((await one("select public.game_host_player_status($1) as status", [id])).status,
      [{ slot: 0, joined: false, connected: false }, { slot: 1, joined: false, connected: false }]);
    await assert.rejects(() => one("select public.game_assign_character($1,0,2)", [id]), /not available/);
  });

  await t.test("invalid games and duplicate player credentials are rejected", async () => {
    await assert.rejects(() => one("select public.game_create($1, $2::jsonb, $3::integer[])", [25, players, [1]]), /Invalid game setup/);
    await assert.rejects(() => one("select public.game_create($1, $2::jsonb, $3::integer[])", [20, players, [1, 1]]), /Invalid card stones/);
    await assert.rejects(() => one("select public.game_create($1, $2::jsonb, $3::integer[])", [20, players, [1]]), /duplicate key/);
    assert.equal((await one("select count(*)::int as n from public.game_sessions")).n, 1);
  });

  await t.test("only the owner can issue and replace a player's code", async () => {
    const code = "ABCDEFGHJK";
    const args = [id, 0, hash(tokenA), hash(code), "a".repeat(160), "b".repeat(24)];
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)", args), /Active player not found/);
    assert.equal((await one("select count(*)::int as n from public.game_sessions")).n, 0);
    await identity("authenticated", owner);
    const row = await one("select public.game_create_join_code($1,$2,$3,$4,$5,$6) as result", args);
    const gameExpiry = (await one("select expires_at from public.game_sessions where id=$1", [id])).expires_at;
    assert.equal(Date.parse(row.result.expires_at), new Date(gameExpiry).getTime());
    assert.ok(Date.parse(row.result.expires_at) - Date.now() > 30 * 60 * 1000);
    const encrypted = await joinCodes.encryptJoinToken("KJHGFEDCBA", tokenA);
    await one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
      [id, 0, hash(tokenA), hash("KJHGFEDCBA"), encrypted.encryptedToken, encrypted.iv]);
    await identity("anon");
    assert.equal((await one("select public.redeem_game_join_code($1) as result", [code])).result.status, "invalid");
    const redeemed = (await one("select public.redeem_game_join_code($1) as result", ["KJHGFEDCBA"])).result;
    assert.equal(redeemed.status, "ok");
    assert.equal(await joinCodes.decryptJoinToken("KJHGFEDCBA", redeemed.encrypted_token, redeemed.token_iv), tokenA);
    assert.equal((await one("select public.redeem_game_join_code($1) as result", ["KJHGFEDCBA"])).result.status, "invalid");
    await assert.rejects(() => one("select * from public.game_join_codes"), /permission denied/);
  });

  await t.test("expired codes fail and Game Mode has its own join rate limit", async () => {
    const code = "ABCDEFGHJK";
    await identity("authenticated", owner);
    const encrypted = await joinCodes.encryptJoinToken(code, tokenB);
    await one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
      [id, 1, hash(tokenB), hash(code), encrypted.encryptedToken, encrypted.iv]);
    await db.exec("reset role");
    await db.exec("update public.game_join_codes set expires_at = clock_timestamp() - interval '1 second'");
    await identity("anon");
    assert.equal((await one("select public.redeem_game_join_code($1) as result", [code])).result.status, "invalid");
    await db.exec("reset role");
    await db.exec("update public.game_join_attempt_limit set attempts = 60, window_started_at = clock_timestamp()");
    await identity("anon");
    assert.equal((await one("select public.redeem_game_join_code($1) as result", [code])).result.status, "busy");
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as n from public.adventure_join_attempt_limit")).n, 0);
  });

  await t.test("one code entry routes both modes and never consumes colliding codes", async () => {
    await db.exec("reset role");
    await db.exec("update public.game_join_attempt_limit set attempts = 0, window_started_at = clock_timestamp()");
    await identity("authenticated", owner);
    async function issue(mode, code, token) {
      const encrypted = await joinCodes.encryptJoinToken(code, token);
      if (mode === "story") {
        await one("select public.parent_create_join_code($1,$2,$3,$4,$5,$6)",
          [storyId, 0, hash(token), hash(code), encrypted.encryptedToken, encrypted.iv]);
      } else {
        await one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
          [id, 1, hash(token), hash(code), encrypted.encryptedToken, encrypted.iv]);
      }
    }
    await issue("story", "ABCDEFGHJK", storyToken);
    await issue("game", "KJHGFEDCBA", tokenB);
    await identity("anon");
    const story = (await one("select public.redeem_storybridge_join_code($1) as result", ["ABCDEFGHJK"])).result;
    const game = (await one("select public.redeem_storybridge_join_code($1) as result", ["KJHGFEDCBA"])).result;
    assert.equal(story.mode, "story");
    assert.equal(await joinCodes.decryptJoinToken("ABCDEFGHJK", story.encrypted_token, story.token_iv), storyToken);
    assert.equal(game.mode, "game");
    assert.equal(await joinCodes.decryptJoinToken("KJHGFEDCBA", game.encrypted_token, game.token_iv), tokenB);
    assert.equal((await one("select public.redeem_storybridge_join_code($1) as result", ["ABCDEFGHJK"])).result.status, "invalid");
    await identity("authenticated", owner);
    await issue("story", "ABCDEFGHJK", storyToken);
    await issue("game", "ABCDEFGHJK", tokenB);
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code($1) as result", ["ABCDEFGHJK"])).result.status, "ambiguous");
    await identity("authenticated", owner);
    await issue("game", "KJHGFEDCBA", tokenB);
    await identity("anon");
    assert.equal((await one("select public.redeem_storybridge_join_code($1) as result", ["ABCDEFGHJK"])).result.mode, "story");
    assert.equal((await one("select public.redeem_storybridge_join_code($1) as result", ["KJHGFEDCBA"])).result.mode, "game");
  });

  await t.test("unused codes stop working when their game finishes, is ended or expires", async () => {
    for (const reason of ["finished", "ended", "expired"]) {
      const tokens = [crypto.randomBytes(32).toString("hex"), crypto.randomBytes(32).toString("hex")];
      await identity("authenticated", owner);
      const game = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id",
        [20, JSON.stringify(tokens.map((token, slot) => ({ name: `Player ${slot + 1}`, token_hash: hash(token) }))), [3, 6]])).id;
      await db.exec("reset role");
      await one("update public.game_sessions set state=jsonb_set(state,'{phase}','\"roll\"') where id=$1", [game]);
      await identity("authenticated", owner);
      const codes = ["ABCDEFGHJK", "KJHGFEDCBA"];
      for (const [slot, code] of codes.entries()) {
        await one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
          [game, slot, hash(tokens[slot]), hash(code), "a".repeat(160), "b".repeat(24)]);
      }
      if (reason === "ended") {
        await one("select public.game_end($1)", [game]);
      } else {
        await db.exec("reset role");
        await one(reason === "finished" ?
          "update public.game_sessions set state=jsonb_set(state,'{phase}','\"finished\"') where id=$1" :
          "update public.game_sessions set expires_at=clock_timestamp()-interval '1 second' where id=$1", [game]);
      }
      await db.exec("reset role");
      if (reason !== "expired") {
        assert.equal((await one("select count(*)::int as n from public.game_join_codes c join public.game_players p on p.id=c.player_id where p.session_id=$1", [game])).n, 0);
      }
      await identity("anon");
      assert.equal((await one("select public.redeem_game_join_code($1) as result", [codes[0]])).result.status, "invalid");
      assert.equal((await one("select public.redeem_storybridge_join_code($1) as result", [codes[1]])).result.status, "invalid");
      await identity("authenticated", owner);
      await assert.rejects(() => one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
        [game, 0, hash(tokens[0]), hash(codes[0]), "a".repeat(160), "b".repeat(24)]), /Active player not found/);
      await db.exec("reset role");
      await one("delete from public.game_sessions where id=$1", [game]);
    }
  });

  await t.test("players get only their own slot and cannot see challenge answers", async () => {
    await db.exec("reset role");
    await db.query(`update public.game_sessions set state = jsonb_set(state, '{challenge}',
      '{"type":"challenge","text":"Pick one","answers":["A","B"],"correctIndex":1}'::jsonb) where id = $1`, [id]);
    await identity("anon");
    const result = (await one("select public.game_player_snapshot($1,$2) as result", [tokenA, connectionA])).result;
    assert.equal(result.slot, 0);
    assert.equal(result.state.challenge.correctIndex, undefined);
    assert.deepEqual(result.state.challenge.answers, ["A", "B"]);
    assert.equal((await one("select public.game_player_snapshot($1,$2) as result", [tokenB, connectionB])).result.slot, 1);
    assert.equal((await one("select public.game_player_art($1,$2,'map') as image", [tokenA, connectionA])).image,
      Buffer.from([255, 216, 255, 217]).toString("base64"));
    assert.equal((await one("select public.game_player_art($1,$2,'stone') as image", [tokenA, connectionA])).image,
      Buffer.from([255, 216, 255, 217]).toString("base64"));
    assert.equal((await one("select public.game_player_character_art($1,$2,1) as image", [tokenA, connectionA])).image,
      Buffer.from([255, 216, 255, 217]).toString("base64"));
    await assert.rejects(() => one("select public.game_player_character_art($1,$2,1)", ["ff".repeat(32), connectionA]), /Game link not found/);
    await assert.rejects(() => one("select public.game_host_player_status($1)", [id]), /permission denied/);
    await assert.rejects(() => one("select public.game_player_art($1,$2,'map')", ["ff".repeat(32), connectionA]), /Game link not found/);
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", ["ff".repeat(32), connectionA]), /Game link not found/);
    await assert.rejects(() => one("select * from public.game_players"), /permission denied/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_host_player_status($1)", [id]), /not available/);
    await identity("authenticated", owner);
    assert.deepEqual((await one("select public.game_host_player_status($1) as status", [id])).status,
      [{ slot: 0, joined: true, connected: true }, { slot: 1, joined: true, connected: true }]);
  });

  await t.test("turns are server-validated and stale or unauthorised actions cannot commit", async () => {
    await db.exec("reset role");
    const deck = [{ type: "challenge", text: "Choose the key", answers: ["Gold", "Blue"], correctIndex: 1 }];
    await db.query("update public.game_sessions set state = jsonb_set(state, '{challenge}', 'null'::jsonb), cards = $2::jsonb where id = $1", [id, JSON.stringify(deck)]);
    await identity("anon");
    await assert.rejects(() => one("select public.game_turn_context($1,$2)", [tokenA, connectionA]), /permission denied/);
    await assert.rejects(() => one("select public.game_commit_turn($1,$2,$3,$4,$5::jsonb)",
      [id, tokenA, connectionA, 0, "{}"]), /permission denied/);
    await identity("service_role");
    const { createTurnHandler } = await import("../supabase/functions/game-ai/turn-handler.mjs");
    const revision = (await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.revision;
    let clock = Date.now() + 10000;
    const handler = createTurnHandler({
      url: "https://example.test", serviceKey: "test-key", randomInt: n => n === 6 ? 2 : 0,
      now: () => clock,
      fetchImpl: async (url, options) => {
        const args = JSON.parse(options.body);
        try {
          let value;
          if (url.endsWith("/game_turn_context")) {
            value = (await one("select public.game_turn_context($1,$2) as result",
              [args.p_token, args.p_connection])).result;
          } else if (url.endsWith("/game_commit_turn")) {
            value = Number((await one("select public.game_commit_turn($1,$2,$3,$4,$5::jsonb) as result",
              [args.p_session_id, args.p_token, args.p_connection, args.p_revision, JSON.stringify(args.p_state)])).result);
          } else throw new Error("Unexpected RPC");
          return Response.json(value);
        } catch {
          return Response.json({ error: "Database rejected request" }, { status: 409 });
        }
      },
    });
    const call = (token, connection, revision, action) => handler(new Request("https://example.test", {
      method: "POST", body: JSON.stringify({ token, connection, revision, action }),
    }));
    const rolled = await call(tokenA, connectionA, revision, { type: "roll" });
    assert.equal(rolled.status, 200);
    const body = await rolled.json();
    assert.equal(body.state.players[0].position, 3);
    assert.deepEqual(body.state.lastMove, { number: 1, slot: 0, position: 3, roll: 3, from: 0, landed: 3, kind: "challenge", event: null });
    assert.equal(body.state.challenge.correctIndex, undefined);
    assert.deepEqual(body.state.usedChallengeCards, [0]);
    await identity("anon");
    const observed = (await one("select public.game_player_snapshot($1,$2) as result", [tokenB, connectionB])).result;
    assert.deepEqual(observed.state.lastMove, body.state.lastMove);
    await identity("service_role");
    assert.equal((await call(tokenA, connectionA, revision, { type: "roll" })).status, 409);
    assert.deepEqual((await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.state.usedChallengeCards, [0]);
    assert.equal((await call(tokenB, connectionB, revision + 1, { type: "answer", answer: 1 })).status, 409);
    const answered = await call(tokenA, connectionA, revision + 1, { type: "answer", answer: 1 });
    assert.equal(answered.status, 200);
    const answerResult = await answered.json();
    assert.equal(answerResult.state.players[0].points, 2);
    assert.equal(answerResult.state.turnReadyAt, clock + 3000);
    clock += 2999;
    const tooEarly = await call(tokenB, connectionB, answerResult.revision, { type: "roll" });
    assert.equal(tooEarly.status, 409);
    assert.match((await tooEarly.json()).error, /countdown/);
    assert.equal((await one("select public.game_turn_context($1,$2) as result", [tokenB, connectionB])).result.revision,
      answerResult.revision);
    clock++;
    const ready = await call(tokenB, connectionB, answerResult.revision, { type: "boost" });
    assert.equal(ready.status, 409);
    assert.match((await ready.json()).error, /need 6 points/);
    await assert.rejects(() => one("select public.game_commit_turn($1,$2,$3,$4,$5::jsonb)",
      [id, tokenA, connectionA, revision, "{}"]), /Game changed/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_host_skip_turn($1)", [id]), /not available/);
    await identity("authenticated", owner);
    await one("select public.game_host_skip_turn($1)", [id]);
    const state = (await one("select state from public.game_sessions where id=$1", [id])).state;
    assert.equal(state.turn, 0);
    assert.equal(state.phase, "roll");
    await identity("service_role");
    const updatedRevision = (await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.revision;
    const insufficient = await call(tokenA, connectionA, updatedRevision, { type: "boost" });
    assert.equal(insufficient.status, 409);
    assert.match((await insufficient.json()).error, /need 6 points/);
    await db.exec("reset role");
    await db.query("update public.game_sessions set cards = $2::jsonb where id=$1",
      [id, JSON.stringify([{ type: "points", text: "A forest gift", amount: 2 }])]);
    await identity("service_role");
    const pendingResponse = await call(tokenA, connectionA, updatedRevision, { type: "roll", revealCard: true });
    assert.equal(pendingResponse.status, 200);
    const pending = await pendingResponse.json();
    assert.equal(pending.state.phase, "card");
    assert.equal(pending.state.lastMove.event, null);
    assert.equal((await call(tokenB, connectionB, pending.revision, { type: "draw_card" })).status, 409);
    const drawnResponse = await call(tokenA, connectionA, pending.revision, { type: "draw_card" });
    assert.equal(drawnResponse.status, 200);
    const drawn = await drawnResponse.json();
    assert.equal(drawn.state.lastMove.event, "A forest gift");
    assert.equal(drawn.state.players[0].points, 4);
    assert.equal(drawn.state.phase, "card");
    assert.equal(drawn.state.turn, 0);
    assert.equal(drawn.state.cardRevealed, true);
    assert.equal((await call(tokenB, connectionB, drawn.revision, { type: "roll" })).status, 409);
    assert.equal((await call(tokenA, connectionA, drawn.revision, { type: "draw_card" })).status, 409);
    const completedResponse = await call(tokenA, connectionA, drawn.revision, { type: "complete_card" });
    assert.equal(completedResponse.status, 200);
    const completed = await completedResponse.json();
    assert.equal(completed.state.turn, 1);
    assert.equal(completed.state.turnReadyAt, clock + 3000);
    assert.equal((await call(tokenA, connectionA, pending.revision, { type: "draw_card" })).status, 409);
    await db.exec("reset role");
    await db.query("update public.game_sessions set state = state || '{\"phase\":\"card\",\"pendingCard\":0}'::jsonb where id=$1", [id]);
    await identity("authenticated", owner);
    await one("select public.game_host_skip_turn($1)", [id]);
    const skipped = (await one("select state from public.game_sessions where id=$1", [id])).state;
    assert.equal(skipped.phase, "roll");
    assert.equal(skipped.pendingCard, undefined);
    assert.ok(skipped.turnReadyAt >= Date.now() + 2000);

    await db.exec("reset role");
    const offer = structuredClone(skipped);
    Object.assign(offer, {phase: "offer", turn: 0, boostUsed: false, turnReadyAt: clock});
    offer.players[0].position = 4;
    offer.players[0].points = 6;
    await db.query("update public.game_sessions set state=$2::jsonb where id=$1", [id, JSON.stringify(offer)]);
    await identity("service_role");
    const offerRevision = (await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.revision;
    const boostedResponse = await call(tokenA, connectionA, offerRevision, {type: "boost"});
    assert.equal(boostedResponse.status, 200);
    const boosted = await boostedResponse.json();
    assert.equal(boosted.state.turn, 1);
    assert.equal(boosted.state.players[0].position, 6);
    assert.equal(boosted.state.players[0].points, 0);
    assert.equal(boosted.state.turnReadyAt, clock + 3000);
    await identity("anon");
    const observer = (await one("select public.game_player_snapshot($1,$2) as result", [tokenB, connectionB])).result;
    assert.equal(observer.state.turn, 1);
    assert.equal(observer.state.players[0].position, 6);
    await identity("service_role");
    clock += 3000;
    const previousPlayer = await call(tokenA, connectionA, boosted.revision, {type: "roll"});
    assert.equal(previousPlayer.status, 409);
    assert.match((await previousPlayer.json()).error, /not your turn/i);
    const nextPlayer = await call(tokenB, connectionB, boosted.revision, {type: "boost"});
    assert.equal(nextPlayer.status, 409);
    assert.match((await nextPlayer.json()).error, /need 6 points/i);
    await db.exec("reset role");
    const junction = structuredClone(skipped);
    Object.assign(junction, {phase: "route", turn: 0, challenge: null, winner: null, turnReadyAt: clock,
      adventureVersion: 1, routes: [{junction: 2, exit: 19, safeSteps: 0, adventureSteps: 2}],
      routePending: {junction: 2, remaining: 2}});
    Object.assign(junction.players[0], {position: 2, points: 0, visitedRoutes: []});
    delete junction.players[0].trail;
    await db.query("update public.game_sessions set state=$2::jsonb where id=$1", [id, JSON.stringify(junction)]);
    await identity("service_role");
    const routeRevision = (await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.revision;
    const selected = await call(tokenA, connectionA, routeRevision, {type: "choose_route", route: "adventure"});
    assert.equal(selected.status, 200);
    const selectedBody = await selected.json();
    const answerIndex = (await one("select public.game_turn_context($1,$2) as result", [tokenA, connectionA])).result.state.challenge.correctIndex;
    const unlocked = await call(tokenA, connectionA, selectedBody.revision, {type: "answer", answer: answerIndex});
    assert.equal(unlocked.status, 200);
    const unlockedBody = await unlocked.json();
    assert.deepEqual(unlockedBody.state.lastMove.trailPath, {junction: 2, kind: "adventure", fromStep: 0, toStep: 2});
    assert.equal(unlockedBody.state.players[0].position, 19);
    await identity("anon");
    const otherView = (await one("select public.game_player_snapshot($1,$2) as result", [tokenB, connectionB])).result;
    assert.deepEqual(otherView.state.lastMove.trailPath, unlockedBody.state.lastMove.trailPath);
    await db.exec("reset role");
    await db.query("update public.game_sessions set state=$2::jsonb where id=$1", [id, JSON.stringify(skipped)]);
  });

  await t.test("one browser owns each connection and the host can release it", async () => {
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [tokenA, connectionB]), /already in use/);
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_release_player_connection($1,0)", [id]), /Active player not found/);
    await identity("authenticated", owner);
    await one("select public.game_release_player_connection($1,0)", [id]);
    assert.deepEqual((await one("select public.game_host_player_status($1) as status", [id])).status[0],
      { slot: 0, joined: true, connected: false });
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [tokenA, connectionA]), /connection released/);
    assert.equal((await one("select public.game_player_snapshot($1,$2) as result", [tokenA, connectionB])).result.slot, 0);
    await db.exec("reset role");
    await db.query("update public.game_players set connection_expires_at = clock_timestamp() - interval '1 second' where session_id = $1 and slot = 0", [id]);
    await identity("anon");
    assert.equal((await one("select public.game_player_snapshot($1,$2) as result", [tokenA, "56".repeat(32)])).result.slot, 0);
  });

  await t.test("ending a game removes its player links and only the owner may end it", async () => {
    await identity("authenticated", other);
    await assert.rejects(() => one("select public.game_end($1)", [id]), /Active game not found/);
    await identity("authenticated", owner);
    await one("select public.game_end($1)", [id]);
    const row = await one("select ended, state from public.game_sessions where id=$1", [id]);
    assert.equal(row.ended, true);
    assert.deepEqual(row.state, {});
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as count from public.game_character_assets where session_id=$1", [id])).count, 0);
    await identity("anon");
    await assert.rejects(() => one("select public.game_player_snapshot($1,$2)", [tokenB, connectionB]), /Game link not found/);
    await assert.rejects(() => one("select public.purge_expired_games()"), /permission denied/);
    await identity("service_role");
    await one("select public.purge_expired_games()");
    await identity("authenticated", owner);
    assert.equal((await one("select count(*)::int as n from public.game_sessions")).n, 0);
  });

  await t.test("expired games and abandoned character generation are purged", async () => {
    await identity("authenticated", owner);
    const expired = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id",
      [20, players, [3, 6, 9]])).id;
    const activePlayers = JSON.stringify([
      { name: "C", token_hash: hash("67".repeat(32)) },
      { name: "D", token_hash: hash("78".repeat(32)) },
    ]);
    const active = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id",
      [20, activePlayers, [3, 6, 9]])).id;
    await db.exec("reset role");
    await one("insert into public.game_assets(session_id,map_image,stone_image) values ($1,decode('ffd8ffd9','hex'),decode('ffd8ffd9','hex'))",
      [expired]);
    await one("insert into public.game_character_assets(session_id,slot,image) values ($1,0,decode('ffd8ffd9','hex'))", [expired]);
    const abandoned = crypto.randomUUID();
    await one("insert into public.game_generation_jobs(session_id,generation_id,expires_at) values ($1,$2,clock_timestamp()-interval '1 minute')",
      [active, abandoned]);
    await one("insert into public.game_character_staging(session_id,generation_id,slot,image) values ($1,$2,0,decode('ffd8ffd9','hex'))",
      [active, abandoned]);
    await one("update public.game_sessions set expires_at=now()-interval '1 minute' where id=$1", [expired]);
    await one("select public.purge_expired_games()");
    assert.equal((await one("select count(*)::int as n from public.game_sessions where id=$1", [expired])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_players where session_id=$1", [expired])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_assets where session_id=$1", [expired])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_character_assets where session_id=$1", [expired])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_character_staging where session_id=$1", [active])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_sessions where id=$1", [active])).n, 1);
    await identity("authenticated", owner);
    await one("select public.game_end($1)", [active]);
    await identity("service_role");
    await one("select public.purge_expired_games()");
  });

  await t.test("a new game atomically replaces only the owner's existing games", async () => {
    await db.exec("reset role");
    const singleGameUpgrade = fs.readFileSync(path.join(__dirname, "..", "supabase", "game-single-active-upgrade.sql"), "utf8");
    await db.exec(singleGameUpgrade);
    await db.exec(singleGameUpgrade);
    await identity("authenticated", owner);
    const oldId = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id", [20, players, [3, 6]])).id;
    await identity("authenticated", other);
    const otherPlayers = JSON.stringify([
      { name: "Other A", token_hash: hash("57".repeat(32)) },
      { name: "Other B", token_hash: hash("68".repeat(32)) },
    ]);
    const otherId = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id", [20, otherPlayers, [3, 6]])).id;
    await db.exec("reset role");
    await one("insert into public.game_assets(session_id,map_image,stone_image) values ($1,decode('ffd8ffd9','hex'),decode('ffd8ffd9','hex'))", [oldId]);

    await identity("authenticated", owner);
    const newId = crypto.randomUUID();
    const duplicate = JSON.stringify([
      { name: "Rin", appearance: "girl", token_hash: hash("57".repeat(32)) },
      { name: "Sol", appearance: "boy", token_hash: hash("79".repeat(32)) },
    ]);
    await assert.rejects(() => one("select public.game_create_single_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, duplicate, [3, 6], newId, "children", "hard"]), /duplicate key/);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [oldId])).ended, false);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as n from public.game_assets where session_id=$1", [oldId])).n, 1);
    await identity("authenticated", owner);
    const replacement = JSON.stringify([
      { name: "Rin", appearance: "girl", token_hash: hash("13".repeat(32)) },
      { name: "Sol", appearance: "boy", token_hash: hash("24".repeat(32)) },
    ]);
    await one("select public.game_create_single_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, replacement, [3, 6], newId, "children", "hard"]);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [oldId])).ended, true);
    assert.equal((await one("select state from public.game_sessions where id=$1", [newId])).state.difficulty, "hard");
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as n from public.game_players where session_id=$1", [oldId])).n, 0);
    assert.equal((await one("select count(*)::int as n from public.game_assets where session_id=$1", [oldId])).n, 0);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [otherId])).ended, false);
    await identity("authenticated", owner);
    const legacyPlayers = JSON.stringify([
      { name: "Legacy A", token_hash: hash("80".repeat(32)) },
      { name: "Legacy B", token_hash: hash("91".repeat(32)) },
    ]);
    const legacyId = (await one("select public.game_create($1,$2::jsonb,$3::integer[]) as id", [20, legacyPlayers, [3, 6]])).id;
    assert.equal((await one("select ended from public.game_sessions where id=$1", [newId])).ended, true);
    assert.equal((await one("select ended from public.game_sessions where id=$1", [legacyId])).ended, false);
    await identity("anon");
    await assert.rejects(() => one("select public.game_create_single_configured($1,$2::jsonb,$3::integer[],$4,$5,$6)",
      [20, replacement, [3, 6], crypto.randomUUID(), "children", "easy"]), /permission denied/);
  });

  await t.test("long games validate stone types and regenerate only the map before start", async () => {
    const newId = crypto.randomUUID();
    const people = JSON.stringify([
      { name: "Rin", appearance: "girl", token_hash: hash("a1".repeat(32)) },
      { name: "Sol", appearance: "boy", token_hash: hash("b2".repeat(32)) },
    ]);
    const cards = [3, 6, 9, 12, 15, 18];
    const challenges = [4, 7, 10, 13, 16, 19];
    const create = "select public.game_create_long_configured($1,$2::jsonb,$3::integer[],$4::integer[],$5,$6,$7)";
    await identity("anon");
    await assert.rejects(() => one(create, [100, people, cards, challenges, newId, "children", "medium"]), /permission denied/);
    await identity("authenticated", owner);
    await assert.rejects(() => one(create, [100, people, cards, [3, 7, 10, 13, 16, 19], newId, "children", "medium"]), /special stones/);
    await assert.rejects(() => one(create, [100, people, cards, [4, 7], newId, "children", "medium"]), /Invalid game setup/);
    await one(create, [100, people, cards, challenges, newId, "children", "medium"]);
    const state = (await one("select state from public.game_sessions where id=$1", [newId])).state;
    assert.deepEqual(state.cardStones, cards);
    assert.deepEqual(state.challengeStones, challenges);
    await assert.rejects(() => one("select public.game_create_join_code($1,$2,$3,$4,$5,$6)",
      [newId, 0, hash("a1".repeat(32)), hash("ABCDEFGHJK"), "a".repeat(160), "b".repeat(24)]), /Active player not found/);
    await db.exec("reset role");
    await one("delete from public.game_generation_limits where parent_id=$1", [owner]);
    await identity("service_role");
    const job = crypto.randomUUID();
    const original = Buffer.from([255, 216, 255, 217]).toString("base64");
    const newMap = Buffer.from([255, 216, 255, 1, 217]).toString("base64");
    const theme = { title: "Forest", stone: "leaf", palette: "forest", landscape: "A woodland map",
      pieces: ["🦊", "🦉", "🐰", "🐻", "🦌", "🐸", "🦋", "🐝", "🌳", "🍄"] };
    const deck = Array.from({ length: 6 }, () => ({ type: "points", text: "A leaf", amount: 2 }));
    await one("select public.game_claim_generation($1,$2,$3)", [newId, owner, job]);
    await one("select public.game_store_generated_v3($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [newId, owner, job, JSON.stringify(theme), JSON.stringify(deck), original, original]);
    const regen = crypto.randomUUID();
    await one("select public.game_claim_generation($1,$2,$3)", [newId, owner, regen]);
    assert.equal((await one("select public.game_map_context($1,$2,$3) as theme", [newId, owner, regen])).theme.landscape, "A woodland map");
    await identity("authenticated", owner);
    await assert.rejects(() => one("select public.game_start($1)", [newId]), /Wait for game preparation/);
    await assert.rejects(() => one("select public.game_store_map($1,$2,$3,$4)", [newId, owner, regen, newMap]), /permission denied/);
    await identity("service_role");
    await assert.rejects(() => one("select public.game_store_map($1,$2,$3,$4)", [newId, other, regen, newMap]), /expired or was cancelled/);
    await one("select public.game_store_map($1,$2,$3,$4)", [newId, owner, regen, newMap]);
    await db.exec("reset role");
    const assets = await one("select encode(map_image,'base64') as map, encode(stone_image,'base64') as stone from public.game_assets where session_id=$1", [newId]);
    assert.equal(assets.map, newMap);
    assert.equal(assets.stone, original);
    const saved = await one("select cards,state from public.game_sessions where id=$1", [newId]);
    assert.deepEqual(saved.cards, deck);
    assert.deepEqual(saved.state.theme.pieces, theme.pieces);
    assert.equal(saved.state.theme.mapVersion, regen);
    await identity("authenticated", owner);
    await one("select public.game_start($1)", [newId]);
    await identity("service_role");
    await assert.rejects(() => one("select public.game_claim_generation($1,$2,$3)", [newId, owner, crypto.randomUUID()]), /not available/);
  });

  await t.test("fixed tokens are validated before replacing a game and survive preparation", async () => {
    const newId = crypto.randomUUID();
    const people = [
      { name: "Rin", token_index: 7, token_hash: hash("c3".repeat(32)) },
      { name: "Sol", token_index: 2, token_hash: hash("d4".repeat(32)) },
    ];
    const cards = [3, 6, 9, 12, 15, 18];
    const challenges = [4, 7, 10, 13, 16, 19];
    const create = "select public.game_create_token_configured($1,$2::jsonb,$3::integer[],$4::integer[],$5,$6,$7)";
    const args = (players, audience = "children") => [100, JSON.stringify(players), cards, challenges, newId, audience, "medium"];
    await identity("anon");
    await assert.rejects(() => one(create, args(people)), /permission denied/);
    await identity("authenticated", owner);
    const old = await one("select id from public.game_sessions where parent_id=$1 and not ended", [owner]);
    for (const invalid of [7, 10, "2", null, -1]) {
      await assert.rejects(() => one(create, args([people[0], { ...people[1], token_index: invalid }])), /different token/);
    }
    assert.equal((await one("select ended from public.game_sessions where id=$1", [old.id])).ended, false);
    assert.equal((await one(create, args(people, "adult"))).game_create_token_configured, newId);
    let state = (await one("select state from public.game_sessions where id=$1", [newId])).state;
    assert.equal(state.tokenSet, "adult-v1");
    assert.deepEqual(state.tokenSlots, [7, 2]);
    assert.equal(state.players[0].appearance, undefined);
    await assert.rejects(() => one("select public.game_assign_character($1,0,1)", [newId]), /Invalid character selection/);
    await db.exec("reset role");
    await one("delete from public.game_generation_limits where parent_id=$1", [owner]);
    await identity("service_role");
    const job = crypto.randomUUID();
    const image = Buffer.from([255, 216, 255, 217]).toString("base64");
    const theme = { title: "Forest", stone: "leaf", palette: "forest", landscape: "A woodland map" };
    const deck = Array.from({ length: 6 }, () => ({ type: "points", text: "A leaf", amount: 2 }));
    await one("select public.game_claim_generation($1,$2,$3)", [newId, owner, job]);
    await one("select public.game_store_generated_tokens($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)",
      [newId, owner, job, JSON.stringify(theme), JSON.stringify(deck), image, image]);
    await identity("authenticated", owner);
    state = (await one("select state from public.game_sessions where id=$1", [newId])).state;
    assert.equal(state.tokenSet, "adult-v1");
    assert.deepEqual(state.tokenSlots, [7, 2]);
    await one("select public.game_start($1)", [newId]);
    await identity("anon");
    const snapshot = (await one("select public.game_player_snapshot($1,$2) as result",
      ["c3".repeat(32), connectionA])).result.state;
    assert.equal(snapshot.tokenSet, "adult-v1");
    assert.deepEqual(snapshot.tokenSlots, [7, 2]);
    await identity("authenticated", owner);
    const tenPlayers = Array.from({ length: 10 }, (_, index) => ({
      name: `Player ${index + 1}`, token_index: 9 - index, token_hash: hash(`token-${index}`),
    }));
    const tenId = crypto.randomUUID();
    await one(create, [100, JSON.stringify(tenPlayers), cards, challenges, tenId, "children", "medium"]);
    const tenState = (await one("select state from public.game_sessions where id=$1", [tenId])).state;
    assert.equal(tenState.tokenSet, "children-v1");
    assert.deepEqual(tenState.tokenSlots, [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  });
});
