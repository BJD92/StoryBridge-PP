const test = require("node:test");
const assert = require("node:assert/strict");

const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";
const characterNames = Array.from({ length: 10 }, (_, index) => `Adventurer ${index + 1}`);

function content(stone = "leaf", palette = "forest") {
  return {
    theme: { title: "Forest Quest", stone, palette, landscape: "A friendly enchanted woodland map",
      stoneDetail: "A polished acorn-shaped stone covered in tiny glowing leaves",
      characters: characterNames.map((name, index) => ({ name, description: `A friendly woodland creature number ${index + 1}` })) },
    challenges: Array.from({ length: 16 }, (_, index) => ({
      scene: `At gate ${index + 1}, the blue key opens the lock.`,
      question: `Which key opens gate ${index + 1}?`, answers: ["Gold", "Blue", "Green"], correctIndex: 1,
    })),
    effects: ["A breeze helps you.", "A root crosses the path.", "A friend shares a gift.", "A gust scatters a token."],
  };
}

async function setup(options = {}) {
  const { createGenerationHandler } = await import("../supabase/functions/game-ai/generation-handler.mjs");
  const calls = [];
  let moderationCount = 0;
  let imageCount = 0;
  let textCount = 0;
  const handler = createGenerationHandler({
    url: "https://example.test", anonKey: "public", serviceKey: "private",
    openAIKey: "test-key",
    fetchImpl: async (url, request) => {
      calls.push({ url, request });
      if (url.endsWith("/auth/v1/user")) return options.unauthorised ?
        Response.json({}, { status: 401 }) : Response.json({ id: userId });
      if (url.endsWith("/game_map_context")) return Response.json({ title: "Forest Quest", palette: "forest", landscape: "A woodland map" });
      if (url.includes("/rest/v1/rpc/")) return new Response(null, { status: 204 });
      if (url.endsWith("/moderations")) {
        moderationCount++;
        if (options.moderationUnavailable) return Response.json({}, { status: 503 });
        return Response.json({ results: [{ flagged: options.flagAt === moderationCount }] });
      }
      if (url.endsWith("/chat/completions")) {
        if (options.textRejected) return Response.json({}, { status: 400 });
        const answer = options.contents ? options.contents[Math.min(textCount, options.contents.length - 1)] :
          (options.content || content());
        textCount++;
        return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
      }
      if (url.endsWith("/images/generations")) {
        imageCount++;
        if ((options.failFirstImage && imageCount === 1) || (options.failSecondImage && imageCount === 2) ||
            (options.failCharacterImage && imageCount === 4)) {
          return Response.json({}, { status: 503 });
        }
        return Response.json({ data: [{ b64_json: "/9j/2Q==" }] });
      }
      throw new Error("Unexpected request");
    },
  });
  const call = (action = "generate") => handler(new Request("https://example.test", {
    method: "POST", headers: { authorization: "Bearer user-session" },
    body: JSON.stringify({ action, sessionId, concept: "A dragon in a forest", audience: options.audience || "children",
      difficulty: options.difficulty, players: ["PRIVATE_PLAYER_NAME"] }),
  }));
  return { calls, call };
}

test("game preparation creates themed cards and a map only after safety checks", async () => {
  const { calls, call } = await setup();
  const response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).theme, { title: "Forest Quest", stone: "leaf", palette: "forest", characters: characterNames });
  const store = calls.find(call => call.url.endsWith("/game_store_generated_v4"));
  const saved = JSON.parse(store.request.body);
  assert.equal(saved.p_parent_id, userId);
  assert.deepEqual(saved.p_theme.characters, characterNames);
  assert.equal(saved.p_cards.length, 20);
  assert.equal(saved.p_cards[0].correctIndex, 1);
  assert.equal(saved.p_cards[0].text, "At gate 1, the blue key opens the lock.\n\nWhich key opens gate 1?");
  assert.match(saved.p_cards[16].text, /Move forward 2 stones/);
  assert.equal(saved.p_map_base64, "/9j/2Q==");
  assert.equal(saved.p_stone_base64, "/9j/2Q==");
  assert.equal(calls.filter(call => call.url.endsWith("/moderations")).length, 2);
  const images = calls.filter(call => call.url.endsWith("/images/generations"));
  assert.equal(images.length, 12);
  assert.equal(calls.filter(item => item.url.endsWith("/game_stage_character_art")).length, 10);
  assert.match(JSON.parse(images[1].request.body).prompt, /acorn-shaped/);
  assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), false);
  const textRequest = JSON.parse(calls.find(call => call.url.endsWith("/chat/completions")).request.body);
  assert.equal(textRequest.response_format.type, "json_schema");
  assert.equal(textRequest.response_format.json_schema.strict, true);
  assert.equal(textRequest.response_format.json_schema.schema.properties.effects.minItems, 4);
  assert.equal(textRequest.response_format.json_schema.schema.properties.challenges.minItems, 16);
  assert.match(textRequest.messages[1].content, /ten distinct, original, friendly characters/);
  assert.match(textRequest.messages[1].content, /include every clue needed/);
  assert.match(textRequest.messages[1].content, /story event descriptions/);
});

test("duplicate or missing character names are rejected and generation is retried", async () => {
  const duplicate = content();
  duplicate.theme.characters[1].name = duplicate.theme.characters[0].name;
  const unknown = content();
  unknown.theme.characters[1].name = "";
  for (const bad of [duplicate, unknown]) {
    const { calls, call } = await setup({ contents: [bad, content()] });
    assert.equal((await call()).status, 200);
    assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
    assert.deepEqual(JSON.parse(calls.find(item => item.url.endsWith("/game_store_generated_v4")).request.body).p_theme.characters, characterNames);
  }
});

test("missing scenes and repeated questions are rejected before generating images", async () => {
  const missing = content();
  missing.challenges[0].scene = " ";
  const duplicate = content();
  duplicate.challenges[1].question = "  WHICH KEY OPENS GATE 1?  ";
  for (const invalid of [missing, duplicate]) {
    const { calls, call } = await setup({ content: invalid });
    assert.equal((await call()).status, 502);
    assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
    assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  }
});

test("the scene and question fit the existing 400-character card limit", async () => {
  const valid = content();
  valid.challenges[0].scene = "a".repeat(240);
  valid.challenges[0].question = "b".repeat(158);
  const prepared = await setup({ content: valid });
  assert.equal((await prepared.call()).status, 200);
  const saved = JSON.parse(prepared.calls.find(item => item.url.endsWith("/game_store_generated_v4")).request.body);
  assert.equal(saved.p_cards[0].text.length, 400);
  valid.challenges[0].question += "b";
  const invalid = await setup({ content: valid });
  assert.equal((await invalid.call()).status, 502);
  assert.equal(invalid.calls.some(item => item.url.endsWith("/images/generations")), false);
});

test("invalid AI response shapes are retried before any images are generated", async () => {
  const invalid = content();
  invalid.effects = [{ text: "A breeze helps you." }, "A root", "A gift", "A gust"];
  const { calls, call } = await setup({ contents: [invalid, content()] });
  assert.equal((await call()).status, 200);
  assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
  assert.equal(calls.filter(item => item.url.endsWith("/images/generations")).length, 12);
  assert.ok(calls.findIndex(item => item.url.endsWith("/images/generations")) >
    calls.findLastIndex(item => item.url.endsWith("/chat/completions")));
});

test("repeated invalid responses release the lock without generating images", async () => {
  const invalid = content();
  invalid.theme.title = "";
  const { calls, call } = await setup({ content: invalid });
  assert.equal((await call()).status, 502);
  assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 2);
  assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_release_generation")), true);
});

test("an unsupported text-model request reports the configuration issue", async () => {
  const { calls, call } = await setup({ textRejected: true });
  const response = await call();
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /text model supports structured outputs/);
  assert.equal(calls.filter(item => item.url.endsWith("/chat/completions")).length, 1);
  assert.equal(calls.some(item => item.url.endsWith("/images/generations")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_release_generation")), true);
});

test("unsafe or unavailable safety checks stop generation and release the lock", async () => {
  for (const options of [{ flagAt: 1 }, { flagAt: 2 }, { moderationUnavailable: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status === 422 || response.status === 502);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated_v4")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_release_generation")), true);
  }
});

test("invalid AI challenges and unauthorised hosts cannot create a map", async () => {
  const bad = content();
  bad.challenges[0].answers = ["Same", "same", "Other"];
  for (const options of [{ content: bad }, { unauthorised: true }]) {
    const { calls, call } = await setup(options);
    const response = await call();
    assert.ok(response.status >= 400);
    assert.equal(calls.some(call => call.url.endsWith("/images/generations")), false);
    assert.equal(calls.some(call => call.url.endsWith("/game_store_generated_v4")), false);
  }
});

test("a failed stone image does not save a partial game and releases preparation", async () => {
  const { calls, call } = await setup({ failSecondImage: true });
  const response = await call();
  assert.equal(response.status, 502);
  assert.equal(calls.filter(call => call.url.endsWith("/images/generations")).length, 2);
  assert.ok(calls.some(call => call.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(call => call.url.endsWith("/game_store_generated_v4")));
  assert.ok(calls.filter(call => call.url.startsWith("https://api.openai.com"))
    .every(call => !String(call.request.body).includes("PRIVATE_PLAYER_NAME")));
});

test("a failed character image releases the preparation without saving a partial game", async () => {
  const { calls, call } = await setup({ failCharacterImage: true });
  assert.equal((await call()).status, 502);
  assert.equal(calls.filter(item => item.url.endsWith("/images/generations")).length, 5);
  assert.ok(calls.some(item => item.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(item => item.url.endsWith("/game_store_generated_v4")));
});

test("map regeneration keeps cards and stone artwork and uses the saved landscape", async () => {
  const { calls, call } = await setup();
  const response = await call("regenerate_map");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).regenerated, true);
  assert.equal(calls.filter(item => item.url.endsWith("/images/generations")).length, 1);
  assert.match(JSON.parse(calls.find(item => item.url.endsWith("/images/generations")).request.body).prompt, /A woodland map/);
  assert.equal(calls.some(item => item.url.endsWith("/chat/completions")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_store_generated_v4")), false);
  assert.equal(calls.some(item => item.url.endsWith("/game_store_map")), true);
});

test("a failed map regeneration releases the lock without replacing the saved map", async () => {
  const { calls, call } = await setup({ failFirstImage: true });
  assert.equal((await call("regenerate_map")).status, 502);
  assert.ok(calls.some(item => item.url.endsWith("/game_release_generation")));
  assert.ok(!calls.some(item => item.url.endsWith("/game_store_map")));
});

test("the selected difficulty guides challenges for children and adults", async () => {
  for (const [audience, difficulty, guidance] of [
    ["children", "easy", /ages 5 to 9/],
    ["children", "medium", /ages 10 to 12/],
    ["children", "hard", /ages 13 to 15/],
    ["adult", "easy", /gentle, single-step/],
    ["adult", "medium", /accessible adult language/],
    ["adult", "hard", /demanding multi-step/],
  ]) {
    const { calls, call } = await setup({ audience, difficulty });
    assert.equal((await call()).status, 200);
    const request = calls.find(item => item.url.endsWith("/chat/completions"));
    assert.match(JSON.parse(request.request.body).messages[1].content, guidance);
  }
  const invalid = await setup({ difficulty: "extreme" });
  assert.equal((await invalid.call()).status, 400);
  assert.equal(invalid.calls.length, 0);
});
